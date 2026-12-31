import { randomUUID } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import {
  type Entrance,
  type InviteInfo,
  zAddPasskey,
  zOpenInvite,
  zPasskeySetup,
  zPasskeySetupOptions,
  zPasskeySignIn,
  zPasswordSetup,
  zPasswordSignIn,
} from '@rackplanner/schema';
import {
  type AuthenticationResponseJSON,
  generateAuthenticationOptions,
  generateRegistrationOptions,
  type RegistrationResponseJSON,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type { FastifyInstance } from 'fastify';
import { generateURI, verify as verifyTotp } from 'otplib';
import { NOBODY, writeAudit } from '../db/audit.ts';
import type { Db } from '../db/client.ts';
import { parse, sendError } from '../http.ts';
import type { Accounts } from './accounts.ts';
import type { SessionCookies } from './authenticate.ts';

/** Argon2id with the parameters OWASP recommends (19 MiB, two passes). */
const hashPassword = (password: string) =>
  hash(password, { memoryCost: 19_456, timeCost: 2, parallelism: 1 });

const CHALLENGE_MS = 5 * 60_000;
const MAX_CHALLENGES = 5000;
/** Attempts per account, on top of the limit per address. */
const ATTEMPTS = { max: 10, windowMs: 15 * 60_000 };

/** Sign-ins and registrations that are under way. Lost on a restart, which only means trying again. */
class Challenges {
  readonly #open = new Map<string, { challenge: string; subject: string; expires: number }>();

  add(challenge: string, subject: string): string {
    for (const [id, c] of this.#open) {
      if (c.expires < Date.now() || this.#open.size >= MAX_CHALLENGES) this.#open.delete(id);
      else break;
    }
    const id = randomUUID();
    this.#open.set(id, { challenge, subject, expires: Date.now() + CHALLENGE_MS });
    return id;
  }

  /** Every challenge can be answered once. */
  take(id: string, subject: string): string | null {
    const found = this.#open.get(id);
    this.#open.delete(id);
    return found && found.subject === subject && found.expires >= Date.now() ? found.challenge : null;
  }
}

class Attempts {
  readonly #failed = new Map<string, number[]>();

  blocked(key: string): boolean {
    const recent = (this.#failed.get(key) ?? []).filter((at) => at > Date.now() - ATTEMPTS.windowMs);
    if (recent.length === 0) this.#failed.delete(key);
    else this.#failed.set(key, recent);
    return recent.length >= ATTEMPTS.max;
  }
  fail(key: string): void {
    if (this.#failed.size > 10_000) this.#failed.clear();
    this.#failed.set(key, [...(this.#failed.get(key) ?? []), Date.now()]);
  }
  clear(key: string): void {
    this.#failed.delete(key);
  }
}

async function totpStep(secret: string, token: string, after: number | null): Promise<number | null> {
  // One step of tolerance for clocks that are a little off.
  const result = await verifyTotp({
    secret,
    token,
    epochTolerance: 30,
    ...(after !== null && { afterTimeStep: after }),
  });
  return result.valid && 'timeStep' in result ? result.timeStep : null;
}

export interface LocalAuthOptions {
  db: Db;
  accounts: Accounts;
  cookies: SessionCookies;
  entrance: Entrance;
  /** Asked again every time, because it is a setting. */
  appName: () => string;
  publicUrl: string;
}

/** Accounts of the application itself: a passkey, or a password together with a code from an app. */
export async function localAuthRoutes(app: FastifyInstance, options: LocalAuthOptions): Promise<void> {
  const { db, accounts, cookies, entrance, appName, publicUrl } = options;
  const { origin, hostname: rpID } = new URL(publicUrl);
  const challenges = new Challenges();
  const attempts = new Attempts();
  /** Checked when an account does not exist, so that takes as long as when it does. */
  const decoy = hashPassword(randomUUID());

  const open = { config: { access: 'public', rateLimit: { max: 10, timeWindow: '1 minute' } } } as const;
  const own = { config: { access: 'signed-in' } } as const;

  const refused = (email: string, reason: string) =>
    writeAudit(db, NOBODY, {
      action: 'sign_in_refused',
      objectType: 'user',
      objectId: email,
      after: { entrance, reason },
    });

  app.post('/auth/password', open, async (request, reply) => {
    const body = parse(zPasswordSignIn, request, reply);
    if (!body) return reply;
    if (attempts.blocked(body.email)) {
      refused(body.email, 'too_many_attempts');
      return sendError(reply, 429, 'too_many_attempts');
    }
    const user = accounts.findActive(body.email, entrance);
    const known = await verify(user?.passwordHash ?? (await decoy), body.password);
    const step =
      user?.totpSecret && user.passwordHash
        ? await totpStep(user.totpSecret, body.code, user.totpLastStep)
        : null;
    if (!user || !known || step === null || !accounts.useTotpStep(user.id, step)) {
      attempts.fail(body.email);
      refused(body.email, 'wrong_credentials');
      // One answer for every cause, so nobody learns which accounts exist.
      return sendError(reply, 401, 'sign_in_failed');
    }
    attempts.clear(body.email);
    cookies.start(reply, user, 'password');
    return { ok: true };
  });

  app.post('/auth/passkey/options', open, async () => {
    const webauthn = await generateAuthenticationOptions({ rpID, userVerification: 'required' });
    return { challengeId: challenges.add(webauthn.challenge, 'sign-in'), options: webauthn };
  });

  app.post('/auth/passkey', open, async (request, reply) => {
    const body = parse(zPasskeySignIn, request, reply);
    if (!body) return reply;
    const passkey = accounts.passkey(body.credential.id);
    const row = passkey && accounts.byId(passkey.userId);
    const user = row && accounts.findActive(row.email, entrance);
    const expectedChallenge = challenges.take(body.challengeId, 'sign-in');
    if (passkey && user && expectedChallenge) {
      try {
        const { verified, authenticationInfo } = await verifyAuthenticationResponse({
          response: body.credential as unknown as AuthenticationResponseJSON,
          expectedChallenge,
          expectedOrigin: origin,
          expectedRPID: rpID,
          requireUserVerification: true,
          credential: {
            id: passkey.id,
            publicKey: new Uint8Array(passkey.publicKey),
            counter: passkey.counter,
            transports: passkey.transports as never,
          },
        });
        if (verified) {
          accounts.usePasskey(passkey.id, authenticationInfo.newCounter);
          cookies.start(reply, user, 'passkey');
          return { ok: true };
        }
      } catch (error) {
        request.log.info({ err: error }, 'passkey refused');
      }
    }
    refused(row?.email ?? 'passkey', 'wrong_credentials');
    return sendError(reply, 401, 'sign_in_failed');
  });

  app.post('/auth/sign-out', { config: { access: 'public' } }, (request, reply) => {
    cookies.end(request, reply);
    return reply.send({ ok: true });
  });

  // Setting up an account with an invitation

  /** The invitation, provided it belongs to this entrance. */
  const openInvite = (token: string) => {
    const invite = accounts.findInvite(token);
    const user = invite?.userId ? accounts.byId(invite.userId) : null;
    if (
      !invite ||
      (invite.userId ? !user || !accounts.findActive(user.email, entrance) : entrance !== 'staff')
    ) {
      return null;
    }
    return { invite, user: user ?? null };
  };

  app.post('/auth/invite', open, async (request, reply) => {
    const body = parse(zOpenInvite, request, reply);
    if (!body) return reply;
    const found = openInvite(body.token);
    if (!found) return sendError(reply, 404, 'invite_invalid');
    const { invite, user } = found;
    return {
      profile: user && { name: user.name, email: user.email, role: user.role },
      totpSecret: invite.totpSecret,
      totpUri: generateURI({ issuer: appName(), label: user?.email ?? 'admin', secret: invite.totpSecret }),
    } satisfies InviteInfo;
  });

  app.post('/auth/setup/password', open, async (request, reply) => {
    const body = parse(zPasswordSetup, request, reply);
    if (!body) return reply;
    const found = openInvite(body.token);
    if (!found) return sendError(reply, 404, 'invite_invalid');
    const step = await totpStep(found.invite.totpSecret, body.code, null);
    if (step === null) return sendError(reply, 422, 'wrong_code');
    const passwordHash = await hashPassword(body.password);
    const user = accounts.redeem(body.token, body.profile, (id) =>
      accounts.setPassword(id, passwordHash, found.invite.totpSecret, step),
    );
    if (!user) return sendError(reply, 404, 'invite_invalid');
    cookies.start(reply, user, 'password');
    return { ok: true };
  });

  const registrationOptions = async (email: string, name: string, subject: string, exclude: string[]) => {
    const webauthn = await generateRegistrationOptions({
      rpName: appName(),
      rpID,
      userName: email,
      userDisplayName: name,
      excludeCredentials: exclude.map((id) => ({ id })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    return { challengeId: challenges.add(webauthn.challenge, subject), options: webauthn };
  };
  const verifyRegistration = async (challengeId: string, subject: string, credential: unknown) => {
    const expectedChallenge = challenges.take(challengeId, subject);
    if (!expectedChallenge) return null;
    try {
      const result = await verifyRegistrationResponse({
        response: credential as RegistrationResponseJSON,
        expectedChallenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
      });
      return result.verified ? result.registrationInfo.credential : null;
    } catch {
      return null;
    }
  };
  const passkeyRow = (
    userId: string,
    name: string,
    credential: NonNullable<Awaited<ReturnType<typeof verifyRegistration>>>,
  ) => ({
    id: credential.id,
    userId,
    name,
    publicKey: Buffer.from(credential.publicKey),
    counter: credential.counter,
    transports: credential.transports ?? [],
  });

  app.post('/auth/setup/passkey/options', open, async (request, reply) => {
    const body = parse(zPasskeySetupOptions, request, reply);
    if (!body) return reply;
    const profile = openInvite(body.token)?.user ?? (openInvite(body.token) && body.profile);
    if (!profile) return sendError(reply, 404, 'invite_invalid');
    return registrationOptions(profile.email, profile.name, `setup:${body.token}`, []);
  });

  app.post('/auth/setup/passkey', open, async (request, reply) => {
    const body = parse(zPasskeySetup, request, reply);
    if (!body) return reply;
    if (!openInvite(body.token)) return sendError(reply, 404, 'invite_invalid');
    const credential = await verifyRegistration(body.challengeId, `setup:${body.token}`, body.credential);
    if (!credential) return sendError(reply, 422, 'passkey_refused');
    const user = accounts.redeem(body.token, body.profile, (id) =>
      accounts.addPasskey(passkeyRow(id, 'Passkey 1', credential)),
    );
    if (!user) return sendError(reply, 404, 'invite_invalid');
    cookies.start(reply, user, 'passkey');
    return { ok: true };
  });

  // Own account

  app.get(
    '/auth/account',
    own,
    (request, reply) => accounts.own(request.user.id) ?? sendError(reply, 404, 'not_found'),
  );

  app.post('/auth/passkeys/options', own, async (request, reply) => {
    const account = accounts.own(request.user.id);
    if (!account) return sendError(reply, 404, 'not_found');
    const { id, name } = request.user;
    return registrationOptions(
      account.email,
      name,
      `add:${id}`,
      account.passkeys.map((p) => p.id),
    );
  });

  app.post('/auth/passkeys', own, async (request, reply) => {
    const body = parse(zAddPasskey, request, reply);
    if (!body) return reply;
    const { user } = request;
    const credential = await verifyRegistration(body.challengeId, `add:${user.id}`, body.credential);
    if (!credential) return sendError(reply, 422, 'passkey_refused');
    accounts.addPasskey(passkeyRow(user.id, body.name, credential));
    writeAudit(db, user, { action: 'add_passkey', objectType: 'user', objectId: user.id });
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>('/auth/passkeys/:id', own, (request, reply) => {
    const { user } = request;
    if (!accounts.removePasskey(user.id, request.params.id)) return sendError(reply, 404, 'not_found');
    writeAudit(db, user, { action: 'remove_passkey', objectType: 'user', objectId: user.id });
    return reply.send({ ok: true });
  });
}

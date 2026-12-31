import type { Entrance, SessionUser } from '@rackplanner/schema';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../config.ts';
import { NOBODY, writeAudit } from '../db/audit.ts';
import type { Db } from '../db/client.ts';
import { ACCESS_HEADER, type AccessVerifier } from './access.ts';
import { type Accounts, SESSION_MAX_MS, type UserRow } from './accounts.ts';

/** Decides who is making a request, or null when nobody is signed in. */
export type Authenticate = (request: FastifyRequest) => Promise<SessionUser | null> | SessionUser | null;

const DEV_USER: SessionUser = { id: 'dev-user', name: 'Testgebruiker', role: 'admin' };
const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);
/** A page on another site can resolve its own name to 127.0.0.1, so in development the name has to match too. */
export const onLoopback = (request: Pick<FastifyRequest, 'hostname'>): boolean =>
  LOOPBACK.has(request.hostname);
/** Cookies are shared between ports, so each entrance has a name of its own. */
const COOKIE: Record<Entrance, string> = { staff: 'rp_staff', customer: 'rp_customer' };

export class SessionCookies {
  readonly #name: string;
  readonly #secure: boolean;
  readonly #accounts: Accounts;
  readonly #entrance: Entrance;

  constructor(accounts: Accounts, entrance: Entrance, publicUrl: string | null) {
    this.#accounts = accounts;
    this.#entrance = entrance;
    this.#secure = publicUrl?.startsWith('https:') ?? false;
    // The prefix makes browsers refuse the cookie unless it is secure and tied to exactly this host.
    this.#name = `${this.#secure ? '__Host-' : ''}${COOKIE[entrance]}`;
  }

  read(request: FastifyRequest): SessionUser | null {
    const token = request.cookies[this.#name];
    return token ? this.#accounts.session(token, this.#entrance) : null;
  }

  start(reply: FastifyReply, user: UserRow, method: string): void {
    const token = this.#accounts.startSession(user, this.#entrance, method);
    reply.setCookie(this.#name, token, {
      path: '/',
      httpOnly: true,
      sameSite: 'strict',
      secure: this.#secure,
      maxAge: SESSION_MAX_MS / 1000,
    });
  }

  end(request: FastifyRequest, reply: FastifyReply): void {
    const token = request.cookies[this.#name];
    if (token) this.#accounts.endSession(token);
    reply.clearCookie(this.#name, { path: '/', secure: this.#secure });
  }
}

/** Remembers for a while which refused tokens were logged, so a waiting browser tab does not fill the log. */
class OncePerHour {
  readonly #seen = new Map<string, number>();
  first(key: string): boolean {
    const now = Date.now();
    if ((this.#seen.get(key) ?? 0) > now - 3_600_000) return false;
    if (this.#seen.size > 1000) this.#seen.clear();
    this.#seen.set(key, now);
    return true;
  }
}

export function createAuthenticator(options: {
  config: Pick<Config, 'authMode' | 'mode'>;
  entrance: Entrance;
  db: Db;
  accounts: Accounts;
  cookies: SessionCookies;
  access: AccessVerifier | null;
}): Authenticate {
  const { config, entrance, db, accounts, cookies, access } = options;
  switch (config.authMode) {
    case 'cloudflare-access': {
      if (!access) throw new Error('Refusing to start: Cloudflare Access is not configured.');
      const signIns = new OncePerHour();
      const refusals = new OncePerHour();
      return async (request) => {
        const email = await access.verify(request.headers[ACCESS_HEADER], entrance);
        if (!email) return null;
        const user = accounts.findActive(email, entrance);
        if (user) {
          if (signIns.first(user.id)) return accounts.noteSignIn(user, entrance, 'cloudflare-access');
          return { id: user.id, name: user.name, role: user.role };
        }
        if (refusals.first(email)) {
          writeAudit(db, NOBODY, {
            action: 'sign_in_refused',
            objectType: 'user',
            objectId: email,
            after: { entrance, reason: 'unknown_user' },
          });
        }
        return null;
      };
    }
    case 'local':
      return (request) => cookies.read(request);
    case 'development':
      if (config.mode !== 'development') {
        throw new Error('Refusing to start: no sign-in method is configured.');
      }
      return (request) => {
        if (!onLoopback(request)) return null;
        return entrance === 'staff' ? DEV_USER : cookies.read(request);
      };
  }
}

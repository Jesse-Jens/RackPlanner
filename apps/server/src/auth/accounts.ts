import { createHash, randomBytes, randomUUIDv7 } from 'node:crypto';
import {
  type CreateUser,
  type Entrance,
  type OwnAccount,
  type Role,
  type SessionUser,
  type UpdateUser,
  type UserAccount,
  zCreateUser,
} from '@rackplanner/schema';
import { and, asc, count, eq, gt, inArray, isNull, lt, ne } from 'drizzle-orm';
import type { Config } from '../config.ts';
import { type Actor, writeAudit } from '../db/audit.ts';
import type { Db } from '../db/client.ts';
import * as t from '../db/schema.ts';
import type { Events } from '../events.ts';

const HOUR = 3_600_000;
export const SESSION_IDLE_MS = 12 * HOUR;
export const SESSION_MAX_MS = 7 * 24 * HOUR;
export const INVITE_MS = 72 * HOUR;

/** Tokens are 256 random bits, so a plain hash is enough to make a stolen database useless for signing in. */
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');

export type UserRow = typeof t.users.$inferSelect;
export type InviteRow = typeof t.invites.$inferSelect;

export const mayEnter = (role: Role, entrance: Entrance) =>
  (role === 'customer') === (entrance === 'customer');

const toSessionUser = ({ id, name, role }: UserRow): SessionUser => ({ id, name, role });

export type AccountError = 'not_found' | 'email_taken' | 'last_admin' | 'unknown_customer';

/** Where somebody uses an invitation. Behind the #, so the token does not end up in the logs of a proxy. */
export const setupUrl = ({ publicUrls }: Pick<Config, 'publicUrls'>, role: Role, token: string) =>
  `${publicUrls[role === 'customer' ? 'customer' : 'staff']?.replace(/\/$/, '')}/setup#${token}`;

export class Accounts {
  readonly #db: Db;
  readonly #events: Events;

  constructor(db: Db, events: Events) {
    this.#db = db;
    this.#events = events;
  }

  /** An account that may be used right now at this entrance. */
  findActive(email: string, entrance: Entrance): UserRow | null {
    const user = this.#db
      .select()
      .from(t.users)
      .where(and(eq(t.users.email, email.toLowerCase()), isNull(t.users.disabledAt)))
      .get();
    return user && mayEnter(user.role, entrance) ? user : null;
  }

  byId(id: string): UserRow | undefined {
    return this.#db.select().from(t.users).where(eq(t.users.id, id)).get();
  }

  hasAdmin(): boolean {
    return this.#activeAdmins() > 0;
  }

  #activeAdmins(exceptId?: string): number {
    const row = this.#db
      .select({ n: count() })
      .from(t.users)
      .where(
        and(
          eq(t.users.role, 'admin'),
          isNull(t.users.disabledAt),
          exceptId ? ne(t.users.id, exceptId) : undefined,
        ),
      )
      .get();
    return row?.n ?? 0;
  }

  list(): UserAccount[] {
    const links = this.#db.select().from(t.userCustomers).all();
    const withPasskey = new Set(
      this.#db
        .select({ id: t.passkeys.userId })
        .from(t.passkeys)
        .all()
        .map((p) => p.id),
    );
    return this.#db
      .select()
      .from(t.users)
      .orderBy(asc(t.users.name))
      .all()
      .map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        disabled: u.disabledAt !== null,
        lastSignInAt: u.lastSignInAt,
        customerIds: links.filter((l) => l.userId === u.id).map((l) => l.customerId),
        ready: u.passwordHash !== null || withPasskey.has(u.id),
      }));
  }

  create(input: CreateUser, actor: Actor): { ok: true; id: string } | { ok: false; error: AccountError } {
    const { customerIds, ...fields } = zCreateUser.parse(input);
    return this.#db.transaction(() => {
      if (this.#db.select().from(t.users).where(eq(t.users.email, fields.email)).get()) {
        return { ok: false, error: 'email_taken' };
      }
      const id = randomUUIDv7();
      const links = fields.role === 'customer' ? customerIds : [];
      if (!this.#customersExist(links)) return { ok: false, error: 'unknown_customer' };
      this.#db
        .insert(t.users)
        .values({ id, ...fields })
        .run();
      this.#link(id, links);
      writeAudit(this.#db, actor, {
        action: 'create',
        objectType: 'user',
        objectId: id,
        after: { ...fields, customerIds: links },
      });
      return { ok: true, id };
    });
  }

  update(id: string, input: UpdateUser, actor: Actor): { ok: true } | { ok: false; error: AccountError } {
    const result = this.#db.transaction((): { ok: true } | { ok: false; error: AccountError } => {
      const user = this.byId(id);
      if (!user) return { ok: false, error: 'not_found' };
      const role = input.role ?? user.role;
      const disabledAt =
        input.disabled === undefined
          ? user.disabledAt
          : input.disabled
            ? (user.disabledAt ?? new Date().toISOString())
            : null;
      const losesAdmin = user.role === 'admin' && !user.disabledAt && (role !== 'admin' || disabledAt);
      if (losesAdmin && this.#activeAdmins(id) === 0) return { ok: false, error: 'last_admin' };
      const before = this.#customersOf(id);
      const links = role === 'customer' ? (input.customerIds ?? before) : [];
      if (!this.#customersExist(links)) return { ok: false, error: 'unknown_customer' };
      const name = input.name ?? user.name;
      this.#db.update(t.users).set({ name, role, disabledAt }).where(eq(t.users.id, id)).run();
      this.#link(id, links);
      // New rights start with a new sign-in.
      if (role !== user.role || disabledAt)
        this.#db.delete(t.sessions).where(eq(t.sessions.userId, id)).run();
      writeAudit(this.#db, actor, {
        action: 'update',
        objectType: 'user',
        objectId: id,
        before: { name: user.name, role: user.role, disabled: user.disabledAt !== null, customerIds: before },
        after: { name, role, disabled: disabledAt !== null, customerIds: links },
      });
      return { ok: true };
    });
    if (result.ok) this.#events.emit('revoked', id);
    return result;
  }

  #customersExist(ids: readonly string[]): boolean {
    const found = this.#db
      .select({ n: count() })
      .from(t.customers)
      .where(inArray(t.customers.id, [...ids]))
      .get();
    return found?.n === new Set(ids).size;
  }

  #link(userId: string, customerIds: readonly string[]): void {
    this.#db.delete(t.userCustomers).where(eq(t.userCustomers.userId, userId)).run();
    for (const customerId of new Set(customerIds)) {
      this.#db.insert(t.userCustomers).values({ userId, customerId }).run();
    }
  }

  #customersOf(userId: string): string[] {
    return this.#db
      .select({ id: t.userCustomers.customerId })
      .from(t.userCustomers)
      .where(eq(t.userCustomers.userId, userId))
      .all()
      .map((r) => r.id);
  }

  /** Dossiers a customer account may open. Asked again for every request, so a change works at once. */
  mayOpen(userId: string, customerId: string): boolean {
    return this.#customersOf(userId).includes(customerId);
  }

  customersOf(userId: string): string[] {
    return this.#customersOf(userId);
  }

  noteSignIn(user: UserRow, entrance: Entrance, method: string): SessionUser {
    this.#db
      .update(t.users)
      .set({ lastSignInAt: new Date().toISOString() })
      .where(eq(t.users.id, user.id))
      .run();
    writeAudit(this.#db, user, {
      action: 'sign_in',
      objectType: 'user',
      objectId: user.id,
      after: { entrance, method },
    });
    return toSessionUser(user);
  }

  // Sessions

  startSession(user: UserRow, entrance: Entrance, method: string): string {
    const token = newToken();
    const now = Date.now();
    this.#db.transaction(() => {
      this.#db
        .delete(t.sessions)
        .where(lt(t.sessions.createdAt, now - SESSION_MAX_MS))
        .run();
      this.#db
        .insert(t.sessions)
        .values({ tokenHash: hashToken(token), userId: user.id, entrance, createdAt: now, lastSeenAt: now })
        .run();
      this.noteSignIn(user, entrance, method);
    });
    return token;
  }

  session(token: string, entrance: Entrance): SessionUser | null {
    const now = Date.now();
    const tokenHash = hashToken(token);
    const row = this.#db
      .select({ user: t.users, lastSeenAt: t.sessions.lastSeenAt })
      .from(t.sessions)
      .innerJoin(t.users, eq(t.users.id, t.sessions.userId))
      .where(
        and(
          eq(t.sessions.tokenHash, tokenHash),
          eq(t.sessions.entrance, entrance),
          gt(t.sessions.lastSeenAt, now - SESSION_IDLE_MS),
          gt(t.sessions.createdAt, now - SESSION_MAX_MS),
          isNull(t.users.disabledAt),
        ),
      )
      .get();
    if (!row || !mayEnter(row.user.role, entrance)) return null;
    // Once a minute is precise enough and saves a write for every request.
    if (row.lastSeenAt < now - 60_000) {
      this.#db.update(t.sessions).set({ lastSeenAt: now }).where(eq(t.sessions.tokenHash, tokenHash)).run();
    }
    return toSessionUser(row.user);
  }

  endSession(token: string): void {
    const ended = this.#db
      .delete(t.sessions)
      .where(eq(t.sessions.tokenHash, hashToken(token)))
      .returning({ userId: t.sessions.userId })
      .get();
    // Live connections look again whether their own session is still there; the other ones stay open.
    if (ended) this.#events.emit('revoked', ended.userId);
  }

  // Invitations

  /** Makes a one-time token. Earlier ones for the same person stop working. */
  invite(userId: string | null, totpSecret: string): string {
    const token = newToken();
    this.#db.transaction(() => {
      this.#db
        .delete(t.invites)
        .where(userId ? eq(t.invites.userId, userId) : isNull(t.invites.userId))
        .run();
      this.#db
        .insert(t.invites)
        .values({ tokenHash: hashToken(token), userId, totpSecret, expiresAt: Date.now() + INVITE_MS })
        .run();
    });
    return token;
  }

  findInvite(token: string): InviteRow | null {
    const row = this.#db
      .select()
      .from(t.invites)
      .where(and(eq(t.invites.tokenHash, hashToken(token)), gt(t.invites.expiresAt, Date.now())))
      .get();
    // The code for the first administrator is worthless as soon as there is one.
    return row && (row.userId !== null || !this.hasAdmin()) ? row : null;
  }

  /**
   * Uses up an invitation: creates the first administrator when needed and replaces all earlier ways
   * to sign in, so an invitation also works as a reset.
   */
  redeem(
    token: string,
    profile: { name: string; email: string } | undefined,
    save: (userId: string) => void,
  ): UserRow | null {
    return this.#db.transaction(() => {
      const invite = this.findInvite(token);
      if (!invite) return null;
      let { userId } = invite;
      if (!userId) {
        if (!profile) return null;
        const created = this.create({ ...profile, role: 'admin' }, { id: 'setup', name: profile.name });
        if (!created.ok) return null;
        userId = created.id;
      }
      this.#db
        .update(t.users)
        .set({ passwordHash: null, totpSecret: null, totpLastStep: null })
        .where(eq(t.users.id, userId))
        .run();
      this.#db.delete(t.passkeys).where(eq(t.passkeys.userId, userId)).run();
      this.#db.delete(t.sessions).where(eq(t.sessions.userId, userId)).run();
      this.#db.delete(t.invites).where(eq(t.invites.tokenHash, invite.tokenHash)).run();
      save(userId);
      const user = this.byId(userId);
      if (!user || user.disabledAt) return null;
      writeAudit(this.#db, user, { action: 'set_up', objectType: 'user', objectId: userId });
      return user;
    });
  }

  setPassword(userId: string, passwordHash: string, totpSecret: string, totpLastStep: number): void {
    this.#db
      .update(t.users)
      .set({ passwordHash, totpSecret, totpLastStep })
      .where(eq(t.users.id, userId))
      .run();
  }

  /** False when this code was used before. */
  useTotpStep(userId: string, step: number): boolean {
    const user = this.byId(userId);
    if (!user || (user.totpLastStep ?? 0) >= step) return false;
    this.#db.update(t.users).set({ totpLastStep: step }).where(eq(t.users.id, userId)).run();
    return true;
  }

  // Passkeys

  addPasskey(row: typeof t.passkeys.$inferInsert): void {
    this.#db.insert(t.passkeys).values(row).run();
  }

  passkey(id: string) {
    return this.#db.select().from(t.passkeys).where(eq(t.passkeys.id, id)).get();
  }

  passkeysOf(userId: string) {
    return this.#db.select().from(t.passkeys).where(eq(t.passkeys.userId, userId)).all();
  }

  usePasskey(id: string, counter: number): void {
    this.#db
      .update(t.passkeys)
      .set({ counter, lastUsedAt: new Date().toISOString() })
      .where(eq(t.passkeys.id, id))
      .run();
  }

  /** Refuses to remove the last way to sign in. */
  removePasskey(userId: string, id: string): boolean {
    const own = this.passkeysOf(userId);
    const user = this.byId(userId);
    if (!own.some((p) => p.id === id) || (own.length === 1 && !user?.passwordHash)) return false;
    this.#db.delete(t.passkeys).where(eq(t.passkeys.id, id)).run();
    return true;
  }

  own(userId: string): OwnAccount | null {
    const user = this.byId(userId);
    if (!user) return null;
    const passkeys = this.passkeysOf(userId).map(({ id, name, createdAt, lastUsedAt }) => ({
      id,
      name,
      createdAt,
      lastUsedAt,
    }));
    return { email: user.email, hasPassword: user.passwordHash !== null, passkeys };
  }
}

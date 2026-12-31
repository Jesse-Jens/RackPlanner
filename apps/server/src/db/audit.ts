import { randomUUIDv7 } from 'node:crypto';
import type { AuditEntry, SessionUser } from '@rackplanner/schema';
import { and, eq, sql } from 'drizzle-orm';
import type { Db } from './client.ts';
import { auditEvents, customers } from './schema.ts';

export type Actor = Pick<SessionUser, 'id' | 'name'>;
/** For things that happen before anyone is signed in. */
export const NOBODY: Actor = { id: 'anonymous', name: '' };
export const SYSTEM: Actor = { id: 'system', name: 'RackPlanner' };

export interface AuditRecord {
  customerId?: string | null;
  action: string;
  objectType: string;
  objectId: string;
  before?: unknown;
  after?: unknown;
}

/** Callers pass exactly what may be read back later; secrets never belong in here. */
export function writeAudit(db: Db, actor: Actor, record: AuditRecord): void {
  const { customerId = null, before = null, after = null, ...rest } = record;
  db.insert(auditEvents)
    .values({
      id: randomUUIDv7(),
      actorId: actor.id,
      actorName: actor.name,
      customerId,
      before,
      after,
      ...rest,
    })
    .run();
}

const PAGE = 100;

/**
 * Newest first; the id of the last row is the cursor for the next page. Rows are only ever added, so
 * their order in the table is the order in which things happened, also within one millisecond.
 */
export function readAudit(db: Db, filter: { customerId?: string; before?: string }): AuditEntry[] {
  const { customerId, before } = filter;
  return db
    .select({
      id: auditEvents.id,
      at: auditEvents.at,
      customerId: auditEvents.customerId,
      customerName: customers.name,
      actorName: auditEvents.actorName,
      action: auditEvents.action,
      objectType: auditEvents.objectType,
      objectId: auditEvents.objectId,
      before: auditEvents.before,
      after: auditEvents.after,
    })
    .from(auditEvents)
    .leftJoin(customers, eq(customers.id, auditEvents.customerId))
    .where(
      and(
        customerId ? eq(auditEvents.customerId, customerId) : undefined,
        before
          ? sql`${auditEvents}.rowid < (select rowid from audit_events where id = ${before})`
          : undefined,
      ),
    )
    .orderBy(sql`${auditEvents}.rowid desc`)
    .limit(PAGE)
    .all();
}

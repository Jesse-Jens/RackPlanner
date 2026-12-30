import { randomUUIDv7 } from 'node:crypto';
import type { AuditEntry, SessionUser } from '@rackplanner/schema';
import { and, desc, eq, lt } from 'drizzle-orm';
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

/** Newest first. Ids are time ordered, so the id of the last row is the cursor for the next page. */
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
        before ? lt(auditEvents.id, before) : undefined,
      ),
    )
    .orderBy(desc(auditEvents.id))
    .limit(PAGE)
    .all();
}

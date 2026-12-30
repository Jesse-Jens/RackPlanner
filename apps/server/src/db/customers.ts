import type { Customer, Drawing, SessionUser } from '@rackplanner/schema';
import { asc, eq, isNull } from 'drizzle-orm';
import { writeAudit } from './audit.ts';
import type { Db } from './client.ts';
import * as t from './schema.ts';

export function listCustomers(db: Db): (Customer & { drawings: Drawing[] })[] {
  const drawings = db.select().from(t.drawings).where(isNull(t.drawings.archivedAt)).all();
  return db
    .select({ id: t.customers.id, name: t.customers.name, shortCode: t.customers.shortCode })
    .from(t.customers)
    .orderBy(asc(t.customers.name))
    .all()
    .map((c) => ({ ...c, drawings: drawings.filter((d) => d.customerId === c.id) }));
}

/**
 * Removes a customer with everything that belongs to it. The audit log keeps who did what and when,
 * but the contents of those records are erased, because they describe the customer's network.
 */
export function deleteCustomer(db: Db, id: string, actor: SessionUser): boolean {
  return db.transaction(() => {
    const removed = db.delete(t.customers).where(eq(t.customers.id, id)).run().changes > 0;
    if (!removed) return false;
    db.update(t.auditEvents).set({ before: null, after: null }).where(eq(t.auditEvents.customerId, id)).run();
    writeAudit(db, actor, { customerId: id, action: 'remove', objectType: 'customer', objectId: id });
    return true;
  });
}

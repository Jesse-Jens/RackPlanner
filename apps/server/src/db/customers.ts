import { randomUUIDv7 } from 'node:crypto';
import { checkIsDue } from '@rackplanner/core';
import {
  type CreateCustomer,
  type CustomerDetails,
  type CustomerSummary,
  type Drawing,
  type SessionUser,
  type UpdateCustomer,
  zCreateCustomer,
} from '@rackplanner/schema';
import { and, asc, count, desc, eq, isNull, max, sql } from 'drizzle-orm';
import { writeAudit } from './audit.ts';
import type { Db } from './client.ts';
import * as t from './schema.ts';
import { readSettings } from './settings.ts';

/** The current drawing, then the designs, then the archive. */
const currentFirst = [
  sql`${t.drawings.archivedAt} is not null`,
  desc(t.drawings.kind),
  desc(t.drawings.archivedAt),
  asc(sql`rowid`),
];

export function listCustomers(db: Db, now = new Date()): CustomerSummary[] {
  const drawings: Drawing[] = db
    .select()
    .from(t.drawings)
    .where(isNull(t.drawings.archivedAt))
    .orderBy(...currentFirst)
    .all();
  const counts = (table: typeof t.racks | typeof t.devices) =>
    new Map(
      db
        .select({ id: table.drawingId, n: count() })
        .from(table)
        .groupBy(table.drawingId)
        .all()
        .map((r) => [r.id, r.n]),
    );
  const [racks, devices] = [counts(t.racks), counts(t.devices)];
  const { checkIntervalMonths } = readSettings(db);
  const toCheck = new Map<string, number>();
  const { drawingId, lastCheckedAt } = t.racks;
  for (const rack of db.select({ drawingId, lastCheckedAt }).from(t.racks).all()) {
    if (!checkIsDue(rack.lastCheckedAt, checkIntervalMonths, now)) continue;
    toCheck.set(rack.drawingId, (toCheck.get(rack.drawingId) ?? 0) + 1);
  }
  const changed = new Map(
    db
      .select({ id: t.drawings.customerId, at: max(t.drawings.changedAt) })
      .from(t.drawings)
      .groupBy(t.drawings.customerId)
      .all()
      .map((r) => [r.id, r.at]),
  );
  return db
    .select({
      id: t.customers.id,
      name: t.customers.name,
      shortCode: t.customers.shortCode,
      viewPausedAt: t.customers.viewPausedAt,
    })
    .from(t.customers)
    .orderBy(asc(sql`lower(${t.customers.name})`))
    .all()
    .map((c) => {
      const own = drawings.filter((d) => d.customerId === c.id);
      const current = own.find((d) => d.kind === 'existing')?.id ?? '';
      return {
        ...c,
        drawings: own,
        racks: racks.get(current) ?? 0,
        devices: devices.get(current) ?? 0,
        racksToCheck: toCheck.get(current) ?? 0,
        lastChangedAt: changed.get(c.id) ?? null,
      };
    });
}

export function findCustomer(db: Db, id: string): CustomerDetails | undefined {
  const row = db.select().from(t.customers).where(eq(t.customers.id, id)).get();
  if (!row) return undefined;
  const { createdAt: _, ...details } = row;
  const drawings = db
    .select()
    .from(t.drawings)
    .where(eq(t.drawings.customerId, id))
    .orderBy(...currentFirst)
    .all();
  const current = drawings.find((d) => d.kind === 'existing' && !d.archivedAt);
  const racks = db
    .select({
      id: t.racks.id,
      name: t.racks.name,
      room: t.rooms.name,
      lastCheckedAt: t.racks.lastCheckedAt,
      lastCheckedBy: t.racks.lastCheckedBy,
    })
    .from(t.racks)
    .innerJoin(t.rackRows, eq(t.rackRows.id, t.racks.rowId))
    .innerJoin(t.rooms, eq(t.rooms.id, t.rackRows.roomId))
    .where(and(eq(t.racks.customerId, id), eq(t.racks.drawingId, current?.id ?? '')))
    .orderBy(asc(sql`lower(${t.racks.name})`))
    .all();
  return { ...details, drawings, racks };
}

const codeTaken = (db: Db, shortCode: string, exceptId?: string) =>
  db
    .select({ id: t.customers.id })
    .from(t.customers)
    .where(sql`lower(${t.customers.shortCode}) = ${shortCode.toLowerCase()}`)
    .all()
    .some((c) => c.id !== exceptId);

/** A new customer starts with an empty drawing of the existing network. */
export function createCustomer(
  db: Db,
  input: CreateCustomer & { drawingName: string },
  actor: SessionUser,
): { ok: true; id: string; drawingId: string } | { ok: false; error: 'code_taken' } {
  const { drawingName, ...fields } = input;
  const values = zCreateCustomer.parse(fields);
  return db.transaction(() => {
    if (codeTaken(db, values.shortCode)) return { ok: false, error: 'code_taken' };
    const [id, drawingId] = [randomUUIDv7(), randomUUIDv7()];
    const changedAt = new Date().toISOString();
    db.insert(t.customers)
      .values({ id, ...values })
      .run();
    db.insert(t.drawings)
      .values({ id: drawingId, customerId: id, name: drawingName, kind: 'existing', changedAt })
      .run();
    writeAudit(db, actor, {
      customerId: id,
      action: 'insert',
      objectType: 'customers',
      objectId: id,
      after: values,
    });
    return { ok: true, id, drawingId };
  });
}

export function updateCustomer(
  db: Db,
  id: string,
  input: UpdateCustomer,
  actor: SessionUser,
): { ok: true } | { ok: false; error: 'not_found' | 'code_taken' } {
  return db.transaction(() => {
    const current = findCustomer(db, id);
    if (!current) return { ok: false, error: 'not_found' };
    if (input.shortCode && codeTaken(db, input.shortCode, id)) return { ok: false, error: 'code_taken' };
    const names = (Object.keys(input) as (keyof UpdateCustomer)[]).filter((k) => input[k] !== current[k]);
    if (names.length === 0) return { ok: true };
    const pick = (source: object) => Object.fromEntries(names.map((k) => [k, (source as never)[k]]));
    db.update(t.customers).set(pick(input)).where(eq(t.customers.id, id)).run();
    writeAudit(db, actor, {
      customerId: id,
      action: 'update',
      objectType: 'customers',
      objectId: id,
      before: pick(current),
      after: pick(input),
    });
    return { ok: true };
  });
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
    writeAudit(db, actor, { customerId: id, action: 'delete', objectType: 'customers', objectId: id });
    return true;
  });
}

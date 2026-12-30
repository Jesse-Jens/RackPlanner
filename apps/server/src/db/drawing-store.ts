import { randomUUIDv7 } from 'node:crypto';
import { checkPlacement, isPlaceable, type PlacementIssue, portsForDevice } from '@rackplanner/core';
import type { Customer, Device, Dossier, Drawing, Rack, SessionUser } from '@rackplanner/schema';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { AnySQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';
import type { Db } from './client.ts';
import { findModel } from './library.ts';
import * as t from './schema.ts';

export type Rejection =
  | { error: 'not_found' }
  | { error: 'conflict'; revision: number }
  | { error: 'has_cables'; cableIds: string[] }
  | { error: 'not_placeable'; issues: PlacementIssue[] };

export type Result<T> = ({ ok: true } & T) | ({ ok: false } & Rejection);

const reject = <R extends Rejection>(r: R) => ({ ok: false, ...r }) as const;

const INSERT_CHUNK = 500;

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
 * The only way to reach customer data. An instance is bound to one customer and one drawing,
 * and every query below filters on both. Ids from another customer simply do not exist here.
 */
export class DrawingStore {
  readonly #db: Db;
  readonly #scope: { customerId: string; drawingId: string };
  readonly #user: SessionUser;

  private constructor(db: Db, scope: { customerId: string; drawingId: string }, user: SessionUser) {
    this.#db = db;
    this.#scope = scope;
    this.#user = user;
  }

  static open(db: Db, customerId: string, drawingId: string, user: SessionUser): DrawingStore | null {
    const found = db
      .select({ id: t.drawings.id })
      .from(t.drawings)
      .where(and(eq(t.drawings.customerId, customerId), eq(t.drawings.id, drawingId)))
      .get();
    return found ? new DrawingStore(db, { customerId, drawingId }, user) : null;
  }

  #mine(table: { customerId: AnySQLiteColumn; drawingId: AnySQLiteColumn }) {
    return and(eq(table.customerId, this.#scope.customerId), eq(table.drawingId, this.#scope.drawingId));
  }

  /** Rows of a drawing-bound table, in creation order. */
  #all<T extends SQLiteTable & { customerId: AnySQLiteColumn; drawingId: AnySQLiteColumn }>(
    table: T,
  ): T['$inferSelect'][] {
    return this.#db
      .select()
      .from(table)
      .where(this.#mine(table))
      .orderBy(sql`rowid`)
      .all() as T['$inferSelect'][];
  }

  dossier(): Dossier {
    return this.#db.transaction(() => {
      const { customerId, drawingId } = this.#scope;
      const customer = this.#db
        .select({ id: t.customers.id, name: t.customers.name, shortCode: t.customers.shortCode })
        .from(t.customers)
        .where(eq(t.customers.id, customerId))
        .get() as Customer;
      const drawing = this.#db.select().from(t.drawings).where(eq(t.drawings.id, drawingId)).get() as Drawing;
      const allowed = Map.groupBy(this.#all(t.portAllowedVlans), (r) => r.portId);
      return {
        customer,
        drawing,
        sites: this.#all(t.sites),
        rooms: this.#all(t.rooms),
        rackRows: this.#all(t.rackRows),
        racks: this.#all(t.racks),
        devices: this.#all(t.devices),
        ports: this.#all(t.ports),
        portConfigs: this.#all(t.portConfigs).map((c) => ({
          ...c,
          allowedVlanIds: (allowed.get(c.portId) ?? []).map((r) => r.vlanId),
        })),
        transceivers: this.#all(t.transceivers),
        cables: this.#all(t.cables),
        cableEnds: this.#all(t.cableEnds),
        endpoints: this.#all(t.endpoints),
        vlans: this.#all(t.vlans),
      };
    });
  }

  #rack(rackId: string): Rack | undefined {
    return this.#db
      .select()
      .from(t.racks)
      .where(and(this.#mine(t.racks), eq(t.racks.id, rackId)))
      .get();
  }

  #device(deviceId: string): Device | undefined {
    return this.#db
      .select()
      .from(t.devices)
      .where(and(this.#mine(t.devices), eq(t.devices.id, deviceId)))
      .get();
  }

  #devicesIn(rackId: string): Device[] {
    return this.#db
      .select()
      .from(t.devices)
      .where(and(this.#mine(t.devices), eq(t.devices.rackId, rackId)))
      .all();
  }

  /** Raises the revision of the rack and the drawing. Returns the new rack revision. */
  #touch(rackId: string): number {
    this.#db
      .update(t.drawings)
      .set({ revision: sql`${t.drawings.revision} + 1` })
      .where(eq(t.drawings.id, this.#scope.drawingId))
      .run();
    const row = this.#db
      .update(t.racks)
      .set({ revision: sql`${t.racks.revision} + 1` })
      .where(and(this.#mine(t.racks), eq(t.racks.id, rackId)))
      .returning({ revision: t.racks.revision })
      .get();
    return row?.revision ?? 0;
  }

  #audit(action: string, objectType: string, objectId: string, before: unknown, after: unknown): void {
    this.#db
      .insert(t.auditEvents)
      .values({
        id: randomUUIDv7(),
        customerId: this.#scope.customerId,
        actorId: this.#user.id,
        actorName: this.#user.name,
        action,
        objectType,
        objectId,
        before,
        after,
      })
      .run();
  }

  placeDevice(
    rackId: string,
    input: Pick<Device, 'name' | 'mount' | 'positionU' | 'shelfDeviceId' | 'xMm'> & {
      modelId: string;
      expectedRevision: number;
    },
  ): Result<{ deviceId: string; revision: number; issues: PlacementIssue[] }> {
    return this.#db.transaction(() => {
      const rack = this.#rack(rackId);
      const model = findModel(this.#db, input.modelId);
      if (!rack || !model) return reject({ error: 'not_found' });
      if (rack.revision !== input.expectedRevision)
        return reject({ error: 'conflict', revision: rack.revision });
      const { expectedRevision: _, ...fields } = input;
      const device: Device = {
        ...fields,
        ...this.#scope,
        id: randomUUIDv7(),
        originId: null,
        rackId,
        mac: null,
        serial: null,
        externalId: null,
        managementIp: null,
        notes: '',
        model: model.definition,
      };
      const issues = checkPlacement(rack, this.#devicesIn(rackId), device);
      if (!isPlaceable(issues)) return reject({ error: 'not_placeable', issues });
      this.#db.insert(t.devices).values(device).run();
      const ports = portsForDevice(device.model, { ...this.#scope, deviceId: device.id }, randomUUIDv7);
      if (ports.length > 0) this.#db.insert(t.ports).values(ports).run();
      this.#audit('place', 'device', device.id, null, summary(device));
      return { ok: true, deviceId: device.id, revision: this.#touch(rackId), issues };
    });
  }

  moveDevice(
    deviceId: string,
    input: Pick<Device, 'mount' | 'positionU'> & { expectedRevision: number },
  ): Result<{ revision: number; issues: PlacementIssue[] }> {
    return this.#db.transaction(() => {
      const device = this.#device(deviceId);
      const rack = device && this.#rack(device.rackId);
      if (!device || !rack) return reject({ error: 'not_found' });
      if (rack.revision !== input.expectedRevision)
        return reject({ error: 'conflict', revision: rack.revision });
      const items = this.#devicesIn(rack.id);
      const moved: Device = { ...device, mount: input.mount, positionU: input.positionU };
      // Whatever stands on a shelf moves along with it.
      const riders = items
        .filter((d) => d.shelfDeviceId === deviceId)
        .map((d) => ({ ...d, positionU: input.positionU }));
      const changed = [moved, ...riders];
      const next = items.map((d) => changed.find((c) => c.id === d.id) ?? d);
      const issues = changed.flatMap((d) => checkPlacement(rack, next, d));
      if (!isPlaceable(issues)) return reject({ error: 'not_placeable', issues });
      for (const { id, mount, positionU } of changed) {
        this.#db
          .update(t.devices)
          .set({ mount, positionU })
          .where(and(this.#mine(t.devices), eq(t.devices.id, id)))
          .run();
      }
      this.#audit('move', 'device', deviceId, summary(device), summary(moved));
      return { ok: true, revision: this.#touch(rack.id), issues };
    });
  }

  removeDevice(
    deviceId: string,
    input: { expectedRevision: number; removeCables: boolean },
  ): Result<{ revision: number }> {
    return this.#db.transaction(() => {
      const device = this.#device(deviceId);
      const rack = device && this.#rack(device.rackId);
      if (!device || !rack) return reject({ error: 'not_found' });
      if (rack.revision !== input.expectedRevision)
        return reject({ error: 'conflict', revision: rack.revision });
      const items = this.#devicesIn(rack.id);
      const riders = items.filter((d) => d.shelfDeviceId === deviceId);
      const removed = [...riders, device];
      const portIds = this.#db
        .select({ id: t.ports.id })
        .from(t.ports)
        .where(
          and(
            this.#mine(t.ports),
            inArray(
              t.ports.deviceId,
              removed.map((d) => d.id),
            ),
          ),
        );
      const cableIds = this.#db
        .selectDistinct({ id: t.cableEnds.cableId })
        .from(t.cableEnds)
        .where(and(this.#mine(t.cableEnds), inArray(t.cableEnds.portId, portIds)))
        .all()
        .map((c) => c.id);
      if (cableIds.length > 0 && !input.removeCables) return reject({ error: 'has_cables', cableIds });
      for (const id of cableIds) {
        const cable = this.#db
          .select()
          .from(t.cables)
          .where(and(this.#mine(t.cables), eq(t.cables.id, id)))
          .get();
        this.#audit('remove', 'cable', id, cable, null);
        this.#db
          .delete(t.cables)
          .where(and(this.#mine(t.cables), eq(t.cables.id, id)))
          .run();
      }
      for (const d of removed) {
        this.#audit('remove', 'device', d.id, summary(d), null);
        this.#db
          .delete(t.devices)
          .where(and(this.#mine(t.devices), eq(t.devices.id, d.id)))
          .run();
      }
      return { ok: true, revision: this.#touch(rack.id) };
    });
  }
}

/** The model snapshot is large and never changes when a device moves, so the audit log leaves it out. */
function summary({ model, ...device }: Device) {
  return { ...device, model: `${model.vendor} ${model.model}`.trim() };
}

/** Stores a complete dossier in one transaction, for the demo data and later for imports. */
export function insertDossier(db: Db, dossier: Dossier): void {
  const insert = <T extends SQLiteTable>(table: T, rows: readonly T['$inferInsert'][]) => {
    for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
      db.insert(table)
        .values(rows.slice(i, i + INSERT_CHUNK) as T['$inferInsert'][])
        .run();
    }
  };
  db.transaction(() => {
    // Paired ports refer to each other, also across insert batches; checked at commit instead.
    db.run(sql`pragma defer_foreign_keys = on`);
    insert(t.customers, [dossier.customer]);
    insert(t.drawings, [dossier.drawing]);
    insert(t.sites, dossier.sites);
    insert(t.rooms, dossier.rooms);
    insert(t.rackRows, dossier.rackRows);
    insert(t.racks, dossier.racks);
    insert(t.devices, dossier.devices);
    insert(t.endpoints, dossier.endpoints);
    insert(t.ports, dossier.ports);
    insert(t.vlans, dossier.vlans);
    insert(t.portConfigs, dossier.portConfigs);
    insert(
      t.portAllowedVlans,
      dossier.portConfigs.flatMap(({ allowedVlanIds, portId, customerId, drawingId }) =>
        allowedVlanIds.map((vlanId) => ({ portId, customerId, drawingId, vlanId })),
      ),
    );
    insert(t.transceivers, dossier.transceivers);
    insert(t.cables, dossier.cables);
    insert(t.cableEnds, dossier.cableEnds);
    assertCablesComplete(db, dossier.drawing.id);
  });
}

/** SQLite cannot demand "exactly one A and at least one B end", so this runs before committing. */
export function assertCablesComplete(db: Db, drawingId: string): void {
  const bad = db.all<{ id: string }>(sql`
    select c.id from cables c left join cable_ends e on e.cable_id = c.id
    where c.drawing_id = ${drawingId}
    group by c.id having sum(e.side = 'A') is not 1 or sum(e.side = 'B') < 1 limit 1`);
  if (bad.length > 0) throw new Error(`Cable ${bad[0]?.id} does not have both ends`);
}

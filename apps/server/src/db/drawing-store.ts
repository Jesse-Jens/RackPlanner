import { randomUUIDv7 } from 'node:crypto';
import {
  type ApplyFailure,
  applyCommand,
  checkDossier,
  type Finding,
  indexNetwork,
  type NetworkIndex,
  type SolvedFinding,
  solvedFindings,
} from '@rackplanner/core';
import {
  type Change,
  type Command,
  type Device,
  type Dossier,
  type Drawing,
  ENTITY_TYPES,
  type EntityType,
  type PortConfig,
  type SessionUser,
} from '@rackplanner/schema';
import { and, desc, eq, lt, sql } from 'drizzle-orm';
import type { AnySQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';
import { type AuditRecord, writeAudit } from './audit.ts';
import type { Db } from './client.ts';
import * as t from './schema.ts';
import { readSettings } from './settings.ts';

export interface Applied {
  /** Of the drawing. */
  revision: number;
  /** Of the racks that changed. */
  revisions: Record<string, number>;
}
export type CommandResult =
  ({ ok: true } & Applied) | ({ ok: false } & (ApplyFailure | { error: 'archived' }));

const INSERT_CHUNK = 500;
/** Longer than a device can reasonably stay without a connection. */
const REMEMBER_COMMANDS_MS = 90 * 24 * 3_600_000;
const SOLVED_SHOWN = 500;

type ScopedTable = SQLiteTable & { customerId: AnySQLiteColumn; drawingId: AnySQLiteColumn };
/** In the order in which rows depend on each other. */
const TABLES = {
  sites: t.sites,
  rooms: t.rooms,
  rackRows: t.rackRows,
  racks: t.racks,
  devices: t.devices,
  endpoints: t.endpoints,
  ports: t.ports,
  vlans: t.vlans,
  portConfigs: t.portConfigs,
  transceivers: t.transceivers,
  cables: t.cables,
  cableEnds: t.cableEnds,
  acceptances: t.acceptances,
} satisfies Record<EntityType, ScopedTable>;

const keyColumn = (type: EntityType): AnySQLiteColumn =>
  type === 'portConfigs' ? t.portConfigs.portId : (TABLES[type] as typeof t.sites).id;

/**
 * The only way to reach customer data. An instance is bound to one customer and one drawing,
 * and every query below filters on both. Ids from another customer simply do not exist here.
 */
export class DrawingStore {
  readonly #db: Db;
  readonly #scope: { customerId: string; drawingId: string };

  private constructor(db: Db, scope: { customerId: string; drawingId: string }) {
    this.#db = db;
    this.#scope = scope;
  }

  static open(db: Db, customerId: string, drawingId: string): DrawingStore | null {
    const found = db
      .select({ id: t.drawings.id })
      .from(t.drawings)
      .where(and(eq(t.drawings.customerId, customerId), eq(t.drawings.id, drawingId)))
      .get();
    return found ? new DrawingStore(db, { customerId, drawingId }) : null;
  }

  #mine(table: { customerId: AnySQLiteColumn; drawingId: AnySQLiteColumn }) {
    return and(eq(table.customerId, this.#scope.customerId), eq(table.drawingId, this.#scope.drawingId));
  }

  /** Rows of a drawing-bound table, in creation order. */
  #all<T extends ScopedTable>(table: T): T['$inferSelect'][] {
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
        .get() as Dossier['customer'];
      const drawing = this.#db.select().from(t.drawings).where(eq(t.drawings.id, drawingId)).get() as Drawing;
      const allowed = Map.groupBy(this.#all(t.portAllowedVlans), (r) => r.portId);
      const lists = Object.fromEntries(ENTITY_TYPES.map((type) => [type, this.#all(TABLES[type])]));
      const portConfigs = this.#all(t.portConfigs).map((c) => ({
        ...c,
        allowedVlanIds: (allowed.get(c.portId) ?? []).map((r) => r.vlanId),
      }));
      return { customer, drawing, ...lists, portConfigs } as unknown as Dossier;
    });
  }

  /** Findings of the checks that were solved, newest first. */
  solved(limit = SOLVED_SHOWN): SolvedFinding[] {
    const { id, at, solvedBy, finding } = t.solvedFindings;
    return this.#db
      .select({ id, at, solvedBy, finding })
      .from(t.solvedFindings)
      .where(this.#mine(t.solvedFindings))
      .orderBy(desc(at), desc(id))
      .limit(limit)
      .all();
  }

  /** Carries out all changes of a command, or none. */
  execute(sent: Command, user: SessionUser): CommandResult {
    const command = { ...sent, changes: signed(sent.changes, user) };
    return this.#db.transaction(
      (): CommandResult => {
        const known = this.#db
          .select({ result: t.appliedCommands.result })
          .from(t.appliedCommands)
          .where(and(this.#mine(t.appliedCommands), eq(t.appliedCommands.commandId, command.id)))
          .get();
        if (known) return { ok: true, ...known.result };

        const dossier = this.dossier();
        if (dossier.drawing.archivedAt) return { ok: false, error: 'archived' };
        const before = indexNetwork(dossier);
        const settings = readSettings(this.#db);
        const findings = checkDossier(before, dossier, settings);
        const result = applyCommand(dossier, command, before);
        if (!result.ok) return result;
        this.#db.run(sql`pragma defer_foreign_keys = on`);
        this.#write(command.changes);
        assertCablesComplete(this.#db, this.#scope.drawingId);
        for (const record of describe(command.changes, dossier, result.net, findings)) {
          writeAudit(this.#db, user, { customerId: this.#scope.customerId, ...record });
        }
        const now = checkDossier(result.net, result.dossier, settings);
        this.#rememberSolved(solvedFindings(findings, now, result.net, result.dossier), user);

        for (const [id, revision] of Object.entries(result.revisions)) {
          this.#db
            .update(t.racks)
            .set({ revision })
            .where(and(this.#mine(t.racks), eq(t.racks.id, id)))
            .run();
        }
        const { revision } = result.dossier.drawing;
        const at = new Date().toISOString();
        this.#db
          .update(t.drawings)
          .set({ revision, changedAt: at })
          .where(eq(t.drawings.id, this.#scope.drawingId))
          .run();
        const applied = { revision, revisions: result.revisions };
        const old = new Date(Date.now() - REMEMBER_COMMANDS_MS).toISOString();
        this.#db.delete(t.appliedCommands).where(lt(t.appliedCommands.at, old)).run();
        this.#db
          .insert(t.appliedCommands)
          .values({ ...this.#scope, commandId: command.id, at, result: applied })
          .run();
        return { ok: true, ...applied };
      },
      // Take the write lock at once: what was read must still be true while writing.
      { behavior: 'immediate' },
    );
  }

  #rememberSolved(findings: readonly Finding[], user: SessionUser): void {
    const at = new Date().toISOString();
    const rows = findings.map((finding) => ({
      ...this.#scope,
      id: randomUUIDv7(),
      at,
      solvedBy: user.name,
      finding,
    }));
    insertRows(this.#db, t.solvedFindings, rows);
  }

  #write(changes: readonly Change[]): void {
    const byType = Map.groupBy(changes, (c) => c.type);
    const row = (type: EntityType, key: string) => and(this.#mine(TABLES[type]), eq(keyColumn(type), key));
    for (const type of ENTITY_TYPES.toReversed()) {
      for (const change of byType.get(type) ?? []) {
        if (change.op === 'delete') this.#db.delete(TABLES[type]).where(row(type, change.key)).run();
      }
    }
    // Unplug first, so two cables can trade places without being in one port for a moment.
    for (const change of byType.get('cableEnds') ?? []) {
      if (change.op !== 'update') continue;
      this.#db.update(t.cableEnds).set({ portId: null }).where(row('cableEnds', change.key)).run();
    }
    for (const type of ENTITY_TYPES) {
      const added: object[] = [];
      for (const change of byType.get(type) ?? []) {
        if (change.op === 'insert') added.push(change.value);
        if (change.op !== 'update') continue;
        const { allowedVlanIds: _, ...set } = change.set as Record<string, unknown>;
        if (Object.keys(set).length > 0) {
          this.#db
            .update(TABLES[type])
            .set(set as never)
            .where(row(type, change.key))
            .run();
        }
      }
      insertRows(this.#db, TABLES[type], added);
    }
    for (const change of byType.get('portConfigs') ?? []) {
      if (change.op === 'delete') continue;
      const { allowedVlanIds } = (change.op === 'insert' ? change.value : change.set) as Partial<PortConfig>;
      if (!allowedVlanIds) continue;
      const mine = and(this.#mine(t.portAllowedVlans), eq(t.portAllowedVlans.portId, change.key));
      this.#db.delete(t.portAllowedVlans).where(mine).run();
      const rows = allowedVlanIds.map((vlanId) => ({ ...this.#scope, portId: change.key, vlanId }));
      insertRows(this.#db, t.portAllowedVlans, rows);
    }
  }
}

const UNCHECKED = { lastCheckedAt: null, lastCheckedBy: null };

/** Whoever sends a decision or a check is the one who made it, whatever name the browser filled in. */
function signed(changes: readonly Change[], user: SessionUser): Change[] {
  return changes.map((change) => {
    if (change.op === 'delete') return change;
    if (change.type === 'racks') {
      // A rack that comes back after undo brings its last check with it.
      if (change.op === 'insert') return change;
      const { set, was } = change;
      if (!('lastCheckedAt' in set || 'lastCheckedBy' in set)) return change;
      if (!set.lastCheckedAt) return { ...change, set: { ...set, ...UNCHECKED } };
      // Undo goes back to the check before, which somebody else may have done.
      const isNew = set.lastCheckedAt > (was.lastCheckedAt ?? '');
      return isNew ? { ...change, set: { ...set, lastCheckedBy: user.name } } : change;
    }
    if (change.type !== 'acceptances') return change;
    if (change.op === 'insert') return { ...change, value: { ...change.value, acceptedBy: user.name } };
    return { ...change, set: { ...change.set, acceptedBy: user.name } };
  });
}

/** Names instead of ids where that helps the reader of the audit log. */
function describe(
  changes: readonly Change[],
  before: Dossier,
  after: NetworkIndex,
  findings: readonly Finding[],
): Omit<AuditRecord, 'customerId'>[] {
  const labels = new Map<string, string>();
  for (const list of [
    before.sites,
    before.rooms,
    before.rackRows,
    before.racks,
    before.devices,
    before.endpoints,
  ]) {
    for (const { id, name } of list) labels.set(id, name);
  }
  for (const map of [after.racks, after.devices, after.endpoints]) {
    for (const { id, name } of map.values()) labels.set(id, name);
  }
  const oldPorts = new Map(before.ports.map((p) => [p.id, p]));
  const portName = (id: string | null) => {
    const port = id ? (after.ports.get(id) ?? oldPorts.get(id)) : undefined;
    return port ? `${labels.get(port.deviceId ?? port.endpointId ?? '') ?? '?'} ${port.name}` : null;
  };
  const oldEnds = Map.groupBy(before.cableEnds, (e) => e.cableId);
  const endsOf = (ends: Dossier['cableEnds'] | undefined) =>
    ends && {
      from: portName(ends.find((e) => e.side === 'A')?.portId ?? null),
      to:
        ends
          .filter((e) => e.side === 'B')
          .map((e) => portName(e.portId))
          .join(', ') || null,
    };

  const findingName = (row: Record<string, unknown> | null) => {
    if (!row?.findingKey) return row;
    const { findingKey, ...rest } = row;
    const finding = findings.find((f) => f.key === findingKey);
    return { finding: finding ? `${finding.code}, ${finding.places[0]?.name}` : findingKey, ...rest };
  };

  const records: Omit<AuditRecord, 'customerId'>[] = [];
  const written = new Set(changes.filter((c) => c.type === 'cables').map((c) => c.key));
  for (const change of changes) {
    const { type, key } = change;
    // Ports come and go with their owner; ends are described with their cable.
    if (type === 'ports' && change.op !== 'update') continue;
    if (type === 'cableEnds') {
      const cableId = (after.endById.get(key) ?? before.cableEnds.find((e) => e.id === key))?.cableId;
      if (!cableId || written.has(cableId)) continue;
      written.add(cableId);
      records.push({
        action: 'update',
        objectType: 'cables',
        objectId: cableId,
        before: endsOf(oldEnds.get(cableId)),
        after: endsOf(after.endsByCable.get(cableId)),
      });
      continue;
    }
    const was = change.op === 'insert' ? null : findingName(readable(change.was));
    const now =
      change.op === 'delete'
        ? null
        : findingName(readable(change.op === 'insert' ? change.value : change.set));
    const cable = type === 'cables';
    records.push({
      action: change.op,
      objectType: type,
      objectId: key,
      before: was && { ...was, ...(cable && change.op === 'delete' && endsOf(oldEnds.get(key))) },
      after: now && { ...now, ...(cable && change.op === 'insert' && endsOf(after.endsByCable.get(key))) },
    });
    const last = records.at(-1) as { before: object | null; after: object | null };
    const name = labels.get(key) ?? (type === 'portConfigs' || type === 'ports' ? portName(key) : null);
    if (name && change.op === 'update') {
      // Say which one it was, also when the name itself did not change.
      last.before = { name, ...last.before };
      last.after = { name, ...last.after };
    }
  }
  return records;
}

/** The model snapshot is large, so only its name goes into the log. */
function readable(value: object): Record<string, unknown> {
  const {
    customerId: _,
    drawingId: __,
    originId: ___,
    revision: ____,
    ...rest
  } = value as Record<string, unknown>;
  const model = rest.model as Device['model'] | undefined;
  return model ? { ...rest, model: `${model.vendor} ${model.model}`.trim() } : rest;
}

function insertRows<T extends SQLiteTable>(db: Db, table: T, rows: readonly object[]): void {
  for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
    db.insert(table)
      .values(rows.slice(i, i + INSERT_CHUNK) as T['$inferInsert'][])
      .run();
  }
}

/** Stores a new customer with its drawing, for the demo data and later for imports. */
export function insertDossier(db: Db, dossier: Dossier): void {
  db.transaction(() => {
    db.insert(t.customers).values(dossier.customer).run();
    insertDrawing(db, dossier);
  });
}

/** Stores a complete drawing of a customer that exists already. */
export function insertDrawing(db: Db, dossier: Dossier): void {
  const insert = <T extends SQLiteTable>(table: T, rows: readonly object[]) => insertRows(db, table, rows);
  db.transaction(() => {
    // Paired ports refer to each other, also across insert batches; checked at commit instead.
    db.run(sql`pragma defer_foreign_keys = on`);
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
    insert(t.acceptances, dossier.acceptances);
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

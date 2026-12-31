import {
  type Change,
  type Command,
  type Dossier,
  type Entity,
  type EntityType,
  keyOf,
} from '@rackplanner/schema';
import { indexNetwork, type NetworkIndex } from './network.ts';
import { type ChangeProblem, checkChanges } from './validate.ts';

/** Compares plain data, regardless of the order of the fields. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((k) => k in b && sameValue((a as never)[k], (b as never)[k]));
}

export type ApplyFailure =
  /** Someone else changed these racks or records in the meantime. */
  | { error: 'conflict'; rackIds: string[]; objects: { type: EntityType; key: string }[] }
  | { error: 'invalid'; problems: ChangeProblem[] };

export type ApplyResult =
  | { ok: true; dossier: Dossier; net: NetworkIndex; revisions: Record<string, number> }
  | ({ ok: false } & ApplyFailure);

type Lists = Record<EntityType, unknown[]>;

/** The dossier with all changes in it, or the records that are not as the changes expect. */
export function applyChanges(
  dossier: Dossier,
  changes: readonly Change[],
): { dossier: Dossier; stale: { type: EntityType; key: string }[] } {
  const stale: { type: EntityType; key: string }[] = [];
  const next = { ...dossier } as Dossier & Lists;
  for (const [type, group] of Map.groupBy(changes, (c) => c.type)) {
    const rows = new Map(
      (dossier[type] as Entity<EntityType>[]).map((row) => [keyOf(type, row as never), row]),
    );
    for (const change of group) {
      const { key } = change;
      const current = rows.get(key) as Record<string, unknown> | undefined;
      if (change.op === 'insert') {
        if (current) stale.push({ type, key });
        rows.set(key, change.value);
      } else if (!current) {
        stale.push({ type, key });
      } else if (change.op === 'update') {
        const was = change.was as Record<string, unknown>;
        if (Object.keys(change.set).some((k) => !sameValue(was[k] ?? null, current[k] ?? null))) {
          stale.push({ type, key });
        }
        rows.set(key, { ...current, ...change.set } as never);
      } else {
        const { revision: _, ...was } = change.was as Record<string, unknown>;
        const { revision: __, ...now } = current;
        if (!sameValue(was, now)) stale.push({ type, key });
        rows.delete(key);
      }
    }
    (next as Lists)[type] = [...rows.values()];
  }
  return { dossier: next, stale };
}

/** The changes that take everything back. */
export function invertChanges(changes: readonly Change[]): Change[] {
  return changes.toReversed().map((change) => {
    const { type, key } = change;
    if (change.op === 'insert') return { op: 'delete', type, key, was: change.value } as Change;
    if (change.op === 'delete') return { op: 'insert', type, key, value: change.was } as Change;
    return { ...change, was: change.set, set: change.was } as Change;
  });
}

/** Racks whose contents change: the ones that hold a changed device, port or end of a cable. */
export function touchedRacks(
  before: NetworkIndex,
  after: NetworkIndex,
  changes: readonly Change[],
): string[] {
  const racks = new Set<string>();
  const nets = [before, after];
  const ofDevice = (id: string | null | undefined) => {
    for (const net of nets) {
      const rackId = id ? net.devices.get(id)?.rackId : undefined;
      if (rackId) racks.add(rackId);
    }
  };
  const ofPort = (id: string | null | undefined) => {
    for (const net of nets) ofDevice(id ? net.ports.get(id)?.deviceId : undefined);
  };
  const ofCable = (id: string) => {
    for (const net of nets) for (const end of net.endsByCable.get(id) ?? []) ofPort(end.portId);
  };
  for (const change of changes) {
    const { type, key } = change;
    if (type === 'racks') racks.add(key);
    else if (type === 'devices') ofDevice(key);
    else if (type === 'ports' || type === 'portConfigs') ofPort(key);
    else if (type === 'cables') ofCable(key);
    else if (type === 'cableEnds') {
      const values =
        'value' in change ? [change.value] : 'set' in change ? [change.was, change.set] : [change.was];
      for (const value of values) ofPort(value.portId);
      for (const net of nets) {
        const end = net.endById.get(key);
        if (end) ofCable(end.cableId);
      }
    } else if (type === 'transceivers') {
      const value = 'value' in change ? change.value : change.was;
      ofPort(value.portId ?? before.transceiverById.get(key)?.portId);
    }
  }
  return [...racks];
}

/** Carries out a command: the same code for the screen and for the server. */
export function applyCommand(
  dossier: Dossier,
  command: Pick<Command, 'changes' | 'revisions'>,
  known?: NetworkIndex,
): ApplyResult {
  const before = known ?? indexNetwork(dossier);
  const applied = applyChanges(dossier, command.changes);
  const net = indexNetwork(applied.dossier);
  const touched = touchedRacks(before, net, command.changes).filter((id) => before.racks.has(id));
  const rackIds = touched.filter((id) => before.racks.get(id)?.revision !== command.revisions[id]);
  if (rackIds.length > 0 || applied.stale.length > 0) {
    return { ok: false, error: 'conflict', rackIds, objects: applied.stale };
  }
  const problems = checkChanges(before, net, applied.dossier, command.changes);
  if (problems.length > 0) return { ok: false, error: 'invalid', problems };

  const revisions: Record<string, number> = {};
  const racks = applied.dossier.racks.map((rack) => {
    if (!touched.includes(rack.id)) return rack;
    const next = { ...rack, revision: (before.racks.get(rack.id)?.revision ?? 0) + 1 };
    revisions[rack.id] = next.revision;
    net.racks.set(rack.id, next);
    return next;
  });
  const drawing = { ...dossier.drawing, revision: dossier.drawing.revision + 1 };
  return { ok: true, dossier: { ...applied.dossier, racks, drawing }, net, revisions };
}

/** Revisions a command has to carry, as the person sees them now. */
export function revisionsFor(dossier: Dossier, changes: readonly Change[]): Record<string, number> {
  const before = indexNetwork(dossier);
  const after = indexNetwork(applyChanges(dossier, changes).dossier);
  return Object.fromEntries(
    touchedRacks(before, after, changes).flatMap((id) => {
      const rack = before.racks.get(id);
      return rack ? [[id, rack.revision] as const] : [];
    }),
  );
}

/**
 * Fits changes onto a newer version of the dossier, after a person decided to keep them. Changes to
 * records that no longer exist are left out.
 */
export function rebaseChanges(dossier: Dossier, changes: readonly Change[]): Change[] {
  return changes.flatMap((change): Change[] => {
    const rows = dossier[change.type] as Entity<EntityType>[];
    const current = rows.find((row) => keyOf(change.type, row as never) === change.key) as
      | Record<string, unknown>
      | undefined;
    if (change.op === 'insert') return current ? [] : [change];
    if (!current) return [];
    if (change.op === 'delete') return [{ ...change, was: current } as unknown as Change];
    const was = Object.fromEntries(Object.keys(change.set).map((k) => [k, current[k] ?? null]));
    return sameValue(was, change.set) ? [] : [{ ...change, was } as Change];
  });
}

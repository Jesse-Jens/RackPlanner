import type { Dossier, Entity, EntityType } from '@rackplanner/schema';
import { withOriginalIds } from './copy.ts';
import { changedFields, diffDossiers, type FieldChange } from './diff.ts';
import { indexNetwork, type NetworkIndex } from './network.ts';
import { UNKNOWN_SETTINGS } from './port-settings.ts';

/** What people see as one thing. Settings and transceivers belong to a port, ends belong to a cable. */
export const COMPARED_TYPES = [
  'sites',
  'rooms',
  'rackRows',
  'racks',
  'devices',
  'cables',
  'ports',
  'endpoints',
  'vlans',
] as const satisfies readonly EntityType[];
export type ComparedType = (typeof COMPARED_TYPES)[number];

export const DIFFERENCE_STATUSES = ['added', 'removed', 'moved', 'changed'] as const;
export type DifferenceStatus = (typeof DIFFERENCE_STATUSES)[number];

export interface ObjectDifference {
  type: ComparedType;
  /** The id in both versions below. */
  id: string;
  /** Something that moved and also changed counts as moved; its fields tell the rest. */
  status: DifferenceStatus;
  /** What is different, apart from the place. Empty for something that was added or removed. */
  fields: FieldChange[];
}

/** One side of a comparison, with ids that mean the same on the other side. */
export interface ComparedVersion {
  dossier: Dossier;
  net: NetworkIndex;
  /** Back to the id in the drawing itself, when that is another one. */
  idOf: ReadonlyMap<string, string>;
}

export interface Comparison {
  before: ComparedVersion;
  after: ComparedVersion;
  differences: ObjectDifference[];
}

/** Fields that say where something is. */
const PLACE: Partial<Record<EntityType, readonly string[]>> = {
  rooms: ['siteId'],
  rackRows: ['siteId', 'roomId'],
  racks: ['siteId', 'rowId', 'positionInRow'],
  devices: ['rackId', 'mount', 'positionU', 'shelfDeviceId', 'xMm'],
  endpoints: ['roomId'],
};
/** Not part of a design: the order of rows on the map, and who looked at the rack last. */
const LEFT_OUT = new Set(['sortOrder', 'lastCheckedAt', 'lastCheckedBy']);

const isCompared = (type: EntityType): type is ComparedType =>
  (COMPARED_TYPES as readonly EntityType[]).includes(type);

export function comparedVersion(drawing: Dossier): ComparedVersion {
  const { dossier, idOf } = withOriginalIds(drawing);
  return { dossier, net: indexNetwork(dossier), idOf };
}

/** Everything that is different between two drawings of the same customer. */
export function compareDrawings(from: Dossier, to: Dossier): Comparison {
  const before = comparedVersion(from);
  const after = comparedVersion(to);
  const found = new Map<string, ObjectDifference>();
  const note = (type: ComparedType, id: string, status: DifferenceStatus, fields: FieldChange[] = []) => {
    const known = found.get(id);
    if (!known) return found.set(id, { type, id, status, fields });
    // Added and removed say it all; moved is worth more than changed.
    if (known.status === 'changed') known.status = status;
    if (known.status === 'changed' || known.status === 'moved') known.fields.push(...fields);
    return found;
  };
  const inBoth = (id: string) => before.net.ports.has(id) && after.net.ports.has(id);

  for (const difference of diffDossiers(before.dossier, after.dossier)) {
    const { type, before: was, after: is } = difference;
    const row = (is ?? was) as { id: string; cableId?: string; portId?: string };
    if (type === 'cableEnds') {
      const cableId = row.cableId ?? '';
      const kept = before.net.cables.has(cableId) && after.net.cables.has(cableId);
      if (kept) note('cables', cableId, 'moved');
    } else if (type === 'portConfigs') {
      if (!inBoth(row.portId ?? '')) continue;
      const empty = { ...((is ?? was) as Entity<'portConfigs'>), ...UNKNOWN_SETTINGS };
      const fields = changedFields(type, was ?? empty, is ?? empty).filter((f) => f.field !== 'portId');
      if (fields.length > 0) note('ports', row.portId ?? '', 'changed', fields);
    } else if (type === 'transceivers') {
      for (const side of [was, is] as (Entity<'transceivers'> | null)[]) {
        const portId = side?.portId ?? '';
        if (!side || !inBoth(portId)) continue;
        const [a, b] = [before.net.transceivers.get(portId), after.net.transceivers.get(portId)];
        const known = found.get(portId)?.fields.some((f) => f.field === 'transceiver');
        const same = a?.kind === b?.kind && a?.connector === b?.connector && a?.speedMbps === b?.speedMbps;
        if (!known && !same) {
          const field = { field: 'transceiver', before: a?.kind ?? null, after: b?.kind ?? null };
          note('ports', portId, 'changed', [field]);
        }
      }
    } else if (isCompared(type)) {
      if (type === 'ports' && !inBoth(row.id)) continue;
      if (!was || !is) {
        note(type, row.id, was ? 'removed' : 'added');
        continue;
      }
      const place = PLACE[type] ?? [];
      const moved = difference.fields.some((f) => place.includes(f.field));
      const fields = difference.fields.filter((f) => !place.includes(f.field) && !LEFT_OUT.has(f.field));
      if (moved || fields.length > 0) note(type, row.id, moved ? 'moved' : 'changed', fields);
    }
  }
  const order = (d: ObjectDifference) => COMPARED_TYPES.indexOf(d.type);
  return { before, after, differences: [...found.values()].toSorted((a, b) => order(a) - order(b)) };
}

export interface DesignReview {
  /** What carrying out the design changes in the current drawing. */
  plan: Comparison;
  /** What happened to the current drawing after the design was made. Null when nothing did. */
  since: Comparison | null;
  /** The part of that which is not in the design, and would be lost with it. */
  missed: ObjectDifference[];
}

/** Compares a design with the current drawing, and with what that was when the design was made. */
export function reviewDesign(design: Dossier, existing: Dossier, base: Dossier | null): DesignReview {
  const plan = compareDrawings(existing, design);
  const since = base && compareDrawings(base, existing);
  if (!since || since.differences.length === 0) return { plan, since: null, missed: [] };
  const open = new Set(plan.differences.map((d) => d.id));
  return { plan, since, missed: since.differences.filter((d) => open.has(d.id)) };
}

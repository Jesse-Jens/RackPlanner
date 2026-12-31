import {
  type Dossier,
  type Drawing,
  ENTITY_TYPES,
  type Entity,
  type EntityType,
  keyOf,
} from '@rackplanner/schema';

/**
 * Every record of a copy remembers the record it came from. That is always the first one, also in a
 * copy of a copy, so two drawings of a customer can be compared however many designs lie between them.
 */

/** Fields that point at another record of the same drawing. */
const REFERENCES = [
  'siteId',
  'roomId',
  'rowId',
  'rackId',
  'shelfDeviceId',
  'deviceId',
  'endpointId',
  'pairedPortId',
  'portId',
  'cableId',
  'nativeVlanId',
  'allowedVlanIds',
] as const;

type Row = Record<string, unknown> & { id?: string; originId?: string | null };
const rowsOf = (dossier: Dossier, type: EntityType) => dossier[type] as unknown as Row[];

/** Gives every record another id and makes all references follow. */
function withIds(dossier: Dossier, idOf: (id: string) => string, change: (row: Row) => Row): Dossier {
  const lists = ENTITY_TYPES.map((type) => {
    const rows = rowsOf(dossier, type).map((row) => {
      const next: Row = change(row);
      if (row.id) next.id = idOf(row.id);
      for (const field of REFERENCES) {
        const value = row[field];
        if (typeof value === 'string') next[field] = idOf(value);
        else if (Array.isArray(value)) next[field] = value.map((id: string) => idOf(id));
      }
      return next;
    });
    return [type, rows];
  });
  return { ...dossier, ...Object.fromEntries(lists) };
}

/** Id of the first record that each copied record goes back to. Records that are no copy are left out. */
export function originalIds(dossier: Dossier): Map<string, string> {
  const originals = new Map<string, string>();
  for (const type of ENTITY_TYPES) {
    for (const { id, originId } of rowsOf(dossier, type)) if (id && originId) originals.set(id, originId);
  }
  return originals;
}

/**
 * The same drawing, with the ids of the first records. Two drawings of a customer that are brought back
 * like this can be compared as if they were two versions of one. `idOf` leads back to the own ids.
 */
export function withOriginalIds(dossier: Dossier): { dossier: Dossier; idOf: Map<string, string> } {
  const originals = originalIds(dossier);
  // The ends of a cable are known by their place on it; they do not remember where they came from.
  for (const { id, cableId, side, lane } of dossier.cableEnds) {
    originals.set(id, `${originals.get(cableId) ?? cableId}|${side}${lane}`);
  }
  const idOf = new Map([...originals].map(([own, original]) => [original, own]));
  const back = withIds(
    dossier,
    (id) => originals.get(id) ?? id,
    (row) => ({ ...row }),
  );
  return { dossier: back, idOf };
}

/** A new drawing with the same contents, in which every record remembers its origin. */
export function copyDossier(dossier: Dossier, drawing: Drawing, newId: () => string): Dossier {
  const ids = new Map(
    ENTITY_TYPES.filter((type) => type !== 'portConfigs').flatMap((type) =>
      (dossier[type] as Entity<EntityType>[]).map((row) => [keyOf(type, row as never), newId()] as const),
    ),
  );
  const { customerId, id: drawingId } = drawing;
  const copy = withIds(
    dossier,
    (id) => ids.get(id) ?? id,
    (row) => ({
      ...row,
      customerId,
      drawingId,
      ...('originId' in row && { originId: row.originId ?? row.id ?? null }),
      ...('revision' in row && { revision: 0 }),
    }),
  );
  return { ...copy, drawing };
}

/**
 * The same drawing for another place: every id is replaced, also the ones it remembers as its origin.
 * With one and the same `idOf` for all drawings of a customer they can still be compared.
 */
export function rewriteIds(dossier: Dossier, idOf: (id: string) => string): Dossier {
  const { customer, drawing } = dossier;
  const customerId = idOf(customer.id);
  const drawingId = idOf(drawing.id);
  const rows = withIds(dossier, idOf, (row) => ({
    ...row,
    customerId,
    drawingId,
    ...('originId' in row && { originId: row.originId ? idOf(row.originId) : null }),
  }));
  return {
    ...rows,
    customer: { ...customer, id: customerId },
    drawing: {
      ...drawing,
      id: drawingId,
      customerId,
      basedOnId: drawing.basedOnId ? idOf(drawing.basedOnId) : null,
    },
  };
}

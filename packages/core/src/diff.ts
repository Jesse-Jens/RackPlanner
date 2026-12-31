import {
  type Dossier,
  ENTITIES,
  ENTITY_TYPES,
  type Entity,
  type EntityType,
  keyOf,
} from '@rackplanner/schema';
import { sameValue } from './apply.ts';

export interface FieldChange {
  field: string;
  before: unknown;
  after: unknown;
}
export type Difference = {
  [T in EntityType]: {
    type: T;
    before: Entity<T> | null;
    after: Entity<T> | null;
    /** Only filled when the record exists on both sides. */
    fields: FieldChange[];
  };
}[EntityType];

const IGNORED = new Set(['id', 'customerId', 'drawingId', 'originId', 'revision']);

/** Everything that differs between two versions of the same drawing. */
export function diffDossiers(before: Dossier, after: Dossier): Difference[] {
  const differences: Difference[] = [];
  for (const type of ENTITY_TYPES) {
    if (before[type] === after[type]) continue;
    const old = new Map((before[type] as Entity<EntityType>[]).map((r) => [keyOf(type, r as never), r]));
    for (const row of after[type] as Entity<EntityType>[]) {
      const key = keyOf(type, row as never);
      const was = old.get(key);
      old.delete(key);
      if (!was) {
        differences.push({ type, before: null, after: row, fields: [] } as unknown as Difference);
        continue;
      }
      const fields = changedFields(type, was, row);
      if (fields.length > 0) {
        differences.push({ type, before: was, after: row, fields } as unknown as Difference);
      }
    }
    for (const row of old.values()) {
      differences.push({ type, before: row, after: null, fields: [] } as unknown as Difference);
    }
  }
  return differences;
}

export function changedFields(type: EntityType, before: object, after: object): FieldChange[] {
  return Object.keys(ENTITIES[type].shape).flatMap((field) => {
    if (IGNORED.has(field)) return [];
    const [a, b] = [(before as never)[field], (after as never)[field]];
    return sameValue(a, b) ? [] : [{ field, before: a, after: b }];
  });
}

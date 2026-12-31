import { z } from 'zod';
import * as s from './entities.ts';
import { zId } from './entities.ts';

/** Every kind of record that is part of a drawing, under the name of its list in the dossier. */
export const ENTITIES = {
  sites: s.zSite,
  rooms: s.zRoom,
  rackRows: s.zRackRow,
  racks: s.zRack,
  devices: s.zDevice,
  endpoints: s.zEndpoint,
  ports: s.zPort,
  vlans: s.zVlan,
  portConfigs: s.zPortConfig,
  transceivers: s.zTransceiver,
  cables: s.zCable,
  cableEnds: s.zCableEnd,
  acceptances: s.zAcceptance,
} as const;

export type EntityType = keyof typeof ENTITIES;
export type Entity<T extends EntityType> = z.infer<(typeof ENTITIES)[T]>;
export const ENTITY_TYPES = Object.keys(ENTITIES) as EntityType[];

/** A configuration belongs to its port and has no id of its own. */
export const keyOf = <T extends EntityType>(type: T, value: Entity<T>): string =>
  type === 'portConfigs' ? (value as { portId: string }).portId : (value as { id: string }).id;

/**
 * One changed record. Changes carry the old values as well, so they can be undone and so the server
 * notices when someone else changed the same thing in the meantime.
 */
export type Change = {
  [T in EntityType]:
    | { op: 'insert'; type: T; key: string; value: Entity<T> }
    | { op: 'update'; type: T; key: string; was: Partial<Entity<T>>; set: Partial<Entity<T>> }
    | { op: 'delete'; type: T; key: string; was: Entity<T> };
}[EntityType];

const zValue = z.record(z.string(), z.unknown());
const zType = z.enum(ENTITY_TYPES as [EntityType, ...EntityType[]]);

/** Only the outer shape. The values are checked per type by `parseChanges`. */
export const zCommand = z.strictObject({
  /** Chosen by the client. Sending the same command again has no effect. */
  id: z.uuid(),
  changes: z
    .array(
      z.discriminatedUnion('op', [
        z.strictObject({ op: z.literal('insert'), type: zType, key: zId, value: zValue }),
        z.strictObject({ op: z.literal('update'), type: zType, key: zId, was: zValue, set: zValue }),
        z.strictObject({ op: z.literal('delete'), type: zType, key: zId, was: zValue }),
      ]),
    )
    .min(1)
    .max(50_000),
  /** Revision of every rack this touches, as the person saw it. */
  revisions: z.record(zId, z.number().int().min(0)),
});

export interface Command {
  id: string;
  changes: Change[];
  revisions: Record<string, number>;
}

/** Decided by the server, or permanent once the record exists. */
const FIXED = new Set(['id', 'customerId', 'drawingId', 'originId', 'revision', 'deviceId', 'endpointId']);

/** Validates the values of each change. Returns null when anything is wrong. */
export function parseChanges(changes: z.output<typeof zCommand>['changes']): Change[] | null {
  const parsed: Change[] = [];
  for (const change of changes) {
    const schema = ENTITIES[change.type];
    if (change.op === 'insert') {
      const value = schema.safeParse(change.value);
      if (!value.success || keyOf(change.type, value.data as never) !== change.key) return null;
      parsed.push({ ...change, value: value.data } as Change);
    } else if (change.op === 'update') {
      const names = Object.keys(change.set);
      const set = schema.partial().safeParse(change.set);
      const known = names.every((name) => name in schema.shape && !FIXED.has(name));
      if (!set.success || !known || names.length === 0) return null;
      // Only what was sent: a missing field must not be filled with its default.
      const values = Object.fromEntries(names.map((name) => [name, (set.data as never)[name]]));
      parsed.push({ ...change, set: values } as Change);
    } else {
      parsed.push(change as unknown as Change);
    }
  }
  return parsed;
}

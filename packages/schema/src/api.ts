import { z } from 'zod';
import { zId } from './entities.ts';
import { zMount } from './enums.ts';

const zRevision = z.number().int().min(0);

export const zPlaceDeviceRequest = z.strictObject({
  modelId: zId,
  name: z.string().trim().min(1).max(120),
  mount: zMount,
  positionU: z.number().int().min(1).max(52).nullable(),
  shelfDeviceId: zId.nullable().default(null),
  xMm: z.number().nullable().default(null),
  expectedRevision: zRevision,
});

export const zMoveDeviceRequest = z.strictObject({
  mount: zMount,
  positionU: z.number().int().min(1).max(52).nullable(),
  expectedRevision: zRevision,
});

export const zRemoveDeviceRequest = z.strictObject({
  expectedRevision: zRevision,
  /** Must be true to remove a device that still has cables; those cables are removed as well. */
  removeCables: z.boolean().default(false),
});

export type PlaceDeviceRequest = z.input<typeof zPlaceDeviceRequest>;
export type MoveDeviceRequest = z.input<typeof zMoveDeviceRequest>;
export type RemoveDeviceRequest = z.input<typeof zRemoveDeviceRequest>;

export type Role = 'admin' | 'technician' | 'reader' | 'customer';
export interface SessionUser {
  id: string;
  name: string;
  role: Role;
}
export interface AppInfo {
  appName: string;
  sourceUrl: string;
  user: SessionUser;
}

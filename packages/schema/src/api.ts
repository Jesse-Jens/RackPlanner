import { z } from 'zod';
import { CABLE_KINDS, CABLE_STATUSES, zMount } from './enums.ts';
import { zId } from './entities.ts';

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

export const zConnectRequest = z.strictObject({
  kind: z.enum(CABLE_KINDS),
  label: z.string().trim().max(80).default(''),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  status: z.enum(CABLE_STATUSES).default('connected'),
  portA: zId,
  portsB: z.array(zId).min(1).max(8),
});

export type PlaceDeviceRequest = z.input<typeof zPlaceDeviceRequest>;
export type MoveDeviceRequest = z.input<typeof zMoveDeviceRequest>;
export type RemoveDeviceRequest = z.input<typeof zRemoveDeviceRequest>;
export type ConnectRequest = z.input<typeof zConnectRequest>;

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

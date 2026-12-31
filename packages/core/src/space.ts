import type { Device, DeviceModelDefinition, Face, Rack } from '@rackplanner/schema';
import { cachedLayout, faceHeightMm } from './layout.ts';
import { type PlacedItem, sideOf, verticalSide } from './placement.ts';
import { HALF_FRONT_MM, U_MM } from './units.ts';

/**
 * Rack space, in millimetres: x to the right and y up when standing in front of the rack,
 * z towards the viewer. Origin: centre of the rack, bottom of U1, front rail plane.
 * Row space is the same with x shifted per rack.
 */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Drawn depth for devices whose real depth is unknown. Never used in checks. */
export const ASSUMED_DEPTH_MM = 250;
/** Faceplates and connectors start this far in front of the rail. */
export const FACE_OFFSET_MM = 2;
export const RACK_GAP_MM = 20;
/** Top of the plate of a shelf, above the bottom of its U. */
const SHELF_TOP_MM = 5.5;

export interface DevicePose {
  /** +1 when the device's front looks to the front of the rack, -1 when it looks to the rear. */
  facing: 1 | -1;
  centerX: number;
  bottomY: number;
  heightMm: number;
  widthMm: number;
  depthMm: number;
  depthKnown: boolean;
  /** z of the front and rear face of the chassis. */
  frontZ: number;
  rearZ: number;
  /** Hangs upright beside the rear rails. */
  upright: boolean;
}

/** x of the middle of an upright power strip: in the side of the cabinet, or against an open frame. */
function uprightX(rack: Pick<Rack, 'widthMm'>, device: PlacedItem): number {
  const half = device.model.widthMm / 2;
  return verticalSide(device) * Math.max(rack.widthMm / 2 - half - 6, HALF_FRONT_MM - 4 + half);
}

export function devicePose(
  rack: Pick<Rack, 'railDistanceMm' | 'widthMm'>,
  device: PlacedItem,
  items: readonly PlacedItem[],
): DevicePose {
  const def = device.model;
  const upright = device.mount === 'vertical_rear';
  const onShelf = device.mount === 'shelf';
  const facing = upright || sideOf(device, items) === 'rear' ? -1 : 1;
  const depthMm = def.depthMm ?? (upright ? 60 : ASSUMED_DEPTH_MM);
  // An upright strip hangs behind the rail with its outlets towards the rear door.
  const railZ = facing === 1 ? FACE_OFFSET_MM : -rack.railDistanceMm - FACE_OFFSET_MM;
  const frontZ = upright ? railZ - depthMm : railZ;
  const centerX = upright
    ? uprightX(rack, device)
    : onShelf
      ? facing * (-HALF_FRONT_MM + 20 + (device.xMm ?? 0) + def.widthMm / 2)
      : 0;
  return {
    facing,
    centerX,
    bottomY: ((device.positionU ?? 1) - 1) * U_MM + (onShelf && def.uHeight === 0 ? SHELF_TOP_MM : 0),
    heightMm: faceHeightMm(def),
    widthMm: def.widthMm,
    depthMm,
    depthKnown: def.depthMm !== null,
    frontZ,
    rearZ: frontZ - facing * depthMm,
    upright,
  };
}

/** Converts face coordinates to rack space. `out` is the direction the face looks in along z. */
export function facePoint(pose: DevicePose, face: Face, xMm: number, yMm: number): Vec3 & { out: 1 | -1 } {
  const out = (face === 'front' ? pose.facing : -pose.facing) as 1 | -1;
  return {
    x: pose.centerX + out * (xMm - pose.widthMm / 2),
    y: pose.bottomY + pose.heightMm - yMm,
    z: face === 'front' ? pose.frontZ : pose.rearZ,
    out,
  };
}

export interface PortAnchor extends Vec3 {
  out: 1 | -1;
  /** Order of the port column on its face, counted from the nearest side of the rack. */
  rank: number;
  row: number;
  pose: DevicePose;
}

/** Position of a port in rack space, or null when the model no longer has it. */
export function portAnchor(
  pose: DevicePose,
  def: DeviceModelDefinition,
  modelKey: string,
): PortAnchor | null {
  const { ports } = cachedLayout(def);
  const port = ports.find((p) => p.key === modelKey);
  if (!port) return null;
  const point = facePoint(pose, port.face, port.xMm, port.yMm);
  const half = def.widthMm / 2;
  const fromEdge = Math.min(port.xMm, def.widthMm - port.xMm);
  const onLeft = port.xMm < half;
  const columns = new Set(
    ports
      .filter((p) => p.face === port.face && p.xMm < half === onLeft)
      .map((p) => Math.round(Math.min(p.xMm, def.widthMm - p.xMm) * 10)),
  );
  const mine = Math.round(fromEdge * 10);
  const rank = [...columns].filter((c) => c < mine).length;
  return { ...point, rank, row: port.row, pose };
}

/** x of each rack centre when the racks of one row stand side by side. */
export function rowOffsets(
  racks: readonly Pick<Rack, 'id' | 'widthMm' | 'positionInRow'>[],
): Map<string, number> {
  const sorted = racks.toSorted((a, b) => a.positionInRow - b.positionInRow);
  const total = sorted.reduce((sum, r) => sum + r.widthMm, 0) + RACK_GAP_MM * Math.max(0, sorted.length - 1);
  const offsets = new Map<string, number>();
  let left = -total / 2;
  for (const rack of sorted) {
    offsets.set(rack.id, left + rack.widthMm / 2);
    left += rack.widthMm + RACK_GAP_MM;
  }
  return offsets;
}

export type RackDevice = Pick<
  Device,
  'id' | 'rackId' | 'mount' | 'positionU' | 'shelfDeviceId' | 'xMm' | 'model'
>;

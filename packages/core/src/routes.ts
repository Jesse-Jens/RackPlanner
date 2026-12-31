import type { Cable, CableKind, Dossier, Rack } from '@rackplanner/schema';
import { orderLengthMm } from './length.ts';
import type { NetworkIndex } from './network.ts';
import { type PlacedItem, uRange } from './placement.ts';
import { type DevicePose, devicePose, type PortAnchor, portAnchor, rowOffsets, type Vec3 } from './space.ts';
import { HALF_FRONT_MM, U_MM } from './units.ts';

export const CABLE_RADIUS_MM: Record<CableKind, number> = {
  cat5e: 2.6,
  cat6: 2.8,
  cat6a: 3.1,
  'fiber-om3': 1.3,
  'fiber-om4': 1.3,
  'fiber-os2': 1.3,
  dac: 2.6,
  'dac-breakout': 2.4,
  console: 2.4,
  usb: 2.2,
  'power-c13-c14': 3.8,
  'power-c19-c20': 4.6,
  'power-schuko-c13': 3.8,
  'power-other': 3.8,
  other: 2.6,
};

/** How far a cable sticks straight out before its first bend; longer than any plug. */
const EXIT_MM = 46;
/** Distance between neighbouring cables in a bundle. */
const PITCH_MM = 7;
const TRAY_ABOVE_RACK_MM = 90;

export interface CableRoute {
  cableId: string;
  lane: number;
  points: Vec3[];
  /** Set when the cable leaves the drawn row: where it ends and which port is on the other side. */
  exit: { at: Vec3; farPortId: string | null } | null;
  /** Only known when both ends are in this row. */
  lengthMm: number | null;
}

interface End {
  anchor: PortAnchor;
  rack: Rack;
  offsetX: number;
  deviceId: string;
}

interface RowContext {
  net: NetworkIndex;
  offsets: Map<string, number>;
  poses: Map<string, DevicePose>;
  /** Per rack: cable managers and brush panels with the U they are in. */
  helpers: Map<string, { u: number; side: 1 | -1; kind: 'manager' | 'brush'; pose: DevicePose }[]>;
  /** Upright power strips, as "rack id|side". Cables run along the inside of them. */
  uprights: Map<string, DevicePose>;
}

function buildContext(net: NetworkIndex, racks: readonly Rack[]): RowContext {
  const poses: RowContext['poses'] = new Map();
  const helpers: RowContext['helpers'] = new Map();
  const uprights: RowContext['uprights'] = new Map();
  for (const rack of racks) {
    const items: PlacedItem[] = net.devicesByRack.get(rack.id) ?? [];
    const list: { u: number; side: 1 | -1; kind: 'manager' | 'brush'; pose: DevicePose }[] = [];
    for (const item of items) {
      const pose = devicePose(rack, item, items);
      poses.set(item.id, pose);
      if (pose.upright) uprights.set(`${rack.id}|${Math.sign(pose.centerX)}`, pose);
      const { category } = item.model;
      const range = uRange(item);
      if (range && (category === 'cable_manager' || category === 'brush_panel')) {
        list.push({
          u: range.low,
          side: pose.facing,
          kind: category === 'brush_panel' ? 'brush' : 'manager',
          pose,
        });
      }
    }
    helpers.set(rack.id, list);
  }
  return { net, offsets: rowOffsets(racks), poses, helpers, uprights };
}

function resolveEnd(ctx: RowContext, portId: string | null): End | null {
  const port = portId ? ctx.net.ports.get(portId) : undefined;
  const device = port?.deviceId ? ctx.net.devices.get(port.deviceId) : undefined;
  if (!port || !device) return null;
  const rack = ctx.net.racks.get(device.rackId);
  const pose = ctx.poses.get(device.id);
  const offsetX = rack && ctx.offsets.get(rack.id);
  if (!rack || !pose || offsetX === undefined) return null;
  const anchor = portAnchor(pose, device.model, port.modelKey);
  return anchor && { anchor, rack, offsetX, deviceId: device.id };
}

const gutterX = (rack: Rack) => {
  const free = rack.widthMm / 2 - HALF_FRONT_MM;
  return {
    inner: HALF_FRONT_MM + Math.min(12, free / 3),
    columns: Math.max(3, Math.floor(Math.min(free - 14, 84) / PITCH_MM)),
  };
};

/** Hands out bundle positions per gutter. Cables are routed in id order, so the result never depends on load order. */
class Slots {
  readonly #used = new Map<string, number>();
  next(key: string): number {
    const slot = this.#used.get(key) ?? 0;
    this.#used.set(key, slot + 1);
    return slot;
  }
}

function managerNear(ctx: RowContext, end: End, towardsY: number) {
  const { anchor } = end;
  const low = Math.round(anchor.pose.bottomY / U_MM) + 1;
  const high = low + Math.round(anchor.pose.heightMm / U_MM) - 1;
  const wanted = towardsY >= anchor.y ? [high + 1, low - 1] : [low - 1, high + 1];
  const managers = (ctx.helpers.get(end.rack.id) ?? []).filter(
    (h) => h.kind === 'manager' && h.side === anchor.out,
  );
  return wanted.map((u) => managers.find((m) => m.u === u)).find((m) => m !== undefined);
}

interface Leg {
  /** From the port up to and including the point where the cable reaches the gutter. */
  points: Vec3[];
  /** Height and depth at which it runs sideways. */
  y: number;
  z: number;
  managerU: number | null;
}

/** Port, straight out, up or down to the edge of the device (or into a cable manager). */
function leavePort(ctx: RowContext, end: End, towardsY: number): Leg {
  const { anchor, offsetX } = end;
  const x = anchor.x + offsetX;
  if (anchor.pose.upright) {
    const z = anchor.z + anchor.out * EXIT_MM;
    const { y } = anchor;
    return {
      points: [
        { x, y, z: anchor.z },
        { x, y, z },
      ],
      y,
      z,
      managerU: null,
    };
  }
  const manager = managerNear(ctx, end, towardsY);
  const layer = anchor.rank % 4;
  const depth = Math.floor(anchor.rank / 4);
  const z = anchor.z + anchor.out * (EXIT_MM + depth * PITCH_MM + anchor.row * 3);
  const up = manager ? manager.pose.bottomY > anchor.pose.bottomY : towardsY >= anchor.y;
  const edge = up ? anchor.pose.bottomY + anchor.pose.heightMm : anchor.pose.bottomY;
  const y = manager
    ? manager.pose.bottomY + U_MM / 2 + (layer - 1.5) * PITCH_MM
    : edge + (up ? 1 : -1) * (layer - 1.5) * (PITCH_MM - 1);
  const shiftedX = x + (anchor.row === 0 ? 3 : -3);
  return {
    points: [
      { x, y: anchor.y, z: anchor.z },
      { x, y: anchor.y, z: anchor.z + anchor.out * (EXIT_MM - 10) },
      { x: shiftedX, y: anchor.y, z },
      { x: shiftedX, y, z },
    ],
    y,
    z,
    managerU: manager?.u ?? null,
  };
}

const lastX = (leg: Leg) => (leg.points.at(-1) as Vec3).x;

function gutterPoint(
  ctx: RowContext,
  slots: Slots,
  end: End,
  sx: 1 | -1,
  z: number,
): { x: number; dz: number } {
  const zone = z > 0 ? 'front' : z < -end.rack.railDistanceMm ? 'rear' : 'inside';
  const { inner, columns } = gutterX(end.rack);
  const slot = slots.next(`${end.rack.id}|${sx}|${zone}`);
  const upright = zone === 'rear' ? ctx.uprights.get(`${end.rack.id}|${sx}`) : undefined;
  if (upright) {
    const edge = Math.abs(upright.centerX) - upright.widthMm / 2 - 8;
    return {
      x: end.offsetX + sx * (edge - (slot % 6) * PITCH_MM),
      dz: -Math.floor(slot / 6) * PITCH_MM,
    };
  }
  return {
    x: end.offsetX + sx * (inner + (slot % columns) * PITCH_MM),
    dz: Math.floor(slot / columns) * PITCH_MM * (z > 0 ? 1 : -1),
  };
}

function routeInRack(ctx: RowContext, slots: Slots, a: End, b: End): Vec3[] {
  const legA = leavePort(ctx, a, b.anchor.y);
  const legB = leavePort(ctx, b, a.anchor.y);
  const back = legB.points.toReversed();
  const sameSide = a.anchor.out === b.anchor.out && Math.abs(legA.z - legB.z) < 80;

  // Both devices border the same cable manager: no detour through the side of the rack.
  if (sameSide && legA.managerU !== null && legA.managerU === legB.managerU) return [...legA.points, ...back];

  const middle = (lastX(legA) + lastX(legB)) / 2 - a.offsetX;
  const crossesRack = a.anchor.out !== b.anchor.out && Math.abs(legA.z - legB.z) > 300;
  const brush = crossesRack ? nearestBrush(ctx, a) : undefined;
  const strip = [a, b].find((end) => end.anchor.pose.upright);
  const sx = (strip ? strip.anchor.x : middle) >= 0 ? 1 : -1;
  if (brush) {
    const slot = slots.next(`${a.rack.id}|brush|${brush.u}`);
    const x = a.offsetX + ((slot % 24) - 11.5) * (PITCH_MM + 1);
    const y = brush.pose.bottomY + U_MM / 2 + ([0, 1, -1][Math.floor(slot / 24) % 3] ?? 0) * PITCH_MM;
    const beside = (end: End, leg: Leg) => runBeside(ctx, slots, end, leg, sx, y);
    return [
      ...legA.points,
      ...beside(a, legA),
      { x, y, z: legA.z },
      { x, y, z: legB.z },
      ...beside(b, legB).toReversed(),
      ...back,
    ];
  }

  const g = gutterPoint(ctx, slots, a, sx, legA.z);
  // Along an upright strip the bundle stays behind its outlets instead of going through its housing.
  const zg = (strip ? Math.min(legA.z, legB.z) : legA.z) + g.dz;
  const points = [
    ...legA.points,
    { x: g.x, y: legA.y, z: legA.z },
    { x: g.x, y: legA.y, z: zg },
    { x: g.x, y: legB.y, z: zg },
  ];
  points.push({ x: g.x, y: legB.y, z: legB.z }, ...back);
  return points;
}

/** Past other devices a cable goes through the side of the rack, not straight across their ports. */
function runBeside(ctx: RowContext, slots: Slots, end: End, leg: Leg, sx: 1 | -1, y: number): Vec3[] {
  if (Math.abs(leg.y - y) < 1.5 * U_MM) return [];
  const g = gutterPoint(ctx, slots, end, sx, leg.z);
  return [
    { x: g.x, y: leg.y, z: leg.z },
    { x: g.x, y, z: leg.z },
  ];
}

function nearestBrush(ctx: RowContext, end: End) {
  return (ctx.helpers.get(end.rack.id) ?? [])
    .filter((h) => h.kind === 'brush')
    .toSorted((p, q) => Math.abs(p.pose.bottomY - end.anchor.y) - Math.abs(q.pose.bottomY - end.anchor.y))[0];
}

/** Through the gutter to the top of the rack. */
function riseToTop(ctx: RowContext, slots: Slots, end: End, sx: 1 | -1): Vec3[] {
  const leg = leavePort(ctx, end, Number.POSITIVE_INFINITY);
  const g = gutterPoint(ctx, slots, end, sx, leg.z);
  const top = end.rack.heightU * U_MM + TRAY_ABOVE_RACK_MM;
  const z = leg.z + g.dz;
  return [...leg.points, { x: g.x, y: leg.y, z: leg.z }, { x: g.x, y: leg.y, z }, { x: g.x, y: top, z }];
}

function routeBetweenRacks(ctx: RowContext, slots: Slots, a: End, b: End): Vec3[] {
  const sx = b.offsetX >= a.offsetX ? 1 : -1;
  const up = riseToTop(ctx, slots, a, sx);
  const down = riseToTop(ctx, slots, b, -sx as 1 | -1);
  const slot = slots.next('tray');
  const from = up.pop() as Vec3;
  const to = down.pop() as Vec3;
  const y = Math.max(from.y, to.y) + (slot % 6) * PITCH_MM;
  const z = -a.rack.railDistanceMm / 2 + (Math.floor(slot / 6) % 24) * PITCH_MM;
  return [...up, { ...from, y }, { x: from.x, y, z }, { x: to.x, y, z }, { ...to, y }, ...down.toReversed()];
}

function routeOut(ctx: RowContext, slots: Slots, end: End): Vec3[] {
  const sx = end.anchor.x >= 0 ? 1 : -1;
  return riseToTop(ctx, slots, end, sx);
}

function dedupe(points: readonly Vec3[]): Vec3[] {
  return points.filter((p, i) => {
    const q = points[i - 1];
    return !q || Math.abs(p.x - q.x) + Math.abs(p.y - q.y) + Math.abs(p.z - q.z) > 0.5;
  });
}

export function polylineLength(points: readonly Vec3[]): number {
  let sum = 0;
  for (const [i, p] of points.entries()) {
    const q = points[i - 1];
    if (q) sum += Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);
  }
  return sum;
}

/** Routes every cable that touches the given racks (which must be one row). */
export function routeCables(
  net: NetworkIndex,
  racks: readonly Rack[],
  cables: Iterable<Cable>,
): CableRoute[] {
  const ctx = buildContext(net, racks);
  const slots = new Slots();
  const routes: CableRoute[] = [];
  for (const cable of [...cables].toSorted((p, q) => (p.id < q.id ? -1 : 1))) {
    const ends = net.endsByCable.get(cable.id) ?? [];
    const sideA = ends.find((e) => e.side === 'A');
    for (const sideB of ends.filter((e) => e.side === 'B')) {
      const a = resolveEnd(ctx, sideA?.portId ?? null);
      const b = resolveEnd(ctx, sideB.portId);
      const base = { cableId: cable.id, lane: sideB.lane };
      if (a && b) {
        const raw =
          a.rack.id === b.rack.id ? routeInRack(ctx, slots, a, b) : routeBetweenRacks(ctx, slots, a, b);
        const points = dedupe(raw);
        routes.push({ ...base, points, exit: null, lengthMm: polylineLength(points) });
      } else if (a || b) {
        const points = dedupe(routeOut(ctx, slots, (a ?? b) as End));
        const farPortId = (a ? sideB.portId : sideA?.portId) ?? null;
        routes.push({ ...base, points, exit: { at: points.at(-1) as Vec3, farPortId }, lengthMm: null });
      }
    }
  }
  return routes;
}

/** Length to order for cables that run inside one row of racks. Others are missing from the result. */
export function calculatedLengths(
  net: NetworkIndex,
  dossier: Pick<Dossier, 'racks' | 'rackRows' | 'cables'>,
  wanted?: ReadonlySet<string>,
  slackMm?: number,
): Map<string, number> {
  const rackAt = (portId: string | null) =>
    net.devices.get(net.ports.get(portId ?? '')?.deviceId ?? '')?.rackId;
  const rows = new Set(
    [...(wanted ?? net.cables.keys())].flatMap((id) =>
      (net.endsByCable.get(id) ?? []).flatMap((e) => net.racks.get(rackAt(e.portId) ?? '')?.rowId ?? []),
    ),
  );
  const lengths = new Map<string, number>();
  for (const rowId of rows) {
    const racks = dossier.racks.filter((r) => r.rowId === rowId);
    for (const { cableId, lengthMm } of routeCables(net, racks, dossier.cables)) {
      if (lengthMm === null || (wanted && !wanted.has(cableId))) continue;
      const length = orderLengthMm(lengthMm, slackMm);
      lengths.set(cableId, Math.max(length, lengths.get(cableId) ?? 0));
    }
  }
  return lengths;
}

/**
 * Rounds the corners of a route. Straight parts stay a single segment, so the tube that is
 * drawn from this needs few triangles.
 */
export function smoothRoute(points: readonly Vec3[], radiusMm = 24, stepsPerCorner = 4): Vec3[] {
  const out: Vec3[] = [];
  for (const [i, p] of points.entries()) {
    const prev = points[i - 1];
    const next = points[i + 1];
    if (!prev || !next) {
      out.push(p);
      continue;
    }
    const inLen = Math.hypot(p.x - prev.x, p.y - prev.y, p.z - prev.z);
    const outLen = Math.hypot(next.x - p.x, next.y - p.y, next.z - p.z);
    const r = Math.min(radiusMm, inLen / 2, outLen / 2);
    const start = lerp(p, prev, r / inLen);
    const end = lerp(p, next, r / outLen);
    for (let s = 0; s <= stepsPerCorner; s++) {
      const t = s / stepsPerCorner;
      out.push(lerp(lerp(start, p, t), lerp(p, end, t), t));
    }
  }
  return dedupe(out);
}

function lerp(a: Vec3, b: Vec3, t: number): Vec3 {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
}

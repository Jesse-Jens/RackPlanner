import {
  cachedLayout,
  type DifferenceStatus,
  type NetworkIndex,
  type ObjectDifference,
  portLabel,
  sideOf,
} from '@rackplanner/core';
import type { Device, Face, Rack } from '@rackplanner/schema';
import type { Highlight } from '../store.ts';
import { buildScene, type SceneData, tintScene } from './build.ts';
import type { Label } from './SceneLabels.tsx';

/** What a comparison of two drawings looks like in 3D. Plain data, so it can be tested without a GPU. */

/** Always shown together with a sign and a word. */
export const DIFFERENCE_COLORS: Record<DifferenceStatus, string> = {
  added: '#1f9d55',
  removed: '#cf3a2f',
  moved: '#2f72d6',
  changed: '#c98a00',
};
export const DIFFERENCE_SIGNS: Record<DifferenceStatus, string> = {
  added: '+',
  removed: '−',
  moved: '↔',
  changed: '~',
};

const NONE: ReadonlySet<string> = new Set();
const lit = (items: Partial<Highlight>): Highlight => ({
  portIds: NONE,
  cableIds: NONE,
  deviceIds: NONE,
  ...items,
});

export interface Spot {
  rackId: string;
  /** The side of the rack where it can be seen. */
  side: Face;
  items: Highlight;
}

const other = (face: Face): Face => (face === 'front' ? 'rear' : 'front');

function deviceSide(net: NetworkIndex, device: Device): Face {
  const side = sideOf(device, net.devicesByRack.get(device.rackId) ?? []);
  return side === 'rear' || device.mount === 'vertical_rear' ? 'rear' : 'front';
}

/** From which side of which rack a port can be seen. */
export function portSpot(net: NetworkIndex, portId: string | null): Omit<Spot, 'items'> | null {
  const port = net.ports.get(portId ?? '');
  const device = net.devices.get(port?.deviceId ?? '');
  if (!port || !device) return null;
  const side = deviceSide(net, device);
  const face = cachedLayout(device.model).ports.find((p) => p.key === port.modelKey)?.face ?? 'front';
  return { rackId: device.rackId, side: face === 'front' ? side : other(side) };
}

/** Where to look for something in this version. Null when it is not in a rack, or not in this version. */
export function spotOf(net: NetworkIndex, { type, id }: Pick<ObjectDifference, 'type' | 'id'>): Spot | null {
  if (type === 'racks') {
    if (!net.racks.has(id)) return null;
    const deviceIds = new Set((net.devicesByRack.get(id) ?? []).map((d) => d.id));
    return { rackId: id, side: 'front', items: lit({ deviceIds }) };
  }
  if (type === 'devices') {
    const device = net.devices.get(id);
    if (!device) return null;
    return {
      rackId: device.rackId,
      side: deviceSide(net, device),
      items: lit({ deviceIds: new Set([id]) }),
    };
  }
  if (type === 'ports') {
    const spot = portSpot(net, id);
    return spot && { ...spot, items: lit({ portIds: new Set([id]) }) };
  }
  if (type === 'cables') {
    const portIds = (net.endsByCable.get(id) ?? []).flatMap((e) => e.portId ?? []);
    const spots = portIds.map((portId) => portSpot(net, portId)).filter((s) => s !== null);
    if (!spots[0]) return null;
    return { ...spots[0], items: lit({ cableIds: new Set([id]), portIds: new Set(portIds) }) };
  }
  return null;
}

/** Everything these differences are about, for the parts of the scene that keep their colour. */
export function litBy(net: NetworkIndex, differences: readonly ObjectDifference[]): Highlight {
  const deviceIds = new Set<string>();
  const portIds = new Set<string>();
  const cableIds = new Set<string>();
  for (const { type, id } of differences) {
    if (type === 'devices') deviceIds.add(id);
    if (type === 'cables') cableIds.add(id);
    if (type === 'ports') portIds.add(id);
    if (type === 'racks') for (const d of net.devicesByRack.get(id) ?? []) deviceIds.add(d.id);
  }
  return { deviceIds, portIds, cableIds };
}

/** One row of racks in one of the two versions, with what is different in the colour of its status. */
export function comparedScene(
  net: NetworkIndex,
  racks: readonly Rack[],
  differences: readonly ObjectDifference[],
): SceneData {
  const colorsOf = (type: ObjectDifference['type']) =>
    new Map(
      differences.filter((d) => d.type === type).map((d) => [d.id, DIFFERENCE_COLORS[d.status]] as const),
    );
  return tintScene(buildScene(net, racks), { devices: colorsOf('devices'), cables: colorsOf('cables') });
}

/** Names next to what is different, with the sign of the status. With one thing chosen, only that. */
export function comparedLabels(
  net: NetworkIndex,
  data: SceneData,
  differences: readonly ObjectDifference[],
  chosen: ObjectDifference | null,
  side: Face,
): Label[] {
  const labels: Label[] = [];
  const add = (key: string, name: string, at: Label['at'], tone: DifferenceStatus) =>
    labels.push({ key, text: `${DIFFERENCE_SIGNS[tone]} ${name}`, at, tone, portId: null });
  const portIds = chosen ? (spotOf(net, chosen)?.items.portIds ?? NONE) : NONE;
  for (const portId of chosen ? portIds : []) {
    const at = data.portCentres.get(portId);
    if (at) add(portId, portLabel(net, portId), at, chosen?.status ?? 'changed');
  }
  for (const { type, id, status } of chosen ? [chosen] : differences) {
    if (type !== 'devices') continue;
    const bodies = data.pickBodies.filter((b) => b.deviceId === id);
    if (bodies.length === 0) continue;
    const [left, right] = [Math.min(...bodies.map((b) => b.min.x)), Math.max(...bodies.map((b) => b.max.x))];
    const [low, high] = [Math.min(...bodies.map((b) => b.min.y)), Math.max(...bodies.map((b) => b.max.y))];
    const z =
      side === 'front' ? Math.max(...bodies.map((b) => b.max.z)) : Math.min(...bodies.map((b) => b.min.z));
    const at = { x: (left + right) / 2, y: (low + high) / 2, z };
    add(id, net.devices.get(id)?.name ?? '?', at, status);
  }
  return labels;
}

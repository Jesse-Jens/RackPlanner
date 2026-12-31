import type { Device } from '@rackplanner/schema';
import type { NetworkIndex } from './network.ts';

/** Power is real cabling: device → power strip → UPS → wall socket or group. */

export type PowerSource =
  | { kind: 'device'; id: string }
  /** A socket or group of the building. */
  | { kind: 'mains'; id: string }
  /** There is a cable, but where it goes was not recorded. */
  | { kind: 'unknown' };

export interface PowerFeed {
  inletId: string;
  cableId: string;
  source: PowerSource;
}

export interface PowerNode {
  device: Device;
  inlets: number;
  outlets: number;
  /** Only inlets with a cable. */
  feeds: PowerFeed[];
}

const nodeCache = new WeakMap<NetworkIndex, Map<string, PowerNode>>();

/** Every device with a power inlet or outlet, and where it gets its power. */
export function powerNodes(net: NetworkIndex): ReadonlyMap<string, PowerNode> {
  const known = nodeCache.get(net);
  if (known) return known;
  const nodes = new Map<string, PowerNode>();
  const sourceOf = (cableId: string, side: string): PowerSource => {
    const far = net.endsByCable.get(cableId)?.find((e) => e.side !== side);
    const port = net.ports.get(far?.portId ?? '');
    if (port?.deviceId && port.function === 'power_out') return { kind: 'device', id: port.deviceId };
    if (port?.endpointId) return { kind: 'mains', id: port.endpointId };
    return { kind: 'unknown' };
  };
  for (const device of net.devices.values()) {
    const ports = net.portsByOwner.get(device.id) ?? [];
    const inlets = ports.filter((p) => p.function === 'power_in');
    const outlets = ports.filter((p) => p.function === 'power_out').length;
    if (inlets.length + outlets === 0) continue;
    const feeds = inlets.flatMap((port): PowerFeed[] => {
      const end = net.endByPort.get(port.id);
      if (!end) return [];
      return [{ inletId: port.id, cableId: end.cableId, source: sourceOf(end.cableId, end.side) }];
    });
    nodes.set(device.id, { device, inlets: inlets.length, outlets, feeds });
  }
  nodeCache.set(net, nodes);
  return nodes;
}

export interface PowerLoad {
  device: Device;
  /** What it can supply: the maximum power of a UPS or power strip. Null when unknown. */
  capacityWatts: number | null;
  /**
   * Sum of the maxima of everything behind it. A device with two supplies counts in full on both sides,
   * because each side has to carry it alone when the other fails.
   */
  maxWatts: number;
  consumers: Device[];
  /** Consumers whose maximum is not known; they are not in the sum. */
  unknown: Device[];
  /** Null when nothing was measured. */
  measuredWatts: number | null;
  /** Read from this device itself, or added up from what is behind it. */
  measuredBy: 'meter' | 'sum' | null;
  /** Consumers that are missing in a measured sum. */
  unmeasured: number;
}

function consumersOf(
  children: ReadonlyMap<string, PowerNode[]>,
  deviceId: string,
  seen: Set<string>,
): Device[] {
  return (children.get(deviceId) ?? []).flatMap((node) => {
    if (seen.has(node.device.id)) return [];
    seen.add(node.device.id);
    return node.outlets > 0 ? consumersOf(children, node.device.id, seen) : [node.device];
  });
}

/** Load of every UPS and power strip. */
export function powerLoads(net: NetworkIndex): PowerLoad[] {
  const nodes = [...powerNodes(net).values()];
  const children = new Map<string, PowerNode[]>();
  for (const node of nodes) {
    const sources = new Set(node.feeds.flatMap(({ source }) => (source.kind === 'device' ? source.id : [])));
    for (const id of sources) children.set(id, [...(children.get(id) ?? []), node]);
  }
  return nodes
    .filter((node) => node.outlets > 0)
    .map(({ device }) => {
      const consumers = consumersOf(children, device.id, new Set([device.id]));
      const sum = (of: (d: Device) => number | null) => consumers.reduce((n, d) => n + (of(d) ?? 0), 0);
      const measured = consumers.filter((d) => d.measuredWatts !== null).length;
      const meter = device.measuredWatts;
      return {
        device,
        capacityWatts: device.model.power.maxWatts,
        maxWatts: Math.round(sum((d) => d.model.power.maxWatts)),
        consumers,
        unknown: consumers.filter((d) => d.model.power.maxWatts === null),
        measuredWatts: meter ?? (measured > 0 ? Math.round(sum((d) => d.measuredWatts)) : null),
        measuredBy: meter !== null ? 'meter' : measured > 0 ? 'sum' : null,
        unmeasured: meter !== null ? 0 : consumers.length - measured,
      };
    });
}

/** Share of what a UPS or power strip can supply, in whole percents. Null when that is not known. */
export const loadPercent = (load: Pick<PowerLoad, 'capacityWatts'>, watts: number): number | null =>
  load.capacityWatts === null ? null : Math.round((watts / load.capacityWatts) * 100);

/**
 * What a device cannot do without: every UPS, power strip and group that all of its supplies have in
 * common, the nearest first. With one supply that is everything on the way to the wall.
 */
export function sharedSources(net: NetworkIndex, deviceId: string): string[] {
  const nodes = powerNodes(net);
  const memo = new Map<string, string[]>();
  const shared = (id: string): string[] => {
    const known = memo.get(id);
    if (known) return known;
    // Also ends a circle of power strips that feed each other.
    memo.set(id, []);
    const perFeed = (nodes.get(id)?.feeds ?? []).map(({ source }) =>
      source.kind === 'unknown'
        ? []
        : source.kind === 'mains'
          ? [source.id]
          : [source.id, ...shared(source.id)],
    );
    const [first = [], ...rest] = perFeed;
    const common = first.filter((one) => rest.every((other) => other.includes(one)));
    memo.set(id, common);
    return common;
  };
  return shared(deviceId);
}

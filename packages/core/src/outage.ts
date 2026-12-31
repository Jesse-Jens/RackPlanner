import type { Port } from '@rackplanner/schema';
import type { NetworkIndex } from './network.ts';
import { hasSettings, type Wire, wiresOf } from './port-settings.ts';
import { powerNodes } from './power.ts';
import { FORWARDS, type TracePath } from './trace.ts';

/**
 * What stops working when one thing fails. This follows the recorded cables only: a second path counts
 * as a working one, whether or not the protocols on the devices would really switch over to it.
 */

/** Something that can fail: a device, a cable, or a socket or group of the building. */
export interface OutageCause {
  kind: 'device' | 'cable' | 'endpoint';
  id: string;
}

export interface Loss {
  kind: 'device' | 'endpoint';
  id: string;
  power: boolean;
  /** The connection to the gateway. */
  gateway: boolean;
}

/** One path from a network port to whatever is at the other side. */
interface Link {
  /** The device at the other side, if there is one. */
  to: string | null;
  endpoints: string[];
  cables: string[];
  /** Panels on the way. They need no power, but they can fail. */
  through: string[];
  givesPoe: boolean;
}

interface Topology {
  /** By the device they start from. A link between two devices is there twice, once for each side. */
  links: Map<string, Link[]>;
  gateways: string[];
  /** What a device feeds, with the cable in between. */
  fedBy: Map<string, { deviceId: string; cableId: string }[]>;
  before: State;
}

interface State {
  /** Devices that have power, as far as recorded. Without any power cable a device counts as on. */
  on: Set<string>;
  /** Devices and endpoints that have a connection to a gateway. */
  reached: Set<string>;
  /** Endpoints that get power over their network cable. */
  fed: Set<string>;
}

const topologies = new WeakMap<NetworkIndex, Topology>();

function topologyOf(net: NetworkIndex): Topology {
  const known = topologies.get(net);
  if (known) return known;
  const wires = wiresOf(net);
  const wireAt = new Map(wires.map((w) => [w.port.id, w]));
  const links = new Map<string, Link[]>();
  for (const wire of wires) {
    if (isOff(wire)) continue;
    const own = wire.paths.flatMap((path) => linkAlong(net, wire, path, wireAt) ?? []);
    links.set(wire.device.id, [...(links.get(wire.device.id) ?? []), ...own]);
  }
  const fedBy: Topology['fedBy'] = new Map();
  for (const node of powerNodes(net).values()) {
    for (const { source, cableId } of node.feeds) {
      if (source.kind !== 'device') continue;
      const own = fedBy.get(source.id) ?? [];
      own.push({ deviceId: node.device.id, cableId });
      fedBy.set(source.id, own);
    }
  }
  const gateways = [...net.devices.values()].filter((d) => d.model.category === 'gateway').map((d) => d.id);
  const topology: Topology = {
    links,
    gateways,
    fedBy,
    before: { on: new Set(), reached: new Set(), fed: new Set() },
  };
  topology.before = stateOf(net, topology, null);
  topologies.set(net, topology);
  return topology;
}

/** A port that was switched off on purpose carries nothing, so it is no second path either. */
const isOff = (wire: Wire | undefined) => wire?.config?.adminState === 'off';

function linkAlong(
  net: NetworkIndex,
  wire: Wire,
  path: TracePath,
  wireAt: ReadonlyMap<string, Wire>,
): Link | null {
  const ports = path.hops.flatMap((h) => (h.type === 'port' ? (net.ports.get(h.portId) ?? []) : []));
  const far = path.ends.find((e) => e.reason === 'device' && e.portId !== wire.port.id);
  const farPort = net.ports.get(far?.portId ?? '');
  if (farPort && isOff(wireAt.get(farPort.id))) return null;
  const to = farPort && hasSettings(farPort) ? farPort.deviceId : null;
  const reached = [...new Set(ports.flatMap((p) => net.endpoints.get(p.endpointId ?? '') ?? []))];
  const real = reached.filter((e) => e.kind !== 'wall_outlet');
  const ends = new Set([wire.port.id, farPort?.id]);
  const passing = ports.flatMap((p: Port) => (p.deviceId && !ends.has(p.id) ? [p.deviceId] : []));
  const wantsPoe = real.some((e) => (e.poeWatts ?? 0) > 0);
  return {
    to,
    // An outlet that nothing is plugged into still is what somebody would notice.
    endpoints: (real.length > 0 || to ? real : reached).map((e) => e.id),
    cables: path.hops.flatMap((h) => (h.type === 'cable' ? [h.cableId] : [])),
    through: [...new Set(passing)],
    givesPoe: wantsPoe && wire.placed.poeWatts !== null && wire.config?.poe !== 'off',
  };
}

function stateOf(net: NetworkIndex, topology: Topology, cause: OutageCause | null): State {
  const failed = (kind: OutageCause['kind'], id: string) => cause?.kind === kind && cause.id === id;
  const nodes = powerNodes(net);

  // Power runs from the wall inwards, so a circle of power strips never keeps itself alive.
  const on = new Set<string>();
  for (const { id } of net.devices.values()) {
    const feeds = nodes.get(id)?.feeds ?? [];
    const live = ({ cableId, source }: (typeof feeds)[number]) =>
      !failed('cable', cableId) &&
      (source.kind === 'unknown' || (source.kind === 'mains' && !failed('endpoint', source.id)));
    if (!failed('device', id) && (feeds.length === 0 || feeds.some(live))) on.add(id);
  }
  for (const id of on) {
    for (const { deviceId, cableId } of topology.fedBy.get(id) ?? []) {
      if (!failed('cable', cableId) && !failed('device', deviceId)) on.add(deviceId);
    }
  }

  const works = (link: Link) =>
    !(cause?.kind === 'cable' && link.cables.includes(cause.id)) &&
    !(cause?.kind === 'device' && link.through.includes(cause.id)) &&
    !(cause?.kind === 'endpoint' && link.endpoints.includes(cause.id));
  const reached = new Set(topology.gateways.filter((id) => on.has(id)));
  for (const id of reached) {
    const category = net.devices.get(id)?.model.category;
    if (!category || !FORWARDS.has(category)) continue;
    for (const link of topology.links.get(id) ?? []) {
      if (!works(link)) continue;
      for (const endpoint of link.endpoints) reached.add(endpoint);
      if (link.to && on.has(link.to)) reached.add(link.to);
    }
  }

  const fed = new Set<string>();
  for (const [id, links] of topology.links) {
    if (!on.has(id)) continue;
    for (const link of links) {
      if (link.givesPoe && works(link)) for (const endpoint of link.endpoints) fed.add(endpoint);
    }
  }
  return { on, reached, fed };
}

/** Everything else that loses its power or its connection to the gateway. */
export function outageOf(net: NetworkIndex, cause: OutageCause): Loss[] {
  const topology = topologyOf(net);
  const { before } = topology;
  const after = stateOf(net, topology, cause);
  const losses: Loss[] = [];
  const compare = (kind: Loss['kind'], id: string, had: ReadonlySet<string>, has: ReadonlySet<string>) => {
    if (cause.kind === kind && cause.id === id) return;
    const power = had.has(id) && !has.has(id);
    const gateway = before.reached.has(id) && !after.reached.has(id);
    if (power || gateway) losses.push({ kind, id, power, gateway });
  };
  for (const id of net.devices.keys()) compare('device', id, before.on, after.on);
  for (const id of net.endpoints.keys()) compare('endpoint', id, before.fed, after.fed);
  return losses;
}

export interface WeakPoint {
  cause: OutageCause;
  devices: number;
  endpoints: number;
  /** The connection to the internet is lost as well. */
  provider: boolean;
}

const weakPointCache = new WeakMap<NetworkIndex, WeakPoint[]>();

/**
 * Every single thing whose failure is felt elsewhere, the worst first. What only concerns one endpoint,
 * such as its own cable, is left out: that is so for nearly every cable.
 */
export function weakPoints(net: NetworkIndex): WeakPoint[] {
  const known = weakPointCache.get(net);
  if (known) return known;
  const mains = new Set(
    [...powerNodes(net).values()].flatMap(({ feeds }) =>
      feeds.flatMap(({ source }) => (source.kind === 'mains' ? [source.id] : [])),
    ),
  );
  const causes: OutageCause[] = [
    ...[...net.devices.keys()].map((id) => ({ kind: 'device', id }) as const),
    ...[...net.cables.keys()].map((id) => ({ kind: 'cable', id }) as const),
    ...[...mains].map((id) => ({ kind: 'endpoint', id }) as const),
  ];
  const points = causes.flatMap((cause): WeakPoint[] => {
    const losses = outageOf(net, cause);
    const devices = losses.filter((l) => l.kind === 'device').length;
    const endpoints = losses.length - devices;
    const provider = losses.some((l) => net.endpoints.get(l.id)?.kind === 'provider');
    return devices > 0 || endpoints > 1 || provider ? [{ cause, devices, endpoints, provider }] : [];
  });
  points.sort((a, b) => b.devices + b.endpoints - (a.devices + a.endpoints));
  weakPointCache.set(net, points);
  return points;
}

/** What the drawing has to contain before an outage says anything. */
export function outageBasis(net: NetworkIndex): { gateways: number; withoutPower: string[] } {
  const withoutPower = [...powerNodes(net).values()].filter((n) => n.inlets > 0 && n.feeds.length === 0);
  return { gateways: topologyOf(net).gateways.length, withoutPower: withoutPower.map((n) => n.device.id) };
}

import type { DeviceCategory, Port } from '@rackplanner/schema';
import type { NetworkIndex } from './network.ts';

export type TraceStart = { kind: 'port' | 'cable' | 'endpoint'; id: string };

export type TraceHop = { type: 'port'; portId: string } | { type: 'cable'; cableId: string; lane: number };

/**
 * Why a path stops:
 * - device / endpoint: a port that does not lead further
 * - open: nothing plugged in
 * - unknown: there is a cable, but its other end has not been recorded
 * - loop: the path came back to a port it already passed
 */
export type TraceEnd = { reason: 'device' | 'endpoint' | 'open' | 'unknown' | 'loop'; portId: string | null };

export interface TracePath {
  hops: TraceHop[];
  ends: [TraceEnd, TraceEnd];
}

interface Tail {
  hops: TraceHop[];
  end: TraceEnd;
}

const portHop = (portId: string): TraceHop => ({ type: 'port', portId });

/** Leaves a port through its cable. A breakout cable gives one tail per lane. */
function followCable(net: NetworkIndex, portId: string, visited: ReadonlySet<string>): Tail[] {
  const from = net.endByPort.get(portId);
  if (!from) return [{ hops: [], end: { reason: 'open', portId } }];
  const far = (net.endsByCable.get(from.cableId) ?? []).filter((e) => e.side !== from.side);
  if (far.length === 0) {
    return [
      {
        hops: [{ type: 'cable', cableId: from.cableId, lane: from.lane }],
        end: { reason: 'unknown', portId: null },
      },
    ];
  }
  return far.flatMap((end): Tail[] => {
    const lane = from.side === 'A' ? end.lane : from.lane;
    const cable: TraceHop = { type: 'cable', cableId: from.cableId, lane };
    if (end.portId === null) return [{ hops: [cable], end: { reason: 'unknown', portId: null } }];
    if (visited.has(end.portId)) return [{ hops: [], end: { reason: 'loop', portId: end.portId } }];
    const seen = new Set(visited).add(end.portId);
    return followInside(net, end.portId, seen).map((tail) => ({
      hops: [cable, portHop(end.portId as string), ...tail.hops],
      end: tail.end,
    }));
  });
}

/** Goes from one side of a passive port to the other, or stops at an active device or endpoint. */
function followInside(net: NetworkIndex, portId: string, visited: ReadonlySet<string>): Tail[] {
  const port = net.ports.get(portId);
  if (!port?.pairedPortId) {
    return [{ hops: [], end: { reason: port?.endpointId ? 'endpoint' : 'device', portId } }];
  }
  const pair = port.pairedPortId;
  if (visited.has(pair)) return [{ hops: [], end: { reason: 'loop', portId: pair } }];
  return followCable(net, pair, new Set(visited).add(pair)).map((tail) => ({
    hops: [portHop(pair), ...tail.hops],
    end: tail.end,
  }));
}

const passedPorts = (hops: readonly TraceHop[]) => hops.flatMap((h) => (h.type === 'port' ? [h.portId] : []));

function join(left: Tail, middle: TraceHop[], right: Tail): TracePath {
  return orient({
    hops: [...left.hops.toReversed(), ...middle, ...right.hops],
    ends: [left.end, right.end],
  });
}

const END_ORDER = { device: 0, unknown: 1, open: 2, loop: 3, endpoint: 4 } as const;

/** Same path, same direction, wherever the user clicked: device first, endpoint last. */
function orient(path: TracePath): TracePath {
  const [a, b] = path.ends;
  const rank = END_ORDER[a.reason] - END_ORDER[b.reason] || ((a.portId ?? '') <= (b.portId ?? '') ? -1 : 1);
  return rank <= 0 ? path : { hops: path.hops.toReversed(), ends: [b, a] };
}

function traceFromPort(net: NetworkIndex, portId: string): TracePath[] {
  if (!net.ports.has(portId)) return [];
  return followInside(net, portId, new Set([portId])).flatMap((inside) => {
    const visited = new Set([portId, ...passedPorts(inside.hops)]);
    return followCable(net, portId, visited).map((outside) => join(inside, [portHop(portId)], outside));
  });
}

function traceFromCable(net: NetworkIndex, cableId: string): TracePath[] {
  const ends = net.endsByCable.get(cableId) ?? [];
  const a = ends.find((e) => e.side === 'A');
  const lanes = ends.filter((e) => e.side === 'B');
  // Starting at a known B port covers exactly one lane each; the A port covers all lanes at once.
  if (a?.portId) return traceFromPort(net, a.portId).filter((p) => containsCable(p, cableId));
  return lanes.flatMap((end) =>
    end.portId
      ? traceFromPort(net, end.portId)
      : [
          {
            hops: [{ type: 'cable', cableId, lane: end.lane } as const],
            ends: [
              { reason: 'unknown', portId: null },
              { reason: 'unknown', portId: null },
            ] satisfies [TraceEnd, TraceEnd],
          },
        ],
  );
}

function containsCable(path: TracePath, cableId: string): boolean {
  return path.hops.some((h) => h.type === 'cable' && h.cableId === cableId);
}

function traceFromEndpoint(net: NetworkIndex, endpointId: string): TracePath[] {
  const done = new Set<string>();
  const paths: TracePath[] = [];
  for (const port of net.portsByOwner.get(endpointId) ?? []) {
    if (done.has(port.id)) continue;
    for (const path of traceFromPort(net, port.id)) {
      paths.push(path);
      for (const id of passedPorts(path.hops)) done.add(id);
    }
  }
  return paths;
}

/** Full physical path through a port, cable or endpoint. More than one path only with breakout cables or several ports. */
export function trace(net: NetworkIndex, start: TraceStart): TracePath[] {
  switch (start.kind) {
    case 'port':
      return traceFromPort(net, start.id);
    case 'cable':
      return traceFromCable(net, start.id);
    case 'endpoint':
      return traceFromEndpoint(net, start.id);
  }
}

/** Devices that pass traffic on. */
export const FORWARDS: ReadonlySet<DeviceCategory> = new Set(['switch', 'gateway', 'router', 'chassis']);

export interface GatewayRoute {
  gatewayId: string;
  /** One path per hop between active devices, nearest device first, each one read towards the gateway. Empty when starting at the gateway. */
  segments: TracePath[];
}

/** Shortest physical route from an active device to the gateway. Protocol behaviour is not simulated. */
export function routeToGateway(net: NetworkIndex, deviceId: string): GatewayRoute | null {
  const cameFrom = new Map<string, { deviceId: string; path: TracePath } | null>([[deviceId, null]]);
  const queue = [deviceId];
  for (const current of queue) {
    const category = net.devices.get(current)?.model.category;
    if (category === 'gateway') {
      const segments: TracePath[] = [];
      for (let step = cameFrom.get(current); step; step = cameFrom.get(step.deviceId))
        segments.unshift(step.path);
      return { gatewayId: current, segments };
    }
    if (!category || !FORWARDS.has(category)) continue;
    for (const port of net.portsByOwner.get(current) ?? []) {
      if (port.function !== 'network' || !net.endByPort.has(port.id)) continue;
      for (const path of traceFromPort(net, port.id)) {
        const next = farDevice(net, path, current);
        if (!next || cameFrom.has(next)) continue;
        cameFrom.set(next, { deviceId: current, path: startingAt(net, path, current) });
        queue.push(next);
      }
    }
  }
  return null;
}

/** Reads a path between two devices from the given one onwards. */
function startingAt(net: NetworkIndex, path: TracePath, deviceId: string): TracePath {
  const [a, b] = path.ends;
  if (net.ports.get(a.portId ?? '')?.deviceId === deviceId) return path;
  return { hops: path.hops.toReversed(), ends: [b, a] };
}

function farDevice(net: NetworkIndex, path: TracePath, fromDeviceId: string): string | null {
  for (const end of path.ends) {
    if (end.reason !== 'device' || end.portId === null) continue;
    const id = net.ports.get(end.portId)?.deviceId;
    if (id && id !== fromDeviceId) return id;
  }
  return null;
}

export interface FullTrace {
  paths: TracePath[];
  /** Set when the path ends at an active network device from which a gateway can be reached. */
  gateway: GatewayRoute | null;
}

/** The path that was asked for, plus how it continues to the gateway. */
export function traceToGateway(net: NetworkIndex, start: TraceStart): FullTrace {
  const paths = trace(net, start);
  for (const path of paths) {
    const owners = path.ends
      .filter((e) => e.reason === 'device')
      .map((e) => net.ports.get(e.portId as string))
      .filter((p): p is Port => p?.function === 'network');
    // Between two active devices either one can be nearer; take the shorter route.
    const routes = owners
      .flatMap((p) => (p.deviceId ? (routeToGateway(net, p.deviceId) ?? []) : []))
      .toSorted((a, b) => a.segments.length - b.segments.length);
    if (routes[0]) return { paths, gateway: routes[0] };
  }
  return { paths, gateway: null };
}

/** Every port and cable touched by a trace, for highlighting. */
export function traceMembers(result: FullTrace): { portIds: Set<string>; cableIds: Set<string> } {
  const portIds = new Set<string>();
  const cableIds = new Set<string>();
  for (const path of [...result.paths, ...(result.gateway?.segments ?? [])]) {
    for (const hop of path.hops) {
      if (hop.type === 'port') portIds.add(hop.portId);
      else cableIds.add(hop.cableId);
    }
  }
  return { portIds, cableIds };
}

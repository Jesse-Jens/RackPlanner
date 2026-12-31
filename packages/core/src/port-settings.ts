import type { Device, Endpoint, Port, PortConfig } from '@rackplanner/schema';
import { dataPorts } from './bulk.ts';
import type { PlacedPort } from './layout.ts';
import type { NetworkIndex } from './network.ts';
import { FORWARDS, type TraceEnd, type TracePath, trace } from './trace.ts';

/** Everything that is recorded about how a port is set up. */
export type PortSettings = Omit<PortConfig, 'portId' | 'customerId' | 'drawingId'>;

export const UNKNOWN_SETTINGS: PortSettings = {
  adminState: 'unknown',
  mode: 'unknown',
  nativeVlanId: null,
  allowedVlanMode: 'unknown',
  allowedVlanIds: [],
  speedMbps: null,
  poe: 'unknown',
  lagGroup: null,
  dot1x: 'unknown',
  description: '',
};

/** Takes out what has no meaning in the chosen mode, so it cannot contradict the rest. */
export function tidySettings(settings: PortSettings): PortSettings {
  const trunk = settings.mode === 'trunk';
  const allowedVlanMode = trunk ? settings.allowedVlanMode : 'unknown';
  return {
    ...settings,
    nativeVlanId: settings.mode === 'routed' ? null : settings.nativeVlanId,
    allowedVlanMode,
    allowedVlanIds: allowedVlanMode === 'list' ? [...new Set(settings.allowedVlanIds)] : [],
  };
}

export function settingsOf(net: NetworkIndex, portId: string): PortSettings {
  const config = net.configs.get(portId);
  if (!config) return UNKNOWN_SETTINGS;
  const { portId: _, customerId: __, drawingId: ___, ...settings } = config;
  return settings;
}

/** What can be taken from one port to others. The description says what is behind that one port. */
export function copyableSettings(net: NetworkIndex, portId: string): Omit<PortSettings, 'description'> {
  const { description: _, ...settings } = settingsOf(net, portId);
  return settings;
}

/** Ports that can have settings: the network ports of anything in a rack. */
export const hasSettings = (port: Port) => port.function === 'network' && port.deviceId !== null;

/** Does traffic of this VLAN go through a port with these settings? */
export function carriesVlan(settings: PortSettings | PortConfig, vlanId: string): boolean {
  if (settings.nativeVlanId === vlanId) return true;
  if (settings.mode !== 'trunk') return false;
  return settings.allowedVlanMode === 'all' || settings.allowedVlanIds.includes(vlanId);
}

/** A network port of a device with everything that is found at the other side. */
export interface Wire {
  device: Device;
  port: Port;
  placed: PlacedPort;
  config: PortConfig | undefined;
  /** Is this port part of a switch, router or gateway? */
  forwards: boolean;
  /** More than one only with a breakout cable. */
  paths: TracePath[];
  /** One per path. */
  far: TraceEnd[];
  /** What is connected at the end, without the wall outlets on the way. */
  endpoints: Endpoint[];
  outlets: Endpoint[];
  portIds: string[];
  cableIds: string[];
  /** Nothing is connected, also when there is a cable that leads to an empty outlet. */
  idle: boolean;
}

const wireCache = new WeakMap<NetworkIndex, Wire[]>();

/** Every network port of every device, followed to the other side. */
export function wiresOf(net: NetworkIndex): Wire[] {
  const known = wireCache.get(net);
  if (known) return known;
  const wires: Wire[] = [];
  for (const device of net.devices.values()) {
    for (const { port, placed } of dataPorts(device, net.portsByOwner.get(device.id) ?? [])) {
      if (!hasSettings(port)) continue;
      const paths = trace(net, { kind: 'port', id: port.id });
      const far = paths.flatMap(
        (path) => path.ends.find((e) => e.reason !== 'device' || e.portId !== port.id) ?? [],
      );
      const hops = paths.flatMap((path) => path.hops);
      const portIds = [...new Set(hops.flatMap((h) => (h.type === 'port' ? [h.portId] : [])))];
      const owners = new Set(portIds.map((id) => net.ports.get(id)?.endpointId ?? ''));
      const reached = [...owners].flatMap((id) => net.endpoints.get(id) ?? []);
      wires.push({
        device,
        port,
        placed,
        config: net.configs.get(port.id),
        forwards: FORWARDS.has(device.model.category),
        paths,
        far,
        endpoints: reached.filter((e) => e.kind !== 'wall_outlet'),
        outlets: reached.filter((e) => e.kind === 'wall_outlet'),
        portIds,
        cableIds: [...new Set(hops.flatMap((h) => (h.type === 'cable' ? [h.cableId] : [])))],
        idle: far.every((end) => end.reason === 'open'),
      });
    }
  }
  wireCache.set(net, wires);
  return wires;
}

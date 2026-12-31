import type {
  Cable,
  CableEnd,
  Device,
  Dossier,
  Endpoint,
  Port,
  PortConfig,
  Rack,
  Transceiver,
} from '@rackplanner/schema';

export type NetworkData = Pick<
  Dossier,
  'racks' | 'devices' | 'ports' | 'portConfigs' | 'transceivers' | 'cables' | 'cableEnds' | 'endpoints'
>;

/** Lookup tables over one drawing. Build once per data version and reuse. */
export interface NetworkIndex {
  racks: Map<string, Rack>;
  devices: Map<string, Device>;
  endpoints: Map<string, Endpoint>;
  ports: Map<string, Port>;
  cables: Map<string, Cable>;
  configs: Map<string, PortConfig>;
  /** By port id. */
  transceivers: Map<string, Transceiver>;
  transceiverById: Map<string, Transceiver>;
  /** Ports of a device or endpoint, by owner id. */
  portsByOwner: Map<string, Port[]>;
  devicesByRack: Map<string, Device[]>;
  endsByCable: Map<string, CableEnd[]>;
  endByPort: Map<string, CableEnd>;
  endById: Map<string, CableEnd>;
}

function group<T>(items: readonly T[], keyOf: (item: T) => string | null): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    if (key === null) continue;
    const list = map.get(key);
    if (list) list.push(item);
    else map.set(key, [item]);
  }
  return map;
}

const byId = <T extends { id: string }>(items: readonly T[]) => new Map(items.map((i) => [i.id, i]));

export function indexNetwork(data: NetworkData): NetworkIndex {
  return {
    racks: byId(data.racks),
    devices: byId(data.devices),
    endpoints: byId(data.endpoints),
    ports: byId(data.ports),
    cables: byId(data.cables),
    configs: new Map(data.portConfigs.map((c) => [c.portId, c])),
    transceivers: new Map(data.transceivers.map((t) => [t.portId, t])),
    transceiverById: byId(data.transceivers),
    portsByOwner: group(data.ports, (p) => p.deviceId ?? p.endpointId),
    devicesByRack: group(data.devices, (d) => d.rackId),
    endsByCable: group(data.cableEnds, (e) => e.cableId),
    endById: byId(data.cableEnds),
    endByPort: new Map(data.cableEnds.flatMap((e) => (e.portId ? [[e.portId, e] as const] : []))),
  };
}

import type {
  Cable,
  CableKind,
  Device,
  DeviceModelDefinition,
  Dossier,
  Endpoint,
  EndpointKind,
  Mount,
  Port,
  PortConfig,
  PortType,
  Rack,
  Room,
  Site,
  TransceiverConnector,
  TransceiverKind,
  Vlan,
} from '@rackplanner/schema';
import { portsForDevice } from './layout.ts';

/** Ids that sort in creation order and are the same on every run. */
export function sequentialIds(prefix: string): () => string {
  let n = 0;
  return () => `${prefix}-${String(++n).padStart(6, '0')}`;
}

export type RackInput = Partial<Omit<Rack, 'id' | 'customerId' | 'drawingId' | 'siteId' | 'rowId'>> & {
  name: string;
};

/**
 * Builds a consistent drawing in memory. Used by the demo seed, the benchmark and the tests,
 * so they all follow the same rules as real data.
 */
export class DossierBuilder {
  readonly dossier: Dossier;
  readonly #id: () => string;
  readonly #ports = new Map<string, Port>();
  readonly #byName = new Map<string, Port>();

  constructor(
    newId: () => string,
    customer: { name: string; shortCode: string },
    drawingName = 'Current network',
  ) {
    this.#id = newId;
    const customerId = newId();
    const drawingId = newId();
    this.dossier = {
      customer: { id: customerId, ...customer },
      drawing: {
        id: drawingId,
        customerId,
        name: drawingName,
        kind: 'existing',
        basedOnId: null,
        basedOnRevision: null,
        archivedAt: null,
        sharedAt: null,
        revision: 0,
        changedAt: '2026-01-01T00:00:00.000Z',
      },
      sites: [],
      rooms: [],
      rackRows: [],
      racks: [],
      devices: [],
      ports: [],
      portConfigs: [],
      transceivers: [],
      cables: [],
      cableEnds: [],
      endpoints: [],
      vlans: [],
      acceptances: [],
    };
  }

  #scope() {
    return { customerId: this.dossier.customer.id, drawingId: this.dossier.drawing.id };
  }

  #base() {
    return { id: this.#id(), ...this.#scope(), originId: null };
  }

  site(name: string, address = ''): Site {
    const site = { ...this.#base(), name, address };
    this.dossier.sites.push(site);
    return site;
  }

  room(site: Site, name: string, floor = '', labelCode = ''): Room {
    const room = { ...this.#base(), siteId: site.id, name, floor, labelCode, note: '' };
    this.dossier.rooms.push(room);
    return room;
  }

  row(room: Room, name: string) {
    const row = {
      ...this.#base(),
      siteId: room.siteId,
      roomId: room.id,
      name,
      sortOrder: this.dossier.rackRows.length,
    };
    this.dossier.rackRows.push(row);
    return row;
  }

  rack(row: { id: string; siteId: string }, input: RackInput): Rack {
    const rack: Rack = {
      positionInRow: this.dossier.racks.filter((r) => r.rowId === row.id).length,
      heightU: 42,
      type: 'cabinet',
      widthMm: 800,
      outerDepthMm: 1000,
      railDistanceMm: 740,
      frontRailToDoorMm: 110,
      rearRailToDoorMm: 150,
      cableClearanceMm: 100,
      numbering: 'bottom_up',
      lastCheckedAt: null,
      lastCheckedBy: null,
      revision: 0,
      ...input,
      ...this.#base(),
      siteId: row.siteId,
      rowId: row.id,
    };
    this.dossier.racks.push(rack);
    return rack;
  }

  device(
    rack: Rack,
    name: string,
    model: DeviceModelDefinition,
    positionU: number | null,
    options: Partial<
      Pick<Device, 'modelId' | 'shelfDeviceId' | 'xMm' | 'mac' | 'serial' | 'managementIp' | 'measuredWatts'>
    > & {
      mount?: Mount;
    } = {},
  ): Device {
    const device: Device = {
      modelId: null,
      mount: 'front',
      shelfDeviceId: null,
      xMm: null,
      mac: null,
      serial: null,
      externalId: null,
      managementIp: null,
      measuredWatts: null,
      notes: '',
      ...options,
      ...this.#base(),
      rackId: rack.id,
      name,
      positionU,
      model,
    };
    this.dossier.devices.push(device);
    for (const port of portsForDevice(model, { ...this.#scope(), deviceId: device.id }, this.#id))
      this.#addPort(port);
    return device;
  }

  #addPort(port: Port): void {
    this.dossier.ports.push(port);
    this.#ports.set(port.id, port);
    this.#byName.set(`${port.deviceId ?? port.endpointId}|${port.modelKey}`, port);
  }

  /** Port of a device or endpoint by its model key, for example "copper:7" or "copper:7:back". */
  port(owner: { id: string }, modelKey: string): Port {
    const port = this.#byName.get(`${owner.id}|${modelKey}`);
    if (!port) throw new Error(`No port ${modelKey} on ${owner.id}`);
    return port;
  }

  endpoint(
    name: string,
    kind: EndpointKind,
    options: Partial<Pick<Endpoint, 'roomId' | 'mac' | 'ip' | 'poeWatts'>> & { portType?: PortType } = {},
  ): Endpoint {
    const { portType = 'rj45', ...rest } = options;
    const endpoint: Endpoint = {
      roomId: null,
      mac: null,
      ip: null,
      poeWatts: null,
      ...rest,
      ...this.#base(),
      name,
      kind,
    };
    this.dossier.endpoints.push(endpoint);
    const front: Port = {
      ...this.#base(),
      deviceId: null,
      endpointId: endpoint.id,
      modelKey: 'port:1',
      name: '1',
      portType,
      function: kind === 'mains' ? 'power_out' : 'network',
      pairedPortId: null,
    };
    if (kind === 'wall_outlet') {
      const back: Port = {
        ...front,
        ...this.#base(),
        modelKey: 'port:1:back',
        portType: 'idc',
        function: 'passthrough',
        pairedPortId: front.id,
      };
      this.#addPort({ ...front, function: 'passthrough', pairedPortId: back.id });
      this.#addPort(back);
    } else {
      this.#addPort(front);
    }
    return endpoint;
  }

  /** Connects two ports, or one port to several with a breakout cable. A null port means "not recorded". */
  cable(
    kind: CableKind,
    a: Port,
    b: Port | null | Port[],
    options: Partial<Pick<Cable, 'label' | 'color' | 'lengthMm' | 'lengthSource' | 'status'>> = {},
  ): Cable {
    const cable: Cable = {
      label: '',
      color: '#8a9099',
      lengthMm: null,
      lengthSource: 'unknown',
      status: 'connected',
      note: '',
      ...options,
      ...this.#base(),
      kind,
    };
    this.dossier.cables.push(cable);
    const end = (side: 'A' | 'B', lane: number, portId: string | null) =>
      this.dossier.cableEnds.push({
        id: this.#id(),
        ...this.#scope(),
        cableId: cable.id,
        side,
        lane,
        portId,
      });
    end('A', 1, a.id);
    for (const [i, port] of (Array.isArray(b) ? b : [b]).entries()) end('B', i + 1, port?.id ?? null);
    return cable;
  }

  transceiver(
    port: Port,
    kind: TransceiverKind,
    connector: TransceiverConnector,
    speedMbps: number | null,
  ): void {
    this.dossier.transceivers.push({ ...this.#base(), portId: port.id, kind, connector, speedMbps });
  }

  vlan(
    vid: number,
    name: string,
    purpose: Vlan['purpose'],
    color: string,
    subnet: string | null = null,
  ): Vlan {
    const vlan = { ...this.#base(), vid, name, subnet, color, purpose };
    this.dossier.vlans.push(vlan);
    return vlan;
  }

  configure(port: Port, config: Partial<Omit<PortConfig, 'portId' | 'customerId' | 'drawingId'>>): void {
    this.dossier.portConfigs.push({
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
      ...config,
      portId: port.id,
      ...this.#scope(),
    });
  }
}

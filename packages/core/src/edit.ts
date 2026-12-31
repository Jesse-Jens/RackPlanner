import {
  type Cable,
  type CableEnd,
  type CableStatus,
  type Change,
  type Device,
  type DeviceModelDefinition,
  type Dossier,
  type Drawing,
  type Endpoint,
  type Entity,
  type EntityType,
  keyOf,
  type Port,
  type PortType,
  type Rack,
  type RackRow,
  type Room,
  type Site,
  type Transceiver,
  type Vlan,
} from '@rackplanner/schema';
import { applyChanges } from './apply.ts';
import type { ConnectionEnd } from './connect.ts';
import { portsForDevice } from './layout.ts';
import { lostPorts } from './models.ts';
import { indexNetwork, type NetworkIndex } from './network.ts';
import { type PortSettings, tidySettings, UNKNOWN_SETTINGS } from './port-settings.ts';
import { calculatedLengths } from './routes.ts';

type NewDevice = Pick<Device, 'rackId' | 'name' | 'mount' | 'positionU' | 'model'> &
  Partial<Omit<Device, 'id' | 'customerId' | 'drawingId'>>;
export type NewRack = Pick<
  Rack,
  | 'name'
  | 'heightU'
  | 'type'
  | 'widthMm'
  | 'outerDepthMm'
  | 'railDistanceMm'
  | 'frontRailToDoorMm'
  | 'rearRailToDoorMm'
  | 'cableClearanceMm'
  | 'numbering'
>;
export type CableStyle = Pick<Cable, 'kind' | 'color'> &
  Partial<Pick<Cable, 'label' | 'lengthMm' | 'lengthSource' | 'status' | 'note'>>;

/**
 * Collects the changes for one step that a person takes, such as removing a rack with everything in
 * it. Later calls see the result of earlier ones. Nothing happens until the changes are applied.
 */
/** A cable that is drawn in a design still has to be put in. */
export const newCableStatus = ({ kind }: Drawing): CableStatus =>
  kind === 'design' ? 'planned' : 'connected';

/** Per port key: remove its cable, keep the cable with a loose end, or plug it in somewhere else. */
export type Rescue = Record<string, 'remove' | 'loose' | { moveTo: string }>;

export class Edit {
  readonly #dossier: Dossier;
  readonly #net: NetworkIndex;
  readonly #newId: () => string;
  readonly #changes = new Map<string, Change>();

  constructor(dossier: Dossier, net: NetworkIndex, newId: () => string) {
    this.#dossier = dossier;
    this.#net = net;
    this.#newId = newId;
  }

  get changes(): Change[] {
    return [...this.#changes.values()];
  }

  #scope() {
    return { customerId: this.#dossier.customer.id, drawingId: this.#dossier.drawing.id };
  }
  #base() {
    return { id: this.#newId(), ...this.#scope(), originId: null };
  }

  #stored<T extends EntityType>(type: T, key: string): Entity<T> | undefined {
    const net = this.#net;
    const maps: Partial<Record<EntityType, Map<string, unknown>>> = {
      racks: net.racks,
      devices: net.devices,
      endpoints: net.endpoints,
      ports: net.ports,
      cables: net.cables,
      cableEnds: net.endById,
      portConfigs: net.configs,
      transceivers: net.transceiverById,
    };
    const map = maps[type];
    if (map) return map.get(key) as Entity<T> | undefined;
    return (this.#dossier[type] as Entity<T>[]).find((row) => keyOf(type, row) === key);
  }

  get<T extends EntityType>(type: T, key: string): Entity<T> | undefined {
    const change = this.#changes.get(`${type}|${key}`);
    if (!change) return this.#stored(type, key);
    if (change.op === 'insert') return change.value as Entity<T>;
    if (change.op === 'delete') return undefined;
    return { ...(this.#stored(type, key) as Entity<T>), ...change.set };
  }

  /** All records of a kind as they are after the changes so far. */
  all<T extends EntityType>(type: T): Entity<T>[] {
    const rows = (this.#dossier[type] as Entity<T>[]).flatMap(
      (row) => this.get(type, keyOf(type, row)) ?? [],
    );
    for (const change of this.#changes.values()) {
      if (change.op === 'insert' && change.type === type) rows.push(change.value as Entity<T>);
    }
    return rows;
  }

  insert<T extends EntityType>(type: T, value: Entity<T>): Entity<T> {
    const key = keyOf(type, value);
    this.#changes.set(`${type}|${key}`, { op: 'insert', type, key, value } as unknown as Change);
    return value;
  }

  update<T extends EntityType>(type: T, key: string, set: Partial<Entity<T>>): void {
    const current = this.get(type, key) as Record<string, unknown> | undefined;
    if (!current) return;
    const changed = Object.entries(set).filter(([k, v]) => JSON.stringify(current[k]) !== JSON.stringify(v));
    if (changed.length === 0) return;
    const values = Object.fromEntries(changed);
    const earlier = this.#changes.get(`${type}|${key}`);
    if (earlier?.op === 'insert') {
      this.insert(type, { ...current, ...values } as Entity<T>);
      return;
    }
    const was = Object.fromEntries(changed.map(([k]) => [k, current[k] ?? null]));
    const merged = {
      op: 'update',
      type,
      key,
      was: { ...was, ...(earlier?.op === 'update' && earlier.was) },
      set: { ...(earlier?.op === 'update' && earlier.set), ...values },
    };
    this.#changes.set(`${type}|${key}`, merged as unknown as Change);
    // In a design, a cable that goes to another port still has to be plugged in there.
    if (type === 'cableEnds' && 'portId' in values && this.#dossier.drawing.kind === 'design') {
      this.update('cables', current.cableId as string, { status: 'planned' });
    }
  }

  #delete(type: EntityType, key: string): void {
    const id = `${type}|${key}`;
    if (!this.get(type, key)) return;
    const added = this.#changes.get(id)?.op === 'insert';
    this.#changes.delete(id);
    if (added) return;
    const was = this.#stored(type, key);
    this.#changes.set(id, { op: 'delete', type, key, was } as unknown as Change);
  }

  /** The end that is plugged into a port after the changes so far. */
  endAt(portId: string): CableEnd | undefined {
    for (const change of this.#changes.values()) {
      if (change.type !== 'cableEnds' || change.op === 'delete') continue;
      const end = this.get('cableEnds', change.key);
      if (end?.portId === portId) return end;
    }
    const stored = this.#net.endByPort.get(portId);
    const now = stored && this.get('cableEnds', stored.id);
    return now?.portId === portId ? now : undefined;
  }

  /** A port as the connection check wants it, after the changes so far. */
  plug(portId: string): ConnectionEnd | null {
    const port = this.get('ports', portId);
    if (!port) return null;
    return { port, transceiver: this.#moduleIn(portId) ?? null, inUse: this.endAt(portId) !== undefined };
  }

  endsOf(cableId: string): CableEnd[] {
    const stored = (this.#net.endsByCable.get(cableId) ?? []).flatMap(
      (e) => this.get('cableEnds', e.id) ?? [],
    );
    const added = this.#inserted('cableEnds').filter((e) => e.cableId === cableId);
    return [...stored, ...added];
  }

  #inserted<T extends EntityType>(type: T): Entity<T>[] {
    return [...this.#changes.values()].flatMap((c) =>
      c.op === 'insert' && c.type === type ? [c.value as Entity<T>] : [],
    );
  }

  portsOf(ownerId: string): Port[] {
    const stored = (this.#net.portsByOwner.get(ownerId) ?? []).flatMap((p) => this.get('ports', p.id) ?? []);
    return [...stored, ...this.#inserted('ports').filter((p) => (p.deviceId ?? p.endpointId) === ownerId)];
  }

  devicesIn(rackId: string): Device[] {
    return this.all('devices').filter((d) => d.rackId === rackId);
  }

  // Places

  addSite(name: string, address = ''): Site {
    return this.insert('sites', { ...this.#base(), name, address });
  }

  addRoom(
    siteId: string,
    input: Pick<Room, 'name'> & Partial<Pick<Room, 'floor' | 'labelCode' | 'note'>>,
  ): Room {
    return this.insert('rooms', { floor: '', labelCode: '', note: '', ...input, ...this.#base(), siteId });
  }

  addRow(roomId: string, name: string): RackRow {
    const room = this.get('rooms', roomId);
    if (!room) throw new Error(`No room ${roomId}`);
    const sortOrder =
      Math.max(-1, ...this.all('rackRows').map((r) => (r.roomId === roomId ? r.sortOrder : -1))) + 1;
    return this.insert('rackRows', { ...this.#base(), siteId: room.siteId, roomId, name, sortOrder });
  }

  addRack(rowId: string, input: NewRack): Rack {
    const row = this.get('rackRows', rowId);
    if (!row) throw new Error(`No row ${rowId}`);
    const inRow = this.all('racks').filter((r) => r.rowId === rowId);
    return this.insert('racks', {
      ...input,
      ...this.#base(),
      siteId: row.siteId,
      rowId,
      positionInRow: Math.max(-1, ...inRow.map((r) => r.positionInRow)) + 1,
      lastCheckedAt: null,
      lastCheckedBy: null,
      revision: 0,
    });
  }

  /** Puts a rack in another row, at the end. */
  moveRack(rackId: string, rowId: string): void {
    const row = this.get('rackRows', rowId);
    const inRow = this.all('racks').filter((r) => r.rowId === rowId && r.id !== rackId);
    if (!row) return;
    const positionInRow = Math.max(-1, ...inRow.map((r) => r.positionInRow)) + 1;
    this.update('racks', rackId, { rowId, siteId: row.siteId, positionInRow });
  }

  /** Swaps a rack with its neighbour in the row. */
  shiftRack(rackId: string, direction: -1 | 1): void {
    const rack = this.get('racks', rackId);
    if (!rack) return;
    const row = this.all('racks')
      .filter((r) => r.rowId === rack.rowId)
      .toSorted((a, b) => a.positionInRow - b.positionInRow);
    const from = row.findIndex((r) => r.id === rackId);
    const other = row[from + direction];
    if (!other) return;
    this.update('racks', rackId, { positionInRow: other.positionInRow });
    this.update('racks', other.id, { positionInRow: rack.positionInRow });
  }

  // Devices

  addDevice(input: NewDevice): Device {
    const device = this.insert('devices', {
      modelId: null,
      shelfDeviceId: null,
      xMm: null,
      mac: null,
      serial: null,
      externalId: null,
      managementIp: null,
      measuredWatts: null,
      notes: '',
      ...input,
      ...this.#base(),
      originId: null,
    });
    this.#addPorts(device);
    return device;
  }

  #addPorts(device: Device): void {
    const owner = { ...this.#scope(), deviceId: device.id };
    for (const port of portsForDevice(device.model, owner, this.#newId)) this.insert('ports', port);
  }

  /** Whatever stands on a shelf moves along with it. */
  moveDevice(
    id: string,
    to: Partial<Pick<Device, 'rackId' | 'mount' | 'positionU' | 'shelfDeviceId' | 'xMm'>>,
  ): void {
    const device = this.get('devices', id);
    if (!device) return;
    const shelf = to.mount && to.mount !== 'shelf' ? { shelfDeviceId: null, xMm: null } : {};
    this.update('devices', id, { ...shelf, ...to });
    for (const rider of this.devicesIn(device.rackId)) {
      if (rider.shelfDeviceId !== id) continue;
      this.update('devices', rider.id, {
        ...('rackId' in to && { rackId: to.rackId }),
        ...('positionU' in to && { positionU: to.positionU }),
      });
    }
  }

  /** Copies a device without what is unique to it: cables, addresses and serial number. */
  duplicateDevice(id: string, to: Pick<NewDevice, 'name'> & Partial<NewDevice>): Device | null {
    const source = this.get('devices', id);
    if (!source) return null;
    const copy = this.addDevice({
      ...source,
      mac: null,
      serial: null,
      externalId: null,
      managementIp: null,
      measuredWatts: null,
      ...to,
    });
    this.#copyPortDetails(source, copy);
    return copy;
  }

  #copyPortDetails(source: Device, copy: Device): Map<string, string> {
    const targets = new Map(this.portsOf(copy.id).map((p) => [p.modelKey, p]));
    const copies = new Map<string, string>();
    for (const port of this.portsOf(source.id)) {
      const target = targets.get(port.modelKey);
      if (!target) continue;
      copies.set(port.id, target.id);
      this.update('ports', target.id, { name: port.name });
      const config = this.get('portConfigs', port.id);
      if (config) this.insert('portConfigs', { ...config, portId: target.id });
      const module = this.#moduleIn(port.id);
      if (module) this.insert('transceivers', { ...module, ...this.#base(), portId: target.id });
    }
    return copies;
  }

  #moduleIn(portId: string): Transceiver | undefined {
    const stored = this.#net.transceivers.get(portId);
    return (
      (stored && this.get('transceivers', stored.id)) ??
      this.#inserted('transceivers').find((m) => m.portId === portId)
    );
  }

  /** Copies a rack with its devices and the cables that stay inside it. */
  duplicateRack(id: string, name: string): Rack | null {
    const source = this.get('racks', id);
    if (!source) return null;
    const rack = this.addRack(source.rowId, { ...source, name });
    const devices = new Map<string, string>();
    const ports = new Map<string, string>();
    const originals = this.devicesIn(id).toSorted(
      (a, b) => Number(a.mount === 'shelf') - Number(b.mount === 'shelf'),
    );
    for (const device of originals) {
      const shelfDeviceId = device.shelfDeviceId ? (devices.get(device.shelfDeviceId) ?? null) : null;
      const copy = this.addDevice({
        ...device,
        rackId: rack.id,
        shelfDeviceId,
        mac: null,
        serial: null,
        externalId: null,
        managementIp: null,
        measuredWatts: null,
      });
      devices.set(device.id, copy.id);
      for (const [from, to] of this.#copyPortDetails(device, copy)) ports.set(from, to);
    }
    const cableIds = new Set([...ports.keys()].flatMap((portId) => this.endAt(portId)?.cableId ?? []));
    for (const cableId of cableIds) {
      const cable = this.get('cables', cableId);
      const ends = this.endsOf(cableId);
      if (!cable || !ends.every((e) => e.portId && ports.has(e.portId))) continue;
      const copy = this.insert('cables', { ...cable, ...this.#base() });
      for (const end of ends) {
        this.insert('cableEnds', {
          ...end,
          id: this.#newId(),
          cableId: copy.id,
          portId: ports.get(end.portId as string) ?? null,
        });
      }
    }
    return rack;
  }

  /**
   * Gives a device another version of its model, or another module. Ports that still exist keep their id
   * and cables. `rescue` says per port key what to do with a cable whose port disappears; without an
   * answer the cable is removed with the port.
   */
  changeModel(id: string, model: DeviceModelDefinition, rescue: Rescue = {}): void {
    const device = this.get('devices', id);
    if (!device) return;
    const lost = lostPorts(this.#net, device, model);
    this.update('devices', id, { model });
    const wanted = portsForDevice(model, { ...this.#scope(), deviceId: id }, this.#newId);
    const old = new Map(this.portsOf(id).map((p) => [p.modelKey, p]));
    const idOf = new Map(wanted.map((p) => [p.id, old.get(p.modelKey)?.id ?? p.id]));
    const idByKey = new Map(wanted.map((p) => [p.modelKey, idOf.get(p.id) as string]));
    const before = portsForDevice(device.model, { ...this.#scope(), deviceId: id }, this.#newId);
    const standardNames = new Map(before.map((p) => [p.modelKey, p.name]));
    for (const port of wanted) {
      const pairedPortId = port.pairedPortId ? (idOf.get(port.pairedPortId) ?? null) : null;
      const existing = old.get(port.modelKey);
      if (!existing) {
        this.insert('ports', { ...port, pairedPortId });
        continue;
      }
      const renamed = existing.name !== standardNames.get(port.modelKey);
      const { portType, name } = port;
      this.update('ports', existing.id, {
        portType,
        function: port.function,
        pairedPortId,
        ...(!renamed && { name }),
      });
    }
    for (const port of lost) {
      const answer = rescue[port.modelKey] ?? 'remove';
      const end = this.endAt(port.id);
      const to = typeof answer === 'object' ? idByKey.get(answer.moveTo) : undefined;
      if (!end) continue;
      if (answer === 'remove') this.removeCable(end.cableId);
      else if (to) this.#plugOver(port.id, to, end);
      else this.unplug(end);
    }
    for (const port of old.values()) if (!idByKey.has(port.modelKey)) this.removePort(port.id);
  }

  /** Moves a cable with its transceiver and port settings to another port of the same device. */
  #plugOver(from: string, to: string, end: CableEnd): void {
    this.update('cableEnds', end.id, { portId: to });
    const module = this.#moduleIn(from);
    if (module && !this.#moduleIn(to)) this.update('transceivers', module.id, { portId: to });
    const config = this.get('portConfigs', from);
    if (config && !this.get('portConfigs', to)) this.insert('portConfigs', { ...config, portId: to });
  }

  // Cables

  /** Connects a port to one other port, or to several with a breakout cable. Null: not recorded yet. */
  connect(aPortId: string, b: string | null | readonly string[], style: CableStyle): Cable {
    const cable = this.insert('cables', {
      label: '',
      lengthMm: null,
      lengthSource: 'unknown',
      status: newCableStatus(this.#dossier.drawing),
      note: '',
      ...style,
      ...this.#base(),
    });
    const end = (side: 'A' | 'B', lane: number, portId: string | null) =>
      this.insert('cableEnds', {
        id: this.#newId(),
        ...this.#scope(),
        cableId: cable.id,
        side,
        lane,
        portId,
      });
    end('A', 1, aPortId);
    const others = Array.isArray(b) ? (b as string[]) : [b as string | null];
    for (const [i, portId] of others.entries()) end('B', i + 1, portId);
    return cable;
  }

  /** Keeps the cable, with this end not plugged in. A cable without any end left is removed. */
  unplug(end: CableEnd): void {
    const others = this.endsOf(end.cableId).filter((e) => e.id !== end.id);
    if (others.every((e) => e.portId === null)) this.removeCable(end.cableId);
    else this.update('cableEnds', end.id, { portId: null });
  }

  /** Fills in what these cables should measure along their route. Cables that leave the row stay as they are. */
  calculateLengths(cableIds: readonly string[], slackMm?: number): void {
    const { dossier } = applyChanges(this.#dossier, this.changes);
    const lengths = calculatedLengths(indexNetwork(dossier), dossier, new Set(cableIds), slackMm);
    for (const [id, lengthMm] of lengths) {
      this.update('cables', id, { lengthMm, lengthSource: 'calculated' });
    }
  }

  removeCable(id: string): void {
    for (const end of this.endsOf(id)) this.#delete('cableEnds', end.id);
    this.#delete('cables', id);
  }

  removeTransceiver(id: string): void {
    this.#delete('transceivers', id);
  }

  /** Removes a port with its settings and the cable in it. */
  removePort(id: string): void {
    const end = this.endAt(id);
    if (end) this.removeCable(end.cableId);
    const module = this.#moduleIn(id);
    if (module) this.#delete('transceivers', module.id);
    this.#delete('portConfigs', id);
    this.#delete('ports', id);
  }

  // Settings of ports, and VLANs

  /** Records settings for one or more ports. What is not mentioned stays as it is. */
  configure(portIds: readonly string[], settings: Partial<PortSettings>): void {
    for (const portId of portIds) {
      if (!this.get('ports', portId)) continue;
      const current = this.get('portConfigs', portId);
      const next = tidySettings({ ...(current ?? UNKNOWN_SETTINGS), ...settings });
      if (current) this.update('portConfigs', portId, next);
      else this.insert('portConfigs', { ...next, portId, ...this.#scope() });
    }
  }

  addVlan(input: Pick<Vlan, 'vid' | 'name' | 'purpose' | 'color' | 'subnet'>): Vlan {
    return this.insert('vlans', { ...input, ...this.#base() });
  }

  /** Remembers why a finding of the checks may stay. Earlier decisions about things that are gone are dropped. */
  accept(findingKey: string, reason: string, by: string, currentKeys: ReadonlySet<string>): void {
    for (const old of this.all('acceptances')) {
      if (old.findingKey === findingKey || !currentKeys.has(old.findingKey)) this.reopen(old.id);
    }
    const acceptedAt = new Date().toISOString();
    this.insert('acceptances', { ...this.#base(), findingKey, reason, acceptedBy: by, acceptedAt });
  }

  reopen(acceptanceId: string): void {
    this.#delete('acceptances', acceptanceId);
  }

  // Endpoints

  addEndpoint(
    input: Pick<Endpoint, 'name' | 'kind'> &
      Partial<Pick<Endpoint, 'roomId' | 'mac' | 'ip' | 'poeWatts'>> & { portType?: PortType; ports?: number },
  ): { endpoint: Endpoint; ports: Port[] } {
    const { portType = input.kind === 'mains' ? 'schuko' : 'rj45', ports: count = 1, ...rest } = input;
    const endpoint = this.insert('endpoints', {
      roomId: null,
      mac: null,
      ip: null,
      poeWatts: null,
      ...rest,
      ...this.#base(),
    });
    const ports: Port[] = [];
    for (let n = 0; n < count; n++) ports.push(...this.addEndpointPort(endpoint, portType));
    return { endpoint, ports };
  }

  /** One more connection on an endpoint. A wall outlet gets a front and a rear, so two ports. */
  addEndpointPort(endpoint: Endpoint, portType: PortType = 'rj45'): Port[] {
    const n = this.portsOf(endpoint.id).filter((p) => !p.modelKey.endsWith(':back')).length + 1;
    const front: Port = {
      ...this.#base(),
      deviceId: null,
      endpointId: endpoint.id,
      modelKey: `port:${n}`,
      name: String(n),
      portType,
      function: endpoint.kind === 'mains' ? 'power_out' : 'network',
      pairedPortId: null,
    };
    if (endpoint.kind !== 'wall_outlet') return [this.insert('ports', front)];
    const back: Port = {
      ...front,
      ...this.#base(),
      modelKey: `port:${n}:back`,
      portType: 'idc',
      function: 'passthrough',
      pairedPortId: front.id,
    };
    return [
      this.insert('ports', { ...front, function: 'passthrough', pairedPortId: back.id }),
      this.insert('ports', back),
    ];
  }

  // Removing, with everything that cannot exist without it

  remove(
    type: 'sites' | 'rooms' | 'rackRows' | 'racks' | 'devices' | 'endpoints' | 'cables' | 'vlans',
    id: string,
  ): void {
    const cascade = <T extends EntityType>(child: T, points: (row: Entity<T>) => boolean) => {
      for (const row of this.all(child)) if (points(row)) this.remove(child as never, keyOf(child, row));
    };
    switch (type) {
      case 'sites':
        cascade('rooms', (r) => r.siteId === id);
        break;
      case 'rooms':
        cascade('rackRows', (r) => r.roomId === id);
        // An endpoint is still there when its room is taken off the drawing.
        for (const e of this.all('endpoints')) {
          if (e.roomId === id) this.update('endpoints', e.id, { roomId: null });
        }
        break;
      case 'rackRows':
        cascade('racks', (r) => r.rowId === id);
        break;
      case 'racks':
        cascade('devices', (d) => d.rackId === id);
        break;
      case 'devices':
        cascade('devices', (d) => d.shelfDeviceId === id);
        for (const port of this.portsOf(id)) this.removePort(port.id);
        break;
      case 'endpoints':
        for (const port of this.portsOf(id)) this.removePort(port.id);
        break;
      case 'cables':
        this.removeCable(id);
        return;
      case 'vlans':
        for (const config of this.all('portConfigs')) {
          if (config.nativeVlanId === id) this.update('portConfigs', config.portId, { nativeVlanId: null });
          if (config.allowedVlanIds.includes(id)) {
            const allowedVlanIds = config.allowedVlanIds.filter((v) => v !== id);
            this.update('portConfigs', config.portId, { allowedVlanIds });
          }
        }
        break;
    }
    this.#delete(type, id);
  }
}

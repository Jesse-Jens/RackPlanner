import type { Cable, Change, Device, Dossier, EntityType, Port } from '@rackplanner/schema';
import { type ConnectionIssue, checkConnection } from './connect.ts';
import { portsForDevice } from './layout.ts';
import type { NetworkIndex } from './network.ts';
import { checkPlacement, type PlacementIssue } from './placement.ts';

/** Why a set of changes cannot be stored. */
export type ChangeProblem =
  | { code: 'placement'; issue: PlacementIssue; name: string }
  | { code: 'connection'; issue: ConnectionIssue; cableId: string }
  | { code: 'cable_ends'; cableId: string }
  | { code: 'ports_do_not_match_model'; deviceId: string; name: string }
  | { code: 'rack_name_taken'; name: string }
  | { code: 'vlan_taken'; vid: number }
  | { code: 'already_accepted'; findingKey: string }
  | { code: 'dangling'; type: EntityType; key: string }
  | { code: 'foreign'; type: EntityType; key: string };

/** Which fields point at which kind of record. */
const REFERENCES: { [T in EntityType]?: Record<string, EntityType> } = {
  rooms: { siteId: 'sites' },
  rackRows: { siteId: 'sites', roomId: 'rooms' },
  racks: { siteId: 'sites', rowId: 'rackRows' },
  devices: { rackId: 'racks', shelfDeviceId: 'devices' },
  endpoints: { roomId: 'rooms' },
  ports: { deviceId: 'devices', endpointId: 'endpoints', pairedPortId: 'ports' },
  portConfigs: { portId: 'ports', nativeVlanId: 'vlans', allowedVlanIds: 'vlans' },
  transceivers: { portId: 'ports' },
  cableEnds: { cableId: 'cables', portId: 'ports' },
};

function checkReferences(dossier: Dossier, changes: readonly Change[]): ChangeProblem[] {
  const ids = new Map<EntityType, Set<string>>();
  const idsOf = (type: EntityType) => {
    const known = ids.get(type) ?? new Set((dossier[type] as { id: string }[]).map((r) => r.id));
    ids.set(type, known);
    return known;
  };
  const deleted = new Set(changes.filter((c) => c.op === 'delete').map((c) => c.type));
  const written = new Map<EntityType, Set<string>>();
  for (const change of changes) {
    if (change.op === 'delete') continue;
    const keys = written.get(change.type) ?? new Set();
    written.set(change.type, keys.add(change.key));
  }
  const problems: ChangeProblem[] = [];
  const { customer, drawing } = dossier;
  for (const [type, fields] of Object.entries(REFERENCES) as [EntityType, Record<string, EntityType>][]) {
    // Look at the rows that were written, or at all rows when something they point at was removed.
    const all = Object.values(fields).some((target) => deleted.has(target));
    const keys = written.get(type);
    if (!all && !keys) continue;
    for (const row of dossier[type] as unknown as Record<string, string | string[] | null>[]) {
      const key = String(type === 'portConfigs' ? row.portId : row.id);
      if (!all && !keys?.has(key)) continue;
      const broken = Object.entries(fields).some(([field, target]) => {
        const value = row[field];
        const wanted = Array.isArray(value) ? value : value ? [value] : [];
        return wanted.some((id) => !idsOf(target).has(id));
      });
      if (broken) problems.push({ code: 'dangling', type, key });
    }
  }
  for (const change of changes) {
    if (change.op !== 'insert') continue;
    const value = change.value as { customerId: string; drawingId: string };
    if (value.customerId !== customer.id || value.drawingId !== drawing.id) {
      problems.push({ code: 'foreign', type: change.type, key: change.key });
    }
  }
  return problems;
}

const shapeOf = (port: Port, keyById: Map<string, string>) =>
  [port.modelKey, port.portType, port.function, port.pairedPortId && keyById.get(port.pairedPortId)].join(
    '|',
  );

/** The ports of a device are exactly the ones its model describes; only their names are free. */
function portsMatch(device: Device, ports: readonly Port[]): boolean {
  const { customerId, drawingId } = device;
  let n = 0;
  const wanted = portsForDevice(device.model, { customerId, drawingId, deviceId: device.id }, () =>
    String(++n),
  );
  const shapes = (list: readonly Port[]) => {
    const keys = new Map(list.map((p) => [p.id, p.modelKey]));
    return new Set(list.map((p) => shapeOf(p, keys)));
  };
  const [a, b] = [shapes(wanted), shapes(ports)];
  return wanted.length === ports.length && a.size === b.size && [...a].every((shape) => b.has(shape));
}

function checkDevices(
  before: NetworkIndex,
  after: NetworkIndex,
  changes: readonly Change[],
): ChangeProblem[] {
  const problems: ChangeProblem[] = [];
  const placed = new Set<string>();
  const remodelled = new Set<string>();
  for (const change of changes) {
    if (change.type === 'ports') {
      const port = after.ports.get(change.key) ?? before.ports.get(change.key);
      if (port?.deviceId && change.op !== 'update') remodelled.add(port.deviceId);
    }
    if (change.type !== 'devices' || change.op === 'delete') continue;
    const set = change.op === 'insert' ? change.value : change.set;
    if ('model' in set) remodelled.add(change.key);
    if (['rackId', 'mount', 'positionU', 'shelfDeviceId', 'xMm'].some((f) => f in set))
      placed.add(change.key);
  }
  for (const id of remodelled) {
    const device = after.devices.get(id);
    if (device && !portsMatch(device, after.portsByOwner.get(id) ?? [])) {
      problems.push({ code: 'ports_do_not_match_model', deviceId: id, name: device.name });
    }
  }
  const check = (device: Device | undefined, refused: (issue: PlacementIssue) => boolean) => {
    const rack = device && after.racks.get(device.rackId);
    if (!device || !rack) return;
    for (const issue of checkPlacement(rack, after.devicesByRack.get(rack.id) ?? [], device)) {
      if (issue.severity === 'error' && refused(issue)) {
        problems.push({ code: 'placement', issue, name: device.name });
      }
    }
  };
  for (const id of placed) check(after.devices.get(id), () => true);
  // Correcting a size to what was measured may reveal that something does not fit. That is worth
  // recording, so only what cannot be drawn at all is refused; the checks report the rest.
  const impossible = (issue: PlacementIssue) =>
    issue.code === 'outside_rack' || issue.code === 'model_layout_invalid' || issue.code === 'u_occupied';
  for (const id of remodelled) if (!placed.has(id)) check(after.devices.get(id), impossible);
  for (const change of changes) {
    if (change.type !== 'racks' || change.op !== 'update' || !('heightU' in change.set)) continue;
    for (const device of after.devicesByRack.get(change.key) ?? []) {
      check(device, (issue) => issue.code === 'outside_rack');
    }
  }
  return problems;
}

/** Everything wrong with how one cable is plugged in. */
export function checkCable(net: NetworkIndex, cable: Cable): ConnectionIssue[] {
  const ends = net.endsByCable.get(cable.id) ?? [];
  const of = (side: 'A' | 'B') =>
    ends
      .filter((e) => e.side === side && e.portId)
      .flatMap((e) => {
        const port = net.ports.get(e.portId as string);
        return port ? [{ port, transceiver: net.transceivers.get(port.id) ?? null }] : [];
      });
  const [a, bs] = [of('A')[0], of('B')];
  if (a) return checkConnection(cable.kind, a, bs);
  const [first, ...rest] = bs;
  return first ? checkConnection(cable.kind, first, rest) : [];
}

function checkCables(before: NetworkIndex, after: NetworkIndex, changes: readonly Change[]): ChangeProblem[] {
  const cableIds = new Set<string>();
  for (const change of changes) {
    if (change.type === 'cables' && change.op !== 'delete') cableIds.add(change.key);
    if (change.type === 'cableEnds') {
      const end = after.endById.get(change.key) ?? before.endById.get(change.key);
      if (end) cableIds.add(end.cableId);
    }
    if (change.type === 'transceivers') {
      const module = after.transceiverById.get(change.key) ?? before.transceiverById.get(change.key);
      const end = module && after.endByPort.get(module.portId);
      if (end) cableIds.add(end.cableId);
    }
  }
  const uses = new Map<string, number>();
  for (const { portId } of after.endById.values()) {
    if (portId) uses.set(portId, (uses.get(portId) ?? 0) + 1);
  }
  const problems: ChangeProblem[] = [];
  for (const cableId of cableIds) {
    const cable = after.cables.get(cableId);
    if (!cable) continue;
    const ends = after.endsByCable.get(cableId) ?? [];
    const lanes = new Set(ends.map((e) => `${e.side}${e.lane}`));
    if (ends.filter((e) => e.side === 'A').length !== 1 || ends.length < 2 || lanes.size !== ends.length) {
      problems.push({ code: 'cable_ends', cableId });
    }
    for (const end of ends) {
      if (end.portId && (uses.get(end.portId) ?? 0) > 1) {
        const issue = { code: 'port_in_use', severity: 'error', portId: end.portId } as const;
        problems.push({ code: 'connection', issue, cableId });
      }
    }
    for (const issue of checkCable(after, cable)) {
      if (issue.severity === 'error') problems.push({ code: 'connection', issue, cableId });
    }
  }
  return problems;
}

function checkNames(dossier: Dossier, changes: readonly Change[]): ChangeProblem[] {
  const problems: ChangeProblem[] = [];
  const types = new Set(changes.filter((c) => c.op !== 'delete').map((c) => c.type));
  if (types.has('racks')) {
    const seen = new Set<string>();
    for (const rack of dossier.racks) {
      const name = `${rack.siteId}|${rack.name.toLowerCase()}`;
      if (seen.has(name)) problems.push({ code: 'rack_name_taken', name: rack.name });
      seen.add(name);
    }
  }
  if (types.has('vlans')) {
    const seen = new Set<number>();
    for (const { vid } of dossier.vlans) {
      if (seen.has(vid)) problems.push({ code: 'vlan_taken', vid });
      seen.add(vid);
    }
  }
  if (types.has('acceptances')) {
    const seen = new Set<string>();
    for (const { findingKey } of dossier.acceptances) {
      if (seen.has(findingKey)) problems.push({ code: 'already_accepted', findingKey });
      seen.add(findingKey);
    }
  }
  return problems;
}

/** Rules that hold between records. The shape of single records is the job of the schemas. */
export function checkChanges(
  before: NetworkIndex,
  after: NetworkIndex,
  dossier: Dossier,
  changes: readonly Change[],
): ChangeProblem[] {
  const broken = checkReferences(dossier, changes);
  if (broken.length > 0) return broken;
  return [
    ...checkNames(dossier, changes),
    ...checkDevices(before, after, changes),
    ...checkCables(before, after, changes),
  ];
}

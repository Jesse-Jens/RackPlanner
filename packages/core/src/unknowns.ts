import type { Dossier, EndpointKind } from '@rackplanner/schema';
import { type Place, rackIdsOf } from './checks.ts';
import { cachedLayout } from './layout.ts';
import { portLabel } from './names.ts';
import type { NetworkIndex } from './network.ts';
import { wiresOf } from './port-settings.ts';
import { powerNodes } from './power.ts';
import { trace } from './trace.ts';

/** What still has to be found out: values that are recorded as unknown, which is not the same as empty. */
export const UNKNOWN_KINDS = [
  'cable_end',
  'port_state',
  'port_mode',
  'port_vlan',
  'port_trunk',
  'port_poe',
  'port_dot1x',
  'endpoint_poe',
  'endpoint_room',
  'device_depth',
  'device_power',
  'device_poe_budget',
  'device_supply',
  'transceiver',
  'cable_status',
  'cable_length',
] as const;
export type UnknownKind = (typeof UNKNOWN_KINDS)[number];

export interface Unknown {
  kind: UnknownKind;
  place: Place;
  /** Empty for something that is not connected to any rack. */
  rackIds: string[];
}

const USUALLY_POE: ReadonlySet<EndpointKind> = new Set(['phone', 'access_point', 'camera']);

export function listUnknowns(net: NetworkIndex, dossier: Dossier): Unknown[] {
  const found: Unknown[] = [];
  const add = (kind: UnknownKind, place: Place, rackIds = rackIdsOf(net, [place])) =>
    found.push({ kind, place, rackIds });

  for (const cable of dossier.cables) {
    const place: Place = { kind: 'cable', id: cable.id, name: cable.label || '–' };
    if ((net.endsByCable.get(cable.id) ?? []).some((e) => e.portId === null)) add('cable_end', place);
    if (cable.status === 'unknown') add('cable_status', place);
    if (cable.lengthMm === null) add('cable_length', place);
  }

  for (const wire of wiresOf(net)) {
    if (!wire.forwards) continue;
    const { port, config } = wire;
    const place: Place = { kind: 'port', id: port.id, name: portLabel(net, port.id) };
    if (!config || config.adminState === 'unknown') add('port_state', place);
    // An unused port only has to be known to be on or off.
    if (config?.adminState === 'off' || (wire.idle && config?.adminState !== 'on')) continue;
    if (!config || config.mode === 'unknown') add('port_mode', place);
    if (config && (config.mode === 'access' || config.mode === 'trunk') && !config.nativeVlanId) {
      add('port_vlan', place);
    }
    if (config?.mode === 'trunk' && config.allowedVlanMode === 'unknown') add('port_trunk', place);
    if (wire.placed.poeWatts && (!config || config.poe === 'unknown')) add('port_poe', place);
    if (config?.mode === 'access' && config.dot1x === 'unknown') add('port_dot1x', place);
  }

  for (const endpoint of dossier.endpoints) {
    const noRoom = endpoint.roomId === null;
    const noNeed = endpoint.poeWatts === null && USUALLY_POE.has(endpoint.kind);
    if (!noRoom && !noNeed) continue;
    const place: Place = { kind: 'endpoint', id: endpoint.id, name: endpoint.name };
    const ports = trace(net, { kind: 'endpoint', id: endpoint.id }).flatMap((path) =>
      path.hops.flatMap((hop) => (hop.type === 'port' ? [{ kind: 'port' as const, id: hop.portId }] : [])),
    );
    const rackIds = rackIdsOf(net, ports);
    if (noRoom) add('endpoint_room', place, rackIds);
    if (noNeed) add('endpoint_poe', place, rackIds);
  }

  for (const device of dossier.devices) {
    const { model } = device;
    const place: Place = { kind: 'device', id: device.id, name: device.name };
    if (model.depthMm === null) add('device_depth', place);
    const ports = cachedLayout(model).ports;
    const powered = ports.some((p) => p.function === 'power_in');
    if (powered && model.power.maxWatts === null) add('device_power', place);
    if (powered && powerNodes(net).get(device.id)?.feeds.length === 0) add('device_supply', place);
    if (ports.some((p) => p.poeWatts) && model.power.poeBudgetWatts === null) add('device_poe_budget', place);
  }

  for (const end of net.endByPort.values()) {
    const cable = net.cables.get(end.cableId);
    const port = net.ports.get(end.portId ?? '');
    const cage =
      port && ['sfp', 'sfp+', 'sfp28', 'sfp56', 'qsfp+', 'qsfp28', 'qsfp56'].includes(port.portType);
    if (!cage || !cable || cable.kind.startsWith('dac') || net.transceivers.has(port.id)) continue;
    add('transceiver', { kind: 'port', id: port.id, name: portLabel(net, port.id) });
  }
  return found;
}

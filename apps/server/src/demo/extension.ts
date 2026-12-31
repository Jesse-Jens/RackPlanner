import {
  applyCommand,
  copyDossier,
  Edit,
  indexNetwork,
  revisionsFor,
  sequentialIds,
} from '@rackplanner/core';
import { templateById } from '@rackplanner/library';
import type { Dossier, Mount } from '@rackplanner/schema';
import { COLORS } from './kit.ts';

/**
 * A design for the logistics customer: the office gets a second floor. It adds a panel, a switch and a
 * UPS, moves the server and one of its power cables, and takes a phone away. So every kind of difference
 * is in it.
 */
export function extension(base: Dossier): Dossier {
  const newId = sequentialIds('design');
  const copy = copyDossier(
    base,
    {
      ...base.drawing,
      id: newId(),
      name: 'Uitbreiding 2e verdieping',
      kind: 'design',
      basedOnId: base.drawing.id,
      basedOnRevision: base.drawing.revision,
    },
    newId,
  );
  const net = indexNetwork(copy);
  const e = new Edit(copy, net, newId);
  const named = <T extends { name: string }>(list: readonly T[], name: string): T => {
    const found = list.find((item) => item.name === name);
    if (!found) throw new Error(`The demo has no ${name}`);
    return found;
  };
  const port = (device: string, key: string) => {
    const owner = named(e.all('devices'), device);
    const found = e.portsOf(owner.id).find((p) => p.modelKey === key);
    if (!found) throw new Error(`${device} has no port ${key}`);
    return found.id;
  };
  const vlan = (name: string) => named(copy.vlans, name).id;
  const sr2 = named(copy.racks, 'SR-02').id;
  const add = (
    name: string,
    template: string,
    positionU: number,
    mount: Mount = 'front',
    managementIp?: string,
  ) =>
    e.addDevice({
      rackId: sr2,
      name,
      mount,
      positionU,
      model: templateById(template),
      modelId: template,
      managementIp: managementIp ?? null,
    });

  add('PP4', 'tpl-panel-24', 37);
  add('SW6', 'tpl-switch-24-4', 36, 'front', '192.0.2.16');
  add('UPS3', 'tpl-ups-2u-short', 33, 'rear', '192.0.2.22');

  // The new switch hangs on the aggregation switch and on a UPS and a group of its own.
  const cables: string[] = [];
  const cable = (...args: Parameters<Edit['connect']>) => cables.push(e.connect(...args).id);
  cable(port('SW3', 'sfp:3'), port('SW6', 'uplink:25'), { kind: 'dac', color: COLORS.black, label: 'U-007' });
  for (const [end, description] of [
    [port('SW3', 'sfp:3'), 'SW6'],
    [port('SW6', 'uplink:25'), 'SW3'],
  ] as const) {
    e.configure([end], {
      adminState: 'on',
      mode: 'trunk',
      nativeVlanId: vlan('Beheer'),
      allowedVlanMode: 'list',
      allowedVlanIds: copy.vlans.map((v) => v.id),
      speedMbps: 10_000,
      poe: 'off',
      dot1x: 'off',
      lagGroup: null,
      description,
    });
  }
  const power = { color: COLORS.black };
  const site = named(copy.sites, 'Hoofdvestiging');
  const group = e.addEndpoint({
    name: 'Groep 9',
    kind: 'mains',
    roomId: named(copy.rooms, 'Serverruimte').id,
  });
  cable(group.ports[0]?.id ?? '', port('UPS3', 'power:1'), {
    ...power,
    kind: 'power-schuko-c13',
    label: 'S-012',
  });
  cable(port('UPS3', 'outlet:1'), port('SW6', 'power:1'), {
    ...power,
    kind: 'power-c13-c14',
    label: 'S-013',
  });

  // Eight workplaces, two access points and two spare outlets on the new floor.
  const floor = e.addRoom(site.id, { name: 'Kantoor boven', floor: '2e verdieping' });
  for (let n = 1; n <= 12; n++) {
    const number = 200 + n;
    const outlet = e.addEndpoint({ name: `WCD-${number}`, kind: 'wall_outlet', roomId: floor.id });
    const [front, back] = outlet.ports;
    e.connect(port('PP4', `copper:${n}:back`), back?.id ?? '', {
      kind: 'cat6a',
      color: COLORS.fixed,
      label: `V-${number}`,
    });
    if (n > 10) {
      e.configure([port('SW6', `copper:${n}`)], { adminState: 'off' });
      continue;
    }
    const wifi = n > 8;
    cable(port('SW6', `copper:${n}`), port('PP4', `copper:${n}`), {
      kind: 'cat6',
      color: wifi ? COLORS.violet : COLORS.blue,
      label: `P-${number}`,
    });
    const user = e.addEndpoint({
      name: wifi ? `AP-0${n - 2}` : `WP-${18 + n}`,
      kind: wifi ? 'access_point' : 'workstation',
      roomId: floor.id,
      ip: wifi ? `203.0.113.${90 + n}` : `198.51.100.${60 + n}`,
      mac: `00:00:5E:00:53:${(0xe0 + n).toString(16).toUpperCase()}`,
      poeWatts: wifi ? 21 : null,
    });
    e.connect(front?.id ?? '', user.ports[0]?.id ?? '', {
      kind: 'cat6',
      color: COLORS.grey,
      label: `A-${number}`,
      lengthMm: 3000,
      lengthSource: 'measured',
    });
    e.configure([port('SW6', `copper:${n}`)], {
      adminState: 'on',
      mode: 'access',
      nativeVlanId: vlan(wifi ? 'Wifi-apparatuur' : 'Kantoor'),
      speedMbps: 1000,
      poe: wifi ? 'on' : 'off',
      dot1x: wifi ? 'off' : 'on',
      description: user.endpoint.name,
    });
  }
  const unused = Array.from({ length: 12 }, (_, i) => port('SW6', `copper:${13 + i}`));
  e.configure([...unused, ...[26, 27, 28].map((n) => port('SW6', `uplink:${n}`))], { adminState: 'off' });

  // The server moves up, and its second supply goes to the other UPS.
  e.moveDevice(named(copy.devices, 'SRV1').id, { positionU: 28 });
  const second = e.endAt(port('SRV1', 'power:2'));
  const from = second && e.endsOf(second.cableId).find((end) => end.id !== second.id);
  if (from) e.update('cableEnds', from.id, { portId: port('UPS1', 'outlet:4') });
  // The trunk to SW2 lets the cameras through on both sides, and one phone is no longer needed.
  e.configure([port('SW2', 'uplink:25')], { allowedVlanIds: copy.vlans.map((v) => v.id) });
  e.remove('endpoints', named(copy.endpoints, 'TEL-08').id);
  const phonePorts = copy.portConfigs.filter((c) => c.description === 'TEL-08').map((c) => c.portId);
  e.configure(phonePorts, { adminState: 'off', poe: 'off', description: '' });

  const moved = copy.cables.filter((c) =>
    e.endsOf(c.id).some((end) => {
      const owner = net.ports.get(end.portId ?? '')?.deviceId;
      return owner === named(copy.devices, 'SRV1').id;
    }),
  );
  e.calculateLengths([...cables, ...moved.map((c) => c.id)]);

  const { changes } = e;
  const result = applyCommand(copy, { changes, revisions: revisionsFor(copy, changes) }, net);
  if (!result.ok) throw new Error(`The demo design is not possible: ${JSON.stringify(result)}`);
  return result.dossier;
}

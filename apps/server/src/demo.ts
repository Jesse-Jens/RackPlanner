import { DossierBuilder, indexNetwork, orderLengthMm, routeCables, sequentialIds } from '@rackplanner/core';
import { templateById } from '@rackplanner/library';
import type { Device, Dossier, EndpointKind, Mount, Vlan } from '@rackplanner/schema';

const COLORS = {
  blue: '#2f6fd0',
  grey: '#9aa1ab',
  yellow: '#e0b020',
  green: '#2e9a57',
  black: '#24282e',
  aqua: '#25a9a9',
  violet: '#8250c4',
};

interface Group {
  kind: EndpointKind;
  prefix: string;
  room: string;
  vlan: Vlan;
  color: string;
  poeWatts: number | null;
  count: number;
}

/**
 * One 42U rack with a gateway, two switches, two patch panels, 48 patch cables and a UPS on the rear
 * rails behind the switches. All names, addresses and numbers are made up; IP addresses come from the
 * documentation ranges and MAC addresses from the range reserved for documentation (RFC 7042).
 */
export function demoRack(): Dossier {
  const b = new DossierBuilder(
    sequentialIds('demo'),
    { name: 'Voorbeeldlogistiek', shortCode: 'VL' },
    'Bestaand netwerk',
  );
  const site = b.site('Hoofdvestiging', 'Voorbeeldweg 1, Voorbeeldstad');
  const server = b.room(site, 'Serverruimte', 'Begane grond');
  const office = b.room(site, 'Kantoor', '1e verdieping');
  const warehouse = b.room(site, 'Magazijn', 'Begane grond');
  const rack = b.rack(b.row(server, 'Rij A'), { name: 'SR-01' });

  const vlans = {
    mgmt: b.vlan(10, 'Beheer', 'management', '#6b7280', '192.0.2.0/26'),
    users: b.vlan(20, 'Kantoor', 'users', '#2f6fd0', '198.51.100.0/25'),
    voice: b.vlan(30, 'Telefonie', 'voice', '#2e9a57', '198.51.100.128/26'),
    camera: b.vlan(40, 'Cameras', 'camera', '#c2571a', '203.0.113.0/26'),
    wifi: b.vlan(50, 'Wifi-apparatuur', 'iot', '#8250c4', '203.0.113.64/26'),
  };

  let macTail = 0;
  const mac = () => `00:00:5E:00:53:${(macTail++).toString(16).padStart(2, '0').toUpperCase()}`;
  const add = (
    name: string,
    template: string,
    u: number,
    mount: Mount = 'front',
    managementIp: string | null = null,
  ) =>
    b.device(rack, name, templateById(template), u, {
      modelId: template,
      mount,
      managementIp,
      mac: managementIp ? mac() : null,
    });

  const pp1 = add('PP1', 'tpl-panel-24', 41);
  add('KG1', 'tpl-cable-manager', 40);
  const sw1 = add('SW1', 'tpl-switch-24-4', 39, 'front', '192.0.2.11');
  const sw2 = add('SW2', 'tpl-switch-24-4', 38, 'front', '192.0.2.12');
  add('KG2', 'tpl-cable-manager', 37);
  const pp2 = add('PP2', 'tpl-panel-24', 36);
  const gw = add('GW1', 'tpl-gateway-8-2', 34, 'front', '192.0.2.1');
  // 325 mm in front, 300 mm behind and 100 mm for cables: 725 of the 740 mm between the rails.
  const ups = add('UPS1', 'tpl-ups-2u-short', 38, 'rear', '192.0.2.20');

  // GW1 -> SW1 over copper DAC, SW1 -> SW2 over fibre with matching transceivers.
  b.cable('dac', b.port(gw, 'uplink:10'), b.port(sw1, 'uplink:25'), { label: 'U-001', color: COLORS.black });
  b.transceiver(b.port(sw1, 'uplink:28'), 'sr', 'lc-duplex', 10_000);
  b.transceiver(b.port(sw2, 'uplink:25'), 'sr', 'lc-duplex', 10_000);
  b.cable('fiber-om4', b.port(sw1, 'uplink:28'), b.port(sw2, 'uplink:25'), {
    label: 'U-002',
    color: COLORS.aqua,
  });
  const trunk = (port: ReturnType<typeof b.port>, description: string) =>
    b.configure(port, {
      adminState: 'on',
      mode: 'trunk',
      nativeVlanId: vlans.mgmt.id,
      allowedVlanMode: 'list',
      allowedVlanIds: Object.values(vlans).map((v) => v.id),
      speedMbps: 10_000,
      poe: 'off',
      dot1x: 'off',
      description,
    });
  trunk(b.port(gw, 'uplink:10'), 'SW1');
  trunk(b.port(sw1, 'uplink:25'), 'GW1');
  trunk(b.port(sw1, 'uplink:28'), 'SW2');
  trunk(b.port(sw2, 'uplink:25'), 'SW1');

  const provider = b.endpoint('Glasaansluiting provider', 'provider', { roomId: server.id });
  b.cable('cat6a', b.port(gw, 'wan:9'), b.port(provider, 'port:1'), { label: 'W-001', color: COLORS.green });

  const rooms = { office: office.id, warehouse: warehouse.id };
  const groups: Group[] = [
    {
      kind: 'workstation',
      prefix: 'WP',
      room: rooms.office,
      vlan: vlans.users,
      color: COLORS.blue,
      poeWatts: null,
      count: 18,
    },
    {
      kind: 'phone',
      prefix: 'TEL',
      room: rooms.office,
      vlan: vlans.voice,
      color: COLORS.grey,
      poeWatts: 7,
      count: 8,
    },
    {
      kind: 'printer',
      prefix: 'PRN',
      room: rooms.office,
      vlan: vlans.users,
      color: COLORS.blue,
      poeWatts: null,
      count: 2,
    },
    {
      kind: 'access_point',
      prefix: 'AP',
      room: rooms.warehouse,
      vlan: vlans.wifi,
      color: COLORS.violet,
      poeWatts: 21,
      count: 6,
    },
    {
      kind: 'camera',
      prefix: 'CAM',
      room: rooms.warehouse,
      vlan: vlans.camera,
      color: COLORS.yellow,
      poeWatts: 12,
      count: 8,
    },
  ];
  const endpoints = groups.flatMap((g) =>
    Array.from({ length: g.count }, (_, i) => ({ ...g, index: i + 1 })),
  );

  const subnetHost = (vlan: Vlan, host: number) => {
    const [network = ''] = (vlan.subnet ?? '').split('/');
    const parts = network.split('.').map(Number);
    return [...parts.slice(0, 3), (parts[3] ?? 0) + host].join('.');
  };

  const hosts = new Map<string, number>();
  for (let n = 1; n <= 48; n++) {
    const [panel, sw] = n <= 24 ? [pp1, sw1] : [pp2, sw2];
    const p = ((n - 1) % 24) + 1;
    const number = String(n).padStart(3, '0');
    const target = endpoints[n - 1];
    const switchPort = b.port(sw as Device, `copper:${p}`);
    b.cable('cat6', switchPort, b.port(panel as Device, `copper:${p}`), {
      label: `P-${number}`,
      color: target?.color ?? COLORS.grey,
      status: target ? 'tested' : 'connected',
    });
    const outlet = b.endpoint(`WCD-${number}`, 'wall_outlet', { roomId: target?.room ?? office.id });
    b.cable('cat6a', b.port(panel as Device, `copper:${p}:back`), b.port(outlet, 'port:1:back'), {
      label: `V-${number}`,
      color: '#c8ccd2',
      status: 'tested',
    });
    if (!target) {
      // Spare outlets: the switch side of a few is deliberately still unknown.
      b.configure(switchPort, { adminState: n % 2 ? 'off' : 'unknown', mode: 'access' });
      continue;
    }
    const host = (hosts.get(target.vlan.id) ?? 9) + 1;
    hosts.set(target.vlan.id, host);
    const endpoint = b.endpoint(`${target.prefix}-${String(target.index).padStart(2, '0')}`, target.kind, {
      roomId: target.room,
      mac: mac(),
      ip: subnetHost(target.vlan, host),
      poeWatts: target.poeWatts,
    });
    b.cable('cat6', b.port(outlet, 'port:1'), b.port(endpoint, 'port:1'), {
      label: `A-${number}`,
      color: COLORS.grey,
      ...(n % 5 === 0 ? {} : { lengthMm: 3000, lengthSource: 'measured' as const }),
    });
    b.configure(switchPort, {
      adminState: 'on',
      mode: 'access',
      nativeVlanId: target.vlan.id,
      speedMbps: 1000,
      poe: target.poeWatts ? 'on' : 'off',
      dot1x: target.kind === 'workstation' ? 'on' : 'off',
      description: endpoint.name,
    });
  }

  const mains = b.endpoint('Groep 7', 'mains', { roomId: server.id, portType: 'schuko' });
  b.cable('power-schuko-c13', b.port(mains, 'port:1'), b.port(ups, 'power:1'), {
    label: 'S-001',
    color: COLORS.black,
  });
  for (const [i, device] of [sw1, sw2, gw].entries()) {
    b.cable('power-c13-c14', b.port(ups, `outlet:${i + 1}`), b.port(device, 'power:1'), {
      label: `S-00${i + 2}`,
      color: COLORS.black,
    });
  }
  b.cable('cat6', b.port(gw, 'lan:1'), b.port(ups, 'mgmt:1'), { label: 'M-001', color: COLORS.grey });

  return withCalculatedLengths(b.dossier);
}

/** Fills in the length of cables inside the rack from their route. Fixed cabling stays "unknown". */
function withCalculatedLengths(dossier: Dossier): Dossier {
  const net = indexNetwork(dossier);
  for (const route of routeCables(net, dossier.racks, dossier.cables)) {
    const cable = net.cables.get(route.cableId);
    if (!cable || route.lengthMm === null) continue;
    cable.lengthMm = orderLengthMm(route.lengthMm);
    cable.lengthSource = 'calculated';
  }
  return dossier;
}

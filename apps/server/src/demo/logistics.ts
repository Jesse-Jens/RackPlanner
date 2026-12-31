import { DossierBuilder, sequentialIds } from '@rackplanner/core';
import { templateById } from '@rackplanner/library';
import type { Device, Dossier, Mount, Port, Rack } from '@rackplanner/schema';
import { COLORS, Kit, spread, withCalculatedLengths } from './kit.ts';

/**
 * Two cabinets of 42U next to each other in the server room and one of 12U in the warehouse, connected
 * with fibre. The first cabinet is the one of checkpoint 1.
 */
export function logistics(): Dossier {
  const b = new DossierBuilder(
    sequentialIds('demo'),
    { name: 'Voorbeeldlogistiek', shortCode: 'VL' },
    'Bestaand netwerk',
  );
  const kit = new Kit(b);
  const site = b.site('Hoofdvestiging', 'Voorbeeldweg 1, Voorbeeldstad');
  const server = b.room(site, 'Serverruimte', 'Begane grond', '0A');
  const office = b.room(site, 'Kantoor', '1e verdieping', '1A');
  const warehouse = b.room(site, 'Magazijn', 'Begane grond', '0B');
  const row = b.row(server, 'Rij A');
  const sr1 = b.rack(row, { name: 'SR-01' });
  const sr2 = b.rack(row, { name: 'SR-02' });
  const mg1 = b.rack(b.row(warehouse, 'Wand'), {
    name: 'MG-01',
    heightU: 12,
    type: 'wall',
    widthMm: 600,
    outerDepthMm: 600,
    railDistanceMm: 480,
    frontRailToDoorMm: 60,
    rearRailToDoorMm: 60,
  });

  const vlans = {
    mgmt: b.vlan(10, 'Beheer', 'management', '#6b7280', '192.0.2.0/26'),
    users: b.vlan(20, 'Kantoor', 'users', '#2f6fd0', '198.51.100.0/25'),
    voice: b.vlan(30, 'Telefonie', 'voice', '#2e9a57', '198.51.100.128/26'),
    camera: b.vlan(40, 'Cameras', 'camera', '#c2571a', '203.0.113.0/26'),
    wifi: b.vlan(50, 'Wifi-apparatuur', 'iot', '#8250c4', '203.0.113.64/26'),
  };

  const into =
    (rack: Rack) =>
    (name: string, template: string, u: number, mount: Mount = 'front', managementIp: string | null = null) =>
      b.device(rack, name, templateById(template), u, {
        modelId: template,
        mount,
        managementIp,
        mac: managementIp ? kit.mac() : null,
      });

  // SR-01
  const add = into(sr1);
  const pp1 = add('PP1', 'tpl-panel-24', 41);
  add('KG1', 'tpl-cable-manager', 40);
  const sw1 = add('SW1', 'tpl-switch-24-4', 39, 'front', '192.0.2.11');
  const sw2 = add('SW2', 'tpl-switch-24-4', 38, 'front', '192.0.2.12');
  add('KG2', 'tpl-cable-manager', 37);
  const pp2 = add('PP2', 'tpl-panel-24', 36);
  const gw = add('GW1', 'tpl-gateway-8-2', 34, 'front', '192.0.2.1');
  // 325 mm in front, 300 mm behind and 100 mm for cables: 725 of the 740 mm between the rails.
  const ups = add('UPS1', 'tpl-ups-2u-short', 38, 'rear', '192.0.2.20');

  // SR-02, with a switch on the rear rails behind the fibre panel.
  const add2 = into(sr2);
  const gp1 = add2('GP1', 'tpl-fiber-lc-24', 41);
  add2('KG3', 'tpl-cable-manager', 40);
  const sw3 = add2('SW3', 'tpl-aggregation-16', 39, 'front', '192.0.2.13');
  const sw4 = add2('SW4', 'tpl-switch-8-2', 41, 'rear', '192.0.2.14');
  const srv = add2('SRV1', 'tpl-server-2u', 20, 'front', '192.0.2.30');
  const ups2 = add2('UPS2', 'tpl-ups-2u-short', 38, 'rear', '192.0.2.21');

  // MG-01
  const add3 = into(mg1);
  const gp2 = add3('GP2', 'tpl-fiber-lc-24', 12);
  const pp3 = add3('PP3', 'tpl-panel-24', 11);
  const sw5 = add3('SW5', 'tpl-switch-24-4', 10, 'front', '192.0.2.15');
  const pdu = add3('PDU1', 'tpl-pdu-schuko-8', 1);

  const trunk = (port: Port, description: string, lagGroup: string | null = null) =>
    b.configure(port, {
      adminState: 'on',
      mode: 'trunk',
      nativeVlanId: vlans.mgmt.id,
      allowedVlanMode: 'list',
      allowedVlanIds: Object.values(vlans).map((v) => v.id),
      speedMbps: 10_000,
      poe: 'off',
      dot1x: 'off',
      lagGroup,
      description,
    });
  let uplink = 0;
  const label = () => `U-${String(++uplink).padStart(3, '0')}`;
  /** Copper DAC inside a row of racks. */
  const dac = (x: Device, xKey: string, y: Device, yKey: string, lag: string | null = null) => {
    b.cable('dac', b.port(x, xKey), b.port(y, yKey), { label: label(), color: COLORS.black });
    trunk(b.port(x, xKey), y.name, lag);
    trunk(b.port(y, yKey), x.name, lag);
  };
  const optic = (port: Port, kind: 'sr' | 'lr' = 'sr') => b.transceiver(port, kind, 'lc-duplex', 10_000);

  // GW1 -> SW1 over copper DAC, SW1 -> SW2 over fibre with matching transceivers.
  dac(gw, 'uplink:10', sw1, 'uplink:25');
  optic(b.port(sw1, 'uplink:28'));
  optic(b.port(sw2, 'uplink:25'));
  b.cable('fiber-om4', b.port(sw1, 'uplink:28'), b.port(sw2, 'uplink:25'), {
    label: label(),
    color: COLORS.aqua,
  });
  trunk(b.port(sw1, 'uplink:28'), 'SW2');
  trunk(b.port(sw2, 'uplink:25'), 'SW1');

  // Two uplinks from SR-01 to the aggregation switch next to it, and one more to the switch at the rear.
  dac(sw1, 'uplink:26', sw3, 'sfp:1');
  dac(sw2, 'uplink:26', sw3, 'sfp:2');
  dac(sw3, 'sfp:16', sw4, 'uplink:9');
  dac(srv, 'sfp:1', sw3, 'sfp:5', 'LAG1');
  dac(srv, 'sfp:2', sw3, 'sfp:6', 'LAG1');
  b.cable('cat6', b.port(srv, 'mgmt:1'), b.port(sw4, 'copper:1'), { label: 'M-002', color: COLORS.grey });
  b.cable('cat6', b.port(ups2, 'mgmt:1'), b.port(sw4, 'copper:2'), { label: 'M-003', color: COLORS.grey });

  // Two single-mode pairs to the warehouse: aggregation switch, panel, building fibre, panel, switch.
  for (const n of [1, 2]) {
    const [near, far] = [b.port(sw3, `sfp:${8 + n}`), b.port(sw5, `uplink:${24 + n}`)];
    optic(near, 'lr');
    optic(far, 'lr');
    trunk(near, 'SW5', 'LAG2');
    trunk(far, 'SW3', 'LAG2');
    b.cable('fiber-os2', near, b.port(gp1, `fiber:${n}`), { label: `G-00${n}`, color: COLORS.yellow });
    b.cable('fiber-os2', b.port(gp1, `fiber:${n}:back`), b.port(gp2, `fiber:${n}:back`), {
      label: `G-10${n}`,
      color: COLORS.yellow,
      lengthMm: 85_000,
      lengthSource: 'measured',
      status: 'tested',
    });
    b.cable('fiber-os2', b.port(gp2, `fiber:${n}`), far, { label: `G-20${n}`, color: COLORS.yellow });
  }

  const provider = b.endpoint('Glasaansluiting provider', 'provider', { roomId: server.id });
  b.cable('cat6a', b.port(gw, 'wan:9'), b.port(provider, 'port:1'), { label: 'W-001', color: COLORS.green });
  b.configure(b.port(gw, 'wan:9'), { adminState: 'on', mode: 'routed', description: 'Provider' });

  const rooms = { office: office.id, warehouse: warehouse.id };
  const targets = spread([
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
  ]);
  for (let n = 1; n <= 48; n++) {
    const [panel, sw] = n <= 24 ? [pp1, sw1] : [pp2, sw2];
    const port = ((n - 1) % 24) + 1;
    kit.patch({ number: n, sw, panel, port, target: targets[n - 1], spareRoom: office.id });
  }
  const local = spread([
    {
      kind: 'workstation',
      prefix: 'MWP',
      room: warehouse.id,
      vlan: vlans.users,
      color: COLORS.blue,
      poeWatts: null,
      count: 4,
    },
    {
      kind: 'printer',
      prefix: 'LBL',
      room: warehouse.id,
      vlan: vlans.users,
      color: COLORS.blue,
      poeWatts: null,
      count: 2,
    },
  ]);
  for (const [i, target] of local.entries()) {
    kit.patch({ number: 101 + i, sw: sw5, panel: pp3, port: i + 1, target, spareRoom: warehouse.id });
  }

  // Power. SRV1 has both supplies on the same UPS.
  const mains = (name: string, roomId: string) =>
    b.port(b.endpoint(name, 'mains', { roomId, portType: 'schuko' }), 'port:1');
  let supply = 0;
  const power = (kind: 'power-schuko-c13' | 'power-c13-c14', from: Port, to: Port) =>
    b.cable(kind, from, to, { label: `S-${String(++supply).padStart(3, '0')}`, color: COLORS.black });
  power('power-schuko-c13', mains('Groep 7', server.id), b.port(ups, 'power:1'));
  for (const [i, device] of [sw1, sw2, gw].entries()) {
    power('power-c13-c14', b.port(ups, `outlet:${i + 1}`), b.port(device, 'power:1'));
  }
  power('power-schuko-c13', mains('Groep 8', server.id), b.port(ups2, 'power:1'));
  for (const [i, port] of [
    b.port(sw3, 'power:1'),
    b.port(sw4, 'power:1'),
    b.port(srv, 'power:1'),
    b.port(srv, 'power:2'),
  ].entries()) {
    power('power-c13-c14', b.port(ups2, `outlet:${i + 1}`), port);
  }
  // Read from the display of the UPS and from the management page of two devices.
  Object.assign(ups, { measuredWatts: 312 });
  Object.assign(srv, { measuredWatts: 184 });
  Object.assign(sw3, { measuredWatts: 46 });
  power('power-schuko-c13', mains('Groep 21', warehouse.id), b.port(pdu, 'power:1'));
  power('power-schuko-c13', b.port(pdu, 'outlet:1'), b.port(sw5, 'power:1'));
  b.cable('cat6', b.port(gw, 'lan:1'), b.port(ups, 'mgmt:1'), { label: 'M-001', color: COLORS.grey });
  b.configure(b.port(gw, 'lan:1'), {
    adminState: 'on',
    mode: 'access',
    nativeVlanId: vlans.mgmt.id,
    speedMbps: 1000,
    description: 'UPS1',
  });

  // Mistakes that are here on purpose, so there is something for the checks to find.
  const device = (name: string) => b.dossier.endpoints.find((e) => e.name === name);
  // The same address twice.
  Object.assign(device('LBL-02') ?? {}, { ip: device('LBL-01')?.ip });
  // A thermostat between the office computers.
  const thermostat = {
    kind: 'iot' as const,
    prefix: 'Thermostaat',
    room: warehouse.id,
    vlan: vlans.users,
    color: COLORS.blue,
    poeWatts: null,
    count: 1,
    index: 1,
  };
  kit.patch({ number: 107, sw: sw5, panel: pp3, port: 7, target: thermostat, spareRoom: warehouse.id });
  // Building cable of which nobody knows where it ends.
  b.cable('cat6a', b.port(pp3, 'copper:8:back'), null, { label: 'V-108', color: COLORS.fixed });
  // One side of a trunk without the cameras, and a trunk that lets everything through.
  const withoutCameras = Object.values(vlans).filter((v) => v !== vlans.camera);
  kit.adjust(b.port(sw2, 'uplink:25'), { allowedVlanIds: withoutCameras.map((v) => v.id) });
  for (const port of [b.port(sw3, 'sfp:16'), b.port(sw4, 'uplink:9')]) {
    kit.adjust(port, { allowedVlanMode: 'all', allowedVlanIds: [] });
  }
  // Two free ports in the warehouse that are on. Of SW4 nobody wrote down the settings yet.
  for (const n of [23, 24]) {
    b.configure(b.port(sw5, `copper:${n}`), {
      adminState: 'on',
      mode: 'access',
      nativeVlanId: vlans.users.id,
      dot1x: 'off',
    });
  }
  kit.closeUnused(gw, sw1, sw2, sw3, sw5);

  return withCalculatedLengths(b.dossier);
}

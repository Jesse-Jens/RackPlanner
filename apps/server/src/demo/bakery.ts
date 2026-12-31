import { DossierBuilder, sequentialIds } from '@rackplanner/core';
import { templateById } from '@rackplanner/library';
import type { Dossier } from '@rackplanner/schema';
import { COLORS, Kit, spread, withCalculatedLengths } from './kit.ts';

/** A small shop: one wall cabinet of 12U with everything in it. */
export function bakery(): Dossier {
  const b = new DossierBuilder(
    sequentialIds('bakery'),
    { name: 'Voorbeeldbakkerij', shortCode: 'VBB' },
    'Bestaand netwerk',
  );
  const kit = new Kit(b);
  const site = b.site('Winkel', 'Voorbeeldplein 3, Voorbeeldstad');
  const stock = b.room(site, 'Voorraadkast', 'Begane grond', '0A');
  const shop = b.room(site, 'Winkelruimte', 'Begane grond');
  const back = b.room(site, 'Bakkerij', 'Begane grond');
  const rack = b.rack(b.row(stock, 'Wand'), {
    name: 'WK-01',
    heightU: 12,
    type: 'wall',
    widthMm: 600,
    outerDepthMm: 500,
    railDistanceMm: 380,
    frontRailToDoorMm: 60,
    rearRailToDoorMm: 60,
  });
  const vlans = {
    mgmt: b.vlan(10, 'Beheer', 'management', '#6b7280', '192.0.2.64/26'),
    shop: b.vlan(20, 'Winkel', 'users', COLORS.blue, '198.51.100.192/27'),
    camera: b.vlan(40, 'Cameras', 'camera', '#c2571a', '203.0.113.128/27'),
    guest: b.vlan(60, 'Gasten', 'guest', '#2e9a57', '203.0.113.160/27'),
  };
  const add = (name: string, template: string, u: number, managementIp: string | null = null) =>
    b.device(rack, name, templateById(template), u, {
      modelId: template,
      managementIp,
      mac: managementIp ? kit.mac() : null,
    });
  const panel = add('PP1', 'tpl-panel-24', 11);
  const sw = add('SW1', 'tpl-switch-24-4', 10, '192.0.2.66');
  const gw = add('GW1', 'tpl-gateway-8-2', 8, '192.0.2.65');
  const pdu = add('PDU1', 'tpl-pdu-schuko-8', 2);

  b.cable('cat6', b.port(gw, 'lan:1'), b.port(sw, 'copper:24'), { label: 'U-001', color: COLORS.black });
  for (const [port, description] of [
    [b.port(gw, 'lan:1'), 'SW1'],
    [b.port(sw, 'copper:24'), 'GW1'],
  ] as const) {
    b.configure(port, {
      adminState: 'on',
      mode: 'trunk',
      nativeVlanId: vlans.mgmt.id,
      allowedVlanMode: 'list',
      allowedVlanIds: Object.values(vlans).map((v) => v.id),
      speedMbps: 1000,
      poe: 'off',
      dot1x: 'off',
      description,
    });
  }
  const provider = b.endpoint('Modem provider', 'provider', { roomId: stock.id });
  b.cable('cat6', b.port(gw, 'wan:9'), b.port(provider, 'port:1'), { label: 'W-001', color: COLORS.green });
  b.configure(b.port(gw, 'wan:9'), { adminState: 'on', mode: 'routed', description: 'Provider' });

  const targets = spread([
    {
      kind: 'workstation',
      prefix: 'WP',
      room: shop.id,
      vlan: vlans.shop,
      color: COLORS.blue,
      poeWatts: null,
      count: 8,
    },
    {
      kind: 'access_point',
      prefix: 'AP',
      room: back.id,
      vlan: vlans.mgmt,
      color: COLORS.violet,
      poeWatts: 13,
      count: 3,
    },
    {
      kind: 'camera',
      prefix: 'CAM',
      room: shop.id,
      vlan: vlans.camera,
      color: COLORS.yellow,
      poeWatts: 8,
      count: 4,
    },
  ]);
  for (const [i, target] of targets.entries()) {
    kit.patch({ number: i + 1, sw, panel, port: i + 1, target, spareRoom: back.id });
  }

  kit.closeUnused(gw, sw);

  const mains = b.endpoint('Groep 3', 'mains', { roomId: stock.id, portType: 'schuko' });
  for (const [i, [from, to]] of (
    [
      [b.port(mains, 'port:1'), b.port(pdu, 'power:1')],
      [b.port(pdu, 'outlet:1'), b.port(gw, 'power:1')],
      [b.port(pdu, 'outlet:2'), b.port(sw, 'power:1')],
    ] as const
  ).entries()) {
    b.cable('power-schuko-c13', from, to, { label: `S-00${i + 1}`, color: COLORS.black });
  }
  return withCalculatedLengths(b.dossier);
}

import { faceHeightMm, U_MM } from '@rackplanner/core';
import {
  type DeviceCategory,
  type DeviceModelDefinition,
  type DeviceModelInput,
  type LibraryModel,
  type ModelElement,
  type PortBlockInput,
  type PortType,
  zDeviceModelDefinition,
} from '@rackplanner/schema';

const LIGHT = '#c9ccd1';
const DARK = '#2b2f36';
const BLACK = '#1d2025';

type Base = Pick<DeviceModelInput, 'model' | 'category' | 'depthMm'> & Partial<DeviceModelInput>;

/** Templates carry estimated depths; a real model has to state where its depth comes from. */
const template = (input: Base): DeviceModelDefinition =>
  zDeviceModelDefinition.parse({
    schema: 1,
    vendor: '',
    uHeight: 1,
    widthMm: 442,
    depthSource: 'estimate',
    backClearanceMm: 50,
    color: LIGHT,
    ears: true,
    layoutStatus: 'approximate',
    ...input,
  } satisfies DeviceModelInput);

const block = (
  id: string,
  portType: PortType,
  count: number,
  namePattern: string,
  extra: Partial<PortBlockInput> = {},
): PortBlockInput => ({
  id,
  face: 'front',
  portType,
  count,
  rows: 1,
  numbering: 'sequential',
  namePattern,
  alignX: 'left',
  alignY: 'middle',
  ...extra,
});

const twoRows = { rows: 2, numbering: 'odd-top' } as const;

const copper = (count: number, extra: Partial<PortBlockInput> = {}): PortBlockInput =>
  block('copper', 'rj45', count, 'Port {n}', {
    ...twoRows,
    clusterSize: 12,
    clusterGapMm: 4,
    speedMbps: 1000,
    offsetXMm: 42,
    ...extra,
  });

const uplinks = (count: number, startNumber: number, extra: Partial<PortBlockInput> = {}): PortBlockInput =>
  block('uplink', 'sfp+', count, 'SFP+ {n}', { startNumber, speedMbps: 10_000, alignX: 'right', ...extra });

const consolePort = (extra: Partial<PortBlockInput> = {}): PortBlockInput =>
  block('console', 'console-rj45', 1, 'Console', { alignX: 'center', ...extra });

const status: ModelElement = { kind: 'display', face: 'front', xMm: 10, yMm: 9, wMm: 26, hMm: 26 };

// Active, 1U

const switchTemplate = (ports: 8 | 16 | 24 | 48, sfp: 0 | 2 | 4): DeviceModelDefinition =>
  template({
    model: sfp === 0 ? `Switch ${ports}x RJ45` : `Switch ${ports}x RJ45, ${sfp}x SFP+`,
    category: 'switch',
    depthMm: ports === 48 ? 400 : ports === 24 ? 325 : 220,
    elements: [status],
    blocks: [
      copper(ports, { poeWatts: 30 }),
      ...(sfp === 0 ? [] : [uplinks(sfp, ports + 1, ports === 48 ? twoRows : {})]),
    ],
    power: { inlets: ['c14'], maxWatts: 50 + ports * 17, poeBudgetWatts: ports * 16 },
  });

const aggregation = (ports: 8 | 16 | 24 | 48): DeviceModelDefinition =>
  template({
    model: `Aggregation switch ${ports}x SFP+`,
    category: 'switch',
    depthMm: ports > 16 ? 400 : 285,
    elements: [status],
    blocks: [
      {
        ...uplinks(ports, 1),
        id: 'sfp',
        ...(ports === 8 ? {} : twoRows),
        clusterSize: ports === 48 ? 12 : 8,
        clusterGapMm: ports === 48 ? 4 : 6,
        // Many ports leave no room to centre them next to the display.
        ...(ports === 48 ? { alignX: 'right', offsetXMm: -4 } : { alignX: 'center' }),
      },
    ],
    power: { inlets: ports > 16 ? ['c14', 'c14'] : ['c14'], maxWatts: 60 + ports * 3 },
  });

/** The last port is for the internet connection; the rest is for the network behind it. */
const gateway = (ports: 4 | 8 | 10 | 16): DeviceModelDefinition =>
  template({
    model: `Gateway ${ports}x RJ45, 2x SFP+`,
    category: 'gateway',
    depthMm: 285,
    elements: [status],
    blocks: [
      copper(ports, {
        id: 'lan',
        clusterSize: ports,
        namePattern: 'LAN {n}',
        ...(ports === 4 && { rows: 1, numbering: 'sequential' }),
      }),
      block('wan', 'rj45', 1, 'WAN', {
        startNumber: ports + 1,
        speedMbps: 2500,
        alignX: 'right',
        offsetXMm: -40,
      }),
      uplinks(2, ports + 2),
      consolePort({ offsetXMm: 30 }),
    ],
    power: { inlets: ['c14'], maxWatts: 60 },
  });

const router = template({
  model: 'Router 4x RJ45, 2x SFP',
  category: 'router',
  depthMm: 300,
  color: DARK,
  blocks: [
    copper(4, { id: 'lan', rows: 1, numbering: 'sequential', clusterSize: 4, namePattern: 'GE {n}' }),
    block('sfp', 'sfp', 2, 'SFP {n}', { startNumber: 5, speedMbps: 1000, offsetXMm: 120 }),
    consolePort({ offsetXMm: 60 }),
    block('mgmt', 'rj45', 1, 'Mgmt', { speedMbps: 1000, alignX: 'right', offsetXMm: -40 }),
    block('usb', 'usb-a', 1, 'USB', { alignX: 'right' }),
  ],
  power: { inlets: ['c14'], maxWatts: 80 },
});

const bigFirewall = template({
  model: 'Firewall 2U, 16x RJ45, 8x SFP+',
  category: 'gateway',
  uHeight: 2,
  depthMm: 450,
  color: LIGHT,
  elements: [{ ...status, xMm: 12, yMm: 12, wMm: 60, hMm: 30 }],
  blocks: [
    copper(16, { id: 'lan', namePattern: 'Port {n}', clusterSize: 8, offsetXMm: 90 }),
    block('sfp', 'sfp+', 8, 'SFP+ {n}', {
      ...twoRows,
      startNumber: 17,
      speedMbps: 10_000,
      offsetXMm: 225,
    }),
    block('mgmt', 'rj45', 2, 'x', {
      names: ['MGMT', 'HA'],
      speedMbps: 1000,
      alignX: 'right',
      offsetXMm: -34,
    }),
    consolePort({ alignX: 'right' }),
  ],
  power: { inlets: ['c14', 'c14'], maxWatts: 400 },
});

// Panels and passive parts

const patchPanel = (ports: 12 | 16 | 24 | 48, uHeight: 1 | 2 = 1): DeviceModelDefinition => {
  const dense = ports === 48 && uHeight === 1;
  const keystone = ports < 24;
  return template({
    model: `Patch panel ${ports}x RJ45${uHeight === 2 ? ', 2U' : ''}`,
    category: 'patch_panel',
    uHeight,
    depthMm: 110,
    backClearanceMm: 40,
    color: BLACK,
    blocks: [
      block('copper', 'rj45', ports, 'Port {n}', {
        rows: ports === 48 ? 2 : 1,
        clusterSize: dense ? 12 : ports === 48 ? 12 : ports === 16 ? 8 : 6,
        clusterGapMm: 7,
        pitchXMm: dense ? 15.2 : keystone ? 22 : 16.2,
        ...(uHeight === 2 && { pitchYMm: U_MM }),
        ...(keystone && { housing: 'keystone' }),
        passthroughTo: 'idc',
        alignX: 'center',
      }),
    ],
  });
};

const fiberPanel = (portType: 'lc-duplex' | 'sc', ports: 12 | 24 | 48): DeviceModelDefinition =>
  template({
    model: `Fibre panel ${ports}x ${portType === 'sc' ? 'SC' : 'LC duplex'}`,
    category: 'fiber_panel',
    depthMm: 230,
    backClearanceMm: 40,
    color: BLACK,
    blocks: [
      block('fiber', portType, ports, 'Port {n}', {
        rows: ports === 48 ? 2 : 1,
        clusterSize: ports === 48 ? 12 : 6,
        clusterGapMm: 8,
        pitchXMm: 15.5,
        passthroughTo: portType,
        alignX: 'center',
      }),
    ],
  });

const plain = (
  model: string,
  category: DeviceCategory,
  uHeight: number,
  depthMm: number,
  extra: Partial<Base> = {},
) => template({ model, category, uHeight, depthMm, backClearanceMm: 0, color: BLACK, ...extra });

const drawer = (uHeight: number) =>
  plain(`Drawer ${uHeight}U`, 'drawer', uHeight, 400, {
    elements: [
      // Handle.
      { kind: 'label', face: 'front', xMm: 171, yMm: (uHeight * U_MM) / 2 - 6, wMm: 100, hMm: 12 },
    ],
  });

// Power

const ups = (uHeight: number, depthMm: number, name = `UPS ${uHeight}U`): DeviceModelDefinition => {
  const height = uHeight * U_MM;
  const outlets = uHeight > 2 ? 12 : 8;
  return template({
    model: name,
    category: 'ups',
    uHeight,
    depthMm,
    widthMm: 438,
    color: BLACK,
    elements: [
      { kind: 'display', face: 'front', xMm: 190, yMm: height / 2 - 22.45, wMm: 58, hMm: 40 },
      { kind: 'vent', face: 'front', xMm: 20, yMm: 14, wMm: 140, hMm: uHeight === 2 ? 60 : height - 28 },
      { kind: 'vent', face: 'front', xMm: 278, yMm: 14, wMm: 140, hMm: uHeight === 2 ? 60 : height - 28 },
      { kind: 'fan', face: 'rear', xMm: 14, yMm: 14, wMm: 60, hMm: 60 },
    ],
    blocks: [
      block('outlet', 'c13', outlets, 'Outlet {n}', { face: 'rear', rows: 2, alignX: 'center' }),
      block('mgmt', 'rj45', 1, 'Mgmt', { face: 'rear', alignX: 'right', offsetXMm: -62 }),
    ],
    power: { inlets: [uHeight > 2 ? 'c20' : 'c14'], maxWatts: uHeight > 2 ? 2700 : 1000 },
  });
};

const pdu = (portType: 'schuko' | 'c13'): DeviceModelDefinition =>
  template({
    model: portType === 'schuko' ? 'PDU 8x Schuko' : 'PDU 8x C13',
    category: 'pdu',
    depthMm: portType === 'schuko' ? 60 : 90,
    color: BLACK,
    blocks: [block('outlet', portType, 8, 'Outlet {n}', { alignX: 'center' })],
    power: { inlets: [portType === 'schuko' ? 'c14' : 'c20'], maxWatts: portType === 'schuko' ? 2300 : 3680 },
  });

const verticalPdu = (portType: 'schuko' | 'c13', count: number, heightMm: number): DeviceModelDefinition =>
  template({
    model: `Vertical PDU ${count}x ${portType === 'schuko' ? 'Schuko' : 'C13'}`,
    category: 'pdu',
    uHeight: 0,
    heightMm,
    widthMm: 56,
    depthMm: 45,
    backClearanceMm: 0,
    ears: false,
    color: BLACK,
    blocks: [
      block('outlet', portType, count, 'Outlet {n}', {
        rows: count,
        alignX: 'center',
        alignY: 'top',
        offsetYMm: 30,
        pitchYMm: portType === 'schuko' ? 50 : 34,
      }),
    ],
    power: { inlets: ['c20'], maxWatts: 3680 },
  });

// Servers and storage

const driveBays = (uHeight: number): ModelElement[] =>
  Array.from({ length: uHeight * 4 }, (_, i) => ({
    kind: 'drive-bay' as const,
    face: 'front' as const,
    xMm: 12 + (i % 4) * 103,
    yMm: 9 + Math.floor(i / 4) * 42,
    wMm: 101,
    hMm: 26,
  }));

const server = (uHeight: number): DeviceModelDefinition =>
  template({
    model: `Server ${uHeight}U`,
    category: 'server',
    uHeight,
    depthMm: 680,
    widthMm: 434,
    backClearanceMm: 80,
    color: DARK,
    elements: driveBays(uHeight),
    blocks: [
      block('lan', 'rj45', 2, 'LAN {n}', { face: 'rear', speedMbps: 1000, alignY: 'bottom', offsetXMm: 60 }),
      block('sfp', 'sfp+', 2, 'SFP+ {n}', {
        face: 'rear',
        speedMbps: 10_000,
        alignY: 'bottom',
        offsetXMm: 110,
      }),
      block('mgmt', 'rj45', 1, 'Mgmt', { face: 'rear', speedMbps: 1000, alignY: 'bottom', offsetXMm: 20 }),
    ],
    power: { inlets: ['c14', 'c14'], maxWatts: uHeight > 2 ? 1100 : 550 },
  });

/** Storage: disks that stand upright in front, network behind. */
const storage = (model: string, uHeight: 2 | 3 | 4, disks: number): DeviceModelDefinition => {
  const perRow = 4;
  const rows = disks / perRow;
  const h = (faceHeightMm({ uHeight }) - 18) / rows;
  return template({
    model,
    category: 'storage',
    uHeight,
    depthMm: uHeight === 2 ? 480 : 560,
    widthMm: 434,
    backClearanceMm: 80,
    color: DARK,
    elements: Array.from({ length: disks }, (_, i) => ({
      kind: 'drive-bay' as const,
      face: 'front' as const,
      xMm: 12 + (i % perRow) * 103,
      yMm: 9 + Math.floor(i / perRow) * h,
      wMm: 101,
      hMm: h - 3,
    })),
    blocks: [
      block('lan', 'rj45', 4, 'LAN {n}', { face: 'rear', speedMbps: 1000, alignY: 'bottom', offsetXMm: 20 }),
      block('usb', 'usb-a', 2, 'USB {n}', { face: 'rear', alignY: 'bottom', offsetXMm: 100 }),
    ],
    power: { inlets: ['c14', 'c14'], maxWatts: 500 },
  });
};

/** A frame with places for line cards, management cards and power supplies. */
const chassis = (uHeight: number, cards: number): DeviceModelDefinition => {
  const height = uHeight * U_MM;
  const strip = 8;
  const h = (height - 2 * strip) / cards;
  const supplies = 4;
  return template({
    model: `Modular chassis ${uHeight}U, ${cards} cards`,
    category: 'chassis',
    uHeight,
    depthMm: 500,
    backClearanceMm: 100,
    color: DARK,
    moduleBays: [
      ...Array.from({ length: cards }, (_, i) => ({
        id: `slot-${i + 1}`,
        name: `Slot ${i + 1}`,
        kind: 'network' as const,
        position: String(i + 1),
        face: 'front' as const,
        xMm: 8,
        yMm: strip + i * h + 1,
        wMm: 426,
        hMm: h - 2,
      })),
      ...Array.from({ length: supplies }, (_, i) => ({
        id: `psu-${i + 1}`,
        name: `PSU ${i + 1}`,
        kind: 'power' as const,
        position: String(i + 1),
        face: 'rear' as const,
        xMm: 12 + i * 106,
        yMm: height - 62,
        wMm: 100,
        hMm: 52,
      })),
    ],
  });
};

/** Something small that stands on a shelf or hangs in a mounting kit. */
const desktop = (ports: 5 | 8 | 10): DeviceModelDefinition => {
  const widthMm = ports === 5 ? 110 : ports === 8 ? 160 : 210;
  return template({
    model: `Desktop switch ${ports}x RJ45`,
    category: 'switch',
    uHeight: 0,
    heightMm: 30,
    widthMm,
    depthMm: 100,
    ears: false,
    blocks: [
      copper(ports, {
        rows: 1,
        clusterSize: ports,
        numbering: 'sequential',
        alignX: 'center',
        offsetXMm: 0,
      }),
    ],
    power: { inlets: ['dc'], maxWatts: 12 },
  });
};

/** Ids are permanent: placed devices refer to them. */
const TEMPLATES: Record<string, DeviceModelDefinition> = {
  ...Object.fromEntries(
    ([8, 16, 24, 48] as const).flatMap((ports) =>
      ([0, 2, 4] as const).map((sfp) => [`tpl-switch-${ports}-${sfp}`, switchTemplate(ports, sfp)]),
    ),
  ),
  ...Object.fromEntries(
    ([8, 16, 24, 48] as const).map((ports) => [`tpl-aggregation-${ports}`, aggregation(ports)]),
  ),
  ...Object.fromEntries(([4, 8, 10, 16] as const).map((ports) => [`tpl-gateway-${ports}-2`, gateway(ports)])),
  'tpl-router': router,
  'tpl-firewall-2u': bigFirewall,
  'tpl-panel-12': patchPanel(12),
  'tpl-panel-16': patchPanel(16),
  'tpl-panel-24': patchPanel(24),
  'tpl-panel-48': patchPanel(48),
  'tpl-panel-48-2u': patchPanel(48, 2),
  'tpl-fiber-lc-12': fiberPanel('lc-duplex', 12),
  'tpl-fiber-lc-24': fiberPanel('lc-duplex', 24),
  'tpl-fiber-lc-48': fiberPanel('lc-duplex', 48),
  'tpl-fiber-sc-12': fiberPanel('sc', 12),
  'tpl-fiber-sc-24': fiberPanel('sc', 24),
  'tpl-cable-manager': plain('Cable manager 1U', 'cable_manager', 1, 20, {
    elements: Array.from({ length: 5 }, (_, i) => ({
      kind: 'cable-ring' as const,
      face: 'front' as const,
      xMm: 14 + i * 101,
      yMm: 3,
      wMm: 10,
      hMm: 38,
    })),
  }),
  'tpl-brush-panel': plain('Brush panel 1U', 'brush_panel', 1, 20, {
    elements: [{ kind: 'brush', face: 'front', xMm: 30, yMm: 9, wMm: 382, hMm: 26 }],
  }),
  'tpl-blank-1': plain('Blank panel 1U', 'blank', 1, 10),
  'tpl-blank-2': plain('Blank panel 2U', 'blank', 2, 10),
  'tpl-shelf': plain('Shelf 1U', 'shelf', 1, 350),
  'tpl-drawer-2u': drawer(2),
  'tpl-drawer-3u': drawer(3),
  'tpl-drawer-4u': drawer(4),
  'tpl-desktop-5': desktop(5),
  'tpl-desktop-8': desktop(8),
  'tpl-desktop-10': desktop(10),
  'tpl-pdu-schuko-8': pdu('schuko'),
  'tpl-pdu-c13-8': pdu('c13'),
  'tpl-pdu-vertical-c13-24': verticalPdu('c13', 24, 900),
  'tpl-pdu-vertical-schuko-16': verticalPdu('schuko', 16, 900),
  'tpl-ups-2u-short': ups(2, 300, 'UPS 2U, 300 mm'),
  'tpl-ups-2u': ups(2, 480, 'UPS 2U, 480 mm'),
  'tpl-ups-3u': ups(3, 600),
  'tpl-ups-4u': ups(4, 650),
  'tpl-server-1u': server(1),
  'tpl-server-2u': server(2),
  'tpl-server-3u': server(3),
  'tpl-server-4u': server(4),
  'tpl-nas-2u': storage('NVR/NAS 2U, 8 disks', 2, 8),
  'tpl-nas-3u': storage('NAS 3U, 12 disks', 3, 12),
  'tpl-nas-4u': storage('NAS 4U, 16 disks', 4, 16),
  'tpl-chassis-5u': chassis(5, 4),
  'tpl-chassis-7u': chassis(7, 6),
  'tpl-chassis-10u': chassis(10, 8),
};

export type TemplateId = keyof typeof TEMPLATES;

export const LIBRARY: readonly LibraryModel[] = Object.entries(TEMPLATES).map(([id, definition]) => ({
  id,
  origin: 'template',
  version: 1,
  modified: false,
  source: '',
  definition,
}));

export function templateById(id: string): DeviceModelDefinition {
  const definition = TEMPLATES[id];
  if (!definition) throw new Error(`Unknown template ${id}`);
  return definition;
}

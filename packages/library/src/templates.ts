import {
  type DeviceModelDefinition,
  type DeviceModelInput,
  type LibraryModel,
  type PortBlockInput,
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

const copper = (count: number, extra: Partial<PortBlockInput> = {}): PortBlockInput => ({
  id: 'copper',
  face: 'front',
  portType: 'rj45',
  count,
  rows: 2,
  clusterSize: 12,
  clusterGapMm: 4,
  numbering: 'odd-top',
  namePattern: 'Port {n}',
  speedMbps: 1000,
  alignX: 'left',
  alignY: 'middle',
  offsetXMm: 42,
  ...extra,
});

const uplinks = (
  count: number,
  startNumber: number,
  extra: Partial<PortBlockInput> = {},
): PortBlockInput => ({
  id: 'uplink',
  face: 'front',
  portType: 'sfp+',
  count,
  rows: 1,
  numbering: 'sequential',
  startNumber,
  namePattern: 'SFP+ {n}',
  speedMbps: 10_000,
  alignX: 'right',
  alignY: 'middle',
  ...extra,
});

const status = { kind: 'display', face: 'front', xMm: 10, yMm: 9, wMm: 26, hMm: 26 } as const;

const switchTemplate = (ports: 8 | 24 | 48, sfp: number): DeviceModelDefinition =>
  template({
    model: `Switch ${ports}x RJ45, ${sfp}x SFP+`,
    category: 'switch',
    depthMm: ports === 48 ? 400 : ports === 24 ? 325 : 220,
    color: LIGHT,
    elements: [status],
    blocks: [
      copper(ports, { poeWatts: 30 }),
      uplinks(sfp, ports + 1, ports === 48 ? { rows: 2, numbering: 'odd-top' } : {}),
    ],
    power: { inlets: ['c14'], maxWatts: 50 + ports * 17, poeBudgetWatts: ports * 16 },
  });

const patchPanel = (ports: 24 | 48): DeviceModelDefinition =>
  template({
    model: `Patch panel ${ports}x RJ45`,
    category: 'patch_panel',
    depthMm: 110,
    backClearanceMm: 40,
    color: BLACK,
    blocks: [
      {
        id: 'copper',
        face: 'front',
        portType: 'rj45',
        count: ports,
        rows: ports === 48 ? 2 : 1,
        clusterSize: ports === 48 ? 12 : 6,
        clusterGapMm: 7,
        pitchXMm: ports === 48 ? 15.2 : 16.2,
        numbering: 'sequential',
        namePattern: 'Port {n}',
        passthroughTo: 'idc',
        alignX: 'center',
        alignY: 'middle',
      },
    ],
  });

const ups = (depthMm: number): DeviceModelDefinition =>
  template({
    model: `UPS 2U, ${depthMm} mm`,
    category: 'ups',
    uHeight: 2,
    depthMm,
    widthMm: 438,
    backClearanceMm: 50,
    color: BLACK,
    elements: [
      { kind: 'display', face: 'front', xMm: 190, yMm: 22, wMm: 58, hMm: 40 },
      { kind: 'vent', face: 'front', xMm: 20, yMm: 14, wMm: 140, hMm: 60 },
      { kind: 'vent', face: 'front', xMm: 278, yMm: 14, wMm: 140, hMm: 60 },
      { kind: 'fan', face: 'rear', xMm: 14, yMm: 14, wMm: 60, hMm: 60 },
    ],
    blocks: [
      {
        id: 'outlet',
        face: 'rear',
        portType: 'c13',
        count: 8,
        rows: 2,
        numbering: 'sequential',
        namePattern: 'Outlet {n}',
        alignX: 'center',
        alignY: 'middle',
      },
      {
        id: 'mgmt',
        face: 'rear',
        portType: 'rj45',
        count: 1,
        rows: 1,
        numbering: 'sequential',
        namePattern: 'Mgmt',
        function: 'network',
        alignX: 'right',
        alignY: 'middle',
        offsetXMm: -62,
      },
    ],
    power: { inlets: ['c14'], maxWatts: 1000 },
  });

const server = (uHeight: 1 | 2): DeviceModelDefinition =>
  template({
    model: `Server ${uHeight}U`,
    category: 'server',
    uHeight,
    depthMm: 680,
    widthMm: 434,
    backClearanceMm: 80,
    color: DARK,
    elements: Array.from({ length: uHeight * 4 }, (_, i) => ({
      kind: 'drive-bay' as const,
      face: 'front' as const,
      xMm: 12 + (i % 4) * 103,
      yMm: 9 + Math.floor(i / 4) * 42,
      wMm: 101,
      hMm: 26,
    })),
    blocks: [
      {
        id: 'lan',
        face: 'rear',
        portType: 'rj45',
        count: 2,
        rows: 1,
        numbering: 'sequential',
        namePattern: 'LAN {n}',
        speedMbps: 1000,
        alignX: 'left',
        alignY: 'bottom',
        offsetXMm: 60,
      },
      {
        id: 'sfp',
        face: 'rear',
        portType: 'sfp+',
        count: 2,
        rows: 1,
        numbering: 'sequential',
        namePattern: 'SFP+ {n}',
        speedMbps: 10_000,
        alignX: 'left',
        alignY: 'bottom',
        offsetXMm: 110,
      },
      {
        id: 'mgmt',
        face: 'rear',
        portType: 'rj45',
        count: 1,
        rows: 1,
        numbering: 'sequential',
        namePattern: 'Mgmt',
        speedMbps: 1000,
        alignX: 'left',
        alignY: 'bottom',
        offsetXMm: 20,
      },
    ],
    power: { inlets: ['c14', 'c14'], maxWatts: 550 },
  });

const pdu = (portType: 'schuko' | 'c13'): DeviceModelDefinition =>
  template({
    model: portType === 'schuko' ? 'PDU 8x Schuko' : 'PDU 8x C13',
    category: 'pdu',
    depthMm: portType === 'schuko' ? 60 : 90,
    color: BLACK,
    blocks: [
      {
        id: 'outlet',
        face: 'front',
        portType,
        count: 8,
        rows: 1,
        numbering: 'sequential',
        namePattern: 'Outlet {n}',
        alignX: 'center',
        alignY: 'middle',
      },
    ],
    power: { inlets: [portType === 'schuko' ? 'c14' : 'c20'], maxWatts: portType === 'schuko' ? 2300 : 3680 },
  });

/** Ids are permanent: placed devices refer to them. */
const TEMPLATES: Record<string, DeviceModelDefinition> = {
  'tpl-switch-8-2': switchTemplate(8, 2),
  'tpl-switch-24-4': switchTemplate(24, 4),
  'tpl-switch-48-4': switchTemplate(48, 4),
  'tpl-aggregation-16': template({
    model: 'Aggregation switch 16x SFP+',
    category: 'switch',
    depthMm: 285,
    elements: [status],
    blocks: [
      {
        ...uplinks(16, 1),
        id: 'sfp',
        rows: 2,
        numbering: 'odd-top',
        alignX: 'center',
        clusterSize: 8,
        clusterGapMm: 6,
      },
    ],
    power: { inlets: ['c14'], maxWatts: 100 },
  }),
  'tpl-gateway-8-2': template({
    model: 'Gateway 8x RJ45, 2x SFP+',
    category: 'gateway',
    depthMm: 285,
    elements: [status],
    blocks: [
      copper(8, { id: 'lan', clusterSize: 8, namePattern: 'LAN {n}' }),
      {
        id: 'wan',
        face: 'front',
        portType: 'rj45',
        count: 1,
        rows: 1,
        numbering: 'sequential',
        startNumber: 9,
        namePattern: 'WAN',
        speedMbps: 2500,
        alignX: 'right',
        alignY: 'middle',
        offsetXMm: -40,
      },
      uplinks(2, 10),
      {
        id: 'console',
        face: 'front',
        portType: 'console-rj45',
        count: 1,
        rows: 1,
        numbering: 'sequential',
        namePattern: 'Console',
        alignX: 'center',
        alignY: 'middle',
        offsetXMm: 30,
      },
    ],
    power: { inlets: ['c14'], maxWatts: 60 },
  }),
  'tpl-panel-24': patchPanel(24),
  'tpl-panel-48': patchPanel(48),
  'tpl-fiber-lc-24': template({
    model: 'Fibre panel 24x LC duplex',
    category: 'fiber_panel',
    depthMm: 230,
    backClearanceMm: 40,
    color: BLACK,
    blocks: [
      {
        id: 'fiber',
        face: 'front',
        portType: 'lc-duplex',
        count: 24,
        rows: 1,
        clusterSize: 6,
        clusterGapMm: 8,
        pitchXMm: 15.5,
        numbering: 'sequential',
        namePattern: 'Port {n}',
        passthroughTo: 'lc-duplex',
        alignX: 'center',
        alignY: 'middle',
      },
    ],
  }),
  'tpl-cable-manager': template({
    model: 'Cable manager 1U',
    category: 'cable_manager',
    depthMm: 20,
    backClearanceMm: 0,
    color: BLACK,
    elements: Array.from({ length: 5 }, (_, i) => ({
      kind: 'cable-ring' as const,
      face: 'front' as const,
      xMm: 14 + i * 101,
      yMm: 3,
      wMm: 10,
      hMm: 38,
    })),
  }),
  'tpl-brush-panel': template({
    model: 'Brush panel 1U',
    category: 'brush_panel',
    depthMm: 20,
    backClearanceMm: 0,
    color: BLACK,
    elements: [{ kind: 'brush', face: 'front', xMm: 30, yMm: 9, wMm: 382, hMm: 26 }],
  }),
  'tpl-blank-1': template({
    model: 'Blank panel 1U',
    category: 'blank',
    depthMm: 10,
    backClearanceMm: 0,
    color: BLACK,
  }),
  'tpl-shelf': template({
    model: 'Shelf 1U',
    category: 'shelf',
    depthMm: 350,
    backClearanceMm: 0,
    color: BLACK,
  }),
  'tpl-desktop-8': template({
    model: 'Desktop switch 8x RJ45',
    category: 'switch',
    widthMm: 160,
    depthMm: 100,
    ears: false,
    blocks: [copper(8, { rows: 1, clusterSize: 8, numbering: 'sequential', alignX: 'center', offsetXMm: 0 })],
    power: { maxWatts: 12 },
  }),
  'tpl-pdu-schuko-8': pdu('schuko'),
  'tpl-pdu-c13-8': pdu('c13'),
  'tpl-ups-2u-short': ups(300),
  'tpl-ups-2u': ups(480),
  'tpl-server-1u': server(1),
  'tpl-server-2u': server(2),
};

export type TemplateId = keyof typeof TEMPLATES;

export const LIBRARY: readonly LibraryModel[] = Object.entries(TEMPLATES).map(([id, definition]) => ({
  id,
  isTemplate: true,
  version: 1,
  definition,
}));

export function templateById(id: string): DeviceModelDefinition {
  const definition = TEMPLATES[id];
  if (!definition) throw new Error(`Unknown template ${id}`);
  return definition;
}

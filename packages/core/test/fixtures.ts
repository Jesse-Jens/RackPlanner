import {
  type DeviceModelDefinition,
  type DeviceModelInput,
  zDeviceModelDefinition,
} from '@rackplanner/schema';
import { DossierBuilder, type PlacedItem, sequentialIds } from '../src/index.ts';

export function model(input: Partial<DeviceModelInput> = {}): DeviceModelDefinition {
  return zDeviceModelDefinition.parse({
    schema: 1,
    vendor: 'Test',
    model: 'M',
    category: 'switch',
    uHeight: 1,
    widthMm: 442,
    depthMm: 325,
    depthSource: input.depthMm === null ? 'unknown' : 'measured',
    backClearanceMm: 0,
    color: '#cccccc',
    ears: true,
    layoutStatus: 'verified',
    ...input,
  });
}

const block = {
  face: 'front',
  numbering: 'sequential',
  alignX: 'center',
  alignY: 'middle',
  rows: 1,
} as const;

export const switchModel = model({
  blocks: [
    { ...block, id: 'copper', portType: 'rj45', count: 8, alignX: 'left' },
    { ...block, id: 'sfp', portType: 'sfp+', count: 2, alignX: 'right' },
    { ...block, id: 'qsfp', portType: 'qsfp28', count: 2 },
  ],
  power: { inlets: ['c14'] },
});
export const gatewayModel = model({ ...switchModel, category: 'gateway' });
export const panelModel = model({
  category: 'patch_panel',
  depthMm: 100,
  blocks: [{ ...block, id: 'copper', portType: 'rj45', count: 8, passthroughTo: 'idc' }],
});
export const fiberPanelModel = model({
  category: 'fiber_panel',
  depthMm: 100,
  blocks: [{ ...block, id: 'fiber', portType: 'lc-duplex', count: 8, passthroughTo: 'lc-duplex' }],
});

export function item(id: string, positionU: number, over: Partial<PlacedItem> = {}): PlacedItem {
  return { id, mount: 'front', positionU, shelfDeviceId: null, xMm: null, model: model(), ...over };
}

export function builder() {
  const b = new DossierBuilder(sequentialIds('t'), { name: 'Voorbeeld', shortCode: 'VB' });
  const site = b.site('Vestiging');
  const room = b.room(site, 'Serverruimte');
  const row = b.row(room, 'Rij 1');
  return { b, site, room, row, rack: b.rack(row, { name: 'R1' }) };
}

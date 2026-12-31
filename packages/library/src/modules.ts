import { type LibraryModule, type ModuleInput, type PortType, zModuleDefinition } from '@rackplanner/schema';

const ports = (
  model: string,
  portType: PortType,
  count: number,
  namePattern: string,
  speedMbps: number,
): ModuleInput => ({
  schema: 1,
  vendor: '',
  model,
  kind: 'network',
  blocks: [
    {
      id: portType === 'rj45' ? 'port' : 'uplink',
      face: 'front',
      portType,
      count,
      rows: 1,
      numbering: 'sequential',
      namePattern: `${namePattern} {bay}/{n}`,
      speedMbps,
      alignX: 'left',
      alignY: 'middle',
    },
  ],
});

const supply = (portType: 'c14' | 'c20', maxWatts: number): ModuleInput => ({
  schema: 1,
  vendor: '',
  model: `Power supply ${portType.toUpperCase()}, ${maxWatts} W`,
  kind: 'power',
  blocks: [
    {
      id: 'power',
      face: 'rear',
      portType,
      count: 1,
      rows: 1,
      numbering: 'sequential',
      namePattern: 'PSU {bay}',
      function: 'power_in',
      alignX: 'left',
      alignY: 'middle',
    },
  ],
  maxWatts,
});

/** Ids are permanent, like those of the templates. */
const MODULES: Record<string, ModuleInput> = {
  'mod-rj45-4': ports('Module 4x RJ45', 'rj45', 4, 'Port', 1000),
  'mod-rj45-8': ports('Module 8x RJ45', 'rj45', 8, 'Port', 1000),
  'mod-rj45-24': ports('Line card 24x RJ45', 'rj45', 24, 'Port', 1000),
  'mod-rj45-48': ports('Line card 48x RJ45', 'rj45', 48, 'Port', 1000),
  'mod-sfp-4': ports('Module 4x SFP', 'sfp', 4, 'SFP', 1000),
  'mod-sfpp-2': ports('Module 2x SFP+', 'sfp+', 2, 'SFP+', 10_000),
  'mod-sfpp-4': ports('Module 4x SFP+', 'sfp+', 4, 'SFP+', 10_000),
  'mod-sfpp-8': ports('Module 8x SFP+', 'sfp+', 8, 'SFP+', 10_000),
  'mod-sfpp-24': ports('Line card 24x SFP+', 'sfp+', 24, 'SFP+', 10_000),
  'mod-sfpp-48': ports('Line card 48x SFP+', 'sfp+', 48, 'SFP+', 10_000),
  'mod-qsfpp-2': ports('Module 2x QSFP+', 'qsfp+', 2, 'QSFP+', 40_000),
  'mod-psu-c14': supply('c14', 750),
  'mod-psu-c20': supply('c20', 2000),
  'mod-fan': {
    schema: 1,
    vendor: '',
    model: 'Fan tray',
    kind: 'fan',
    elements: [{ kind: 'fan', face: 'front', xMm: 0, yMm: 0, wMm: 80, hMm: 80 }],
  },
};

export const MODULE_LIBRARY: readonly LibraryModule[] = Object.entries(MODULES).map(([id, definition]) => ({
  id,
  origin: 'template',
  definition: zModuleDefinition.parse(definition),
}));

export function moduleById(id: string): LibraryModule['definition'] {
  const found = MODULE_LIBRARY.find((m) => m.id === id);
  if (!found) throw new Error(`Unknown module ${id}`);
  return found.definition;
}

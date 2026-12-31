import { layoutModel } from '@rackplanner/core';
import type { LibraryModel } from '@rackplanner/schema';
import { describe, expect, it } from 'vitest';
import { convertDevice, convertModule } from '../src/convert.ts';
import { patternOf } from '../src/ports.ts';
import { sizesFrom } from '../src/sizes.ts';
import type { DeviceType } from '../src/source.ts';

const interfaces = (count: number, type: string, name: (n: number) => string, more = {}) =>
  Array.from({ length: count }, (_, i) => ({ name: name(i + 1), type, ...more }));

const device = (more: Partial<DeviceType> = {}): DeviceType => ({
  manufacturer: 'Test',
  model: 'SW-24',
  slug: 'test-sw-24',
  u_height: 1,
  interfaces: interfaces(24, '1000base-t', (n) => `GigabitEthernet1/0/${n}`),
  'power-ports': [{ name: 'PSU', type: 'iec-60320-c14', maximum_draw: 60 }],
  ...more,
});
const convert = (more?: Partial<DeviceType>): LibraryModel => {
  const result = convertDevice(device(more), 'abc');
  if (typeof result === 'string') throw new Error(result);
  return result;
};

describe('devices', () => {
  it('turns numbered interfaces into one block and keeps their names', () => {
    const { definition } = convert();
    expect(definition).toMatchObject({ category: 'switch', uHeight: 1, layoutStatus: 'approximate' });
    expect(definition.blocks).toHaveLength(1);
    const { ports, issues } = layoutModel(definition);
    expect(issues).toEqual([]);
    expect(ports.find((p) => p.key.endsWith(':24'))).toMatchObject({
      name: 'GigabitEthernet1/0/24',
      label: '24',
    });
    expect(definition.power).toMatchObject({ inlets: ['c14'], maxWatts: 60 });
  });

  it('does not make up a depth', () => {
    expect(convert({ is_full_depth: true }).definition).toMatchObject({
      depthMm: null,
      depthSource: 'unknown',
    });
  });

  it('keeps ports with PoE or another speed apart', () => {
    const { definition } = convert({
      interfaces: [
        ...interfaces(16, '1000base-t', (n) => `${n}`, { poe_mode: 'pse', poe_type: 'type2-ieee802.3at' }),
        ...interfaces(8, '1000base-t', (n) => `${n + 16}`),
        ...interfaces(2, '10gbase-x-sfpp', (n) => `SFP+ ${n}`),
      ],
    });
    expect(definition.blocks.map((b) => [b.portType, b.count, b.poeWatts])).toEqual([
      ['rj45', 16, 30],
      ['rj45', 8, undefined],
      ['sfp+', 2, undefined],
    ]);
  });

  it('leaves out wifi and virtual interfaces', () => {
    const { definition } = convert({
      interfaces: [
        ...(device().interfaces ?? []),
        { name: 'wlan0', type: 'ieee802.11ac' },
        { name: 'lo', type: 'virtual' },
      ],
    });
    expect(layoutModel(definition).ports.filter((p) => p.function === 'network')).toHaveLength(24);
  });

  it('gives module bays an empty slot', () => {
    const { definition } = convert({ 'module-bays': [{ name: 'Network Module', position: '1' }] });
    expect(definition.moduleBays).toHaveLength(1);
    expect(layoutModel(definition).issues).toEqual([]);
  });

  it('skips what has no place in a rack drawing', () => {
    expect(convertDevice(device({ subdevice_role: 'child' }), 'abc')).toBe('child');
    expect(convertDevice(device({ interfaces: [], 'power-ports': [] }), 'abc')).toBe('no_wired_use');
  });
});

describe('modules', () => {
  it('recognises what kind of module it is', () => {
    const network = convertModule({
      manufacturer: 'Test',
      model: 'NM-4X',
      interfaces: interfaces(4, '10gbase-x-sfpp', (n) => `Te{module}/${n}`),
    });
    expect(network?.definition).toMatchObject({ kind: 'network', blocks: [{ count: 4, portType: 'sfp+' }] });
    const power = convertModule({
      manufacturer: 'Test',
      model: 'PWR-350',
      'power-ports': [{ name: 'PSU', type: 'iec-60320-c14' }],
    });
    expect(power?.definition.kind).toBe('power');
  });
});

it('finds the counting part of a series of names', () => {
  expect(patternOf(['Gi1/0/1', 'Gi1/0/2', 'Gi1/0/3'])).toEqual({ namePattern: 'Gi1/0/{n}', startNumber: 1 });
  expect(patternOf(['wan1', 'dmz'])).toBeNull();
});

it('reads sizes from the comments only when they are really there', () => {
  expect(sizesFrom('A very nice switch.', 1)).toBeNull();
});

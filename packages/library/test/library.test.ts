import { layoutModel } from '@rackplanner/core';
import { CABLE_KINDS, PORT_TYPES } from '@rackplanner/schema';
import { describe, expect, it } from 'vitest';
import { LIBRARY, PLUG_PARTS, PORT_PARTS, plugFor, templateById } from '../src/index.ts';

describe('templates', () => {
  it.each(LIBRARY.map((m) => [m.id, m.definition] as const))('%s has a valid layout', (_id, definition) => {
    expect(layoutModel(definition).issues).toEqual([]);
  });

  it('never claims an unchecked depth is from a datasheet', () => {
    for (const { definition } of LIBRARY) {
      expect(definition.depthSource).toBe('estimate');
      expect(definition.layoutStatus).toBe('approximate');
    }
  });

  it('covers the depth example from the specification', () => {
    expect(templateById('tpl-switch-24-4').depthMm).toBe(325);
    expect(templateById('tpl-ups-2u-short').depthMm).toBe(300);
    expect(templateById('tpl-ups-2u').depthMm).toBe(480);
  });
});

describe('parts', () => {
  it('has a shape for every port type and a plug for every combination', () => {
    for (const type of PORT_TYPES) {
      expect(PORT_PARTS[type].length).toBeGreaterThan(0);
      for (const kind of CABLE_KINDS) expect(PLUG_PARTS[plugFor(kind, type)]).toBeDefined();
    }
  });
});

import type { LibraryModule, ModelSummary } from '@rackplanner/schema';
import { zModuleDefinition } from '@rackplanner/schema';
import { expect, it } from 'vitest';
import { fittingsOf, matchesText, modulesFor, sortModels } from '../src/index.ts';

it('finds a type however it is written', () => {
  const text = 'MikroTik CRS326-24G-2S+RM';
  for (const query of ['', 'crs326', 'mikrotik 24g', 'CRS32624G', 'rm mikro', 'crs326-24g-2s+']) {
    expect(matchesText(text, query), query).toBe(true);
  }
  for (const query of ['crs328', 'mikrotik 48', '+++x']) expect(matchesText(text, query), query).toBe(false);
});

it('puts own models first and counts in numbers', () => {
  const model = (origin: ModelSummary['origin'], name: string) =>
    ({ origin, vendor: '', model: name }) as ModelSummary;
  const sorted = sortModels([
    model('netbox', 'A'),
    model('template', 'Switch 16'),
    model('template', 'Switch 8'),
    model('own', 'Z'),
  ]);
  expect(sorted.map((m) => m.model)).toEqual(['Z', 'Switch 8', 'Switch 16', 'A']);
});

it('knows where a model can go', () => {
  expect(fittingsOf({ uHeight: 1, widthMm: 442, ears: true })).toEqual(['rails']);
  expect(fittingsOf({ uHeight: 0, heightMm: 30, widthMm: 158, ears: false })).toEqual(['shelf', 'rails']);
  expect(fittingsOf({ uHeight: 0, heightMm: 1500, widthMm: 56, ears: false })).toEqual(['upright']);
});

it('suggests modules of the same series first', () => {
  const module = (model: string, kind: 'network' | 'power'): LibraryModule => ({
    id: model,
    origin: 'netbox',
    definition: zModuleDefinition.parse({ schema: 1, vendor: 'Test', model, kind }),
  });
  const all = [module('X100-NM', 'network'), module('X200-NM', 'network'), module('X200-PS', 'power')];
  const found = modulesFor(all, 'network', { model: 'X200-24T', partNumber: undefined });
  expect(found.map((m) => [m.module.id, m.likely])).toEqual([
    ['X200-NM', true],
    ['X100-NM', false],
  ]);
});

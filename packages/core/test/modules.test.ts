import { type ModuleBay, zModuleDefinition } from '@rackplanner/schema';
import { describe, expect, it } from 'vitest';
import {
  allElements,
  arrangeBlocks,
  checkPlacement,
  fitModule,
  freeOnShelf,
  hasNewerModel,
  layoutModel,
  updatedModel,
  withModule,
} from '../src/index.ts';
import { item, model, switchModel } from './fixtures.ts';

const block = {
  face: 'front',
  rows: 1,
  numbering: 'sequential',
  alignX: 'left',
  alignY: 'middle',
  namePattern: 'Te{bay}/{n}',
} as const;
const uplink = zModuleDefinition.parse({
  schema: 1,
  vendor: 'Test',
  model: 'NM-4X',
  kind: 'network',
  elements: [{ kind: 'label', face: 'front', xMm: 1, yMm: 1, wMm: 20, hMm: 5 }],
  blocks: [{ ...block, id: 'sfp', portType: 'sfp+', count: 4 }],
});
const bay = (id: string, xMm: number, more: Partial<ModuleBay> = {}): ModuleBay => ({
  id,
  name: `Slot ${id}`,
  position: '1',
  face: 'front',
  xMm,
  yMm: 4,
  wMm: 100,
  hMm: 36,
  ...more,
});
const modular = model({ moduleBays: [bay('a', 200), bay('b', 310, { position: '2' })] });

describe('module bays', () => {
  it('adds the ports of a module at the place of its bay', () => {
    const fitted = fitModule(uplink, modular.moduleBays[1] as ModuleBay);
    const { ports, issues } = layoutModel(withModule(modular, 'b', fitted));
    expect(issues).toEqual([]);
    expect(ports.map((p) => p.name)).toEqual(['Te2/1', 'Te2/2', 'Te2/3', 'Te2/4']);
    expect(ports.map((p) => p.key)[0]).toBe('b/sfp:1');
    for (const p of ports) expect(p.xMm > 310 && p.xMm < 410).toBe(true);
  });

  it('gives the same module in two bays different ports', () => {
    const both = ['a', 'b'].reduce((def, id) => withModule(def, id, fitModule(uplink, bay(id, 0))), modular);
    const keys = layoutModel(both).ports.map((p) => p.key);
    expect(new Set(keys).size).toBe(8);
  });

  it('refuses a module that is too large, and says so when it is put in anyway', () => {
    const narrow = bay('a', 200, { wMm: 30 });
    expect(fitModule(uplink, narrow)).toBeNull();
    const forced = withModule(model({ moduleBays: [narrow] }), 'a', uplink);
    expect(layoutModel(forced).issues).toEqual([{ code: 'module_does_not_fit', key: 'a' }]);
  });

  it('counts a bay as part of the face', () => {
    const { issues } = layoutModel(model({ moduleBays: [bay('a', 200), bay('b', 250), bay('c', 400)] }));
    expect(issues).toEqual([
      { code: 'outside_face', key: 'c' },
      { code: 'overlap', keys: ['a', 'b'] },
    ]);
  });

  it('draws the parts of a module where its bay is', () => {
    const plain = { ...uplink, blocks: [] };
    expect(allElements(withModule(modular, 'a', plain))[0]).toMatchObject({ xMm: 201, yMm: 5 });
  });
});

describe('a newer version of a model', () => {
  const library = { ...modular, depthMm: 300, color: '#111111' };
  const placed = withModule({ ...modular, depthMm: 333 }, 'a', fitModule(uplink, bay('a', 200)));

  it('keeps modules and a measured depth', () => {
    const next = updatedModel(placed, { ...library, depthSource: 'estimate' });
    expect(next).toMatchObject({ depthMm: 333, depthSource: 'measured', color: '#111111' });
    expect(next.moduleBays[0]?.module?.model).toBe('NM-4X');
  });

  it('does not offer an update for what was added on site', () => {
    expect(hasNewerModel(placed, { ...modular, depthMm: 300, depthSource: 'estimate' })).toBe(false);
    expect(hasNewerModel(placed, library)).toBe(true);
  });
});

describe('arranging blocks', () => {
  it('uses less space until everything fits, and gives up when it cannot', () => {
    const many = Array.from({ length: 4 }, (_, i) => ({ ...switchModel.blocks[0], id: `b${i}`, count: 24 }));
    const fits = arrangeBlocks(many as typeof switchModel.blocks, { wMm: 1000, hMm: 44 });
    expect(fits?.blocks.every((b) => b.rows === 2)).toBe(true);
    expect(arrangeBlocks(many as typeof switchModel.blocks, { wMm: 300, hMm: 44 })).toBeNull();
  });
});

describe('devices without rack units', () => {
  const rack = {
    heightU: 42,
    widthMm: 800,
    outerDepthMm: 1000,
    railDistanceMm: 740,
    frontRailToDoorMm: 110,
    rearRailToDoorMm: 150,
    cableClearanceMm: 100,
  } as Parameters<typeof checkPlacement>[0];
  const strip = model({ uHeight: 0, heightMm: 1500, widthMm: 56, depthMm: 60, ears: false, category: 'pdu' });
  const upright = (id: string, xMm: number, over = {}) =>
    item(id, 1, { mount: 'vertical_rear', model: strip, xMm, ...over });
  const codes = (...args: Parameters<typeof checkPlacement>) => checkPlacement(...args).map((i) => i.code);

  it('allows one upright strip on each side', () => {
    const left = upright('l', -1);
    expect(codes(rack, [left], upright('r', 1))).toEqual([]);
    expect(codes(rack, [left], upright('r', -1))).toContain('side_occupied');
  });

  it('checks an upright strip against the height and the rear door', () => {
    expect(codes({ ...rack, heightU: 20 }, [], upright('l', -1))).toContain('outside_rack');
    expect(codes({ ...rack, rearRailToDoorMm: 50 }, [], upright('l', -1))).toContain(
      'deeper_than_door_space',
    );
  });

  it('only hangs what is made to hang', () => {
    expect(codes(rack, [], upright('l', -1, { model: model() }))).toContain('mount_impossible');
    expect(codes(rack, [], item('x', 3, { model: strip }))).toContain('mount_impossible');
  });

  it('finds the first free place on a shelf', () => {
    const shelf = item('s', 5, { model: model({ category: 'shelf' }) });
    const small = model({ uHeight: 0, heightMm: 30, widthMm: 158, ears: false });
    const on = (id: string, xMm: number) =>
      item(id, 5, { mount: 'shelf', shelfDeviceId: 's', xMm, model: small });
    expect(freeOnShelf(shelf, [shelf], 158)).toBe(0);
    const next = freeOnShelf(shelf, [shelf, on('a', 0)], 158);
    expect(next).toBeGreaterThanOrEqual(158);
    expect(codes(rack, [shelf, on('a', 0)], on('b', next ?? 0))).toEqual([]);
    expect(freeOnShelf(shelf, [shelf, on('a', 0), on('b', 160)], 158)).toBeNull();
  });
});

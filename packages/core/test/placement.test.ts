import { describe, expect, it } from 'vitest';
import {
  checkPlacement,
  checkRack,
  displayU,
  freeDepthAt,
  isPlaceable,
  type RackSpace,
} from '../src/index.ts';
import { item, model } from './fixtures.ts';

const rack: RackSpace = {
  heightU: 42,
  railDistanceMm: 740,
  frontRailToDoorMm: 110,
  rearRailToDoorMm: 150,
  cableClearanceMm: 100,
};
const codes = (issues: { code: string }[]) => issues.map((i) => i.code);

describe('depth check', () => {
  const front = item('front', 10, { model: model({ depthMm: 325 }) });

  it('accepts 325 + 300 mm between rails 740 mm apart', () => {
    const rear = item('rear', 10, { mount: 'rear', model: model({ depthMm: 300 }) });
    expect(checkPlacement(rack, [front], rear)).toEqual([]);
  });

  it('refuses 325 + 480 mm', () => {
    const rear = item('rear', 10, { mount: 'rear', model: model({ depthMm: 480 }) });
    const issues = checkPlacement(rack, [front], rear);
    expect(issues).toMatchObject([{ code: 'depth_conflict', neededMm: 905, availableMm: 740, u: 10 }]);
    expect(isPlaceable(issues)).toBe(false);
  });

  it('accepts an exact fit and refuses one millimetre more', () => {
    const rear = (depthMm: number) => item('rear', 10, { mount: 'rear', model: model({ depthMm }) });
    expect(checkPlacement(rack, [front], rear(315))).toEqual([]);
    expect(codes(checkPlacement(rack, [front], rear(316)))).toEqual(['depth_conflict']);
  });

  it('uses the clearance of the devices when it is larger than that of the rack', () => {
    const a = item('a', 5, { model: model({ depthMm: 325, backClearanceMm: 80 }) });
    const b = item('b', 5, { mount: 'rear', model: model({ depthMm: 300, backClearanceMm: 60 }) });
    expect(checkPlacement(rack, [a], b)).toMatchObject([{ code: 'depth_conflict', neededMm: 765 }]);
  });

  it('finds a conflict at any shared U of taller devices', () => {
    const tall = item('ups', 9, { mount: 'rear', model: model({ uHeight: 2, depthMm: 480 }) });
    expect(codes(checkPlacement(rack, [front], tall))).toEqual(['depth_conflict']);
    expect(checkPlacement(rack, [front], { ...tall, positionU: 11 })).toEqual([]);
  });

  it('says "cannot be verified" for an unknown depth, and still allows placing', () => {
    const unknown = item('x', 10, { mount: 'rear', model: model({ depthMm: null }) });
    const issues = checkPlacement(rack, [front], unknown);
    expect(issues).toEqual([
      { code: 'depth_unknown', severity: 'unverifiable', deviceId: 'x', otherId: 'front' },
    ]);
    expect(isPlaceable(issues)).toBe(true);
    expect(checkPlacement(rack, [], unknown)).toMatchObject([{ code: 'depth_unknown', otherId: null }]);
  });

  it('lets a device on both rails block the whole depth', () => {
    const both = item('both', 10, { mount: 'both', model: model({ depthMm: 200 }) });
    const rear = item('rear', 10, { mount: 'rear', model: model({ depthMm: 50 }) });
    expect(codes(checkPlacement(rack, [both], rear))).toEqual(['u_occupied']);
    expect(codes(checkPlacement(rack, [rear], both))).toEqual(['u_occupied']);
  });

  it('warns beyond the rails and refuses at the door', () => {
    const deep = (depthMm: number) => checkPlacement(rack, [], item('d', 1, { model: model({ depthMm }) }));
    expect(deep(740)).toEqual([]);
    expect(deep(800)).toMatchObject([{ code: 'deeper_than_rails', severity: 'warning' }]);
    expect(deep(891)).toMatchObject([{ code: 'hits_door', severity: 'error', availableMm: 890 }]);
    const rear = item('d', 1, { mount: 'rear', model: model({ depthMm: 851 }) });
    expect(checkPlacement(rack, [], rear)).toMatchObject([{ code: 'hits_door', availableMm: 850 }]);
    const open = { ...rack, rearRailToDoorMm: null };
    expect(checkPlacement(open, [], item('d', 1, { model: model({ depthMm: 891 }) }))).toMatchObject([
      { code: 'deeper_than_rails' },
    ]);
  });
});

describe('U positions', () => {
  it('refuses overlap on the same side and positions outside the rack', () => {
    const a = item('a', 10, { model: model({ uHeight: 2 }) });
    expect(codes(checkPlacement(rack, [a], item('b', 11)))).toEqual(['u_occupied']);
    expect(checkPlacement(rack, [a], item('b', 12))).toEqual([]);
    expect(codes(checkPlacement(rack, [], item('b', 42, { model: model({ uHeight: 2 }) })))).toEqual([
      'outside_rack',
    ]);
    expect(codes(checkPlacement(rack, [], item('b', 0)))).toEqual(['outside_rack']);
  });

  it('needs a position for a device on the rails', () => {
    expect(codes(checkPlacement(rack, [], item('a', 1, { positionU: null })))).toEqual(['position_required']);
    expect(codes(checkPlacement(rack, [], item('a', 1)))).toEqual([]);
  });

  it('says so when the size of something on a shelf is a guess', () => {
    const shelf = item('shelf', 5, { model: model({ category: 'shelf', depthMm: 300 }) });
    const box = (over: object) =>
      item('box', 5, {
        mount: 'shelf',
        shelfDeviceId: 'shelf',
        xMm: 0,
        model: model({ widthMm: 100, depthMm: 100, ears: false, ...over }),
      });
    expect(codes(checkPlacement(rack, [shelf], box({})))).toEqual([]);
    expect(codes(checkPlacement(rack, [shelf], box({ approximateSizes: ['width'] })))).toEqual([
      'size_unknown',
    ]);
  });

  it('does not count a device as its own neighbour when it moves', () => {
    const a = item('a', 10);
    expect(checkPlacement(rack, [a], { ...a, positionU: 11 })).toEqual([]);
  });

  it('puts several devices on a shelf, but not on top of each other', () => {
    const shelf = item('shelf', 5, { model: model({ category: 'shelf' }) });
    const small = model({ widthMm: 160, depthMm: 100 });
    const on = (id: string, xMm: number) =>
      item(id, 5, { mount: 'shelf', shelfDeviceId: 'shelf', xMm, model: small });
    expect(checkPlacement(rack, [shelf, on('a', 0)], on('b', 170))).toEqual([]);
    expect(codes(checkPlacement(rack, [shelf, on('a', 0)], on('b', 100)))).toEqual(['shelf_overlap']);
    expect(codes(checkPlacement(rack, [], on('b', 0)))).toEqual(['shelf_missing']);
  });

  it('refuses a model whose blocks overlap', () => {
    const p = { face: 'front', portType: 'rj45', count: 1, rows: 1, numbering: 'sequential' } as const;
    const broken = model({
      blocks: [
        { ...p, id: 'a', alignX: 'center', alignY: 'middle' },
        { ...p, id: 'b', alignX: 'center', alignY: 'middle' },
      ],
    });
    expect(codes(checkPlacement(rack, [], item('x', 1, { model: broken })))).toEqual([
      'model_layout_invalid',
    ]);
  });

  it('reports each conflicting pair once for a whole rack', () => {
    expect(checkRack(rack, [item('a', 1), item('b', 1), item('c', 3)])).toHaveLength(1);
  });

  it('only changes the printed number for top-down racks', () => {
    expect(displayU({ heightU: 42, numbering: 'bottom_up' }, 3)).toBe(3);
    expect(displayU({ heightU: 42, numbering: 'top_down' }, 42)).toBe(1);
  });
});

describe('freeDepthAt', () => {
  const front = item('front', 10, { model: model({ depthMm: 325 }) });
  it('returns the depth left behind an opposite device', () => {
    expect(freeDepthAt(rack, [front], 10, 'rear')).toEqual({
      status: 'free',
      maxDepthMm: 315,
      oppositeId: 'front',
    });
    expect(freeDepthAt(rack, [front], 10, 'front')).toEqual({ status: 'occupied', byId: 'front' });
    expect(freeDepthAt(rack, [front], 11, 'rear')).toEqual({
      status: 'free',
      maxDepthMm: 740,
      oppositeId: null,
    });
  });
  it('is unverifiable next to an unknown depth', () => {
    const unknown = item('u', 10, { model: model({ depthMm: null }) });
    expect(freeDepthAt(rack, [unknown], 10, 'rear')).toEqual({ status: 'unverifiable', oppositeId: 'u' });
  });
});

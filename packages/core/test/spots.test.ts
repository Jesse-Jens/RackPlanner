import { describe, expect, it } from 'vitest';
import { dropSpot, firstSpot, spotAbove, spotForCopy, suggestName, U_MM } from '../src/index.ts';
import { item, model } from './fixtures.ts';

const rack = {
  heightU: 12,
  widthMm: 600,
  railDistanceMm: 740,
  frontRailToDoorMm: 100,
  rearRailToDoorMm: 160,
  cableClearanceMm: 100,
} as never;
const shelf = item('shelf', 3, { model: model({ category: 'shelf', depthMm: 300, uHeight: 2 }) });
const small = model({ uHeight: 0, heightMm: 40, widthMm: 160, depthMm: 100, ears: false });
const strip = model({ category: 'pdu', uHeight: 0, heightMm: 500, widthMm: 56, depthMm: 50, ears: false });

const at = (u: number, over = {}) => ({
  side: 'front' as const,
  pointerMm: (u - 0.5) * U_MM,
  bottomMm: (u - 1) * U_MM,
  centerMm: 0,
  ...over,
});

describe('dropping a device', () => {
  it('snaps to whole rack units and stays inside the rack', () => {
    const candidate = { id: 'new', model: model({ uHeight: 2 }) };
    expect(dropSpot(rack, [], candidate, at(5, { bottomMm: 4.4 * U_MM }))).toMatchObject({ positionU: 5 });
    expect(dropSpot(rack, [], candidate, at(12))).toMatchObject({ mount: 'front', positionU: 11 });
    expect(dropSpot(rack, [], candidate, at(1, { bottomMm: -80, side: 'rear' }))).toMatchObject({
      mount: 'rear',
      positionU: 1,
    });
  });

  it('puts something without ears on the shelf under the pointer', () => {
    const spot = dropSpot(rack, [shelf], { id: 'new', model: small }, at(4, { centerMm: -500 }));
    expect(spot).toEqual({ mount: 'shelf', positionU: 3, shelfDeviceId: 'shelf', xMm: 0 });
    expect(dropSpot(rack, [shelf], { id: 'new', model: small }, at(6)).mount).toBe('front');
    expect(dropSpot(rack, [shelf], { id: 'new', model: model() }, at(4)).mount).toBe('front');
  });

  it('hangs a power strip on the side it was dropped', () => {
    expect(dropSpot(rack, [], { id: 'new', model: strip }, at(4, { centerMm: -20 }))).toEqual({
      mount: 'vertical_rear',
      positionU: 1,
      shelfDeviceId: null,
      xMm: -1,
    });
  });
});

describe('finding a place', () => {
  it('starts at the top of the front and prefers a shelf for small devices', () => {
    expect(firstSpot(rack, [item('a', 12)], model())).toMatchObject({ mount: 'front', positionU: 11 });
    expect(firstSpot(rack, [shelf], small)).toMatchObject({ mount: 'shelf', xMm: 0 });
    expect(firstSpot(rack, [], strip)).toMatchObject({ mount: 'vertical_rear', xMm: -1 });
    const full = Array.from({ length: 12 }, (_, i) => item(`d${i}`, i + 1));
    expect(firstSpot(rack, full, model())).toBeNull();
  });

  it('puts a copy as close as possible', () => {
    const items = [item('a', 5), item('b', 4)];
    expect(spotForCopy(rack, items, items[0] as never)).toMatchObject({ positionU: 6 });
  });

  it('moves past what is in the way', () => {
    const items = [item('a', 5), item('b', 6), item('c', 7)];
    expect(spotAbove(rack, items, items[0] as never, 1)).toMatchObject({ positionU: 8 });
    expect(spotAbove(rack, items, items[0] as never, -1)).toMatchObject({ positionU: 4 });
    expect(spotAbove(rack, [item('a', 1)], item('a', 1), -1)).toBeNull();
  });
});

describe('naming a new device', () => {
  it('takes the first number that is free', () => {
    expect(suggestName('switch', [])).toBe('SW1');
    expect(suggestName('switch', [{ name: 'sw1' }, { name: 'SW3' }])).toBe('SW2');
    expect(suggestName('patch_panel', [{ name: 'SW1' }])).toBe('PP1');
  });
});

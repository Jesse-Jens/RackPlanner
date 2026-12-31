import type { DeviceModelDefinition } from '@rackplanner/schema';
import { zDeviceModelDefinition } from '@rackplanner/schema';
import { describe, expect, it } from 'vitest';
import {
  addBay,
  addBlock,
  addElement,
  addManagementPort,
  changePart,
  duplicatePart,
  EMPTY_MODEL,
  layoutModel,
  movePart,
  partBoxes,
  partIssues,
  removePart,
} from '../src/index.ts';

const start: DeviceModelDefinition = { ...EMPTY_MODEL, model: 'Test' };
const boxOf = (def: DeviceModelDefinition, ref: string) => {
  const box = partBoxes(def).find((b) => b.ref === ref);
  if (!box) throw new Error(`no part ${ref}`);
  return box;
};

describe('adding parts', () => {
  it('puts every new part in a free place, so nothing overlaps', () => {
    let def = start;
    for (const type of ['rj45', 'sfp+', 'console-rj45', 'usb-a'] as const)
      def = addBlock(def, type, 'front').def;
    def = addManagementPort(def, 'front').def;
    def = addElement(def, 'display', 'front').def;
    def = addBay(def, 'front').def;
    expect(layoutModel(def).issues).toEqual([]);
    expect(layoutModel(def).ports.find((p) => p.key === 'mgmt:1')?.name).toBe('Management');
    expect(zDeviceModelDefinition.parse(def)).toEqual(def);
  });

  it('gives the same kind of block another id', () => {
    const one = addBlock(start, 'sfp+', 'front');
    const two = addBlock(one.def, 'sfp+', 'front');
    expect([one.ref, two.ref]).toEqual(['block:sfp', 'block:sfp-2']);
  });

  it('keeps clear of the back of a panel and of the inlets', () => {
    const inlet = { ...start, power: { ...start.power, inlets: ['c14' as const, 'c14' as const] } };
    const panel = addBlock(inlet, 'rj45', 'front');
    // The back of a block on the left of the front is on the right of the rear, so away from the inlets.
    const def = changePart(panel.def, panel.ref, { passthroughTo: 'idc', alignX: 'right', offsetXMm: 0 });
    expect(layoutModel(def).issues).toEqual([]);
    expect(layoutModel(addBlock(def, 'usb-a', 'rear').def).issues).toEqual([]);
    expect(layoutModel(addBay(def, 'rear').def).issues).toEqual([]);
  });

  it('counts on in a copy', () => {
    const first = addBlock(start, 'rj45', 'front');
    const copy = duplicatePart(first.def, first.ref);
    expect(copy?.def.blocks[1]).toMatchObject({ startNumber: 9, count: 8 });
    expect(copy && layoutModel(copy.def).issues).toEqual([]);
  });

  it('works on something of 0U high', () => {
    const strip: DeviceModelDefinition = { ...start, uHeight: 0, heightMm: 1500, widthMm: 56, ears: false };
    const { def, ref } = addBlock(strip, 'c13', 'front');
    expect(layoutModel(def).issues).toEqual([]);
    expect(boxOf(def, ref).hMm).toBeGreaterThan(150);
  });
});

describe('moving parts', () => {
  it('moves all kinds of parts by the same distance', () => {
    let def = addBlock(start, 'rj45', 'front').def;
    def = addElement(def, 'label', 'front').def;
    def = addBay(def, 'front').def;
    for (const ref of ['block:rj45', 'element:0', 'bay:slot'] as const) {
      const before = boxOf(def, ref);
      const after = boxOf(movePart(def, ref, 12.5, -1), ref);
      expect(after.xMm - before.xMm).toBeCloseTo(12.5);
      expect(after.yMm - before.yMm).toBeCloseTo(-1);
    }
  });

  it('stops at the edge of the face', () => {
    const { def, ref } = addBlock(start, 'rj45', 'front');
    const box = boxOf(movePart(def, ref, 9999, -9999), ref);
    expect(box.xMm + box.wMm).toBeCloseTo(442);
    expect(box.yMm).toBeCloseTo(0);
  });
});

describe('changing parts', () => {
  it('removes an optional setting that is cleared', () => {
    const { def, ref } = addBlock(start, 'rj45', 'front');
    const faster = changePart(def, ref, { speedMbps: 1000 });
    expect(faster.blocks[0]).toHaveProperty('speedMbps', 1000);
    expect(changePart(faster, ref, { speedMbps: undefined }).blocks[0]).not.toHaveProperty('speedMbps');
  });

  it('removes one element and leaves the others', () => {
    let def = addElement(start, 'display', 'front').def;
    def = addElement(def, 'vent', 'front').def;
    expect(removePart(def, 'element:0').elements.map((e) => e.kind)).toEqual(['vent']);
  });

  it('tells once per pair which parts overlap', () => {
    const one = addBlock(start, 'rj45', 'front');
    const two = addBlock(one.def, 'sfp', 'front');
    const box = boxOf(two.def, two.ref);
    const def = movePart(two.def, two.ref, 8 - box.xMm, 0);
    expect(partIssues(def)).toEqual([{ code: 'overlap', parts: ['block:rj45', 'block:sfp'] }]);
  });
});

import { describe, expect, it } from 'vitest';
import { layoutModel, portsForDevice, sequentialIds } from '../src/index.ts';
import { model, panelModel } from './fixtures.ts';

const base = { face: 'front', portType: 'rj45', alignX: 'center', alignY: 'middle' } as const;
const grid = (numbering: 'sequential' | 'odd-top' | 'even-top') =>
  layoutModel(model({ blocks: [{ ...base, id: 'p', count: 8, rows: 2, numbering }] })).ports;
const rowNumbers = (ports: ReturnType<typeof grid>, row: number) =>
  ports
    .filter((p) => p.row === row)
    .toSorted((a, b) => a.xMm - b.xMm)
    .map((p) => p.number);

describe('layoutModel', () => {
  it('numbers ports sequentially, odd on top and even on top', () => {
    expect(rowNumbers(grid('sequential'), 0)).toEqual([1, 2, 3, 4]);
    expect(rowNumbers(grid('odd-top'), 0)).toEqual([1, 3, 5, 7]);
    expect(rowNumbers(grid('odd-top'), 1)).toEqual([2, 4, 6, 8]);
    expect(rowNumbers(grid('even-top'), 0)).toEqual([2, 4, 6, 8]);
  });

  it('only alternates numbers over two rows', () => {
    const issues = (rows: number, numbering: 'sequential' | 'odd-top') =>
      layoutModel(model({ blocks: [{ ...base, id: 'p', count: 6, rows, numbering }] })).issues;
    expect(issues(2, 'odd-top')).toEqual([]);
    expect(issues(1, 'sequential')).toEqual([]);
    expect(issues(1, 'odd-top')).toEqual([{ code: 'numbering_needs_two_rows', key: 'p' }]);
  });

  it('adds a gap between clusters', () => {
    const { ports } = layoutModel(
      model({
        blocks: [
          { ...base, id: 'p', count: 24, rows: 2, numbering: 'odd-top', clusterSize: 12, clusterGapMm: 4 },
        ],
      }),
    );
    const x = (n: number) => ports.find((p) => p.number === n)?.xMm ?? Number.NaN;
    expect(x(3) - x(1)).toBeCloseTo(14);
    expect(x(13) - x(11)).toBeCloseTo(18);
  });

  it('aligns left, centre and right', () => {
    const at = (alignX: 'left' | 'center' | 'right') =>
      layoutModel(
        model({ blocks: [{ ...base, id: 'p', count: 1, rows: 1, numbering: 'sequential', alignX }] }),
      ).ports[0]?.xMm;
    expect(at('left')).toBeCloseTo(8 + 6.5);
    expect(at('center')).toBeCloseTo(221);
    expect(at('right')).toBeCloseTo(442 - 8 - 6.5);
  });

  it('reports overlapping blocks and ports outside the face', () => {
    const two = { ...base, count: 4, rows: 1, numbering: 'sequential' } as const;
    const overlap = layoutModel(
      model({
        blocks: [
          { ...two, id: 'a' },
          { ...two, id: 'b' },
        ],
      }),
    );
    expect(overlap.issues.some((i) => i.code === 'overlap')).toBe(true);
    const outside = layoutModel(model({ blocks: [{ ...two, id: 'a', count: 48 }] }));
    expect(outside.issues.some((i) => i.code === 'outside_face')).toBe(true);
    const elsewhere = layoutModel(
      model({
        blocks: [
          { ...two, id: 'a' },
          { ...two, id: 'b', face: 'rear' },
        ],
      }),
    );
    expect(elsewhere.issues).toEqual([]);
  });

  it('puts the back of a panel port behind its front, mirrored', () => {
    const { ports } = layoutModel(panelModel);
    const front = ports.find((p) => p.key === 'copper:1');
    const back = ports.find((p) => p.key === 'copper:1:back');
    expect(back?.face).toBe('rear');
    expect((front?.xMm ?? 0) + (back?.xMm ?? 0)).toBeCloseTo(442);
  });
});

describe('portsForDevice', () => {
  it('creates two linked records per panel port', () => {
    const ports = portsForDevice(
      panelModel,
      { customerId: 'c', drawingId: 'd', deviceId: 'x' },
      sequentialIds('p'),
    );
    expect(ports).toHaveLength(16);
    const byId = new Map(ports.map((p) => [p.id, p]));
    for (const port of ports) expect(byId.get(port.pairedPortId ?? '')?.pairedPortId).toBe(port.id);
  });
});

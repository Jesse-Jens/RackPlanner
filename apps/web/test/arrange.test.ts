import { describe, expect, it } from 'vitest';
import { arrangeLabels, LABEL_HEIGHT } from '../src/scene/arrange.ts';

const view = { width: 400, height: 300 };

describe('arrangeLabels', () => {
  it('puts a label above its port when there is room', () => {
    expect(arrangeLabels([{ x: 100, y: 200, width: 80 }], view)).toEqual([{ shift: 0, top: -44 }]);
  });

  it('keeps a label inside the view', () => {
    const [right, top] = arrangeLabels(
      [
        { x: 380, y: 200, width: 80 },
        { x: 100, y: 10, width: 80 },
      ],
      view,
    );
    expect(right?.shift).toBe(-60);
    expect(10 + (top?.top ?? 0)).toBeGreaterThanOrEqual(0);
  });

  it('never lets labels cover each other', () => {
    const anchors = [
      { x: 150, y: 60, width: 120 },
      { x: 155, y: 62, width: 90 },
      { x: 160, y: 80, width: 110 },
      { x: 230, y: 75, width: 100 },
      { x: 235, y: 110, width: 100 },
    ];
    const boxes = arrangeLabels(anchors, view).map((place, i) => {
      const a = anchors[i] as (typeof anchors)[number];
      return { left: a.x + place.shift, top: a.y + place.top, width: a.width };
    });
    for (const [i, a] of boxes.entries()) {
      for (const b of boxes.slice(i + 1)) {
        const apart =
          a.left + a.width <= b.left || b.left + b.width <= a.left || Math.abs(a.top - b.top) >= LABEL_HEIGHT;
        expect(apart).toBe(true);
      }
    }
  });
});

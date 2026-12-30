export interface Anchor {
  x: number;
  y: number;
  /** Width of the text box. */
  width: number;
}

export interface Placement {
  /** How far the box moves to the left to stay on screen; zero or negative. */
  shift: number;
  /** Top of the box relative to the anchor. */
  top: number;
}

export const LABEL_HEIGHT = 26;
const LEADER = 18;
const STEP = LABEL_HEIGHT + 2;

/** Above the anchor if there is room, otherwise further up or below it. */
const TOPS = Array.from({ length: 9 }, (_, i) => i).flatMap((i) => [
  -LEADER - LABEL_HEIGHT - i * STEP,
  ...(i > 0 ? [LEADER + (i - 1) * STEP] : []),
]);

/** Places labels so they do not cover each other. Earlier labels get the best place. */
export function arrangeLabels(
  anchors: readonly Anchor[],
  view: { width: number; height: number },
): Placement[] {
  const taken: { left: number; top: number; right: number }[] = [];
  return anchors.map(({ x, y, width }) => {
    const inside = (left: number) => Math.max(0, Math.min(left, view.width - width));
    // Towards the right of the line, or towards the left when that side is taken.
    const options = TOPS.flatMap((top) => [inside(x), inside(x - width)].map((left) => ({ left, top })));
    const best = options.find(
      ({ left, top }) =>
        y + top >= 0 &&
        y + top + LABEL_HEIGHT <= view.height &&
        taken.every(
          (t) => left >= t.right || left + width <= t.left || Math.abs(y + top - t.top) >= LABEL_HEIGHT,
        ),
    );
    const { left, top } = best ?? { left: inside(x), top: Math.max(-y, TOPS[0] ?? 0) };
    taken.push({ left, top: y + top, right: left + width + 2 });
    return { shift: left - x, top };
  });
}

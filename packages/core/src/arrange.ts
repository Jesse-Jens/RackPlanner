import type { ModuleBay, ModuleDefinition, PortBlock } from '@rackplanner/schema';
import { blockGrid, EDGE_X_MM, EDGE_Y_MM } from './layout.ts';
import { PORT_SPECS } from './port-specs.ts';
import { U_MM } from './units.ts';

/**
 * Puts port blocks next to each other when their real places are not known, as with converted data.
 * The result is always tidy and never overlaps, but it is not what the device really looks like;
 * models made this way are marked as approximate.
 */
export interface Free {
  wMm: number;
  hMm: number;
}

export interface Arranged {
  blocks: PortBlock[];
  /** Used width, counted from the left edge and from the right edge, in the fullest line. */
  leftMm: number;
  rightMm: number;
}

interface Attempt {
  gap: number;
  clusters: boolean;
  /** Blocks with at least this many ports get as many rows as fit. */
  stackFrom: number;
  maxRows: number;
}

const ATTEMPTS: readonly Attempt[] = [
  { gap: 10, clusters: true, stackFrom: 12, maxRows: 2 },
  { gap: 6, clusters: true, stackFrom: 12, maxRows: 2 },
  { gap: 5, clusters: false, stackFrom: 3, maxRows: 2 },
  { gap: 3, clusters: false, stackFrom: 2, maxRows: 2 },
  { gap: 3, clusters: false, stackFrom: 2, maxRows: 4 },
];

function shaped(
  block: PortBlock,
  line: number,
  attempt: Attempt,
  twoRows: PortBlock['numbering'],
): PortBlock {
  const { hMm, pitchYMm } = PORT_SPECS[block.portType];
  const fits = Math.max(1, Math.floor((line - hMm - 1) / (block.pitchYMm ?? pitchYMm)) + 1);
  const rows = block.count >= attempt.stackFrom ? Math.min(attempt.maxRows, fits, block.count) : 1;
  const { clusterSize: _, ...rest } = block;
  return {
    ...rest,
    rows,
    numbering: rows === 2 ? twoRows : 'sequential',
    ...(attempt.clusters && block.count >= 24 && { clusterSize: 12 }),
    clusterGapMm: attempt.clusters ? 4 : 0,
  };
}

/**
 * Blocks aligned to the right are filled from the right-hand side, the others from the left. A higher
 * device gets a line per rack unit. Null when it does not fit.
 */
export function arrangeBlocks(
  blocks: readonly PortBlock[],
  area: Free,
  options: { twoRows?: PortBlock['numbering']; startMm?: number; endMm?: number } = {},
): Arranged | null {
  const { twoRows = 'odd-top', startMm = EDGE_X_MM, endMm = EDGE_X_MM } = options;
  const lines = Math.max(1, Math.floor((area.hMm + 0.1) / U_MM));
  const line = area.hMm / lines;
  for (const attempt of ATTEMPTS) {
    const left = Array.from({ length: lines }, () => startMm);
    const right = Array.from({ length: lines }, () => endMm);
    const placed: PortBlock[] = [];
    for (const block of blocks) {
      const next = shaped(block, line, attempt, twoRows);
      const { wMm, hMm } = blockGrid(next);
      if (hMm > line) break;
      const i = left.findIndex((x, n) => x + wMm + attempt.gap + (right[n] ?? 0) <= area.wMm + attempt.gap);
      if (i < 0) break;
      const toRight = block.alignX === 'right';
      const used = toRight ? right : left;
      const x = used[i] as number;
      placed.push({
        ...next,
        alignX: toRight ? 'right' : 'left',
        offsetXMm: round(toRight ? EDGE_X_MM - x : x - EDGE_X_MM),
        alignY: lines === 1 ? 'middle' : 'top',
        offsetYMm: lines === 1 ? 0 : round(i * line + (line - hMm) / 2 - EDGE_Y_MM),
      });
      used[i] = x + wMm + attempt.gap;
    }
    if (placed.length === blocks.length) {
      return { blocks: placed, leftMm: Math.max(...left), rightMm: Math.max(...right) };
    }
  }
  return null;
}

const round = (mm: number) => Math.round(mm * 10) / 10;

/** Fits a module into a bay by arranging its ports again. Null when the bay is too small. */
export function fitModule(
  module: ModuleDefinition,
  bay: Pick<ModuleBay, 'wMm' | 'hMm' | 'face'>,
): ModuleDefinition | null {
  const elements = module.elements.map((e) => {
    // A module that is one single part, such as a fan, follows the size of the bay.
    const wMm = Math.min(e.wMm, bay.wMm - 2);
    const hMm = Math.min(e.hMm, bay.hMm - 2);
    return { ...e, face: bay.face, wMm, hMm, xMm: (bay.wMm - wMm) / 2, yMm: (bay.hMm - hMm) / 2 };
  });
  if (module.blocks.length === 0) return { ...module, elements };
  const arranged = arrangeBlocks(module.blocks, bay, { startMm: 2, endMm: 2 });
  return (
    arranged && {
      ...module,
      elements: [],
      blocks: arranged.blocks.map((b) => ({ ...b, face: bay.face })),
    }
  );
}

import type {
  DeviceModelDefinition,
  Face,
  ModelElement,
  ModuleBay,
  PortBlock,
  PortType,
} from '@rackplanner/schema';
import { cachedLayout, faceHeightMm, isVertical, type LayoutIssue } from './layout.ts';
import { PORT_SPECS } from './port-specs.ts';

/** Changes to a model in the model builder. Every function returns a new definition. */

/** Something on a face that can be selected and moved: "block:copper", "bay:psu1" or "element:0". */
export type PartRef = `block:${string}` | `bay:${string}` | `element:${number}`;

export interface PartBox {
  ref: PartRef;
  face: Face;
  xMm: number;
  yMm: number;
  wMm: number;
  hMm: number;
}

const rounded = (mm: number) => Math.round(mm * 100) / 100;

/** Where each part is on its face. Inlets are placed by the application and are not in this list. */
export function partBoxes(def: DeviceModelDefinition): PartBox[] {
  const { ports } = cachedLayout(def);
  return [
    ...def.blocks.map((block): PartBox => {
      const own = ports.filter((p) => p.blockId === block.id && !p.bayId && p.face === block.face);
      const left = Math.min(...own.map((p) => p.xMm - p.wMm / 2));
      const top = Math.min(...own.map((p) => p.yMm - p.hMm / 2));
      return {
        ref: `block:${block.id}`,
        face: block.face,
        xMm: left,
        yMm: top,
        wMm: Math.max(...own.map((p) => p.xMm + p.wMm / 2)) - left,
        hMm: Math.max(...own.map((p) => p.yMm + p.hMm / 2)) - top,
      };
    }),
    ...def.moduleBays.map(
      ({ id, face, xMm, yMm, wMm, hMm }): PartBox => ({ ref: `bay:${id}`, face, xMm, yMm, wMm, hMm }),
    ),
    ...def.elements.map(
      ({ face, xMm, yMm, wMm, hMm }, i): PartBox => ({ ref: `element:${i}`, face, xMm, yMm, wMm, hMm }),
    ),
  ];
}

type PartChange = Partial<PortBlock> | Partial<ModuleBay> | Partial<ModelElement>;

const refAt = (kind: 'block' | 'bay' | 'element', item: { id?: string }, i: number): PartRef =>
  (kind === 'element' ? `element:${i}` : `${kind}:${item.id}`) as PartRef;

/** Changes one part. A value of undefined removes an optional setting. */
export function changePart(
  def: DeviceModelDefinition,
  ref: PartRef,
  change: PartChange,
): DeviceModelDefinition {
  const apply = <T extends object>(kind: 'block' | 'bay' | 'element', items: readonly T[]): T[] =>
    items.map((item, i) => {
      if (refAt(kind, item, i) !== ref) return item;
      return Object.fromEntries(
        Object.entries({ ...item, ...change }).filter(([, value]) => value !== undefined),
      ) as T;
    });
  return {
    ...def,
    blocks: apply('block', def.blocks),
    moduleBays: apply('bay', def.moduleBays),
    elements: apply('element', def.elements),
  };
}

export function removePart(def: DeviceModelDefinition, ref: PartRef): DeviceModelDefinition {
  return {
    ...def,
    blocks: def.blocks.filter((b, i) => refAt('block', b, i) !== ref),
    moduleBays: def.moduleBays.filter((b, i) => refAt('bay', b, i) !== ref),
    elements: def.elements.filter((e, i) => refAt('element', e as { id?: string }, i) !== ref),
  };
}

/** Moves a part, but keeps it on the face as long as it fits there. */
export function movePart(
  def: DeviceModelDefinition,
  ref: PartRef,
  dxMm: number,
  dyMm: number,
): DeviceModelDefinition {
  const box = partBoxes(def).find((b) => b.ref === ref);
  if (!box) return def;
  const limit = (delta: number, from: number, size: number, total: number) =>
    size > total ? delta : Math.min(Math.max(delta, -from), total - size - from);
  const dx = limit(dxMm, box.xMm, box.wMm, def.widthMm);
  const dy = limit(dyMm, box.yMm, box.hMm, faceHeightMm(def));
  const block = def.blocks.find((b) => `block:${b.id}` === ref);
  return changePart(
    def,
    ref,
    block
      ? { offsetXMm: rounded(block.offsetXMm + dx), offsetYMm: rounded(block.offsetYMm + dy) }
      : { xMm: rounded(box.xMm + dx), yMm: rounded(box.yMm + dy) },
  );
}

/** An id that no block or bay has yet. Ids stay the same afterwards, because cables hang on them. */
export function freePartId(def: DeviceModelDefinition, base: string): string {
  const taken = new Set([...def.blocks, ...def.moduleBays].map((p) => p.id));
  const clean =
    base
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 30) || 'part';
  if (!taken.has(clean)) return clean;
  let n = 2;
  while (taken.has(`${clean}-${n}`)) n += 1;
  return `${clean}-${n}`;
}

const DEFAULT_PATTERN: Partial<Record<PortType, string>> = {
  'console-rj45': 'Console',
  'console-usb': 'USB console',
  'usb-a': 'USB {n}',
  'usb-c': 'USB-C {n}',
};

/** Usual group of ports of one type, aligned left in the middle. */
export function newBlock(def: DeviceModelDefinition, portType: PortType, face: Face): PortBlock {
  const { family, defaultFunction } = PORT_SPECS[portType];
  const many = family === 'copper' || family === 'fiber';
  const outlets = defaultFunction === 'power_out';
  const twoRows = many && faceHeightMm(def) >= 30 && !isVertical(def);
  const count = portType === 'console-rj45' || portType === 'console-usb' ? 1 : many || outlets ? 8 : 2;
  return {
    id: freePartId(def, portType),
    face,
    portType,
    count,
    rows: isVertical(def) ? count : twoRows ? 2 : 1,
    numbering: twoRows ? 'odd-top' : 'sequential',
    startNumber: 1,
    namePattern: DEFAULT_PATTERN[portType] ?? '{n}',
    clusterGapMm: 0,
    alignX: isVertical(def) ? 'center' : 'left',
    alignY: 'middle',
    offsetXMm: 0,
    offsetYMm: 0,
  };
}

export interface Added {
  def: DeviceModelDefinition;
  ref: PartRef;
}

const added = (def: DeviceModelDefinition, ref: PartRef, face: Face): Added => ({
  def: beside(def, ref, face),
  ref,
});

/** Puts a new part in the first free place, so that adding something never starts with an overlap. */
function beside(def: DeviceModelDefinition, ref: PartRef, face: Face): DeviceModelDefinition {
  const boxes = partBoxes(def);
  const own = boxes.find((b) => b.ref === ref);
  if (!own) return def;
  const inlets = cachedLayout(def)
    .ports.filter((p) => p.blockId === 'power')
    .map((p) => ({ face: p.face, xMm: p.xMm - p.wMm / 2, yMm: p.yMm - p.hMm / 2, wMm: p.wMm, hMm: p.hMm }));
  const backs = cachedLayout(def)
    .ports.filter((p) => !p.bayId && p.key.endsWith(':back'))
    .map((p) => ({ face: p.face, xMm: p.xMm - p.wMm / 2, yMm: p.yMm - p.hMm / 2, wMm: p.wMm, hMm: p.hMm }));
  const others = [...boxes, ...inlets, ...backs].filter((b) => b !== own && b.face === face);
  const free = (x: number, y: number) =>
    others.every(
      (b) => x >= b.xMm + b.wMm + 2 || x + own.wMm + 2 <= b.xMm || y >= b.yMm + b.hMm || y + own.hMm <= b.yMm,
    );
  const height = faceHeightMm(def);
  const lines = [own.yMm];
  for (let y = 2; y + own.hMm <= height - 2; y += 4) lines.push(y);
  for (const y of lines) {
    for (let x = 8; x + own.wMm <= def.widthMm - 4; x += 2) {
      if (free(x, y)) return movePart(def, ref, x - own.xMm, y - own.yMm);
    }
  }
  return def;
}

export function addBlock(def: DeviceModelDefinition, portType: PortType, face: Face): Added {
  return withBlock(def, newBlock(def, portType, face), face);
}

/** The separate port for managing the device: an ordinary port with a name of its own. */
export function addManagementPort(def: DeviceModelDefinition, face: Face): Added {
  const block: PortBlock = {
    ...newBlock(def, 'rj45', face),
    id: freePartId(def, 'mgmt'),
    count: 1,
    rows: 1,
    numbering: 'sequential',
    namePattern: 'Management',
  };
  return withBlock(def, block, face);
}

function withBlock(def: DeviceModelDefinition, block: PortBlock, face: Face): Added {
  return added({ ...def, blocks: [...def.blocks, block] }, `block:${block.id}`, face);
}

export function addBay(def: DeviceModelDefinition, face: Face): Added {
  const id = freePartId(def, 'slot');
  const name = `Slot ${def.moduleBays.length + 1}`;
  const hMm = Math.max(8, Math.min(40, faceHeightMm(def) - 6));
  const wMm = Math.min(120, def.widthMm - 16);
  const bay: ModuleBay = { id, name, face, xMm: 8, yMm: (faceHeightMm(def) - hMm) / 2, wMm, hMm };
  return added({ ...def, moduleBays: [...def.moduleBays, bay] }, `bay:${id}`, face);
}

const ELEMENT_SIZES: Record<ModelElement['kind'], [w: number, h: number]> = {
  display: [26, 26],
  vent: [80, 24],
  'drive-bay': [102, 26],
  fan: [38, 38],
  brush: [400, 24],
  'cable-ring': [40, 40],
  label: [40, 12],
};

export function addElement(def: DeviceModelDefinition, kind: ModelElement['kind'], face: Face): Added {
  const [w, h] = ELEMENT_SIZES[kind];
  const wMm = Math.min(w, def.widthMm - 16);
  const hMm = Math.min(h, faceHeightMm(def) - 4);
  const element: ModelElement = { kind, face, xMm: 8, yMm: (faceHeightMm(def) - hMm) / 2, wMm, hMm };
  return added({ ...def, elements: [...def.elements, element] }, `element:${def.elements.length}`, face);
}

/** A copy next to the original. */
export function duplicatePart(def: DeviceModelDefinition, ref: PartRef): Added | null {
  const block = def.blocks.find((b) => `block:${b.id}` === ref);
  if (block) {
    const id = freePartId(def, block.id);
    // Counting on is what somebody who copies a group of ports nearly always wants.
    const startNumber = block.startNumber + block.count;
    const { names: _, ...rest } = block;
    const copy = { ...rest, id, startNumber };
    return added({ ...def, blocks: [...def.blocks, copy] }, `block:${id}`, block.face);
  }
  const bay = def.moduleBays.find((b) => `bay:${b.id}` === ref);
  if (bay) {
    const id = freePartId(def, bay.id);
    const copy = { ...bay, id, name: `${bay.name} ${def.moduleBays.length + 1}`.slice(0, 60) };
    return added({ ...def, moduleBays: [...def.moduleBays, copy] }, `bay:${id}`, bay.face);
  }
  const element = def.elements.find((_, i) => `element:${i}` === ref);
  if (!element) return null;
  return added(
    { ...def, elements: [...def.elements, { ...element }] },
    `element:${def.elements.length}`,
    element.face,
  );
}

/** Parts that a problem is about. Power inlets give null, because they cannot be selected. */
export function partsWithIssue(issue: LayoutIssue): (PartRef | null)[] {
  const keys = 'keys' in issue ? issue.keys : [issue.key];
  return keys.map((key): PartRef | null => {
    if (key.startsWith('element:')) return key as PartRef;
    if (key.startsWith('power:')) return null;
    if (issue.code === 'module_does_not_fit') return `bay:${key}`;
    const [id] = key.split(':');
    return key.includes(':') || issue.code === 'numbering_needs_two_rows' ? `block:${id}` : `bay:${key}`;
  });
}

/** One line per pair of parts instead of one per port. */
export function partIssues(
  def: DeviceModelDefinition,
): { code: LayoutIssue['code']; parts: (PartRef | null)[] }[] {
  const seen = new Map<string, { code: LayoutIssue['code']; parts: (PartRef | null)[] }>();
  for (const issue of cachedLayout(def).issues) {
    const parts = partsWithIssue(issue).toSorted((a, b) => String(a).localeCompare(String(b)));
    seen.set(`${issue.code}|${parts.join('|')}`, { code: issue.code, parts });
  }
  return [...seen.values()];
}

/** Start of a model that is made from nothing. The depth still has to be chosen by a person. */
export const EMPTY_MODEL: DeviceModelDefinition = {
  schema: 1,
  vendor: '',
  model: '',
  category: 'switch',
  uHeight: 1,
  widthMm: 442,
  depthMm: null,
  depthSource: 'unknown',
  backClearanceMm: null,
  color: '#c9ccd1',
  ears: true,
  elements: [],
  blocks: [],
  moduleBays: [],
  power: { inlets: [], maxWatts: null, poeBudgetWatts: null },
  layoutStatus: 'approximate',
};

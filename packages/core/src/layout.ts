import type {
  DeviceModelDefinition,
  Face,
  ModelElement,
  ModuleBay,
  ModuleDefinition,
  Port,
  PortBlock,
  PortFunction,
  PortType,
} from '@rackplanner/schema';
import { PORT_SPECS } from './port-specs.ts';
import { U_MM } from './units.ts';

/** Distance between a block and the edge it is aligned to when its offset is 0. */
export const EDGE_X_MM = 8;
export const EDGE_Y_MM = 4;

export interface PlacedPort {
  /** Stable key inside the model; survives renaming and moving of the block. */
  key: string;
  pairKey: string | null;
  blockId: string;
  /** The module bay this port came with. */
  bayId: string | null;
  name: string;
  /** Number as printed on the device. */
  number: number;
  /** Short text next to the port. */
  label: string;
  face: Face;
  portType: PortType;
  function: PortFunction;
  /** Centre, in face coordinates (origin top-left, y down). */
  xMm: number;
  yMm: number;
  wMm: number;
  hMm: number;
  row: number;
  /** Lower rows of stacked ports are mounted upside down. */
  flipped: boolean;
  keystone: boolean;
  speedMbps: number | null;
  poeWatts: number | null;
}

export type LayoutIssue =
  | { code: 'outside_face'; key: string }
  | { code: 'overlap'; keys: [string, string] }
  | { code: 'numbering_needs_two_rows'; key: string }
  | { code: 'module_does_not_fit'; key: string };

export interface ModelLayout {
  ports: PlacedPort[];
  issues: LayoutIssue[];
}

export function faceHeightMm(def: Pick<DeviceModelDefinition, 'uHeight' | 'heightMm'>): number {
  return def.uHeight > 0 ? def.uHeight * U_MM : (def.heightMm ?? U_MM);
}

/** A power strip that hangs upright at the side of the rack. */
export function isVertical(def: Pick<DeviceModelDefinition, 'uHeight' | 'heightMm' | 'widthMm'>): boolean {
  return def.uHeight === 0 && faceHeightMm(def) > 2 * def.widthMm;
}

export function opposite(face: Face): Face {
  return face === 'front' ? 'rear' : 'front';
}

/** The part of a face in which blocks are aligned: the whole face, or one module bay. */
interface Area {
  xMm: number;
  yMm: number;
  wMm: number;
  hMm: number;
}

function align(mode: 'start' | 'middle' | 'end', total: number, size: number, edge: number): number {
  if (mode === 'start') return edge;
  if (mode === 'end') return total - edge - size;
  return (total - size) / 2;
}

/** Columns, distances and outer size of a block, without its place on the face. */
export function blockGrid(block: PortBlock) {
  const spec = PORT_SPECS[block.portType];
  const pitchX = block.pitchXMm ?? (block.housing ? Math.max(spec.pitchXMm, 18.5) : spec.pitchXMm);
  const pitchY = block.pitchYMm ?? spec.pitchYMm;
  const cols = Math.ceil(block.count / block.rows);
  const colsPerCluster = block.clusterSize ? Math.max(1, Math.round(block.clusterSize / block.rows)) : cols;
  const gaps = Math.ceil(cols / colsPerCluster) - 1;
  return {
    cols,
    colsPerCluster,
    pitchX,
    pitchY,
    wMm: (cols - 1) * pitchX + spec.wMm + gaps * block.clusterGapMm,
    hMm: (block.rows - 1) * pitchY + spec.hMm,
  };
}

/** Printed number of the port at a grid position. */
function portNumber(block: PortBlock, row: number, col: number, cols: number): number {
  switch (block.numbering) {
    case 'sequential':
      return block.startNumber + row * cols + col;
    case 'odd-top':
      return block.startNumber + col * block.rows + row;
    case 'even-top':
      return block.startNumber + col * block.rows + (block.rows - 1 - row);
  }
}

/** "GigabitEthernet1/0/24" is printed as 24, "wan1" and "dmz" as they are. */
function shortLabel(name: string): string {
  if (name.length <= 6) return name;
  return /(\d+)$/.exec(name)?.[1] ?? name.slice(0, 6);
}

function layoutBlock(def: DeviceModelDefinition, block: PortBlock, area: Area, bay?: ModuleBay) {
  const spec = PORT_SPECS[block.portType];
  const { cols, colsPerCluster, pitchX, pitchY, wMm, hMm } = blockGrid(block);
  const alignX = ({ left: 'start', center: 'middle', right: 'end' } as const)[block.alignX];
  const alignY = ({ top: 'start', middle: 'middle', bottom: 'end' } as const)[block.alignY];
  const x0 = area.xMm + align(alignX, area.wMm, wMm, EDGE_X_MM) + block.offsetXMm + spec.wMm / 2;
  const y0 = area.yMm + align(alignY, area.hMm, hMm, EDGE_Y_MM) + block.offsetYMm + spec.hMm / 2;
  const face = bay?.face ?? block.face;
  const place = bay?.position ?? bay?.name ?? '';

  const out: PlacedPort[] = [];
  for (let row = 0; row < block.rows; row++) {
    for (let col = 0; col < cols; col++) {
      const number = portNumber(block, row, col, cols);
      if (number >= block.startNumber + block.count) continue;
      const key = `${bay ? `${bay.id}/` : ''}${block.id}:${number}`;
      const given = block.names?.[number - block.startNumber];
      const pattern = given ?? block.namePattern;
      const name = pattern.replaceAll('{n}', String(number)).replaceAll('{bay}', place);
      const label = given || !pattern.includes('{n}') ? shortLabel(name) : String(number);
      const xMm = x0 + col * pitchX + Math.floor(col / colsPerCluster) * block.clusterGapMm;
      const yMm = y0 + row * pitchY;
      const passthrough = block.passthroughTo !== undefined;
      const shared = { blockId: block.id, bayId: bay?.id ?? null, name, number, label, row };
      out.push({
        ...shared,
        key,
        pairKey: passthrough ? `${key}:back` : null,
        face,
        portType: block.portType,
        function: passthrough ? 'passthrough' : (block.function ?? spec.defaultFunction),
        xMm,
        yMm,
        wMm: spec.wMm,
        hMm: spec.hMm,
        flipped: block.rows > 1 && row === block.rows - 1,
        keystone: block.housing === 'keystone',
        speedMbps: block.speedMbps ?? null,
        poeWatts: block.poeWatts ?? null,
      });
      if (block.passthroughTo) {
        const back = PORT_SPECS[block.passthroughTo];
        out.push({
          ...shared,
          key: `${key}:back`,
          pairKey: key,
          face: opposite(face),
          portType: block.passthroughTo,
          function: 'passthrough',
          // Mirrored, so the back of port 1 really is behind port 1.
          xMm: def.widthMm - xMm,
          yMm,
          wMm: back.wMm,
          hMm: back.hMm,
          flipped: false,
          keystone: false,
          speedMbps: null,
          poeWatts: null,
        });
      }
    }
  }
  return out;
}

function layoutInlets(def: DeviceModelDefinition): PlacedPort[] {
  const height = faceHeightMm(def);
  const upright = isVertical(def);
  let right = def.widthMm - 14;
  let bottom = height - EDGE_Y_MM;
  return def.power.inlets.map((portType, i): PlacedPort => {
    const spec = PORT_SPECS[portType];
    const name = def.power.inlets.length > 1 ? `PSU ${i + 1}` : 'PSU';
    const xMm = upright ? def.widthMm / 2 : right - spec.wMm / 2;
    const yMm = upright ? bottom - spec.hMm / 2 : height / 2;
    right -= spec.pitchXMm + 6;
    bottom -= spec.pitchYMm;
    return {
      key: `power:${i + 1}`,
      pairKey: null,
      blockId: 'power',
      bayId: null,
      name,
      number: i + 1,
      label: name,
      // The rear of an upright power strip is against the rack, so its inlet is at the lower end.
      face: upright ? 'front' : 'rear',
      portType,
      function: 'power_in',
      xMm,
      yMm,
      wMm: spec.wMm,
      hMm: spec.hMm,
      row: 0,
      flipped: false,
      keystone: false,
      speedMbps: null,
      poeWatts: null,
    };
  });
}

interface Box {
  key: string;
  face: Face;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const SLACK = 0.01;

function centred(p: PlacedPort): Box {
  const { key, face, xMm: x, yMm: y, wMm: w, hMm: h } = p;
  return { key, face, left: x - w / 2, right: x + w / 2, top: y - h / 2, bottom: y + h / 2 };
}

function cornered(key: string, face: Face, { xMm: x, yMm: y, wMm: w, hMm: h }: Area): Box {
  return { key, face, left: x, right: x + w, top: y, bottom: y + h };
}

const inside = (box: Box, area: Area) =>
  box.left >= area.xMm - SLACK &&
  box.top >= area.yMm - SLACK &&
  box.right <= area.xMm + area.wMm + SLACK &&
  box.bottom <= area.yMm + area.hMm + SLACK;

function overlaps(boxes: readonly Box[]): LayoutIssue[] {
  const issues: LayoutIssue[] = [];
  const sorted = boxes.toSorted((a, b) => a.left - b.left);
  for (const [i, a] of sorted.entries()) {
    for (const b of sorted.slice(i + 1)) {
      if (b.left >= a.right - SLACK) break;
      if (a.face === b.face && a.top < b.bottom - SLACK && b.top < a.bottom - SLACK) {
        issues.push({ code: 'overlap', keys: [a.key, b.key] });
      }
    }
  }
  return issues;
}

function findIssues(def: DeviceModelDefinition, ports: PlacedPort[]): LayoutIssue[] {
  const issues: LayoutIssue[] = [];
  for (const block of def.blocks) {
    if (block.numbering !== 'sequential' && block.rows !== 2) {
      issues.push({ code: 'numbering_needs_two_rows', key: block.id });
    }
  }
  const bays = new Map(def.moduleBays.map((b) => [b.id, b]));
  // Ports of a module belong to their bay; only the rear of a cassette sticks out of it.
  const inBay = (p: PlacedPort) => p.bayId !== null && bays.get(p.bayId)?.face === p.face;
  const boxes: Box[] = [
    ...ports.filter((p) => !inBay(p)).map(centred),
    ...def.elements.map((e, i) => cornered(`element:${i}`, e.face, e)),
    ...def.moduleBays.map((b) => cornered(b.id, b.face, b)),
  ];
  const face: Area = { xMm: 0, yMm: 0, wMm: def.widthMm, hMm: faceHeightMm(def) };
  for (const box of boxes) if (!inside(box, face)) issues.push({ code: 'outside_face', key: box.key });
  issues.push(...overlaps(boxes));
  for (const bay of def.moduleBays) {
    if (!bay.module) continue;
    const content = [
      ...ports.filter((p) => p.bayId === bay.id && inBay(p)).map(centred),
      ...bay.module.elements.map((e, i) => cornered(`${bay.id}/element:${i}`, bay.face, shift(e, bay))),
    ];
    if (content.some((box) => !inside(box, bay)) || overlaps(content).length > 0) {
      issues.push({ code: 'module_does_not_fit', key: bay.id });
    }
  }
  return issues;
}

const shift = (e: ModelElement, bay: ModuleBay): ModelElement => ({
  ...e,
  face: bay.face,
  xMm: bay.xMm + e.xMm,
  yMm: bay.yMm + e.yMm,
});

/** Fixed parts plus the ones that came with an installed module. */
export function allElements(def: DeviceModelDefinition): ModelElement[] {
  return [
    ...def.elements,
    ...def.moduleBays.flatMap((bay) => (bay.module?.elements ?? []).map((e) => shift(e, bay))),
  ];
}

/** Turns port blocks into individual ports with a position. */
export function layoutModel(def: DeviceModelDefinition): ModelLayout {
  const face: Area = { xMm: 0, yMm: 0, wMm: def.widthMm, hMm: faceHeightMm(def) };
  const ports = [
    ...def.blocks.flatMap((b) => layoutBlock(def, b, face)),
    ...def.moduleBays.flatMap((bay) =>
      (bay.module?.blocks ?? []).flatMap((b) => layoutBlock(def, b, bay, bay)),
    ),
    ...layoutInlets(def),
  ];
  return { ports, issues: findIssues(def, ports) };
}

/** Place of the text that belongs to a port: above or below it, or beside it on an upright strip. */
export function labelSpot(
  def: Pick<DeviceModelDefinition, 'uHeight' | 'heightMm' | 'widthMm'>,
  port: PlacedPort,
): { xMm: number; yMm: number; anchor: 'middle' | 'end' } {
  if (isVertical(def)) return { xMm: port.xMm - port.wMm / 2 - 2, yMm: port.yMm, anchor: 'end' };
  const away = port.hMm / 2 + (port.keystone ? 5.6 : 2.5);
  return { xMm: port.xMm, yMm: port.yMm + (port.flipped ? away : -away), anchor: 'middle' };
}

const cache = new WeakMap<DeviceModelDefinition, ModelLayout>();

export function cachedLayout(def: DeviceModelDefinition): ModelLayout {
  let layout = cache.get(def);
  if (!layout) {
    layout = layoutModel(def);
    cache.set(def, layout);
  }
  return layout;
}

export interface PortOwner {
  customerId: string;
  drawingId: string;
  deviceId: string;
}

/** Creates the port records for a newly placed device. */
export function portsForDevice(def: DeviceModelDefinition, owner: PortOwner, newId: () => string): Port[] {
  const { ports } = layoutModel(def);
  const ids = new Map(ports.map((p) => [p.key, newId()]));
  return ports.map((p) => ({
    ...owner,
    id: ids.get(p.key) as string,
    originId: null,
    endpointId: null,
    modelKey: p.key,
    name: p.name,
    portType: p.portType,
    function: p.function,
    pairedPortId: p.pairKey ? (ids.get(p.pairKey) ?? null) : null,
  }));
}

/** Rough shape of a module, for lists: which ports it brings. */
export function modulePorts(module: ModuleDefinition): Map<PortType, number> {
  const count = new Map<PortType, number>();
  for (const b of module.blocks) count.set(b.portType, (count.get(b.portType) ?? 0) + b.count);
  return count;
}

import type {
  DeviceModelDefinition,
  Face,
  Port,
  PortBlock,
  PortFunction,
  PortType,
} from '@rackplanner/schema';
import { PORT_SPECS } from './port-specs.ts';
import { U_MM } from './units.ts';

/** Distance between a block and the edge it is aligned to when its offset is 0. */
const EDGE_X_MM = 8;
const EDGE_Y_MM = 4;

export interface PlacedPort {
  /** Stable key inside the model; survives renaming and moving of the block. */
  key: string;
  pairKey: string | null;
  blockId: string;
  name: string;
  /** Number as printed on the device. */
  number: number;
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
  speedMbps: number | null;
  poeWatts: number | null;
}

export type LayoutIssue =
  | { code: 'outside_face'; key: string }
  | { code: 'overlap'; keys: [string, string] }
  | { code: 'numbering_needs_two_rows'; key: string };

export interface ModelLayout {
  ports: PlacedPort[];
  issues: LayoutIssue[];
}

export function faceHeightMm(def: Pick<DeviceModelDefinition, 'uHeight'>): number {
  return Math.max(def.uHeight, 1) * U_MM;
}

export function opposite(face: Face): Face {
  return face === 'front' ? 'rear' : 'front';
}

function align(mode: 'start' | 'middle' | 'end', total: number, size: number, edge: number): number {
  if (mode === 'start') return edge;
  if (mode === 'end') return total - edge - size;
  return (total - size) / 2;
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

function layoutBlock(def: DeviceModelDefinition, block: PortBlock): PlacedPort[] {
  const spec = PORT_SPECS[block.portType];
  const pitchX = block.pitchXMm ?? spec.pitchXMm;
  const pitchY = block.pitchYMm ?? spec.pitchYMm;
  const cols = Math.ceil(block.count / block.rows);
  const colsPerCluster = block.clusterSize ? Math.max(1, Math.round(block.clusterSize / block.rows)) : cols;
  const gaps = Math.ceil(cols / colsPerCluster) - 1;
  const width = (cols - 1) * pitchX + spec.wMm + gaps * block.clusterGapMm;
  const height = (block.rows - 1) * pitchY + spec.hMm;
  const alignX = ({ left: 'start', center: 'middle', right: 'end' } as const)[block.alignX];
  const alignY = ({ top: 'start', middle: 'middle', bottom: 'end' } as const)[block.alignY];
  const x0 = align(alignX, def.widthMm, width, EDGE_X_MM) + block.offsetXMm + spec.wMm / 2;
  const y0 = align(alignY, faceHeightMm(def), height, EDGE_Y_MM) + block.offsetYMm + spec.hMm / 2;

  const out: PlacedPort[] = [];
  for (let row = 0; row < block.rows; row++) {
    for (let col = 0; col < cols; col++) {
      const number = portNumber(block, row, col, cols);
      if (number >= block.startNumber + block.count) continue;
      const key = `${block.id}:${number}`;
      const name = block.namePattern.replaceAll('{n}', String(number));
      const xMm = x0 + col * pitchX + Math.floor(col / colsPerCluster) * block.clusterGapMm;
      const yMm = y0 + row * pitchY;
      const passthrough = block.passthroughTo !== undefined;
      out.push({
        key,
        pairKey: passthrough ? `${key}:back` : null,
        blockId: block.id,
        name,
        number,
        face: block.face,
        portType: block.portType,
        function: passthrough ? 'passthrough' : (block.function ?? spec.defaultFunction),
        xMm,
        yMm,
        wMm: spec.wMm,
        hMm: spec.hMm,
        row,
        flipped: block.rows > 1 && row === block.rows - 1,
        speedMbps: block.speedMbps ?? null,
        poeWatts: block.poeWatts ?? null,
      });
      if (block.passthroughTo) {
        const back = PORT_SPECS[block.passthroughTo];
        out.push({
          key: `${key}:back`,
          pairKey: key,
          blockId: block.id,
          name,
          number,
          face: opposite(block.face),
          portType: block.passthroughTo,
          function: 'passthrough',
          // Mirrored, so the back of port 1 really is behind port 1.
          xMm: def.widthMm - xMm,
          yMm,
          wMm: back.wMm,
          hMm: back.hMm,
          row,
          flipped: false,
          speedMbps: null,
          poeWatts: null,
        });
      }
    }
  }
  return out;
}

function layoutInlets(def: DeviceModelDefinition): PlacedPort[] {
  return def.power.inlets.map((portType, i) => {
    const spec = PORT_SPECS[portType];
    return {
      key: `power:${i + 1}`,
      pairKey: null,
      blockId: 'power',
      name: def.power.inlets.length > 1 ? `PSU ${i + 1}` : 'PSU',
      number: i + 1,
      face: 'rear',
      portType,
      function: 'power_in',
      xMm: def.widthMm - 14 - spec.wMm / 2 - i * (spec.pitchXMm + 6),
      yMm: faceHeightMm(def) / 2,
      wMm: spec.wMm,
      hMm: spec.hMm,
      row: 0,
      flipped: false,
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

function centred(key: string, face: Face, x: number, y: number, w: number, h: number): Box {
  return { key, face, left: x - w / 2, right: x + w / 2, top: y - h / 2, bottom: y + h / 2 };
}

function findIssues(def: DeviceModelDefinition, ports: PlacedPort[]): LayoutIssue[] {
  const issues: LayoutIssue[] = [];
  for (const block of def.blocks) {
    if (block.numbering !== 'sequential' && block.rows !== 2) {
      issues.push({ code: 'numbering_needs_two_rows', key: block.id });
    }
  }
  const height = faceHeightMm(def);
  const boxes: Box[] = [
    ...ports.map((p) => centred(p.key, p.face, p.xMm, p.yMm, p.wMm, p.hMm)),
    ...def.elements.map((e, i) =>
      centred(`element:${i}`, e.face, e.xMm + e.wMm / 2, e.yMm + e.hMm / 2, e.wMm, e.hMm),
    ),
    ...def.moduleBays.map((b) => centred(b.id, b.face, b.xMm + b.wMm / 2, b.yMm + b.hMm / 2, b.wMm, b.hMm)),
  ];
  const slack = 0.01;
  for (const b of boxes) {
    if (b.left < -slack || b.top < -slack || b.right > def.widthMm + slack || b.bottom > height + slack) {
      issues.push({ code: 'outside_face', key: b.key });
    }
  }
  const sorted = boxes.toSorted((a, b) => a.left - b.left);
  for (const [i, a] of sorted.entries()) {
    for (const b of sorted.slice(i + 1)) {
      if (b.left >= a.right - slack) break;
      if (a.face === b.face && a.top < b.bottom - slack && b.top < a.bottom - slack) {
        issues.push({ code: 'overlap', keys: [a.key, b.key] });
      }
    }
  }
  return issues;
}

/** Turns port blocks into individual ports with a position. */
export function layoutModel(def: DeviceModelDefinition): ModelLayout {
  const ports = [...def.blocks.flatMap((b) => layoutBlock(def, b)), ...layoutInlets(def)];
  return { ports, issues: findIssues(def, ports) };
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

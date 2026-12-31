import { cachedLayout, facePoint, labelSpot, U_MM } from '@rackplanner/core';
import type { DeviceModelDefinition, Face, Rack } from '@rackplanner/schema';
import * as THREE from 'three';
import type { FaceLabel, RackScene } from './build.ts';

const FONT = '"IBM Plex Sans", sans-serif';
const PX_PER_MM = 4;
/** Every graphics card can handle textures of this size; an upright power strip would need more. */
const MAX_TEXTURE_PX = 4096;

/** Labels are drawn once the font is there, otherwise the first scene would use a fallback font. */
export async function loadLabelFonts(): Promise<void> {
  await Promise.allSettled([
    document.fonts.load(`500 16px ${FONT}`),
    document.fonts.load(`600 16px ${FONT}`),
  ]);
}

function canvasTexture(width: number, height: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) draw(ctx);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

export function isDark(hex: string): boolean {
  const n = Number.parseInt(hex.slice(1), 16);
  return 0.3 * (n >> 16) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255) < 110;
}

interface Quad {
  centre: { x: number; y: number; z: number };
  out: 1 | -1;
  w: number;
  h: number;
  uv: [u0: number, v0: number, u1: number, v1: number];
}

function quadsMesh(quads: readonly Quad[], texture: THREE.Texture): THREE.Mesh {
  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  for (const { centre, out, w, h, uv: rect } of quads) {
    const base = position.length / 3;
    const z = centre.z + out * 0.3;
    for (const [sx, sy] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const) {
      position.push(centre.x + (out * sx * w) / 2, centre.y + (sy * h) / 2, z);
      uv.push(sx < 0 ? rect[0] : rect[2], sy < 0 ? rect[1] : rect[3]);
    }
    index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    toneMapped: false,
  });
  return new THREE.Mesh(geometry, material);
}

function drawPortNumbers(
  ctx: CanvasRenderingContext2D,
  model: DeviceModelDefinition,
  face: Face,
  scale: number,
): void {
  ctx.scale(scale, scale);
  ctx.fillStyle = isDark(model.color) ? '#d5dae0' : '#2a2f36';
  ctx.textBaseline = 'middle';
  ctx.font = `500 3.2px ${FONT}`;
  for (const port of cachedLayout(model).ports) {
    if (port.face !== face || port.function === 'power_in') continue;
    const { xMm, yMm, anchor } = labelSpot(model, port);
    ctx.textAlign = anchor === 'end' ? 'right' : 'center';
    ctx.fillText(port.label, xMm, yMm);
  }
}

const modelKeys = new WeakMap<DeviceModelDefinition, string>();
function keyOf(model: DeviceModelDefinition): string {
  let key = modelKeys.get(model);
  if (!key) {
    const { blocks, color, widthMm, uHeight, heightMm, moduleBays, power } = model;
    key = JSON.stringify([blocks, color, widthMm, uHeight, heightMm, moduleBays, power.inlets]);
    modelKeys.set(model, key);
  }
  return key;
}

/** One texture with port numbers per kind of device, however often it occurs. */
function portNumberMeshes(scene: RackScene): THREE.Mesh[] {
  const groups = Map.groupBy(
    scene.labels.filter((l) =>
      cachedLayout(l.model).ports.some((p) => p.face === l.face && p.function !== 'power_in'),
    ),
    (l) => `${l.face}|${keyOf(l.model)}`,
  );
  return [...groups.values()].map((labels) => {
    const { model, face, pose } = labels[0] as FaceLabel;
    const scale = Math.min(PX_PER_MM, MAX_TEXTURE_PX / Math.max(pose.widthMm, pose.heightMm));
    const texture = canvasTexture(
      Math.round(pose.widthMm * scale),
      Math.round(pose.heightMm * scale),
      (ctx) => drawPortNumbers(ctx, model, face, scale),
    );
    const quads = labels.map(({ pose: p }): Quad => {
      const centre = facePoint(p, face, p.widthMm / 2, p.heightMm / 2);
      return {
        centre: { ...centre, x: centre.x + scene.x },
        out: centre.out,
        w: p.widthMm,
        h: p.heightMm,
        uv: [0, 0, 1, 1],
      };
    });
    return quadsMesh(quads, texture);
  });
}

const CELL = { w: 320, h: 32, columns: 4 };
const NAME_MM = { w: 60, h: 6 };

/** Device names, all in one texture. */
function nameMesh(scene: RackScene): THREE.Mesh | null {
  const { labels } = scene;
  if (!labels.some((l) => l.name)) return null;
  const rows = Math.ceil(labels.length / CELL.columns);
  const [width, height] = [CELL.w * CELL.columns, CELL.h * rows];
  const cell = (i: number) => [(i % CELL.columns) * CELL.w, Math.floor(i / CELL.columns) * CELL.h] as const;
  const texture = canvasTexture(width, height, (ctx) => {
    ctx.font = `600 25px ${FONT}`;
    ctx.textBaseline = 'middle';
    for (const [i, label] of labels.entries()) {
      const [x, y] = cell(i);
      ctx.fillStyle = isDark(label.model.color) ? '#f1f3f5' : '#14181d';
      const room = (CELL.w * Math.min(NAME_MM.w, label.pose.widthMm - 8)) / NAME_MM.w;
      ctx.fillText(label.name, x + 2, y + CELL.h / 2, room - 4);
    }
  });
  const quads = labels.map((label, i): Quad => {
    const w = Math.min(NAME_MM.w, label.pose.widthMm - 8);
    const centre = facePoint(label.pose, label.face, 4 + w / 2, 4.6);
    const [x, y] = cell(i);
    return {
      centre: { ...centre, x: centre.x + scene.x },
      out: centre.out,
      w,
      h: NAME_MM.h,
      uv: [x / width, 1 - (y + CELL.h) / height, (x + (CELL.w * w) / NAME_MM.w) / width, 1 - y / height],
    };
  });
  return quadsMesh(quads, texture);
}

/** U numbers on all four rails and the rack name on both sides of the top. */
function rackMeshes(rack: Rack, x: number): THREE.Mesh[] {
  const size = 48;
  const numbers = canvasTexture(size * 8, size * 7, (ctx) => {
    ctx.fillStyle = '#c3c9d1';
    ctx.font = `500 34px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let n = 1; n <= rack.heightU; n++) {
      ctx.fillText(String(n), (((n - 1) % 8) + 0.5) * size, (Math.floor((n - 1) / 8) + 0.55) * size);
    }
  });
  const quads: Quad[] = [];
  for (let u = 1; u <= rack.heightU; u++) {
    const n = (rack.numbering === 'top_down' ? rack.heightU - u + 1 : u) - 1;
    const [cx, cy] = [n % 8, Math.floor(n / 8)];
    for (const [z, out] of [
      [0, 1],
      [-rack.railDistanceMm, -1],
    ] as const) {
      for (const sx of [-1, 1]) {
        quads.push({
          centre: { x: x + sx * 254, y: (u - 0.5) * U_MM, z },
          out,
          w: 15,
          h: 15,
          uv: [cx / 8, 1 - (cy + 1) / 7, (cx + 1) / 8, 1 - cy / 7],
        });
      }
    }
  }
  const name = canvasTexture(1024, 96, (ctx) => {
    ctx.fillStyle = '#ffffff';
    ctx.font = `600 78px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(rack.name, 512, 52, 1000);
  });
  const top = rack.heightU * U_MM + 25;
  const front = rack.frontRailToDoorMm ?? 40;
  const rear = -rack.railDistanceMm - (rack.rearRailToDoorMm ?? 40);
  const plates = (
    [
      [front, 1],
      [rear, -1],
    ] as const
  ).map(([z, out]): Quad => ({ centre: { x, y: top, z }, out, w: 280, h: 26, uv: [0, 0, 1, 1] }));
  return [quadsMesh(quads, numbers), quadsMesh(plates, name)];
}

export interface TextLayers {
  /** Always visible. */
  rack: THREE.Mesh[];
  /** Only useful from close by. */
  detail: THREE.Mesh[];
}

export function createText(scene: RackScene): TextLayers {
  const names = nameMesh(scene);
  return {
    rack: scene.rack ? rackMeshes(scene.rack, scene.x) : [],
    detail: [...portNumberMeshes(scene), ...(names ? [names] : [])],
  };
}

import type { Vec3 } from '@rackplanner/core';
import type { Part } from '@rackplanner/library';
import * as THREE from 'three';
import type { DrawnCable } from './build.ts';
import { STATE } from './materials.ts';

/** Merges the shapes of a part into one geometry, without the faces nobody can see. */
export function partGeometry(part: Part): THREE.BufferGeometry {
  const position: number[] = [];
  const normal: number[] = [];
  const color: number[] = [];
  const tint: number[] = [];
  const metal: number[] = [];
  const index: number[] = [];
  const tone = new THREE.Color();
  for (const shape of part) {
    const [a, b, depth] = shape.size;
    const source =
      shape.shape === 'box'
        ? new THREE.BoxGeometry(a, b, depth)
        : new THREE.CylinderGeometry(a / 2, b / 2, depth, shape.sides ?? 12).rotateX(Math.PI / 2);
    const base = position.length / 3;
    const p = source.getAttribute('position');
    const n = source.getAttribute('normal');
    tone.set(shape.color);
    for (let i = 0; i < p.count; i++) {
      position.push(p.getX(i) + shape.at[0], p.getY(i) + shape.at[1], p.getZ(i) + shape.at[2]);
      normal.push(n.getX(i), n.getY(i), n.getZ(i));
      color.push(tone.r, tone.g, tone.b);
      tint.push(shape.tint ?? 0);
      metal.push(shape.metal ? 0.65 : 0);
    }
    const faces = source.getIndex();
    if (faces) {
      for (let i = 0; i < faces.count; i += 3) {
        // The side that rests on the device looks straight back.
        const facing = n.getZ(faces.getX(i));
        if (facing < -0.99 || (shape.flat && facing < 0.99)) continue;
        index.push(base + faces.getX(i), base + faces.getX(i + 1), base + faces.getX(i + 2));
      }
    }
    source.dispose();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('aColor', new THREE.Float32BufferAttribute(color, 3));
  geometry.setAttribute('aTint', new THREE.Float32BufferAttribute(tint, 1));
  geometry.setAttribute('aMetal', new THREE.Float32BufferAttribute(metal, 1));
  geometry.setIndex(index);
  return geometry;
}

/** Unit cube whose colour comes entirely from the instance. */
export function boxGeometry(metal: boolean): THREE.BufferGeometry {
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  geometry.deleteAttribute('uv');
  const count = geometry.getAttribute('position').count;
  geometry.setAttribute('aColor', new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute('aTint', new THREE.Float32BufferAttribute(new Float32Array(count).fill(1), 1));
  geometry.setAttribute(
    'aMetal',
    new THREE.Float32BufferAttribute(new Float32Array(count).fill(metal ? 0.45 : 0), 1),
  );
  return geometry;
}

const LOOKUP_WIDTH = 64;

export interface Tube {
  /** Position in the lookup texture. */
  index: number;
  points: readonly Vec3[];
  radius: number;
}

/** Many cables as one mesh of tubes. */
export function tubeGeometry(tubes: readonly Tube[], sides: number): THREE.BufferGeometry {
  const rings = tubes.reduce((sum, t) => sum + t.points.length, 0);
  const position = new Float32Array(rings * sides * 3);
  const normal = new Float32Array(rings * sides * 3);
  const info = new Float32Array(rings * sides * 2);
  const index = new Uint32Array((rings - tubes.length) * sides * 6);
  let v = 0;
  let f = 0;

  const tangent = new THREE.Vector3();
  const side = new THREE.Vector3();
  const up = new THREE.Vector3();
  const previous = new THREE.Vector3();
  const turn = new THREE.Quaternion();

  for (const { index: tubeIndex, points, radius } of tubes) {
    for (const [i, p] of points.entries()) {
      const before = points[Math.max(0, i - 1)] as Vec3;
      const after = points[Math.min(points.length - 1, i + 1)] as Vec3;
      tangent.set(after.x - before.x, after.y - before.y, after.z - before.z).normalize();
      if (i === 0) {
        side.set(Math.abs(tangent.y) < 0.9 ? 0 : 1, Math.abs(tangent.y) < 0.9 ? 1 : 0, 0);
        side.addScaledVector(tangent, -side.dot(tangent)).normalize();
      } else {
        // Carry the frame along the cable, so the tube does not twist in corners.
        side.applyQuaternion(turn.setFromUnitVectors(previous, tangent));
        side.addScaledVector(tangent, -side.dot(tangent)).normalize();
      }
      previous.copy(tangent);
      up.crossVectors(tangent, side);
      const ring = v / 3;
      for (let s = 0; s < sides; s++) {
        const angle = (s / sides) * Math.PI * 2;
        const c = Math.cos(angle);
        const d = Math.sin(angle);
        const nx = side.x * c + up.x * d;
        const ny = side.y * c + up.y * d;
        const nz = side.z * c + up.z * d;
        normal[v] = nx;
        normal[v + 1] = ny;
        normal[v + 2] = nz;
        position[v] = p.x + nx * radius;
        position[v + 1] = p.y + ny * radius;
        position[v + 2] = p.z + nz * radius;
        info[(v / 3) * 2] = tubeIndex;
        info[(v / 3) * 2 + 1] = radius;
        v += 3;
        if (i < points.length - 1) {
          const next = (s + 1) % sides;
          index[f++] = ring + s;
          index[f++] = ring + next;
          index[f++] = ring + s + sides;
          index[f++] = ring + next;
          index[f++] = ring + next + sides;
          index[f++] = ring + s + sides;
        }
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geometry.setAttribute('aCable', new THREE.BufferAttribute(info, 2));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  return geometry;
}

/** One texel per cable: colour in rgb, state in alpha. */
export function cableLookup(cables: readonly DrawnCable[]): THREE.DataTexture {
  const height = Math.max(1, Math.ceil(cables.length / LOOKUP_WIDTH));
  const data = new Uint8Array(LOOKUP_WIDTH * height * 4);
  for (const [i, cable] of cables.entries()) {
    const value = Number.parseInt(cable.color.slice(1), 16);
    data.set([value >> 16, (value >> 8) & 255, value & 255, 0], i * 4);
  }
  const texture = new THREE.DataTexture(data, LOOKUP_WIDTH, height, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export function setCableStates(
  texture: THREE.DataTexture,
  cables: readonly DrawnCable[],
  highlighted: ReadonlySet<string> | null,
): void {
  const data = texture.image.data as Uint8Array;
  for (const [i, cable] of cables.entries()) {
    const state = !highlighted
      ? STATE.normal
      : highlighted.has(cable.cableId)
        ? STATE.highlighted
        : STATE.dimmed;
    data[i * 4 + 3] = Math.round((state / 2) * 255);
  }
  texture.needsUpdate = true;
}

import type { Vec3 } from '@rackplanner/core';
import type { DrawnCable, PickBox, SceneData } from './build.ts';

/**
 * Own ray tests instead of testing against the triangles: far fewer comparisons, and thin cables
 * and small ports can get a margin so they are easy to hit.
 */
export interface Ray {
  origin: Vec3;
  /** Unit length. */
  direction: Vec3;
}

export type Pick = { kind: 'port' | 'cable' | 'device'; id: string; distance: number };

const CABLE_MARGIN_MM = 2.5;

/** Distance along the ray to the box, or Infinity when it misses. */
export function hitBox(ray: Ray, min: Vec3, max: Vec3): number {
  let near = 0;
  let far = Number.POSITIVE_INFINITY;
  for (const axis of ['x', 'y', 'z'] as const) {
    const o = ray.origin[axis];
    const d = ray.direction[axis];
    if (Math.abs(d) < 1e-9) {
      if (o < min[axis] || o > max[axis]) return Number.POSITIVE_INFINITY;
      continue;
    }
    const a = (min[axis] - o) / d;
    const b = (max[axis] - o) / d;
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
    if (near > far) return Number.POSITIVE_INFINITY;
  }
  return near;
}

/** Distance along the ray to a cylinder around the segment, or Infinity. */
export function hitSegment(ray: Ray, a: Vec3, b: Vec3, radius: number): number {
  const { origin: o, direction: d } = ray;
  const ux = b.x - a.x;
  const uy = b.y - a.y;
  const uz = b.z - a.z;
  const wx = o.x - a.x;
  const wy = o.y - a.y;
  const wz = o.z - a.z;
  const uu = ux * ux + uy * uy + uz * uz;
  const ud = ux * d.x + uy * d.y + uz * d.z;
  const uw = ux * wx + uy * wy + uz * wz;
  const dw = d.x * wx + d.y * wy + d.z * wz;
  const denominator = uu - ud * ud;
  // Closest point on the segment, clamped to its ends; then the closest point on the ray to that.
  let s = denominator > 1e-6 ? (uw * -1 + ud * dw) / denominator : 0;
  s = Math.min(1, Math.max(0, s));
  const t = Math.max(0, s * ud - dw);
  const dx = wx + t * d.x - s * ux;
  const dy = wy + t * d.y - s * uy;
  const dz = wz + t * d.z - s * uz;
  return dx * dx + dy * dy + dz * dz <= radius * radius ? Math.max(0, t - radius) : Number.POSITIVE_INFINITY;
}

export interface CableBounds {
  cable: DrawnCable;
  min: Vec3;
  max: Vec3;
}

export function cableBounds(cables: readonly DrawnCable[]): CableBounds[] {
  return cables.map((cable) => {
    const min = { x: Infinity, y: Infinity, z: Infinity };
    const max = { x: -Infinity, y: -Infinity, z: -Infinity };
    const r = cable.radius + CABLE_MARGIN_MM;
    for (const p of cable.points) {
      for (const axis of ['x', 'y', 'z'] as const) {
        min[axis] = Math.min(min[axis], p[axis] - r);
        max[axis] = Math.max(max[axis], p[axis] + r);
      }
    }
    return { cable, min, max };
  });
}

function nearestBox(ray: Ray, boxes: readonly PickBox[]): { box: PickBox; distance: number } | null {
  let best: { box: PickBox; distance: number } | null = null;
  for (const box of boxes) {
    const distance = hitBox(ray, box.min, box.max);
    if (distance < (best?.distance ?? Number.POSITIVE_INFINITY)) best = { box, distance };
  }
  return best;
}

/** What the user points at. Devices hide what is behind them, just like on screen. */
export function pick(ray: Ray, scene: SceneData, bounds: readonly CableBounds[]): Pick | null {
  let best: Pick | null = null;
  const offer = (candidate: Pick) => {
    if (!best || candidate.distance < best.distance) best = candidate;
  };
  const body = nearestBox(ray, scene.pickBodies);
  if (body?.box.deviceId) offer({ kind: 'device', id: body.box.deviceId, distance: body.distance });
  const port = nearestBox(ray, scene.pickPorts);
  if (port?.box.portId) offer({ kind: 'port', id: port.box.portId, distance: port.distance });
  for (const { cable, min, max } of bounds) {
    if (hitBox(ray, min, max) === Number.POSITIVE_INFINITY) continue;
    for (let i = 1; i < cable.points.length; i++) {
      const a = cable.points[i - 1] as Vec3;
      const b = cable.points[i] as Vec3;
      const distance = hitSegment(ray, a, b, cable.radius + CABLE_MARGIN_MM);
      if (distance < Number.POSITIVE_INFINITY) offer({ kind: 'cable', id: cable.cableId, distance });
    }
  }
  return best;
}

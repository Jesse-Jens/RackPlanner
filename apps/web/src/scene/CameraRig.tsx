import { U_MM, type Vec3 } from '@rackplanner/core';
import type { Face } from '@rackplanner/schema';
import { useFrame, useThree } from '@react-three/fiber';
import CameraControls from 'camera-controls';
import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { type Highlight, useStore } from '../store.ts';
import type { SceneData } from './build.ts';

CameraControls.install({ THREE });

/** A little to the side, so the depth of the rack is visible in the standard views. */
const SIDE_ANGLE = 0.34;
const TILT = 0.07;

export interface Bounds {
  min: Vec3;
  max: Vec3;
}

function highlightBounds(data: SceneData, highlight: Highlight | null): Bounds | null {
  if (!highlight) return null;
  const points: Vec3[] = [...highlight.portIds].flatMap((id) => data.portCentres.get(id) ?? []);
  for (const cable of data.cables) if (highlight.cableIds.has(cable.cableId)) points.push(...cable.points);
  for (const body of data.pickBodies) {
    if (body.deviceId && highlight.deviceIds.has(body.deviceId)) points.push(body.min, body.max);
  }
  if (points.length === 0) return null;
  const box = new THREE.Box3().setFromPoints(points.map((p) => new THREE.Vector3(p.x, p.y, p.z)));
  return box.expandByScalar(40);
}

/** One rack of the row, or the whole row when it is not in this scene. */
function rackBounds(data: SceneData, rackId: string | null): Bounds {
  const { min, max } = data.bounds;
  const scene = data.racks.find((r) => r.rack?.id === rackId);
  if (!scene?.rack) return data.bounds;
  const half = scene.rack.widthMm / 2;
  return {
    min: { ...min, x: scene.x - half },
    max: { ...max, x: scene.x + half, y: scene.rack.heightU * U_MM + 120 },
  };
}

/** For a scene of its own, next to the open drawing: which side to show, and what to look at. */
export interface CameraFocus {
  side: Face;
  /** Null: the whole row. A new object moves the camera again. */
  items: Highlight | null;
}

export function CameraRig({ data, focus }: { data: SceneData; focus?: CameraFocus }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const element = useThree((s) => s.gl.domElement);
  const invalidate = useThree((s) => s.invalidate);
  const controls = useRef<CameraControls | null>(null);
  const storeSide = useStore((s) => s.side);
  const side = focus?.side ?? storeSide;
  const own = focus !== undefined;
  const request = useStore((s) => s.camera);
  const latest = useRef(data);
  latest.current = data;
  const sideNow = useRef(side);
  sideNow.current = side;

  useEffect(() => {
    const c = new CameraControls(camera, element);
    c.smoothTime = 0.22;
    c.draggingSmoothTime = 0.05;
    c.minDistance = 120;
    c.maxDistance = 16_000;
    c.minPolarAngle = 0.12;
    c.maxPolarAngle = Math.PI * 0.6;
    c.dollyToCursor = true;
    const wake = () => invalidate();
    c.addEventListener('control', wake);
    c.addEventListener('update', wake);
    controls.current = c;
    return () => {
      controls.current = null;
      c.dispose();
    };
  }, [camera, element, invalidate]);

  // Another row of racks: start with all of it in view.
  const row = data.racks.map((r) => r.rack?.id).join();
  // biome-ignore lint/correctness/useExhaustiveDependencies: only for another row, not for every change in it
  useEffect(() => {
    if (!controls.current) return;
    look(controls.current, camera, latest.current.bounds, angleFor(sideNow.current), false);
    invalidate();
  }, [row, camera, invalidate]);

  const firstSide = useRef(side);
  useEffect(() => {
    if (firstSide.current === side || !controls.current) return;
    firstSide.current = side;
    look(controls.current, camera, latest.current.bounds, angleFor(side), true);
    invalidate();
  }, [side, camera, invalidate]);

  useEffect(() => {
    const c = controls.current;
    if (!focus || !c) return;
    const { bounds } = latest.current;
    look(c, camera, highlightBounds(latest.current, focus.items) ?? bounds, angleFor(focus.side), true);
    invalidate();
  }, [focus, camera, invalidate]);

  useEffect(() => {
    const c = controls.current;
    // A scene of its own leaves the request to the view of the drawing, which may open next.
    if (!request || !c || own) return;
    const { highlight, rackId, side: current } = useStore.getState();
    const { portCentres } = latest.current;
    const row = latest.current.bounds;
    const bounds = rackBounds(latest.current, rackId);
    if (request.view === 'fit') look(c, camera, bounds, angleFor(current), true);
    if (request.view === 'row') look(c, camera, row, angleFor(current), true);
    if (request.view === 'side') look(c, camera, bounds, Math.PI / 2, true);
    if (request.view === 'selection') {
      look(c, camera, highlightBounds(latest.current, highlight) ?? bounds, angleFor(current), true);
    }
    if (request.view === 'port') {
      const port = portCentres.get(request.portId);
      if (port) {
        const box = {
          min: { x: port.x - 70, y: port.y - 45, z: port.z },
          max: { x: port.x + 70, y: port.y + 45, z: port.z },
        };
        look(c, camera, box, port.out === 1 ? -0.25 : Math.PI - 0.25, true, 0.18);
      }
    }
    invalidate();
    // Otherwise it would be carried out again when the 3D view is opened the next time.
    useStore.setState({ camera: null });
  }, [request, own, camera, invalidate]);

  useFrame((_, delta) => {
    // After standing still the clock has run on; a long step would skip the whole movement.
    if (controls.current?.update(Math.min(delta, 1 / 30))) invalidate();
  });
  return null;
}

export const angleFor = (side: 'front' | 'rear') => (side === 'front' ? -SIDE_ANGLE : Math.PI - SIDE_ANGLE);

export function look(
  controls: CameraControls,
  camera: THREE.PerspectiveCamera,
  { min, max }: Bounds,
  azimuth: number,
  animate: boolean,
  tilt = TILT,
): void {
  const [cx, cy, cz] = [(min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2];
  const half = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const across =
    Math.abs(Math.cos(azimuth)) * (max.x - min.x) + Math.abs(Math.sin(azimuth)) * (max.z - min.z);
  const towards =
    Math.abs(Math.cos(azimuth)) * (max.z - min.z) + Math.abs(Math.sin(azimuth)) * (max.x - min.x);
  const distance =
    Math.max((max.y - min.y) / 2 / half, across / 2 / (half * camera.aspect)) * 1.06 + towards / 2;
  const flat = Math.cos(tilt) * distance;
  const smooth = animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  controls.normalizeRotations();
  void controls.setLookAt(
    cx + Math.sin(azimuth) * flat,
    cy + Math.sin(tilt) * distance,
    cz + Math.cos(azimuth) * flat,
    cx,
    cy,
    cz,
    smooth,
  );
}

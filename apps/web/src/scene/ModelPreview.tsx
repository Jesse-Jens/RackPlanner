import type { DeviceModelDefinition } from '@rackplanner/schema';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import CameraControls from 'camera-controls';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useTranslate } from '../store.ts';
import { buildModelScene, type SceneData } from './build.ts';
import { angleFor, type Bounds, look } from './CameraRig.tsx';
import { CANVAS_OPTIONS, hasWebgl, Lighting, useSceneGraph } from './RackView.tsx';
import { loadLabelFonts } from './text.ts';

/** One device in 3D that can be turned around, for the library and the model builder. */
export function ModelPreview({ model, side }: { model: DeviceModelDefinition; side: 'front' | 'rear' }) {
  const t = useTranslate();
  const [supported] = useState(hasWebgl);
  const [fontsReady, setFontsReady] = useState(false);
  useEffect(() => {
    void loadLabelFonts().then(() => setFontsReady(true));
  }, []);
  // Typing and dragging stay smooth; the 3D view follows a moment later.
  const settled = useDeferredValue(model);
  const data = useMemo(() => buildModelScene(settled), [settled]);
  if (!supported) return <p className="empty-state">{t('noWebgl')}</p>;
  return (
    <div className="scene">
      {fontsReady && (
        <Canvas frameloop="demand" dpr={[1, 1.5]} {...CANVAS_OPTIONS}>
          <Lighting />
          <Device data={data} />
          <Turntable bounds={data.bounds} side={side} />
        </Canvas>
      )}
    </div>
  );
}

function Device({ data }: { data: SceneData }) {
  const graph = useSceneGraph(data);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    if (graph) invalidate();
  }, [graph, invalidate]);
  return graph && <primitive object={graph.group} />;
}

function Turntable({ bounds, side }: { bounds: Bounds; side: 'front' | 'rear' }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const element = useThree((s) => s.gl.domElement);
  const invalidate = useThree((s) => s.invalidate);
  const controls = useRef<CameraControls | null>(null);
  const latest = useRef(bounds);
  latest.current = bounds;
  useEffect(() => {
    const c = new CameraControls(camera, element);
    c.minDistance = 80;
    c.maxDistance = 8000;
    c.dollyToCursor = true;
    c.addEventListener('control', () => invalidate());
    controls.current = c;
    return () => {
      controls.current = null;
      c.dispose();
    };
  }, [camera, element, invalidate]);
  // Another size of device or another side; not for every port that moves.
  const size = new THREE.Box3(
    new THREE.Vector3().copy(bounds.min),
    new THREE.Vector3().copy(bounds.max),
  ).getSize(new THREE.Vector3());
  const key = `${size.x}|${size.y}|${size.z}|${side}`;
  const shown = useRef('');
  useEffect(() => {
    if (!controls.current) return;
    look(controls.current, camera, latest.current, angleFor(side), shown.current !== '', 0.42);
    shown.current = key;
    invalidate();
  }, [key, side, camera, invalidate]);
  useFrame((_, delta) => {
    if (controls.current?.update(Math.min(delta, 1 / 30))) invalidate();
  });
  return null;
}

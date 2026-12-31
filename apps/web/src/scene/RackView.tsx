import type { NetworkIndex } from '@rackplanner/core';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { type Highlight, useStore, useTranslate } from '../store.ts';
import { buildScene, type SceneData } from './build.ts';
import { CameraRig } from './CameraRig.tsx';
import { SceneGraph } from './graph.ts';
import { cableBounds, type Pick, pick } from './picking.ts';
import { SceneLabels } from './SceneLabels.tsx';
import { loadLabelFonts } from './text.ts';

export const FOV = 30;

/** Shared with the benchmark, so that it measures the same thing users see. */
export const CANVAS_OPTIONS = {
  camera: { fov: FOV, near: 25, far: 40_000 },
  gl: { antialias: true, powerPreference: 'high-performance' },
  flat: true,
} as const;

export function hasWebgl(): boolean {
  try {
    const context = document.createElement('canvas').getContext('webgl2');
    context?.getExtension('WEBGL_lose_context')?.loseContext();
    return context !== null;
  } catch {
    return false;
  }
}

/** Reflections and light. Generated on the spot, so nothing has to be downloaded. */
export function Lighting() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  useEffect(() => {
    const generator = new THREE.PMREMGenerator(gl);
    const room = new RoomEnvironment();
    const target = generator.fromScene(room, 0.04);
    scene.environment = target.texture;
    scene.environmentIntensity = 0.5;
    room.dispose();
    generator.dispose();
    return () => {
      scene.environment = null;
      target.dispose();
    };
  }, [gl, scene]);
  return (
    <>
      <directionalLight position={[1800, 3200, 4200]} intensity={0.85} />
      <directionalLight position={[-1800, 2600, -4600]} intensity={0.75} />
    </>
  );
}

export function Floor({ data }: { data: SceneData }) {
  const { min, max } = data.bounds;
  const texture = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const shadow = ctx.createRadialGradient(64, 64, 18, 64, 64, 64);
      shadow.addColorStop(0, 'rgba(20, 24, 29, 0.34)');
      shadow.addColorStop(0.55, 'rgba(20, 24, 29, 0.14)');
      shadow.addColorStop(1, 'rgba(20, 24, 29, 0)');
      ctx.fillStyle = shadow;
      ctx.fillRect(0, 0, 128, 128);
    }
    return new THREE.CanvasTexture(canvas);
  }, []);
  useEffect(() => () => texture.dispose(), [texture]);
  return (
    <mesh
      rotation-x={-Math.PI / 2}
      position={[(min.x + max.x) / 2, -82, (min.z + max.z) / 2]}
      scale={[(max.x - min.x) * 1.7, (max.z - min.z) * 1.9, 1]}
    >
      <planeGeometry />
      <meshBasicMaterial map={texture} transparent depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

export function useSceneGraph(data: SceneData): SceneGraph | null {
  const [graph, setGraph] = useState<SceneGraph | null>(null);
  useEffect(() => {
    const next = new SceneGraph(data);
    setGraph(next);
    return () => {
      setGraph(null);
      next.dispose();
    };
  }, [data]);
  return graph;
}

/**
 * Shows the racks and keeps highlighting and level of detail up to date. `onVisible` is called for
 * the first frame of every new scene. What stands out is the selection, unless something else is given.
 */
export function Racks(props: {
  data: SceneData;
  onVisible?: () => void;
  highlight?: Highlight | null;
  mark?: string;
}) {
  const { data, onVisible, mark } = props;
  const graph = useSceneGraph(data);
  const selected = useStore((s) => s.highlight);
  const highlight = props.highlight === undefined ? selected : props.highlight;
  const invalidate = useThree((s) => s.invalidate);
  const seen = useRef<SceneGraph | null>(null);

  useEffect(() => {
    graph?.setHighlight(highlight, mark);
    invalidate();
  }, [graph, highlight, mark, invalidate]);

  useFrame(({ camera, gl }) => {
    if (!graph) return;
    const focal = gl.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(FOV / 2)));
    graph.updateDetail(camera.position, focal);
    if (seen.current === graph) return;
    seen.current = graph;
    onVisible?.();
  });
  return graph && <primitive object={graph.group} />;
}

const CLICK_SLOP_PX = 5;

/** Turns pointer positions into ports, cables and devices. */
export function Pointer(props: {
  data: SceneData;
  onPick: (hit: Pick | null) => void;
  onHover?: (hit: Pick | null) => void;
}) {
  const { data, onPick, onHover } = props;
  const camera = useThree((s) => s.camera);
  const element = useThree((s) => s.gl.domElement);

  useEffect(() => {
    const bounds = cableBounds(data.cables);
    const caster = new THREE.Raycaster();
    const at = (event: PointerEvent): Pick | null => {
      const rect = element.getBoundingClientRect();
      const x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      const y = 1 - ((event.clientY - rect.top) / rect.height) * 2;
      caster.setFromCamera(new THREE.Vector2(x, y), camera);
      return pick(caster.ray, data, bounds);
    };
    let down: { x: number; y: number } | null = null;
    let queued = 0;
    const onDown = (event: PointerEvent) => {
      down = event.isPrimary && event.button === 0 ? { x: event.clientX, y: event.clientY } : null;
    };
    const onUp = (event: PointerEvent) => {
      if (!down || Math.hypot(event.clientX - down.x, event.clientY - down.y) > CLICK_SLOP_PX) return;
      down = null;
      onPick(at(event));
    };
    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse' || event.buttons !== 0) return;
      cancelAnimationFrame(queued);
      queued = requestAnimationFrame(() => {
        const hit = at(event);
        element.style.cursor = hit ? 'pointer' : 'grab';
        onHover?.(hit);
      });
    };
    const onLeave = () => {
      cancelAnimationFrame(queued);
      onHover?.(null);
    };
    element.addEventListener('pointerdown', onDown);
    element.addEventListener('pointerup', onUp);
    element.addEventListener('pointermove', onMove);
    element.addEventListener('pointerleave', onLeave);
    return () => {
      cancelAnimationFrame(queued);
      element.removeEventListener('pointerdown', onDown);
      element.removeEventListener('pointerup', onUp);
      element.removeEventListener('pointermove', onMove);
      element.removeEventListener('pointerleave', onLeave);
    };
  }, [camera, element, data, onPick, onHover]);
  return null;
}

const selectHit = (hit: Pick | null) => useStore.getState().select(hit && { kind: hit.kind, id: hit.id });
const hoverHit = (hit: Pick | null) => useStore.getState().setHover(hit && { kind: hit.kind, id: hit.id });

/** Lets browser tests find a port on the screen. Not part of production builds. */
export function TestHook({ data }: { data: SceneData }) {
  const camera = useThree((s) => s.camera);
  const element = useThree((s) => s.gl.domElement);
  useEffect(() => {
    Object.assign(window, {
      __locatePort(portId: string) {
        const p = data.portCentres.get(portId);
        if (!p) return null;
        const v = new THREE.Vector3(p.x, p.y, p.z + p.out * 15).project(camera);
        const rect = element.getBoundingClientRect();
        return { x: rect.left + ((v.x + 1) / 2) * rect.width, y: rect.top + ((1 - v.y) / 2) * rect.height };
      },
    });
  }, [camera, element, data]);
  return null;
}

/** The canvas with light, a floor and a layer for labels, or a message when there is nothing to show. */
export function SceneBox(props: {
  data: SceneData | null;
  /** Shown instead of the canvas when there is no data. Without it the canvas is just not there yet. */
  missing?: string;
  children: (parts: { layer: RefObject<HTMLDivElement | null>; onVisible: () => void }) => ReactNode;
}) {
  const { data, missing, children } = props;
  const t = useTranslate();
  const [supported] = useState(hasWebgl);
  const [fontsReady, setFontsReady] = useState(false);
  const [visible, setVisible] = useState(false);
  const layer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    void loadLabelFonts().then(() => setFontsReady(true));
  }, []);
  if (!supported) return <p className="empty-state">{t('noWebgl')}</p>;
  if (!data && missing) return <p className="empty-state">{missing}</p>;
  return (
    <div className="scene" data-visible={visible}>
      {data && fontsReady && (
        <Canvas frameloop="demand" dpr={[1, 1.5]} {...CANVAS_OPTIONS}>
          <Lighting />
          <Floor data={data} />
          {children({ layer, onVisible: () => setVisible(true) })}
        </Canvas>
      )}
      <div className="scene-labels" ref={layer} aria-hidden="true" />
    </div>
  );
}

/** The scene of the row in which this rack stands. */
export function useRowScene(net: NetworkIndex | null, rackId: string | null): SceneData | null {
  return useMemo(() => {
    const rack = net?.racks.get(rackId ?? '');
    if (!net || !rack) return null;
    return buildScene(
      net,
      [...net.racks.values()].filter((r) => r.rowId === rack.rowId),
    );
  }, [net, rackId]);
}

export function RackView() {
  const net = useStore((s) => s.net);
  const rackId = useStore((s) => s.rackId);
  const data = useRowScene(net, rackId);
  return (
    <SceneBox data={data}>
      {({ layer, onVisible }) =>
        data && (
          <>
            <Racks data={data} onVisible={onVisible} />
            <CameraRig data={data} />
            <Pointer data={data} onPick={selectHit} onHover={hoverHit} />
            <SceneLabels data={data} layer={layer} />
            {import.meta.env.DEV && <TestHook data={data} />}
          </>
        )
      }
    </SceneBox>
  );
}

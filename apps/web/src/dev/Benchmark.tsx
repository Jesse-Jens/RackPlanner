import { indexNetwork } from '@rackplanner/core';
import { addAfterEffect, Canvas, useFrame } from '@react-three/fiber';
import { type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { api } from '../api.ts';
import { drawingUrl, navigate } from '../router.ts';
import { buildScene, type SceneData } from '../scene/build.ts';
import { CANVAS_OPTIONS, Floor, hasWebgl, Lighting, Racks } from '../scene/RackView.tsx';
import { loadLabelFonts } from '../scene/text.ts';
import { useStore } from '../store.ts';
import { Workspace } from '../workspace/Workspace.tsx';
import { BENCHMARK, benchmarkDossier } from './benchmark-data.ts';
import {
  type BenchmarkResult,
  checks,
  finishDrawing,
  framesPerSecond,
  gpuName,
  isSoftware,
  type MemorySample,
  type PassResult,
  percentile,
} from './measure.ts';

const WARM_UP_MS = 1000;
/** Even, so the last sample shows the same racks as the first. */
const SWITCHES = 10;
const FRAMES_PER_SWITCH = 3;
const CLICKS = 30;

/**
 * Short runs on a small canvas exist for the automatic test only, where the processor does the drawing. The
 * result says how many frames were measured and how large they were.
 */
const isQuick = new URLSearchParams(window.location.search).has('quick');
const [WIDTH, HEIGHT] = isQuick ? [960, 540] : [1920, 1080];
const TURN_MS = isQuick ? 1000 : 8000;

type SceneResult = Pick<BenchmarkResult, 'gpu' | 'firstRenderMs' | 'passes' | 'memory'>;

const PASSES = [
  { name: 'hele rij in beeld', distance: 4600, height: 0.5, heightAbove: 500 },
  { name: 'dichtbij de poorten', distance: 1650, height: 0.75, heightAbove: 120 },
];

/** Turns the camera around the row and records how long every frame takes. */
function Probe(props: {
  data: SceneData;
  startedAt: number;
  onTurned: (part: Omit<SceneResult, 'memory'>) => void;
  onSwitch: () => void;
  onMemory: (memory: BenchmarkResult['memory']) => void;
  measuringMemory: boolean;
  /** The scene that is really on screen; it follows a change of `data` a little later. */
  drawn: RefObject<SceneData | null>;
}) {
  const { data, startedAt, onTurned, onSwitch, onMemory, measuringMemory, drawn } = props;
  const run = useRef({ pass: 0, since: 0, last: 0, times: [] as number[], results: [] as PassResult[] });
  const first = useRef<number | null>(null);
  const memory = useRef({ frames: 0, samples: [] as MemorySample[] });
  const frames = useRef(0);

  useFrame(({ camera, gl }) => {
    const now = performance.now();
    const context = gl.getContext() as WebGL2RenderingContext;
    frames.current++;
    // The first frame has been drawn when the second one starts.
    if (first.current === null && frames.current > 1 && gl.info.render.triangles > 100) {
      finishDrawing(context);
      first.current = performance.now() - startedAt;
    }

    if (measuringMemory) {
      const m = memory.current;
      // Look at the whole row, so everything in it is really on the graphics card.
      const { min, max } = data.bounds;
      camera.position.set((min.x + max.x) / 2, data.heightMm / 2, 5200);
      camera.lookAt((min.x + max.x) / 2, data.heightMm / 2, 0);
      if (drawn.current !== data) return;
      if (++m.frames < FRAMES_PER_SWITCH) return;
      m.frames = 0;
      drawn.current = null;
      const { geometries, textures } = gl.info.memory;
      m.samples.push({ geometries, textures, programs: gl.info.programs?.length ?? 0 });
      // The first round trip does not count: its scene was also seen from close by.
      const before = m.samples[2];
      const after = m.samples[2 + SWITCHES];
      if (before && after) onMemory({ switches: SWITCHES, before, after });
      else onSwitch();
      return;
    }

    const r = run.current;
    const pass = PASSES[r.pass];
    if (!pass || first.current === null) return;
    if (r.since === 0) r.since = now;
    const elapsed = now - r.since;
    if (elapsed > WARM_UP_MS && r.last > 0) r.times.push(now - r.last);
    r.last = now;

    const angle = (elapsed / TURN_MS) * Math.PI * 2;
    const { min, max } = data.bounds;
    const centre = new THREE.Vector3((min.x + max.x) / 2, data.heightMm * pass.height, (min.z + max.z) / 2);
    camera.position.set(
      centre.x + Math.sin(angle) * pass.distance,
      centre.y + pass.heightAbove,
      centre.z + Math.cos(angle) * pass.distance,
    );
    camera.lookAt(centre);

    if (elapsed < WARM_UP_MS + TURN_MS) return;
    r.results.push({
      name: pass.name,
      frames: r.times.length,
      ...framesPerSecond(r.times),
      drawCalls: gl.info.render.calls,
      triangles: gl.info.render.triangles,
    });
    Object.assign(r, { pass: r.pass + 1, since: 0, last: 0, times: [] });
    if (r.pass === PASSES.length) {
      onTurned({ gpu: gpuName(context), firstRenderMs: first.current, passes: r.results });
    }
  });
  return null;
}

/** Rotation speed, first picture and memory, on a canvas of a fixed size. */
function SceneStage({ onDone }: { onDone: (result: SceneResult) => void }) {
  const [startedAt] = useState(() => performance.now());
  const [fontsReady, setFontsReady] = useState(false);
  const [turned, setTurned] = useState<Omit<SceneResult, 'memory'> | null>(null);
  const [cycle, setCycle] = useState(0);
  const drawn = useRef<SceneData | null>(null);
  const net = useStore((s) => s.net);
  const scenes = useMemo(() => {
    if (!net) return [];
    const racks = [...net.racks.values()];
    return [buildScene(net, racks), buildScene(net, racks.slice(0, 1))];
  }, [net]);
  useEffect(() => {
    void loadLabelFonts().then(() => setFontsReady(true));
  }, []);
  const data = scenes[cycle % 2];
  if (!data || !fontsReady) return null;
  return (
    <div style={{ width: WIDTH, height: HEIGHT }}>
      <Canvas frameloop="always" dpr={1} {...CANVAS_OPTIONS}>
        <Lighting />
        <Floor data={data} />
        <Racks
          data={data}
          onVisible={() => {
            drawn.current = data;
          }}
        />
        <Probe
          drawn={drawn}
          data={data}
          startedAt={startedAt}
          onTurned={setTurned}
          measuringMemory={turned !== null}
          onSwitch={() => setCycle((c) => c + 1)}
          onMemory={(memory) => turned && onDone({ ...turned, memory })}
        />
      </Canvas>
    </div>
  );
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until<T>(find: () => T | null | undefined | false, timeoutMs = 60_000): Promise<T> {
  const end = performance.now() + timeoutMs;
  for (;;) {
    const found = find();
    if (found) return found;
    if (performance.now() > end) throw new Error('De meting duurde te lang.');
    await pause(50);
  }
}

/** Resolves after the frame that shows the change has been drawn and handed to the screen. */
function nextDrawnFrame(gl: WebGL2RenderingContext): Promise<number> {
  return new Promise((resolve) => {
    const stop = addAfterEffect(() => {
      stop();
      finishDrawing(gl);
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.close();
        resolve(performance.now());
      };
      channel.port2.postMessage(null);
    });
  });
}

/** Clicks on ports in the complete app, so the 2D view and the details panel count as well. */
async function measureSelection(): Promise<BenchmarkResult['selection']> {
  const canvas = await until(() =>
    document.querySelector<HTMLCanvasElement>('.scene[data-visible="true"] canvas'),
  );
  const gl = canvas.getContext('webgl2');
  const { net, rackId } = useStore.getState();
  if (!gl || !net) throw new Error('Geen 3D-weergave gevonden.');
  await pause(500);
  const panes = (net.devicesByRack.get(rackId ?? '') ?? []).filter((d) => d.model.category === 'patch_panel');
  const ports = panes.flatMap((d) =>
    (net.portsByOwner.get(d.id) ?? []).filter((p) => !p.modelKey.endsWith(':back')),
  );
  const times: number[] = [];
  const preparation: number[] = [];
  for (let i = 0; i < CLICKS; i++) {
    const port = ports[(i * 37) % ports.length];
    const at = port && window.__locatePort?.(port.id);
    if (!at) continue;
    const init = {
      bubbles: true,
      isPrimary: true,
      button: 0,
      pointerId: 1,
      pointerType: 'mouse',
      clientX: at.x,
      clientY: at.y,
    };
    const before = useStore.getState().selection;
    canvas.dispatchEvent(new PointerEvent('pointerdown', init));
    const start = performance.now();
    const drawn = nextDrawnFrame(gl);
    canvas.dispatchEvent(new PointerEvent('pointerup', init));
    // React updates in a microtask that was queued by the click.
    await null;
    const handled = performance.now();
    const frame = await Promise.race([drawn, pause(5000).then(() => null)]);
    if (frame !== null && useStore.getState().selection !== before) {
      times.push(frame - start);
      preparation.push(handled - start);
    }
    await pause(80);
  }
  return {
    count: times.length,
    preparationMs: percentile(preparation, 0.5),
    medianMs: percentile(times, 0.5),
    p95Ms: percentile(times, 0.95),
    worstMs: Math.max(...times),
  };
}

function AppStage({ onDone }: { onDone: (selection: BenchmarkResult['selection'] | Error) => void }) {
  const latest = useRef(onDone);
  latest.current = onDone;
  const { net, dossier } = useStore();
  useEffect(() => {
    navigate('/dev/benchmark?view=rack', { replace: true });
    measureSelection().then(
      (result) => latest.current(result),
      (error: Error) => latest.current(error),
    );
  }, []);
  return (
    <div className="app" style={{ width: WIDTH, height: HEIGHT }}>
      {net && dossier && <Workspace net={net} dossier={dossier} />}
    </div>
  );
}

/** Opens the normal app from nothing and waits for the first 3D picture. */
function LoadStage({ onDone }: { onDone: (ms: number | null) => void }) {
  const [startedAt] = useState(() => performance.now());
  const frame = useRef<HTMLIFrameElement>(null);
  const [url, setUrl] = useState<string>();
  const latest = useRef(onDone);
  latest.current = onDone;
  useEffect(() => {
    void api.customers().then((result) => {
      const demo = result.ok ? result.data.toSorted((a, b) => b.devices - a.devices)[0] : undefined;
      const drawing = demo?.drawings[0];
      if (demo && drawing) setUrl(`${drawingUrl(demo.id, drawing.id)}?view=rack`);
      else latest.current(null);
    });
    until(() => frame.current?.contentDocument?.querySelector('.scene[data-visible="true"]'), 20_000).then(
      () => latest.current(performance.now() - startedAt),
      () => latest.current(null),
    );
  }, [startedAt]);
  return <iframe ref={frame} src={url} title="RackPlanner" width={WIDTH} height={HEIGHT} />;
}

function Report({ result }: { result: BenchmarkResult }) {
  const [copied, setCopied] = useState(false);
  const text = JSON.stringify(result, null, 2);
  return (
    <>
      {result.software && (
        <p className="issue issue--warning">
          Deze browser tekent zonder grafische kaart ({result.gpu}). De snelheid zegt dan niets over een
          gewone laptop.
        </p>
      )}
      <table>
        <thead>
          <tr>
            <th scope="col">Meting</th>
            <th scope="col">Resultaat</th>
            <th scope="col">Doel</th>
            <th scope="col">Gehaald</th>
          </tr>
        </thead>
        <tbody>
          {checks(result).map((check) => (
            <tr key={check.label}>
              <td>{check.label}</td>
              <td>{check.value}</td>
              <td>{check.target}</td>
              <td>{check.met ? 'ja' : 'nee'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        <button
          type="button"
          className="primary"
          onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true))}
        >
          {copied ? 'Gekopieerd' : 'Kopieer het resultaat'}
        </button>
      </p>
      <pre data-testid="benchmark-result">{text}</pre>
    </>
  );
}

type Stage = 'ready' | 'load' | 'scene' | 'app' | 'done';

/** Only available in development mode, at /dev/benchmark. */
export function Benchmark() {
  const [stage, setStage] = useState<Stage>('ready');
  const [problem, setProblem] = useState('');
  const [result, setResult] = useState<BenchmarkResult | null>(null);
  const parts = useRef<{ loadDemoMs: number | null; scene: SceneResult | null }>({
    loadDemoMs: null,
    scene: null,
  });

  const startScene = (loadDemoMs: number | null) => {
    parts.current.loadDemoMs = loadDemoMs;
    const dossier = benchmarkDossier();
    const net = indexNetwork(dossier);
    useStore.setState({ dossier, net, rackId: dossier.racks[1]?.id ?? null, status: 'ready' });
    setStage('scene');
  };

  const finish = (selection: BenchmarkResult['selection'] | Error) => {
    const { scene, loadDemoMs } = parts.current;
    const { dossier } = useStore.getState();
    setStage('done');
    if (selection instanceof Error || !scene || !dossier) {
      setProblem(selection instanceof Error ? selection.message : 'De meting is niet compleet.');
      return;
    }
    setResult({
      measuredAt: new Date().toISOString(),
      gpu: scene.gpu,
      software: isSoftware(scene.gpu),
      browser: navigator.userAgent,
      screen: `${window.screen.width}x${window.screen.height} @ ${window.devicePixelRatio}`,
      scene: {
        racks: dossier.racks.length,
        devices: dossier.devices.length,
        cables: dossier.cables.length,
        ports: dossier.ports.length,
        canvas: `${WIDTH}x${HEIGHT}`,
      },
      loadDemoMs,
      firstRenderMs: scene.firstRenderMs,
      passes: scene.passes,
      selection,
      memory: scene.memory,
    });
  };

  if (stage === 'load') return <LoadStage onDone={startScene} />;
  if (stage === 'scene') {
    return (
      <SceneStage
        onDone={(scene) => {
          parts.current.scene = scene;
          setStage('app');
        }}
      />
    );
  }
  if (stage === 'app') return <AppStage onDone={finish} />;
  return (
    <main className="benchmark" data-stage={stage}>
      <h1>Benchmark</h1>
      <p>
        {BENCHMARK.racks} racks van {BENCHMARK.heightU}U, {BENCHMARK.devices} apparaten en {BENCHMARK.cables}{' '}
        kabels, getekend op {WIDTH} bij {HEIGHT} pixels.
      </p>
      {stage === 'ready' && (
        <>
          <p>
            De meting duurt ongeveer een halve minuut. Laat dit tabblad vooraan staan, raak de muis niet aan
            en sluit de laptop aan op netstroom.
          </p>
          {hasWebgl() ? (
            <p>
              <button type="button" className="primary" onClick={() => setStage('load')}>
                Start de meting
              </button>
            </p>
          ) : (
            <p className="issue issue--error">Deze browser kan geen 3D tonen.</p>
          )}
        </>
      )}
      {problem && <p className="issue issue--error">{problem}</p>}
      {result && <Report result={result} />}
    </main>
  );
}

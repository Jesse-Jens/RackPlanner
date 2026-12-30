export interface PassResult {
  name: string;
  frames: number;
  averageFps: number;
  /** Frames per second during the slowest one percent of the frames. */
  lowFps: number;
  drawCalls: number;
  triangles: number;
}

export interface MemorySample {
  geometries: number;
  textures: number;
  programs: number;
}

export interface BenchmarkResult {
  measuredAt: string;
  gpu: string;
  software: boolean;
  browser: string;
  screen: string;
  scene: { racks: number; devices: number; cables: number; ports: number; canvas: string };
  loadDemoMs: number | null;
  firstRenderMs: number;
  passes: PassResult[];
  selection: {
    count: number;
    /** Part of the time spent on calculating and updating, before anything is drawn. */
    preparationMs: number;
    medianMs: number;
    p95Ms: number;
    worstMs: number;
  };
  memory: { switches: number; before: MemorySample; after: MemorySample };
}

export const TARGETS = { fps: 45, selectMs: 100, firstRenderMs: 3000 } as const;

export function percentile(values: readonly number[], p: number): number {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))] ?? Number.NaN;
}

/** Summary of the time between frames, in milliseconds. */
export function framesPerSecond(times: readonly number[]): { averageFps: number; lowFps: number } {
  const total = times.reduce((sum, t) => sum + t, 0);
  return { averageFps: (times.length / total) * 1000, lowFps: 1000 / percentile(times, 0.99) };
}

/** Waits until the graphics card has really finished: reading a pixel back cannot be postponed. */
export function finishDrawing(gl: WebGL2RenderingContext): void {
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
}

export function gpuName(gl: WebGL2RenderingContext): string {
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
}

export const isSoftware = (gpu: string) => /swiftshader|llvmpipe|software|basic render/i.test(gpu);

export interface Check {
  label: string;
  value: string;
  target: string;
  met: boolean;
}

/** Compares a result with the targets from chapter 18. */
export function checks(result: BenchmarkResult): Check[] {
  const ms = (value: number) => `${Math.round(value)} ms`;
  const { selection, memory } = result;
  const sameMemory =
    memory.after.geometries <= memory.before.geometries && memory.after.textures <= memory.before.textures;
  return [
    ...result.passes.map((pass) => ({
      label: `Draaien, ${pass.name}`,
      value: `${pass.averageFps.toFixed(0)} fps gemiddeld, ${pass.lowFps.toFixed(0)} fps in de traagste 1%`,
      target: `minimaal ${TARGETS.fps} fps`,
      met: pass.averageFps >= TARGETS.fps,
    })),
    {
      label: 'Selecteren in de volledige app',
      value: `${ms(selection.medianMs)} (mediaan), ${ms(selection.p95Ms)} (95%), waarvan ${ms(selection.preparationMs)} rekenwerk`,
      target: `binnen ${TARGETS.selectMs} ms`,
      met: selection.p95Ms <= TARGETS.selectMs,
    },
    {
      label: 'Eerste beeld van deze drie racks',
      value: ms(result.firstRenderMs),
      target: `binnen ${TARGETS.firstRenderMs} ms`,
      met: result.firstRenderMs <= TARGETS.firstRenderMs,
    },
    {
      label: 'Demorack openen, met laden',
      value: result.loadDemoMs === null ? 'niet gemeten, draait de server?' : ms(result.loadDemoMs),
      target: `binnen ${TARGETS.firstRenderMs} ms`,
      met: result.loadDemoMs !== null && result.loadDemoMs <= TARGETS.firstRenderMs,
    },
    {
      label: `Geheugen na ${memory.switches} keer wisselen`,
      value: `${memory.before.geometries} naar ${memory.after.geometries} geometrieën, ${memory.before.textures} naar ${memory.after.textures} texturen`,
      target: 'geen toename',
      met: sameMemory,
    },
  ];
}

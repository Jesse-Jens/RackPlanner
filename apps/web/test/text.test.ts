import { describe, expect, it } from 'vitest';
import { type BenchmarkResult, checks, framesPerSecond, isSoftware, percentile } from '../src/dev/measure.ts';
import { formatLength, MESSAGES, type MessageKey, translator } from '../src/i18n.ts';

describe('translations', () => {
  const keys = Object.keys(MESSAGES.nl) as MessageKey[];
  const holes = (text: string) => (text.match(/\{\w+\}/g) ?? []).toSorted();

  it('exist in both languages with the same values to fill in', () => {
    for (const key of keys) {
      expect(MESSAGES.en[key].trim(), key).not.toBe('');
      expect(holes(MESSAGES.en[key]), key).toEqual(holes(MESSAGES.nl[key]));
    }
  });

  it('fill in values and format lengths per language', () => {
    expect(translator('nl')('freeDepth', { mm: 415 })).toBe('Vrije diepte: 415 mm');
    expect(translator('en')('freeDepth', { mm: 415 })).toBe('Free depth: 415 mm');
    expect(formatLength(1500, 'nl')).toBe('1,5 m');
    expect(formatLength(1500, 'en')).toBe('1.5 m');
  });
});

describe('benchmark numbers', () => {
  it('summarises frame times', () => {
    const times = [...Array(99).fill(10), 100];
    expect(framesPerSecond(times).averageFps).toBeCloseTo((100 / 1090) * 1000, 5);
    expect(framesPerSecond([...times, 100]).lowFps).toBe(10);
    expect(percentile([5, 1, 3], 0.5)).toBe(3);
    expect(percentile([5, 1, 3], 1)).toBe(5);
  });

  it('recognises drawing without a graphics card', () => {
    expect(isSoftware('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))')).toBe(true);
    expect(isSoftware('ANGLE (Intel, Intel(R) UHD Graphics 620, OpenGL)')).toBe(false);
  });

  it('only calls a target met when it is', () => {
    const sample = { geometries: 40, textures: 10, programs: 4 };
    const pass = { name: 'p', frames: 400, averageFps: 60, lowFps: 40, drawCalls: 1, triangles: 1 };
    const good: BenchmarkResult = {
      measuredAt: '',
      gpu: '',
      software: false,
      browser: '',
      screen: '',
      scene: { racks: 3, devices: 120, cables: 1500, ports: 1, canvas: '' },
      loadDemoMs: 900,
      firstRenderMs: 800,
      passes: [pass],
      selection: { count: 30, preparationMs: 10, medianMs: 30, p95Ms: 60, worstMs: 90 },
      memory: { switches: 10, before: sample, after: sample },
    };
    expect(checks(good).every((c) => c.met)).toBe(true);
    const bad: BenchmarkResult = {
      ...good,
      loadDemoMs: null,
      firstRenderMs: 3001,
      passes: [{ ...pass, averageFps: 44 }],
      selection: { ...good.selection, p95Ms: 101 },
      memory: { ...good.memory, after: { ...sample, geometries: 41 } },
    };
    expect(checks(bad).some((c) => c.met)).toBe(false);
  });
});

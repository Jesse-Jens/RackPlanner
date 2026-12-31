import { DossierBuilder, indexNetwork, type RackLink, sequentialIds } from '@rackplanner/core';
import { templateById } from '@rackplanner/library';
import { describe, expect, it } from 'vitest';
import { layoutMap } from '../src/views/map-layout.ts';

const textOf = (link: RackLink) => `${link.cables.length} kabels`;
type Box = { x: number; y: number; w: number; h: number };
const apart = (a: Box, b: Box) =>
  a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
const pairs = <T>(list: readonly T[]) =>
  list.flatMap((a, i) => list.slice(i + 1).map((b) => [a, b] as const));

/** Several rooms with a row of racks each, every rack connected to every other. */
function campus(rooms: number, racksPerRoom: number) {
  const b = new DossierBuilder(sequentialIds('m'), { name: 'Voorbeeld', shortCode: 'VB' });
  const site = b.site('Vestiging');
  const switches = Array.from({ length: rooms }, (_, r) => {
    const row = b.row(b.room(site, `Ruimte ${r + 1}`), 'Rij');
    return Array.from({ length: racksPerRoom }, (_, i) => {
      const rack = b.rack(row, { name: `R${r + 1}-${i + 1}`, heightU: i % 2 ? 12 : 42 });
      return b.device(rack, `S${r}${i}`, templateById('tpl-switch-48-4'), 1);
    });
  }).flat();
  const next = new Map(switches.map((s) => [s.id, 1]));
  const free = (s: (typeof switches)[0]) => {
    const n = next.get(s.id) ?? 1;
    next.set(s.id, n + 1);
    return b.port(s, `copper:${n}`);
  };
  for (const [x, y] of pairs(switches)) b.cable('cat6a', free(x), free(y));
  return b.dossier;
}

describe('layoutMap', () => {
  it.each([
    [1, 2],
    [3, 2],
    [4, 3],
  ])('keeps everything in %i rooms with %i racks apart', (rooms, racks) => {
    const dossier = campus(rooms, racks);
    const map = layoutMap(indexNetwork(dossier), dossier, textOf);
    const [site] = map.sites;
    expect(map.links).toHaveLength((rooms * racks * (rooms * racks - 1)) / 2);
    for (const [a, b] of pairs(site?.rooms ?? [])) expect(apart(a, b)).toBe(true);
    for (const [a, b] of pairs(map.links.map((l) => l.label))) expect(apart(a, b)).toBe(true);
    for (const { x, w } of site?.rooms ?? []) expect(x + w).toBeLessThanOrEqual(map.w);
  });

  it('stands racks of different heights on the same floor', () => {
    const dossier = campus(1, 2);
    const map = layoutMap(indexNetwork(dossier), dossier, textOf);
    const racks = map.sites[0]?.rooms[0]?.rows[0]?.racks ?? [];
    expect(new Set(racks.map((r) => r.y + r.h)).size).toBe(1);
  });

  it('also draws a customer without racks', () => {
    const b = new DossierBuilder(sequentialIds('m'), { name: 'Leeg', shortCode: 'L' });
    b.room(b.site('Vestiging'), 'Kantoor');
    const map = layoutMap(indexNetwork(b.dossier), b.dossier, textOf);
    expect(map.sites[0]?.rooms).toHaveLength(1);
    expect(map.links).toEqual([]);
  });
});

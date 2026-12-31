import {
  applyChanges,
  compareDrawings,
  copyDossier,
  Edit,
  indexNetwork,
  sequentialIds,
} from '@rackplanner/core';
import type { Dossier } from '@rackplanner/schema';
import { translator } from '@rackplanner/text';
import { describe, expect, it } from 'vitest';
import { extension, logistics } from '../../server/src/demo/index.ts';
import { differenceText } from '../src/differences.ts';
import { comparedLabels, comparedScene, DIFFERENCE_COLORS, litBy, spotOf } from '../src/scene/compare.ts';

const now = logistics();
const plan = compareDrawings(now, extension(now));
const { before, after, differences } = plan;
const find = (type: string, name: string) => {
  const found = differences.find((d) => {
    if (d.type !== type) return false;
    const { net } = d.status === 'removed' ? before : after;
    return net.devices.get(d.id)?.name === name || net.cables.get(d.id)?.label === name;
  });
  if (!found) throw new Error(`No difference for ${name}`);
  return found;
};
const rowOf = ({ net }: typeof before, name: string) => {
  const rack = [...net.racks.values()].find((r) => r.name === name);
  return [...net.racks.values()].filter((r) => r.rowId === rack?.rowId);
};

describe('comparison in 3D', () => {
  it('colours what is different and leaves the rest', () => {
    const data = comparedScene(after.net, rowOf(after, 'SR-02'), differences);
    const plain = comparedScene(after.net, rowOf(after, 'SR-02'), []);
    const front = (scene: typeof data, id: string) =>
      scene.racks.flatMap((r) => r.boxes).findLast((b) => b.deviceId === id)?.color;
    expect(front(data, find('devices', 'SW6').id)).toBe(DIFFERENCE_COLORS.added);
    expect(front(data, find('devices', 'SRV1').id)).toBe(DIFFERENCE_COLORS.moved);
    const same = after.dossier.devices.find((d) => d.name === 'SW3')?.id ?? '';
    expect(front(data, same)).toBe(front(plain, same));
    const cable = find('cables', 'U-007').id;
    expect(data.cables.find((c) => c.cableId === cable)?.color).toBe(DIFFERENCE_COLORS.added);
    // The plugs of a cable get the colour of the cable.
    const plugs = data.racks.flatMap((r) => [...r.near.values()].flatMap((g) => g.items));
    expect(plugs.filter((p) => p.cableId === cable).map((p) => p.color)).toEqual([
      DIFFERENCE_COLORS.added,
      DIFFERENCE_COLORS.added,
    ]);
  });

  it('knows where to look for a difference, on the right side of the rack', () => {
    expect(spotOf(after.net, find('devices', 'UPS3'))?.side).toBe('rear');
    expect(spotOf(after.net, find('devices', 'SW6'))?.side).toBe('front');
    expect(spotOf(before.net, find('devices', 'SW6'))).toBeNull();
    const cable = spotOf(after.net, find('cables', 'P-201'));
    expect(cable?.side).toBe('front');
    expect(cable?.items.portIds.size).toBe(2);
    // Between a wall outlet and a desk there is no rack.
    expect(spotOf(after.net, find('cables', 'A-201'))).toBeNull();
  });

  it('labels devices with a sign, or the ends of the chosen cable', () => {
    const data = comparedScene(after.net, rowOf(after, 'SR-02'), differences);
    const texts = (chosen: Parameters<typeof comparedLabels>[3]) =>
      comparedLabels(after.net, data, differences, chosen, 'front').map((l) => l.text);
    expect(texts(null).toSorted()).toEqual(['+ PP4', '+ SW6', '+ UPS3', '↔ SRV1']);
    expect(texts(find('cables', 'P-201'))).toEqual(['+ SW6 · Port 1', '+ PP4 · Port 1']);
    expect(litBy(after.net, differences).cableIds.has(find('cables', 'P-201').id)).toBe(true);
  });
});

describe('differences in words', () => {
  const t = translator('nl');
  const text = (type: string, name: string) => differenceText(plan, find(type, name), t, 'nl');

  it('says where something came from and where it went', () => {
    expect(text('devices', 'SRV1').lines).toEqual([
      'SR-02, U20, voorste stijlen → SR-02, U28, voorste stijlen',
    ]);
    expect(text('devices', 'SW6').lines).toEqual(['SR-02, U36, voorste stijlen', 'Switch 24x RJ45, 4x SFP+']);
  });

  it('does not write two equal values when only the modules differ', () => {
    const newId = sequentialIds('x');
    const copy = copyDossier(now, { ...now.drawing, id: 'copy', kind: 'design' }, newId);
    const [device] = copy.devices;
    const edit = new Edit(copy, indexNetwork(copy), newId);
    edit.update('devices', device?.id ?? '', {
      model: { ...(device?.model as Dossier['devices'][number]['model']), notes: 'x' } as never,
    });
    const changed = compareDrawings(now, applyChanges(copy, edit.changes).dossier);
    const [only] = changed.differences;
    if (!only) throw new Error('No difference');
    expect(differenceText(changed, only, t, 'nl').lines).toContain('model: modules of poorten gewijzigd');
  });
});

import type { Dossier } from '@rackplanner/schema';
import { describe, expect, it } from 'vitest';
import {
  applyCommand,
  checkDossier,
  compareDrawings,
  copyDossier,
  Edit,
  indexNetwork,
  judgeFindings,
  listMaterials,
  reviewDesign,
  revisionsFor,
  sequentialIds,
} from '../src/index.ts';
import { builder, model, panelModel, switchModel } from './fixtures.ts';

const eight = model({ ...switchModel, model: 'Switch 8' });
const panel8 = model({ ...panelModel, model: 'Panel 8' });

function network() {
  const { b, rack } = builder();
  const vlan = b.vlan(20, 'Kantoor', 'users', '#2f6fd0', '198.51.100.0/24');
  const sw = b.device(rack, 'SW1', eight, 10);
  const panel = b.device(rack, 'PP1', panel8, 11);
  const patch = b.cable('cat6', b.port(sw, 'copper:1'), b.port(panel, 'copper:1'), {
    label: 'P-1',
    lengthMm: 500,
    lengthSource: 'calculated',
  });
  b.configure(b.port(sw, 'copper:1'), { adminState: 'on', mode: 'trunk', allowedVlanIds: [vlan.id] });
  b.transceiver(b.port(sw, 'sfp:1'), 'sr', 'lc-duplex', 10_000);
  return { b, dossier: b.dossier, rack, sw, panel, patch };
}

const newId = sequentialIds('n');
const design = (from: Dossier, id = 'design') =>
  copyDossier(
    from,
    { ...from.drawing, id, name: 'Uitbreiding', kind: 'design', basedOnId: from.drawing.id },
    newId,
  );
function change(dossier: Dossier, step: (edit: Edit) => void): Dossier {
  const net = indexNetwork(dossier);
  const edit = new Edit(dossier, net, newId);
  step(edit);
  const { changes } = edit;
  const result = applyCommand(dossier, { changes, revisions: revisionsFor(dossier, changes) }, net);
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result.dossier;
}
const named = (dossier: Dossier, name: string) => dossier.devices.find((d) => d.name === name)?.id ?? '';
const portOf = (dossier: Dossier, name: string, key: string) =>
  dossier.ports.find((p) => p.deviceId === named(dossier, name) && p.modelKey === key)?.id ?? '';
const brief = (from: Dossier, to: Dossier) =>
  compareDrawings(from, to).differences.map((d) => [d.type, d.status, d.fields.map((f) => f.field)]);

describe('a design copy', () => {
  it('is the same network with ids of its own, that remembers every origin', () => {
    const { dossier, sw } = network();
    const copy = design(dossier);
    expect(copy.drawing).toMatchObject({ id: 'design', kind: 'design', basedOnId: dossier.drawing.id });
    expect(copy.devices.map((d) => d.originId)).toEqual(dossier.devices.map((d) => d.id));
    const own = new Set(JSON.stringify(dossier).match(/"t-\d+"/g));
    const kept = JSON.stringify({ ...copy, customer: null, drawing: null }).replaceAll(
      /"(originId|customerId)":"[^"]+"/g,
      '',
    );
    expect((kept.match(/"t-\d+"/g) ?? []).filter((id) => own.has(id))).toEqual([]);
    expect(brief(dossier, copy)).toEqual([]);
    // A copy of a copy still goes back to the very first record.
    const second = design(copy, 'second');
    expect(second.devices.find((d) => d.name === 'SW1')?.originId).toBe(sw.id);
    expect(brief(dossier, second)).toEqual([]);
  });

  it('keeps decisions about findings', () => {
    const { b, dossier, rack, sw } = network();
    // Two switches with the same address.
    b.device(rack, 'SW2', eight, 20, {
      managementIp: '192.0.2.5',
    });
    Object.assign(sw, { managementIp: '192.0.2.5' });
    const decided = change(dossier, (e) => {
      const findings = checkDossier(indexNetwork(dossier), dossier);
      for (const { key } of findings) e.accept(key, 'Besproken', 'Test', new Set(findings.map((f) => f.key)));
    });
    const open = (d: Dossier) =>
      judgeFindings(checkDossier(indexNetwork(d), d), d).filter((f) => !f.acceptance);
    expect(checkDossier(indexNetwork(dossier), dossier).length).toBeGreaterThan(3);
    expect(open(decided)).toEqual([]);
    expect(open(design(decided))).toEqual([]);
  });

  it('plans cables that are new or go somewhere else', () => {
    const { dossier } = network();
    const copy = design(dossier);
    const changed = change(copy, (e) => {
      const end = copy.cableEnds.find((x) => x.side === 'A');
      e.update('cableEnds', end?.id ?? '', { portId: portOf(copy, 'SW1', 'copper:5') });
      e.connect(portOf(copy, 'SW1', 'copper:2'), portOf(copy, 'PP1', 'copper:2'), {
        kind: 'cat6',
        color: '#2f6fd0',
      });
    });
    expect(changed.cables.map((c) => c.status)).toEqual(['planned', 'planned']);
    const same = change(dossier, (e) =>
      e.connect(portOf(dossier, 'SW1', 'copper:2'), portOf(dossier, 'PP1', 'copper:2'), {
        kind: 'cat6',
        color: '#2f6fd0',
      }),
    );
    expect(same.cables.map((c) => c.status)).toEqual(['connected', 'connected']);
  });
});

describe('differences between two drawings', () => {
  it('names what was added, removed, moved and changed, as one thing each', () => {
    const { dossier, rack, patch } = network();
    const copy = design(dossier);
    const changed = change(copy, (e) => {
      e.addDevice({
        rackId: copy.racks[0]?.id ?? '',
        name: 'SW2',
        mount: 'front',
        positionU: 20,
        model: eight,
      });
      e.moveDevice(named(copy, 'SW1'), { positionU: 12 });
      e.update('devices', named(copy, 'SW1'), { name: 'SW-A', managementIp: '192.0.2.7' });
      e.update('racks', copy.racks[0]?.id ?? '', { name: 'R-1' });
      const end = copy.cableEnds.find((x) => x.side === 'B');
      e.update('cableEnds', end?.id ?? '', { portId: portOf(copy, 'PP1', 'copper:8') });
      e.configure([portOf(copy, 'SW1', 'copper:1')], { speedMbps: 1000, allowedVlanIds: [] });
      e.configure([portOf(copy, 'SW1', 'copper:3')], { adminState: 'off' });
      e.removeTransceiver(copy.transceivers[0]?.id ?? '');
    });
    const { differences, after } = compareDrawings(dossier, changed);
    expect(differences.map((d) => [d.type, d.status, d.fields.map((f) => f.field)])).toEqual([
      ['racks', 'changed', ['name']],
      ['devices', 'moved', ['name', 'managementIp']],
      ['devices', 'added', []],
      ['cables', 'moved', ['status']],
      ['ports', 'changed', ['allowedVlanIds', 'speedMbps']],
      ['ports', 'changed', ['adminState']],
      ['ports', 'changed', ['transceiver']],
    ]);
    expect(differences[0]?.id).toBe(rack.id);
    expect(differences[3]?.id).toBe(patch.id);
    // And the way back to the design itself.
    expect(after.idOf.get(rack.id)).toBe(changed.racks[0]?.id);
  });

  it('leaves out ports and settings of whatever came or went as a whole', () => {
    const { dossier } = network();
    const copy = design(dossier);
    const without = change(copy, (e) => e.remove('devices', named(copy, 'SW1')));
    expect(brief(dossier, without)).toEqual([
      ['devices', 'removed', []],
      ['cables', 'removed', []],
    ]);
    expect(brief(without, dossier)).toEqual([
      ['devices', 'added', []],
      ['cables', 'added', []],
    ]);
  });

  it('ignores who looked at a rack last', () => {
    const { dossier, rack } = network();
    const copy = design(dossier);
    Object.assign(rack, { lastCheckedAt: '2026-05-01T10:00:00.000Z', lastCheckedBy: 'Test' });
    expect(brief(dossier, copy)).toEqual([]);
  });

  it('shows what happened to the current drawing in the meantime, and what the design misses', () => {
    const { dossier } = network();
    const copy = design(dossier);
    expect(reviewDesign(copy, dossier, dossier)).toMatchObject({ since: null, missed: [] });
    const later = change(dossier, (e) => {
      e.update('devices', named(dossier, 'PP1'), { name: 'PP-A' });
      e.update('devices', named(dossier, 'SW1'), { serial: 'VB-1' });
    });
    // One of the two was also done in the design.
    const design2 = change(copy, (e) => e.update('devices', named(copy, 'PP1'), { name: 'PP-A' }));
    const review = reviewDesign(design2, later, dossier);
    expect(review.since?.differences).toHaveLength(2);
    expect(review.missed).toMatchObject([{ id: named(dossier, 'SW1'), fields: [{ field: 'serial' }] }]);
  });
});

describe('the list of materials', () => {
  const lines = (list: ReturnType<typeof listMaterials>) =>
    list.map(({ material, total, needed, freed }) => {
      const what = 'model' in material ? material.model : 'kind' in material ? material.kind : 'rack';
      const length = 'lengthMm' in material ? ` ${material.lengthMm}` : '';
      return [material.group, `${what}${length}`, total, needed, freed];
    });

  it('counts everything in a drawing', () => {
    const { b, dossier, sw, panel } = network();
    const outlet = b.endpoint('WCD-1', 'wall_outlet');
    b.cable('cat6a', b.port(panel, 'copper:1:back'), b.port(outlet, 'port:1:back'));
    b.cable('cat6', b.port(sw, 'copper:2'), b.port(panel, 'copper:2'), {
      lengthMm: 340,
      lengthSource: 'measured',
    });
    expect(lines(listMaterials(dossier))).toEqual([
      ['racks', 'rack', 1, 0, 0],
      ['devices', sw.model.model, 1, 0, 0],
      ['panels', panel.model.model, 1, 0, 0],
      ['transceivers', 'sr', 1, 0, 0],
      // Measured lengths are rounded up to what can be bought.
      ['cables', 'cat6 500', 2, 0, 0],
      ['fixed', 'cat6a null', 1, 0, 0],
    ]);
  });

  it('says what a design adds and what it leaves over', () => {
    const { dossier } = network();
    const copy = design(dossier);
    const changed = change(copy, (e) => {
      e.moveDevice(named(copy, 'SW1'), { positionU: 12 });
      e.update('cables', copy.cables[0]?.id ?? '', { lengthMm: 1000 });
      e.addDevice({
        rackId: copy.racks[0]?.id ?? '',
        name: 'SW2',
        mount: 'front',
        positionU: 20,
        model: eight,
      });
      e.removeTransceiver(copy.transceivers[0]?.id ?? '');
    });
    const list = lines(listMaterials(changed, dossier)).filter(([group]) => group !== 'racks');
    expect(list).toEqual([
      ['devices', 'Switch 8', 2, 1, 0],
      ['panels', 'Panel 8', 1, 0, 0],
      ['transceivers', 'sr', 0, 0, 1],
      ['cables', 'cat6 1000', 1, 1, 0],
      ['cables', 'cat6 500', 0, 0, 1],
    ]);
  });
});

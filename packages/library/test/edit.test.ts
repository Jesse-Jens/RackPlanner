import {
  type ApplyResult,
  applyChanges,
  applyCommand,
  DossierBuilder,
  Edit,
  indexNetwork,
  invertChanges,
  rebaseChanges,
  revisionsFor,
  sequentialIds,
} from '@rackplanner/core';
import type { Command, Dossier } from '@rackplanner/schema';
import { describe, expect, it } from 'vitest';
import { templateById } from '../src/index.ts';

/** Two racks with a switch and a panel each, one patch cable per rack and one cable between them. */
function twoRacks() {
  const b = new DossierBuilder(sequentialIds('a'), { name: 'Voorbeeld', shortCode: 'VB' });
  const row = b.row(b.room(b.site('Vestiging'), 'Ruimte'), 'Rij');
  const make = (name: string) => {
    const rack = b.rack(row, { name });
    const sw = b.device(rack, `${name}-SW`, templateById('tpl-switch-24-4'), 10);
    const panel = b.device(rack, `${name}-PP`, templateById('tpl-panel-24'), 11);
    b.cable('cat6', b.port(sw, 'copper:1'), b.port(panel, 'copper:1'));
    return { rack, sw, panel };
  };
  const [r1, r2] = [make('R1'), make('R2')];
  const link = b.cable('cat6a', b.port(r1.sw, 'copper:24'), b.port(r2.sw, 'copper:24'));
  return { b, dossier: b.dossier, row, r1, r2, link };
}

const editor = (dossier: Dossier, prefix = 'n') => {
  const edit = new Edit(dossier, indexNetwork(dossier), sequentialIds(prefix));
  const run = (d = dossier) =>
    applyCommand(d, { changes: edit.changes, revisions: revisionsFor(d, edit.changes) });
  return { edit, run };
};
const applied = (result: ApplyResult) => {
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result;
};

describe('commands', () => {
  it('raise the revision of the racks they touch and of the drawing', () => {
    const { dossier, r1, r2, link } = twoRacks();
    const move = editor(dossier);
    move.edit.moveDevice(r1.panel.id, { positionU: 20 });
    const one = applied(move.run());
    expect(one.revisions).toEqual({ [r1.rack.id]: 1 });
    expect(one.dossier.drawing.revision).toBe(1);

    const cable = editor(dossier);
    cable.edit.removeCable(link.id);
    expect(applied(cable.run()).revisions).toEqual({ [r1.rack.id]: 1, [r2.rack.id]: 1 });
  });

  it('can be taken back completely', () => {
    const { dossier, r1 } = twoRacks();
    const { edit, run } = editor(dossier);
    edit.remove('racks', r1.rack.id);
    const removed = applied(run()).dossier;
    expect([removed.racks.length, removed.devices.length, removed.cables.length]).toEqual([1, 2, 1]);
    const back = applyChanges(removed, invertChanges(edit.changes));
    expect(back.stale).toEqual([]);
    const sorted = (d: Dossier) =>
      Object.fromEntries(
        Object.entries(d).map(([k, v]) => [
          k,
          Array.isArray(v) ? v.map((x) => JSON.stringify(x)).toSorted() : 0,
        ]),
      );
    const expected = JSON.parse(JSON.stringify(dossier)) as Dossier;
    // Only the revision of the other rack moved on.
    for (const rack of expected.racks) if (rack.id !== r1.rack.id) rack.revision = 1;
    expect(sorted(back.dossier)).toEqual(sorted(expected));
  });

  it('report a conflict when a rack or a record changed in the meantime', () => {
    const { dossier, r1 } = twoRacks();
    const mine = editor(dossier);
    mine.edit.update('devices', r1.sw.id, { name: 'Core' });
    const theirs = editor(dossier);
    theirs.edit.update('devices', r1.sw.id, { name: 'SW-A' });
    const newer = applied(theirs.run()).dossier;
    const command: Pick<Command, 'changes' | 'revisions'> = {
      changes: mine.edit.changes,
      revisions: { [r1.rack.id]: 0 },
    };
    expect(applyCommand(newer, command)).toEqual({
      ok: false,
      error: 'conflict',
      rackIds: [r1.rack.id],
      objects: [{ type: 'devices', key: r1.sw.id }],
    });
    const again = rebaseChanges(newer, mine.edit.changes);
    const kept = applied(applyCommand(newer, { changes: again, revisions: revisionsFor(newer, again) }));
    expect(kept.net.devices.get(r1.sw.id)?.name).toBe('Core');
  });

  it('refuse what does not fit, but record a measured size that reveals a problem', () => {
    const { dossier, r1 } = twoRacks();
    const place = editor(dossier);
    place.edit.addDevice({
      rackId: r1.rack.id,
      name: 'UPS',
      mount: 'rear',
      positionU: 9,
      model: templateById('tpl-ups-2u'),
    });
    expect(place.run()).toMatchObject({
      error: 'invalid',
      problems: [{ issue: { code: 'depth_conflict' } }],
    });

    const low = editor(dossier);
    low.edit.update('racks', r1.rack.id, { heightU: 9 });
    expect(low.run()).toMatchObject({ problems: [{ issue: { code: 'outside_rack' } }, {}] });

    const shallow = editor(dossier);
    shallow.edit.update('racks', r1.rack.id, { railDistanceMm: 200, rearRailToDoorMm: 10 });
    expect(shallow.run().ok).toBe(true);
  });

  it('refuse cables that cannot exist and duplicate names', () => {
    const { b, dossier, r1, r2 } = twoRacks();
    const port = (key: string) => b.port(r1.sw, key).id;
    const used = editor(dossier);
    used.edit.connect(port('copper:1'), port('copper:2'), { kind: 'cat6', color: '#112233' });
    expect(used.run()).toMatchObject({ error: 'invalid', problems: [{ issue: { code: 'port_in_use' } }] });
    const wrong = editor(dossier);
    wrong.edit.connect(port('copper:3'), port('copper:4'), { kind: 'fiber-om4', color: '#112233' });
    expect(wrong.run()).toMatchObject({ problems: [{ issue: { code: 'plug_does_not_fit' } }, {}] });
    const name = editor(dossier);
    name.edit.update('racks', r2.rack.id, { name: 'r1' });
    expect(name.run()).toMatchObject({ problems: [{ code: 'rack_name_taken' }] });
    const vlan = { vid: 20, name: 'Kantoor', purpose: 'users', color: '#112233', subnet: null } as const;
    const numbers = editor(dossier);
    numbers.edit.addVlan(vlan);
    expect(numbers.run().ok).toBe(true);
    numbers.edit.addVlan({ ...vlan, name: 'Ander' });
    expect(numbers.run()).toMatchObject({ problems: [{ code: 'vlan_taken', vid: 20 }] });
  });

  it('refuse references to things that are not there', () => {
    const { dossier, r1 } = twoRacks();
    const missing = editor(dossier);
    missing.edit.update('devices', r1.sw.id, { rackId: 'elsewhere' });
    expect(missing.run()).toMatchObject({ error: 'invalid', problems: [{ code: 'dangling' }] });
    const site = dossier.sites[0];
    if (!site) throw new Error();
    const foreign = {
      op: 'insert',
      type: 'sites',
      key: 'x',
      value: { ...site, id: 'x', customerId: 'other' },
    } as const;
    expect(applyCommand(dossier, { changes: [foreign], revisions: {} })).toMatchObject({
      problems: [{ code: 'foreign' }],
    });
  });

  it('refuse a device whose ports are not the ones of its model', () => {
    const { dossier, r1 } = twoRacks();
    const { edit } = editor(dossier);
    edit.addDevice({
      rackId: r1.rack.id,
      name: 'X',
      mount: 'front',
      positionU: 30,
      model: templateById('tpl-switch-24-4'),
    });
    const changes = edit.changes.filter(
      (c) => !(c.type === 'ports' && c.op === 'insert' && c.value.modelKey === 'copper:7'),
    );
    expect(changes.length).toBeLessThan(edit.changes.length);
    const result = applyCommand(dossier, { changes, revisions: { [r1.rack.id]: 0 } });
    expect(result).toMatchObject({ problems: [{ code: 'ports_do_not_match_model' }] });
  });
});

describe('editing', () => {
  it('copies a rack with the cables that stay inside, without addresses', () => {
    const { dossier, r1 } = twoRacks();
    r1.sw.mac = '00:00:5E:00:53:01';
    const { edit, run } = editor(dossier);
    const copy = edit.duplicateRack(r1.rack.id, 'R3');
    const { net, dossier: next } = applied(run());
    expect(next.cables).toHaveLength(4);
    const devices = net.devicesByRack.get(copy?.id ?? '') ?? [];
    expect(devices.map((d) => [d.name, d.positionU, d.mac])).toEqual([
      ['R1-SW', 10, null],
      ['R1-PP', 11, null],
    ]);
  });

  it('keeps cables on ports that remain when a model changes', () => {
    const { b, dossier, r1 } = twoRacks();
    const { edit, run } = editor(dossier);
    const model = templateById('tpl-switch-24-4');
    const blocks = model.blocks.map((block) => (block.id === 'copper' ? { ...block, count: 8 } : block));
    edit.changeModel(r1.sw.id, { ...model, blocks });
    const { net } = applied(run());
    expect(net.portsByOwner.get(r1.sw.id)?.filter((p) => p.portType === 'rj45')).toHaveLength(8);
    const first = b.port(r1.sw, 'copper:1');
    expect(net.endByPort.has(first.id)).toBe(true);
    // The cable in port 24 went with the port.
    expect(net.cables.size).toBe(2);
  });

  it('swaps racks in a row and merges changes to the same record', () => {
    const { dossier, r1, r2 } = twoRacks();
    const { edit, run } = editor(dossier);
    edit.shiftRack(r1.rack.id, 1);
    edit.update('racks', r1.rack.id, { name: 'A' });
    edit.update('racks', r1.rack.id, { name: 'B' });
    expect(edit.changes).toHaveLength(2);
    const { net } = applied(run());
    expect(net.racks.get(r1.rack.id)).toMatchObject({ name: 'B', positionInRow: 1 });
    expect(net.racks.get(r2.rack.id)?.positionInRow).toBe(0);
  });

  it('takes a room away without losing its endpoints', () => {
    const { dossier } = twoRacks();
    const add = editor(dossier);
    const { endpoint, ports } = add.edit.addEndpoint({
      name: 'W1',
      kind: 'wall_outlet',
      ports: 2,
      roomId: dossier.rooms[0]?.id ?? null,
    });
    expect(ports).toHaveLength(4);
    const withOutlet = applied(add.run()).dossier;
    const remove = editor(withOutlet, 'm');
    remove.edit.remove('sites', dossier.sites[0]?.id ?? '');
    const { dossier: left, net } = applied(remove.run());
    expect([left.rooms.length, left.racks.length, left.devices.length, left.cables.length]).toEqual([
      0, 0, 0, 0,
    ]);
    expect(net.endpoints.get(endpoint.id)?.roomId).toBeNull();
  });
});

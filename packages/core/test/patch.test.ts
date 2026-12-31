import type { Dossier, LabelRequest } from '@rackplanner/schema';
import { describe, expect, it } from 'vitest';
import {
  indexNetwork,
  labelsFor,
  type PatchStep,
  patchInstruction,
  roomsWithoutCode,
  unknownFields,
} from '../src/index.ts';
import { builder, panelModel, switchModel } from './fixtures.ts';

/** Two racks; the second one is recorded first. Panels hang below the switch, and one cable is loose. */
function twoRacks() {
  const { b, site, room, rack: first, row } = builder();
  const second = b.rack(row, { name: 'R-2', numbering: 'top_down' });
  room.labelCode = '1A';
  first.name = 'AD02';
  const sw = b.device(first, 'SW1', switchModel, 20);
  const low = b.device(first, 'PP-laag', panelModel, 10);
  const high = b.device(first, 'PP-hoog', panelModel, 40);
  const other = b.device(second, 'SW2', switchModel, 1);
  const outlet = b.endpoint('WCD-1', 'wall_outlet', { roomId: room.id });
  const desk = b.endpoint('WP-1', 'workstation', { roomId: room.id });
  const cable = (label: string, a: Parameters<typeof b.cable>[1], z: Parameters<typeof b.cable>[2]) =>
    b.cable('cat6', a, z, { label });
  cable('A-1', b.port(outlet, 'port:1'), b.port(desk, 'port:1'));
  cable('U-1', b.port(sw, 'copper:8'), b.port(other, 'copper:8'));
  cable('V-1', b.port(outlet, 'port:1:back'), b.port(high, 'copper:2:back'));
  cable('P-2', b.port(sw, 'copper:2'), b.port(high, 'copper:2'));
  cable('P-1', b.port(sw, 'copper:1'), b.port(high, 'copper:1'));
  cable('P-3', b.port(low, 'copper:1'), b.port(sw, 'copper:3'));
  b.configure(b.port(sw, 'copper:2'), { adminState: 'on', mode: 'access' });
  return { dossier: b.dossier, first, second, site };
}
const setup = () => {
  const made = twoRacks();
  return { ...made, net: indexNetwork(made.dossier) };
};

describe('the patch instruction', () => {
  it('has every cable once, along the panels from top to bottom and then the rest', () => {
    const { net, dossier } = setup();
    const groups = patchInstruction(net, dossier);
    expect(groups.map((g) => [g.device?.name ?? null, g.steps.map((s) => s.cable.label)])).toEqual([
      ['PP-hoog', ['P-1', 'P-2', 'V-1']],
      ['PP-laag', ['P-3']],
      ['SW1', ['U-1']],
      [null, ['A-1']],
    ]);
    const steps = groups.flatMap((g) => g.steps);
    expect(steps.map((s) => s.number)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(new Set(steps.map((s) => s.cable.id)).size).toBe(dossier.cables.length);
  });

  it('starts at the panel, and says what the cable serves and which settings go with it', () => {
    const { net, dossier } = setup();
    const steps = patchInstruction(net, dossier).flatMap((g) => g.steps);
    const step = (label: string) => steps.find((s) => s.cable.label === label) as PatchStep;
    const names = (s: PatchStep) =>
      s.portIds.map((id) => {
        const port = net.ports.get(id ?? '');
        return net.devices.get(port?.deviceId ?? '')?.name ?? net.endpoints.get(port?.endpointId ?? '')?.name;
      });
    expect(names(step('P-2'))).toEqual(['PP-hoog', 'SW1']);
    expect(step('P-2').endpoints.map((e) => e.name)).toEqual(['WP-1']);
    expect(step('P-2').configured.map((p) => p.modelKey)).toEqual(['copper:2']);
    expect(step('P-1').endpoints).toEqual([]);
    expect(names(step('V-1'))).toEqual(['PP-hoog', 'WCD-1']);
  });

  it('works for a cable without a known end and for an empty drawing', () => {
    const { dossier } = twoRacks();
    for (const end of dossier.cableEnds) end.portId = null;
    const [group] = patchInstruction(indexNetwork(dossier), dossier);
    expect(group?.device).toBeNull();
    expect(group?.steps).toHaveLength(6);
    const { b } = builder();
    expect(patchInstruction(indexNetwork(b.dossier), b.dossier)).toEqual([]);
  });
});

describe('labels', () => {
  const lines = (dossier: Dossier, request: Partial<LabelRequest>) =>
    labelsFor(indexNetwork(dossier), dossier, {
      subject: 'ports',
      format: { kind: 'tia606' },
      rackId: null,
      onlyPlanned: false,
      ...request,
    }).map((l) => l.lines);

  it('follow the example of the specification: 1A.AD02-40:02', () => {
    const { dossier } = twoRacks();
    const ports = lines(dossier, {});
    expect(ports[0]).toEqual(['1A.AD02-40:01']);
    expect(ports[1]).toEqual(['1A.AD02-40:02', 'WP-1']);
    expect(ports.some(([first]) => first?.startsWith('1A.AD02-10:'))).toBe(true);
  });

  it('give a cable one label for each end, with the other end on it', () => {
    const { dossier } = twoRacks();
    const cables = lines(dossier, {
      subject: 'cables',
      format: { kind: 'pattern', pattern: '{rack}/{device}/{nn}' },
    });
    expect(cables).toHaveLength(12);
    expect(cables[2]).toEqual(['P-2', 'AD02/PP-hoog/02', '→ AD02/SW1/02']);
    expect(cables[3]).toEqual(['P-2', 'AD02/SW1/02', '→ AD02/PP-hoog/02']);
  });

  it('can be only for one rack or for what still has to be connected', () => {
    const { dossier, second } = twoRacks();
    for (const c of dossier.cables) c.status = c.label === 'P-1' ? 'planned' : 'connected';
    expect(lines(dossier, { subject: 'cables', rackId: second.id }).map(([l]) => l)).toEqual(['U-1', 'U-1']);
    expect(lines(dossier, { subject: 'cables', onlyPlanned: true }).map(([l]) => l)).toEqual(['P-1', 'P-1']);
    expect(lines(dossier, { onlyPlanned: true })).toEqual([['1A.AD02-40:01']]);
  });

  it('number the units like the rack itself does', () => {
    const { dossier } = twoRacks();
    const devices = lines(dossier, { subject: 'devices' });
    expect(devices[0]).toEqual(['PP-hoog', 'AD02, U40']);
    // This rack counts from the top.
    expect(devices.at(-1)).toEqual(['SW2', 'R-2, U42']);
  });

  it('say which rooms have no code and which fields do not exist', () => {
    const { dossier } = twoRacks();
    expect(roomsWithoutCode(dossier)).toEqual([]);
    for (const room of dossier.rooms) room.labelCode = '';
    expect(roomsWithoutCode(dossier)).toEqual(dossier.rooms.map((r) => r.name));
    expect(lines(dossier, {})[0]).toEqual(['?.AD02-40:01']);
    expect(unknownFields('{rack}-{poort} {device}')).toEqual(['poort']);
  });

  it('lead to the first record of a rack, also in a copy', () => {
    const { dossier, first } = twoRacks();
    first.originId = 'first';
    const labels = labelsFor(indexNetwork(dossier), dossier, {
      subject: 'racks',
      format: { kind: 'tia606' },
      rackId: first.id,
      onlyPlanned: false,
    });
    expect(labels).toEqual([{ lines: ['AD02', dossier.rooms[0]?.name], rackId: 'first' }]);
  });
});

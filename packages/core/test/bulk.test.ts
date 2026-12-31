import { describe, expect, it } from 'vitest';
import {
  applyCommand,
  countOn,
  dataPorts,
  Edit,
  indexNetwork,
  type PatchStyle,
  patchPorts,
  revisionsFor,
  sequentialIds,
} from '../src/index.ts';
import { builder, model, panelModel, switchModel } from './fixtures.ts';

const STYLE: PatchStyle = {
  kind: null,
  color: null,
  firstLabel: 'P-001',
  status: 'connected',
  length: 'calculated',
};

function setup() {
  const { b, rack } = builder();
  const sw = b.device(rack, 'SW1', switchModel, 10);
  const panel = b.device(rack, 'PP1', panelModel, 12);
  const net = indexNetwork(b.dossier);
  const front = (id: string) =>
    dataPorts(net.devices.get(id) as never, net.portsByOwner.get(id) ?? [])
      .filter((p) => p.placed.face === 'front')
      .map((p) => p.port.id);
  const edit = new Edit(b.dossier, net, sequentialIds('e'));
  return { b, net, edit, sw: front(sw.id), panel: front(panel.id) };
}

describe('labels', () => {
  it('count on from the last number and keep their zeros', () => {
    expect([0, 1, 12].map((n) => countOn('P-009', n))).toEqual(['P-009', 'P-010', 'P-021']);
    expect(countOn('2e-A7b', 1)).toBe('2e-A8b');
    expect(countOn('uplink', 3)).toBe('uplink');
    expect(countOn('', 3)).toBe('');
  });
});

describe('the order of ports', () => {
  it('follows the printed numbers, also when odd numbers are above even ones', () => {
    const { b, rack } = builder();
    const block = { id: 'lan', face: 'front', portType: 'rj45', alignX: 'center', alignY: 'middle' } as const;
    const blocks = [{ ...block, count: 8, rows: 2, numbering: 'odd-top' as const }];
    const device = b.device(rack, 'SW1', model({ blocks }), 10);
    const ports = dataPorts(device, indexNetwork(b.dossier).portsByOwner.get(device.id) ?? []);
    expect(ports.map((p) => p.placed.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });
});

describe('bulk patching', () => {
  it('connects a range of ports in one step', () => {
    const { b, net, edit, panel, sw } = setup();
    const pairs = panel.map((p, i) => [p, sw[i] as string] as const);
    const result = patchPorts(edit, pairs, STYLE);
    expect(result.map((r) => r.label).slice(0, 2)).toEqual(['P-001', 'P-002']);
    const command = { changes: edit.changes, revisions: revisionsFor(b.dossier, edit.changes) };
    const applied = applyCommand(b.dossier, command, net);
    if (!applied.ok) throw new Error(JSON.stringify(applied));
    expect(applied.dossier.cables).toHaveLength(8);
    expect(applied.dossier.cables[0]).toMatchObject({ kind: 'cat6', lengthSource: 'calculated' });
    expect(applied.dossier.cables.every((c) => (c.lengthMm ?? 0) >= 250)).toBe(true);
  });

  it('leaves out ports that are in use or do not fit, without shifting the labels', () => {
    const { b, panel, sw } = setup();
    const net = indexNetwork(b.dossier);
    const first = new Edit(b.dossier, net, sequentialIds('a'));
    first.connect(panel[1] as string, null, { kind: 'cat6', color: '#000000' });
    const qsfp = sw[10] as string;
    const result = patchPorts(
      first,
      [
        [panel[0] as string, sw[0] as string],
        [panel[1] as string, sw[1] as string],
        [panel[2] as string, qsfp],
        [panel[3] as string, sw[3] as string],
      ],
      { ...STYLE, length: 'unknown' },
    );
    expect(result.map((r) => r.cableId !== null)).toEqual([true, false, false, true]);
    expect(result[1]?.issues[0]?.code).toBe('port_in_use');
    expect(result[2]?.issues[0]?.code).toBe('plug_does_not_fit');
    expect(result[3]?.label).toBe('P-004');
  });

  it('does not use a port twice when ranges overlap', () => {
    const { edit, panel, sw } = setup();
    const pair = [panel[0] as string, sw[0] as string] as const;
    const result = patchPorts(edit, [pair, pair], STYLE);
    expect(result.map((r) => r.cableId !== null)).toEqual([true, false]);
  });
});

import { describe, expect, it } from 'vitest';
import {
  applyCommand,
  Edit,
  EMPTY_ENTRY,
  type EntryRow,
  enterPatchPoints,
  indexNetwork,
  matchHeader,
  parseEndpointKind,
  parseTable,
  revisionsFor,
  sequentialIds,
  trace,
} from '../src/index.ts';
import { builder, panelModel, switchModel } from './fixtures.ts';

describe('pasting from a spreadsheet', () => {
  it('reads tabs, quotes and line breaks inside a cell', () => {
    expect(parseTable('a\tb\r\n"c ""x"""\t"d\ne"\r\n\t\r\n')).toEqual([
      ['a', 'b'],
      ['c "x"', 'd e'],
    ]);
    expect(parseTable('a;b\nc;d')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
  });

  it('recognises headings in Dutch and English', () => {
    expect(matchHeader(['Patchpaneel', 'Poort', 'Opmerking', 'MAC-adres'])).toEqual([
      'panel',
      'port',
      null,
      'mac',
    ]);
    expect(matchHeader(['Room', 'Outlet', 'IP address'])).toEqual(['room', 'outlet', 'ip']);
    expect(matchHeader(['PP1', '3', 'WCD-003'])).toBeNull();
    expect(matchHeader(['', ''])).toBeNull();
  });

  it('recognises kinds of endpoints', () => {
    expect(['PC', 'IP-telefoon', 'Access Point', 'sensor'].map(parseEndpointKind)).toEqual([
      'workstation',
      null,
      'access_point',
      'iot',
    ]);
  });
});

const row = (cells: Partial<EntryRow>): EntryRow => ({ ...EMPTY_ENTRY, ...cells });
const OPTIONS = { rackId: null, kind: null, status: 'connected' } as const;

function setup() {
  const { b, rack } = builder();
  const [copper, , qsfp] = switchModel.blocks;
  const blocks = [copper, { ...qsfp, startNumber: 11 }] as typeof switchModel.blocks;
  b.device(rack, 'SW1', { ...switchModel, blocks }, 10);
  b.device(rack, 'PP1', panelModel, 12);
  const net = indexNetwork(b.dossier);
  const edit = new Edit(b.dossier, net, sequentialIds('e'));
  const apply = () => {
    const command = { changes: edit.changes, revisions: revisionsFor(b.dossier, edit.changes) };
    const result = applyCommand(b.dossier, command, net);
    if (!result.ok) throw new Error(JSON.stringify(result));
    return result;
  };
  return { b, edit, apply };
}

describe('the entry table', () => {
  it('records a whole path from the switch to the endpoint in one line', () => {
    const { edit, apply } = setup();
    const [result] = enterPatchPoints(
      edit,
      [
        row({
          panel: 'pp1',
          port: 'Poort 3',
          label: 'V-003',
          room: 'Kantoor',
          outlet: 'WCD-003',
          endpoint: 'PC-Balie',
          kind: 'werkplek',
          mac: '0000.5e00.5303',
          ip: '192.0.2.33',
          switch: 'SW1',
          switchPort: '3',
        }),
      ],
      OPTIONS,
    );
    expect(result).toEqual({ status: 'ok', issues: [], added: { room: 1, endpoint: 2, cable: 3 } });
    const { net, dossier } = apply();
    const pc = dossier.endpoints.find((e) => e.name === 'PC-Balie');
    expect(pc).toMatchObject({ kind: 'workstation', mac: '00:00:5E:00:53:03', ip: '192.0.2.33' });
    expect(pc?.roomId).toBe(dossier.rooms.find((r) => r.name === 'Kantoor')?.id);
    const [path] = trace(net, { kind: 'endpoint', id: pc?.id ?? '' });
    const last = net.ports.get(path?.ends[1].portId ?? '') ?? net.ports.get(path?.ends[0].portId ?? '');
    const owners = path?.ends.map((e) => net.ports.get(e.portId ?? '')?.deviceId).filter(Boolean);
    expect(net.devices.get(owners?.[0] ?? '')?.name).toBe('SW1');
    expect(last).toBeDefined();
    expect(path?.hops.filter((h) => h.type === 'cable')).toHaveLength(3);
  });

  it('takes the panel and switch from the line above and shares rooms and outlets', () => {
    const { edit, apply } = setup();
    const results = enterPatchPoints(
      edit,
      [
        row({ panel: 'PP1', port: '1', room: 'Zaal', outlet: 'A1', switch: 'SW1', switchPort: '1' }),
        row({ port: '2', room: 'zaal', outlet: 'A1', switchPort: '2' }),
        row({}),
        row({ port: '3', room: 'Zaal', endpoint: 'AP-1', kind: 'ap' }),
      ],
      OPTIONS,
    );
    expect(results.map((r) => r.status)).toEqual(['ok', 'ok', 'empty', 'ok']);
    expect(results.map((r) => r.added)).toEqual([
      { room: 1, endpoint: 1, cable: 2 },
      { room: 0, endpoint: 0, cable: 2 },
      { room: 0, endpoint: 0, cable: 0 },
      { room: 0, endpoint: 1, cable: 1 },
    ]);
    const { dossier, net } = apply();
    const outlet = dossier.endpoints.find((e) => e.name === 'A1');
    // Two sockets, each with a front and a rear.
    expect(net.portsByOwner.get(outlet?.id ?? '')).toHaveLength(4);
  });

  it('completes an outlet that is already on a panel', () => {
    const { edit, apply } = setup();
    enterPatchPoints(
      edit,
      [
        row({ panel: 'PP1', port: '1', outlet: 'A1' }),
        row({ outlet: 'A1', endpoint: 'Printer', kind: 'printer' }),
      ],
      OPTIONS,
    );
    const { net, dossier } = apply();
    const printer = dossier.endpoints.find((e) => e.name === 'Printer');
    const [path] = trace(net, { kind: 'endpoint', id: printer?.id ?? '' });
    expect(path?.hops.filter((h) => h.type === 'cable')).toHaveLength(2);
  });

  it('records a fixed cable with an unknown end', () => {
    const { edit, apply } = setup();
    const [result] = enterPatchPoints(edit, [row({ panel: 'PP1', port: '5', label: 'V-005' })], OPTIONS);
    expect(result?.added.cable).toBe(1);
    expect(apply().dossier.cables[0]).toMatchObject({ label: 'V-005', status: 'unknown' });
  });

  it('explains what is wrong and leaves out only those lines', () => {
    const { edit, apply } = setup();
    const codes = (cells: Partial<EntryRow>) =>
      enterPatchPoints(edit, [row(cells)], OPTIONS)[0]?.issues.map((i) => `${i.column}:${i.code}`);
    expect(codes({ panel: 'PP9', port: '1', outlet: 'X' })).toEqual(['panel:unknown_device']);
    expect(codes({ panel: 'PP1', port: '99', outlet: 'X' })).toEqual(['port:unknown_port']);
    expect(codes({ panel: 'SW1', port: '1', outlet: 'X' })).toEqual(['panel:not_a_panel']);
    expect(codes({ panel: 'PP1', outlet: 'X' })).toEqual(['port:port_missing']);
    expect(codes({ port: '1', outlet: 'X' })).toEqual(['panel:device_missing']);
    expect(codes({ panel: 'PP1', port: '1', endpoint: 'X', mac: '12:34' })).toEqual(['mac:mac_invalid']);
    expect(codes({ panel: 'PP1', port: '1', endpoint: 'X', ip: '192.0.2.300' })).toEqual(['ip:ip_invalid']);
    expect(codes({ panel: 'PP1', port: '1', endpoint: 'X', kind: 'zeppelin' })).toEqual([
      'kind:kind_unknown',
    ]);
    expect(codes({ panel: 'PP1', port: '1', ip: '192.0.2.3' })).toEqual(['endpoint:name_missing']);
    expect(codes({ endpoint: 'X' })).toEqual(['endpoint:nothing_to_connect']);
    // Prepared with only a port: still waiting to be filled in, so not a mistake.
    expect(enterPatchPoints(edit, [row({ panel: 'PP1', port: '1' })], OPTIONS)[0]?.status).toBe('empty');
    expect(codes({ endpoint: 'X', switch: 'SW1', switchPort: '12' })).toEqual(['switchPort:does_not_fit']);
    expect(edit.changes).toEqual([]);
    expect(codes({ panel: 'PP1', port: '1', outlet: 'X' })).toEqual([]);
    expect(codes({ panel: 'PP1', port: '1', outlet: 'Y' })).toEqual(['port:port_in_use']);
    expect(apply().dossier.endpoints).toHaveLength(1);
  });
});

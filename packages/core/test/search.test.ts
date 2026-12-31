import { describe, expect, it } from 'vitest';
import { indexNetwork, searchDossier } from '../src/index.ts';
import { builder, panelModel, switchModel } from './fixtures.ts';

function setup() {
  const { b, rack } = builder();
  const sw = b.device(rack, 'SW1', switchModel, 10);
  b.device(rack, 'PP1', panelModel, 12);
  const device = b.dossier.devices.find((d) => d.id === sw.id);
  Object.assign(device as object, { mac: '00:00:5E:00:53:01', managementIp: '192.0.2.10', serial: 'ABC-1' });
  const net = indexNetwork(b.dossier);
  return { b, find: (query: string) => searchDossier(net, b.dossier, query), net };
}

describe('searching a drawing', () => {
  it('finds devices by name, address and serial number', () => {
    const { find } = setup();
    expect(find('sw1')[0]).toMatchObject({ kind: 'device', via: null, score: 0 });
    for (const query of ['0000.5e00.5301', '00-00-5e', '53:01']) {
      expect(find(query)[0], query).toMatchObject({ kind: 'device', via: '00:00:5E:00:53:01' });
    }
    expect(find('192.0.2')[0]).toMatchObject({ kind: 'device', via: '192.0.2.10' });
    expect(find('abc-1')[0]).toMatchObject({ kind: 'device', via: 'ABC-1' });
    expect(find('   ')).toEqual([]);
    expect(find('bestaat niet')).toEqual([]);
  });

  it('finds a port by the name of its device and its number', () => {
    const { find, net } = setup();
    const [first] = find('pp1 3');
    expect(first?.kind).toBe('port');
    expect(net.ports.get(first?.id ?? '')).toMatchObject({ modelKey: 'copper:3' });
    // The rear is the same place, and a name alone does not list all ports.
    expect(find('pp1 3').filter((h) => h.kind === 'port')).toHaveLength(1);
    expect(find('sw1').filter((h) => h.kind === 'port')).toHaveLength(0);
  });

  it('finds racks and rooms', () => {
    const { find } = setup();
    expect(find('r1')[0]?.kind).toBe('rack');
    expect(find('server')[0]?.kind).toBe('room');
  });
});

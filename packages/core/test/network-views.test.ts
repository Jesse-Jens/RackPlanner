import type { Dossier } from '@rackplanner/schema';
import { describe, expect, it } from 'vitest';
import {
  connectionEnd,
  type DossierBuilder,
  diffDossiers,
  indexNetwork,
  normalizeMac,
  possibleCableKinds,
  rackLinks,
  routeToGateway,
} from '../src/index.ts';
import { builder, gatewayModel, panelModel, switchModel } from './fixtures.ts';

const second = (b: DossierBuilder, row: { id: string; siteId: string }) => b.rack(row, { name: 'R2' });

describe('rackLinks', () => {
  it('collects the cables between two racks, whatever their direction', () => {
    const { b, row, rack } = builder();
    const other = second(b, row);
    const [s1, s2] = [b.device(rack, 'S1', switchModel, 1), b.device(other, 'S2', switchModel, 1)];
    b.cable('dac', b.port(s1, 'sfp:1'), b.port(s2, 'sfp:1'));
    b.cable('cat6', b.port(s2, 'copper:1'), b.port(s1, 'copper:1'));
    b.cable('cat6', b.port(s1, 'copper:2'), b.port(b.endpoint('PC', 'workstation'), 'port:1'));
    const links = rackLinks(indexNetwork(b.dossier));
    expect(links).toHaveLength(1);
    expect(links[0]?.rackIds).toEqual([rack.id, other.id].toSorted());
    expect([...(links[0]?.kinds ?? [])]).toEqual([
      ['dac', 1],
      ['cat6', 1],
    ]);
  });

  it('counts a breakout cable for every pair of racks it reaches', () => {
    const { b, row, rack } = builder();
    const devices = [rack, second(b, row), b.rack(row, { name: 'R3' })].map((r) =>
      b.device(r, `S-${r.name}`, switchModel, 1),
    );
    const [s1, s2, s3] = devices as [(typeof devices)[0], (typeof devices)[0], (typeof devices)[0]];
    b.cable('dac-breakout', b.port(s1, 'qsfp:1'), [b.port(s2, 'sfp:1'), b.port(s3, 'sfp:1')]);
    expect(rackLinks(indexNetwork(b.dossier))).toHaveLength(3);
  });
});

describe('routeToGateway', () => {
  it('reads every part of the route towards the gateway', () => {
    const { b, rack } = builder();
    const [s1, s2] = [b.device(rack, 'S1', switchModel, 1), b.device(rack, 'S2', switchModel, 2)];
    const gw = b.device(rack, 'GW', gatewayModel, 3);
    // Each cable is drawn in the opposite direction.
    b.cable('dac', b.port(s1, 'sfp:1'), b.port(s2, 'sfp:1'));
    b.cable('dac', b.port(gw, 'sfp:1'), b.port(s1, 'sfp:2'));
    const net = indexNetwork(b.dossier);
    const owners = routeToGateway(net, s2.id)?.segments.map((path) =>
      path.ends.map((end) => net.ports.get(end.portId ?? '')?.deviceId),
    );
    expect(owners).toEqual([
      [s2.id, s1.id],
      [s1.id, gw.id],
    ]);
  });
});

describe('possibleCableKinds', () => {
  const setup = () => {
    const { b, rack } = builder();
    const [sw, panel] = [b.device(rack, 'S', switchModel, 1), b.device(rack, 'P', panelModel, 2)];
    const kinds = (...keys: [string, string?]) => {
      const net = indexNetwork(b.dossier);
      const end = (key: string) =>
        connectionEnd(net, b.port(key.startsWith('p/') ? panel : sw, key.slice(2)).id);
      const [first, ...rest] = keys.flatMap((k) => (k ? (end(k) ?? []) : []));
      return first ? possibleCableKinds(first, rest) : [];
    };
    return { b, sw, panel, kinds };
  };

  it('puts the most likely cable first', () => {
    const { b, sw, kinds } = setup();
    expect(kinds('s/copper:1', 'p/copper:1')[0]).toBe('cat6');
    expect(kinds('s/sfp:1', 's/sfp:2')[0]).toBe('dac');
    expect(kinds('s/power:1')[0]).toMatch(/^power-/);
    for (const key of ['sfp:1', 'sfp:2']) b.transceiver(b.port(sw, key), 'lr', 'lc-duplex', 10_000);
    expect(kinds('s/sfp:1', 's/sfp:2')).toContain('fiber-os2');
  });

  it('offers nothing for a port that is already in use, except to its own cable', () => {
    const { b, sw, panel, kinds } = setup();
    const cable = b.cable('cat6', b.port(sw, 'copper:1'), b.port(panel, 'copper:1'));
    expect(kinds('s/copper:1')).toEqual([]);
    const net = indexNetwork(b.dossier);
    expect(connectionEnd(net, b.port(sw, 'copper:1').id, cable.id)?.inUse).toBe(false);
  });
});

describe('diffDossiers', () => {
  const copy = (dossier: Dossier): Dossier => JSON.parse(JSON.stringify(dossier));
  it('finds what was added, removed and changed, and ignores bookkeeping', () => {
    const { b, rack } = builder();
    b.device(rack, 'S1', switchModel, 1);
    const before = copy(b.dossier);
    expect(diffDossiers(before, copy(before))).toEqual([]);
    const after = copy(before);
    (after.racks[0] as { revision: number }).revision = 9;
    (after.racks[0] as { name: string }).name = 'R9';
    after.rooms.pop();
    after.sites.push({ ...(after.sites[0] as (typeof after.sites)[0]), id: 'new', name: 'Tweede' });
    expect(diffDossiers(before, after)).toMatchObject([
      { type: 'sites', before: null, after: { name: 'Tweede' } },
      { type: 'rooms', before: { name: 'Serverruimte' }, after: null },
      { type: 'racks', fields: [{ field: 'name', before: 'R1', after: 'R9' }] },
    ]);
  });
});

describe('normalizeMac', () => {
  it.each(['00:00:5e:00:53:01', '00-00-5E-00-53-01', '0000.5e00.5301', ' 00005E005301 '])(
    'reads %s',
    (text) => {
      expect(normalizeMac(text)).toBe('00:00:5E:00:53:01');
    },
  );
  it.each(['', '00:00:5e:00:53', '00:00:5e:00:53:0g', '192.0.2.1'])('refuses "%s"', (text) => {
    expect(normalizeMac(text)).toBeNull();
  });
});

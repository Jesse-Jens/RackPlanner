import { describe, expect, it } from 'vitest';
import {
  type DossierBuilder,
  indexNetwork,
  type TracePath,
  type TraceStart,
  trace,
  traceMembers,
  traceToGateway,
} from '../src/index.ts';
import { builder, fiberPanelModel, gatewayModel, panelModel, switchModel } from './fixtures.ts';

const net = (b: DossierBuilder) => indexNetwork(b.dossier);
const ids = (path: TracePath | undefined) =>
  path?.hops.map((h) => (h.type === 'port' ? h.portId : h.cableId));

function fullPath() {
  const { b, row, rack } = builder();
  const sw = b.device(rack, 'SW1', switchModel, 20);
  const panel = b.device(rack, 'PP1', panelModel, 21);
  const outlet = b.endpoint('WCD-01', 'wall_outlet');
  const pc = b.endpoint('PC-01', 'workstation');
  const patch = b.cable('cat6', sw && b.port(panel, 'copper:3'), b.port(sw, 'copper:5'));
  const fixed = b.cable('cat6a', b.port(panel, 'copper:3:back'), b.port(outlet, 'port:1:back'));
  const cord = b.cable('cat6', b.port(outlet, 'port:1'), b.port(pc, 'port:1'));
  const expected = [
    b.port(sw, 'copper:5').id,
    patch.id,
    b.port(panel, 'copper:3').id,
    b.port(panel, 'copper:3:back').id,
    fixed.id,
    b.port(outlet, 'port:1:back').id,
    b.port(outlet, 'port:1').id,
    cord.id,
    b.port(pc, 'port:1').id,
  ];
  return { b, row, rack, sw, panel, outlet, pc, patch, fixed, cord, expected };
}

describe('trace', () => {
  it('gives the same full path from every port, cable and endpoint on it', () => {
    const f = fullPath();
    const n = net(f.b);
    const cableIds = new Set([f.patch.id, f.fixed.id, f.cord.id]);
    const starts: TraceStart[] = [
      ...f.expected.map((id): TraceStart => ({ kind: cableIds.has(id) ? 'cable' : 'port', id })),
      { kind: 'endpoint', id: f.pc.id },
      { kind: 'endpoint', id: f.outlet.id },
    ];
    for (const start of starts) {
      const paths = trace(n, start);
      expect(paths, JSON.stringify(start)).toHaveLength(1);
      expect(ids(paths[0]), JSON.stringify(start)).toEqual(f.expected);
      expect(paths[0]?.ends.map((e) => e.reason)).toEqual(['device', 'endpoint']);
    }
  });

  it('stops at an open port and at an end that was not recorded', () => {
    const { b, rack } = builder();
    const panel = b.device(rack, 'PP', panelModel, 1);
    const sw = b.device(rack, 'SW', switchModel, 2);
    b.cable('cat6', b.port(sw, 'copper:1'), b.port(panel, 'copper:1'));
    const loose = b.cable('cat6', b.port(sw, 'copper:2'), null);
    expect(trace(net(b), { kind: 'port', id: b.port(sw, 'copper:1').id })[0]?.ends).toMatchObject([
      { reason: 'device' },
      { reason: 'open', portId: b.port(panel, 'copper:1:back').id },
    ]);
    expect(trace(net(b), { kind: 'cable', id: loose.id })[0]?.ends).toMatchObject([
      { reason: 'device' },
      { reason: 'unknown', portId: null },
    ]);
  });

  it('runs through several racks and rooms', () => {
    const { b, site, row, rack } = builder();
    const rackB = b.rack(row, { name: 'R2' });
    const rackC = b.rack(b.row(b.room(site, 'Magazijn'), 'Rij 1'), { name: 'R3', heightU: 12 });
    const sw1 = b.device(rack, 'SW1', switchModel, 1);
    const [p1, p2, p3] = [rack, rackB, rackC].map((r) => b.device(r, 'FP', fiberPanelModel, 2)) as [
      ReturnType<typeof b.device>,
      ReturnType<typeof b.device>,
      ReturnType<typeof b.device>,
    ];
    const sw3 = b.device(rackC, 'SW3', switchModel, 1);
    b.cable('fiber-os2', b.port(sw1, 'sfp:1'), b.port(p1, 'fiber:1'));
    b.cable('fiber-os2', b.port(p1, 'fiber:1:back'), b.port(p2, 'fiber:1:back'));
    b.cable('fiber-os2', b.port(p2, 'fiber:1'), b.port(p3, 'fiber:4:back'));
    b.cable('fiber-os2', b.port(p3, 'fiber:4'), b.port(sw3, 'sfp:2'));
    const [path] = trace(net(b), { kind: 'port', id: b.port(p2, 'fiber:1').id });
    expect(path?.hops.filter((h) => h.type === 'cable')).toHaveLength(4);
    expect(new Set(path?.ends.map((e) => e.portId))).toEqual(
      new Set([b.port(sw1, 'sfp:1').id, b.port(sw3, 'sfp:2').id]),
    );
  });

  it('splits a breakout cable per lane', () => {
    const { b, rack } = builder();
    const core = b.device(rack, 'CORE', switchModel, 1);
    const [x, y] = [b.device(rack, 'X', switchModel, 2), b.device(rack, 'Y', switchModel, 3)];
    const lanes = [b.port(x, 'sfp:1'), b.port(x, 'sfp:2'), b.port(y, 'sfp:1'), b.port(y, 'sfp:2')];
    const cable = b.cable('dac-breakout', b.port(core, 'qsfp:1'), lanes);
    const n = net(b);
    expect(trace(n, { kind: 'port', id: b.port(core, 'qsfp:1').id })).toHaveLength(4);
    expect(trace(n, { kind: 'cable', id: cable.id })).toHaveLength(4);
    const single = trace(n, { kind: 'port', id: b.port(y, 'sfp:1').id });
    expect(single).toHaveLength(1);
    expect(single[0]?.hops).toContainEqual({ type: 'cable', cableId: cable.id, lane: 3 });
  });

  it('stops when a path loops back through a panel', () => {
    const { b, rack } = builder();
    const panel = b.device(rack, 'PP', panelModel, 1);
    b.cable('cat6', b.port(panel, 'copper:1'), b.port(panel, 'copper:2'));
    b.cable('cat6', b.port(panel, 'copper:1:back'), b.port(panel, 'copper:2:back'));
    for (const key of ['copper:1', 'copper:2:back']) {
      const [path] = trace(net(b), { kind: 'port', id: b.port(panel, key).id });
      expect(path?.ends.map((e) => e.reason)).toEqual(['loop', 'loop']);
      expect(path?.hops.filter((h) => h.type === 'port')).toHaveLength(4);
    }
  });

  it('returns nothing for an unknown id', () => {
    expect(trace(net(builder().b), { kind: 'port', id: 'nope' })).toEqual([]);
  });
});

describe('traceToGateway', () => {
  it('continues from the endpoint through the uplinks to the gateway', () => {
    const f = fullPath();
    const { b } = f;
    const sw2 = b.device(f.rack, 'SW2', switchModel, 22);
    const gw = b.device(f.rack, 'GW', gatewayModel, 23);
    const a = b.cable('dac', b.port(f.sw, 'sfp:1'), b.port(sw2, 'sfp:1'));
    const c = b.cable('dac', b.port(sw2, 'sfp:2'), b.port(gw, 'sfp:1'));
    const result = traceToGateway(net(b), { kind: 'endpoint', id: f.pc.id });
    expect(result.gateway?.gatewayId).toBe(gw.id);
    expect(result.gateway?.segments.map((s) => ids(s)?.[1])).toEqual([a.id, c.id]);
    const members = traceMembers(result);
    expect(members.cableIds.size).toBe(5);
    expect(members.portIds.has(b.port(gw, 'sfp:1').id)).toBe(true);
  });

  it('takes the shorter route and survives a ring of switches', () => {
    const { b, rack } = builder();
    const gw = b.device(rack, 'GW', gatewayModel, 10);
    const [s1, s2, s3] = [1, 2, 3].map((u) => b.device(rack, `S${u}`, switchModel, u)) as [
      typeof gw,
      typeof gw,
      typeof gw,
    ];
    b.cable('dac', b.port(s1, 'sfp:1'), b.port(s2, 'sfp:1'));
    b.cable('dac', b.port(s2, 'sfp:2'), b.port(s3, 'sfp:1'));
    b.cable('dac', b.port(s3, 'sfp:2'), b.port(s1, 'sfp:2'));
    const up = b.cable('dac', b.port(s3, 'qsfp:1'), b.port(gw, 'qsfp:1'));
    const pc = b.endpoint('PC', 'workstation');
    b.cable('cat6', b.port(s1, 'copper:1'), b.port(pc, 'port:1'));
    const route = traceToGateway(net(b), { kind: 'endpoint', id: pc.id }).gateway;
    expect(route?.segments).toHaveLength(2);
    expect(ids(route?.segments[1])).toContain(up.id);
  });

  it('reports no gateway when there is none', () => {
    const f = fullPath();
    expect(traceToGateway(net(f.b), { kind: 'endpoint', id: f.pc.id }).gateway).toBeNull();
  });
});

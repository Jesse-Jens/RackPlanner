import type { Device, Endpoint } from '@rackplanner/schema';
import { describe, expect, it } from 'vitest';
import {
  checkDossier,
  type DossierBuilder,
  type FindingCode,
  filterMembers,
  indexNetwork,
  listUnknowns,
  loadPercent,
  NO_FILTER,
  type OutageCause,
  outageBasis,
  outageOf,
  powerLoads,
  sharedSources,
  weakPoints,
} from '../src/index.ts';
import { builder, gatewayModel, model, panelModel, switchModel } from './fixtures.ts';

const outlets = {
  id: 'outlet',
  face: 'rear',
  portType: 'c13',
  function: 'power_out',
  count: 6,
  rows: 1,
  numbering: 'sequential',
  alignX: 'left',
  alignY: 'middle',
} as const;

const powered = (of: typeof switchModel, count: number, maxWatts: number | null) =>
  model({
    ...of,
    power: { inlets: Array.from({ length: count }, () => 'c14' as const), maxWatts },
  });
const supplier = (category: 'ups' | 'pdu', maxWatts: number | null) =>
  model({
    category,
    depthMm: 200,
    blocks: [outlets],
    power: { inlets: ['c14'], maxWatts },
  });
const [copper, ...rest] = switchModel.blocks;
const access = powered(
  model({ ...switchModel, blocks: [{ ...copper, poeWatts: 30 }, ...rest] as never }),
  1,
  100,
);
const core = powered(switchModel, 2, 200);
const gateway = powered(gatewayModel, 1, 50);

const cord = (b: DossierBuilder, from: Device, outlet: number, to: Device, n = 1) =>
  b.cable('power-c13-c14', b.port(from, `outlet:${outlet}`), b.port(to, `power:${n}`), {
    label: `${from.name}>${to.name}/${n}`,
  });

/**
 * Two groups, a UPS on each, and a power strip behind the first. GW1 and AS1 hang on the first group; the
 * core switch CS1 has a supply on both sides. AS1 is connected to CS1 with two cables, AS2 with one.
 */
function network() {
  const { b, rack } = builder();
  const ups1 = b.device(rack, 'UPS1', supplier('ups', 500), 1);
  const ups2 = b.device(rack, 'UPS2', supplier('ups', 500), 2);
  const pdu = b.device(rack, 'PDU1', supplier('pdu', 1000), 3);
  const gw = b.device(rack, 'GW1', gateway, 20);
  const cs = b.device(rack, 'CS1', core, 18);
  const as1 = b.device(rack, 'AS1', access, 16);
  const as2 = b.device(rack, 'AS2', access, 14);
  const panel = b.device(rack, 'PP1', panelModel, 12);
  const mains = [1, 2].map((n) => b.endpoint(`Groep ${n}`, 'mains', { portType: 'schuko' }));
  const [group1, group2] = mains as [Endpoint, Endpoint];
  b.cable('power-schuko-c13', b.port(group1, 'port:1'), b.port(ups1, 'power:1'), { label: 'G1' });
  b.cable('power-schuko-c13', b.port(group2, 'port:1'), b.port(ups2, 'power:1'), { label: 'G2' });
  cord(b, ups1, 1, pdu);
  cord(b, pdu, 1, gw);
  cord(b, pdu, 2, as1);
  cord(b, ups1, 2, cs, 1);
  cord(b, ups2, 1, cs, 2);
  cord(b, ups2, 2, as2);

  const wire = (from: Device, a: string, to: Device, z: string, label: string) =>
    b.cable('dac', b.port(from, a), b.port(to, z), { label });
  wire(gw, 'sfp:1', cs, 'sfp:1', 'GW-CS');
  wire(cs, 'qsfp:1', as1, 'qsfp:1', 'LAG-1');
  wire(cs, 'qsfp:2', as1, 'qsfp:2', 'LAG-2');
  wire(cs, 'sfp:2', as2, 'sfp:1', 'CS-AS2');
  const attach = (sw: Device, n: number, name: string, poeWatts: number | null = null) => {
    const outlet = b.endpoint(`WCD-${name}`, 'wall_outlet');
    const endpoint = b.endpoint(name, poeWatts ? 'access_point' : 'workstation', { poeWatts });
    b.cable('cat6', b.port(sw, `copper:${n}`), b.port(panel, `copper:${n}`), { label: `P-${name}` });
    b.cable('cat6', b.port(panel, `copper:${n}:back`), b.port(outlet, 'port:1:back'));
    b.cable('cat6', b.port(outlet, 'port:1'), b.port(endpoint, 'port:1'));
    return endpoint;
  };
  attach(as1, 1, 'WP-1');
  attach(as1, 2, 'AP-1', 12);
  attach(as2, 3, 'WP-3');
  const wan = b.endpoint('Provider', 'provider');
  b.cable('cat6', b.port(gw, 'copper:1'), b.port(wan, 'port:1'), { label: 'WAN' });

  const byName = (name: string): OutageCause => {
    const device = b.dossier.devices.find((d) => d.name === name);
    const cable = b.dossier.cables.find((c) => c.label === name);
    const endpoint = b.dossier.endpoints.find((e) => e.name === name);
    if (device) return { kind: 'device', id: device.id };
    if (cable) return { kind: 'cable', id: cable.id };
    if (endpoint) return { kind: 'endpoint', id: endpoint.id };
    throw new Error(name);
  };
  const net = () => indexNetwork(b.dossier);
  /** "SW1 power+gateway" for everything that is lost. */
  const lost = (name: string) =>
    outageOf(net(), byName(name))
      .map(({ kind, id, ...loss }) => {
        const own = kind === 'device' ? net().devices.get(id) : net().endpoints.get(id);
        const what = [loss.power && 'power', loss.gateway && 'gateway'].filter(Boolean).join('+');
        return `${own?.name} ${what}`;
      })
      .toSorted();
  return { b, rack, net, lost, byName, ups1, ups2, pdu, gw, cs, as1, as2, panel, group1, group2 };
}

describe('outage of the network', () => {
  it('keeps working when one cable of a LAG or double uplink fails', () => {
    const { lost } = network();
    expect(lost('LAG-1')).toEqual([]);
    expect(lost('LAG-2')).toEqual([]);
  });

  it('loses everything behind a single uplink', () => {
    const { lost } = network();
    expect(lost('CS-AS2')).toEqual(['AS2 gateway', 'WP-3 gateway']);
  });

  it('does not count a port that was switched off as a second path', () => {
    const { b, cs, lost } = network();
    b.configure(b.port(cs, 'qsfp:2'), { adminState: 'off' });
    expect(lost('LAG-1')).toEqual(['AP-1 gateway', 'AS1 gateway', 'WP-1 gateway']);
    expect(lost('LAG-2')).toEqual([]);
  });

  it('follows a second route over another switch', () => {
    const { b, as1, as2, lost } = network();
    b.cable('dac', b.port(as1, 'sfp:2'), b.port(as2, 'sfp:2'));
    expect(lost('CS-AS2')).toEqual([]);
    expect(lost('CS1')).toEqual([
      'AP-1 gateway',
      'AS1 gateway',
      'AS2 gateway',
      'WP-1 gateway',
      'WP-3 gateway',
    ]);
  });

  it('counts a panel as something that can fail, and its cables too', () => {
    const { lost } = network();
    expect(lost('PP1')).toEqual(['AP-1 power+gateway', 'WP-1 gateway', 'WP-3 gateway']);
    expect(lost('P-AP-1')).toEqual(['AP-1 power+gateway']);
  });

  it('says that the provider is lost, and names an outlet only when nothing is behind it', () => {
    const { b, as1, lost } = network();
    expect(lost('WAN')).toEqual(['Provider gateway']);
    const spare = b.endpoint('WCD-leeg', 'wall_outlet');
    b.cable('cat6', b.port(as1, 'copper:5'), b.port(spare, 'port:1:back'), { label: 'leeg' });
    expect(lost('leeg')).toEqual(['WCD-leeg gateway']);
  });

  it('loses the gateway for everybody, unless there is a second one', () => {
    const { b, rack, cs, lost } = network();
    expect(lost('GW1')).toHaveLength(7);
    const second = b.device(rack, 'GW2', gatewayModel, 30);
    b.cable('cat6', b.port(second, 'copper:1'), b.port(cs, 'copper:8'));
    expect(lost('GW1')).toEqual(['Provider gateway']);
  });
});

describe('outage of the power', () => {
  it('keeps a device with two supplies on when one side fails', () => {
    const { lost } = network();
    // CS1 stays on, but the gateway hangs on the first UPS only.
    expect(lost('UPS1')).toEqual([
      'AP-1 power+gateway',
      'AS1 power+gateway',
      'AS2 gateway',
      'CS1 gateway',
      'GW1 power+gateway',
      'PDU1 power',
      'Provider gateway',
      'WP-1 gateway',
      'WP-3 gateway',
    ]);
    expect(lost('UPS2')).toEqual(['AS2 power+gateway', 'WP-3 gateway']);
  });

  it('follows the power from the group in the wall', () => {
    const { lost } = network();
    expect(lost('Groep 2')).toEqual(['AS2 power+gateway', 'UPS2 power', 'WP-3 gateway']);
    expect(lost('G2')).toEqual(lost('Groep 2'));
    expect(lost('UPS2>CS1/2')).toEqual([]);
    expect(lost('PDU1>AS1/1')).toEqual(['AP-1 power+gateway', 'AS1 power+gateway', 'WP-1 gateway']);
  });

  it('does not let two power strips keep each other alive', () => {
    const { b, rack, byName, net } = network();
    const [x, y] = [8, 9].map((u) => b.device(rack, `X${u}`, supplier('pdu', 1000), u)) as [Device, Device];
    cord(b, x, 1, y);
    cord(b, y, 1, x);
    expect(outageOf(net(), byName('UPS1')).some((l) => l.id === x.id)).toBe(false);
    expect(sharedSources(net(), x.id)).toContain(y.id);
  });

  it('assumes that a device without a recorded supply stays on, and says so', () => {
    const { b, rack, cs, net, lost } = network();
    const loose = b.device(rack, 'AS3', access, 25);
    b.cable('cat6', b.port(loose, 'copper:1'), b.port(cs, 'copper:2'));
    expect(lost('UPS2')).not.toContain('AS3 power+gateway');
    expect(outageBasis(net())).toEqual({ gateways: 1, withoutPower: [loose.id] });
    const unknown = listUnknowns(net(), b.dossier).filter((u) => u.kind === 'device_supply');
    expect(unknown.map((u) => u.place.name)).toEqual(['AS3']);
  });
});

describe('weakPoints', () => {
  it('lists what others depend on, the worst first', () => {
    const { net, b } = network();
    const names = weakPoints(net()).map(({ cause }) => {
      const { devices, cables, endpoints } = b.dossier;
      return (
        devices.find((d) => d.id === cause.id)?.name ??
        cables.find((c) => c.id === cause.id)?.label ??
        endpoints.find((e) => e.id === cause.id)?.name
      );
    });
    expect(names.slice(0, 2).toSorted()).toEqual(['G1', 'Groep 1']);
    expect(names).toEqual(expect.arrayContaining(['UPS1', 'GW1', 'CS1', 'GW-CS', 'CS-AS2', 'PP1', 'WAN']));
    for (const fine of ['LAG-1', 'LAG-2', 'UPS2>CS1/2', 'P-WP-1']) expect(names).not.toContain(fine);
  });

  it('can be shown as a filter', () => {
    const { net, byName, as2, cs } = network();
    const filter = { ...NO_FILTER, outage: byName('CS-AS2') };
    const members = filterMembers(net(), filter, () => []);
    expect([...(members?.deviceIds ?? [])]).toEqual([as2.id]);
    expect(members?.cableIds.has(byName('CS-AS2').id)).toBe(true);
    expect(members?.cableIds.has(byName('P-WP-3').id)).toBe(true);
    expect(members?.cableIds.has(byName('LAG-1').id)).toBe(false);
    expect(members?.deviceIds.has(cs.id)).toBe(false);
  });
});

describe('power', () => {
  const load = (n: ReturnType<typeof network>, name: string) => {
    const found = powerLoads(n.net()).find((l) => l.device.name === name);
    if (!found) throw new Error(name);
    return found;
  };

  it('adds up what is behind a UPS, through a power strip and once per device', () => {
    const n = network();
    expect(load(n, 'PDU1')).toMatchObject({ capacityWatts: 1000, maxWatts: 150, measuredWatts: null });
    expect(load(n, 'UPS1')).toMatchObject({ capacityWatts: 500, maxWatts: 350 });
    expect(load(n, 'UPS2')).toMatchObject({ capacityWatts: 500, maxWatts: 300 });
    expect(
      load(n, 'UPS1')
        .consumers.map((d) => d.name)
        .toSorted(),
    ).toEqual(['AS1', 'CS1', 'GW1']);
    expect(loadPercent(load(n, 'UPS1'), 350)).toBe(70);
  });

  it('prefers a meter over a sum, and says how much of a sum is missing', () => {
    const n = network();
    n.gw.measuredWatts = 20;
    n.as1.measuredWatts = 41;
    expect(load(n, 'UPS1')).toMatchObject({ measuredWatts: 61, measuredBy: 'sum', unmeasured: 1 });
    n.ups1.measuredWatts = 130;
    expect(load(n, 'UPS1')).toMatchObject({ measuredWatts: 130, measuredBy: 'meter', unmeasured: 0 });
  });

  const check = ({ b, net }: ReturnType<typeof network>, code: FindingCode, limit = 80) =>
    checkDossier(net(), b.dossier, { powerWarningPercent: limit }).filter((f) => f.code === code);

  it('warns from the chosen share of what a UPS can supply', () => {
    const n = network();
    expect(check(n, 'power_load')).toEqual([]);
    expect(check(n, 'power_load', 71)).toEqual([]);
    expect(check(n, 'power_load', 70)).toMatchObject([
      { severity: 'warning', values: { device: 'UPS1', basis: 'max', watts: 350, percent: 70 } },
    ]);
  });

  it('only calls it an error when more was measured than possible', () => {
    const n = network();
    n.ups1.measuredWatts = 520;
    expect(check(n, 'power_load')).toMatchObject([
      { severity: 'error', values: { device: 'UPS1', basis: 'measured', percent: 104 } },
    ]);
  });

  it('says when it cannot know', () => {
    const n = network();
    expect(check(n, 'power_load_unknown')).toEqual([]);
    n.as2.model = { ...n.as2.model, power: { ...n.as2.model.power, maxWatts: null } };
    expect(check(n, 'power_load_unknown')).toMatchObject([
      { severity: 'unverifiable', values: { device: 'UPS2', n: 1 }, places: [{}, { name: 'AS2' }] },
    ]);
  });

  it('warns when both supplies end at the same UPS, also through a power strip', () => {
    const n = network();
    expect(check(n, 'power_same_source')).toEqual([]);
    expect(sharedSources(n.net(), n.cs.id)).toEqual([]);
    const spare = n.b.device(n.rack, 'CS2', core, 28);
    cord(n.b, n.ups1, 5, spare, 1);
    cord(n.b, n.pdu, 5, spare, 2);
    expect(check(n, 'power_same_source')).toMatchObject([
      { severity: 'warning', values: { device: 'CS2', source: 'UPS1' } },
    ]);
    expect(sharedSources(n.net(), spare.id)).toEqual([n.ups1.id, n.group1.id]);
  });

  it('points at a second supply that is not plugged in', () => {
    const n = network();
    expect(check(n, 'power_one_feed')).toEqual([]);
    const spare = n.b.device(n.rack, 'CS2', core, 28);
    // Nothing recorded at all is something to find out, not a finding.
    expect(check(n, 'power_one_feed')).toEqual([]);
    cord(n.b, n.ups1, 5, spare, 1);
    expect(check(n, 'power_one_feed')).toMatchObject([{ severity: 'attention', values: { device: 'CS2' } }]);
  });
});

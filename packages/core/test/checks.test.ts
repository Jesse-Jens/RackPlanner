import type { Device, EndpointKind, Port, PortConfig, Vlan } from '@rackplanner/schema';
import { describe, expect, it } from 'vitest';
import {
  checkDossier,
  type DossierBuilder,
  Edit,
  type FindingCode,
  filterMembers,
  indexNetwork,
  judgeFindings,
  listUnknowns,
  NO_FILTER,
  type PortSettings,
  sameAddressKey,
  solvedFindings,
  tidySettings,
  UNKNOWN_SETTINGS,
  vlanMembers,
} from '../src/index.ts';
import { builder, gatewayModel, model, panelModel, switchModel } from './fixtures.ts';

const [first, ...others] = switchModel.blocks;
const poeSwitch = model({
  ...switchModel,
  blocks: [{ ...first, poeWatts: 15 }, ...others] as never,
  power: { inlets: ['c14'], maxWatts: 100, poeBudgetWatts: 30 },
});

type Settings = Partial<PortSettings>;
interface Small {
  b: DossierBuilder;
  gw: Device;
  sw: Device;
  panel: Device;
  vlans: Record<'management' | 'users' | 'guest' | 'iot', Vlan>;
  set: (port: Port, settings: Settings) => void;
  attach: (n: number, kind: EndpointKind, settings: Settings, poeWatts?: number | null) => Port;
}

/** A gateway, a switch and a panel where the checks have nothing to say. */
function small(): Small {
  const { b, rack } = builder();
  const gw = b.device(rack, 'GW1', gatewayModel, 10);
  const sw = b.device(rack, 'SW1', poeSwitch, 8);
  const panel = b.device(rack, 'PP1', panelModel, 6);
  const vlans = {
    management: b.vlan(10, 'Beheer', 'management', '#111111'),
    users: b.vlan(20, 'Kantoor', 'users', '#222222'),
    guest: b.vlan(30, 'Gasten', 'guest', '#333333'),
    iot: b.vlan(40, 'Sensoren', 'iot', '#444444'),
  };
  const set: Small['set'] = (port, settings) => {
    const known = b.dossier.portConfigs.find((c) => c.portId === port.id);
    if (known) Object.assign(known, settings);
    else b.configure(port, settings);
  };
  for (const device of [gw, sw]) {
    for (const port of b.dossier.ports) {
      if (port.deviceId === device.id && port.function === 'network') set(port, { adminState: 'off' });
    }
  }
  const trunk: Settings = {
    adminState: 'on',
    mode: 'trunk',
    nativeVlanId: vlans.management.id,
    allowedVlanMode: 'list',
    allowedVlanIds: Object.values(vlans).map((v) => v.id),
  };
  b.cable('dac', b.port(gw, 'sfp:1'), b.port(sw, 'sfp:1'), { label: 'U1' });
  set(b.port(gw, 'sfp:1'), trunk);
  set(b.port(sw, 'sfp:1'), trunk);
  const attach: Small['attach'] = (n, kind, settings, poeWatts = null) => {
    const outlet = b.endpoint(`WCD-${n}`, 'wall_outlet');
    const endpoint = b.endpoint(`${kind}-${n}`, kind, { poeWatts });
    const port = b.port(sw, `copper:${n}`);
    b.cable('cat6', port, b.port(panel, `copper:${n}`));
    b.cable('cat6', b.port(panel, `copper:${n}:back`), b.port(outlet, 'port:1:back'));
    b.cable('cat6', b.port(outlet, 'port:1'), b.port(endpoint, 'port:1'));
    set(port, { adminState: 'on', mode: 'access', poe: 'on', dot1x: 'on', ...settings });
    return port;
  };
  return { b, gw, sw, panel, vlans, set, attach };
}

const check = ({ b }: Pick<Small, 'b'>) => checkDossier(indexNetwork(b.dossier), b.dossier);
const codes = (s: Pick<Small, 'b'>) => check(s).map((f) => f.code);
const only = (s: Pick<Small, 'b'>, code: FindingCode) => check(s).filter((f) => f.code === code);

describe('checks of a drawing without mistakes', () => {
  it('has nothing to say', () => {
    const s = small();
    s.attach(1, 'workstation', { nativeVlanId: s.vlans.users.id });
    s.attach(2, 'access_point', { nativeVlanId: s.vlans.iot.id, dot1x: 'off' }, 12);
    expect(check(s)).toEqual([]);
  });

  it('never calls a port without settings fine', () => {
    const s = small();
    s.attach(1, 'workstation', {});
    s.b.dossier.portConfigs = [];
    const found = check(s);
    expect(found.length).toBeGreaterThan(0);
    expect(new Set(found.map((f) => f.severity))).toEqual(new Set(['unverifiable']));
    // One line per device, not one per port.
    expect(found.filter((f) => f.code === 'unused_unknown')).toHaveLength(2);
  });
});

describe('technical checks', () => {
  it('reports two devices in the same units and too little depth', () => {
    const { b, rack } = builder();
    const a = b.device(rack, 'A', switchModel, 5);
    b.device(rack, 'B', switchModel, 5);
    b.device(rack, 'C', model({ depthMm: 500 }), 9);
    b.device(rack, 'D', model({ depthMm: 300 }), 9, { mount: 'rear' });
    b.device(rack, 'E', model({ depthMm: null }), 12);
    const found = only({ b }, 'placement');
    expect(found.map((f) => [f.values.issue, f.severity, f.values.device, f.values.other])).toEqual([
      ['u_occupied', 'error', 'A', 'B'],
      ['depth_conflict', 'error', 'C', 'D'],
      ['depth_unknown', 'unverifiable', 'E', ''],
    ]);
    expect(found[0]?.places[0]).toEqual({ kind: 'device', id: a.id, name: 'A' });
    expect(found[0]?.rackIds).toEqual([rack.id]);
  });

  it('reports two racks with the same name in one site, not in two sites', () => {
    const { b, row } = builder();
    const away = b.row(b.room(b.site('Elders'), 'Kelder'), 'Rij');
    b.rack(away, { name: 'R1' });
    expect(only({ b }, 'rack_name_double')).toEqual([]);
    b.rack(row, { name: 'r1' });
    expect(only({ b }, 'rack_name_double')).toMatchObject([{ severity: 'error', values: { name: 'R1' } }]);
  });

  it('reports addresses that are used twice, in whatever notation', () => {
    const s = small();
    s.sw.managementIp = '192.0.2.10';
    s.gw.managementIp = '192.0.2.1';
    const printer = s.b.endpoint('PRN', 'printer', { ip: '2001:db8::1', mac: '00:00:5E:00:53:01' });
    expect(codes(s)).not.toContain('ip_double');
    printer.ip = '192.0.2.10';
    s.gw.mac = '00:00:5E:00:53:01';
    expect(only(s, 'ip_double')[0]?.places.map((p) => p.name)).toEqual(['SW1', 'PRN']);
    expect(only(s, 'mac_double')[0]?.values.address).toBe('00:00:5E:00:53:01');
    expect(sameAddressKey('2001:DB8:0:0::1')).toBe(sameAddressKey('2001:db8::0:1'));
    expect(sameAddressKey('::ffff:192.0.2.1')).toBe(sameAddressKey('::ffff:c000:201'));
    expect(sameAddressKey('2001:db8::1')).not.toBe(sameAddressKey('2001:db8::1:1'));
  });

  it('adds up PoE per switch and compares it with the budget', () => {
    const s = small();
    const iot = { nativeVlanId: s.vlans.iot.id, dot1x: 'off' } as const;
    s.attach(1, 'access_point', iot, 15);
    s.attach(2, 'access_point', iot, 15);
    expect(codes(s)).toEqual([]);
    const third = s.attach(3, 'camera', iot, 2);
    expect(only(s, 'poe_budget')).toMatchObject([
      { severity: 'error', values: { device: 'SW1', needed: 32, budget: 30 } },
    ]);
    // A port that is switched off does not use anything.
    s.set(third, { adminState: 'off' });
    expect(codes(s)).toEqual([]);
    s.sw.model = { ...s.sw.model, power: { ...s.sw.model.power, poeBudgetWatts: null } };
    expect(only(s, 'poe_budget_unknown')).toMatchObject([{ severity: 'unverifiable' }]);
  });

  it('compares the PoE demand of an endpoint with what its port can give', () => {
    const s = small();
    const iot = { nativeVlanId: s.vlans.iot.id, dot1x: 'off' } as const;
    const port = s.attach(1, 'access_point', iot, 15);
    expect(codes(s)).toEqual([]);
    const [endpoint] = s.b.dossier.endpoints.filter((e) => e.kind === 'access_point');
    Object.assign(endpoint ?? {}, { poeWatts: 25 });
    expect(only(s, 'poe_port_over')).toMatchObject([
      { severity: 'error', values: { port: 'SW1 · 1', needed: 25, max: 15 } },
    ]);
    s.set(port, { poe: 'off' });
    expect(codes(s)).toEqual(['poe_off']);
    Object.assign(endpoint ?? {}, { poeWatts: null });
    s.set(port, { poe: 'on' });
    expect(codes(s)).toEqual(['poe_need_unknown']);
    s.sw.model = switchModel;
    Object.assign(endpoint ?? {}, { poeWatts: 15 });
    expect(codes(s)).toEqual(['poe_port_none']);
  });

  it('compares both sides of a trunk', () => {
    const s = small();
    const [near, far] = [s.b.port(s.sw, 'sfp:1'), s.b.port(s.gw, 'sfp:1')];
    const { management, users, guest, iot } = s.vlans;
    s.set(near, { allowedVlanIds: [management.id, users.id] });
    expect(only(s, 'trunk_vlans')).toMatchObject([
      { severity: 'warning', values: { a: 'GW1 · 1', b: 'SW1 · 1', onlyA: '30, 40', onlyB: '' } },
    ]);
    s.set(near, { allowedVlanIds: [iot.id, guest.id, users.id, management.id], nativeVlanId: users.id });
    expect(codes(s)).toEqual(['trunk_native']);
    s.set(near, { mode: 'access' });
    expect(codes(s)).toEqual(['trunk_mode']);
    s.set(near, { mode: 'trunk', nativeVlanId: null });
    expect(codes(s)).toEqual(['trunk_unknown']);
    s.set(near, { nativeVlanId: management.id, allowedVlanMode: 'all', allowedVlanIds: [] });
    expect(only(s, 'trunk_vlans')[0]?.values).toMatchObject({ onlyA: '', onlyB: '*' });
    s.set(near, { adminState: 'off' });
    expect(codes(s)).toEqual([]);
    expect(far.id).not.toBe(near.id);
  });

  it('reports a trunk to a switch without settings, but not to a server', () => {
    const s = small();
    s.b.dossier.portConfigs = s.b.dossier.portConfigs.filter((c) => c.portId !== s.b.port(s.gw, 'sfp:1').id);
    expect(codes(s)).toEqual(expect.arrayContaining(['trunk_unknown', 'settings_unknown']));
    s.gw.model = model({ ...switchModel, category: 'server' });
    expect(codes(s)).toEqual([]);
  });

  it('reports a panel port with nothing behind it and a fixed cable that leads nowhere', () => {
    const s = small();
    const { b, panel, sw, vlans } = s;
    s.attach(1, 'workstation', { nativeVlanId: vlans.users.id });
    expect(codes(s)).toEqual([]);
    b.cable('cat6', b.port(sw, 'copper:2'), b.port(panel, 'copper:2'));
    b.cable('cat6', b.port(panel, 'copper:3:back'), null, { label: 'V-3' });
    expect(only(s, 'panel_rear_missing')).toMatchObject([{ values: { device: 'PP1', n: 1 } }]);
    expect(only(s, 'fixed_cable_open')).toMatchObject([{ values: { cable: 'V-3' } }]);
  });

  it('repeats what is unusual about a cable', () => {
    const { b, rack } = builder();
    const [x, y] = [b.device(rack, 'A', switchModel, 5), b.device(rack, 'B', switchModel, 7)];
    b.cable('fiber-om4', b.port(x, 'sfp:1'), b.port(y, 'sfp:1'));
    expect(only({ b }, 'connection').map((f) => [f.values.issue, f.severity])).toEqual([
      ['transceiver_unknown', 'unverifiable'],
      ['transceiver_unknown', 'unverifiable'],
    ]);
  });
});

describe('security checks', () => {
  it('reports unused ports that are on, also behind an empty outlet', () => {
    const s = small();
    s.set(s.b.port(s.sw, 'copper:5'), { adminState: 'on' });
    const outlet = s.b.endpoint('WCD-6', 'wall_outlet');
    const port = s.b.port(s.sw, 'copper:6');
    s.b.cable('cat6', port, s.b.port(outlet, 'port:1:back'));
    s.set(port, { adminState: 'on', mode: 'access', nativeVlanId: s.vlans.guest.id });
    expect(check(s)).toMatchObject([
      { code: 'unused_on', group: 'security', severity: 'warning', values: { device: 'SW1', n: 2 } },
    ]);
    s.set(port, { adminState: 'off' });
    s.set(s.b.port(s.sw, 'copper:5'), { adminState: 'unknown' });
    expect(codes(s)).toEqual(['unused_unknown']);
  });

  it('reports VLAN 1 for users or management, not for something else', () => {
    const s = small();
    const vlan = s.b.vlan(1, 'Standaard', 'other', '#555555');
    expect(codes(s)).toEqual([]);
    s.attach(1, 'workstation', { nativeVlanId: vlan.id });
    expect(only(s, 'vlan1')).toMatchObject([{ values: { n: 1 } }]);
    vlan.vid = 5;
    expect(codes(s)).toEqual([]);
    Object.assign(vlan, { vid: 1, purpose: 'management' });
    expect(codes(s)).toContain('vlan1');
  });

  it('reports a trunk that allows every VLAN', () => {
    const s = small();
    for (const device of [s.sw, s.gw]) s.set(s.b.port(device, 'sfp:1'), { allowedVlanMode: 'all' });
    expect(codes(s)).toEqual(['trunk_all', 'trunk_all']);
    s.set(s.b.port(s.sw, 'sfp:1'), { allowedVlanMode: 'unknown' });
    expect(only(s, 'trunk_allowed_unknown')).toMatchObject([{ severity: 'unverifiable' }]);
  });

  it('reports the management VLAN on a workplace or an outlet', () => {
    const s = small();
    s.attach(1, 'workstation', { nativeVlanId: s.vlans.management.id });
    s.attach(2, 'access_point', { nativeVlanId: s.vlans.management.id, dot1x: 'off' }, 10);
    expect(check(s).map((f) => [f.code, f.severity])).toEqual([
      ['management_workplace', 'error'],
      ['management_outlet', 'warning'],
    ]);
    // Straight into the switch there is no outlet that somebody else can use.
    const server = s.b.endpoint('NAS', 'server');
    s.b.cable('cat6', s.b.port(s.sw, 'copper:3'), s.b.port(server, 'port:1'));
    s.set(s.b.port(s.sw, 'copper:3'), {
      adminState: 'on',
      mode: 'access',
      nativeVlanId: s.vlans.management.id,
    });
    expect(codes(s)).toHaveLength(2);
  });

  it('mentions user ports without 802.1X once per switch', () => {
    const s = small();
    const users = { nativeVlanId: s.vlans.users.id };
    s.attach(1, 'workstation', { ...users, dot1x: 'off' });
    const [before] = only(s, 'no_dot1x');
    s.attach(2, 'printer', { ...users, dot1x: 'off' });
    s.attach(3, 'workstation', { ...users, dot1x: 'unknown' });
    s.attach(4, 'printer', { nativeVlanId: s.vlans.iot.id, dot1x: 'off' });
    expect(check(s).map((f) => [f.code, f.severity, f.values.n])).toEqual([
      ['no_dot1x', 'attention', 2],
      ['dot1x_unknown', 'unverifiable', 1],
    ]);
    // Accepting it is one decision for the switch, so another port does not bring it back.
    expect(only(s, 'no_dot1x')[0]?.key).toBe(before?.key);
  });

  it('reports guests, sensors and cameras between users or management', () => {
    const s = small();
    s.attach(1, 'iot', { nativeVlanId: s.vlans.users.id });
    s.attach(2, 'guest', { nativeVlanId: s.vlans.management.id });
    s.attach(3, 'guest', { nativeVlanId: s.vlans.guest.id });
    s.attach(4, 'iot', { nativeVlanId: s.vlans.iot.id });
    expect(only(s, 'exposed_device').map((f) => [f.values.endpoint, f.severity])).toEqual([
      ['guest-2', 'error'],
      ['iot-1', 'warning'],
    ]);
  });
});

describe('decisions about findings', () => {
  const trunkAll = () => {
    const s = small();
    for (const device of [s.sw, s.gw]) s.set(s.b.port(device, 'sfp:1'), { allowedVlanMode: 'all' });
    return s;
  };
  it('remembers a reason for one finding and drops decisions about what is gone', () => {
    const s = trunkAll();
    const net = indexNetwork(s.b.dossier);
    const findings = checkDossier(net, s.b.dossier);
    const [one] = findings;
    if (!one) throw new Error('no findings');
    let n = 0;
    const edit = new Edit(s.b.dossier, net, () => `new-${++n}`);
    const keys = new Set(findings.map((f) => f.key));
    edit.accept('gone', 'Was once a reason', 'Test', new Set(['gone']));
    edit.accept(one.key, 'Only two switches', 'Test', keys);
    const dossier = { ...s.b.dossier, acceptances: edit.all('acceptances') };
    expect(judgeFindings(findings, dossier).map((f) => f.acceptance?.reason ?? null)).toEqual([
      'Only two switches',
      null,
    ]);
    expect(dossier.acceptances).toHaveLength(1);
  });

  it('knows what a change solved', () => {
    const s = trunkAll();
    const before = check(s);
    const solved = () =>
      solvedFindings(before, check(s), indexNetwork(s.b.dossier), s.b.dossier).map((f) => f.values.port);
    expect(solved()).toEqual([]);
    s.set(s.b.port(s.sw, 'sfp:1'), { allowedVlanMode: 'list' });
    expect(solved()).toEqual(['SW1 · 1']);
    // Taking the switch off the drawing does not solve anything.
    s.b.dossier.devices = s.b.dossier.devices.filter((d) => d !== s.sw);
    s.b.dossier.ports = s.b.dossier.ports.filter((p) => p.deviceId !== s.sw.id);
    expect(solved()).toEqual([]);
  });
});

describe('settings of ports', () => {
  it('drops what has no meaning in the chosen mode', () => {
    const all: PortSettings = {
      ...UNKNOWN_SETTINGS,
      mode: 'trunk',
      nativeVlanId: 'a',
      allowedVlanMode: 'list',
      allowedVlanIds: ['a', 'b', 'a'],
    };
    expect(tidySettings(all).allowedVlanIds).toEqual(['a', 'b']);
    expect(tidySettings({ ...all, allowedVlanMode: 'all' }).allowedVlanIds).toEqual([]);
    expect(tidySettings({ ...all, mode: 'access' })).toMatchObject({
      nativeVlanId: 'a',
      allowedVlanMode: 'unknown',
      allowedVlanIds: [],
    });
    expect(tidySettings({ ...all, mode: 'routed' }).nativeVlanId).toBeNull();
  });

  it('sets several ports in one step and leaves the rest of their settings alone', () => {
    const s = small();
    const ports = [1, 2].map((n) => s.b.port(s.sw, `copper:${n}`));
    s.set(ports[0] as Port, { description: 'Balie' });
    s.b.dossier.portConfigs = s.b.dossier.portConfigs.filter((c) => c.portId !== ports[1]?.id);
    const edit = new Edit(s.b.dossier, indexNetwork(s.b.dossier), () => 'x');
    edit.configure(
      ports.map((p) => p.id),
      { mode: 'access', nativeVlanId: s.vlans.users.id },
    );
    expect(edit.changes.map((c) => c.op)).toEqual(['update', 'insert']);
    const [a, b] = ports.map((p) => edit.get('portConfigs', p.id) as PortConfig);
    expect(a).toMatchObject({ adminState: 'off', description: 'Balie', nativeVlanId: s.vlans.users.id });
    expect(b).toMatchObject({ adminState: 'unknown', description: '', mode: 'access' });
  });
});

describe('what still has to be found out', () => {
  it('lists unknown values with their rack, and nothing that is known to be off', () => {
    const s = small();
    const kinds = listUnknowns(indexNetwork(s.b.dossier), s.b.dossier).map((u) => u.kind);
    expect(kinds.toSorted()).toEqual(['cable_length', 'device_power', 'device_supply', 'device_supply']);
    const port = s.attach(1, 'camera', { nativeVlanId: s.vlans.iot.id, dot1x: 'unknown' });
    s.set(s.b.port(s.sw, 'copper:7'), { adminState: 'unknown' });
    const unknowns = listUnknowns(indexNetwork(s.b.dossier), s.b.dossier);
    const of = (kind: string) => unknowns.filter((u) => u.kind === kind).map((u) => u.place.name);
    expect(of('port_dot1x')).toEqual(['SW1 · 1']);
    expect(of('port_state')).toEqual(['SW1 · 7']);
    expect(of('endpoint_poe')).toEqual(['camera-1']);
    const rackIds = [s.b.dossier.racks[0]?.id];
    // An endpoint belongs to the rack it is connected to.
    expect(unknowns.find((u) => u.kind === 'endpoint_poe')?.rackIds).toEqual(rackIds);
    expect(port.deviceId).toBe(s.sw.id);
  });
});

describe('filters', () => {
  it('follows a VLAN over access ports and trunks', () => {
    const s = small();
    const port = s.attach(1, 'workstation', { nativeVlanId: s.vlans.users.id });
    s.attach(2, 'guest', { nativeVlanId: s.vlans.guest.id });
    const { portIds, cableIds } = vlanMembers(indexNetwork(s.b.dossier), s.vlans.users.id);
    expect(portIds.has(port.id)).toBe(true);
    // Three cables to the workstation and the uplink; the guest is not on it.
    expect(cableIds.size).toBe(4);
  });

  it('combines wishes and finds problems', () => {
    const s = small();
    s.attach(1, 'workstation', { nativeVlanId: s.vlans.management.id });
    s.attach(2, 'workstation', { nativeVlanId: s.vlans.users.id });
    const net = indexNetwork(s.b.dossier);
    const members = (filter: Partial<typeof NO_FILTER>) =>
      filterMembers(net, { ...NO_FILTER, ...filter }, () => check(s));
    expect(members({})).toBeNull();
    expect(members({ cableKind: 'dac' })?.cableIds.size).toBe(1);
    expect(members({ cableKind: 'cat6' })?.cableIds.size).toBe(6);
    expect(members({ cableKind: 'cat6', vlanId: s.vlans.users.id })?.cableIds.size).toBe(3);
    expect(members({ deviceId: s.panel.id })?.cableIds.size).toBe(4);
    const problems = members({ problems: true });
    expect(problems?.portIds.has(s.b.port(s.sw, 'copper:1').id)).toBe(true);
    expect(problems?.portIds.has(s.b.port(s.sw, 'copper:2').id)).toBe(false);
  });
});

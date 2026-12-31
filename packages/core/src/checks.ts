import {
  DEFAULT_SETTINGS,
  type Dossier,
  type EndpointKind,
  type Settings,
  type Vlan,
} from '@rackplanner/schema';
import { originalIds } from './copy.ts';
import { portLabel } from './names.ts';
import type { NetworkIndex } from './network.ts';
import { checkRack } from './placement.ts';
import { type Wire, wiresOf } from './port-settings.ts';
import { loadPercent, powerLoads, powerNodes, sharedSources } from './power.ts';
import { displayU } from './units.ts';
import { checkCable } from './validate.ts';

/**
 * The technical and security checks of a drawing. They look at what was recorded, not at the network
 * itself. Whatever cannot be judged because data is missing is reported as "unverifiable", so that an
 * empty list never means more than it should.
 */

/** From worst to least. "attention" is worth talking about, but not a mistake. */
export const FINDING_SEVERITIES = ['error', 'warning', 'attention', 'unverifiable'] as const;
export type FindingSeverity = (typeof FINDING_SEVERITIES)[number];

export const FINDING_CODES = [
  'placement',
  'rack_name_double',
  'ip_double',
  'mac_double',
  'connection',
  'poe_budget',
  'poe_budget_unknown',
  'poe_need_unknown',
  'poe_port_over',
  'poe_port_none',
  'poe_off',
  'power_load',
  'power_load_unknown',
  'power_same_source',
  'power_one_feed',
  'trunk_vlans',
  'trunk_native',
  'trunk_mode',
  'trunk_unknown',
  'panel_rear_missing',
  'fixed_cable_open',
  'unused_on',
  'unused_unknown',
  'vlan1',
  'trunk_all',
  'trunk_allowed_unknown',
  'management_workplace',
  'management_outlet',
  'no_dot1x',
  'dot1x_unknown',
  'exposed_device',
  'settings_unknown',
] as const;
export type FindingCode = (typeof FINDING_CODES)[number];

export type PlaceKind = 'rack' | 'device' | 'port' | 'cable' | 'endpoint' | 'vlan';
export interface Place {
  kind: PlaceKind;
  id: string;
  /** As it was called when the check ran. */
  name: string;
}

export interface Finding {
  /** The same as long as the situation is the same. When it changes, somebody has to look again. */
  key: string;
  code: FindingCode;
  group: 'technical' | 'security';
  severity: FindingSeverity;
  /** For the text: names, numbers, and for placement and connections which problem it is. */
  values: Record<string, string | number>;
  /** Where to look, the most important place first. */
  places: Place[];
  rackIds: string[];
}

/** Short and the same for the same ids, whatever their order. Not meant to keep anything secret. */
function fingerprint(ids: readonly string[]): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (const char of ids.toSorted().join('|')) {
    const code = char.charCodeAt(0);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  return ((a >>> 0) * 2 ** 21 + ((b >>> 0) >>> 11)).toString(36);
}

/** IPv6 can be written in several ways; addresses are the same when all their groups are. */
export function sameAddressKey(ip: string): string {
  if (!ip.includes(':')) return ip;
  const mapped = ip.replace(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/, (_, ...p) => {
    const [w, x, y, z] = p.slice(0, 4).map(Number) as [number, number, number, number];
    return `${((w << 8) | x).toString(16)}:${((y << 8) | z).toString(16)}`;
  });
  const [head = '', tail] = mapped.toLowerCase().split('::');
  const groups = (text: string) => (text === '' ? [] : text.split(':'));
  const [left, right] = [groups(head), groups(tail ?? '')];
  const zeros = Array.from({ length: Math.max(0, 8 - left.length - right.length) }, () => '0');
  return [...left, ...(tail === undefined ? [] : zeros), ...right]
    .map((g) => Number.parseInt(g, 16).toString(16))
    .join(':');
}

type Found = Pick<Finding, 'code' | 'severity' | 'places'> & {
  /** What makes it this finding and no other. The places when left out. */
  key?: readonly (string | number)[];
  values?: Finding['values'];
};

const SECURITY: ReadonlySet<FindingCode> = new Set([
  'unused_on',
  'unused_unknown',
  'vlan1',
  'trunk_all',
  'trunk_allowed_unknown',
  'management_workplace',
  'management_outlet',
  'no_dot1x',
  'dot1x_unknown',
  'exposed_device',
  'settings_unknown',
]);

export function rackIdsOf(net: NetworkIndex, places: readonly Pick<Place, 'kind' | 'id'>[]): string[] {
  const ofPort = (id: string | null) => net.devices.get(net.ports.get(id ?? '')?.deviceId ?? '')?.rackId;
  const ids = places.flatMap(({ kind, id }) => {
    if (kind === 'rack') return [id];
    if (kind === 'device') return [net.devices.get(id)?.rackId];
    if (kind === 'port') return [ofPort(id)];
    if (kind === 'cable') return (net.endsByCable.get(id) ?? []).map((e) => ofPort(e.portId));
    return [];
  });
  return [...new Set(ids.filter((id) => id !== undefined))];
}

export function checkDossier(
  net: NetworkIndex,
  dossier: Dossier,
  settings: Pick<Settings, 'powerWarningPercent'> = DEFAULT_SETTINGS,
): Finding[] {
  const vlans = new Map(dossier.vlans.map((v) => [v.id, v]));
  const at = {
    rack: (id: string): Place => ({ kind: 'rack', id, name: net.racks.get(id)?.name ?? '?' }),
    device: (id: string): Place => ({ kind: 'device', id, name: net.devices.get(id)?.name ?? '?' }),
    port: (id: string): Place => ({ kind: 'port', id, name: portLabel(net, id) }),
    cable: (id: string): Place => ({ kind: 'cable', id, name: net.cables.get(id)?.label || '–' }),
    endpoint: (id: string): Place => ({ kind: 'endpoint', id, name: net.endpoints.get(id)?.name ?? '?' }),
    vlan: (v: Vlan): Place => ({ kind: 'vlan', id: v.id, name: `${v.vid} ${v.name}` }),
  };
  const originals = originalIds(dossier);
  const first = <T>(id: T) => originals.get(id as string) ?? id;
  const context: Context = { net, dossier, vlans, at, first };
  const found = [
    ...checkPlaces(context),
    ...checkAddresses(context),
    ...checkCabling(context),
    ...checkPoe(context),
    ...checkPower(context, settings.powerWarningPercent),
    ...checkTrunks(context),
    ...checkSecurity(context),
  ];
  const order = (f: Finding) => FINDING_SEVERITIES.indexOf(f.severity);
  return found
    .map(({ key, values = {}, ...rest }): Finding => {
      const parts = key ?? rest.places.map((p) => p.id);
      return {
        ...rest,
        values,
        key: [rest.code, ...parts.map(first)].join('|'),
        group: SECURITY.has(rest.code) ? 'security' : 'technical',
        rackIds: rackIdsOf(net, rest.places),
      };
    })
    .toSorted((a, b) => order(a) - order(b));
}

interface Context {
  net: NetworkIndex;
  dossier: Dossier;
  vlans: Map<string, Vlan>;
  /**
   * Keys are made of the ids of the first records, so a decision about a finding still counts in a copy of
   * the drawing. Anything that is no id of a copied record stays what it is.
   */
  first: <T>(id: T) => T | string;
  at: Record<Exclude<PlaceKind, 'vlan'>, (id: string) => Place> & { vlan: (v: Vlan) => Place };
}

/** One finding per device for something that concerns several of its ports. */
function perDevice(
  { at, first }: Context,
  wires: readonly Wire[],
  finding: Pick<Found, 'code' | 'severity'>,
  options: { anyPorts?: boolean; values?: (wires: readonly Wire[]) => Found['values'] } = {},
): Found[] {
  return [...Map.groupBy(wires, (w) => w.device.id)].map(([deviceId, own]) => ({
    ...finding,
    places: [at.device(deviceId), ...own.map((w) => at.port(w.port.id))],
    key: options.anyPorts ? [deviceId] : [deviceId, fingerprint(own.map((w) => first(w.port.id)))],
    values: { device: at.device(deviceId).name, n: own.length, ...options.values?.(own) },
  }));
}

// Technical

function checkPlaces({ net, dossier, at, first }: Context): Found[] {
  const found: Found[] = [];
  for (const rack of dossier.racks) {
    for (const issue of checkRack(rack, net.devicesByRack.get(rack.id) ?? [])) {
      const { code, severity, deviceId, ...rest } = issue;
      const more = rest as Partial<
        Record<'u' | 'neededMm' | 'availableMm' | 'depthMm', number> & { otherId: string | null }
      >;
      const others = more.otherId ? [at.device(more.otherId)] : [];
      const places = [at.device(deviceId), ...others];
      const unknown = places.filter((p) => net.devices.get(p.id)?.model.depthMm === null);
      found.push({
        code: 'placement',
        severity,
        places: [...places, at.rack(rack.id)],
        key: [code, ...places.map((p) => first(p.id)).toSorted(), more.neededMm ?? more.depthMm ?? ''],
        values: {
          issue: code,
          rack: rack.name,
          device: at.device(deviceId).name,
          other: others[0]?.name ?? '',
          names: unknown.map((p) => p.name).join(', '),
          u: more.u === undefined ? 0 : displayU(rack, more.u),
          needed: more.neededMm ?? 0,
          available: more.availableMm ?? 0,
          depth: more.depthMm ?? 0,
        },
      });
    }
  }
  for (const [, racks] of Map.groupBy(dossier.racks, (r) => `${r.siteId}|${r.name.trim().toLowerCase()}`)) {
    if (racks.length < 2) continue;
    found.push({
      code: 'rack_name_double',
      severity: 'error',
      places: racks.map((r) => at.rack(r.id)),
      values: { name: racks[0]?.name ?? '' },
    });
  }
  return found;
}

function checkAddresses({ dossier, at }: Context): Found[] {
  const holders = [
    ...dossier.devices.map((d) => ({ place: at.device(d.id), ip: d.managementIp, mac: d.mac })),
    ...dossier.endpoints.map((e) => ({ place: at.endpoint(e.id), ip: e.ip, mac: e.mac })),
  ];
  const double = (code: 'ip_double' | 'mac_double', of: (h: (typeof holders)[number]) => string | null) =>
    [...Map.groupBy(holders, (h) => of(h) ?? '')].flatMap(([address, own]): Found[] =>
      address === '' || own.length < 2
        ? []
        : [
            {
              code,
              severity: 'error',
              places: own.map((h) => h.place),
              values: { address: (code === 'ip_double' ? own[0]?.ip : address) ?? address },
            },
          ],
    );
  return [...double('ip_double', (h) => h.ip && sameAddressKey(h.ip)), ...double('mac_double', (h) => h.mac)];
}

const PANELS = new Set(['patch_panel', 'fiber_panel']);
const isRear = (modelKey: string) => modelKey.endsWith(':back');

function checkCabling(context: Context): Found[] {
  const { net, dossier, at, first } = context;
  const found: Found[] = [];
  for (const cable of dossier.cables) {
    for (const issue of checkCable(net, cable)) {
      found.push({
        code: 'connection',
        severity: issue.severity,
        places: [at.cable(cable.id), ...(issue.portId ? [at.port(issue.portId)] : [])],
        key: [issue.code, cable.id, issue.portId ?? ''],
        values: { issue: issue.code, port: portLabel(net, issue.portId), cable: cable.label || '–' },
      });
    }
  }
  for (const device of dossier.devices) {
    if (!PANELS.has(device.model.category)) continue;
    const halfway: string[] = [];
    for (const port of net.portsByOwner.get(device.id) ?? []) {
      if (!port.pairedPortId) continue;
      const end = net.endByPort.get(port.id);
      if (!isRear(port.modelKey)) {
        if (end && !net.endByPort.has(port.pairedPortId)) halfway.push(port.id);
        continue;
      }
      const others = end ? (net.endsByCable.get(end.cableId) ?? []).filter((e) => e.id !== end.id) : [];
      if (end && others.every((e) => e.portId === null)) {
        found.push({
          code: 'fixed_cable_open',
          severity: 'warning',
          places: [at.port(port.id), at.cable(end.cableId)],
          values: { port: portLabel(net, port.id), cable: net.cables.get(end.cableId)?.label || '–' },
        });
      }
    }
    if (halfway.length === 0) continue;
    found.push({
      code: 'panel_rear_missing',
      severity: 'warning',
      places: [at.device(device.id), ...halfway.map(at.port)],
      key: [device.id, fingerprint(halfway.map(first))],
      values: { device: device.name, n: halfway.length },
    });
  }
  return found;
}

/** Endpoints that usually get their power over the network cable. */
const USUALLY_POE: ReadonlySet<EndpointKind> = new Set(['phone', 'access_point', 'camera']);
const isOff = (w: Wire) => w.config?.adminState === 'off';

function checkPoe(context: Context): Found[] {
  const { at } = context;
  const found: Found[] = [];
  const noNeed: Wire[] = [];
  for (const [deviceId, wires] of Map.groupBy(wiresOf(context.net), (w) => w.device.id)) {
    let total = 0;
    const fed: Wire[] = [];
    for (const wire of wires) {
      if (isOff(wire)) continue;
      const max = wire.placed.poeWatts;
      const port = at.port(wire.port.id);
      if (
        max !== null &&
        wire.config?.poe !== 'off' &&
        wire.endpoints.some((e) => e.poeWatts === null && USUALLY_POE.has(e.kind))
      ) {
        noNeed.push(wire);
      }
      const needed = wire.endpoints.reduce((sum, e) => sum + (e.poeWatts ?? 0), 0);
      if (needed === 0) continue;
      const values = { port: port.name, needed, max: max ?? 0, endpoint: wire.endpoints[0]?.name ?? '' };
      const places = [port, ...wire.endpoints.map((e) => at.endpoint(e.id))];
      const key = [wire.port.id, needed];
      if (max === null) {
        found.push({ code: 'poe_port_none', severity: 'warning', places, key, values });
        continue;
      }
      if (wire.config?.poe === 'off') {
        found.push({ code: 'poe_off', severity: 'warning', places, key, values });
        continue;
      }
      if (needed > max) {
        found.push({ code: 'poe_port_over', severity: 'error', places, key: [...key, max], values });
      }
      total += needed;
      fed.push(wire);
    }
    if (fed.length === 0) continue;
    const budget = wires[0]?.device.model.power.poeBudgetWatts ?? null;
    const needed = Math.round(total * 10) / 10;
    const values = { device: at.device(deviceId).name, needed, budget: budget ?? 0, n: fed.length };
    const places = [at.device(deviceId)];
    if (budget === null) {
      found.push({ code: 'poe_budget_unknown', severity: 'unverifiable', places, values });
    } else if (needed > budget) {
      const key = [deviceId, needed, budget];
      found.push({ code: 'poe_budget', severity: 'error', places, key, values });
    }
  }
  return [...found, ...perDevice(context, noNeed, { code: 'poe_need_unknown', severity: 'unverifiable' })];
}

/** A UPS or power strip that has to supply a lot, and devices whose second supply does not help. */
function checkPower({ net, at }: Context, warnFrom: number): Found[] {
  const found: Found[] = [];
  for (const load of powerLoads(net)) {
    const { device, capacityWatts, consumers, unknown, maxWatts, measuredWatts } = load;
    if (consumers.length === 0) continue;
    const places = [at.device(device.id)];
    const measured = measuredWatts === null ? null : loadPercent(load, measuredWatts);
    // What was measured is what counts. The sum of the maxima is hardly ever reached, so it only warns.
    const byMeasure = measured !== null && measured >= warnFrom;
    const percent = byMeasure ? measured : loadPercent(load, maxWatts);
    if (percent !== null && percent >= warnFrom) {
      const watts = byMeasure ? (measuredWatts ?? 0) : maxWatts;
      const basis = byMeasure ? 'measured' : 'max';
      found.push({
        code: 'power_load',
        severity: byMeasure && percent > 100 ? 'error' : 'warning',
        places,
        key: [device.id, basis, watts, capacityWatts ?? ''],
        values: { device: device.name, basis, watts, percent, capacity: capacityWatts ?? 0, limit: warnFrom },
      });
    }
    if (capacityWatts === null || unknown.length > 0) {
      found.push({
        code: 'power_load_unknown',
        severity: 'unverifiable',
        places: [...places, ...unknown.map((d) => at.device(d.id))],
        key: [device.id],
        values: { device: device.name, capacity: capacityWatts ?? 0, n: unknown.length },
      });
    }
  }
  for (const { device, inlets, feeds } of powerNodes(net).values()) {
    if (inlets < 2 || feeds.length === 0) continue;
    if (feeds.length === 1) {
      found.push({
        code: 'power_one_feed',
        severity: 'attention',
        places: [at.device(device.id)],
        values: { device: device.name, n: inlets },
      });
      continue;
    }
    const shared = sharedSources(net, device.id).find((id) => net.devices.has(id));
    if (!shared) continue;
    found.push({
      code: 'power_same_source',
      severity: 'warning',
      places: [at.device(device.id), at.device(shared)],
      values: { device: device.name, source: at.device(shared).name },
    });
  }
  return found;
}

const vidsText = (ids: readonly string[], vlans: ReadonlyMap<string, Vlan>) =>
  ids
    .flatMap((id) => vlans.get(id)?.vid ?? [])
    .toSorted((a, b) => a - b)
    .join(', ');

function checkTrunks({ net, vlans, at }: Context): Found[] {
  const found: Found[] = [];
  const wires = new Map(wiresOf(net).map((w) => [w.port.id, w]));
  for (const a of wires.values()) {
    for (const end of a.far) {
      const b = end.reason === 'device' ? wires.get(end.portId ?? '') : undefined;
      // Every link is seen from both sides, so look at it once.
      if (!b || a.port.id >= b.port.id || isOff(a) || isOff(b)) continue;
      const [x, y] = [a.config, b.config];
      if (x?.mode !== 'trunk' && y?.mode !== 'trunk') continue;
      const [trunk, other] = x?.mode === 'trunk' ? [a, b] : [b, a];
      const places = [at.port(trunk.port.id), at.port(other.port.id)];
      const values = { a: places[0]?.name ?? '', b: places[1]?.name ?? '' };
      const add = (code: Found['code'], severity: FindingSeverity, more: Found['values'] = {}) =>
        found.push({ code, severity, places, values: { ...values, ...more } });

      const [own, far] = [trunk.config, other.config];
      if (!own) continue;
      if (!far || far.mode === 'unknown') {
        // A server is not always worth recording; between two switches it is.
        if (other.forwards) add('trunk_unknown', 'unverifiable');
        continue;
      }
      if (far.mode !== 'trunk') {
        add('trunk_mode', 'error', { mode: far.mode });
        continue;
      }
      const incomplete =
        own.nativeVlanId === null ||
        far.nativeVlanId === null ||
        own.allowedVlanMode === 'unknown' ||
        far.allowedVlanMode === 'unknown';
      if (own.nativeVlanId !== null && far.nativeVlanId !== null && own.nativeVlanId !== far.nativeVlanId) {
        const vid = (id: string) => vlans.get(id)?.vid ?? '?';
        add('trunk_native', 'error', { nativeA: vid(own.nativeVlanId), nativeB: vid(far.nativeVlanId) });
      }
      if (own.allowedVlanMode !== 'unknown' && far.allowedVlanMode !== 'unknown') {
        const list = (c: typeof own) => (c.allowedVlanMode === 'all' ? null : c.allowedVlanIds);
        const [here, there] = [list(own), list(far)];
        const onlyIn = (p: string[] | null, q: string[] | null) =>
          p === null
            ? q === null
              ? ''
              : '*'
            : q === null
              ? ''
              : vidsText(
                  p.filter((v) => !q.includes(v)),
                  vlans,
                );
        const [onlyA, onlyB] = [onlyIn(here, there), onlyIn(there, here)];
        if (onlyA || onlyB) {
          found.push({
            code: 'trunk_vlans',
            severity: 'warning',
            places,
            key: [...places.map((p) => p.id), onlyA, onlyB],
            values: { ...values, onlyA, onlyB },
          });
        }
      }
      if (incomplete) add('trunk_unknown', 'unverifiable');
    }
  }
  return found;
}

// Security

const WORKPLACES: ReadonlySet<EndpointKind> = new Set(['workstation', 'phone', 'printer']);
/** Things that should not be able to reach the computers of users or the management of the network. */
const EXPOSED: ReadonlySet<EndpointKind> = new Set(['guest', 'iot', 'camera']);

function checkSecurity(context: Context): Found[] {
  const { net, dossier, vlans, at } = context;
  const all = wiresOf(net).filter((w) => w.forwards);
  const found: Found[] = [];
  const add = (finding: Found) => found.push(finding);

  const idle = all.filter((w) => w.idle && !isOff(w));
  const group = (wires: readonly Wire[], code: FindingCode, severity: FindingSeverity, anyPorts = false) =>
    found.push(...perDevice(context, wires, { code, severity }, { anyPorts }));
  group(
    idle.filter((w) => w.config?.adminState === 'on'),
    'unused_on',
    'warning',
  );
  group(
    idle.filter((w) => w.config?.adminState !== 'on'),
    'unused_unknown',
    'unverifiable',
  );

  const active = all.filter((w) => !isOff(w));
  const access = active.filter((w) => w.config?.mode === 'access');
  const vlanOf = (w: Wire) => vlans.get(w.config?.nativeVlanId ?? '');

  for (const vlan of dossier.vlans) {
    if (vlan.vid !== 1) continue;
    const used = access.filter((w) => vlanOf(w) === vlan && w.endpoints.some((e) => WORKPLACES.has(e.kind)));
    if (vlan.purpose !== 'users' && vlan.purpose !== 'management' && used.length === 0) continue;
    add({
      code: 'vlan1',
      severity: 'warning',
      places: [at.vlan(vlan), ...used.map((w) => at.port(w.port.id))],
      key: [vlan.id],
      values: { name: vlan.name, n: used.length },
    });
  }

  const trunks = active.filter((w) => w.config?.mode === 'trunk');
  for (const wire of trunks) {
    if (wire.config?.allowedVlanMode !== 'all') continue;
    const port = at.port(wire.port.id);
    add({ code: 'trunk_all', severity: 'warning', places: [port], values: { port: port.name } });
  }
  group(
    trunks.filter((w) => w.config?.allowedVlanMode === 'unknown'),
    'trunk_allowed_unknown',
    'unverifiable',
  );

  const userPorts: Wire[] = [];
  for (const wire of access) {
    const vlan = vlanOf(wire);
    const port = at.port(wire.port.id);
    const workstation = wire.endpoints.find((e) => e.kind === 'workstation');
    const outlet = wire.outlets[0];
    const reached = workstation ?? outlet;
    if (vlan?.purpose === 'management' && reached) {
      add({
        code: workstation ? 'management_workplace' : 'management_outlet',
        severity: workstation ? 'error' : 'warning',
        places: [port, at.endpoint(reached.id)],
        values: { port: port.name, endpoint: reached.name, vlan: at.vlan(vlan).name },
      });
    }
    const leadsOut = wire.endpoints.length > 0 || wire.outlets.length > 0;
    if (leadsOut && (vlan?.purpose === 'users' || workstation)) userPorts.push(wire);
  }
  group(
    userPorts.filter((w) => w.config?.dot1x === 'off'),
    'no_dot1x',
    'attention',
    // Whether a customer uses 802.1X is one decision, not one per port.
    true,
  );
  group(
    userPorts.filter((w) => w.config?.dot1x === 'unknown'),
    'dot1x_unknown',
    'unverifiable',
  );

  for (const wire of active) {
    const vlan = wire.config && wire.config.mode !== 'routed' ? vlanOf(wire) : undefined;
    if (!vlan || (vlan.purpose !== 'users' && vlan.purpose !== 'management')) continue;
    for (const endpoint of wire.endpoints) {
      if (!EXPOSED.has(endpoint.kind)) continue;
      const port = at.port(wire.port.id);
      add({
        code: 'exposed_device',
        severity: vlan.purpose === 'management' ? 'error' : 'warning',
        places: [at.endpoint(endpoint.id), port],
        key: [endpoint.id, vlan.id],
        values: { endpoint: endpoint.name, port: port.name, vlan: at.vlan(vlan).name, purpose: vlan.purpose },
      });
    }
  }

  const unclear = active.filter((w) => {
    const mode = w.config?.mode ?? 'unknown';
    return !w.idle && (mode === 'unknown' || (mode === 'access' && !vlanOf(w)));
  });
  group(unclear, 'settings_unknown', 'unverifiable');
  return found;
}

export interface JudgedFinding extends Finding {
  /** Set when somebody decided that it may stay. */
  acceptance: Dossier['acceptances'][number] | null;
}

/** All findings with the decisions that were made about them. */
export function judgeFindings(findings: readonly Finding[], dossier: Dossier): JudgedFinding[] {
  const accepted = new Map(dossier.acceptances.map((a) => [a.findingKey, a]));
  return findings.map((f) => ({ ...f, acceptance: accepted.get(f.key) ?? null }));
}

/**
 * Findings that a change solved. Two things do not count: missing data that was filled in, because that
 * is recording and not solving, and problems of something that was taken off the drawing altogether.
 */
export function solvedFindings(
  before: readonly Finding[],
  after: readonly Finding[],
  net: NetworkIndex,
  dossier: Dossier,
): Finding[] {
  const about = (f: Finding) => [f.code, f.values.issue ?? '', f.places[0]?.id].join('|');
  const left = new Set(after.map(about));
  const maps: Record<Exclude<PlaceKind, 'vlan'>, ReadonlyMap<string, unknown>> = {
    rack: net.racks,
    device: net.devices,
    port: net.ports,
    cable: net.cables,
    endpoint: net.endpoints,
  };
  const exists = ({ kind, id }: Place) =>
    kind === 'vlan' ? dossier.vlans.some((v) => v.id === id) : maps[kind].has(id);
  return before.filter((f) => f.severity !== 'unverifiable' && !left.has(about(f)) && f.places.some(exists));
}

/** What the server keeps about a finding that was solved. */
export interface SolvedFinding {
  id: string;
  at: string;
  solvedBy: string;
  finding: Finding;
}

import { type Dossier, type Photo, type ViewSettings, zDossier } from '@rackplanner/schema';
import { describe, expect, it } from 'vitest';
import {
  type CustomerView,
  copyDossier,
  customerView,
  dossierFromView,
  indexNetwork,
  sequentialIds,
  traceToGateway,
} from '../src/index.ts';
import { builder, gatewayModel, model, panelModel, switchModel } from './fixtures.ts';

const NOTHING: ViewSettings = {
  showIp: false,
  showMac: false,
  showSerial: false,
  showPhotos: false,
  showVlans: false,
  showPortConfig: false,
  showEndpoints: false,
  allowPdf: false,
};
const EVERYTHING = Object.fromEntries(Object.keys(NOTHING).map((k) => [k, true])) as ViewSettings;
/** What a new customer starts with. */
const STANDARD = { ...NOTHING, showVlans: true, showPortConfig: true, showEndpoints: true };

/** Written out here on purpose, apart from the code: whoever shows more to customers has to change this too. */
const MODEL = [
  'approximateSizes',
  'blocks',
  'category',
  'color',
  'depthMm',
  'depthSource',
  'ears',
  'elements',
  'heightMm',
  'layoutStatus',
  'model',
  'moduleBays',
  'power',
  'schema',
  'uHeight',
  'vendor',
  'widthMm',
];
const BLOCK = [
  'alignX',
  'alignY',
  'clusterGapMm',
  'clusterSize',
  'count',
  'face',
  'function',
  'housing',
  'id',
  'namePattern',
  'names',
  'numbering',
  'offsetXMm',
  'offsetYMm',
  'passthroughTo',
  'pitchXMm',
  'pitchYMm',
  'poeWatts',
  'portType',
  'rows',
  'speedMbps',
  'startNumber',
];
const ELEMENT = ['face', 'hMm', 'kind', 'wMm', 'xMm', 'yMm'];
const ALLOWED: Record<string, string[]> = {
  '': [
    'cableEnds',
    'cables',
    'customer',
    'devices',
    'drawing',
    'endpoints',
    'photos',
    'portConfigs',
    'ports',
    'rackRows',
    'racks',
    'rooms',
    'shows',
    'sites',
    'transceivers',
    'updatedAt',
    'vlans',
  ],
  customer: ['id', 'name'],
  drawing: ['id', 'kind', 'name'],
  shows: [
    'allowPdf',
    'showEndpoints',
    'showIp',
    'showMac',
    'showPhotos',
    'showPortConfig',
    'showSerial',
    'showVlans',
  ],
  sites: ['address', 'id', 'name'],
  rooms: ['floor', 'id', 'name', 'siteId'],
  rackRows: ['id', 'name', 'roomId', 'siteId', 'sortOrder'],
  racks: [
    'frontRailToDoorMm',
    'heightU',
    'id',
    'name',
    'numbering',
    'outerDepthMm',
    'positionInRow',
    'railDistanceMm',
    'rearRailToDoorMm',
    'rowId',
    'siteId',
    'type',
    'widthMm',
  ],
  devices: ['id', 'model', 'mount', 'name', 'positionU', 'rackId', 'shelfDeviceId', 'xMm'],
  'devices.model': MODEL,
  'devices.model.blocks': BLOCK,
  'devices.model.elements': ELEMENT,
  'devices.model.moduleBays': [
    'face',
    'hMm',
    'id',
    'kind',
    'module',
    'name',
    'position',
    'wMm',
    'xMm',
    'yMm',
  ],
  'devices.model.moduleBays.module': ['blocks', 'elements', 'kind', 'model', 'schema', 'vendor'],
  'devices.model.moduleBays.module.blocks': BLOCK,
  'devices.model.moduleBays.module.elements': ELEMENT,
  'devices.model.power': ['inlets'],
  ports: ['deviceId', 'endpointId', 'function', 'id', 'modelKey', 'name', 'pairedPortId', 'portType'],
  transceivers: ['connector', 'id', 'kind', 'portId', 'speedMbps'],
  cables: ['color', 'id', 'kind', 'label', 'lengthMm', 'lengthSource', 'status'],
  cableEnds: ['cableId', 'id', 'lane', 'portId', 'side'],
  // Only with their setting.
  portConfigs: [],
  endpoints: [],
  vlans: [],
  photos: [],
};
/** What each setting adds. */
const EXTRA: Partial<Record<keyof ViewSettings, Record<string, string[]>>> = {
  showIp: { devices: ['managementIp'], endpoints: ['ip'], vlans: ['subnet'] },
  showMac: { devices: ['mac'], endpoints: ['mac'] },
  showSerial: { devices: ['serial'] },
  showPhotos: { photos: ['id', 'rackId', 'side', 'takenAt'] },
  showVlans: {
    vlans: ['color', 'id', 'name', 'purpose', 'vid'],
    portConfigs: ['allowedVlanIds', 'allowedVlanMode', 'mode', 'nativeVlanId', 'portId'],
  },
  showPortConfig: {
    portConfigs: ['adminState', 'description', 'dot1x', 'lagGroup', 'mode', 'poe', 'portId', 'speedMbps'],
  },
  showEndpoints: { endpoints: ['id', 'kind', 'name', 'roomId'] },
};

/** The names of all fields in an answer, per place. */
function fieldsOf(value: unknown, at = '', found: Record<string, Set<string>> = {}) {
  if (Array.isArray(value)) for (const item of value) fieldsOf(item, at, found);
  else if (value && typeof value === 'object') {
    found[at] ??= new Set();
    for (const [key, inner] of Object.entries(value)) {
      found[at].add(key);
      fieldsOf(inner, at ? `${at}.${key}` : key, found);
    }
  }
  return found;
}

const SECRET = 'INTERN';
/** Adds a field nobody has thought of yet to every object in the drawing. */
function withFuture<T>(value: T): T {
  if (Array.isArray(value)) return value.map(withFuture) as T;
  if (!value || typeof value !== 'object') return value;
  const inner = Object.entries(value).map(([k, v]) => [k, withFuture(v)]);
  return { ...Object.fromEntries(inner), future: `${SECRET} future` };
}

/** A drawing in which every field has a value, and everything internal says so. */
function complete(): Dossier {
  const block = {
    id: 'copper',
    face: 'front',
    portType: 'rj45',
    count: 8,
    rows: 2,
    clusterSize: 4,
    pitchXMm: 14,
    pitchYMm: 14,
    numbering: 'sequential',
    names: Array.from({ length: 8 }, (_, i) => `ge${i + 1}`),
    function: 'network',
    speedMbps: 1000,
    poeWatts: 30,
    housing: 'keystone',
    passthroughTo: 'idc',
    alignX: 'left',
    alignY: 'middle',
  } as const;
  const element = { kind: 'display', face: 'front', xMm: 1, yMm: 1, wMm: 5, hMm: 5 } as const;
  const full = model({
    model: 'Alles',
    partNumber: `${SECRET} partNumber`,
    approximateSizes: ['width'],
    backClearanceMm: 77.7,
    elements: [element],
    blocks: [block],
    moduleBays: [
      {
        id: 'psu',
        name: 'PSU 1',
        kind: 'power',
        position: '1',
        face: 'rear',
        xMm: 10,
        yMm: 2,
        wMm: 60,
        hMm: 40,
        module: {
          schema: 1,
          vendor: 'Test',
          model: 'Voeding',
          partNumber: `${SECRET} module`,
          kind: 'power',
          maxWatts: 777,
          elements: [element],
          blocks: [{ ...block, face: 'rear', count: 1, names: ['uit'], passthroughTo: 'idc' }],
        },
      },
    ],
    power: { inlets: ['c14'], maxWatts: 777, poeBudgetWatts: 777 },
  });
  const { b, room, rack } = builder();
  const vlan = b.vlan(20, 'Kantoor', 'users', '#2f6fd0', '198.51.100.0/24');
  const gw = b.device(rack, 'GW1', gatewayModel, 20);
  const sw = b.device(rack, 'SW1', switchModel, 10);
  const panel = b.device(rack, 'PP1', panelModel, 11);
  const all = b.device(rack, 'ALL1', full, 12);
  b.device(rack, 'PP2', model({ ...panelModel, uHeight: 0, heightMm: 44, ears: false, widthMm: 200 }), 1);
  const outlet = b.endpoint('WCD-1', 'wall_outlet', { roomId: room.id });
  const desk = b.endpoint('WP-1', 'workstation', { roomId: room.id });
  b.cable('cat6', b.port(gw, 'copper:1'), b.port(sw, 'copper:8'), { label: 'U-1' });
  b.cable('cat6', b.port(sw, 'copper:1'), b.port(panel, 'copper:1'), { label: 'P-1' });
  b.cable('cat6', b.port(panel, 'copper:1:back'), b.port(outlet, 'port:1:back'), { label: 'V-1' });
  b.cable('cat6', b.port(outlet, 'port:1'), b.port(desk, 'port:1'), { label: 'A-1' });
  b.transceiver(b.port(sw, 'sfp:1'), 'sr', 'lc-duplex', 10_000);
  b.configure(b.port(sw, 'copper:1'), { adminState: 'on', mode: 'access', nativeVlanId: vlan.id });
  b.configure(b.port(sw, 'copper:8'), { adminState: 'on', mode: 'trunk', allowedVlanIds: [vlan.id] });

  const { dossier } = b;
  const bound = { customerId: dossier.customer.id, drawingId: dossier.drawing.id, originId: null };
  Object.assign(all, {
    managementIp: '192.0.2.10',
    mac: '02:00:00:00:00:0A',
    serial: 'SN-0001',
    externalId: `${SECRET} externalId`,
    measuredWatts: 777,
    notes: `${SECRET} notes`,
  });
  Object.assign(desk, { ip: '192.0.2.20', mac: '02:00:00:00:00:14', poeWatts: 777 });
  Object.assign(rack, { lastCheckedAt: '2001-01-01', lastCheckedBy: `${SECRET} employee` });
  for (const r of dossier.rooms) r.note = `${SECRET} room`;
  for (const c of dossier.cables) c.note = `${SECRET} cable`;
  dossier.customer.shortCode = SECRET;
  dossier.acceptances.push({
    ...bound,
    id: 'acc',
    findingKey: `${SECRET} finding`,
    reason: `${SECRET} reason`,
    acceptedBy: `${SECRET} employee`,
    acceptedAt: '2026-01-01T00:00:00.000Z',
  });
  return dossier;
}

const sorted = (found: Record<string, Set<string>>) =>
  Object.fromEntries(Object.entries(found).map(([at, names]) => [at, [...names].toSorted()]));

const photosOf = (dossier: Dossier): Photo[] =>
  ['shown', 'hidden'].map((id) => ({
    id,
    rackId: dossier.racks[0]?.id ?? '',
    side: 'front',
    takenAt: '2026-01-01T00:00:00.000Z',
    addedBy: `${SECRET} employee`,
    shownAt: id === 'shown' ? '2002-02-02T00:00:00.000Z' : null,
  }));

describe('what a customer gets', () => {
  const source = withFuture(complete());
  const photos = withFuture(photosOf(source));

  it('is exactly the list of allowed fields, for every setting', () => {
    const names = Object.keys(EXTRA) as (keyof ViewSettings)[];
    // Every combination, because one setting must not bring along what another one hides.
    for (let mask = 0; mask < 2 ** names.length; mask++) {
      const on = names.filter((_, i) => mask & (1 << i));
      const settings = { ...NOTHING, ...Object.fromEntries(on.map((k) => [k, true])) };
      const view = customerView(source, settings, photos);
      const allowed: Record<string, Set<string>> = {};
      for (const [at, names] of Object.entries(ALLOWED)) allowed[at] = new Set(names);
      for (const key of on) {
        for (const [at, names] of Object.entries(EXTRA[key] ?? {})) {
          for (const name of names) allowed[at]?.add(name);
        }
      }
      if (!on.includes('showEndpoints')) allowed.endpoints?.clear();
      if (!on.includes('showVlans')) allowed.vlans?.clear();
      const expected = Object.fromEntries(Object.entries(allowed).filter(([, names]) => names.size > 0));
      const found = sorted(fieldsOf(view));
      for (const at of Object.keys(expected)) {
        const names = [...(expected[at] ?? [])].toSorted();
        // Fields without a value in this drawing may be missing, but nothing may be extra.
        expect(names, `${on.join()} ${at}`).toEqual(expect.arrayContaining(found[at] ?? []));
      }
      expect(Object.keys(expected), on.join()).toEqual(expect.arrayContaining(Object.keys(found)));
      if (on.length === names.length) expect(found).toEqual(sorted(expected));
    }
  });

  it('never contains anything internal, whatever the settings are', () => {
    for (const settings of [NOTHING, STANDARD, EVERYTHING]) {
      const text = JSON.stringify(customerView(source, settings, photos));
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain('2002-02-02');
      expect(text).not.toContain('777');
      expect(text).not.toContain('77.7');
      expect(text).not.toContain('2001-01-01');
    }
  });

  it('leaves out addresses and numbers until they are switched on', () => {
    const values = {
      showIp: ['192.0.2.10', '192.0.2.20', '198.51.100.0/24'],
      showMac: ['02:00:00:00:00:0A', '02:00:00:00:00:14'],
      showSerial: ['SN-0001'],
    };
    for (const [key, texts] of Object.entries(values)) {
      const without = JSON.stringify(customerView(source, { ...EVERYTHING, [key]: false }));
      const only = JSON.stringify(customerView(source, { ...STANDARD, [key]: true }));
      for (const text of texts) {
        expect(without, `${key} ${text}`).not.toContain(text);
        expect(only, `${key} ${text}`).toContain(text);
      }
    }
  });

  it('shows a photo only when it was chosen, and only of a rack that is in the drawing', () => {
    const shown = (list: Photo[], settings = EVERYTHING) =>
      customerView(source, settings, list).photos.map((p) => p.id);
    expect(shown(photos)).toEqual(['shown']);
    expect(shown(photos, { ...EVERYTHING, showPhotos: false })).toEqual([]);
    expect(shown(photos.map((p) => ({ ...p, rackId: 'elsewhere' })))).toEqual([]);
  });

  it('hides endpoints with everything that would give them away', () => {
    const view = customerView(source, { ...STANDARD, showEndpoints: false });
    const text = JSON.stringify(view);
    for (const name of ['WCD-1', 'WP-1', 'A-1']) expect(text).not.toContain(`"${name}"`);
    expect(view.ports.every((p) => p.endpointId === null)).toBe(true);
    const labels = view.cables.map((c) => c.label);
    expect(labels).toEqual(['U-1', 'P-1', 'V-1']);
    const fixed = view.cables[2]?.id;
    expect(view.cableEnds.filter((e) => e.cableId === fixed).map((e) => e.portId === null)).toEqual([
      false,
      true,
    ]);
  });
});

describe('the view as a drawing', () => {
  const source = complete();
  const roundTrip = (view: CustomerView) => dossierFromView(JSON.parse(JSON.stringify(view)));

  it('is a valid drawing in which paths can be followed', () => {
    for (const settings of [NOTHING, STANDARD, EVERYTHING]) {
      const dossier = roundTrip(customerView(source, settings));
      expect(zDossier.safeParse(dossier).error?.issues ?? []).toEqual([]);
      const net = indexNetwork(dossier);
      const sw = dossier.devices.find((d) => d.name === 'SW1');
      const port = net.portsByOwner.get(sw?.id ?? '')?.find((p) => p.modelKey === 'copper:1');
      const { gateway } = traceToGateway(net, { kind: 'port', id: port?.id ?? '' });
      expect(gateway?.segments).toHaveLength(1);
    }
    const net = indexNetwork(roundTrip(customerView(source, STANDARD)));
    const desk = [...net.endpoints.values()].find((e) => e.name === 'WP-1');
    const all = traceToGateway(net, { kind: 'endpoint', id: desk?.id ?? '' });
    expect(all.paths[0]?.hops).toHaveLength(9);
    expect(all.gateway?.segments).toHaveLength(1);
  });

  it('keeps the same ids when a design has taken the place of the drawing', () => {
    const copy = copyDossier(source, { ...source.drawing, id: 'design', kind: 'design' }, sequentialIds('n'));
    const again = copyDossier(copy, { ...copy.drawing, id: 'next' }, sequentialIds('m'));
    const { drawing: _, ...before } = customerView(source, EVERYTHING);
    const { drawing: __, ...after } = customerView(again, EVERYTHING);
    // The ends of cables that were never copied still have their own ids; nobody selects those.
    const noEnds = ({ cableEnds, ...rest }: typeof before) => ({
      ...rest,
      ends: cableEnds.map(({ id: ___, ...end }) => end),
    });
    expect(noEnds(after)).toEqual(noEnds(before));
  });
});

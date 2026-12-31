import type {
  Cable,
  CableEnd,
  Device,
  DeviceModelDefinition,
  Dossier,
  Endpoint,
  ModuleDefinition,
  Photo,
  Port,
  PortConfig,
  Rack,
  RackRow,
  Room,
  Site,
  Transceiver,
  ViewSettings,
  Vlan,
} from '@rackplanner/schema';
import { withOriginalIds } from './copy.ts';

/**
 * What a customer gets to see of a drawing. These lists decide it: whatever is not named here is not
 * sent, so a new field stays inside until somebody adds it on purpose.
 *
 * Never in here: notes, accepted findings, who checked a rack and when, ids of other systems, measured
 * power and what the library knows about power and clearances.
 */
const site = ['id', 'name', 'address'] as const satisfies (keyof Site)[];
const room = ['id', 'siteId', 'name', 'floor'] as const satisfies (keyof Room)[];
const rackRow = ['id', 'siteId', 'roomId', 'name', 'sortOrder'] as const satisfies (keyof RackRow)[];
const rack = [
  'id',
  'siteId',
  'rowId',
  'name',
  'positionInRow',
  'heightU',
  'type',
  'widthMm',
  'outerDepthMm',
  'railDistanceMm',
  'frontRailToDoorMm',
  'rearRailToDoorMm',
  'numbering',
] as const satisfies (keyof Rack)[];
const device = [
  'id',
  'rackId',
  'name',
  'mount',
  'positionU',
  'shelfDeviceId',
  'xMm',
] as const satisfies (keyof Device)[];
const port = [
  'id',
  'deviceId',
  'endpointId',
  'modelKey',
  'name',
  'portType',
  'function',
  'pairedPortId',
] as const satisfies (keyof Port)[];
const transceiver = [
  'id',
  'portId',
  'kind',
  'connector',
  'speedMbps',
] as const satisfies (keyof Transceiver)[];
const cable = [
  'id',
  'label',
  'kind',
  'color',
  'lengthMm',
  'lengthSource',
  'status',
] as const satisfies (keyof Cable)[];
const cableEnd = ['id', 'cableId', 'side', 'lane', 'portId'] as const satisfies (keyof CableEnd)[];

const endpoint = ['id', 'roomId', 'name', 'kind'] as const satisfies (keyof Endpoint)[];
const vlan = ['id', 'vid', 'name', 'color', 'purpose'] as const satisfies (keyof Vlan)[];
/** Whether a port is a trunk says how its VLANs are carried, so it goes along with either of the two. */
const configWithVlans = [
  'portId',
  'mode',
  'nativeVlanId',
  'allowedVlanMode',
  'allowedVlanIds',
] as const satisfies (keyof PortConfig)[];
const configWithSettings = [
  'portId',
  'mode',
  'adminState',
  'speedMbps',
  'poe',
  'lagGroup',
  'dot1x',
  'description',
] as const satisfies (keyof PortConfig)[];

/** Only sent when the setting of the customer is on. A subnet is a range of addresses. */
const addresses = {
  device: ['managementIp'] as const satisfies (keyof Device)[],
  endpoint: ['ip'] as const satisfies (keyof Endpoint)[],
  vlan: ['subnet'] as const satisfies (keyof Vlan)[],
};
const macs = ['mac'] as const satisfies (keyof Device & keyof Endpoint)[];
const serials = ['serial'] as const satisfies (keyof Device)[];

/** What the drawing of a device is made from. */
type Element = DeviceModelDefinition['elements'][number];
type Block = DeviceModelDefinition['blocks'][number];
type Bay = DeviceModelDefinition['moduleBays'][number];
const element = ['kind', 'face', 'xMm', 'yMm', 'wMm', 'hMm'] as const satisfies (keyof Element)[];
const block = [
  'id',
  'face',
  'portType',
  'count',
  'rows',
  'clusterSize',
  'clusterGapMm',
  'pitchXMm',
  'pitchYMm',
  'numbering',
  'startNumber',
  'namePattern',
  'names',
  'function',
  'passthroughTo',
  'speedMbps',
  'poeWatts',
  'housing',
  'alignX',
  'alignY',
  'offsetXMm',
  'offsetYMm',
] as const satisfies (keyof Block)[];
const bay = [
  'id',
  'name',
  'kind',
  'position',
  'face',
  'xMm',
  'yMm',
  'wMm',
  'hMm',
] as const satisfies (keyof Bay)[];
const module = ['schema', 'vendor', 'model', 'kind'] as const satisfies (keyof ModuleDefinition)[];
const model = [
  'schema',
  'vendor',
  'model',
  'category',
  'uHeight',
  'heightMm',
  'widthMm',
  'approximateSizes',
  'depthMm',
  'depthSource',
  'color',
  'ears',
  'layoutStatus',
] as const satisfies (keyof DeviceModelDefinition)[];

const shown = [
  'showIp',
  'showMac',
  'showSerial',
  'showPhotos',
  'showVlans',
  'showPortConfig',
  'showEndpoints',
  'allowPdf',
] as const satisfies (keyof ViewSettings)[];
const photo = ['id', 'rackId', 'side', 'takenAt'] as const satisfies (keyof Photo)[];

/** The named fields of a record and nothing else. */
function pick<T extends object, K extends keyof T>(row: T, ...lists: (readonly K[] | false)[]): Pick<T, K> {
  const result: Partial<Pick<T, K>> = {};
  for (const keys of lists) {
    if (!keys) continue;
    for (const key of keys) if (row[key] !== undefined) result[key] = row[key];
  }
  return result as Pick<T, K>;
}

type Always<T, K extends readonly (keyof T)[]> = Pick<T, K[number]>;
type Sometimes<T, K extends readonly (keyof T)[]> = Partial<Pick<T, K[number]>>;

const pickModule = (def: ModuleDefinition) => ({
  ...pick(def, module),
  elements: def.elements.map((e) => pick(e, element)),
  blocks: def.blocks.map((b) => pick(b, block)),
});
const pickModel = (def: DeviceModelDefinition) => ({
  ...pick(def, model),
  elements: def.elements.map((e) => pick(e, element)),
  blocks: def.blocks.map((b) => pick(b, block)),
  moduleBays: def.moduleBays.map((b) => ({
    ...pick(b, bay),
    ...(b.module && { module: pickModule(b.module) }),
  })),
  power: { inlets: def.power.inlets },
});

export interface CustomerView {
  customer: { id: string; name: string };
  drawing: { id: string; name: string; kind: Dossier['drawing']['kind'] };
  updatedAt: string;
  /** Which parts are left out, so the page does not say that something is unknown when it is hidden. */
  shows: Pick<ViewSettings, (typeof shown)[number]>;
  sites: Always<Site, typeof site>[];
  rooms: Always<Room, typeof room>[];
  rackRows: Always<RackRow, typeof rackRow>[];
  racks: Always<Rack, typeof rack>[];
  devices: (Always<Device, typeof device> &
    Sometimes<Device, ['managementIp', 'mac', 'serial']> & { model: ReturnType<typeof pickModel> })[];
  ports: Always<Port, typeof port>[];
  portConfigs: (Pick<PortConfig, 'portId' | 'mode'> & Partial<PortConfig>)[];
  transceivers: Always<Transceiver, typeof transceiver>[];
  cables: Always<Cable, typeof cable>[];
  cableEnds: Always<CableEnd, typeof cableEnd>[];
  endpoints: (Always<Endpoint, typeof endpoint> & Sometimes<Endpoint, ['ip', 'mac']>)[];
  vlans: (Always<Vlan, typeof vlan> & Sometimes<Vlan, ['subnet']>)[];
  photos: Always<Photo, typeof photo>[];
}

/** What the server sends: the view, and which shared designs there are besides the current drawing. */
export interface ViewReply extends CustomerView {
  /** Changes together with the contents, so a page knows whether it is behind. */
  version: string;
  designs: { id: string; name: string }[];
}
/** One dossier in the list of somebody with access to several. */
export interface ViewSummary {
  id: string;
  name: string;
}
/** What comes in over the live connection. Null: this drawing can not be seen any more. */
export interface ViewNews {
  version: string | null;
}

/**
 * Composes the view. Ids are those of the first records, so they stay the same when a design takes the
 * place of the current drawing, and what somebody is looking at stays on the screen.
 */
export function customerView(
  source: Dossier,
  settings: ViewSettings,
  photos: readonly Photo[] = [],
): CustomerView {
  const { dossier } = withOriginalIds(source);
  const { showIp, showMac, showSerial, showVlans, showPortConfig, showEndpoints } = settings;
  const ports = dossier.ports.filter((p) => showEndpoints || p.deviceId !== null);
  const visible = new Set(ports.map((p) => p.id));
  const ends = dossier.cableEnds.map((e) => ({
    ...e,
    portId: e.portId !== null && visible.has(e.portId) ? e.portId : null,
  }));
  // A cable between two endpoints would hang in the air when endpoints are hidden.
  const kept = new Set(ends.filter((e) => showEndpoints || e.portId !== null).map((e) => e.cableId));
  return {
    customer: { id: dossier.customer.id, name: dossier.customer.name },
    drawing: { id: dossier.drawing.id, name: dossier.drawing.name, kind: dossier.drawing.kind },
    updatedAt: dossier.drawing.changedAt,
    shows: pick(settings, shown),
    sites: dossier.sites.map((r) => pick(r, site)),
    rooms: dossier.rooms.map((r) => pick(r, room)),
    rackRows: dossier.rackRows.map((r) => pick(r, rackRow)),
    racks: dossier.racks.map((r) => pick(r, rack)),
    devices: dossier.devices.map((d) => ({
      ...pick(d, device, showIp && addresses.device, showMac && macs, showSerial && serials),
      model: pickModel(d.model),
    })),
    ports: ports.map((r) => pick(r, port)),
    portConfigs:
      showVlans || showPortConfig
        ? dossier.portConfigs.map((c) =>
            pick(c, showVlans && configWithVlans, showPortConfig && configWithSettings),
          )
        : [],
    transceivers: dossier.transceivers.filter((r) => visible.has(r.portId)).map((r) => pick(r, transceiver)),
    cables: dossier.cables.filter((c) => kept.has(c.id)).map((r) => pick(r, cable)),
    cableEnds: ends.filter((e) => kept.has(e.cableId)).map((r) => pick(r, cableEnd)),
    endpoints: showEndpoints
      ? dossier.endpoints.map((r) => pick(r, endpoint, showIp && addresses.endpoint, showMac && macs))
      : [],
    vlans: showVlans ? dossier.vlans.map((r) => pick(r, vlan, showIp && addresses.vlan)) : [],
    photos: visiblePhotos(photos, settings, dossier).map((r) => pick(r, photo)),
  };
}

/** Two things have to be on: photos for this customer at all, and this photo. */
const visiblePhotos = (photos: readonly Photo[], { showPhotos }: ViewSettings, { racks }: Dossier) =>
  showPhotos ? photos.filter((p) => p.shownAt !== null && racks.some((r) => r.id === p.rackId)) : [];

/**
 * The view as a drawing that the rest of the application can work with. Whatever was not sent gets a
 * neutral value; nothing on the screen of a customer may present those as facts.
 */
export function dossierFromView(view: CustomerView): Dossier {
  const customerId = view.customer.id;
  const drawingId = view.drawing.id;
  const bound = { customerId, drawingId, originId: null };
  return {
    customer: { ...view.customer, shortCode: '-' },
    drawing: {
      ...view.drawing,
      customerId,
      basedOnId: null,
      basedOnRevision: null,
      archivedAt: null,
      sharedAt: null,
      revision: 0,
      changedAt: view.updatedAt,
    },
    sites: view.sites.map((r) => ({ ...bound, ...r })),
    rooms: view.rooms.map((r) => ({ ...bound, labelCode: '', note: '', ...r })),
    rackRows: view.rackRows.map((r) => ({ ...bound, ...r })),
    racks: view.racks.map((r) => ({
      ...bound,
      cableClearanceMm: 0,
      lastCheckedAt: null,
      lastCheckedBy: null,
      revision: 0,
      ...r,
    })),
    devices: view.devices.map(({ model: def, ...r }) => ({
      ...bound,
      modelId: null,
      mac: null,
      serial: null,
      externalId: null,
      managementIp: null,
      measuredWatts: null,
      notes: '',
      ...r,
      model: {
        ...def,
        backClearanceMm: null,
        moduleBays: def.moduleBays.map(({ module: installed, ...b }) => ({
          ...b,
          ...(installed && { module: { ...installed, maxWatts: null } }),
        })),
        power: { ...def.power, maxWatts: null, poeBudgetWatts: null },
      },
    })),
    ports: view.ports.map((r) => ({ ...bound, ...r })),
    portConfigs: view.portConfigs.map((r) => ({
      customerId,
      drawingId,
      adminState: 'unknown',
      nativeVlanId: null,
      allowedVlanMode: 'unknown',
      allowedVlanIds: [],
      speedMbps: null,
      poe: 'unknown',
      lagGroup: null,
      dot1x: 'unknown',
      description: '',
      ...r,
    })),
    transceivers: view.transceivers.map((r) => ({ ...bound, ...r })),
    cables: view.cables.map((r) => ({ ...bound, note: '', ...r })),
    cableEnds: view.cableEnds.map((r) => ({ customerId, drawingId, ...r })),
    endpoints: view.endpoints.map((r) => ({ ...bound, mac: null, ip: null, poeWatts: null, ...r })),
    vlans: view.vlans.map((r) => ({ ...bound, subnet: null, ...r })),
    acceptances: [],
  };
}

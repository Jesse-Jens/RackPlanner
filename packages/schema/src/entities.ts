import { z } from 'zod';
import * as e from './enums.ts';
import { zDeviceModelDefinition, zDeviceModelFields, zModuleDefinition } from './model.ts';

export const zId = z.string().min(1).max(64);
const name = z.string().trim().min(1).max(120);
const note = z.string().max(4000).default('');
const mac = z
  .string()
  .regex(/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/)
  .nullable();
const ip = z.union([z.ipv4(), z.ipv6()]).nullable();
const positiveMm = z.number().positive().max(10_000);

/** Fields shared by everything that is part of a drawing. */
const drawingBound = {
  id: zId,
  customerId: zId,
  drawingId: zId,
  /** The object this one was copied from when a design was started from an existing drawing. */
  originId: zId.nullable(),
};

export const zCustomer = z.object({ id: zId, name, shortCode: z.string().min(1).max(12) });

export const zDrawing = z.object({
  id: zId,
  customerId: zId,
  name,
  kind: z.enum(e.DRAWING_KINDS),
  /** For a design: the drawing it was copied from, and which version of that. */
  basedOnId: zId.nullable(),
  basedOnRevision: z.number().int().min(0).nullable(),
  archivedAt: z.string().nullable(),
  /** For a design: since when the customer can see it. Only after somebody shared it on purpose. */
  sharedAt: z.string().nullable(),
  revision: z.number().int().min(0),
  changedAt: z.string(),
});

export const zSite = z.object({ ...drawingBound, name, address: z.string().max(400) });
export const zRoom = z.object({
  ...drawingBound,
  siteId: zId,
  name,
  floor: z.string().max(40),
  /** Short code of the room on cable labels, such as "1A": floor 1, room A. Empty when there is none. */
  labelCode: z.string().trim().max(20).default(''),
  note,
});
export const zRackRow = z.object({
  ...drawingBound,
  siteId: zId,
  roomId: zId,
  name,
  sortOrder: z.number().int(),
});

export const zRack = z.object({
  ...drawingBound,
  siteId: zId,
  rowId: zId,
  name,
  positionInRow: z.number().int().min(0),
  heightU: z.number().int().min(1).max(52),
  type: z.enum(e.RACK_TYPES),
  widthMm: positiveMm.min(482.6),
  outerDepthMm: positiveMm,
  railDistanceMm: positiveMm,
  /** Null means there is no door on that side. */
  frontRailToDoorMm: z.number().min(0).max(1000).nullable(),
  rearRailToDoorMm: z.number().min(0).max(1000).nullable(),
  cableClearanceMm: z.number().min(0).max(1000).default(100),
  numbering: z.enum(e.U_NUMBERINGS),
  lastCheckedAt: z.string().nullable(),
  lastCheckedBy: z.string().nullable(),
  revision: z.number().int().min(0),
});

export const zDevice = z.object({
  ...drawingBound,
  rackId: zId,
  modelId: zId.nullable(),
  name,
  mount: z.enum(e.MOUNTS),
  /** Lowest occupied U counted from the bottom, whatever numbering the rack displays. */
  positionU: z.number().int().min(1).max(52).nullable(),
  shelfDeviceId: zId.nullable(),
  /**
   * On a shelf: distance to its left end. For a vertical power strip only the sign counts: negative is
   * the left-hand side of the rack, seen from the front.
   */
  xMm: z.number().nullable(),
  mac,
  serial: z.string().max(120).nullable(),
  externalId: z.string().max(200).nullable(),
  managementIp: ip,
  /** Read from a meter: what the device uses, or for a UPS or power strip what it supplies. */
  measuredWatts: z.number().min(0).max(100_000).nullable(),
  notes: note,
  model: zDeviceModelDefinition,
});

export const zPort = z.object({
  ...drawingBound,
  /** Exactly one of deviceId and endpointId is set. */
  deviceId: zId.nullable(),
  endpointId: zId.nullable(),
  modelKey: z.string().min(1).max(120),
  name: z.string().min(1).max(80),
  portType: z.enum(e.PORT_TYPES),
  function: z.enum(e.PORT_FUNCTIONS),
  pairedPortId: zId.nullable(),
});

export const zPortConfig = z.object({
  portId: zId,
  customerId: zId,
  drawingId: zId,
  adminState: z.enum(e.TRI_STATES),
  mode: z.enum(e.PORT_MODES),
  nativeVlanId: zId.nullable(),
  allowedVlanMode: z.enum(e.ALLOWED_VLAN_MODES),
  allowedVlanIds: z.array(zId),
  speedMbps: z.number().int().positive().nullable(),
  poe: z.enum(e.TRI_STATES),
  lagGroup: z.string().max(40).nullable(),
  dot1x: z.enum(e.TRI_STATES),
  description: z.string().max(200),
});

export const zTransceiver = z.object({
  ...drawingBound,
  portId: zId,
  kind: z.enum(e.TRANSCEIVER_KINDS),
  connector: z.enum(e.TRANSCEIVER_CONNECTORS),
  speedMbps: z.number().int().positive().nullable(),
});

export const zCable = z.object({
  ...drawingBound,
  label: z.string().max(80),
  kind: z.enum(e.CABLE_KINDS),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  lengthMm: z.number().int().positive().nullable(),
  lengthSource: z.enum(e.LENGTH_SOURCES),
  status: z.enum(e.CABLE_STATUSES),
  note,
});

export const zCableEnd = z.object({
  id: zId,
  customerId: zId,
  drawingId: zId,
  cableId: zId,
  side: z.enum(e.CABLE_SIDES),
  lane: z.number().int().min(1).max(8),
  /** Null when it is not known yet where this end is plugged in. */
  portId: zId.nullable(),
});

export const zEndpoint = z.object({
  ...drawingBound,
  roomId: zId.nullable(),
  name,
  kind: z.enum(e.ENDPOINT_KINDS),
  mac,
  ip,
  poeWatts: z.number().positive().nullable(),
});

export const zVlan = z.object({
  ...drawingBound,
  vid: z.number().int().min(1).max(4094),
  name,
  subnet: z.union([z.cidrv4(), z.cidrv6()]).nullable(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  purpose: z.enum(e.VLAN_PURPOSES),
});

/** Somebody decided that a finding of the checks may stay as it is, and why. */
export const zAcceptance = z.object({
  ...drawingBound,
  /** The key of the finding, which stays the same as long as the situation does. */
  findingKey: z.string().min(1).max(300),
  reason: z.string().trim().min(1).max(1000),
  /** Filled in by the server with the name of the person who sent it. */
  acceptedBy: z.string().max(120),
  acceptedAt: z.iso.datetime(),
});

/** Everything needed to show one drawing. */
export const zDossier = z.object({
  customer: zCustomer,
  drawing: zDrawing,
  sites: z.array(zSite),
  rooms: z.array(zRoom),
  rackRows: z.array(zRackRow),
  racks: z.array(zRack),
  devices: z.array(zDevice),
  ports: z.array(zPort),
  portConfigs: z.array(zPortConfig),
  transceivers: z.array(zTransceiver),
  cables: z.array(zCable),
  cableEnds: z.array(zCableEnd),
  endpoints: z.array(zEndpoint),
  vlans: z.array(zVlan),
  acceptances: z.array(zAcceptance),
});

/** What a list of models needs. The definition itself is fetched when it is used. */
export const zModelSummary = z.object({
  id: zId,
  origin: z.enum(e.MODEL_ORIGINS),
  version: z.number().int().min(1),
  /** A built-in model that was corrected here; a new version of the application leaves it alone. */
  modified: z.boolean(),
  ...zDeviceModelFields.pick({
    vendor: true,
    model: true,
    partNumber: true,
    category: true,
    uHeight: true,
    heightMm: true,
    widthMm: true,
    depthMm: true,
    depthSource: true,
    backClearanceMm: true,
    ears: true,
    layoutStatus: true,
  }).shape,
  /** Parts overlap or stick out, so it cannot be placed yet. */
  draft: z.boolean(),
  /** Number of ports per type, without the rear of panels and without power. */
  ports: z.partialRecord(z.enum(e.PORT_TYPES), z.number().int()),
  bays: z.number().int(),
});

export const zLibraryModel = z.object({
  id: zId,
  origin: z.enum(e.MODEL_ORIGINS),
  version: z.number().int().min(1),
  modified: z.boolean(),
  /** Where the sizes and the layout come from, for example the address of a datasheet. */
  source: z.string().max(500),
  definition: zDeviceModelDefinition,
});

/** What a user can store: a new model, or a change to the version they were looking at. */
export const zModelInput = zLibraryModel.pick({ source: true, definition: true });
export const zModelChange = zModelInput.extend({ version: z.number().int().min(1) });

export const zLibraryModule = z.object({
  id: zId,
  origin: z.enum(e.MODEL_ORIGINS),
  definition: zModuleDefinition,
});

export type Customer = z.infer<typeof zCustomer>;
export type Drawing = z.infer<typeof zDrawing>;
export type Site = z.infer<typeof zSite>;
export type Room = z.infer<typeof zRoom>;
export type RackRow = z.infer<typeof zRackRow>;
export type Rack = z.infer<typeof zRack>;
export type Device = z.infer<typeof zDevice>;
export type Port = z.infer<typeof zPort>;
export type PortConfig = z.infer<typeof zPortConfig>;
export type Transceiver = z.infer<typeof zTransceiver>;
export type Cable = z.infer<typeof zCable>;
export type CableEnd = z.infer<typeof zCableEnd>;
export type Endpoint = z.infer<typeof zEndpoint>;
export type Vlan = z.infer<typeof zVlan>;
export type Acceptance = z.infer<typeof zAcceptance>;
export type Dossier = z.infer<typeof zDossier>;
export type LibraryModel = z.infer<typeof zLibraryModel>;
export type ModelSummary = z.infer<typeof zModelSummary>;
export type ModelInput = z.infer<typeof zModelInput>;
export type ModelChange = z.infer<typeof zModelChange>;
export type LibraryModule = z.infer<typeof zLibraryModule>;

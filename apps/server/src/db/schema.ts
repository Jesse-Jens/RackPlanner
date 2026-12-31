import type { Finding } from '@rackplanner/core';
import type { DeviceModelDefinition, ModelSummary, ModuleDefinition, Settings } from '@rackplanner/schema';
import * as e from '@rackplanner/schema';
import { sql } from 'drizzle-orm';
import {
  type AnySQLiteColumn,
  blob,
  check,
  foreignKey,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  unique,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

/*
 * Isolation between customers is enforced by the foreign keys: every reference inside a drawing
 * includes customer_id and drawing_id, so pointing at another customer's row is a constraint error.
 * Rules that SQLite cannot express as a constraint live in the triggers of migration 0001.
 */

const id = () => text('id').primaryKey();
const now = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;
const oneOf = (column: AnySQLiteColumn, values: readonly string[]) =>
  sql`${column} in (${sql.raw(values.map((v) => `'${v}'`).join(', '))})`;
const scope = () => ({
  customerId: text('customer_id').notNull(),
  drawingId: text('drawing_id').notNull(),
});
const drawingBound = () => ({ id: id(), ...scope(), originId: text('origin_id') });

export const customers = sqliteTable('customers', {
  id: id(),
  name: text('name').notNull(),
  shortCode: text('short_code').notNull().unique(),
  internalNotes: text('internal_notes').notNull().default(''),
  /** What the customer may see. Sensitive fields start switched off. */
  showIp: integer('show_ip', { mode: 'boolean' }).notNull().default(false),
  showMac: integer('show_mac', { mode: 'boolean' }).notNull().default(false),
  showSerial: integer('show_serial', { mode: 'boolean' }).notNull().default(false),
  showPhotos: integer('show_photos', { mode: 'boolean' }).notNull().default(false),
  showVlans: integer('show_vlans', { mode: 'boolean' }).notNull().default(true),
  showPortConfig: integer('show_port_config', { mode: 'boolean' }).notNull().default(true),
  showEndpoints: integer('show_endpoints', { mode: 'boolean' }).notNull().default(true),
  allowPdf: integer('allow_pdf', { mode: 'boolean' }).notNull().default(false),
  /** While this is set the customer sees what is in released_drawings. */
  viewPausedAt: text('view_paused_at'),
  createdAt: text('created_at').notNull().default(now),
});

export const drawings = sqliteTable(
  'drawings',
  {
    id: id(),
    customerId: text('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    kind: text('kind', { enum: e.DRAWING_KINDS }).notNull(),
    basedOnId: text('based_on_id'),
    basedOnRevision: integer('based_on_revision'),
    archivedAt: text('archived_at'),
    sharedAt: text('shared_at'),
    revision: integer('revision').notNull().default(0),
    changedAt: text('changed_at').notNull().default('1970-01-01T00:00:00.000Z'),
  },
  (t) => [
    unique('drawings_scope').on(t.customerId, t.id),
    foreignKey({ columns: [t.customerId, t.basedOnId], foreignColumns: [t.customerId, t.id] }),
    check('drawings_kind', oneOf(t.kind, e.DRAWING_KINDS)),
    /** A customer has one current drawing. SQLite wants plain column names in here. */
    uniqueIndex('drawings_one_current')
      .on(t.customerId)
      .where(sql`kind = 'existing' and archived_at is null`),
  ],
);

/** Ties a row to its drawing, and through that to exactly one customer. */
const inDrawing = (t: { customerId: AnySQLiteColumn; drawingId: AnySQLiteColumn }) =>
  foreignKey({
    columns: [t.customerId, t.drawingId],
    foreignColumns: [drawings.customerId, drawings.id],
  }).onDelete('cascade');

export const sites = sqliteTable(
  'sites',
  { ...drawingBound(), name: text('name').notNull(), address: text('address').notNull().default('') },
  (t) => [unique('sites_scope').on(t.customerId, t.drawingId, t.id), inDrawing(t)],
);

export const rooms = sqliteTable(
  'rooms',
  {
    ...drawingBound(),
    siteId: text('site_id').notNull(),
    name: text('name').notNull(),
    floor: text('floor').notNull().default(''),
    labelCode: text('label_code').notNull().default(''),
    note: text('note').notNull().default(''),
  },
  (t) => [
    unique('rooms_scope').on(t.customerId, t.drawingId, t.id),
    unique('rooms_site').on(t.customerId, t.drawingId, t.siteId, t.id),
    foreignKey({
      columns: [t.customerId, t.drawingId, t.siteId],
      foreignColumns: [sites.customerId, sites.drawingId, sites.id],
    }).onDelete('cascade'),
  ],
);

export const rackRows = sqliteTable(
  'rack_rows',
  {
    ...drawingBound(),
    siteId: text('site_id').notNull(),
    roomId: text('room_id').notNull(),
    name: text('name').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [
    unique('rack_rows_site').on(t.customerId, t.drawingId, t.siteId, t.id),
    foreignKey({
      columns: [t.customerId, t.drawingId, t.siteId, t.roomId],
      foreignColumns: [rooms.customerId, rooms.drawingId, rooms.siteId, rooms.id],
    }).onDelete('cascade'),
  ],
);

export const racks = sqliteTable(
  'racks',
  {
    ...drawingBound(),
    /** Repeated from the row so the name can be unique per site. */
    siteId: text('site_id').notNull(),
    rowId: text('row_id').notNull(),
    name: text('name').notNull(),
    positionInRow: integer('position_in_row').notNull(),
    heightU: integer('height_u').notNull(),
    type: text('type', { enum: e.RACK_TYPES }).notNull(),
    widthMm: real('width_mm').notNull(),
    outerDepthMm: real('outer_depth_mm').notNull(),
    railDistanceMm: real('rail_distance_mm').notNull(),
    frontRailToDoorMm: real('front_rail_to_door_mm'),
    rearRailToDoorMm: real('rear_rail_to_door_mm'),
    cableClearanceMm: real('cable_clearance_mm').notNull().default(100),
    numbering: text('numbering', { enum: e.U_NUMBERINGS }).notNull().default('bottom_up'),
    lastCheckedAt: text('last_checked_at'),
    lastCheckedBy: text('last_checked_by'),
    revision: integer('revision').notNull().default(0),
  },
  (t) => [
    unique('racks_scope').on(t.customerId, t.drawingId, t.id),
    uniqueIndex('racks_name_per_site').on(t.drawingId, t.siteId, sql`lower(${t.name})`),
    foreignKey({
      columns: [t.customerId, t.drawingId, t.siteId, t.rowId],
      foreignColumns: [rackRows.customerId, rackRows.drawingId, rackRows.siteId, rackRows.id],
    }).onDelete('cascade'),
    check('racks_height', sql`${t.heightU} between 1 and 52`),
    check('racks_type', oneOf(t.type, e.RACK_TYPES)),
    check('racks_numbering', oneOf(t.numbering, e.U_NUMBERINGS)),
    check('racks_sizes', sql`${t.railDistanceMm} > 0 and ${t.outerDepthMm} > 0 and ${t.widthMm} >= 482.6`),
  ],
);

/** Shared by all customers, so this table deliberately has no customer_id. */
export const deviceModels = sqliteTable(
  'device_models',
  {
    id: id(),
    origin: text('origin', { enum: e.MODEL_ORIGINS }).notNull(),
    vendor: text('vendor').notNull(),
    model: text('model').notNull(),
    category: text('category', { enum: e.DEVICE_CATEGORIES }).notNull(),
    version: integer('version').notNull().default(1),
    /** A built-in model that a user corrected; new versions of the application leave it alone. */
    modified: integer('modified', { mode: 'boolean' }).notNull().default(false),
    layoutStatus: text('layout_status', { enum: e.LAYOUT_STATUSES }).notNull(),
    /** Where the layout and sizes come from, for example a datasheet. */
    source: text('source').notNull().default(''),
    definition: text('definition', { mode: 'json' }).$type<DeviceModelDefinition>().notNull(),
    /** What the list shows, so it does not have to read thousands of definitions. */
    summary: text('summary', { mode: 'json' }).$type<ModelSummary>().notNull(),
  },
  (t) => [
    check('device_models_origin', oneOf(t.origin, e.MODEL_ORIGINS)),
    check('device_models_category', oneOf(t.category, e.DEVICE_CATEGORIES)),
    check('device_models_status', oneOf(t.layoutStatus, e.LAYOUT_STATUSES)),
  ],
);

/** Modules for the slots of devices. Placed devices hold a copy, so nothing refers to these rows. */
export const moduleTypes = sqliteTable(
  'module_types',
  {
    id: id(),
    origin: text('origin', { enum: e.MODEL_ORIGINS }).notNull(),
    vendor: text('vendor').notNull(),
    model: text('model').notNull(),
    definition: text('definition', { mode: 'json' }).$type<ModuleDefinition>().notNull(),
  },
  (t) => [
    index('module_types_by_vendor').on(t.vendor),
    check('module_types_origin', oneOf(t.origin, e.MODEL_ORIGINS)),
  ],
);

export const devices = sqliteTable(
  'devices',
  {
    ...drawingBound(),
    rackId: text('rack_id').notNull(),
    modelId: text('model_id').references(() => deviceModels.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    mount: text('mount', { enum: e.MOUNTS }).notNull(),
    /** Lowest U, counted from the bottom. */
    positionU: integer('position_u'),
    shelfDeviceId: text('shelf_device_id'),
    xMm: real('x_mm'),
    mac: text('mac'),
    serial: text('serial'),
    externalId: text('external_id'),
    managementIp: text('management_ip'),
    measuredWatts: real('measured_watts'),
    notes: text('notes').notNull().default(''),
    /** Snapshot of the model at the moment of placing. */
    model: text('model_snapshot', { mode: 'json' }).$type<DeviceModelDefinition>().notNull(),
  },
  (t) => [
    unique('devices_scope').on(t.customerId, t.drawingId, t.id),
    unique('devices_rack').on(t.customerId, t.drawingId, t.rackId, t.id),
    index('devices_by_rack').on(t.rackId),
    foreignKey({
      columns: [t.customerId, t.drawingId, t.rackId],
      foreignColumns: [racks.customerId, racks.drawingId, racks.id],
    }).onDelete('cascade'),
    // A shelf has to be in the same rack.
    foreignKey({
      columns: [t.customerId, t.drawingId, t.rackId, t.shelfDeviceId],
      foreignColumns: [t.customerId, t.drawingId, t.rackId, t.id],
    }),
    check('devices_mount', oneOf(t.mount, e.MOUNTS)),
    check(
      'devices_position',
      sql`${t.positionU} between 1 and 52 or (${t.positionU} is null and ${t.mount} = 'vertical_rear')`,
    ),
    check('devices_shelf', sql`(${t.mount} = 'shelf') = (${t.shelfDeviceId} is not null)`),
  ],
);

export const endpoints = sqliteTable(
  'endpoints',
  {
    ...drawingBound(),
    roomId: text('room_id'),
    name: text('name').notNull(),
    kind: text('kind', { enum: e.ENDPOINT_KINDS }).notNull(),
    mac: text('mac'),
    ip: text('ip'),
    poeWatts: real('poe_watts'),
  },
  (t) => [
    unique('endpoints_scope').on(t.customerId, t.drawingId, t.id),
    inDrawing(t),
    foreignKey({
      columns: [t.customerId, t.drawingId, t.roomId],
      foreignColumns: [rooms.customerId, rooms.drawingId, rooms.id],
    }),
    check('endpoints_kind', oneOf(t.kind, e.ENDPOINT_KINDS)),
  ],
);

export const ports = sqliteTable(
  'ports',
  {
    ...drawingBound(),
    deviceId: text('device_id'),
    endpointId: text('endpoint_id'),
    modelKey: text('model_key').notNull(),
    name: text('name').notNull(),
    portType: text('port_type', { enum: e.PORT_TYPES }).notNull(),
    function: text('function', { enum: e.PORT_FUNCTIONS }).notNull(),
    pairedPortId: text('paired_port_id'),
  },
  (t) => [
    unique('ports_scope').on(t.customerId, t.drawingId, t.id),
    unique('ports_device_key').on(t.deviceId, t.modelKey),
    unique('ports_endpoint_key').on(t.endpointId, t.modelKey),
    unique('ports_pair').on(t.pairedPortId),
    foreignKey({
      columns: [t.customerId, t.drawingId, t.deviceId],
      foreignColumns: [devices.customerId, devices.drawingId, devices.id],
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.customerId, t.drawingId, t.endpointId],
      foreignColumns: [endpoints.customerId, endpoints.drawingId, endpoints.id],
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.customerId, t.drawingId, t.pairedPortId],
      foreignColumns: [t.customerId, t.drawingId, t.id],
    }),
    check('ports_owner', sql`(${t.deviceId} is null) <> (${t.endpointId} is null)`),
    check('ports_type', oneOf(t.portType, e.PORT_TYPES)),
    check('ports_function', oneOf(t.function, e.PORT_FUNCTIONS)),
    check('ports_pair_function', sql`${t.pairedPortId} is null or ${t.function} = 'passthrough'`),
    check('ports_not_own_pair', sql`${t.pairedPortId} is null or ${t.pairedPortId} <> ${t.id}`),
  ],
);

const onPort = (t: { customerId: AnySQLiteColumn; drawingId: AnySQLiteColumn; portId: AnySQLiteColumn }) =>
  foreignKey({
    columns: [t.customerId, t.drawingId, t.portId],
    foreignColumns: [ports.customerId, ports.drawingId, ports.id],
  }).onDelete('cascade');

export const vlans = sqliteTable(
  'vlans',
  {
    ...drawingBound(),
    vid: integer('vid').notNull(),
    name: text('name').notNull(),
    subnet: text('subnet'),
    color: text('color').notNull(),
    purpose: text('purpose', { enum: e.VLAN_PURPOSES }).notNull(),
  },
  (t) => [
    unique('vlans_scope').on(t.customerId, t.drawingId, t.id),
    unique('vlans_vid').on(t.drawingId, t.vid),
    inDrawing(t),
    check('vlans_vid_range', sql`${t.vid} between 1 and 4094`),
    check('vlans_purpose', oneOf(t.purpose, e.VLAN_PURPOSES)),
  ],
);

const triState = (name: string) => text(name, { enum: e.TRI_STATES }).notNull().default('unknown');

export const portConfigs = sqliteTable(
  'port_configs',
  {
    portId: text('port_id').primaryKey(),
    ...scope(),
    adminState: triState('admin_state'),
    mode: text('mode', { enum: e.PORT_MODES }).notNull().default('unknown'),
    nativeVlanId: text('native_vlan_id'),
    allowedVlanMode: text('allowed_vlan_mode', { enum: e.ALLOWED_VLAN_MODES }).notNull().default('unknown'),
    speedMbps: integer('speed_mbps'),
    poe: triState('poe'),
    lagGroup: text('lag_group'),
    dot1x: triState('dot1x'),
    description: text('description').notNull().default(''),
  },
  (t) => [
    unique('port_configs_scope').on(t.customerId, t.drawingId, t.portId),
    onPort(t),
    foreignKey({
      columns: [t.customerId, t.drawingId, t.nativeVlanId],
      foreignColumns: [vlans.customerId, vlans.drawingId, vlans.id],
    }),
    check(
      'port_configs_states',
      sql`${oneOf(t.adminState, e.TRI_STATES)} and ${oneOf(t.poe, e.TRI_STATES)} and ${oneOf(t.dot1x, e.TRI_STATES)}`,
    ),
    check('port_configs_mode', oneOf(t.mode, e.PORT_MODES)),
    check('port_configs_allowed', oneOf(t.allowedVlanMode, e.ALLOWED_VLAN_MODES)),
  ],
);

export const portAllowedVlans = sqliteTable(
  'port_allowed_vlans',
  { ...scope(), portId: text('port_id').notNull(), vlanId: text('vlan_id').notNull() },
  (t) => [
    primaryKey({ columns: [t.portId, t.vlanId] }),
    foreignKey({
      columns: [t.customerId, t.drawingId, t.portId],
      foreignColumns: [portConfigs.customerId, portConfigs.drawingId, portConfigs.portId],
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.customerId, t.drawingId, t.vlanId],
      foreignColumns: [vlans.customerId, vlans.drawingId, vlans.id],
    }),
  ],
);

export const transceivers = sqliteTable(
  'transceivers',
  {
    ...drawingBound(),
    portId: text('port_id').notNull().unique(),
    kind: text('kind', { enum: e.TRANSCEIVER_KINDS }).notNull(),
    connector: text('connector', { enum: e.TRANSCEIVER_CONNECTORS }).notNull(),
    speedMbps: integer('speed_mbps'),
  },
  (t) => [
    onPort(t),
    check('transceivers_kind', oneOf(t.kind, e.TRANSCEIVER_KINDS)),
    check('transceivers_connector', oneOf(t.connector, e.TRANSCEIVER_CONNECTORS)),
  ],
);

export const cables = sqliteTable(
  'cables',
  {
    ...drawingBound(),
    label: text('label').notNull().default(''),
    kind: text('kind', { enum: e.CABLE_KINDS }).notNull(),
    color: text('color').notNull(),
    lengthMm: integer('length_mm'),
    lengthSource: text('length_source', { enum: e.LENGTH_SOURCES }).notNull().default('unknown'),
    status: text('status', { enum: e.CABLE_STATUSES }).notNull().default('unknown'),
    note: text('note').notNull().default(''),
  },
  (t) => [
    unique('cables_scope').on(t.customerId, t.drawingId, t.id),
    inDrawing(t),
    check('cables_kind', oneOf(t.kind, e.CABLE_KINDS)),
    check('cables_status', oneOf(t.status, e.CABLE_STATUSES)),
    check('cables_length_source', oneOf(t.lengthSource, e.LENGTH_SOURCES)),
    check('cables_length', sql`(${t.lengthMm} is null) = (${t.lengthSource} = 'unknown')`),
  ],
);

export const cableEnds = sqliteTable(
  'cable_ends',
  {
    id: id(),
    ...scope(),
    cableId: text('cable_id').notNull(),
    side: text('side', { enum: e.CABLE_SIDES }).notNull(),
    lane: integer('lane').notNull().default(1),
    /** Null: the cable is there, but this end has not been traced yet. */
    portId: text('port_id'),
  },
  (t) => [
    unique('cable_ends_one_cable_per_port').on(t.portId),
    unique('cable_ends_lane').on(t.cableId, t.side, t.lane),
    foreignKey({
      columns: [t.customerId, t.drawingId, t.cableId],
      foreignColumns: [cables.customerId, cables.drawingId, cables.id],
    }).onDelete('cascade'),
    // No cascade: a port with a cable cannot disappear without deciding what happens to the cable.
    foreignKey({
      columns: [t.customerId, t.drawingId, t.portId],
      foreignColumns: [ports.customerId, ports.drawingId, ports.id],
    }),
    check('cable_ends_side', oneOf(t.side, e.CABLE_SIDES)),
    check('cable_ends_lanes', sql`${t.lane} between 1 and 8 and (${t.side} = 'B' or ${t.lane} = 1)`),
  ],
);

/**
 * Photos of racks. The files are in the data folder, under the id. A photo belongs to the real rack and
 * not to one drawing, so it knows the first record of that rack and stays when a design is carried out.
 */
export const photos = sqliteTable(
  'photos',
  {
    id: id(),
    customerId: text('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    rackId: text('rack_id').notNull(),
    side: text('side', { enum: e.FACES }).notNull(),
    takenAt: text('taken_at').notNull(),
    addedAt: text('added_at').notNull().default(now),
    addedBy: text('added_by').notNull(),
    shownAt: text('shown_at'),
  },
  (t) => [index('photos_rack').on(t.customerId, t.rackId), check('photos_side', oneOf(t.side, e.FACES))],
);

/** Why a finding of the checks may stay as it is. */
export const acceptances = sqliteTable(
  'acceptances',
  {
    ...drawingBound(),
    findingKey: text('finding_key').notNull(),
    reason: text('reason').notNull(),
    acceptedBy: text('accepted_by').notNull(),
    acceptedAt: text('accepted_at').notNull(),
  },
  (t) => [unique('acceptances_finding').on(t.drawingId, t.findingKey), inDrawing(t)],
);

/**
 * Findings that disappeared because somebody changed the drawing. The rest is not stored: what is open
 * always follows from the drawing itself.
 */
export const solvedFindings = sqliteTable(
  'solved_findings',
  {
    id: id(),
    ...scope(),
    at: text('at').notNull(),
    solvedBy: text('solved_by').notNull(),
    finding: text('finding', { mode: 'json' }).$type<Finding>().notNull(),
  },
  (t) => [inDrawing(t), index('solved_findings_by_date').on(t.drawingId, t.at)],
);

/** The current drawing as it was when a design was made, packed. Kept with the design. */
export const designBases = sqliteTable(
  'design_bases',
  {
    ...scope(),
    dossier: blob('dossier', { mode: 'buffer' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.customerId, t.drawingId] }), inDrawing(t)],
);

/**
 * What the customer keeps seeing while the view is paused: every visible drawing as it was then, complete
 * and packed. What may be shown of it is decided when it is read, so hiding something works at once.
 * No reference to the drawing itself: a design that is carried out in the meantime changes nothing here.
 */
export const releasedDrawings = sqliteTable(
  'released_drawings',
  {
    customerId: text('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    drawingId: text('drawing_id').notNull(),
    kind: text('kind', { enum: e.DRAWING_KINDS }).notNull(),
    name: text('name').notNull(),
    dossier: blob('dossier', { mode: 'buffer' }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.customerId, t.drawingId] }),
    check('released_drawings_kind', oneOf(t.kind, e.DRAWING_KINDS)),
  ],
);

/** Commands that were carried out, so one that is sent twice counts once. */
export const appliedCommands = sqliteTable(
  'applied_commands',
  {
    ...scope(),
    commandId: text('command_id').notNull(),
    at: text('at').notNull().default(now),
    result: text('result', { mode: 'json' })
      .$type<{ revision: number; revisions: Record<string, number> }>()
      .notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.customerId, t.drawingId, t.commandId] }),
    inDrawing(t),
    index('applied_commands_by_date').on(t.at),
  ],
);

/** Append-only; see the triggers. No foreign key, so the trail survives what it describes. */
export const auditEvents = sqliteTable(
  'audit_events',
  {
    id: id(),
    at: text('at').notNull().default(now),
    customerId: text('customer_id'),
    actorId: text('actor_id').notNull(),
    actorName: text('actor_name').notNull(),
    action: text('action').notNull(),
    objectType: text('object_type').notNull(),
    objectId: text('object_id').notNull(),
    before: text('before', { mode: 'json' }),
    after: text('after', { mode: 'json' }),
  },
  (t) => [index('audit_events_by_customer').on(t.customerId, t.at)],
);

export const users = sqliteTable(
  'users',
  {
    id: id(),
    /** Lower case; this is how Cloudflare Access and the sign-in form find an account. */
    email: text('email').notNull().unique(),
    name: text('name').notNull(),
    role: text('role', { enum: e.ROLES }).notNull(),
    disabledAt: text('disabled_at'),
    createdAt: text('created_at').notNull().default(now),
    lastSignInAt: text('last_sign_in_at'),
    /** Only used with AUTH_MODE=local. */
    passwordHash: text('password_hash'),
    totpSecret: text('totp_secret'),
    /** Last accepted time step, so a code works once. */
    totpLastStep: integer('totp_last_step'),
  },
  (t) => [
    check('users_role', oneOf(t.role, e.ROLES)),
    check('users_email', sql`${t.email} = lower(${t.email})`),
  ],
);

const ofUser = () =>
  text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' });

/** Which dossiers a customer account may open. */
export const userCustomers = sqliteTable(
  'user_customers',
  {
    userId: ofUser(),
    customerId: text('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.userId, t.customerId] })],
);

export const passkeys = sqliteTable(
  'passkeys',
  {
    /** Credential id as the authenticator reports it. */
    id: id(),
    userId: ofUser(),
    name: text('name').notNull(),
    publicKey: blob('public_key', { mode: 'buffer' }).notNull(),
    counter: integer('counter').notNull(),
    transports: text('transports', { mode: 'json' }).$type<string[]>().notNull(),
    createdAt: text('created_at').notNull().default(now),
    lastUsedAt: text('last_used_at'),
  },
  (t) => [index('passkeys_by_user').on(t.userId)],
);

/** Only the hash of the cookie is stored, so a copy of the database does not contain usable sessions. */
export const sessions = sqliteTable(
  'sessions',
  {
    tokenHash: text('token_hash').primaryKey(),
    userId: ofUser(),
    entrance: text('entrance', { enum: e.ENTRANCES }).notNull(),
    createdAt: integer('created_at').notNull(),
    lastSeenAt: integer('last_seen_at').notNull(),
  },
  (t) => [index('sessions_by_user').on(t.userId)],
);

/** One-time links to set up an account. Without a user it is the code for the very first administrator. */
export const invites = sqliteTable('invites', {
  tokenHash: text('token_hash').primaryKey(),
  userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
  totpSecret: text('totp_secret').notNull(),
  expiresAt: integer('expires_at').notNull(),
});

/** The logo of the installation, drawn again as PNG. */
export const logo = sqliteTable(
  'logo',
  {
    id: integer('id').primaryKey(),
    png: blob('png', { mode: 'buffer' }).notNull(),
    hash: text('hash').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
  },
  (t) => [check('logo_one_row', sql`${t.id} = 1`)],
);

/** Settings of the whole installation, in one row. */
export const settings = sqliteTable(
  'settings',
  {
    id: integer('id').primaryKey(),
    value: text('value', { mode: 'json' }).$type<Partial<Settings>>().notNull(),
  },
  (t) => [check('settings_one_row', sql`${t.id} = 1`)],
);

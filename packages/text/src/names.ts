import type { ComparedType, FindingSeverity, MaterialGroup, UnknownKind } from '@rackplanner/core';
import type {
  AllowedVlanMode,
  BackupReason,
  CableKind,
  CableStatus,
  DepthSource,
  DeviceCategory,
  DrawingKind,
  EndpointKind,
  LayoutStatus,
  LengthSource,
  ModelElement,
  ModelOrigin,
  ModuleKind,
  Mount,
  PortFunction,
  PortMode,
  PortType,
  RackType,
  Role,
  TransceiverKind,
  TriState,
  UNumbering,
  VlanPurpose,
} from '@rackplanner/schema';
import { MESSAGES, type MessageKey } from './messages.ts';

export type { MessageKey };

export type Language = 'nl' | 'en';

export type Translate = (key: MessageKey, values?: Record<string, string | number>) => string;

export function translator(language: Language): Translate {
  const column = language === 'nl' ? 0 : 1;
  return (key, values) =>
    MESSAGES[key][column].replace(/\{(\w+)\}/g, (match, name: string) => String(values?.[name] ?? match));
}

type Names<K extends string> = Record<K, [nl: string, en: string]>;

const CABLE_KIND_NAMES: Names<CableKind> = {
  cat5e: ['Cat 5e', 'Cat 5e'],
  cat6: ['Cat 6', 'Cat 6'],
  cat6a: ['Cat 6A', 'Cat 6A'],
  'fiber-om3': ['Glas OM3', 'Fibre OM3'],
  'fiber-om4': ['Glas OM4', 'Fibre OM4'],
  'fiber-os2': ['Glas OS2', 'Fibre OS2'],
  dac: ['DAC', 'DAC'],
  'dac-breakout': ['DAC-breakout', 'DAC breakout'],
  console: ['Consolekabel', 'Console cable'],
  usb: ['USB', 'USB'],
  'power-c13-c14': ['Stroom C13-C14', 'Power C13-C14'],
  'power-c19-c20': ['Stroom C19-C20', 'Power C19-C20'],
  'power-schuko-c13': ['Stroom Schuko-C13', 'Power Schuko-C13'],
  'power-other': ['Stroom, andere stekker of adapter', 'Power, other plug or adapter'],
  other: ['Overig', 'Other'],
};
const STATUS_NAMES: Names<CableStatus> = {
  planned: ['gepland', 'planned'],
  connected: ['aangesloten', 'connected'],
  tested: ['getest', 'tested'],
  unknown: ['onbekend', 'unknown'],
};
const LENGTH_SOURCE_NAMES: Names<LengthSource> = {
  measured: ['gemeten', 'measured'],
  calculated: ['berekend', 'calculated'],
  unknown: ['onbekend', 'unknown'],
};
const ENDPOINT_NAMES: Names<EndpointKind> = {
  wall_outlet: ['Wandcontactdoos', 'Wall outlet'],
  workstation: ['Werkplek', 'Workstation'],
  phone: ['Telefoon', 'Phone'],
  access_point: ['Access point', 'Access point'],
  camera: ['Camera', 'Camera'],
  printer: ['Printer', 'Printer'],
  server: ['Server', 'Server'],
  iot: ['IoT-apparaat', 'IoT device'],
  guest: ['Gastaansluiting', 'Guest connection'],
  provider: ['Provider', 'Provider'],
  mains: ['Stroomgroep', 'Mains circuit'],
  other: ['Overig', 'Other'],
};
const MOUNT_NAMES: Names<Mount> = {
  front: ['voorste stijlen', 'front rails'],
  rear: ['achterste stijlen', 'rear rails'],
  both: ['beide stijlen', 'both rails'],
  shelf: ['op legbord', 'on a shelf'],
  vertical_rear: ['verticaal achterin', 'vertical at the rear'],
};
const MODE_NAMES: Names<PortMode> = {
  access: ['access', 'access'],
  trunk: ['trunk', 'trunk'],
  routed: ['routed', 'routed'],
  unknown: ['modus onbekend', 'mode unknown'],
};

const TRI_STATE_NAMES: Names<TriState> = {
  on: ['aan', 'on'],
  off: ['uit', 'off'],
  unknown: ['onbekend', 'unknown'],
};
const ALLOWED_NAMES: Names<AllowedVlanMode> = {
  list: ['alleen deze', 'only these'],
  all: ['alle VLANs', 'all VLANs'],
  unknown: ['onbekend', 'unknown'],
};
const PURPOSE_NAMES: Names<VlanPurpose> = {
  management: ['Beheer', 'Management'],
  users: ['Gebruikers', 'Users'],
  guest: ['Gasten', 'Guests'],
  voice: ['Telefonie', 'Voice'],
  iot: ['IoT', 'IoT'],
  camera: ["Camera's", 'Cameras'],
  other: ['Overig', 'Other'],
};
const SEVERITY_NAMES: Names<FindingSeverity> = {
  error: ['Fout', 'Error'],
  warning: ['Waarschuwing', 'Warning'],
  attention: ['Aandachtspunt', 'Point of attention'],
  unverifiable: ['Niet te controleren', 'Cannot be checked'],
};
const UNKNOWN_NAMES: Names<UnknownKind> = {
  cable_end: ['Kabels met een uiteinde dat niet is vastgelegd', 'Cables with an end that was not recorded'],
  port_state: ['Poorten: aan of uit', 'Ports: on or off'],
  port_mode: ['Poorten: modus', 'Ports: mode'],
  port_vlan: ['Poorten: VLAN', 'Ports: VLAN'],
  port_trunk: ['Trunks: toegestane VLANs', 'Trunks: allowed VLANs'],
  port_poe: ['Poorten: PoE aan of uit', 'Ports: PoE on or off'],
  port_dot1x: ['Poorten: 802.1X aan of uit', 'Ports: 802.1X on or off'],
  endpoint_poe: ['Endpoints: PoE-behoefte', 'Endpoints: PoE demand'],
  endpoint_room: ['Endpoints: ruimte', 'Endpoints: room'],
  device_depth: ['Apparaten: diepte', 'Devices: depth'],
  device_power: ['Apparaten: vermogen', 'Devices: power'],
  device_poe_budget: ['Switches: PoE-budget', 'Switches: PoE budget'],
  device_supply: ['Apparaten: waar de voeding op zit', 'Devices: where the supply is plugged in'],
  transceiver: ['Poorten: transceiver', 'Ports: transceiver'],
  cable_status: ['Kabels: status', 'Cables: status'],
  cable_length: ['Kabels: lengte', 'Cables: length'],
};

const FUNCTION_NAMES: Names<PortFunction> = {
  network: ['netwerk', 'network'],
  passthrough: ['doorgaand', 'pass-through'],
  power_in: ['stroom in', 'power in'],
  power_out: ['stroom uit', 'power out'],
  console: ['console', 'console'],
  other: ['overig', 'other'],
};
const RACK_TYPE_NAMES: Names<RackType> = {
  cabinet: ['Staande kast', 'Cabinet'],
  wall: ['Wandkast', 'Wall cabinet'],
  open_frame: ['Open frame', 'Open frame'],
};
const NUMBERING_NAMES: Names<UNumbering> = {
  bottom_up: ['U1 onderaan', 'U1 at the bottom'],
  top_down: ['U1 bovenaan', 'U1 at the top'],
};
const TRANSCEIVER_NAMES: Names<TransceiverKind> = {
  sr: ['SR, multi-mode', 'SR, multi-mode'],
  lr: ['LR, single-mode', 'LR, single-mode'],
  'bx-u': ['BX-U, één vezel', 'BX-U, single strand'],
  'bx-d': ['BX-D, één vezel', 'BX-D, single strand'],
  rj45: ['RJ45-module', 'RJ45 module'],
};

const PORT_TYPE_NAMES: Names<PortType> = {
  rj45: ['RJ45', 'RJ45'],
  sfp: ['SFP', 'SFP'],
  'sfp+': ['SFP+', 'SFP+'],
  sfp28: ['SFP28', 'SFP28'],
  sfp56: ['SFP56', 'SFP56'],
  'qsfp+': ['QSFP+', 'QSFP+'],
  qsfp28: ['QSFP28', 'QSFP28'],
  qsfp56: ['QSFP56', 'QSFP56'],
  'qsfp-dd': ['QSFP-DD', 'QSFP-DD'],
  osfp: ['OSFP', 'OSFP'],
  'lc-duplex': ['LC-duplex', 'LC duplex'],
  sc: ['SC', 'SC'],
  st: ['ST', 'ST'],
  idc: ['LSA-aansluiting', 'Punch-down'],
  'console-rj45': ['Console RJ45', 'Console RJ45'],
  'console-usb': ['Console USB', 'Console USB'],
  'usb-a': ['USB-A', 'USB-A'],
  'usb-c': ['USB-C', 'USB-C'],
  c13: ['C13-uitgang', 'C13 outlet'],
  c14: ['C14-inlaat', 'C14 inlet'],
  c19: ['C19-uitgang', 'C19 outlet'],
  c20: ['C20-inlaat', 'C20 inlet'],
  schuko: ['Schuko', 'Schuko'],
  dc: ['Laagspanning', 'Low voltage'],
  'power-other': ['Andere stroomstekker', 'Other power connector'],
  other: ['Overig', 'Other'],
};
const CATEGORY_NAMES: Names<DeviceCategory> = {
  switch: ['Switch', 'Switch'],
  gateway: ['Gateway of firewall', 'Gateway or firewall'],
  router: ['Router', 'Router'],
  server: ['Server', 'Server'],
  storage: ['Opslag', 'Storage'],
  patch_panel: ['Patchpaneel', 'Patch panel'],
  fiber_panel: ['Glaspaneel', 'Fibre panel'],
  cable_manager: ['Kabelgeleider', 'Cable manager'],
  brush_panel: ['Borstelpaneel', 'Brush panel'],
  blank: ['Blindplaat', 'Blank panel'],
  shelf: ['Legbord', 'Shelf'],
  drawer: ['Lade', 'Drawer'],
  pdu: ['PDU', 'PDU'],
  ups: ['UPS', 'UPS'],
  chassis: ['Chassis', 'Chassis'],
  other: ['Overig', 'Other'],
};
const ORIGIN_NAMES: Names<ModelOrigin> = {
  own: ['Eigen model', 'Own model'],
  template: ['Sjabloon', 'Template'],
  netbox: ['NetBox', 'NetBox'],
};
const LAYOUT_NAMES: Names<LayoutStatus> = {
  verified: ['Gecontroleerd', 'Verified'],
  approximate: ['Bij benadering', 'Approximate'],
};
const DEPTH_NAMES: Names<DepthSource> = {
  datasheet: ['Uit het datablad', 'From the datasheet'],
  measured: ['Zelf gemeten', 'Measured'],
  reported: ['Opgave van derden, niet nagekeken', 'Reported by others, not checked'],
  estimate: ['Schatting', 'Estimate'],
  unknown: ['Onbekend', 'Unknown'],
};
const MODULE_NAMES: Names<ModuleKind> = {
  network: ['Netwerk', 'Network'],
  power: ['Voeding', 'Power'],
  fan: ['Ventilator', 'Fan'],
  other: ['Overig', 'Other'],
};
const ELEMENT_NAMES: Names<ModelElement['kind']> = {
  display: ['Display', 'Display'],
  vent: ['Ventilatiesleuven', 'Vents'],
  'drive-bay': ['Schijfsleuf', 'Drive bay'],
  fan: ['Ventilator', 'Fan'],
  brush: ['Borstel', 'Brush'],
  'cable-ring': ['Kabelring', 'Cable ring'],
  label: ['Etiket', 'Label'],
};

const ROLE_NAMES: Names<Role> = {
  admin: ['Beheerder', 'Administrator'],
  technician: ['Technicus', 'Technician'],
  reader: ['Lezer', 'Reader'],
  customer: ['Klant', 'Customer'],
};

const COMPARED_NAMES: Names<ComparedType> = {
  sites: ['Locaties', 'Sites'],
  rooms: ['Ruimtes', 'Rooms'],
  rackRows: ['Rijen', 'Rows'],
  racks: ['Racks', 'Racks'],
  devices: ['Apparaten', 'Devices'],
  cables: ['Kabels', 'Cables'],
  ports: ['Poorten', 'Ports'],
  endpoints: ['Endpoints', 'Endpoints'],
  vlans: ['VLANs', 'VLANs'],
};
const MATERIAL_NAMES: Names<MaterialGroup> = {
  racks: ['Racks', 'Racks'],
  devices: ['Apparaten', 'Devices'],
  modules: ['Modules', 'Modules'],
  panels: ['Panelen en legborden', 'Panels and shelves'],
  transceivers: ['Transceivers', 'Transceivers'],
  cables: ['Patchkabels en stroomkabels', 'Patch and power cables'],
  fixed: ['Vaste bekabeling', 'Fixed cabling'],
};
const DRAWING_NAMES: Names<DrawingKind> = {
  existing: ['Bestaand', 'Current'],
  design: ['Ontwerp', 'Design'],
};

export const BACKUP_NAMES: Names<BackupReason> = {
  daily: ['Dagelijks', 'Daily'],
  manual: ['Handmatig', 'By hand'],
  update: ['Voor een update', 'Before an update'],
  restore: ['Voor een herstel', 'Before a restore'],
};

/** Written by the server as short words; a word without a name here is shown as it is. */
const AUDIT_ACTIONS: Record<string, readonly [string, string]> = {
  create: ['toegevoegd', 'added'],
  insert: ['toegevoegd', 'added'],
  update: ['gewijzigd', 'changed'],
  delete: ['verwijderd', 'removed'],
  sign_in: ['ingelogd', 'signed in'],
  sign_in_refused: ['inloggen geweigerd', 'sign-in refused'],
  invite: ['uitgenodigd', 'invited'],
  set_up: ['account ingesteld', 'account set up'],
  add_passkey: ['passkey toegevoegd', 'passkey added'],
  remove_passkey: ['passkey verwijderd', 'passkey removed'],
  export: ['geëxporteerd', 'exported'],
  import: ['geïmporteerd', 'imported'],
  backup: ['gemaakt', 'made'],
  restore: ['teruggezet', 'restored'],
  'model.create': ['toegevoegd', 'added'],
  'model.update': ['gewijzigd', 'changed'],
  'model.delete': ['verwijderd', 'removed'],
};
const AUDIT_OBJECTS: Record<string, readonly [string, string]> = {
  user: ['Gebruiker', 'User'],
  backup: ['Back-up', 'Backup'],
  model: ['Model', 'Model'],
  customers: ['Klant', 'Customer'],
  drawings: ['Tekening', 'Drawing'],
  sites: ['Locatie', 'Site'],
  rooms: ['Ruimte', 'Room'],
  rackRows: ['Rij', 'Row'],
  racks: ['Rack', 'Rack'],
  devices: ['Apparaat', 'Device'],
  ports: ['Poort', 'Port'],
  portConfigs: ['Poortconfiguratie', 'Port configuration'],
  transceivers: ['Transceiver', 'Transceiver'],
  cables: ['Kabel', 'Cable'],
  cableEnds: ['Kabeluiteinde', 'Cable end'],
  endpoints: ['Endpoint', 'Endpoint'],
  vlans: ['VLAN', 'VLAN'],
  acceptances: ['Geaccepteerde bevinding', 'Accepted finding'],
  photos: ['Foto', 'Photo'],
  settings: ['Instellingen', 'Settings'],
};
/** Field names as they appear in differences and in the audit log. */
const FIELDS: Record<string, readonly [string, string]> = {
  name: ['naam', 'name'],
  shortCode: ['korte code', 'short code'],
  internalNotes: ['interne notities', 'internal notes'],
  email: ['e-mailadres', 'email address'],
  role: ['rol', 'role'],
  disabled: ['geblokkeerd', 'blocked'],
  customerIds: ['klantdossiers', 'customer files'],
  address: ['adres', 'address'],
  floor: ['verdieping', 'floor'],
  note: ['notitie', 'note'],
  notes: ['notities', 'notes'],
  siteId: ['locatie', 'site'],
  roomId: ['ruimte', 'room'],
  rowId: ['rij', 'row'],
  rackId: ['rack', 'rack'],
  sortOrder: ['volgorde', 'order'],
  positionInRow: ['plaats in rij', 'position in row'],
  heightU: ['hoogte in U', 'height in U'],
  type: ['type', 'type'],
  widthMm: ['breedte in mm', 'width in mm'],
  outerDepthMm: ['buitendiepte in mm', 'outer depth in mm'],
  railDistanceMm: ['stijlafstand in mm', 'rail distance in mm'],
  frontRailToDoorMm: ['voorste stijl tot deur in mm', 'front rail to door in mm'],
  rearRailToDoorMm: ['achterste stijl tot deur in mm', 'rear rail to door in mm'],
  cableClearanceMm: ['vrije kabelruimte in mm', 'free cable space in mm'],
  numbering: ['U-nummering', 'U numbering'],
  lastCheckedAt: ['laatst gecontroleerd op', 'last checked at'],
  lastCheckedBy: ['laatst gecontroleerd door', 'last checked by'],
  mount: ['montage', 'mounting'],
  positionU: ['U-positie van onder', 'U position from the bottom'],
  shelfDeviceId: ['legbord', 'shelf'],
  xMm: ['plaats op legbord in mm', 'position on shelf in mm'],
  mac: ['MAC-adres', 'MAC address'],
  ip: ['IP-adres', 'IP address'],
  serial: ['serienummer', 'serial number'],
  externalId: ['extern nummer', 'external number'],
  managementIp: ['beheer-IP', 'management IP'],
  measuredWatts: ['gemeten vermogen in W', 'measured power in W'],
  powerWarningPercent: ['waarschuwing stroom in %', 'power warning in %'],
  cableSlackMm: ['speling kabellengte in mm', 'cable length slack in mm'],
  backupKeepDays: ['back-ups bewaren in dagen', 'keep backups in days'],
  appName: ['naam', 'name'],
  accentColor: ['kleur van knoppen', 'colour of buttons'],
  barColor: ['kleur van de bovenbalk', 'colour of the top bar'],
  logoOnWhite: ['logo op een wit vlak', 'logo on a white area'],
  checkIntervalMonths: ['rack opnieuw controleren na maanden', 'check rack again after months'],
  labelCode: ['code op labels', 'code on labels'],
  rack: ['rack', 'rack'],
  side: ['kant', 'side'],
  takenAt: ['gemaakt op', 'taken on'],
  shownAt: ['zichtbaar voor de klant sinds', 'visible to the customer since'],
  file: ['bestand', 'file'],
  model: ['model', 'model'],
  portType: ['soort poort', 'port type'],
  function: ['functie', 'function'],
  adminState: ['aan of uit', 'on or off'],
  mode: ['modus', 'mode'],
  nativeVlanId: ['native VLAN', 'native VLAN'],
  allowedVlanMode: ['toegestane VLANs', 'allowed VLANs'],
  allowedVlanIds: ['lijst van VLANs', 'list of VLANs'],
  speedMbps: ['snelheid in Mbit/s', 'speed in Mbit/s'],
  poe: ['PoE', 'PoE'],
  lagGroup: ['LAG-groep', 'LAG group'],
  dot1x: ['802.1X', '802.1X'],
  description: ['omschrijving', 'description'],
  label: ['label', 'label'],
  kind: ['soort', 'type'],
  color: ['kleur', 'colour'],
  lengthMm: ['lengte', 'length'],
  lengthSource: ['bron van de lengte', 'source of the length'],
  status: ['status', 'status'],
  portId: ['poort', 'port'],
  transceiver: ['transceiver', 'transceiver'],
  basedOn: ['kopie van', 'copy of'],
  archivedAt: ['gearchiveerd op', 'archived on'],
  from: ['van', 'from'],
  to: ['naar', 'to'],
  poeWatts: ['PoE-behoefte in W', 'PoE demand in W'],
  vid: ['nummer', 'number'],
  subnet: ['subnet', 'subnet'],
  vendor: ['merk', 'vendor'],
  version: ['versie', 'version'],
  uHeight: ['hoogte in U', 'height in U'],
  depthMm: ['diepte in mm', 'depth in mm'],
  layoutStatus: ['status van de indeling', 'layout status'],
  source: ['bron', 'source'],
  purpose: ['doel', 'purpose'],
  finding: ['bevinding', 'finding'],
  findingKey: ['bevinding', 'finding'],
  reason: ['reden', 'reason'],
  acceptedBy: ['geaccepteerd door', 'accepted by'],
  acceptedAt: ['geaccepteerd op', 'accepted on'],
  sharedAt: ['gedeeld met de klant op', 'shared with the customer on'],
  viewPausedAt: ['klantweergave gepauzeerd op', 'customer view paused on'],
  showIp: ['klant ziet IP-adressen', 'customer sees IP addresses'],
  showMac: ['klant ziet MAC-adressen', 'customer sees MAC addresses'],
  showSerial: ['klant ziet serienummers', 'customer sees serial numbers'],
  showPhotos: ["klant ziet foto's", 'customer sees photos'],
  showVlans: ['klant ziet VLANs', 'customer sees VLANs'],
  showPortConfig: ['klant ziet poortconfiguratie', 'customer sees port settings'],
  showEndpoints: ['klant ziet endpoints', 'customer sees endpoints'],
  allowPdf: ['klant mag PDF downloaden', 'customer may download PDF'],
};
const wordOf = (names: Record<string, readonly [string, string]>) => (word: string, language: Language) =>
  names[word]?.[language === 'nl' ? 0 : 1] ?? word;
export const auditActionName = wordOf(AUDIT_ACTIONS);
export const auditObjectName = wordOf(AUDIT_OBJECTS);
export const fieldName = wordOf(FIELDS);

export const NAMES = {
  portType: PORT_TYPE_NAMES,
  category: CATEGORY_NAMES,
  origin: ORIGIN_NAMES,
  layoutStatus: LAYOUT_NAMES,
  depthSource: DEPTH_NAMES,
  moduleKind: MODULE_NAMES,
  element: ELEMENT_NAMES,
  role: ROLE_NAMES,
  cableKind: CABLE_KIND_NAMES,
  cableStatus: STATUS_NAMES,
  lengthSource: LENGTH_SOURCE_NAMES,
  endpointKind: ENDPOINT_NAMES,
  mount: MOUNT_NAMES,
  portMode: MODE_NAMES,
  triState: TRI_STATE_NAMES,
  allowedVlans: ALLOWED_NAMES,
  vlanPurpose: PURPOSE_NAMES,
  severity: SEVERITY_NAMES,
  unknown: UNKNOWN_NAMES,
  portFunction: FUNCTION_NAMES,
  rackType: RACK_TYPE_NAMES,
  numbering: NUMBERING_NAMES,
  transceiver: TRANSCEIVER_NAMES,
  drawingKind: DRAWING_NAMES,
  compared: COMPARED_NAMES,
  material: MATERIAL_NAMES,
};

export function nameOf<K extends string>(names: Names<K>, key: K, language: Language): string {
  return names[key][language === 'nl' ? 0 : 1];
}

const NOUNS = {
  site: ['locatie', 'locaties', 'site', 'sites'],
  room: ['ruimte', 'ruimtes', 'room', 'rooms'],
  rack: ['rack', 'racks', 'rack', 'racks'],
  device: ['apparaat', 'apparaten', 'device', 'devices'],
  cable: ['kabel', 'kabels', 'cable', 'cables'],
  endpoint: ['endpoint', 'endpoints', 'endpoint', 'endpoints'],
} as const;

/** "1 kabel" or "3 kabels". */
export function countOf(noun: keyof typeof NOUNS, n: number, language: Language): string {
  return `${n} ${NOUNS[noun][(language === 'nl' ? 0 : 2) + (n === 1 ? 0 : 1)]}`;
}

/** "2 racks, 14 apparaten en 60 kabels", without the kinds that are zero. */
export function countList(
  counts: Partial<Record<keyof typeof NOUNS, number>>,
  language: Language,
): string | null {
  const parts = Object.entries(counts)
    .filter(([, n]) => n > 0)
    .map(([noun, n]) => countOf(noun as keyof typeof NOUNS, n, language));
  return parts.length > 0 ? new Intl.ListFormat(language).format(parts) : null;
}

export function formatLength(mm: number, language: Language): string {
  const metres = new Intl.NumberFormat(language, { maximumFractionDigits: 2 }).format(mm / 1000);
  return `${metres} m`;
}

/** The keys of a list with their names, for a drop-down list. */
export function optionsOf<K extends string>(names: Names<K>, language: Language): [K, string][] {
  return (Object.keys(names) as K[]).map((key) => [key, nameOf(names, key, language)]);
}

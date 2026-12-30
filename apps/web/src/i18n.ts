import type {
  CableKind,
  CableStatus,
  EndpointKind,
  LengthSource,
  Mount,
  PortMode,
  Role,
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

const ROLE_NAMES: Names<Role> = {
  admin: ['Beheerder', 'Administrator'],
  technician: ['Technicus', 'Technician'],
  reader: ['Lezer', 'Reader'],
  customer: ['Klant', 'Customer'],
};

/** Written by the server as short words; a word without a name here is shown as it is. */
const AUDIT_ACTIONS: Record<string, readonly [string, string]> = {
  create: ['toegevoegd', 'added'],
  update: ['gewijzigd', 'changed'],
  delete: ['verwijderd', 'removed'],
  remove: ['verwijderd', 'removed'],
  place: ['geplaatst', 'placed'],
  move: ['verplaatst', 'moved'],
  sign_in: ['ingelogd', 'signed in'],
  sign_in_refused: ['inloggen geweigerd', 'sign-in refused'],
  invite: ['uitgenodigd', 'invited'],
  set_up: ['account ingesteld', 'account set up'],
  add_passkey: ['passkey toegevoegd', 'passkey added'],
  remove_passkey: ['passkey verwijderd', 'passkey removed'],
};
const AUDIT_OBJECTS: Record<string, readonly [string, string]> = {
  user: ['Gebruiker', 'User'],
  customer: ['Klant', 'Customer'],
  device: ['Apparaat', 'Device'],
};
const wordOf = (names: Record<string, readonly [string, string]>) => (word: string, language: Language) =>
  names[word]?.[language === 'nl' ? 0 : 1] ?? word;
export const auditActionName = wordOf(AUDIT_ACTIONS);
export const auditObjectName = wordOf(AUDIT_OBJECTS);

export const NAMES = {
  role: ROLE_NAMES,
  cableKind: CABLE_KIND_NAMES,
  cableStatus: STATUS_NAMES,
  lengthSource: LENGTH_SOURCE_NAMES,
  endpointKind: ENDPOINT_NAMES,
  mount: MOUNT_NAMES,
  portMode: MODE_NAMES,
};

export function nameOf<K extends string>(names: Names<K>, key: K, language: Language): string {
  return names[key][language === 'nl' ? 0 : 1];
}

export function formatLength(mm: number, language: Language): string {
  const metres = new Intl.NumberFormat(language, { maximumFractionDigits: 2 }).format(mm / 1000);
  return `${metres} m`;
}

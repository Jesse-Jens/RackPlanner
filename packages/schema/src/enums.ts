import { z } from 'zod';

/** Every enum that ends up in the database lives here, so SQL CHECKs and validation share one source. */
export const DRAWING_KINDS = ['existing', 'design'] as const;
export const RACK_TYPES = ['wall', 'cabinet', 'open_frame'] as const;
export const U_NUMBERINGS = ['bottom_up', 'top_down'] as const;
export const MOUNTS = ['front', 'rear', 'both', 'shelf', 'vertical_rear'] as const;
export const FACES = ['front', 'rear'] as const;
export const PORT_FUNCTIONS = [
  'network',
  'passthrough',
  'power_in',
  'power_out',
  'console',
  'other',
] as const;
export const PORT_TYPES = [
  'rj45',
  'sfp',
  'sfp+',
  'sfp28',
  'sfp56',
  'qsfp+',
  'qsfp28',
  'qsfp56',
  'qsfp-dd',
  'osfp',
  'lc-duplex',
  'sc',
  'st',
  /** Punch-down termination on the back of a copper panel or wall outlet. */
  'idc',
  'console-rj45',
  'console-usb',
  'usb-a',
  'usb-c',
  'c13',
  'c14',
  'c19',
  'c20',
  'schuko',
  /** Low voltage, from an adapter or a direct current feed. */
  'dc',
  /** Any other mains connector, such as an industrial plug or a fixed cable. */
  'power-other',
  /** Anything without a shape of its own, such as DSL, T1 or a serial connector. */
  'other',
] as const;
export const CABLE_KINDS = [
  'cat5e',
  'cat6',
  'cat6a',
  'fiber-om3',
  'fiber-om4',
  'fiber-os2',
  'dac',
  'dac-breakout',
  'console',
  'usb',
  'power-c13-c14',
  'power-c19-c20',
  'power-schuko-c13',
  /** With an adapter, or between connectors that have no kind of their own. */
  'power-other',
  'other',
] as const;
export const LENGTH_SOURCES = ['measured', 'calculated', 'unknown'] as const;
export const CABLE_STATUSES = ['planned', 'connected', 'tested', 'unknown'] as const;
export const CABLE_SIDES = ['A', 'B'] as const;
export const TRI_STATES = ['on', 'off', 'unknown'] as const;
export const PORT_MODES = ['access', 'trunk', 'routed', 'unknown'] as const;
export const ALLOWED_VLAN_MODES = ['all', 'list', 'unknown'] as const;
export const TRANSCEIVER_KINDS = ['sr', 'lr', 'bx-u', 'bx-d', 'rj45'] as const;
export const TRANSCEIVER_CONNECTORS = ['lc-duplex', 'lc-simplex', 'rj45'] as const;
export const VLAN_PURPOSES = ['management', 'users', 'guest', 'voice', 'iot', 'camera', 'other'] as const;
export const ENDPOINT_KINDS = [
  /** Has a front and a rear port that are paired, so a trace runs straight through it. */
  'wall_outlet',
  'workstation',
  'phone',
  'access_point',
  'camera',
  'printer',
  'server',
  'iot',
  /** Something for visitors, such as an outlet in a waiting room. */
  'guest',
  'provider',
  'mains',
  'other',
] as const;
export const DEVICE_CATEGORIES = [
  'switch',
  'gateway',
  'router',
  'server',
  'storage',
  'patch_panel',
  'fiber_panel',
  'cable_manager',
  'brush_panel',
  'blank',
  'shelf',
  'drawer',
  'pdu',
  'ups',
  'chassis',
  'other',
] as const;
/** 'reported': quoted by somebody else and not compared with the datasheet. */
export const DEPTH_SOURCES = ['datasheet', 'measured', 'reported', 'estimate', 'unknown'] as const;
export const LAYOUT_STATUSES = ['verified', 'approximate'] as const;
/** Built-in templates, converted NetBox data, and models made by the users themselves. */
export const MODEL_ORIGINS = ['template', 'netbox', 'own'] as const;
export const MODULE_KINDS = ['network', 'power', 'fan', 'other'] as const;

export const ROLES = ['admin', 'technician', 'reader', 'customer'] as const;
/** Staff and customers come in through separate addresses, with separate routes behind them. */
export const ENTRANCES = ['staff', 'customer'] as const;

export type Role = (typeof ROLES)[number];
export type Entrance = (typeof ENTRANCES)[number];
export type DrawingKind = (typeof DRAWING_KINDS)[number];
export type RackType = (typeof RACK_TYPES)[number];
export type UNumbering = (typeof U_NUMBERINGS)[number];
export type Mount = (typeof MOUNTS)[number];
export type Face = (typeof FACES)[number];
export type PortFunction = (typeof PORT_FUNCTIONS)[number];
export type PortType = (typeof PORT_TYPES)[number];
export type CableKind = (typeof CABLE_KINDS)[number];
export type LengthSource = (typeof LENGTH_SOURCES)[number];
export type CableStatus = (typeof CABLE_STATUSES)[number];
export type CableSide = (typeof CABLE_SIDES)[number];
export type TriState = (typeof TRI_STATES)[number];
export type PortMode = (typeof PORT_MODES)[number];
export type AllowedVlanMode = (typeof ALLOWED_VLAN_MODES)[number];
export type TransceiverKind = (typeof TRANSCEIVER_KINDS)[number];
export type TransceiverConnector = (typeof TRANSCEIVER_CONNECTORS)[number];
export type VlanPurpose = (typeof VLAN_PURPOSES)[number];
export type EndpointKind = (typeof ENDPOINT_KINDS)[number];
export type DeviceCategory = (typeof DEVICE_CATEGORIES)[number];
export type DepthSource = (typeof DEPTH_SOURCES)[number];
export type LayoutStatus = (typeof LAYOUT_STATUSES)[number];
export type ModelOrigin = (typeof MODEL_ORIGINS)[number];
export type ModuleKind = (typeof MODULE_KINDS)[number];

export const zPortType = z.enum(PORT_TYPES);
export const zPortFunction = z.enum(PORT_FUNCTIONS);
export const zFace = z.enum(FACES);
export const zMount = z.enum(MOUNTS);

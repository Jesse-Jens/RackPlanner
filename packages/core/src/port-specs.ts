import type { PortFunction, PortType } from '@rackplanner/schema';

/** Connector family; two things can only be plugged together within one family. */
export type PortFamily = 'copper' | 'cage' | 'fiber' | 'console' | 'usb' | 'power' | 'other';

export interface PortSpec {
  /** Visible opening including its bezel. Nominal sizes, meant for drawing and not for manufacturing. */
  wMm: number;
  hMm: number;
  /** Default centre-to-centre distance when ports are ganged. */
  pitchXMm: number;
  pitchYMm: number;
  family: PortFamily;
  defaultFunction: PortFunction;
}

const spec = (
  wMm: number,
  hMm: number,
  pitchXMm: number,
  pitchYMm: number,
  family: PortFamily,
  defaultFunction: PortFunction = 'network',
): PortSpec => ({ wMm, hMm, pitchXMm, pitchYMm, family, defaultFunction });

export const PORT_SPECS: Record<PortType, PortSpec> = {
  rj45: spec(13, 12.2, 14, 13.4, 'copper'),
  sfp: spec(13.8, 8.8, 14.4, 11, 'cage'),
  'sfp+': spec(13.8, 8.8, 14.4, 11, 'cage'),
  sfp28: spec(13.8, 8.8, 14.4, 11, 'cage'),
  sfp56: spec(13.8, 8.8, 14.4, 11, 'cage'),
  'qsfp+': spec(18.6, 8.8, 19.4, 11, 'cage'),
  qsfp28: spec(18.6, 8.8, 19.4, 11, 'cage'),
  qsfp56: spec(18.6, 8.8, 19.4, 11, 'cage'),
  'qsfp-dd': spec(18.6, 8.8, 19.4, 11, 'cage'),
  osfp: spec(23, 13.4, 24, 15.4, 'cage'),
  'lc-duplex': spec(12.8, 9.4, 14, 13, 'fiber'),
  sc: spec(9.2, 9.6, 13, 13, 'fiber'),
  st: spec(9.6, 9.6, 13, 13, 'fiber'),
  idc: spec(13, 10, 14, 12, 'copper'),
  'console-rj45': spec(13, 12.2, 14, 13.4, 'console', 'console'),
  'console-usb': spec(8.2, 4.2, 12, 8, 'console', 'console'),
  'usb-a': spec(13.2, 5.8, 16, 9, 'usb', 'other'),
  'usb-c': spec(9.2, 3.6, 13, 8, 'usb', 'other'),
  c13: spec(28, 21, 30, 23, 'power', 'power_out'),
  c14: spec(28, 21, 32, 23, 'power', 'power_in'),
  c19: spec(33, 24, 35, 26, 'power', 'power_out'),
  c20: spec(33, 24, 36, 26, 'power', 'power_in'),
  schuko: spec(41, 41, 43, 43, 'power', 'power_out'),
  dc: spec(12, 12, 15, 15, 'power', 'power_in'),
  'power-other': spec(30, 24, 32, 26, 'power', 'power_in'),
  other: spec(13, 12, 16, 14, 'other', 'other'),
};

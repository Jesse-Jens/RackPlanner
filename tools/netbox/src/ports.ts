import { type PortBlock, type PortFunction, type PortType, zPortBlock } from '@rackplanner/schema';
import type { DeviceType, Interface, NamedPart } from './source.ts';

const INTERFACE_TYPES: Record<string, [PortType, number | null]> = {
  '100base-tx': ['rj45', 100],
  '1000base-t': ['rj45', 1000],
  '1000base-tx': ['rj45', 1000],
  '2.5gbase-t': ['rj45', 2500],
  '5gbase-t': ['rj45', 5000],
  '10gbase-t': ['rj45', 10_000],
  '1000base-x-sfp': ['sfp', 1000],
  '2.5gbase-x-sfp': ['sfp', 2500],
  '10gbase-x-sfpp': ['sfp+', 10_000],
  '25gbase-x-sfp28': ['sfp28', 25_000],
  '50gbase-x-sfp56': ['sfp56', 50_000],
  '40gbase-x-qsfpp': ['qsfp+', 40_000],
  '100gbase-x-qsfp28': ['qsfp28', 100_000],
  '200gbase-x-qsfp56': ['qsfp56', 200_000],
  '400gbase-x-qsfpdd': ['qsfp-dd', 400_000],
  '800gbase-x-qsfpdd': ['qsfp-dd', 800_000],
  '800gbase-x-osfp': ['osfp', 800_000],
};
/** Not something a cable can be plugged into, or only inside a stack or a chassis. */
const NOT_A_PORT =
  /^(ieee802|lag|virtual|bridge|lte|other-wireless|[45]g$|cisco-stack|juniper-vcp|.*-k[rx]$)/;

/** What a power sourcing port delivers according to the standard. */
const POE_WATTS: Record<string, number> = {
  'type1-ieee802.3af': 15.4,
  'type2-ieee802.3at': 30,
  'type3-ieee802.3bt': 60,
  'type4-ieee802.3bt': 90,
};

const PANEL_TYPES: Record<string, PortType> = {
  '8p8c': 'rj45',
  '110-punch': 'idc',
  lc: 'lc-duplex',
  sc: 'sc',
  'sc-upc': 'sc',
  st: 'st',
};

const INLETS: Record<string, PortType> = {
  'iec-60320-c14': 'c14',
  'iec-60320-c20': 'c20',
  'dc-terminal': 'dc',
  'usb-c': 'dc',
  'usb-micro-b': 'dc',
};
const OUTLETS: Record<string, PortType> = {
  'iec-60320-c13': 'c13',
  'iec-60320-c19': 'c19',
  'ita-f': 'schuko',
  'dc-terminal': 'dc',
};

export const inletType = (type: string): PortType => INLETS[type] ?? 'power-other';

/** Ports that look the same and follow each other; these become one block. */
export interface PortRun {
  portType: PortType;
  function: PortFunction | null;
  speedMbps: number | null;
  poeWatts: number | null;
  names: string[];
  rear?: PortType;
}

/** Names refer to places in a stack and in a chassis; a device on its own is number 1. */
const cleanName = (name: string) =>
  name
    .replace(/\{vc_position:?(\d*)\}/g, (_, n: string) => n || '1')
    .replaceAll('{module}', '{bay}')
    .replace(/\{(?!bay\})[^}]*\}/g, '')
    .trim();

function runs(ports: (Omit<PortRun, 'names'> & { name: string })[]): PortRun[] {
  const list: PortRun[] = [];
  const keyOf = (p: Omit<PortRun, 'names'>) =>
    [p.portType, p.function, p.speedMbps, p.poeWatts, p.rear].join('|');
  for (const { name, ...port } of ports) {
    const last = list.at(-1);
    if (last && keyOf(last) === keyOf(port) && last.names.length < 96) last.names.push(cleanName(name));
    else list.push({ ...port, names: [cleanName(name)] });
  }
  return list;
}

function networkPort(i: Interface) {
  const [portType, speedMbps] = INTERFACE_TYPES[i.type] ?? ['other', null];
  return {
    name: i.name,
    portType,
    speedMbps,
    function: portType === 'other' ? ('network' as const) : null,
    poeWatts: i.poe_mode === 'pse' ? (POE_WATTS[i.poe_type ?? ''] ?? null) : null,
  };
}

const extra = { speedMbps: null, poeWatts: null };

export const networkRuns = (source: Pick<DeviceType, 'interfaces'>, management: boolean): PortRun[] =>
  runs(
    (source.interfaces ?? [])
      .filter((i) => !NOT_A_PORT.test(i.type) && (i.mgmt_only ?? false) === management)
      .map(networkPort),
  );

export const consoleRuns = (source: Pick<DeviceType, 'console-ports' | 'console-server-ports'>): PortRun[] =>
  runs(
    [...(source['console-ports'] ?? []), ...(source['console-server-ports'] ?? [])].map((p) => ({
      ...extra,
      name: p.name,
      portType: p.type === 'rj-45' ? 'console-rj45' : p.type.startsWith('usb') ? 'console-usb' : 'other',
      function: 'console',
    })),
  );

export const outletRuns = (outlets: readonly NamedPart[] | undefined): PortRun[] =>
  runs(
    (outlets ?? []).map((p) => {
      const portType = OUTLETS[p.type] ?? 'power-other';
      return { ...extra, name: p.name, portType, function: 'power_out' };
    }),
  );

/** Ports that run straight through a panel. What is on the rear follows from the first rear port. */
export function panelRuns(source: Pick<DeviceType, 'front-ports' | 'rear-ports'>): PortRun[] {
  const front = source['front-ports'] ?? [];
  const rearType = PANEL_TYPES[source['rear-ports']?.[0]?.type ?? ''];
  return runs(
    front.map((p) => {
      const portType = PANEL_TYPES[p.type] ?? 'other';
      // A splice or a multi-fibre plug is drawn as the same connector as on the front.
      return { ...extra, name: p.name, portType, function: 'passthrough', rear: rearType ?? portType };
    }),
  );
}

interface Pattern {
  namePattern: string;
  startNumber: number;
}

/** One pattern for names that count up at the same place, otherwise null. */
export function patternOf(names: readonly string[]): Pattern | null {
  const first = names[0] ?? '';
  // From the back: in "Ethernet1/0/1" the last number is the one that counts.
  for (const match of [...first.matchAll(/\d+/g)].toReversed()) {
    const start = Number(match[0]);
    const before = first.slice(0, match.index);
    const after = first.slice(match.index + match[0].length);
    const padded = match[0].length > 1 && match[0].startsWith('0');
    if (!padded && names.every((name, i) => name === `${before}${start + i}${after}`)) {
      return { namePattern: `${before}{n}${after}`, startNumber: start };
    }
  }
  return null;
}

export type BlockPlace = Pick<PortBlock, 'face' | 'alignX'>;

/** A block for a run, still without a place; `arrangeBlocks` gives it one. */
export function blockOf(run: PortRun, id: string, place: BlockPlace): PortBlock {
  const count = run.names.length;
  const pattern = count > 1 ? patternOf(run.names) : null;
  return zPortBlock.parse({
    id,
    ...place,
    portType: run.portType,
    count,
    rows: 1,
    numbering: 'sequential',
    ...(pattern ?? (count === 1 ? { namePattern: run.names[0] } : { names: run.names })),
    ...(run.function && !run.rear && { function: run.function }),
    ...(run.rear && { passthroughTo: run.rear }),
    ...(run.speedMbps && { speedMbps: run.speedMbps }),
    ...(run.poeWatts && { poeWatts: run.poeWatts }),
    alignY: 'middle',
  });
}

import type { DeviceCategory } from '@rackplanner/schema';
import type { DeviceType } from './source.ts';

type Rule = readonly [pattern: RegExp, category: DeviceCategory];

/** First match wins. Tested against "model part-number". */
const RULES: Record<string, readonly Rule[]> = {
  Cisco: [
    [/\bucs-fi/i, 'switch'],
    [/\b(ucs|hyperflex|hx[a-z]?\d)/i, 'server'],
    [/\b(asa|firepower|fpr|secure firewall|csf|meraki mx|mx\d+|z\d)/i, 'gateway'],
    [
      /\b(isr|asr|ncs|csr|c8[0-9]{3}|c11\d\d|ir\d+|19\d\d|29\d\d\/?k9|39\d\d|8[0-9]{3}-?|72\d\d|crs-|vg\d|as2511|router)/i,
      'router',
    ],
  ],
  Dell: [
    [/\b(poweredge|vxrail|xc\d|precision|optiplex|r\d{3}|c6\d\d\d)/i, 'server'],
    [
      /\b(powervault|compellent|unity|me\d|md\d|sc\d|emc|data ?domain|powerstore|powerscale|isilon)/i,
      'storage',
    ],
    [/\b(kvm|kmm)/i, 'other'],
  ],
  HPE: [
    [/\b(proliant|apollo|synergy|dl\d|ml\d|bl\d|cray|edgeline|integrity|superdome)/i, 'server'],
    [/\b(msa|nimble|3par|storeeasy|storeonce|primera|alletra|storage|d\d{4} )/i, 'storage'],
    [/\b(msr|fsr)/i, 'router'],
    [/\b(90\d\d|70\d\d|72\d\d|controller|gateway)\b/i, 'gateway'],
    [/\b(pdu)\b/i, 'pdu'],
  ],
  Juniper: [
    [/\b(srx|ssg|netscreen|isg)/i, 'gateway'],
    [/\b(mx|acx|ptx|m\d|t\d|ctp|session smart|ssr)\d*/i, 'router'],
  ],
  MikroTik: [
    [/\b(crs|css|netpower|fiberbox)/i, 'switch'],
    [/./, 'router'],
  ],
  Netgear: [[/\b(readynas|rn\d)/i, 'storage']],
  Ubiquiti: [
    [/\b(dream|gateway|udm|uxg|usg|ucg)/i, 'gateway'],
    [/\b(edgerouter|er-|efg)/i, 'router'],
    [/\b(nvr|unvr|nas|storage|cloud key)/i, 'storage'],
    [/\bups\b/i, 'ups'],
    [/\bpdu\b/i, 'pdu'],
  ],
  Zyxel: [[/\b(usg|atp|zywall|vpn|flex|nsg)/i, 'gateway']],
  Fortinet: [
    [/\b(fortiswitch|fs-)/i, 'switch'],
    [/./, 'gateway'],
  ],
  'Palo Alto Networks': [[/./, 'gateway']],
  Sophos: [
    [/\b(cs\d|switch)/i, 'switch'],
    [/./, 'gateway'],
  ],
  WatchGuard: [[/./, 'gateway']],
  Synology: [[/./, 'storage']],
};

const PASSIVE: readonly Rule[] = [
  [/blank/i, 'blank'],
  [/cable ?manage|wire ?manage|cable (organi|guide)|patchrunner|netmanager|cable panel/i, 'cable_manager'],
  [/drawer/i, 'drawer'],
  [/shelf/i, 'shelf'],
  [/brush/i, 'brush_panel'],
];

export function categoryOf(source: DeviceType): DeviceCategory {
  const name = `${source.model} ${source.part_number ?? ''}`;
  const passive = PASSIVE.find(([pattern]) => pattern.test(name))?.[1];
  const connected = [
    source.interfaces,
    source['front-ports'],
    source['power-outlets'],
    source['module-bays'],
  ];
  if (connected.every((list) => !list?.length)) return passive ?? 'other';
  if (source['front-ports']?.length && !source.interfaces?.length && !source['power-ports']?.length) {
    return source['front-ports'].some((p) => /^(lc|sc|st|lsh)/.test(p.type)) ? 'fiber_panel' : 'patch_panel';
  }
  const rule = RULES[source.manufacturer]?.find(([pattern]) => pattern.test(name))?.[1];
  if (source['power-outlets']?.length && rule !== 'gateway' && rule !== 'switch') {
    if (rule) return rule;
    return /\b(ups|smart-ups|symmetra|bc\d|sm[tcx]\d|sr[tcv]|sua|surt|bx\d|be\d|br\d|back-ups)/i.test(name)
      ? 'ups'
      : 'pdu';
  }
  if (source.manufacturer === 'Panduit' || source.manufacturer === 'Generic') {
    if (/fiber|opticom|cassette|lc|sc\b/i.test(name) && source['module-bays']?.length) return 'fiber_panel';
    if (/patch/i.test(name) && source['module-bays']?.length) return 'patch_panel';
    return passive ?? 'other';
  }
  if (source.manufacturer === 'APC') return /ups|sm[tcx]\d|sr[tcv]/i.test(name) ? 'ups' : 'other';
  // Whatever has network ports and is not something else is a switch.
  return (
    rule ?? ((source.interfaces?.length ?? 0) >= 4 || source['module-bays']?.length ? 'switch' : 'other')
  );
}

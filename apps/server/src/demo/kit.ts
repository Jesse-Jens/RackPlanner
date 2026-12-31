import { type DossierBuilder, indexNetwork, orderLengthMm, routeCables } from '@rackplanner/core';
import type { Device, Dossier, EndpointKind, Vlan } from '@rackplanner/schema';

/**
 * Shared by the demo customers. All names, addresses and numbers are made up; IP addresses come from
 * the documentation ranges and MAC addresses from the range reserved for documentation (RFC 7042).
 */
export const COLORS = {
  blue: '#2f6fd0',
  grey: '#9aa1ab',
  yellow: '#e0b020',
  green: '#2e9a57',
  black: '#24282e',
  aqua: '#25a9a9',
  violet: '#8250c4',
  fixed: '#c8ccd2',
};

export interface Group {
  kind: EndpointKind;
  prefix: string;
  room: string;
  vlan: Vlan;
  color: string;
  poeWatts: number | null;
  count: number;
}

export class Kit {
  readonly #b: DossierBuilder;
  #macTail = 0;
  readonly #hosts = new Map<string, number>();

  constructor(builder: DossierBuilder) {
    this.#b = builder;
  }

  mac(): string {
    return `00:00:5E:00:53:${(this.#macTail++).toString(16).padStart(2, '0').toUpperCase()}`;
  }

  /** The next free address in the subnet of a VLAN, starting at .10. */
  address(vlan: Vlan): string {
    const host = (this.#hosts.get(vlan.id) ?? 9) + 1;
    this.#hosts.set(vlan.id, host);
    const parts = (vlan.subnet ?? '').split('/')[0]?.split('.').map(Number) ?? [];
    return [...parts.slice(0, 3), (parts[3] ?? 0) + host].join('.');
  }

  /**
   * One patch point: switch, patch cable, panel, fixed cable, outlet, cord and endpoint. Without a
   * target the outlet is a spare one.
   */
  patch(input: {
    number: number;
    sw: Device;
    panel: Device;
    port: number;
    target: (Group & { index: number }) | undefined;
    spareRoom: string;
  }): void {
    const b = this.#b;
    const { number: n, sw, panel, port: p, target } = input;
    const number = String(n).padStart(3, '0');
    const switchPort = b.port(sw, `copper:${p}`);
    b.cable('cat6', switchPort, b.port(panel, `copper:${p}`), {
      label: `P-${number}`,
      color: target?.color ?? COLORS.grey,
      status: target ? 'tested' : 'connected',
    });
    const outlet = b.endpoint(`WCD-${number}`, 'wall_outlet', { roomId: target?.room ?? input.spareRoom });
    b.cable('cat6a', b.port(panel, `copper:${p}:back`), b.port(outlet, 'port:1:back'), {
      label: `V-${number}`,
      color: COLORS.fixed,
      status: 'tested',
    });
    if (!target) {
      // Spare outlets: the switch side of a few is deliberately still unknown.
      b.configure(switchPort, { adminState: n % 2 ? 'off' : 'unknown', mode: 'access' });
      return;
    }
    const ip = this.address(target.vlan);
    const endpoint = b.endpoint(`${target.prefix}-${String(target.index).padStart(2, '0')}`, target.kind, {
      roomId: target.room,
      mac: this.mac(),
      ip,
      poeWatts: target.poeWatts,
    });
    b.cable('cat6', b.port(outlet, 'port:1'), b.port(endpoint, 'port:1'), {
      label: `A-${number}`,
      color: COLORS.grey,
      ...(n % 5 === 0 ? {} : { lengthMm: 3000, lengthSource: 'measured' as const }),
    });
    b.configure(switchPort, {
      adminState: 'on',
      mode: 'access',
      nativeVlanId: target.vlan.id,
      speedMbps: 1000,
      poe: target.poeWatts ? 'on' : 'off',
      dot1x: target.kind === 'workstation' ? 'on' : 'off',
      description: endpoint.name,
    });
  }
}

export const spread = (groups: readonly Group[]) =>
  groups.flatMap((g) => Array.from({ length: g.count }, (_, i) => ({ ...g, index: i + 1 })));

/** Fills in the length of cables inside a row of racks from their route. Fixed cabling stays "unknown". */
export function withCalculatedLengths(dossier: Dossier): Dossier {
  const net = indexNetwork(dossier);
  for (const row of dossier.rackRows) {
    const racks = dossier.racks.filter((r) => r.rowId === row.id);
    for (const route of routeCables(net, racks, dossier.cables)) {
      const cable = net.cables.get(route.cableId);
      if (!cable || route.lengthMm === null) continue;
      cable.lengthMm = orderLengthMm(route.lengthMm);
      cable.lengthSource = 'calculated';
    }
  }
  return dossier;
}

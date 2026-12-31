import { DossierBuilder, sequentialIds } from '@rackplanner/core';
import { templateById } from '@rackplanner/library';
import type { Device, Dossier, Mount } from '@rackplanner/schema';

/** The measuring point from chapter 18 of the specification. */
export const BENCHMARK = { racks: 3, heightU: 49, devices: 120, cables: 1500 } as const;

const GROUPS = 6;
const CABLES_PER_RACK = BENCHMARK.cables / BENCHMARK.racks;
const COLORS = ['#2f6fd0', '#e0b020', '#2e9a57', '#9aa1ab', '#8250c4', '#c2571a'];

/**
 * Three full 49U racks next to each other. The same on every run and every computer, so results can
 * be compared. All data is made up.
 */
export function benchmarkDossier(): Dossier {
  const b = new DossierBuilder(sequentialIds('bench'), { name: 'Benchmark', shortCode: 'BM' }, 'Benchmark');
  const site = b.site('Benchmark');
  const room = b.room(site, 'Serverruimte');
  const row = b.row(room, 'Rij A');
  const aggregations: Device[] = [];
  const spare: { gateway: Device; servers: Device[] }[] = [];

  for (let r = 0; r < BENCHMARK.racks; r++) {
    const rack = b.rack(row, { name: `BM-0${r + 1}`, heightU: BENCHMARK.heightU });
    const add = (name: string, template: string, u: number, mount: Mount = 'front') =>
      b.device(rack, `${name}-${r + 1}`, templateById(template), u, { modelId: template, mount });

    add('GP', 'tpl-fiber-lc-24', 49);
    const aggregation = add('AGG', 'tpl-aggregation-16', 48);
    aggregations.push(aggregation);
    add('KG0', 'tpl-cable-manager', 47);

    let u = 46;
    for (let g = 0; g < GROUPS; g++) {
      const panel = add(`PP${g + 1}`, 'tpl-panel-48', u--);
      add(`KG${g + 1}`, 'tpl-cable-manager', u--);
      const sw = add(`SW${g + 1}`, 'tpl-switch-48-4', u--);
      const pdu = add(`PDU${g + 1}`, 'tpl-pdu-c13-8', u + 3, 'rear');
      for (let p = 1; p <= 48; p++) {
        // Not one to one: neighbouring cables cross, as in a rack that has been in use for years.
        const target = ((p * 7 + g) % 48) + 1;
        b.cable('cat6', b.port(sw, `copper:${p}`), b.port(panel, `copper:${target}`), {
          color: COLORS[(p + g) % COLORS.length] as string,
        });
        if (g >= 4) continue;
        const outlet = b.endpoint(`WCD-${r + 1}-${g + 1}-${p}`, 'wall_outlet', { roomId: room.id });
        b.cable('cat6a', b.port(panel, `copper:${p}:back`), b.port(outlet, 'port:1:back'), {
          color: '#c8ccd2',
        });
      }
      b.cable('fiber-om4', b.port(sw, 'uplink:49'), b.port(aggregation, `sfp:${g + 1}`), {
        color: '#25a9a9',
      });
      b.cable('power-c13-c14', b.port(pdu, 'outlet:1'), b.port(sw, 'power:1'), { color: '#24282e' });
    }

    const gateway = add('GW', 'tpl-gateway-8-2', 28);
    add('BP', 'tpl-brush-panel', 27);
    const servers: Device[] = [];
    for (let s = 0; s < 6; s++) servers.push(add(`SRV${s + 1}`, 'tpl-server-1u', 26 - s));
    for (let s = 0; s < 4; s++) servers.push(add(`NAS${s + 1}`, 'tpl-server-2u', 19 - s * 2));
    add('UPS', 'tpl-ups-2u', 1);
    spare.push({ gateway, servers });
  }

  for (const [r, { gateway, servers }] of spare.entries()) {
    const aggregation = aggregations[r] as Device;
    const next = aggregations[(r + 1) % aggregations.length] as Device;
    b.cable('fiber-om4', b.port(aggregation, 'sfp:15'), b.port(next, 'sfp:16'), { color: '#25a9a9' });
    const made = GROUPS * 48 + 4 * 48 + GROUPS * 2 + 1;
    for (let i = 0; i < CABLES_PER_RACK - made; i++) {
      // One gateway for the whole network, so a trace from the last rack crosses all of them.
      const far = r + i === 0 ? b.port(gateway, 'uplink:10') : b.port(servers[i] as Device, 'sfp:1');
      b.cable('dac', b.port(aggregation, `sfp:${7 + i}`), far, { color: '#24282e' });
    }
  }
  return b.dossier;
}

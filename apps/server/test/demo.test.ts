import {
  checkDossier,
  checkPath,
  checkRack,
  compareDrawings,
  indexNetwork,
  looksLikeSecret,
  trace,
  traceToGateway,
} from '@rackplanner/core';
import type { Dossier } from '@rackplanner/schema';
import { zDossier } from '@rackplanner/schema';
import { describe, expect, it } from 'vitest';
import { bakery, demoCustomers, extension, logistics } from '../src/demo/index.ts';

const count = (dossier: Dossier, category: string) =>
  dossier.devices.filter((d) => d.model.category === category).length;
const ofKind = (dossier: Dossier, ...kinds: string[]) =>
  dossier.endpoints.filter((e) => kinds.includes(e.kind));

const drawings = demoCustomers().flatMap(({ dossier, designs, internalNotes }) =>
  [dossier, ...designs].map((d) => ({ dossier: d, internalNotes })),
);
describe.each(drawings)(
  'demo $dossier.customer.name, $dossier.drawing.name',
  ({ dossier, internalNotes }) => {
    const net = indexNetwork(dossier);

    it('matches the shared schema', () => {
      expect(zDossier.safeParse(dossier).error?.issues ?? []).toEqual([]);
    });

    it('fits without any placement issue', () => {
      for (const rack of dossier.racks) {
        expect(checkRack(rack, net.devicesByRack.get(rack.id) ?? []), rack.name).toEqual([]);
      }
    });

    it('leads from every connected endpoint to the gateway', () => {
      const gateway = dossier.devices.find((d) => d.model.category === 'gateway');
      for (const { id, name } of ofKind(
        dossier,
        'workstation',
        'phone',
        'printer',
        'access_point',
        'camera',
      )) {
        const result = traceToGateway(net, { kind: 'endpoint', id });
        expect(result.paths[0]?.hops, name).toHaveLength(9);
        expect(result.gateway?.gatewayId, name).toBe(gateway?.id);
      }
    });

    it('has matching optics', () => {
      for (const port of dossier.ports) {
        for (const path of trace(net, { kind: 'port', id: port.id }))
          expect(checkPath(net, path)).toEqual([]);
      }
    });

    it('only uses documentation addresses and no secrets', () => {
      const ips = [...dossier.endpoints.map((e) => e.ip), ...dossier.devices.map((d) => d.managementIp)];
      for (const ip of ips) if (ip) expect(ip).toMatch(/^(192\.0\.2|198\.51\.100|203\.0\.113)\.\d+$/);
      const macs = [...dossier.endpoints, ...dossier.devices].flatMap((o) => o.mac ?? []);
      for (const mac of macs) expect(mac).toMatch(/^00:00:5E:00:53:[0-9A-F]{2}$/);
      expect(new Set(macs).size).toBe(macs.length);
      expect(looksLikeSecret(internalNotes)).toBe(false);
    });
  },
);

describe('demo content', () => {
  it('has a design with every kind of difference', () => {
    const now = logistics();
    const design = extension(now);
    const { differences } = compareDrawings(now, design);
    const count = (type: string, status: string) =>
      differences.filter((d) => d.type === type && d.status === status).length;
    expect(count('devices', 'added')).toBe(3);
    expect(count('devices', 'moved')).toBe(1);
    expect(count('endpoints', 'added')).toBe(23);
    expect(count('endpoints', 'removed')).toBe(1);
    expect(count('cables', 'added')).toBe(35);
    expect(count('cables', 'removed')).toBe(1);
    expect(count('ports', 'changed')).toBeGreaterThan(0);
    // It solves two mistakes and makes no new ones.
    const codes = (dossier: Dossier) =>
      checkDossier(indexNetwork(dossier), dossier).map((f) => `${f.code}: ${f.places[0]?.name}`);
    const [before, after] = [codes(now), codes(design)];
    expect(after.filter((c) => !before.includes(c))).toEqual([]);
    expect(before.filter((c) => !after.includes(c)).toSorted()).toEqual([
      'power_same_source: SRV1',
      'trunk_vlans: SW1 · SFP+ 28',
    ]);
  });

  it('has mistakes for the checks to find, on purpose', () => {
    const found = (dossier: Dossier) =>
      checkDossier(indexNetwork(dossier), dossier).map((f) => `${f.code}: ${f.places[0]?.name}`);
    expect(found(logistics()).toSorted()).toEqual([
      'exposed_device: Thermostaat-01',
      'fixed_cable_open: PP3 · Port 8',
      'ip_double: LBL-01',
      'no_dot1x: SW2',
      'no_dot1x: SW5',
      'power_load: UPS1',
      'power_load: UPS2',
      'power_same_source: SRV1',
      'settings_unknown: SW4',
      'trunk_all: SW3 · SFP+ 16',
      'trunk_all: SW4 · SFP+ 9',
      'trunk_vlans: SW1 · SFP+ 28',
      'unused_on: SW5',
      'unused_unknown: SW2',
      'unused_unknown: SW4',
    ]);
    // The access points are in the management VLAN, behind an outlet that anybody can reach.
    expect(new Set(found(bakery()).map((f) => f.split(':')[0]))).toEqual(new Set(['management_outlet']));
  });

  it('has the bakery of chapter 21', () => {
    const dossier = bakery();
    expect(dossier.racks).toMatchObject([{ heightU: 12, type: 'wall' }]);
    expect(['gateway', 'switch', 'patch_panel'].map((c) => count(dossier, c))).toEqual([1, 1, 1]);
    const kinds = ['access_point', 'camera', 'workstation'];
    expect(kinds.map((k) => ofKind(dossier, k).length)).toEqual([3, 4, 8]);
  });

  it('has the logistics customer of chapter 21, with a fibre link to the warehouse', () => {
    const dossier = logistics();
    expect(dossier.racks.map((r) => [r.name, r.heightU])).toEqual([
      ['SR-01', 42],
      ['SR-02', 42],
      ['MG-01', 12],
    ]);
    expect(dossier.devices.filter((d) => d.mount === 'rear').map((d) => d.name)).toEqual([
      'UPS1',
      'SW4',
      'UPS2',
    ]);
    const net = indexNetwork(dossier);
    const uplink = dossier.devices.find((d) => d.name === 'SW5');
    const port = net.portsByOwner.get(uplink?.id ?? '')?.find((p) => p.modelKey === 'uplink:25');
    const [path] = trace(net, { kind: 'port', id: port?.id ?? '' });
    const racks = new Set(
      path?.hops.flatMap((h) =>
        h.type === 'port' ? net.devices.get(net.ports.get(h.portId)?.deviceId ?? '')?.rackId : [],
      ),
    );
    expect(racks.size).toBe(2);
  });
});

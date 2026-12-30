import { checkPath, checkRack, indexNetwork, trace, traceToGateway } from '@rackplanner/core';
import { zDossier } from '@rackplanner/schema';
import { describe, expect, it } from 'vitest';
import { demoRack } from '../src/demo.ts';

const dossier = demoRack();
const net = indexNetwork(dossier);

describe('demo rack', () => {
  it('matches the shared schema', () => {
    expect(zDossier.safeParse(dossier).error?.issues ?? []).toEqual([]);
  });

  it('is what checkpoint 1 asks for', () => {
    const count = (category: string) => dossier.devices.filter((d) => d.model.category === category).length;
    expect(dossier.racks).toMatchObject([{ heightU: 42 }]);
    expect([count('gateway'), count('switch'), count('patch_panel'), count('ups')]).toEqual([1, 2, 2, 1]);
    expect(dossier.devices.find((d) => d.model.category === 'ups')?.mount).toBe('rear');
    expect(dossier.cables.filter((c) => c.label.startsWith('P-'))).toHaveLength(48);
  });

  it('fits without any placement issue', () => {
    const rack = dossier.racks[0];
    expect(rack && checkRack(rack, dossier.devices)).toEqual([]);
  });

  it('leads from every connected endpoint to the gateway', () => {
    const gateway = dossier.devices.find((d) => d.model.category === 'gateway');
    const kinds = new Set(['workstation', 'phone', 'printer', 'access_point', 'camera']);
    const endpoints = dossier.endpoints.filter((e) => kinds.has(e.kind));
    expect(endpoints).toHaveLength(42);
    for (const { id } of endpoints) {
      const result = traceToGateway(net, { kind: 'endpoint', id });
      expect(result.paths[0]?.hops).toHaveLength(9);
      expect(result.gateway?.gatewayId).toBe(gateway?.id);
    }
  });

  it('has matching optics', () => {
    for (const port of dossier.ports) {
      for (const path of trace(net, { kind: 'port', id: port.id })) expect(checkPath(net, path)).toEqual([]);
    }
  });

  it('only uses documentation addresses', () => {
    const ips = [...dossier.endpoints.map((e) => e.ip), ...dossier.devices.map((d) => d.managementIp)];
    for (const ip of ips) if (ip) expect(ip).toMatch(/^(192\.0\.2|198\.51\.100|203\.0\.113)\.\d+$/);
    const macs = [...dossier.endpoints, ...dossier.devices].flatMap((o) => o.mac ?? []);
    for (const mac of macs) expect(mac).toMatch(/^00:00:5E:00:53:[0-9A-F]{2}$/);
    expect(new Set(macs).size).toBe(macs.length);
  });
});

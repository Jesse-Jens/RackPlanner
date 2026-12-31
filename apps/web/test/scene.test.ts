import { checkRack, DossierBuilder, fitModule, indexNetwork, sequentialIds } from '@rackplanner/core';
import { LIBRARY, MODULE_LIBRARY, type Primitive, templateById } from '@rackplanner/library';
import { describe, expect, it } from 'vitest';
import { BENCHMARK, benchmarkDossier } from '../src/dev/benchmark-data.ts';
import { buildModelScene, buildScene, type SceneData } from '../src/scene/build.ts';
import { partGeometry, tubeGeometry } from '../src/scene/geometry.ts';
import { cableBounds, hitSegment, pick, type Ray } from '../src/scene/picking.ts';

function smallRack() {
  const b = new DossierBuilder(sequentialIds('t'), { name: 'Voorbeeld', shortCode: 'VB' });
  const room = b.room(b.site('Vestiging'), 'Ruimte');
  const rack = b.rack(b.row(room, 'A'), { name: 'R1', heightU: 12 });
  const panel = b.device(rack, 'PP', templateById('tpl-panel-24'), 10);
  const sw = b.device(rack, 'SW', templateById('tpl-switch-24-4'), 8);
  const ups = b.device(rack, 'UPS', templateById('tpl-ups-2u-short'), 8, { mount: 'rear' });
  const patch = b.cable('cat6', b.port(sw, 'copper:1'), b.port(panel, 'copper:1'));
  const outlet = b.endpoint('WCD', 'wall_outlet', { roomId: room.id });
  const fixed = b.cable('cat6a', b.port(panel, 'copper:1:back'), b.port(outlet, 'port:1:back'));
  const net = indexNetwork(b.dossier);
  return { b, panel, sw, ups, patch, fixed, net, scene: buildScene(net, b.dossier.racks) };
}

const towards = (scene: SceneData, portId: string, distance = 400): Ray => {
  const c = scene.portCentres.get(portId);
  if (!c) throw new Error(`No centre for ${portId}`);
  return {
    origin: { x: c.x, y: c.y, z: c.z + c.out * distance },
    direction: { x: 0, y: 0, z: -c.out },
  };
};

describe('buildScene', () => {
  const { b, net, scene, patch, fixed } = smallRack();

  it('gives every port of a device a place', () => {
    for (const port of b.dossier.ports.filter((p) => p.deviceId)) {
      expect(scene.portCentres.has(port.id), port.modelKey).toBe(true);
    }
  });

  it('draws a plug in every connected port and nowhere else', () => {
    const plugs = [...(scene.racks[0]?.near ?? [])]
      .filter(([key]) => key.startsWith('plug:'))
      .flatMap(([, group]) => group.items.map((i) => i.portId));
    const connected = [...net.endByPort.keys()].filter((id) => net.ports.get(id)?.deviceId);
    expect(plugs.toSorted()).toEqual(connected.toSorted());
  });

  it('starts a cable at its port, in both levels of detail', () => {
    const cable = scene.cables.find((c) => c.cableId === patch.id);
    const { x, y, z } = scene.portCentres.get(b.port(smallRack().sw, 'copper:1').id) ?? {};
    expect(cable?.points[0]).toEqual({ x, y, z });
    expect(cable?.finePoints[0]).toEqual({ x, y, z });
    expect(cable?.finePoints.length).toBeGreaterThan(cable?.points.length ?? 0);
    expect(cable?.exit).toBeNull();
  });

  it('knows where a cable leaves the rack', () => {
    const exit = scene.cables.find((c) => c.cableId === fixed.id)?.exit;
    expect(net.ports.get(exit?.farPortId ?? '')?.endpointId).toBe(b.dossier.endpoints[0]?.id);
    expect(exit?.at.y).toBeGreaterThan(12 * 44.45);
  });
});

describe('picking', () => {
  const { b, scene, panel, sw, ups, patch } = smallRack();
  const bounds = cableBounds(scene.cables);
  const hit = (ray: Ray) => {
    const found = pick(ray, scene, bounds);
    return found && { kind: found.kind, id: found.id };
  };

  it('finds every free port on the front from straight ahead', () => {
    for (let n = 2; n <= 24; n++) {
      for (const device of [sw, panel]) {
        const { id } = b.port(device, `copper:${n}`);
        expect(hit(towards(scene, id)), `${device.name} ${n}`).toEqual({ kind: 'port', id });
      }
    }
  });

  it('finds a port inside the rack, between two devices', () => {
    const { id } = b.port(ups, 'outlet:8');
    expect(hit(towards(scene, id, 60))).toEqual({ kind: 'port', id });
    expect(hit(towards(scene, id, 600))).toEqual({ kind: 'device', id: sw.id });
  });

  it('finds the cable next to its port', () => {
    const cable = scene.cables.find((c) => c.cableId === patch.id);
    const [p, q] = [cable?.points.at(6), cable?.points.at(7)];
    if (!p || !q) throw new Error('Cable too short');
    const middle = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, z: 500 };
    expect(hit({ origin: middle, direction: { x: 0, y: 0, z: -1 } })).toEqual({
      kind: 'cable',
      id: patch.id,
    });
  });

  it('does not find what is hidden behind a device', () => {
    // Just above the lower edge of the switch; the UPS is right behind it.
    const ray: Ray = { origin: { x: 0, y: 7.05 * 44.45, z: 500 }, direction: { x: 0, y: 0, z: -1 } };
    expect(hit(ray)).toEqual({ kind: 'device', id: sw.id });
    expect(hit({ ...ray, origin: { ...ray.origin, y: 40 } })).toBeNull();
  });

  it('measures the distance to a cable from any direction', () => {
    const ray: Ray = { origin: { x: 0, y: 0, z: 10 }, direction: { x: 0, y: 0, z: -1 } };
    expect(hitSegment(ray, { x: -5, y: 1, z: 0 }, { x: 5, y: 1, z: 0 }, 2)).toBeCloseTo(8, 5);
    expect(hitSegment(ray, { x: -5, y: 3, z: 0 }, { x: 5, y: 3, z: 0 }, 2)).toBe(Number.POSITIVE_INFINITY);
    expect(hitSegment(ray, { x: 0, y: 1, z: 0 }, { x: 0, y: 1, z: -50 }, 2)).toBeCloseTo(8, 5);
    expect(hitSegment(ray, { x: 0, y: 0, z: 20 }, { x: 0, y: 5, z: 20 }, 2)).toBe(Number.POSITIVE_INFINITY);
  });

  it('agrees with measuring many points on slanted cables', () => {
    const n = Math.hypot(3, -2, -6);
    const ray: Ray = { origin: { x: -20, y: 15, z: 40 }, direction: { x: 3 / n, y: -2 / n, z: -6 / n } };
    for (let k = 0; k < 60; k++) {
      const a = { x: -30 + k, y: (k * 13) % 40, z: -((k * 7) % 30) };
      const b = { x: 30 - ((k * 11) % 50), y: -((k * 5) % 40), z: -20 + ((k * 3) % 25) };
      let nearest = Number.POSITIVE_INFINITY;
      for (let i = 0; i <= 2000; i++) {
        const s = i / 2000;
        const w = {
          x: a.x + (b.x - a.x) * s - ray.origin.x,
          y: a.y + (b.y - a.y) * s - ray.origin.y,
          z: a.z + (b.z - a.z) * s - ray.origin.z,
        };
        const { x, y, z } = ray.direction;
        const t = Math.max(0, w.x * x + w.y * y + w.z * z);
        nearest = Math.min(nearest, Math.hypot(w.x - t * x, w.y - t * y, w.z - t * z));
      }
      const missed = Number.POSITIVE_INFINITY;
      expect(hitSegment(ray, a, b, nearest + 0.05), `cable ${k}`).toBeLessThan(missed);
      expect(hitSegment(ray, a, b, Math.max(0, nearest - 0.05)), `cable ${k}`).toBe(missed);
    }
  });
});

describe('geometry', () => {
  it('leaves out faces nobody can see', () => {
    const box: Primitive = { shape: 'box', size: [2, 2, 2], at: [0, 0, 1], color: '#ffffff' };
    expect((partGeometry([box]).index?.count ?? 0) / 3).toBe(10);
    expect((partGeometry([{ ...box, flat: true }]).index?.count ?? 0) / 3).toBe(2);
  });

  it('makes a closed tube with the requested thickness', () => {
    const points = [
      { x: 0, y: 0, z: 0 },
      { x: 10, y: 0, z: 0 },
      { x: 10, y: 10, z: 0 },
    ];
    const geometry = tubeGeometry([{ index: 3, points, radius: 2 }], 6);
    expect(geometry.index?.count).toBe(2 * 6 * 6);
    const position = geometry.getAttribute('position');
    for (let i = 0; i < 6; i++) expect(Math.hypot(position.getY(i), position.getZ(i))).toBeCloseTo(2, 5);
    expect(geometry.getAttribute('aCable').getX(17)).toBe(3);
    expect([...position.array].every(Number.isFinite)).toBe(true);
  });
});

describe('benchmark data', () => {
  const dossier = benchmarkDossier();

  it('is the measuring point from the specification', () => {
    expect(dossier.racks).toHaveLength(BENCHMARK.racks);
    expect(dossier.racks.every((r) => r.heightU === BENCHMARK.heightU)).toBe(true);
    expect(dossier.devices).toHaveLength(BENCHMARK.devices);
    expect(dossier.cables).toHaveLength(BENCHMARK.cables);
  });

  it('is a possible set of racks, and the same every time', () => {
    for (const rack of dossier.racks) {
      const devices = dossier.devices.filter((d) => d.rackId === rack.id);
      expect(checkRack(rack, devices).filter((i) => i.severity === 'error')).toEqual([]);
    }
    expect(benchmarkDossier()).toEqual(dossier);
  });
});

describe('buildModelScene', () => {
  it('shows one device on its own, with the ports of a module on top of the bay', () => {
    const model = LIBRARY.find((m) => m.id === 'tpl-switch-24-4')?.definition;
    if (!model) throw new Error('template is gone');
    const bay = { id: 'slot', name: 'Slot', face: 'front' as const, xMm: 330, yMm: 4, wMm: 100, hMm: 36 };
    const module = MODULE_LIBRARY.map((m) => fitModule(m.definition, bay)).find((m) => m?.blocks.length);
    const scene = buildModelScene({
      ...model,
      blocks: model.blocks.slice(0, 1),
      moduleBays: [{ ...bay, module: module ?? null }],
    });
    expect(scene.racks[0]?.rack).toBeNull();
    expect(scene.bounds.min.z).toBe(-(model.depthMm ?? 0));
    const near = scene.racks[0]?.near;
    const own = near?.get('port:rj45')?.items ?? [];
    expect(own.length).toBeGreaterThanOrEqual(24);
    const raised = [...(near?.values() ?? [])].flatMap((p) => p.items).filter((p) => p.z > 0.5);
    expect(raised.length).toBeGreaterThan(0);
    expect(raised.every((p) => p.x > 330 - 221)).toBe(true);
  });
});

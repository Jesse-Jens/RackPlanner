import { describe, expect, it } from 'vitest';
import {
  devicePose,
  indexNetwork,
  orderLengthMm,
  portAnchor,
  routeCables,
  rowOffsets,
  smoothRoute,
  U_MM,
} from '../src/index.ts';
import { builder, item, model, panelModel, switchModel } from './fixtures.ts';

describe('space', () => {
  const rack = { railDistanceMm: 740, widthMm: 800 };
  it('mirrors a device on the rear rails', () => {
    const front = item('f', 3, { model: switchModel });
    const rear = item('r', 3, { model: switchModel, mount: 'rear' });
    const a = portAnchor(devicePose(rack, front, [front]), switchModel, 'copper:1');
    const b = portAnchor(devicePose(rack, rear, [rear]), switchModel, 'copper:1');
    expect(a?.x).toBeLessThan(0);
    expect(b?.x).toBeCloseTo(-(a?.x ?? 0));
    expect([a?.out, b?.out]).toEqual([1, -1]);
    expect(b?.z).toBeLessThan(-740);
    expect(a?.y).toBeCloseTo(2 * U_MM + U_MM / 2);
  });

  it('places the back of a panel port straight behind the front', () => {
    const panel = item('p', 1, { model: panelModel });
    const pose = devicePose(rack, panel, [panel]);
    const front = portAnchor(pose, panelModel, 'copper:2');
    const back = portAnchor(pose, panelModel, 'copper:2:back');
    expect(back?.x).toBeCloseTo(front?.x ?? Number.NaN);
    expect(back?.out).toBe(-1);
    expect((front?.z ?? 0) - (back?.z ?? 0)).toBeCloseTo(100);
  });

  it('marks an unknown depth instead of hiding it', () => {
    const d = item('d', 1, { model: model({ depthMm: null }) });
    expect(devicePose(rack, d, [d]).depthKnown).toBe(false);
  });

  it('centres a row of racks', () => {
    const offsets = rowOffsets([
      { id: 'b', widthMm: 600, positionInRow: 1 },
      { id: 'a', widthMm: 800, positionInRow: 0 },
    ]);
    expect(offsets.get('a')).toBeLessThan(0);
    expect((offsets.get('b') ?? 0) - (offsets.get('a') ?? 0)).toBeCloseTo(720);
  });
});

function patched() {
  const { b, row, rack } = builder();
  const sw = b.device(rack, 'SW', switchModel, 20);
  const panel = b.device(rack, 'PP', panelModel, 25);
  for (let i = 1; i <= 8; i++) b.cable('cat6', b.port(panel, `copper:${i}`), b.port(sw, `copper:${i}`));
  return { b, row, rack, sw, panel };
}

describe('routeCables', () => {
  it('starts and ends exactly at the ports', () => {
    const { b, rack, sw } = patched();
    const net = indexNetwork(b.dossier);
    const routes = routeCables(net, [rack], net.cables.values());
    expect(routes).toHaveLength(8);
    const anchor = portAnchor(devicePose(rack, sw, b.dossier.devices), sw.model, 'copper:1');
    const last = routes[0]?.points.at(-1);
    expect(last?.x).toBeCloseTo(anchor?.x ?? Number.NaN);
    expect(last?.y).toBeCloseTo(anchor?.y ?? Number.NaN);
    expect(last?.z).toBeCloseTo(anchor?.z ?? Number.NaN);
  });

  it('is the same after reloading in another order, and keeps cables apart in the side gutter', () => {
    const { b, rack } = patched();
    const net = indexNetwork(b.dossier);
    const first = routeCables(net, [rack], b.dossier.cables);
    expect(routeCables(net, [rack], b.dossier.cables.toReversed())).toEqual(first);
    const lanes = first.map((r) => {
      const side = r.points.filter((p) => Math.abs(p.x) > 241.3);
      return `${side[0]?.x.toFixed(1)}|${side[1]?.z.toFixed(1)}`;
    });
    expect(new Set(lanes).size).toBe(8);
  });

  it('skips the gutter when both devices border the same cable manager', () => {
    const { b, rack } = builder();
    const sw = b.device(rack, 'SW', switchModel, 20);
    b.device(rack, 'CM', model({ category: 'cable_manager', depthMm: 20 }), 21);
    const panel = b.device(rack, 'PP', panelModel, 22);
    b.cable('cat6', b.port(panel, 'copper:1'), b.port(sw, 'copper:1'));
    const net = indexNetwork(b.dossier);
    const [route] = routeCables(net, [rack], net.cables.values());
    expect(route?.points.every((p) => Math.abs(p.x) < 241.3)).toBe(true);
  });

  it('goes from front to rear along the side, or through a brush panel', () => {
    const { b, rack } = builder();
    const front = b.device(rack, 'F', switchModel, 20);
    const rear = b.device(rack, 'R', switchModel, 10, { mount: 'rear' });
    b.cable('cat6', b.port(front, 'copper:1'), b.port(rear, 'copper:1'));
    const route = () => {
      const net = indexNetwork(b.dossier);
      return routeCables(net, [rack], net.cables.values())[0]?.points ?? [];
    };
    const crossing = () => {
      const points = route();
      const i = points.findIndex((p, k) => k > 0 && Math.abs(p.z - (points[k - 1]?.z ?? p.z)) > 700);
      return points[i];
    };
    expect(Math.abs(crossing()?.x ?? 0)).toBeGreaterThan(241.3);
    b.device(rack, 'BR', model({ category: 'brush_panel', depthMm: 20 }), 15);
    expect(Math.abs(crossing()?.x ?? 999)).toBeLessThan(241.3);
    expect(crossing()?.y).toBeCloseTo(14.5 * U_MM, 0);
    // The way up or down to the brush panel is beside the devices, not across their ports.
    const points = route();
    const long = points.filter((p, i) => Math.abs(p.y - (points[i - 1]?.y ?? p.y)) > 1.5 * U_MM);
    expect(long).toHaveLength(2);
    for (const p of long) expect(Math.abs(p.x)).toBeGreaterThan(241.3);
  });

  it('runs over the top to a neighbouring rack and leaves with a label otherwise', () => {
    const { b, row, rack } = builder();
    const second = b.rack(row, { name: 'R2' });
    const [s1, s2] = [b.device(rack, 'S1', switchModel, 5), b.device(second, 'S2', switchModel, 5)];
    const panel = b.device(rack, 'PP', panelModel, 10);
    const outlet = b.endpoint('WCD', 'wall_outlet');
    b.cable('dac', b.port(s1, 'sfp:1'), b.port(s2, 'sfp:1'));
    b.cable('cat6a', b.port(panel, 'copper:1:back'), b.port(outlet, 'port:1:back'));
    const net = indexNetwork(b.dossier);
    const [across, out] = routeCables(net, [rack, second], net.cables.values());
    expect(across?.exit).toBeNull();
    expect(Math.max(...(across?.points.map((p) => p.y) ?? []))).toBeGreaterThan(42 * U_MM);
    expect(out?.lengthMm).toBeNull();
    expect(out?.exit?.farPortId).toBe(b.port(outlet, 'port:1:back').id);
  });

  it('smooths corners without moving the ends', () => {
    const points = [
      { x: 0, y: 0, z: 0 },
      { x: 100, y: 0, z: 0 },
      { x: 100, y: 100, z: 0 },
    ];
    const smooth = smoothRoute(points);
    expect(smooth[0]).toEqual(points[0]);
    expect(smooth.at(-1)).toEqual(points[2]);
    expect(smooth.length).toBeGreaterThan(5);
  });
});

describe('orderLengthMm', () => {
  it('rounds up to standard lengths including slack', () => {
    expect(orderLengthMm(100, 100)).toBe(250);
    expect(orderLengthMm(300, 200)).toBe(500);
    expect(orderLengthMm(301, 200)).toBe(1000);
    expect(orderLengthMm(9900, 200)).toBe(15_000);
  });
});

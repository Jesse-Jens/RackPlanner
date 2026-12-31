import type { Device, Face, Rack } from '@rackplanner/schema';
import { type PlacedItem, sideOf, uRange } from './placement.ts';
import { type DevicePose, devicePose } from './space.ts';
import { HALF_FRONT_MM, U_MM } from './units.ts';

/** One device as it is seen from one side of the rack. */
export interface SeenDevice {
  device: Device;
  pose: DevicePose;
  /** It hangs on this side; otherwise only its back is seen, behind the rails. */
  here: boolean;
  /** Which face of the device looks at the viewer. */
  face: Face;
  /** Top left corner, from the middle of the rack and from the top of the highest unit, with y down. */
  leftMm: number;
  topMm: number;
  /** There is room for its name beside the rack. */
  named: boolean;
}

const FRAME_MM = HALF_FRONT_MM + 8;

/** What to draw for one side of a rack, from back to front. The rear is a true rear view, so mirrored. */
export function elevationOf(
  rack: Rack,
  devices: readonly Device[],
  side: Face,
): { devices: SeenDevice[]; halfFrameMm: number } {
  const items: readonly PlacedItem[] = devices;
  const mirror = side === 'front' ? 1 : -1;
  const seen = devices
    .map((device) => {
      const pose = devicePose(rack, device, items);
      const own = sideOf(device, items);
      return {
        device,
        pose,
        here: pose.upright ? side === 'rear' : own === side || own === 'both',
        face: (pose.facing === 1 ? 'front' : 'rear') === side ? ('front' as const) : ('rear' as const),
        leftMm: mirror * pose.centerX - pose.widthMm / 2,
        topMm: rack.heightU * U_MM - pose.bottomY - pose.heightMm,
      };
    })
    // The sides of the cabinet hide an upright power strip from the front.
    .filter(({ pose, here, device }) => (pose.upright ? here : device.positionU !== null))
    // Devices on the opposite rails come first; whatever hangs on this side covers them.
    .toSorted(
      (a, b) =>
        Number(a.here) - Number(b.here) ||
        Number(a.device.mount === 'shelf') - Number(b.device.mount === 'shelf'),
    );
  const covered = new Set(
    seen
      .filter((m) => m.here)
      .flatMap(({ device }) => {
        const range = uRange(device);
        return range ? Array.from({ length: range.high - range.low + 1 }, (_, i) => range.low + i) : [];
      }),
  );
  const uprights = seen.filter((m) => m.pose.upright).map((m) => m.pose);
  return {
    devices: seen.map((m) => ({
      ...m,
      named:
        !m.pose.upright && m.device.mount !== 'shelf' && (m.here || !covered.has(m.device.positionU ?? 0)),
    })),
    halfFrameMm: Math.max(FRAME_MM, ...uprights.map((p) => Math.abs(p.centerX) + p.widthMm / 2 + 6)),
  };
}

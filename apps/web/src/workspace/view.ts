import { navigate, useQuery } from '../router.ts';
import { type CameraRequest, useStore } from '../store.ts';

/** The part of the workspace that is open lives in the address, so it can be shared and "back" works. */
export const VIEWS = ['map', 'rack', 'cables', 'endpoints', 'vlans', 'checks', 'entry'] as const;
export type View = (typeof VIEWS)[number];

export function useView(): View {
  const wanted = new URLSearchParams(useQuery()).get('view');
  const racks = useStore((s) => s.dossier?.racks.length ?? 0);
  return VIEWS.find((v) => v === wanted) ?? (racks === 1 ? 'rack' : 'map');
}

export function viewUrl(view: View): string {
  const { rackId } = useStore.getState();
  const query = new URLSearchParams({ view, ...(rackId && { rack: rackId }) });
  return `${window.location.pathname}?${query}`;
}

/** Opens the rack view, optionally of another rack, and points the camera. */
export function openRack(rackId: string | null, camera: CameraRequest = { view: 'fit' }): void {
  const { showRack, requestCamera } = useStore.getState();
  if (rackId) showRack(rackId);
  requestCamera(camera);
  navigate(viewUrl('rack'));
}

/** Address of the checks, optionally for one rack only. */
export const checksUrl = (tab: 'findings' | 'unknowns', rackId?: string) =>
  `${viewUrl('checks')}&tab=${tab}${rackId ? `&only=${encodeURIComponent(rackId)}` : ''}`;

/** Opens the table of ports of a device, with some of them ticked already. */
export function openPortTable(deviceId: string, portIds: Iterable<string> = []): void {
  useStore.getState().pick(portIds);
  navigate(`${viewUrl('vlans')}&tab=ports&device=${encodeURIComponent(deviceId)}`);
}

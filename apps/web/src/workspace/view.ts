import { navigate, useQuery } from '../router.ts';
import { type CameraRequest, useStore } from '../store.ts';

/** The part of the workspace that is open lives in the address, so it can be shared and "back" works. */
export const VIEWS = ['map', 'rack', 'cables', 'endpoints', 'entry'] as const;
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

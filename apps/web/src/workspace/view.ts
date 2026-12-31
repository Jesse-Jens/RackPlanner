import type { NetworkIndex, OutageCause } from '@rackplanner/core';
import { navigate, useQuery } from '../router.ts';
import { type CameraRequest, useStore } from '../store.ts';

/** The part of the workspace that is open lives in the address, so it can be shared and "back" works. */
export const VIEWS = [
  'map',
  'rack',
  'cables',
  'endpoints',
  'vlans',
  'checks',
  'entry',
  'design',
  'export',
] as const;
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
export const CHECK_TABS = ['findings', 'unknowns', 'power', 'outage'] as const;
export const checksUrl = (tab: (typeof CHECK_TABS)[number], rackId?: string) =>
  `${viewUrl('checks')}&tab=${tab}${rackId ? `&only=${encodeURIComponent(rackId)}` : ''}`;

/** Address of the designs of the open drawing, or of what this design changes. */
export const DESIGN_TABS = ['changes', 'materials'] as const;
export const designUrl = (tab: (typeof DESIGN_TABS)[number]) => `${viewUrl('design')}&tab=${tab}`;

/** Address of the patch instruction, the files or the labels. */
export const EXPORT_TABS = ['patch', 'files', 'labels'] as const;
export const exportUrl = (tab: (typeof EXPORT_TABS)[number]) => `${viewUrl('export')}&tab=${tab}`;

/** Address of the outage analysis, with what fails already chosen. */
export const outageUrl = (cause: OutageCause | null) =>
  checksUrl('outage') + (cause ? `&fail=${cause.kind}:${encodeURIComponent(cause.id)}` : '');

export function causeFrom(query: string, net: NetworkIndex): OutageCause | null {
  const [kind, id = ''] = (new URLSearchParams(query).get('fail') ?? '').split(':');
  if (kind === 'device' && net.devices.has(id)) return { kind, id };
  if (kind === 'cable' && net.cables.has(id)) return { kind, id };
  if (kind === 'endpoint' && net.endpoints.has(id)) return { kind, id };
  return null;
}

/** Opens the table of ports of a device, with some of them ticked already. */
export function openPortTable(deviceId: string, portIds: Iterable<string> = []): void {
  useStore.getState().pick(portIds);
  navigate(`${viewUrl('vlans')}&tab=ports&device=${encodeURIComponent(deviceId)}`);
}

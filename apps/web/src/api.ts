import type { PlacementIssue } from '@rackplanner/core';
import type {
  AppInfo,
  Customer,
  Dossier,
  Drawing,
  LibraryModel,
  MoveDeviceRequest,
  PlaceDeviceRequest,
  RemoveDeviceRequest,
} from '@rackplanner/schema';

export type ApiFailure =
  | { error: 'conflict'; revision: number }
  | { error: 'has_cables'; cableIds: string[] }
  | { error: 'not_placeable'; issues: PlacementIssue[] }
  | { error: 'other'; status: number };

export type ApiResult<T> = { ok: true; data: T } | { ok: false; failure: ApiFailure };

async function request<T>(method: string, path: string, body?: unknown): Promise<ApiResult<T>> {
  try {
    const response = await fetch(`/api${path}`, {
      method,
      ...(body !== undefined && {
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json' },
      }),
    });
    const data = await response.json();
    if (response.ok) return { ok: true, data: data as T };
    const known = ['conflict', 'has_cables', 'not_placeable'].includes(data?.error);
    return { ok: false, failure: known ? data : { error: 'other', status: response.status } };
  } catch {
    return { ok: false, failure: { error: 'other', status: 0 } };
  }
}

type Changed = { revision: number; issues?: PlacementIssue[] };

export const api = {
  info: () => request<AppInfo>('GET', '/info'),
  models: () => request<LibraryModel[]>('GET', '/models'),
  customers: () => request<(Customer & { drawings: Drawing[] })[]>('GET', '/customers'),
  dossier: (base: string) => request<Dossier>('GET', base),
  place: (base: string, rackId: string, body: PlaceDeviceRequest) =>
    request<Changed & { deviceId: string }>('POST', `${base}/racks/${rackId}/devices`, body),
  move: (base: string, deviceId: string, body: MoveDeviceRequest) =>
    request<Changed>('PATCH', `${base}/devices/${deviceId}`, body),
  remove: (base: string, deviceId: string, body: RemoveDeviceRequest) =>
    request<Changed>('DELETE', `${base}/devices/${deviceId}`, body),
};

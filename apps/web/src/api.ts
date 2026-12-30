import type { PlacementIssue } from '@rackplanner/core';
import type {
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
  /** status 0: no connection. */
  | { error: 'other'; status: number; reason: string };

export type ApiResult<T> = { ok: true; data: T } | { ok: false; failure: ApiFailure };

/** Set by the session, which shows the sign-in page again. */
let onSignedOut = () => {};
export const whenSignedOut = (callback: () => void) => {
  onSignedOut = callback;
};

const DETAILED = ['conflict', 'has_cables', 'not_placeable'];

export async function request<T>(method: string, path: string, body?: unknown): Promise<ApiResult<T>> {
  const other = (status: number, reason: string): ApiResult<T> => ({
    ok: false,
    failure: { error: 'other', status, reason },
  });
  try {
    const response = await fetch(`/api${path}`, {
      method,
      // An identity provider in front of the application answers an expired sign-in with a redirect.
      redirect: 'manual',
      ...(body !== undefined && {
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json' },
      }),
    });
    if (response.type === 'opaqueredirect' || response.status === 401) {
      // A failed attempt to sign in is not an ended session.
      if (!path.startsWith('/auth/')) onSignedOut();
      return other(401, response.type === 'opaqueredirect' ? 'unauthorized' : await reasonOf(response));
    }
    const data = await response.json();
    if (response.ok) return { ok: true, data: data as T };
    if (DETAILED.includes(data?.error)) return { ok: false, failure: data };
    return other(response.status, data?.error ?? 'unknown');
  } catch {
    return other(0, 'offline');
  }
}

async function reasonOf(response: Response): Promise<string> {
  const data = (await response.json().catch(() => null)) as { error?: string } | null;
  return data?.error ?? 'unauthorized';
}

type Changed = { revision: number; issues?: PlacementIssue[] };

export const api = {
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

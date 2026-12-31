import type { ApplyFailure } from '@rackplanner/core';
import type { Command, CustomerDetails, CustomerSummary, Dossier, LibraryModel } from '@rackplanner/schema';

export type ApiFailure =
  | ApplyFailure
  /** status 0: no connection. */
  | { error: 'other'; status: number; reason: string };

export type ApiResult<T> = { ok: true; data: T } | { ok: false; failure: ApiFailure };

/** Set by the session, which shows the sign-in page again. */
let onSignedOut = () => {};
export const whenSignedOut = (callback: () => void) => {
  onSignedOut = callback;
};

const DETAILED = ['conflict', 'invalid'];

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
    if (response.status !== 400 && DETAILED.includes(data?.error)) return { ok: false, failure: data };
    return other(response.status, data?.error ?? 'unknown');
  } catch {
    return other(0, 'offline');
  }
}

async function reasonOf(response: Response): Promise<string> {
  const data = (await response.json().catch(() => null)) as { error?: string } | null;
  return data?.error ?? 'unauthorized';
}

export const api = {
  models: () => request<LibraryModel[]>('GET', '/models'),
  customers: () => request<CustomerSummary[]>('GET', '/customers'),
  customer: (id: string) => request<CustomerDetails>('GET', `/customers/${id}`),
  dossier: (drawing: string) => request<Dossier>('GET', drawing),
  command: (drawing: string, command: Command) => request('POST', `${drawing}/commands`, command),
};

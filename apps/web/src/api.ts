import type { ApplyFailure } from '@rackplanner/core';
import type {
  CarryOut,
  Command,
  CustomerDetails,
  CustomerSummary,
  DesignContext,
  Dossier,
  Drawing,
  Photo,
  UpdateDrawing,
} from '@rackplanner/schema';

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
      ...(body !== undefined && payloadOf(body)),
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

/** A file goes as it is; everything else as JSON. */
const payloadOf = (body: unknown) =>
  body instanceof Blob
    ? { body, headers: { 'content-type': body.type } }
    : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } };

/** Lets the browser save a file that the server makes. Gives the failure, or null when it worked. */
export async function download(path: string, body?: unknown): Promise<ApiFailure | null> {
  const failed = (status: number, reason: string): ApiFailure => ({ error: 'other', status, reason });
  try {
    const response = await fetch(`/api${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      redirect: 'manual',
      ...(body !== undefined && payloadOf(body)),
    });
    if (response.type === 'opaqueredirect' || response.status === 401) {
      onSignedOut();
      return failed(401, 'unauthorized');
    }
    if (!response.ok) return failed(response.status, await reasonOf(response));
    const name = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1];
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = name ?? '';
    link.click();
    // The browser needs it a little longer than the click.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return null;
  } catch {
    return failed(0, 'offline');
  }
}

async function reasonOf(response: Response): Promise<string> {
  const data = (await response.json().catch(() => null)) as { error?: string } | null;
  return data?.error ?? 'unauthorized';
}

type DrawingRef = Pick<Drawing, 'customerId' | 'id'>;
export const pathOf = ({ customerId, id }: DrawingRef) => `/customers/${customerId}/drawings/${id}`;

export const api = {
  customers: () => request<CustomerSummary[]>('GET', '/customers'),
  photos: (customerId: string) => request<Photo[]>('GET', `/customers/${customerId}/photos`),
  customer: (id: string) => request<CustomerDetails>('GET', `/customers/${id}`),
  dossier: (drawing: string) => request<Dossier>('GET', drawing),
  createDesign: (customerId: string, name: string) =>
    request<{ id: string }>('POST', `/customers/${customerId}/drawings`, { name }),
  updateDrawing: (drawing: DrawingRef, change: UpdateDrawing) => request('PATCH', pathOf(drawing), change),
  designContext: (drawing: DrawingRef) => request<DesignContext>('GET', `${pathOf(drawing)}/context`),
  carryOut: (drawing: DrawingRef, seen: CarryOut) => request('POST', `${pathOf(drawing)}/carry-out`, seen),
  command: (drawing: string, command: Command) => request('POST', `${drawing}/commands`, command),
};

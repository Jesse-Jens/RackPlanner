import { type MouseEvent, useSyncExternalStore } from 'react';

/** A few lines instead of a routing library: the application has a handful of addresses. */

const listeners = new Set<() => void>();
const changed = () => {
  for (const listener of listeners) listener();
};
window.addEventListener('popstate', changed);

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

let warning: string | null = null;
const onUnload = (event: BeforeUnloadEvent) => event.preventDefault();

/** Asks before leaving a page with unsaved work. The result of the call ends it, and so does null. */
export function guardLeaving(text: string | null): () => void {
  warning = text;
  if (text) window.addEventListener('beforeunload', onUnload);
  else window.removeEventListener('beforeunload', onUnload);
  return () => {
    if (warning === text) guardLeaving(null);
  };
}

export function navigate(to: string, options: { replace?: boolean } = {}): void {
  if (to === window.location.pathname + window.location.search + window.location.hash) return;
  if (warning) {
    if (!window.confirm(warning)) return;
    guardLeaving(null);
  }
  if (options.replace) window.history.replaceState(null, '', to);
  else window.history.pushState(null, '', to);
  changed();
}

export const usePath = () => useSyncExternalStore(subscribe, () => window.location.pathname);
export const useQuery = () => useSyncExternalStore(subscribe, () => window.location.search);

/** Values of ":name" parts when the path matches, otherwise null. */
export function matchPath<P extends string>(pattern: string, path: string): Record<P, string> | null {
  const wanted = pattern.split('/').filter(Boolean);
  const given = path.split('/').filter(Boolean);
  if (wanted.length !== given.length) return null;
  const params: Record<string, string> = {};
  for (const [i, part] of wanted.entries()) {
    const value = decodeURIComponent(given[i] ?? '');
    if (part.startsWith(':')) params[part.slice(1)] = value;
    else if (part !== value) return null;
  }
  return params as Record<P, string>;
}

/** For the onClick of an ordinary link, so opening in a new tab keeps working. */
export function followLink(event: MouseEvent<HTMLAnchorElement>): void {
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  navigate(event.currentTarget.getAttribute('href') ?? '/');
}

export const drawingUrl = (customerId: string, drawingId: string) => `/c/${customerId}/d/${drawingId}`;

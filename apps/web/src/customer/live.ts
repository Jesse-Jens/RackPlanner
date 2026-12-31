import type { ViewReply } from '@rackplanner/core';
import { useEffect, useState } from 'react';
import { useStore } from '../store.ts';
import { followView } from './follow.ts';

export type ViewMeta = Pick<ViewReply, 'customer' | 'drawing' | 'updatedAt' | 'designs'>;

interface LiveView {
  status: 'loading' | 'ready' | 'gone' | 'failed';
  live: boolean;
  /** What is on the screen now. While another drawing is loading that is still the previous one. */
  meta: ViewMeta | null;
}

const EMPTY: LiveView = { status: 'loading', live: false, meta: null };

export function useLiveView(customerId: string, designId: string | null): LiveView {
  const [state, setState] = useState<LiveView>(EMPTY);
  useEffect(() => {
    const { showView } = useStore.getState();
    setState((old) => (old.meta?.customer.id === customerId ? { ...old, status: 'ready' } : EMPTY));
    const base = `/view/${encodeURIComponent(customerId)}`;
    return followView(designId ? `${base}/designs/${encodeURIComponent(designId)}` : base, {
      view({ version: _, designs, ...view }) {
        const { customer, drawing, updatedAt } = view;
        showView(view);
        setState((old) => ({ ...old, status: 'ready', meta: { customer, drawing, updatedAt, designs } }));
      },
      live: (live) => setState((old) => (old.live === live ? old : { ...old, live })),
      gone: () => setState({ ...EMPTY, status: 'gone' }),
      failed: () => setState({ ...EMPTY, status: 'failed' }),
    });
  }, [customerId, designId]);
  // Nothing of the customer stays in memory after leaving.
  useEffect(() => () => useStore.getState().close(), []);
  return state;
}

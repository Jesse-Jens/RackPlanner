import { useEffect, useState } from 'react';
import { request } from '../api.ts';
import { drawingUrl, navigate } from '../router.ts';
import { Failed } from '../shell.tsx';
import { useTranslate } from '../store.ts';

/** Where the QR code on a rack leads: the server knows which drawing the rack is in now. */
export function RackLink({ rackId }: { rackId: string }) {
  const t = useTranslate();
  const [problem, setProblem] = useState<'missing' | 'failed' | null>(null);
  const [attempt, setAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: every attempt asks again
  useEffect(() => {
    let left = false;
    setProblem(null);
    void request<{ customerId: string; drawingId?: string; rackId: string }>(
      'GET',
      `/racks/${encodeURIComponent(rackId)}`,
    ).then((result) => {
      if (left) return;
      if (!result.ok) {
        const { failure } = result;
        return setProblem(failure.error === 'other' && failure.status === 404 ? 'missing' : 'failed');
      }
      const { customerId, drawingId, rackId: here } = result.data;
      const page = drawingId ? drawingUrl(customerId, drawingId) : `/c/${encodeURIComponent(customerId)}`;
      navigate(`${page}?${new URLSearchParams({ view: 'rack', rack: here })}`, { replace: true });
    });
    return () => {
      left = true;
    };
  }, [rackId, attempt]);
  if (problem === 'failed') return <Failed retry={() => setAttempt((n) => n + 1)} />;
  return <p className="empty-state">{t(problem ? 'rackNotFound' : 'findingRack')}</p>;
}

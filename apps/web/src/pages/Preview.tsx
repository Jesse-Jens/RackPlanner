import type { Dossier } from '@rackplanner/schema';
import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { ViewPage } from '../customer/ViewPage.tsx';
import { drawingUrl, usePath } from '../router.ts';
import { useStore, useTranslate } from '../store.ts';
import { Link } from '../ui.tsx';

export const previewUrl = (customerId: string, designId?: string | null) =>
  `/c/${customerId}/preview${designId ? `/d/${designId}` : ''}`;

/** Whether the customer sees an older version now. Asked again after every change of page. */
function usePaused(customerId: string): boolean {
  const path = usePath();
  const [paused, setPaused] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the page before this one may have changed it
  useEffect(() => {
    let current = true;
    void api.customer(customerId).then((result) => {
      if (current && result.ok) setPaused(result.data.viewPausedAt !== null);
    });
    return () => {
      current = false;
    };
  }, [customerId, path]);
  return paused;
}

/** In the top bar of a drawing that is open. */
export function PreviewLink({ dossier }: { dossier: Dossier }) {
  const t = useTranslate();
  const { customer, drawing } = dossier;
  const paused = usePaused(customer.id);
  return (
    <span className="preview-link">
      {paused && (
        <Link to={`/c/${customer.id}`} className="tag tag--paused">
          {t('viewPausedTag')}
        </Link>
      )}
      <Link to={previewUrl(customer.id, drawing.kind === 'design' && drawing.sharedAt ? drawing.id : null)}>
        {t('viewAsCustomer')}
      </Link>
    </span>
  );
}

/** The same page and the same answers of the server as the customer gets, inside the staff application. */
export function Preview({ customerId, drawingId = null }: { customerId: string; drawingId?: string | null }) {
  const t = useTranslate();
  const paused = usePaused(customerId);
  // The drawing somebody comes from. What was changed there has to be on the server first.
  const [from] = useState(() => useStore.getState().confirmed?.drawing);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void useStore
      .getState()
      .settle()
      .then(() => setReady(true));
  }, []);
  if (!ready) return <p className="empty-state">{t('loading')}</p>;
  const back = from?.customerId === customerId ? drawingUrl(customerId, from.id) : `/c/${customerId}`;
  return (
    <ViewPage
      customerId={customerId}
      designId={drawingId}
      base={previewUrl(customerId)}
      banner={
        <div className="preview-banner">
          <strong>{t('previewBanner')}</strong>
          {paused && <span className="tag tag--paused">{t('viewPausedTag')}</span>}
          <Link to={back}>{t('previewBack')}</Link>
        </div>
      }
    />
  );
}

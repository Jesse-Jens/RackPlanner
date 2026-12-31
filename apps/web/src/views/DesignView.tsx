import { type NetworkIndex, reviewDesign } from '@rackplanner/core';
import type { CustomerDetails, DesignContext, Dossier, Drawing } from '@rackplanner/schema';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api.ts';
import { drawingUrl, useQuery } from '../router.ts';
import { useCanEdit, useTranslate } from '../store.ts';
import { Link } from '../ui.tsx';
import { DESIGN_TABS, designUrl } from '../workspace/view.ts';
import { CarryOutDialog, type Review } from './CarryOutDialog.tsx';
import { Changes, MissedChanges } from './Changes.tsx';
import { Drawings } from './Drawings.tsx';
import { Materials } from './Materials.tsx';

/** What a design changes, or for the current drawing: which designs there are. */
export function DesignView({ net, dossier }: { net: NetworkIndex; dossier: Dossier }) {
  const t = useTranslate();
  const { drawing } = dossier;
  const isDesign = drawing.kind === 'design';
  const wanted = new URLSearchParams(useQuery()).get('tab');
  const tab = DESIGN_TABS.find((name) => name === wanted) ?? 'changes';
  const canEdit = useCanEdit();
  const [context, reload] = useContext(drawing);
  const [finishing, setFinishing] = useState(false);
  const review = useMemo((): Review | null => {
    if (!context || context === 'failed') return null;
    return { ...reviewDesign(dossier, context.existing, context.base), existing: context.existing };
  }, [context, dossier]);

  return (
    <>
      <div className="pane-bar design-bar">
        <nav className="tabs" aria-label={t('design')}>
          {DESIGN_TABS.map((name) => (
            <Link key={name} to={designUrl(name)} current={tab === name}>
              {t(name === 'materials' ? 'materials' : isDesign ? 'differences' : 'designs')}
            </Link>
          ))}
        </nav>
        {review && (
          <span className="hint">
            {t('comparedWith')}{' '}
            <Link to={drawingUrl(drawing.customerId, review.existing.drawing.id)}>
              {review.existing.drawing.name}
            </Link>
          </span>
        )}
        {review && canEdit && (
          <button type="button" className="primary" onClick={() => setFinishing(true)}>
            {t('carriedOut')}
          </button>
        )}
      </div>
      {isDesign && !review ? (
        <div className="empty-state">
          {context === 'failed' ? (
            <>
              <p>{t('loadFailed')}</p>
              <button type="button" onClick={() => void reload()}>
                {t('retry')}
              </button>
            </>
          ) : (
            t('loading')
          )}
        </div>
      ) : (
        <>
          {review?.since && <MissedChanges review={review} />}
          {tab === 'materials' && <Materials dossier={dossier} current={review?.existing ?? null} />}
          {tab === 'changes' && review && <Changes plan={review.plan} />}
          {tab === 'changes' && !isDesign && <OtherDrawings drawing={drawing} racks={net.racks.size} />}
        </>
      )}
      {finishing && review && (
        <CarryOutDialog
          drawing={drawing}
          dossier={dossier}
          review={review}
          reload={() => void reload()}
          onClose={() => setFinishing(false)}
        />
      )}
    </>
  );
}

/** The current drawing, and what that was when this design was made. */
function useContext({ customerId, id, kind }: Drawing) {
  const [fetched, setFetched] = useState<{ id: string; context: DesignContext | 'failed' } | null>(null);
  const load = useCallback(async () => {
    const result = await api.designContext({ customerId, id });
    setFetched({ id, context: result.ok ? result.data : 'failed' });
  }, [customerId, id]);
  useEffect(() => {
    if (kind === 'design') void load();
  }, [kind, load]);
  // The old answer stays until there is a new one, but never for another drawing.
  return [kind === 'design' && fetched?.id === id ? fetched.context : null, load] as const;
}

function OtherDrawings({ drawing, racks }: { drawing: Drawing; racks: number }) {
  const t = useTranslate();
  const [customer, setCustomer] = useState<CustomerDetails | null>(null);
  const load = useCallback(() => {
    void api.customer(drawing.customerId).then((result) => result.ok && setCustomer(result.data));
  }, [drawing.customerId]);
  useEffect(load, [load]);
  return (
    <div className="checks-page">
      <p className="hint">{t(drawing.archivedAt ? 'archivedText' : 'designsText')}</p>
      {racks === 0 && <p className="hint">{t('designsEmpty')}</p>}
      {customer && (
        <Drawings
          customerId={drawing.customerId}
          drawings={customer.drawings.filter((d) => d.id !== drawing.id)}
          changed={load}
        />
      )}
    </div>
  );
}

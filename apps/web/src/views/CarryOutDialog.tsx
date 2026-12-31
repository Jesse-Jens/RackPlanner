import type { DesignReview } from '@rackplanner/core';
import type { Dossier, Drawing } from '@rackplanner/schema';
import type { MessageKey } from '@rackplanner/text';
import { useState } from 'react';
import { api } from '../api.ts';
import { useStore, useTranslate } from '../store.ts';
import { Check, Dialog, Problem } from '../ui.tsx';
import { MissedList } from './Changes.tsx';
import { countsOf, StatusMark } from './StatusMark.tsx';

export type Review = DesignReview & { existing: Dossier };

/** The design was built and becomes the current drawing. */
export function CarryOutDialog(props: {
  drawing: Drawing;
  dossier: Dossier;
  review: Review;
  /** Fetches the current drawing again. */
  reload: () => void;
  onClose: () => void;
}) {
  const { drawing, dossier, review, reload, onClose } = props;
  const t = useTranslate();
  const { existing, plan, since, missed } = review;
  const planned = dossier.cables.filter((c) => c.status === 'planned').length;
  const [connect, setConnect] = useState(true);
  const [seen, setSeen] = useState(false);
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    const failure = await carryOut();
    setBusy(false);
    if (failure) setProblem(failure);
  };
  const carryOut = async (): Promise<MessageKey | null> => {
    const store = useStore.getState();
    if (!(await store.settle())) return 'notAllSaved';
    const result = await api.carryOut(drawing, {
      designRevision: useStore.getState().confirmed?.drawing.revision ?? drawing.revision,
      existingId: existing.drawing.id,
      existingRevision: existing.drawing.revision,
      // Changes that are in the design as well need no decision.
      changesSeen: since === null || missed.length === 0 || seen,
      connectPlanned: connect,
    });
    if (result.ok) {
      store.close();
      store.notify('ok', t('carriedOutDone', { name: drawing.name }));
      void store.open(drawing.customerId, drawing.id);
      return null;
    }
    const { failure } = result;
    if (failure.error !== 'other') return 'requestFailed';
    if (failure.reason !== 'changed' && failure.reason !== 'base_changed') {
      return failure.status === 0 ? 'notAllSaved' : 'requestFailed';
    }
    setSeen(false);
    reload();
    return 'changedMeanwhile';
  };
  return (
    <Dialog title={t('carriedOut')} wide onClose={onClose}>
      <p>{t('carryOutText', { design: drawing.name, existing: existing.drawing.name })}</p>
      <ul className="actions">
        {countsOf(plan.differences)
          .filter(([, n]) => n > 0)
          .map(([status, n]) => (
            <li key={status}>
              <StatusMark status={status} count={n} />
            </li>
          ))}
        {plan.differences.length === 0 && <li>{t('noDifferences')}</li>}
      </ul>
      {missed.length > 0 && (
        <section className="stack">
          <h3>{t('missedTitle')}</h3>
          <p>{t('missedText')}</p>
          <MissedList review={review} />
          <Check label={t('missedSeen')} checked={seen} onChange={setSeen} />
        </section>
      )}
      {planned > 0 && (
        <Check label={t('connectPlanned', { n: planned })} checked={connect} onChange={setConnect} />
      )}
      <Problem>{problem && t(problem)}</Problem>
      <div className="actions">
        <button
          type="button"
          className="primary"
          disabled={busy || (missed.length > 0 && !seen)}
          onClick={() => void save()}
        >
          {t('carryOut')}
        </button>
        <button type="button" onClick={onClose}>
          {t('cancel')}
        </button>
      </div>
    </Dialog>
  );
}

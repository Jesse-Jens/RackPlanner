import { applyChanges, diffDossiers, rebaseChanges } from '@rackplanner/core';
import { differenceTexts } from '@rackplanner/text';
import { useMemo } from 'react';
import { useStore, useTranslate } from '../store.ts';
import { Dialog } from '../ui.tsx';

const SHOWN = 12;

function Lines({ title, lines, empty }: { title: string; lines: readonly string[]; empty: string }) {
  const t = useTranslate();
  return (
    <section className="stack">
      <h3>{title}</h3>
      {lines.length === 0 ? (
        <p>{empty}</p>
      ) : (
        <ul className="differences">
          {lines.slice(0, SHOWN).map((line) => (
            <li key={line}>{line}</li>
          ))}
          {lines.length > SHOWN && <li>{t('andMore', { n: lines.length - SHOWN })}</li>}
        </ul>
      )}
    </section>
  );
}

/** Someone else changed the same rack. Shows both sides; nothing is overwritten without a choice. */
export function ConflictDialog() {
  const t = useTranslate();
  const { theirs, confirmed, pending, language, resolveConflict } = useStore();
  const lines = useMemo(() => {
    if (!theirs || !confirmed) return null;
    let mine = theirs;
    for (const command of pending) mine = applyChanges(mine, rebaseChanges(mine, command.changes)).dossier;
    const text = (a: typeof theirs, b: typeof theirs) =>
      differenceTexts(diffDossiers(a, b), a, b, t, language);
    return { theirs: text(confirmed, theirs), mine: text(theirs, mine) };
  }, [theirs, confirmed, pending, language, t]);
  if (!lines) return null;
  if (theirs?.drawing.archivedAt) {
    return (
      <Dialog title={t('archivedTitle')} wide>
        <p>{t('archivedChanges')}</p>
        <Lines title={t('conflictMine')} lines={lines.mine} empty={t('conflictNothing')} />
        <div className="actions">
          <button type="button" className="danger" onClick={() => resolveConflict(false)}>
            {t('dropMine')}
          </button>
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog title={t('conflictTitle')} wide>
      <p>{t('conflictText')}</p>
      <div className="columns">
        <Lines title={t('conflictTheirs')} lines={lines.theirs} empty={t('conflictUnknown')} />
        <Lines title={t('conflictMine')} lines={lines.mine} empty={t('conflictNothing')} />
      </div>
      <div className="actions">
        <button
          type="button"
          className="primary"
          disabled={lines.mine.length === 0}
          onClick={() => resolveConflict(true)}
        >
          {t('keepMine')}
        </button>
        <button type="button" className="danger" onClick={() => resolveConflict(false)}>
          {t('dropMine')}
        </button>
      </div>
    </Dialog>
  );
}

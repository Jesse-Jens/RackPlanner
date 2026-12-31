import {
  isPlaceable,
  matchesText,
  modelText,
  type NetworkIndex,
  type PlacementIssue,
  sortModels,
} from '@rackplanner/core';
import type { DeviceModelDefinition, LibraryModel, ModelSummary, Rack } from '@rackplanner/schema';
import { useMemo, useState } from 'react';
import { depthText, heightText, portCounts } from '../describe.ts';
import { NAMES, nameOf } from '../i18n.ts';
import { checkSummary, useModel, useModels } from '../library.ts';
import { useRole } from '../session.ts';
import { useStore, useTranslate } from '../store.ts';
import { Link } from '../ui.tsx';
import { Issues } from './Issues.tsx';

function worst(issues: readonly PlacementIssue[]): 'ok' | PlacementIssue['severity'] {
  for (const severity of ['error', 'unverifiable', 'warning'] as const) {
    if (issues.some((i) => i.severity === severity)) return severity;
  }
  return 'ok';
}

const SHOWN = 25;

/** Chooses a model from the library for one place in a rack, and says for each whether it fits. */
export function ModelPicker(props: {
  net: NetworkIndex;
  rack: Rack;
  accepts: (model: ModelSummary) => boolean;
  check: (model: DeviceModelDefinition) => PlacementIssue[];
  place: (model: LibraryModel, name: string) => void;
}) {
  const { net, rack, accepts, check, place } = props;
  const t = useTranslate();
  const { canEdit } = useRole();
  const language = useStore((s) => s.language);
  const { models, failed, retry } = useModels();
  const [query, setQuery] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);

  const sorted = useMemo(() => sortModels(models ?? []), [models]);
  const usable = sorted.filter(accepts);
  const others = usable.filter((m) => m.origin === 'netbox').length;
  const searching = query.trim() !== '';
  const found = searching
    ? usable.filter((m) =>
        matchesText(`${modelText(m)} ${nameOf(NAMES.category, m.category, language)}`, query),
      )
    : usable.filter((m) => m.origin !== 'netbox');

  // Checking stops as soon as the list is full, because there can be thousands of models.
  const shown: { model: ModelSummary; issues: PlacementIssue[] }[] = [];
  let more = false;
  for (const model of found) {
    const issues = checkSummary(model, check);
    if (!showAll && !isPlaceable(issues)) continue;
    if (shown.length === (searching ? SHOWN : 80)) {
      more = true;
      break;
    }
    shown.push({ model, issues });
  }

  if (failed) {
    return (
      <div className="stack">
        <p>{t('libraryFailed')}</p>
        <button type="button" onClick={retry}>
          {t('retry')}
        </button>
      </div>
    );
  }
  if (!models) return <p>{t('loading')}</p>;
  return (
    <div className="stack">
      <div className="section-head">
        <h3>{t('whatFits')}</h3>
        <label className="check">
          <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
          {t('showAll')}
        </label>
      </div>
      <input
        type="search"
        value={query}
        placeholder={t('searchModel')}
        aria-label={t('searchModel')}
        onChange={(e) => setQuery(e.target.value)}
      />
      {shown.length === 0 && <p>{t(searching ? 'nothingFound' : 'nothingFits')}</p>}
      <ul className="models">
        {shown.map(({ model, issues }) => {
          const open = chosen === model.id;
          const verdict = worst(issues);
          return (
            <li key={model.id} className={open ? 'is-open' : undefined}>
              <button
                type="button"
                disabled={verdict === 'error'}
                aria-expanded={open}
                onClick={() => setChosen(open ? null : model.id)}
              >
                <span>{`${model.vendor} ${model.model}`.trim()}</span>
                <span className="model-size">
                  {heightText(model)}, {depthText(model.depthMm, t)}
                  {Object.keys(model.ports).length > 0 && ` · ${portCounts(model.ports, language)}`}
                </span>
                <span className={`verdict verdict--${verdict}`}>{t(`verdict_${verdict}`)}</span>
              </button>
              {(open || showAll) && <Issues issues={issues} net={net} rack={rack} />}
              {open && canEdit && <PlaceForm summary={model} check={check} place={place} />}
            </li>
          );
        })}
      </ul>
      {more && <p>{t('moreModels')}</p>}
      {!searching && others > 0 && <p className="hint">{t('searchOthers', { n: others })}</p>}
      <p>
        <Link to="/library">{t('openLibrary')}</Link>
      </p>
    </div>
  );
}

function PlaceForm(props: {
  summary: ModelSummary;
  check: (model: DeviceModelDefinition) => PlacementIssue[];
  place: (model: LibraryModel, name: string) => void;
}) {
  const { summary, check, place } = props;
  const t = useTranslate();
  const model = useModel(summary.id);
  const [name, setName] = useState(summary.model.slice(0, 120));
  const ready = model && isPlaceable(check(model.definition));
  return (
    <form
      className="inline-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) place(model, name.trim());
      }}
    >
      <label>
        {t('deviceName')}
        <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
      </label>
      <button type="submit" className="primary" disabled={!ready || name.trim() === ''}>
        {t('place')}
      </button>
      {model === null && <p className="issue">{t('libraryFailed')}</p>}
      {summary.layoutStatus === 'approximate' && <p className="hint">{t('approximateHint')}</p>}
    </form>
  );
}

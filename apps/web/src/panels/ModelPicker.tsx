import {
  isPlaceable,
  matchesText,
  modelText,
  type NetworkIndex,
  outlineOf,
  type PlacementIssue,
  sortModels,
  suggestName,
} from '@rackplanner/core';
import type { DeviceModelDefinition, LibraryModel, ModelSummary, Rack } from '@rackplanner/schema';
import { type PointerEvent, useMemo, useState } from 'react';
import { depthText, heightText, portCounts } from '../describe.ts';
import { type MessageKey, NAMES, nameOf } from '../i18n.ts';
import { checkSummary, useModel, useModels } from '../library.ts';
import { useLibraryPrefs } from '../library-prefs.ts';
import { useRole } from '../session.ts';
import { useStore, useTranslate } from '../store.ts';
import { Link } from '../ui.tsx';
import { startDrag } from '../workspace/drag.ts';
import { Issues } from './Issues.tsx';

function worst(issues: readonly PlacementIssue[]): 'ok' | PlacementIssue['severity'] {
  for (const severity of ['error', 'unverifiable', 'warning'] as const) {
    if (issues.some((i) => i.severity === severity)) return severity;
  }
  return 'ok';
}

const SHOWN = 25;
const SHORT = 8;
const GROUPS: readonly MessageKey[] = ['favourites', 'recentModels', 'allTemplates'];

const drag = (event: PointerEvent, model: ModelSummary) =>
  startDrag(event, {
    kind: 'model',
    id: model.id,
    name: `${model.vendor} ${model.model}`.trim(),
    model: outlineOf(model),
  });

export function Favourite({ id, name }: { id: string; name: string }) {
  const t = useTranslate();
  const { favourites, toggleFavourite } = useLibraryPrefs();
  const on = favourites.includes(id);
  return (
    <button
      type="button"
      className="icon star"
      aria-pressed={on}
      aria-label={t('favourite', { name })}
      title={t('favourite', { name })}
      onClick={() => toggleFavourite(id)}
    >
      {on ? '★' : '☆'}
    </button>
  );
}

/** Chooses a model from the library for one place in a rack, and says for each whether it fits. */
export function ModelPicker(props: {
  net: NetworkIndex;
  rack: Rack;
  accepts: (model: ModelSummary) => boolean;
  check: (model: DeviceModelDefinition) => PlacementIssue[];
  place: (model: LibraryModel, name: string) => void;
  heading?: string;
  hint?: string;
  /** Starts with a few models, so what is below the list stays within reach. */
  short?: boolean;
}) {
  const { net, rack, accepts, check, place, hint } = props;
  const t = useTranslate();
  const { canEdit } = useRole();
  const language = useStore((s) => s.language);
  const { models, failed, retry } = useModels();
  const [query, setQuery] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const [all, setAll] = useState(!props.short);
  const { favourites, recent } = useLibraryPrefs();

  const sorted = useMemo(() => sortModels(models ?? []), [models]);
  const usable = sorted.filter(accepts);
  const others = usable.filter((m) => m.origin === 'netbox').length;
  const searching = query.trim() !== '';
  const found = searching
    ? usable.filter((m) =>
        matchesText(`${modelText(m)} ${nameOf(NAMES.category, m.category, language)}`, query),
      )
    : usable.filter((m) => m.origin !== 'netbox' || favourites.includes(m.id) || recent.includes(m.id));
  /** Favourites first, then what was used last; within a search the order of the library stays. */
  const groupOf = (id: string) => (searching ? 2 : favourites.includes(id) ? 0 : recent.includes(id) ? 1 : 2);
  const ordered = found.toSorted((a, b) => {
    const group = groupOf(a.id);
    return group - groupOf(b.id) || (group === 1 ? recent.indexOf(a.id) - recent.indexOf(b.id) : 0);
  });

  // Checking stops as soon as the list is full, because there can be thousands of models.
  const shown: { model: ModelSummary; issues: PlacementIssue[] }[] = [];
  let more = false;
  const limit = searching ? SHOWN : all ? Number.POSITIVE_INFINITY : SHORT;
  for (const model of ordered) {
    const issues = checkSummary(model, check);
    if (!showAll && !isPlaceable(issues)) continue;
    if (shown.length === limit) {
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
        <h3>{props.heading ?? t('whatFits')}</h3>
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
      {hint && canEdit && <p className="hint">{hint}</p>}
      {shown.length === 0 && <p>{t(found.length === 0 ? 'nothingFound' : 'nothingFits')}</p>}
      <ul className="models">
        {shown.map(({ model, issues }, i) => {
          const open = chosen === model.id;
          const verdict = worst(issues);
          const group = groupOf(model.id);
          const before = shown[i - 1];
          const first = !searching && (!before || groupOf(before.model.id) !== group);
          return (
            <li key={model.id} className={open ? 'is-open' : undefined}>
              {first && <h4>{t(GROUPS[group] ?? 'allTemplates')}</h4>}
              <div className="model-row">
                {canEdit && !model.draft && (
                  <span className="grip" title={t('dragModelHint')} onPointerDown={(e) => drag(e, model)}>
                    ⠿
                  </span>
                )}
                <button
                  type="button"
                  className="model-button"
                  onPointerDown={(e) => {
                    // On a touch screen this list has to scroll, so there only the grip starts dragging.
                    if (e.pointerType === 'mouse' && canEdit && !model.draft) drag(e, model);
                  }}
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
                <Favourite id={model.id} name={`${model.vendor} ${model.model}`.trim()} />
              </div>
              {(open || showAll) && <Issues issues={issues} net={net} rack={rack} />}
              {open && canEdit && (
                <PlaceForm
                  suggestion={suggestName(model.category, net.devices.values())}
                  summary={model}
                  check={check}
                  place={(definition, name) => {
                    useLibraryPrefs.getState().used(model.id);
                    place(definition, name);
                  }}
                />
              )}
            </li>
          );
        })}
      </ul>
      {more &&
        (searching ? (
          <p>{t('moreModels')}</p>
        ) : (
          <button type="button" onClick={() => setAll(true)}>
            {t('showMore')}
          </button>
        ))}
      {!searching && others > 0 && <p className="hint">{t('searchOthers', { n: others })}</p>}
      <p>
        <Link to="/library">{t('openLibrary')}</Link>
      </p>
    </div>
  );
}

function PlaceForm(props: {
  summary: ModelSummary;
  suggestion: string;
  check: (model: DeviceModelDefinition) => PlacementIssue[];
  place: (model: LibraryModel, name: string) => void;
}) {
  const { summary, suggestion, check, place } = props;
  const t = useTranslate();
  const model = useModel(summary.id);
  const [name, setName] = useState(suggestion);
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

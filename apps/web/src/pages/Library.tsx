import { matchesText, modelText, sortModels } from '@rackplanner/core';
import {
  DEVICE_CATEGORIES,
  type DeviceCategory,
  LAYOUT_STATUSES,
  MODEL_ORIGINS,
  type ModelSummary,
} from '@rackplanner/schema';
import { useMemo, useState } from 'react';
import { depthText, heightText, portCounts } from '../describe.ts';
import { NAMES, nameOf } from '../i18n.ts';
import { useModels } from '../library.ts';
import { Favourite } from '../panels/ModelPicker.tsx';
import { navigate, useQuery } from '../router.ts';
import { useRole } from '../session.ts';
import { useStore, useTranslate } from '../store.ts';
import { Link, Page, SelectField } from '../ui.tsx';

const STEP = 60;

/** All models. The search is in the address, so it is still there after looking at a model. */
export function Library() {
  const t = useTranslate();
  const language = useStore((s) => s.language);
  const { canEdit } = useRole();
  const { models, failed, retry } = useModels();
  const query = new URLSearchParams(useQuery());
  const [shown, setShown] = useState(STEP);
  const get = (key: string) => query.get(key) ?? '';
  const set = (key: string, value: string) => {
    if (value) query.set(key, value);
    else query.delete(key);
    setShown(STEP);
    navigate(`/library${query.size > 0 ? `?${query}` : ''}`, { replace: true });
  };

  const sorted = useMemo(() => sortModels(models ?? []), [models]);
  const [text, category, origin, status] = [get('q'), get('category'), get('origin'), get('status')];
  const found = sorted.filter(
    (m) =>
      (!category || m.category === category) &&
      (!origin || m.origin === origin) &&
      (!status || (status === 'draft' ? m.draft : m.layoutStatus === status && !m.draft)) &&
      matchesText(`${modelText(m)} ${nameOf(NAMES.category, m.category, language)}`, text),
  );
  const present = new Set(sorted.map((m) => m.category));
  const options = <T extends string>(keys: readonly T[], names: Record<T, [string, string]>) =>
    [['', t('all')], ...keys.map((k) => [k, nameOf(names, k, language)] as const)] as const;

  return (
    <Page
      title={t('library')}
      intro={t('libraryIntro')}
      actions={
        canEdit && (
          <Link to="/library/new" className="button primary">
            {t('newModel')}
          </Link>
        )
      }
    >
      <search className="filters">
        <label className="field">
          <span>{t('searchModel')}</span>
          <input type="search" value={text} onChange={(e) => set('q', e.target.value)} />
        </label>
        <SelectField
          label={t('category')}
          value={category}
          options={options(
            DEVICE_CATEGORIES.filter((c: DeviceCategory) => present.has(c)),
            NAMES.category,
          )}
          onChange={(value) => set('category', value)}
        />
        <SelectField
          label={t('origin')}
          value={origin}
          options={options(MODEL_ORIGINS, NAMES.origin)}
          onChange={(value) => set('origin', value)}
        />
        <SelectField
          label={t('layoutStatus')}
          value={status}
          options={[...options(LAYOUT_STATUSES, NAMES.layoutStatus), ['draft', t('draft')]]}
          onChange={(value) => set('status', value)}
        />
      </search>
      {failed && (
        <div className="stack">
          <p>{t('libraryFailed')}</p>
          <button type="button" onClick={retry}>
            {t('retry')}
          </button>
        </div>
      )}
      {!failed && !models && <p>{t('loading')}</p>}
      {models && (
        <>
          <p role="status">{t('modelCount', { n: found.length })}</p>
          <div className="table-scroll">
            <table className="list">
              <thead>
                <tr>
                  <th scope="col">{t('model')}</th>
                  <th scope="col">
                    <span className="visually-hidden">{t('favourites')}</span>
                  </th>
                  <th scope="col">{t('category')}</th>
                  <th scope="col">{t('height')}</th>
                  <th scope="col">{t('depth')}</th>
                  <th scope="col">{t('ports')}</th>
                  <th scope="col">{t('origin')}</th>
                  <th scope="col">{t('layoutStatus')}</th>
                </tr>
              </thead>
              <tbody>
                {found.slice(0, shown).map((m) => (
                  <Row key={m.id} model={m} />
                ))}
              </tbody>
            </table>
          </div>
          {found.length > shown && (
            <button type="button" onClick={() => setShown(shown + STEP * 3)}>
              {t('showMore')}
            </button>
          )}
        </>
      )}
    </Page>
  );
}

function Row({ model }: { model: ModelSummary }) {
  const t = useTranslate();
  const language = useStore((s) => s.language);
  return (
    <tr>
      <td>
        <Link to={`/library/${encodeURIComponent(model.id)}`} className="list-link">
          {`${model.vendor} ${model.model}`.trim()}
        </Link>
        {model.partNumber && <small>{model.partNumber}</small>}
      </td>
      <td>
        <Favourite id={model.id} name={`${model.vendor} ${model.model}`.trim()} />
      </td>
      <td>{nameOf(NAMES.category, model.category, language)}</td>
      <td className="nowrap">{heightText(model)}</td>
      <td className="nowrap">{depthText(model.depthMm, t)}</td>
      <td>{portCounts(model.ports, language) || '–'}</td>
      <td>
        {nameOf(NAMES.origin, model.origin, language)}
        {model.modified && <span className="tag">{t('corrected')}</span>}
      </td>
      <td>{model.draft ? t('draft') : nameOf(NAMES.layoutStatus, model.layoutStatus, language)}</td>
    </tr>
  );
}

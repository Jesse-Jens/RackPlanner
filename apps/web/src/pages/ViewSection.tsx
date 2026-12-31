import type { CustomerDetails, ViewSettings } from '@rackplanner/schema';
import { type FormEvent, useState } from 'react';
import { request } from '../api.ts';
import { useRole } from '../session.ts';
import { useStore, useTranslate } from '../store.ts';
import { Check, Link, Problem } from '../ui.tsx';
import { previewUrl } from './Preview.tsx';

/** First what is shown unless somebody turns it off, then what stays hidden until somebody turns it on. */
const CHOICES = [
  'showVlans',
  'showPortConfig',
  'showEndpoints',
  'showIp',
  'showMac',
  'showSerial',
  'showPhotos',
  'allowPdf',
] as const satisfies (keyof ViewSettings)[];

/** What the customer sees of the dossier, and whether changes go through right away. */
export function ViewSection({ customer, changed }: { customer: CustomerDetails; changed: () => void }) {
  const t = useTranslate();
  const { canEdit } = useRole();
  const { language, notify } = useStore();
  const current = Object.fromEntries(CHOICES.map((key) => [key, customer[key]])) as Pick<
    CustomerDetails,
    (typeof CHOICES)[number]
  >;
  const [chosen, setChosen] = useState(current);
  const [failed, setFailed] = useState(false);
  const send = async (method: 'PATCH' | 'PUT', path: string, body: object) => {
    const result = await request(method, `/customers/${customer.id}${path}`, body);
    setFailed(!result.ok);
    if (!result.ok) return;
    notify('ok', t('saved'));
    changed();
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    void send('PATCH', '', chosen);
  };
  const { viewPausedAt } = customer;
  return (
    <section className="stack" aria-labelledby="customer-view">
      <h3 id="customer-view">{t('customerView')}</h3>
      <p>{t('customerViewText')}</p>
      <p className={viewPausedAt ? 'issue issue--warning' : 'hint'}>
        {viewPausedAt
          ? t('viewIsPaused', { at: new Date(viewPausedAt).toLocaleString(language) })
          : t('viewIsLive')}
      </p>
      <div className="actions">
        <Link to={previewUrl(customer.id)} className="button">
          {t('viewAsCustomer')}
        </Link>
        {canEdit && (
          <button
            type="button"
            className={viewPausedAt ? 'primary' : undefined}
            onClick={() => void send('PUT', '/pause', { paused: !viewPausedAt })}
          >
            {t(viewPausedAt ? 'releaseView' : 'pauseView')}
          </button>
        )}
      </div>
      <form onSubmit={save}>
        <fieldset className="stack choices" disabled={!canEdit}>
          <legend>{t('customerSees')}</legend>
          <div className="checks">
            {CHOICES.map((key) => (
              <Check
                key={key}
                label={t(`show_${key}`)}
                checked={chosen[key]}
                onChange={(on) => setChosen({ ...chosen, [key]: on })}
              />
            ))}
          </div>
          {canEdit && (
            <div className="actions">
              <button type="submit" disabled={CHOICES.every((key) => chosen[key] === customer[key])}>
                {t('save')}
              </button>
            </div>
          )}
        </fieldset>
      </form>
      <Problem>{failed && t('requestFailed')}</Problem>
    </section>
  );
}

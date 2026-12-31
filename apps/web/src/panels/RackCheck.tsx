import { checkIsDue } from '@rackplanner/core';
import { type Dossier, FACES, type Face, PHOTO_MAX_BYTES, PHOTO_TYPES, type Rack } from '@rackplanner/schema';
import type { MessageKey } from '@rackplanner/text';
import { type ChangeEvent, useEffect, useState } from 'react';
import { type ApiFailure, request } from '../api.ts';
import { useRole, useSession, useSettings } from '../session.ts';
import { type RackPhoto, useCanEdit, useShows, useStore, useTranslate } from '../store.ts';
import { Check, Dialog, Problem, RemoveButton } from '../ui.tsx';

export const dayText = (at: string, language: string) =>
  new Date(at).toLocaleDateString(language, { dateStyle: 'medium' });

/** When somebody last looked at the rack itself, and the photos that were taken there. */
export function RackCheck({ dossier, rack }: { dossier: Dossier; rack: Rack }) {
  const { internal, showPhotos } = useShows();
  const isDesign = dossier.drawing.kind === 'design';
  // What is only on the drawing board cannot be looked at yet.
  if (isDesign && !rack.originId) return null;
  return (
    <>
      {internal && !isDesign && <LastCheck rack={rack} />}
      {showPhotos && <Photos customerId={dossier.customer.id} rack={rack} />}
    </>
  );
}

function LastCheck({ rack }: { rack: Rack }) {
  const t = useTranslate();
  const canEdit = useCanEdit();
  const { language, edit } = useStore();
  const { checkIntervalMonths } = useSettings();
  const user = useSession((s) => s.info?.user?.name ?? '');
  const { lastCheckedAt, lastCheckedBy } = rack;
  const due = checkIsDue(lastCheckedAt, checkIntervalMonths, new Date());
  const check = () =>
    // The server fills in the name of whoever sends this.
    edit(
      (e) => e.update('racks', rack.id, { lastCheckedAt: new Date().toISOString(), lastCheckedBy: user }),
      t('wasChecked', { name: rack.name }),
    );
  return (
    <section className="rack-check" aria-labelledby="rack-check">
      <h3 id="rack-check">{t('siteCheck')}</h3>
      <p>
        {lastCheckedAt
          ? t('checkedBy', { date: dayText(lastCheckedAt, language), name: lastCheckedBy ?? '?' })
          : t('neverChecked')}{' '}
        {lastCheckedAt && <CheckMark due={due} />}
      </p>
      {canEdit && (
        <>
          <button type="button" onClick={check}>
            {t('markChecked')}
          </button>
          <p className="hint">{t('markCheckedHint')}</p>
        </>
      )}
    </section>
  );
}

export function CheckMark({ due }: { due: boolean }) {
  const t = useTranslate();
  return <span className={due ? 'tag tag--due' : 'tag'}>{t(due ? 'checkDue' : 'checkOk')}</span>;
}

/** Photos have an address of their own for customers, which only gives what they may see. */
const photoUrl = (customerId: string, internal: boolean, photo: RackPhoto, size: 'small' | 'large') =>
  `/api/${internal ? 'customers' : 'view'}/${encodeURIComponent(customerId)}/photos/${photo.id}/${size}`;

const REASONS: Record<string, MessageKey> = {
  not_a_photo: 'photoNotRead',
  too_many: 'photoTooMany',
  too_large: 'photoTooLarge',
  offline: 'photoOffline',
};
const problemOf = (failure: ApiFailure): MessageKey =>
  failure.error === 'other'
    ? (REASONS[failure.status === 413 ? 'too_large' : failure.reason] ?? 'requestFailed')
    : 'requestFailed';

function Photos({ customerId, rack }: { customerId: string; rack: Rack }) {
  const t = useTranslate();
  const canEdit = useCanEdit();
  const { internal } = useShows();
  const { language, photos, loadPhotos } = useStore();
  const [openId, setOpen] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<MessageKey | null>(null);
  useEffect(() => {
    if (internal) void loadPhotos();
  }, [internal, loadPhotos]);

  // The newest first: that is how the rack looks now.
  const own = photos
    .filter((p) => p.rackId === (rack.originId ?? rack.id))
    .toSorted((a, b) => b.takenAt.localeCompare(a.takenAt));
  const open = own.find((p) => p.id === openId) ?? null;
  const nameOf = (p: RackPhoto) =>
    t('photoOf', { side: t(p.side), rack: rack.name, date: dayText(p.takenAt, language) });

  const add = (side: Face) => async (event: ChangeEvent<HTMLInputElement>) => {
    const [file] = event.target.files ?? [];
    event.target.value = '';
    if (!file) return;
    setProblem(null);
    if (!PHOTO_TYPES.some((type) => type === file.type)) return setProblem('photoNotRead');
    if (file.size > PHOTO_MAX_BYTES) return setProblem('photoTooLarge');
    setSending(true);
    const takenAt = new Date(file.lastModified).toISOString();
    const query = new URLSearchParams({ rackId: rack.originId ?? rack.id, side, takenAt });
    const result = await request('POST', `/customers/${customerId}/photos?${query}`, file);
    setSending(false);
    if (!result.ok) return setProblem(problemOf(result.failure));
    await loadPhotos();
  };
  if (own.length === 0 && !canEdit) return null;
  return (
    <section className="rack-check" aria-labelledby="rack-photos">
      <h3 id="rack-photos">{t('photos')}</h3>
      {own.length === 0 && <p className="hint">{t('noPhotos')}</p>}
      {FACES.map((side) => {
        const here = own.filter((p) => p.side === side);
        return (
          here.length > 0 && (
            <div key={side}>
              <h4>{t(side)}</h4>
              <ul className="photos">
                {here.map((p) => (
                  <li key={p.id}>
                    <button type="button" onClick={() => setOpen(p.id)}>
                      <img src={photoUrl(customerId, internal, p, 'small')} alt={nameOf(p)} loading="lazy" />
                      <span aria-hidden="true">{dayText(p.takenAt, language)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )
        );
      })}
      {canEdit && (
        <div className="actions">
          {FACES.map((side) => (
            <label key={side} className="button file-button">
              <input
                type="file"
                className="visually-hidden"
                accept={PHOTO_TYPES.join()}
                disabled={sending}
                onChange={(e) => void add(side)(e)}
              />
              {t('addPhoto', { side: t(side).toLowerCase() })}
            </label>
          ))}
        </div>
      )}
      <p role="status">{sending && t('sendingPhoto')}</p>
      <Problem>{problem && t(problem)}</Problem>
      {open && (
        <Dialog title={nameOf(open)} wide onClose={() => setOpen(null)}>
          <img className="photo" src={photoUrl(customerId, internal, open, 'large')} alt={nameOf(open)} />
          {internal && <PhotoActions customerId={customerId} photo={open} onRemoved={() => setOpen(null)} />}
        </Dialog>
      )}
    </section>
  );
}

/** Only for staff: who added it, whether the customer may see it, and removing it. */
function PhotoActions(props: { customerId: string; photo: RackPhoto; onRemoved: () => void }) {
  const { customerId, photo, onRemoved } = props;
  const t = useTranslate();
  const { canEdit } = useRole();
  const loadPhotos = useStore((s) => s.loadPhotos);
  const [failed, setFailed] = useState(false);
  const send = async (method: 'PATCH' | 'DELETE', body?: object) => {
    const result = await request(method, `/customers/${customerId}/photos/${photo.id}`, body);
    setFailed(!result.ok);
    if (result.ok) await loadPhotos();
    return result.ok;
  };
  return (
    <div className="stack">
      <p>{t('photoBy', { name: photo.addedBy ?? '?' })}</p>
      {canEdit && (
        <>
          <Check
            label={t('photoShown')}
            checked={Boolean(photo.shownAt)}
            onChange={(shown) => void send('PATCH', { shown })}
          />
          <p className="hint">{t('photoShownHint')}</p>
          <div className="actions">
            <RemoveButton
              warning={t('photoRemoveText')}
              onRemove={() => void send('DELETE').then((ok) => ok && onRemoved())}
            />
          </div>
        </>
      )}
      <Problem>{failed && t('requestFailed')}</Problem>
    </div>
  );
}

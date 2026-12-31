import type { Drawing } from '@rackplanner/schema';
import { type FormEvent, useState } from 'react';
import { type ApiFailure, api } from '../api.ts';
import { drawingUrl, navigate } from '../router.ts';
import { useRole } from '../session.ts';
import { useStore, useTranslate } from '../store.ts';
import { Dialog, Link, Problem, TextField } from '../ui.tsx';

/** Says which drawing this is, so nobody changes a design by mistake. The current one needs no sign. */
export function DrawingTag({ drawing }: { drawing: Drawing }) {
  const t = useTranslate();
  if (drawing.archivedAt) return <strong className="tag tag--archive">{t('inArchive')}</strong>;
  return drawing.kind === 'design' ? <strong className="tag tag--design">{t('design')}</strong> : null;
}

type Asking = { what: 'create' } | { what: 'rename'; drawing: Drawing } | null;

/** The drawings of a customer: the current one, the designs and the archive. */
export function Drawings(props: {
  customerId: string;
  drawings: readonly Drawing[];
  /** Called after something was renamed or put away. */
  changed: () => void;
}) {
  const { customerId, drawings, changed } = props;
  const t = useTranslate();
  const { canEdit } = useRole();
  const [asking, setAsking] = useState<Asking>(null);
  const [failed, setFailed] = useState(false);
  const active = drawings.filter((d) => !d.archivedAt);
  const archive = drawings.filter((d) => d.archivedAt);
  const update = async (drawing: Drawing, change: Parameters<typeof api.updateDrawing>[1]) => {
    const result = await api.updateDrawing(drawing, change);
    setFailed(!result.ok);
    if (!result.ok) return;
    // When it is open, it still shows the old name or can still be changed.
    const { dossier, close } = useStore.getState();
    if (dossier?.drawing.id === drawing.id) close();
    changed();
  };
  const row = (drawing: Drawing) => (
    <DrawingRow
      key={drawing.id}
      drawing={drawing}
      canEdit={canEdit}
      rename={() => setAsking({ what: 'rename', drawing })}
      archive={(archived) => void update(drawing, { archived })}
      share={(shared) => void update(drawing, { shared })}
    />
  );
  return (
    <>
      <ul className="rows">{active.map(row)}</ul>
      <Problem>{failed && t('requestFailed')}</Problem>
      {canEdit && (
        <div className="actions">
          <button type="button" onClick={() => setAsking({ what: 'create' })}>
            {t('createDesign')}
          </button>
        </div>
      )}
      {archive.length > 0 && (
        <details>
          <summary>{t('archiveCount', { n: archive.length })}</summary>
          <ul className="rows">{archive.map(row)}</ul>
        </details>
      )}
      {asking?.what === 'create' && <CreateDesign customerId={customerId} onClose={() => setAsking(null)} />}
      {asking?.what === 'rename' && (
        <NameDialog
          title={t('rename')}
          initial={asking.drawing.name}
          saveLabel={t('save')}
          onClose={() => setAsking(null)}
          save={async (name) => {
            await update(asking.drawing, { name });
            setAsking(null);
            return null;
          }}
        />
      )}
    </>
  );
}

function DrawingRow(props: {
  drawing: Drawing;
  canEdit: boolean;
  rename: () => void;
  archive: (archived: boolean) => void;
  share: (shared: boolean) => void;
}) {
  const { drawing, canEdit, rename, archive, share } = props;
  const t = useTranslate();
  const language = useStore((s) => s.language);
  const time = (at: string) => new Date(at).toLocaleString(language);
  const { archivedAt } = drawing;
  // What was carried out stays shared in name only: the current drawing is always visible.
  const sharedAt = drawing.kind === 'design' ? drawing.sharedAt : null;
  return (
    <li>
      <span>
        <Link to={drawingUrl(drawing.customerId, drawing.id)} className="list-link">
          {drawing.name}
        </Link>
        <small>
          {t(`drawing_${drawing.kind}`)},{' '}
          {archivedAt
            ? t('archivedOn', { at: time(archivedAt) })
            : t('changedOn', { at: time(drawing.changedAt) })}
          {sharedAt && `, ${t('sharedOn', { at: time(sharedAt) })}`}
        </small>
      </span>
      {canEdit && (
        <span className="actions">
          <button type="button" aria-label={t('renameOf', { name: drawing.name })} onClick={rename}>
            {t('rename')}
          </button>
          {drawing.kind === 'design' && !archivedAt && (
            <button
              type="button"
              aria-label={t(sharedAt ? 'unshareOf' : 'shareOf', { name: drawing.name })}
              onClick={() => share(!sharedAt)}
            >
              {t(sharedAt ? 'unshare' : 'share')}
            </button>
          )}
          {drawing.kind === 'design' && (
            <button
              type="button"
              aria-label={t(archivedAt ? 'takeBackOf' : 'archiveOf', { name: drawing.name })}
              onClick={() => archive(!archivedAt)}
            >
              {t(archivedAt ? 'takeBack' : 'toArchive')}
            </button>
          )}
        </span>
      )}
    </li>
  );
}

function CreateDesign({ customerId, onClose }: { customerId: string; onClose: () => void }) {
  const t = useTranslate();
  return (
    <NameDialog
      title={t('createDesign')}
      text={t('createDesignText')}
      initial=""
      saveLabel={t('createDesign')}
      onClose={onClose}
      save={async (name) => {
        // The copy is made by the server, so it needs the changes that are still waiting here.
        if (!(await useStore.getState().settle())) return t('notAllSaved');
        const result = await api.createDesign(customerId, name);
        if (!result.ok) return failureText(result.failure);
        navigate(drawingUrl(customerId, result.data.id));
        return null;
      }}
    />
  );
  function failureText(failure: ApiFailure) {
    return t(failure.error === 'other' && failure.status === 0 ? 'notAllSaved' : 'requestFailed');
  }
}

function NameDialog(props: {
  title: string;
  text?: string;
  initial: string;
  saveLabel: string;
  onClose: () => void;
  /** Returns what went wrong, or null. */
  save: (name: string) => Promise<string | null>;
}) {
  const { title, text, initial, saveLabel, onClose, save } = props;
  const t = useTranslate();
  const [name, setName] = useState(initial);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setProblem(await save(name.trim()));
    setBusy(false);
  };
  return (
    <Dialog title={title} onClose={onClose}>
      <form className="stack" onSubmit={(e) => void submit(e)}>
        {text && <p>{text}</p>}
        <TextField label={t('name')} value={name} required onChange={setName} />
        <Problem>{problem}</Problem>
        <div className="actions">
          <button type="submit" className="primary" disabled={busy || name.trim() === ''}>
            {saveLabel}
          </button>
          <button type="button" onClick={onClose}>
            {t('cancel')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

import { type ReactNode, useEffect, useId, useRef } from 'react';
import { followLink } from './router.ts';
import { useTranslate } from './store.ts';

/** Small building blocks that several screens share. */

export function Link(props: { to: string; className?: string; current?: boolean; children: ReactNode }) {
  const { to, className, current, children } = props;
  return (
    <a href={to} className={className} onClick={followLink} aria-current={current ? 'page' : undefined}>
      {children}
    </a>
  );
}

export function Page(props: { title: string; intro?: string; actions?: ReactNode; children: ReactNode }) {
  const { title, intro, actions, children } = props;
  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h2>{title}</h2>
          {intro && <p>{intro}</p>}
        </div>
        {actions && <div className="actions">{actions}</div>}
      </div>
      {children}
    </main>
  );
}

export function Field(props: { label: string; hint?: string; wide?: boolean; children: ReactNode }) {
  const { label, hint, wide, children } = props;
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the control is passed as a child
    <label className={wide ? 'field field--wide' : 'field'}>
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function Check(props: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="check">
      <input type="checkbox" checked={props.checked} onChange={(e) => props.onChange(e.target.checked)} />
      {props.label}
    </label>
  );
}

/** Message next to a form after something went wrong. */
export function Problem({ children }: { children: ReactNode }) {
  return children ? (
    <p className="issue issue--error" role="alert">
      {children}
    </p>
  ) : null;
}

/** The browser's own modal dialog: keeps the focus inside and closes with Escape. */
export function Dialog(props: { title: string; wide?: boolean; onClose: () => void; children: ReactNode }) {
  const { title, wide, onClose, children } = props;
  const t = useTranslate();
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={wide ? 'dialog dialog--wide' : 'dialog'}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="dialog-head">
        <h2 id={id}>{title}</h2>
        <button type="button" className="icon" aria-label={t('close')} onClick={onClose}>
          ×
        </button>
      </div>
      {children}
    </dialog>
  );
}

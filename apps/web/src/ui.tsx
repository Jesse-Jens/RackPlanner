import { looksLikeSecret, normalizeMac } from '@rackplanner/core';
import { zDevice, zVlan } from '@rackplanner/schema';
import { cloneElement, type ReactElement, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { followLink } from './router.ts';
import { useTranslate } from './store.ts';

/** Small building blocks that several screens share. */

export function Link(props: {
  to: string;
  className?: string;
  current?: boolean;
  shortcut?: string;
  children: ReactNode;
}) {
  const { to, className, current, shortcut, children } = props;
  return (
    <a
      href={to}
      className={className}
      onClick={followLink}
      aria-current={current ? 'page' : undefined}
      aria-keyshortcuts={shortcut}
    >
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

/** A control with its name above it. The hint describes the control and is not part of its name. */
export function Field(props: {
  label: string;
  hint?: string;
  wide?: boolean;
  /** The input, select or textarea itself. */
  children: ReactElement<{ id?: string; 'aria-describedby'?: string }>;
}) {
  const { label, hint, wide, children } = props;
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <div className={wide ? 'field field--wide' : 'field'}>
      <label htmlFor={id}>{label}</label>
      {cloneElement(children, { id, 'aria-describedby': hint ? hintId : undefined })}
      {hint && <small id={hintId}>{hint}</small>}
    </div>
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

/**
 * The browser's own modal dialog: keeps the focus inside and closes with Escape. Without `onClose` the
 * person has to choose one of the buttons inside.
 */
export function Dialog(props: { title: string; wide?: boolean; onClose?: () => void; children: ReactNode }) {
  const { title, wide, onClose, children } = props;
  const t = useTranslate();
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    dialog?.querySelector<HTMLElement>('[data-focus]')?.focus();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={wide ? 'dialog dialog--wide' : 'dialog'}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        onClose?.();
      }}
    >
      <div className="dialog-head">
        <h2 id={id}>{title}</h2>
        {onClose && (
          <button type="button" className="icon" aria-label={t('close')} onClick={onClose}>
            ×
          </button>
        )}
      </div>
      {children}
    </dialog>
  );
}

// Form fields. Each keeps its label, hint and check together, so forms stay readable.

interface FieldProps<T> {
  label: string;
  value: T;
  onChange: (value: T) => void;
  hint?: string;
  wide?: boolean;
}

export function TextField(
  props: FieldProps<string> & { required?: boolean; maxLength?: number; list?: readonly string[] },
) {
  const { label, value, onChange, hint, wide, required, maxLength = 120, list } = props;
  const id = useId();
  return (
    <>
      <Field label={label} hint={hint} wide={wide}>
        <input
          value={value}
          required={required}
          maxLength={maxLength}
          list={list && id}
          onChange={(e) => onChange(e.target.value)}
        />
      </Field>
      {list && (
        <datalist id={id}>
          {list.map((item) => (
            <option key={item} value={item} />
          ))}
        </datalist>
      )}
    </>
  );
}

export function NumberField(
  props: FieldProps<number | null> & {
    unit?: string;
    min?: number;
    max?: number;
    step?: number | 'any';
    required?: boolean;
  },
) {
  const { label, unit, value, onChange, hint, wide, ...input } = props;
  return (
    <Field label={unit ? `${label} (${unit})` : label} hint={hint} wide={wide}>
      <input
        type="number"
        value={value ?? ''}
        onChange={(e) => onChange(Number.isNaN(e.target.valueAsNumber) ? null : e.target.valueAsNumber)}
        {...input}
      />
    </Field>
  );
}

export function SelectField<T extends string>(
  props: FieldProps<T> & { options: readonly (readonly [value: T, name: string, disabled?: boolean])[] },
) {
  const { label, value, onChange, hint, wide, options } = props;
  return (
    <Field label={label} hint={hint} wide={wide}>
      <select value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map(([key, name, disabled]) => (
          <option key={key} value={key} disabled={disabled}>
            {name}
          </option>
        ))}
      </select>
    </Field>
  );
}

export function NoteField(props: FieldProps<string> & { maxLength?: number }) {
  const { label, value, onChange, hint, maxLength = 4000 } = props;
  const t = useTranslate();
  return (
    <div className="stack field--wide">
      <Field label={label} hint={hint}>
        <textarea value={value} rows={3} maxLength={maxLength} onChange={(e) => onChange(e.target.value)} />
      </Field>
      {looksLikeSecret(value) && (
        <p className="issue" role="alert">
          {t('secretWarning')}
        </p>
      )}
    </div>
  );
}

/** A text that is rewritten to one notation, or refused by the form when it is not valid. */
function ParsedField(
  props: FieldProps<string | null> & { parse: (text: string) => string | null; problem: string },
) {
  const { label, value, onChange, hint, parse, problem } = props;
  const [text, setText] = useState(value ?? '');
  return (
    <Field label={label} hint={hint}>
      <input
        className="mono"
        value={text}
        maxLength={60}
        onChange={(e) => {
          const typed = e.target.value;
          setText(typed);
          const parsed = parse(typed.trim());
          e.target.setCustomValidity(typed.trim() === '' || parsed ? '' : problem);
          onChange(parsed);
        }}
        onBlur={() => setText((old) => parse(old.trim()) ?? old.trim())}
      />
    </Field>
  );
}

export function MacField(props: Omit<FieldProps<string | null>, 'label'>) {
  const t = useTranslate();
  return <ParsedField {...props} label={t('mac')} parse={normalizeMac} problem={t('macInvalid')} />;
}

const parseIp = (text: string) => (zDevice.shape.managementIp.safeParse(text).success ? text : null);
export function IpField(props: FieldProps<string | null>) {
  const t = useTranslate();
  return <ParsedField {...props} parse={parseIp} problem={t('ipInvalid')} />;
}

const parseSubnet = (text: string) => (zVlan.shape.subnet.safeParse(text).success ? text : null);
export function SubnetField(props: Omit<FieldProps<string | null>, 'label'>) {
  const t = useTranslate();
  return <ParsedField {...props} label={t('subnet')} parse={parseSubnet} problem={t('subnetInvalid')} />;
}

/** A form with its own copy of the values. Closes only when saving worked. */
export function EditForm<T extends object>(props: {
  initial: T;
  save: (value: T) => boolean;
  onClose: () => void;
  saveLabel?: string;
  children: (value: T, set: (change: Partial<T>) => void) => ReactNode;
}) {
  const { initial, save, onClose, saveLabel, children } = props;
  const t = useTranslate();
  const [value, setValue] = useState(initial);
  const form = useRef<HTMLFormElement>(null);
  // The button that opened the form is gone, so the keyboard continues in the first field.
  useEffect(() => form.current?.querySelector<HTMLElement>('input, select, textarea')?.focus(), []);
  return (
    <form
      ref={form}
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        if (save(value)) onClose();
      }}
    >
      {children(value, (change) => setValue((old) => ({ ...old, ...change })))}
      <div className="actions field--wide">
        <button type="submit" className="primary">
          {saveLabel ?? t('save')}
        </button>
        <button type="button" onClick={onClose}>
          {t('cancel')}
        </button>
      </div>
    </form>
  );
}

/** Removes at once when that is harmless (it can be undone), otherwise says first what goes with it. */
export function RemoveButton(props: {
  label?: string;
  warning: string | null;
  confirmLabel?: string;
  onRemove: () => void;
}) {
  const { label, warning, confirmLabel, onRemove } = props;
  const t = useTranslate();
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button
        type="button"
        className="danger"
        aria-keyshortcuts="Delete"
        onClick={() => (warning ? setAsking(true) : onRemove())}
      >
        {label ?? t('remove')}
      </button>
    );
  }
  return (
    <div className="confirm" role="alert">
      <p>{warning}</p>
      {/* biome-ignore lint/a11y/noAutofocus: the button that had the focus was replaced by this question */}
      <button type="button" className="danger" autoFocus onClick={onRemove}>
        {confirmLabel ?? t('removeAnyway')}
      </button>
      <button type="button" onClick={() => setAsking(false)}>
        {t('cancel')}
      </button>
    </div>
  );
}

export function Facts({ items }: { items: readonly (readonly [string, ReactNode])[] }) {
  return (
    <dl className="facts">
      {items.map(([term, value]) => (
        <div key={term}>
          <dt>{term}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

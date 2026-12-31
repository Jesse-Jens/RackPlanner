import {
  LABEL_FIELDS,
  type Label,
  labelsFor,
  type NetworkIndex,
  roomsWithoutCode,
  unknownFields,
} from '@rackplanner/core';
import {
  A4,
  type Dossier,
  LABEL_SUBJECTS,
  type LabelRequest,
  type LabelSheet,
  type LabelSubject,
  zLabelRequest,
  zLabelSheet,
} from '@rackplanner/schema';
import { byName } from '@rackplanner/text';
import { type FormEvent, useId, useMemo, useState } from 'react';
import { pathOf } from '../api.ts';
import { LABEL_SHEETS, loadLabelPrefs, saveLabelPrefs, sheetName } from '../label-sheets.ts';
import { useStore, useTranslate } from '../store.ts';
import { Check, NumberField, Problem, SelectField, TextField } from '../ui.tsx';
import { useDownload } from './FilesTab.tsx';

const SIZES = [
  'columns',
  'rows',
  'widthMm',
  'heightMm',
  'leftMm',
  'topMm',
  'gapXMm',
  'gapYMm',
] as const satisfies (keyof LabelSheet)[];
type Sizes = { [K in keyof LabelSheet]: number | null };

/** Which labels, how they are written and on what they are printed. */
export function LabelsTab({ net, dossier }: { net: NetworkIndex; dossier: Dossier }) {
  const t = useTranslate();
  const language = useStore((s) => s.language);
  const { busy, problem, start } = useDownload();
  const [prefs, setPrefs] = useState(loadLabelPrefs);
  const [sizes, setSizes] = useState<Sizes>(prefs.sheet);
  const [subject, setSubject] = useState<LabelSubject>('cables');
  const [rackId, setRackId] = useState('');
  const [onlyPlanned, setOnlyPlanned] = useState(false);
  const [first, setFirst] = useState<number | null>(1);
  const [outlines, setOutlines] = useState(false);
  const [opensFor, setOpensFor] = useState<LabelRequest['opensFor']>('staff');

  const written = subject === 'cables' || subject === 'ports';
  const own = prefs.format.kind === 'pattern';
  const format = own ? { kind: 'pattern' as const, pattern: prefs.pattern } : prefs.format;
  const sheet = zLabelSheet.safeParse(sizes).data ?? null;
  const labels = useMemo(
    () => labelsFor(net, dossier, { subject, format, rackId: rackId || null, onlyPlanned }),
    [net, dossier, subject, format, rackId, onlyPlanned],
  );
  const unknown = written && own ? unknownFields(prefs.pattern) : [];
  const noCode = written && (!own || prefs.pattern.includes('{code}')) ? roomsWithoutCode(dossier) : [];
  const perSheet = sheet ? sheet.columns * sheet.rows : 1;
  const skip = Math.max(0, (first ?? 1) - 1) % perSheet;
  const request = zLabelRequest.safeParse({
    ...{ language, subject, format, sheet, skip, outlines, opensFor },
    ...{ rackId: rackId || null, onlyPlanned: written && onlyPlanned },
  });

  const print = (event: FormEvent) => {
    event.preventDefault();
    if (!request.success || !sheet) return;
    saveLabelPrefs({ ...prefs, sheet });
    void start(`${pathOf(dossier.drawing)}/labels`, request.data);
  };
  return (
    <div className="labels-page">
      <form className="form labels-form" onSubmit={print}>
        <SelectField
          label={t('labelsFor')}
          value={subject}
          options={LABEL_SUBJECTS.map((key) => [key, t(`label_${key}`)] as const)}
          onChange={setSubject}
        />
        <SelectField
          label={t('rack')}
          value={rackId}
          options={[
            ['', t('allRacks')],
            ...dossier.racks.toSorted(byName).map((r) => [r.id, r.name] as const),
          ]}
          onChange={setRackId}
        />
        {written && (
          <div className="field--wide stack">
            <SelectField
              label={t('labelFormat')}
              value={prefs.format.kind}
              options={[
                ['tia606', t('labelTia')],
                ['pattern', t('labelOwn')],
              ]}
              onChange={(kind) =>
                setPrefs({
                  ...prefs,
                  format: kind === 'tia606' ? { kind } : { kind, pattern: prefs.pattern },
                })
              }
            />
            {own && (
              <TextField
                label={t('labelPattern')}
                hint={t('labelFieldsHint', { fields: LABEL_FIELDS.map((f) => `{${f}}`).join(' ') })}
                value={prefs.pattern}
                required
                onChange={(pattern) => setPrefs({ ...prefs, pattern })}
              />
            )}
            {unknown.length > 0 && (
              <p className="issue issue--warning">
                {t('unknownLabelFields', { fields: unknown.map((f) => `{${f}}`).join(', ') })}
              </p>
            )}
            {noCode.length > 0 && (
              <p className="issue issue--warning">{t('roomsNoCode', { rooms: noCode.join(', ') })}</p>
            )}
            <Check label={t('labelToDo')} checked={onlyPlanned} onChange={setOnlyPlanned} />
          </div>
        )}
        {subject === 'racks' && (
          <SelectField
            label={t('qrOpens')}
            hint={t('qrHint')}
            wide
            value={opensFor}
            options={[
              ['staff', t('qrStaff')],
              ['customer', t('qrCustomer')],
            ]}
            onChange={setOpensFor}
          />
        )}
        <SelectField
          label={t('sheet')}
          value={sheetName(sizes)}
          options={[
            ...Object.entries(LABEL_SHEETS).map(
              ([name, s]) =>
                [name, `${name}: ${s.columns} × ${s.rows}, ${s.widthMm} × ${s.heightMm} mm`] as const,
            ),
            ['own', t('sheetOwn')],
          ]}
          onChange={(name) => setSizes(LABEL_SHEETS[name] ?? sizes)}
        />
        <NumberField
          label={t('startAt')}
          hint={t('startAtHint')}
          value={first}
          min={1}
          max={perSheet}
          step={1}
          required
          onChange={setFirst}
        />
        <details className="field--wide">
          <summary>{t('sheetSizes')}</summary>
          <div className="form">
            {SIZES.map((key) => {
              const count = key === 'columns' || key === 'rows';
              return (
                <NumberField
                  key={key}
                  label={t(`sheet_${key}`)}
                  unit={count ? undefined : 'mm'}
                  value={sizes[key]}
                  min={count ? 1 : 0}
                  max={count ? 60 : 297}
                  step={count ? 1 : 0.05}
                  onChange={(value) => setSizes({ ...sizes, [key]: value })}
                />
              );
            })}
          </div>
        </details>
        <div className="field--wide stack">
          <p className="hint">{t('sheetHint')}</p>
          <Check label={t('outlines')} checked={outlines} onChange={setOutlines} />
          <Problem>{!sheet && t('sheetTooLarge')}</Problem>
          <Problem>{problem && t(problem)}</Problem>
          <div className="actions">
            <button
              type="submit"
              className="primary"
              disabled={busy !== null || !request.success || labels.length === 0}
            >
              {t(busy ? 'making' : 'makeLabels')}
            </button>
          </div>
          <p className="hint">{t('printSize')}</p>
        </div>
      </form>
      <section className="labels-preview" aria-label={t('firstSheet')}>
        <p role="status">
          {labels.length === 0
            ? t('labelNone')
            : t('labelCount', {
                labels: labels.length,
                sheets: Math.ceil((skip + labels.length) / perSheet),
              })}
        </p>
        {sheet && labels.length > 0 && <SheetPreview sheet={sheet} labels={labels} skip={skip} />}
      </section>
    </div>
  );
}

const PADDING = 1.6;
/** About how wide a letter is for its height; the PDF measures it exactly. */
const LETTER = 0.56;

function SheetPreview(props: { sheet: LabelSheet; labels: readonly Label[]; skip: number }) {
  const { sheet, labels, skip } = props;
  const t = useTranslate();
  const id = useId();
  const { columns, rows, widthMm, heightMm, leftMm, topMm, gapXMm, gapYMm } = sheet;
  return (
    <svg className="sheet" viewBox={`0 0 ${A4.widthMm} ${A4.heightMm}`} role="img" aria-labelledby={id}>
      <title id={id}>{t('firstSheet')}</title>
      <rect width={A4.widthMm} height={A4.heightMm} className="sheet-paper" />
      {Array.from({ length: columns * rows }, (_, i) => {
        const x = leftMm + (i % columns) * (widthMm + gapXMm);
        const y = topMm + Math.floor(i / columns) * (heightMm + gapYMm);
        const label = labels[i - skip];
        return (
          <g key={`${x}|${y}`} transform={`translate(${x} ${y})`}>
            <rect
              width={widthMm}
              height={heightMm}
              rx={1.5}
              className={i < skip ? 'sheet-gone' : 'sheet-label'}
            />
            {label && <LabelText label={label} widthMm={widthMm} heightMm={heightMm} />}
          </g>
        );
      })}
    </svg>
  );
}

function LabelText({ label, widthMm, heightMm }: { label: Label; widthMm: number; heightMm: number }) {
  const { lines, rackId } = label;
  const code = Math.min(heightMm, widthMm / 2) - 2 * PADDING;
  const left = rackId ? PADDING + code + 2 : PADDING;
  const line = Math.min((heightMm - 2 * PADDING) / ((lines.length + 0.5) * 1.25), 3.6);
  const sizes = lines.map((text, i) =>
    Math.min(i === 0 ? line * 1.5 : line, (widthMm - left - PADDING) / (LETTER * Math.max(1, text.length))),
  );
  let y = (heightMm - sizes.reduce((sum, size) => sum + size * 1.25, 0)) / 2;
  return (
    <>
      {rackId && (
        <>
          <rect x={PADDING} y={(heightMm - code) / 2} width={code} height={code} className="sheet-code" />
          <text x={PADDING + code / 2} y={heightMm / 2 + 1} fontSize={3} textAnchor="middle">
            QR
          </text>
        </>
      )}
      {lines.map((text, i) => {
        const size = sizes[i] ?? line;
        y += size * 1.25;
        return (
          <text
            // biome-ignore lint/suspicious/noArrayIndexKey: two lines can be the same and never move
            key={i}
            x={left}
            y={y - size * 0.3}
            fontSize={size}
            fontWeight={i === 0 ? 700 : 400}
          >
            {text}
          </text>
        );
      })}
    </>
  );
}

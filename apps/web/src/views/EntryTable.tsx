import {
  countOn,
  dataPorts,
  Edit,
  EMPTY_ENTRY,
  ENTRY_COLUMNS,
  type EntryColumn,
  type EntryResult,
  type EntryRow,
  enterPatchPoints,
  matchHeader,
  type NetworkIndex,
  newCableStatus,
  parseTable,
} from '@rackplanner/core';
import { type CableKind, type CableStatus, type Dossier, ENDPOINT_KINDS } from '@rackplanner/schema';
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { countList, type MessageKey, NAMES, nameOf, optionsOf } from '../i18n.ts';
import { byName } from '../panels/PlacePanels.tsx';
import { guardLeaving } from '../router.ts';
import { newId, useStore, useTranslate } from '../store.ts';
import { SelectField } from '../ui.tsx';

/** More lines than this in one go would make one change that is too large to look over. */
const MAX_ROWS = 400;
const START = 12;
const COLUMN_NAMES: Record<EntryColumn, MessageKey> = {
  panel: 'column_panel',
  port: 'column_port',
  label: 'column_label',
  room: 'room',
  outlet: 'column_outlet',
  endpoint: 'endpoint',
  kind: 'kind',
  mac: 'mac',
  ip: 'ip',
  switch: 'column_switch',
  switchPort: 'column_switchPort',
};
/** Columns where the number goes up when a column is filled down; the others are repeated. */
const COUNTING: readonly EntryColumn[] = ['port', 'label', 'outlet', 'endpoint', 'ip', 'switchPort'];

const isEmpty = (row: EntryRow) => ENTRY_COLUMNS.every((c) => row[c].trim() === '');
const emptyRows = (n: number) => Array.from({ length: n }, () => EMPTY_ENTRY);

function resultText(
  result: EntryResult | undefined,
  t: ReturnType<typeof useTranslate>,
  language: 'nl' | 'en',
) {
  if (!result || result.status === 'empty') return '';
  const issues = result.issues.map((i) => t(`entry_${i.code}`)).join(' ');
  if (result.status === 'error') return issues;
  return [countList(result.added, language), issues].filter(Boolean).join('. ');
}

const Line = memo(function Line(props: {
  index: number;
  row: EntryRow;
  result: EntryResult | undefined;
  onChange: (index: number, column: EntryColumn, text: string) => void;
  onPaste: (index: number, column: EntryColumn, text: string) => boolean;
  onFocus: (index: number, column: EntryColumn) => void;
}) {
  const { index, row, result, onChange, onPaste, onFocus } = props;
  const t = useTranslate();
  const language = useStore((s) => s.language);
  return (
    <tr className={result?.status === 'error' ? 'is-wrong' : undefined}>
      <th scope="row">{index + 1}</th>
      {ENTRY_COLUMNS.map((column) => {
        const issue = result?.issues.find((i) => i.column === column);
        return (
          <td key={column}>
            <input
              value={row[column]}
              aria-label={`${t(COLUMN_NAMES[column])} ${index + 1}`}
              aria-invalid={issue?.severity === 'error' || undefined}
              title={issue && t(`entry_${issue.code}`)}
              list={column === 'kind' ? 'entry-kinds' : undefined}
              data-cell={`${index}|${column}`}
              autoComplete="off"
              maxLength={120}
              onChange={(e) => onChange(index, column, e.target.value)}
              onFocus={() => onFocus(index, column)}
              onPaste={(e) => {
                if (onPaste(index, column, e.clipboardData.getData('text/plain'))) e.preventDefault();
              }}
            />
          </td>
        );
      })}
      <td className="entry-result">{resultText(result, t, language)}</td>
    </tr>
  );
});

/** A table with one line for each patch point, to type in or to paste into from a spreadsheet. */
export function EntryTable({ net, dossier }: { net: NetworkIndex; dossier: Dossier }) {
  const t = useTranslate();
  const { language, edit, notify, rackId } = useStore();
  const [rows, setRows] = useState<readonly EntryRow[]>(() => emptyRows(START));
  const [kind, setKind] = useState<CableKind | 'auto'>('auto');
  const [status, setStatus] = useState<CableStatus>(newCableStatus(dossier.drawing));
  const body = useRef<HTMLTableSectionElement>(null);
  const cell = useRef<{ index: number; column: EntryColumn }>({ index: 0, column: 'panel' });

  const options = useMemo(
    () => ({ rackId, kind: kind === 'auto' ? null : kind, status }),
    [rackId, kind, status],
  );
  const calm = useDeferredValue(rows);
  const results = useMemo(
    () => enterPatchPoints(new Edit(dossier, net, newId), calm, options),
    [calm, dossier, net, options],
  );
  const typed = results.some((r) => r.status !== 'empty');
  const warning = t('entryUnsaved');
  useEffect(() => (typed ? guardLeaving(warning) : undefined), [typed, warning]);
  const good = results.filter((r) => r.status === 'ok').length;
  const wrong = results.filter((r) => r.status === 'error').length;

  const change = useCallback((index: number, column: EntryColumn, text: string) => {
    setRows((old) => {
      const next = old.map((row, i) => (i === index ? { ...row, [column]: text } : row));
      return index === old.length - 1 && text && old.length < MAX_ROWS ? [...next, EMPTY_ENTRY] : next;
    });
  }, []);
  const focus = useCallback((index: number, column: EntryColumn) => {
    cell.current = { index, column };
  }, []);

  /** Puts copied cells in the table. With a heading they go to the named columns, otherwise from here on. */
  const paste = useCallback(
    (index: number, column: EntryColumn, text: string): boolean => {
      const table = parseTable(text);
      const single = table.length <= 1 && (table[0]?.length ?? 0) <= 1;
      if (single) return false;
      const header = matchHeader(table[0] ?? []);
      const lines = header ? table.slice(1) : table;
      const from = ENTRY_COLUMNS.indexOf(column);
      const columns = header ?? (table[0] ?? []).map((_, i) => ENTRY_COLUMNS[from + i] ?? null);
      setRows((old) => {
        const next = [...old];
        for (const [i, line] of lines.slice(0, MAX_ROWS - index).entries()) {
          const cells = columns.flatMap((c, n) => (c ? [[c, (line[n] ?? '').slice(0, 120)] as const] : []));
          next[index + i] = { ...(next[index + i] ?? EMPTY_ENTRY), ...Object.fromEntries(cells) };
        }
        return next.length < MAX_ROWS && !isEmpty(next.at(-1) ?? EMPTY_ENTRY) ? [...next, EMPTY_ENTRY] : next;
      });
      const ignored = header
        ? (table[0] ?? []).filter((name, i) => name && !header[i])
        : (table[0] ?? []).slice(ENTRY_COLUMNS.length - from);
      if (index + lines.length > MAX_ROWS) notify('problem', t('entryTooLong', { n: MAX_ROWS }));
      else if (ignored.length > 0) notify('problem', t('entryIgnored', { names: ignored.join(', ') }));
      return true;
    },
    [notify, t],
  );

  /** Repeats the current cell to the last line that is in use, counting on where that makes sense. */
  const fillDown = () => {
    const { index, column } = cell.current;
    const last = rows.findLastIndex((row) => !isEmpty(row));
    const text = rows[index]?.[column] ?? '';
    if (!text || last <= index) return notify('problem', t('fillDownNothing'));
    setRows((old) =>
      old.map((row, i) =>
        i > index && i <= last
          ? { ...row, [column]: COUNTING.includes(column) ? countOn(text, i - index) : text }
          : row,
      ),
    );
  };

  const panels = dossier.devices
    .flatMap((device) => {
      const free = dataPorts(device, net.portsByOwner.get(device.id) ?? []).filter(
        ({ port, placed }) =>
          placed.face === 'front' && port.pairedPortId && !net.endByPort.has(port.pairedPortId),
      );
      return free.length > 0 ? [{ device, free }] : [];
    })
    .toSorted((a, b) => byName(a.device, b.device));
  const addPanel = (id: string) => {
    const panel = panels.find((p) => p.device.id === id);
    if (!panel) return;
    const lines = panel.free.map(({ port }) => ({
      ...EMPTY_ENTRY,
      panel: panel.device.name,
      port: port.name,
    }));
    setRows((old) => [...old.filter((row) => !isEmpty(row)), ...lines, EMPTY_ENTRY].slice(0, MAX_ROWS));
  };

  const save = () => {
    let outcome: EntryResult[] = [];
    const done = edit(
      (e) => {
        outcome = enterPatchPoints(e, rows, options);
      },
      t('entrySaved', { n: good }),
    );
    if (!done) return;
    const left = rows.filter((row, i) => outcome[i]?.status !== 'ok' && !isEmpty(row));
    setRows([...left, ...emptyRows(Math.max(1, START - left.length))]);
  };

  return (
    <div className="entry-page">
      <p className="hint">{t('entryIntro')}</p>
      <div className="entry-tools">
        <SelectField
          label={t('fillFromPanel')}
          value=""
          options={[
            ['', '–'],
            ...panels.map((p) => [p.device.id, `${p.device.name} (${p.free.length})`] as const),
          ]}
          onChange={addPanel}
        />
        <SelectField
          label={t('fixedCableKind')}
          value={kind}
          options={[
            ['auto', t('automatic')] as const,
            ...(['cat5e', 'cat6', 'cat6a', 'fiber-om3', 'fiber-om4', 'fiber-os2'] as const).map(
              (k) => [k, nameOf(NAMES.cableKind, k, language)] as const,
            ),
          ]}
          onChange={setKind}
        />
        <SelectField
          label={t('status')}
          value={status}
          options={optionsOf(NAMES.cableStatus, language)}
          onChange={setStatus}
        />
        <button type="button" onClick={fillDown}>
          {t('fillDown')}
        </button>
        <button
          type="button"
          onClick={() => {
            const heading = ENTRY_COLUMNS.map((c) => t(COLUMN_NAMES[c])).join('\t');
            navigator.clipboard.writeText(heading).then(
              () => notify('ok', t('headingCopied')),
              () => notify('problem', t('copyFailed')),
            );
          }}
        >
          {t('copyHeading')}
        </button>
        <button type="button" disabled={rows.every(isEmpty)} onClick={() => setRows(emptyRows(START))}>
          {t('clearTable')}
        </button>
        <button type="button" className="primary" disabled={good === 0} onClick={save}>
          {t('saveLines', { n: good })}
        </button>
      </div>
      {wrong > 0 && (
        <p className="issue" role="status">
          {t('linesWrong', { n: wrong })}
        </p>
      )}
      <datalist id="entry-kinds">
        {ENDPOINT_KINDS.map((k) => (
          <option key={k} value={nameOf(NAMES.endpointKind, k, language)} />
        ))}
      </datalist>
      <div className="entry-scroll">
        <table className="entry-table">
          <thead>
            <tr>
              <th scope="col">
                <span className="visually-hidden">{t('line')}</span>
              </th>
              {ENTRY_COLUMNS.map((column) => (
                <th key={column} scope="col">
                  {t(COLUMN_NAMES[column])}
                </th>
              ))}
              <th scope="col">{t('result')}</th>
            </tr>
          </thead>
          <tbody
            ref={body}
            onKeyDown={(e) => {
              // The arrow keys belong to the list of suggestions in the column with kinds.
              const arrows = cell.current.column !== 'kind';
              const down = e.key === 'Enter' || (arrows && e.key === 'ArrowDown');
              const up = arrows && e.key === 'ArrowUp';
              if (e.key === 'd' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                return fillDown();
              }
              if (!down && !up) return;
              const { index, column } = cell.current;
              const next = body.current?.querySelector<HTMLInputElement>(
                `[data-cell="${index + (down ? 1 : -1)}|${column}"]`,
              );
              if (!next) return;
              e.preventDefault();
              next.focus();
              next.select();
            }}
          >
            {rows.map((row, i) => (
              <Line
                // biome-ignore lint/suspicious/noArrayIndexKey: a line has no identity other than its place
                key={i}
                index={i}
                row={row}
                result={results[i]}
                onChange={change}
                onPaste={paste}
                onFocus={focus}
              />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

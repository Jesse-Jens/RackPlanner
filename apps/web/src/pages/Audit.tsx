import type { AuditEntry, Customer } from '@rackplanner/schema';
import { useCallback, useEffect, useState } from 'react';
import { api, request } from '../api.ts';
import { plainValue } from '../describe.ts';
import { auditActionName, auditObjectName, fieldName, type Language } from '../i18n.ts';
import { useStore, useTranslate } from '../store.ts';
import { Field, Page } from '../ui.tsx';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Only what differs, as "field: before → after". */
function changes({ before, after }: AuditEntry, language: Language): string[] {
  const [a, b] = [isRecord(before) ? before : {}, isRecord(after) ? after : {}];
  const hidden = /^(id|customerId|drawingId|originId)$|Id$/;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((key) => !hidden.test(key) && JSON.stringify(a[key]) !== JSON.stringify(b[key]))
    .map((key) =>
      before && after
        ? `${fieldName(key, language)}: ${plainValue(key, a[key], language)} → ${plainValue(key, b[key], language)}`
        : `${fieldName(key, language)}: ${plainValue(key, b[key] ?? a[key], language)}`,
    );
}

export function Audit() {
  const t = useTranslate();
  const language = useStore((s) => s.language);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customerId, setCustomerId] = useState('');
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [more, setMore] = useState(false);

  const load = useCallback(async (customer: string, before?: string) => {
    const query = new URLSearchParams({
      ...(customer && { customerId: customer }),
      ...(before && { before }),
    });
    const result = await request<AuditEntry[]>('GET', `/audit?${query}`);
    if (!result.ok) return;
    setEntries((old) => (before ? [...old, ...result.data] : result.data));
    setMore(result.data.length === 100);
  }, []);
  useEffect(() => {
    void load(customerId);
  }, [load, customerId]);
  useEffect(() => {
    void api.customers().then((r) => r.ok && setCustomers(r.data));
  }, []);

  return (
    <Page
      title={t('auditLog')}
      intro={t('auditIntro')}
      actions={
        <Field label={t('customer')}>
          <select value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
            <option value="">{t('all')}</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
      }
    >
      <table className="list">
        <thead>
          <tr>
            <th scope="col">{t('when')}</th>
            <th scope="col">{t('who')}</th>
            <th scope="col">{t('what')}</th>
            <th scope="col">{t('customer')}</th>
            <th scope="col">{t('details')}</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => (
            <tr key={entry.id}>
              <td className="nowrap">{new Date(entry.at).toLocaleString(language)}</td>
              <td>{entry.actorName || '–'}</td>
              <td>
                {auditObjectName(entry.objectType, language)} {auditActionName(entry.action, language)}
              </td>
              <td>{entry.customerName ?? '–'}</td>
              <td className="audit-changes">
                {changes(entry, language).map((line) => (
                  <span key={line}>{line}</span>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {entries.length === 0 && <p className="empty-state">{t('auditEmpty')}</p>}
      {more && (
        <button type="button" onClick={() => void load(customerId, entries.at(-1)?.id)}>
          {t('showOlder')}
        </button>
      )}
    </Page>
  );
}

import {
  FINDING_SEVERITIES,
  type Finding,
  type JudgedFinding,
  listUnknowns,
  type NetworkIndex,
  type Place,
  type SolvedFinding,
  UNKNOWN_KINDS,
} from '@rackplanner/core';
import type { Dossier } from '@rackplanner/schema';
import { useEffect, useMemo, useState } from 'react';
import { request } from '../api.ts';
import { findingsOf, findingText } from '../findings.ts';
import { NAMES, nameOf } from '../i18n.ts';
import { byName } from '../panels/PlacePanels.tsx';
import { navigate, useQuery } from '../router.ts';
import { useRole, useSession } from '../session.ts';
import { useStore, useTranslate } from '../store.ts';
import { EditForm, Link, NoteField, SelectField } from '../ui.tsx';
import { checksUrl, openPortTable } from '../workspace/view.ts';

const TABS = ['findings', 'unknowns'] as const;

export function ChecksView({ net, dossier }: { net: NetworkIndex; dossier: Dossier }) {
  const t = useTranslate();
  const query = new URLSearchParams(useQuery());
  const tab = TABS.find((name) => name === query.get('tab')) ?? 'findings';
  const rackId = net.racks.has(query.get('only') ?? '') ? (query.get('only') as string) : '';
  const rackChoice = dossier.racks.length > 1 && (
    <SelectField
      label={t('rack')}
      value={rackId}
      options={[['', t('allRacks')], ...dossier.racks.toSorted(byName).map((r) => [r.id, r.name] as const)]}
      onChange={(id) => navigate(checksUrl(tab, id), { replace: true })}
    />
  );
  return (
    <>
      <nav className="pane-bar tabs" aria-label={t('checks')}>
        {TABS.map((name) => (
          <Link key={name} to={checksUrl(name, rackId)} current={tab === name}>
            {t(name === 'findings' ? 'findings' : 'toFindOut')}
          </Link>
        ))}
      </nav>
      <div className="checks-page">
        {tab === 'findings' ? (
          <Findings net={net} dossier={dossier} rackId={rackId} rackChoice={rackChoice} />
        ) : (
          <Unknowns net={net} dossier={dossier} rackId={rackId} rackChoice={rackChoice} />
        )}
      </div>
    </>
  );
}

/** Buttons that select what they name, so the panel shows it. A long list starts short. */
function Places({ places, short = 8 }: { places: readonly Place[]; short?: number }) {
  const t = useTranslate();
  const select = useStore((s) => s.select);
  const [all, setAll] = useState(false);
  const shown = all ? places : places.slice(0, short);
  return (
    <ul className="chips">
      {shown.map(({ kind, id, name }) => (
        <li key={`${kind}|${id}`}>
          <button type="button" className="place" onClick={() => select({ kind, id })}>
            {name}
          </button>
        </li>
      ))}
      {places.length > shown.length && (
        <li>
          <button type="button" className="place" onClick={() => setAll(true)}>
            {t('moreCount', { n: places.length - shown.length })}
          </button>
        </li>
      )}
    </ul>
  );
}

/** Findings that are solved in the settings of the ports they name. */
const ABOUT_SETTINGS: ReadonlySet<Finding['code']> = new Set([
  'unused_on',
  'unused_unknown',
  'trunk_all',
  'trunk_allowed_unknown',
  'no_dot1x',
  'dot1x_unknown',
  'settings_unknown',
  'management_outlet',
  'management_workplace',
  'exposed_device',
  'poe_off',
]);

function FindingItem(props: {
  net: NetworkIndex;
  finding: Finding & Partial<Pick<JudgedFinding, 'acceptance'>>;
  currentKeys: ReadonlySet<string>;
  /** Set when it was solved. */
  solved?: SolvedFinding;
}) {
  const { net, finding, currentKeys, solved } = props;
  const t = useTranslate();
  const { canEdit } = useRole();
  const user = useSession((s) => s.info?.user?.name) ?? '';
  const { language, edit } = useStore();
  const [accepting, setAccepting] = useState(false);
  const { title, advice } = findingText(finding, t, language);
  const { severity, acceptance } = finding;
  const date = (at: string) => new Date(at).toLocaleDateString(language);
  const portIds = finding.places.flatMap((p) => (p.kind === 'port' ? [p.id] : []));
  const deviceId = net.ports.get(portIds[0] ?? '')?.deviceId;
  return (
    <li className={`finding finding--${severity}`}>
      <p className="finding-head">
        {solved && (
          <span className={`verdict verdict--${severity}`}>{nameOf(NAMES.severity, severity, language)}</span>
        )}
        <strong>{title}</strong>
      </p>
      {!solved && <p>{advice}</p>}
      {acceptance && (
        <p className="hint">
          {t('acceptedLine', {
            name: acceptance.acceptedBy,
            date: date(acceptance.acceptedAt),
            reason: acceptance.reason,
          })}
        </p>
      )}
      {solved && <p className="hint">{t('solvedLine', { name: solved.solvedBy, date: date(solved.at) })}</p>}
      {!solved && <Places places={finding.places} />}
      {canEdit && !solved && !accepting && (
        <div className="actions">
          {deviceId && ABOUT_SETTINGS.has(finding.code) && (
            <button type="button" onClick={() => openPortTable(deviceId, portIds)}>
              {t('configurePorts')}
            </button>
          )}
          {acceptance ? (
            <button type="button" onClick={() => edit((e) => e.reopen(acceptance.id), t('reopened'))}>
              {t('reopen')}
            </button>
          ) : (
            <button type="button" onClick={() => setAccepting(true)}>
              {t('accept')}
            </button>
          )}
        </div>
      )}
      {accepting && (
        <EditForm
          initial={{ reason: '' }}
          saveLabel={t('acceptSave')}
          save={({ reason }) =>
            reason.trim() !== '' &&
            edit((e) => e.accept(finding.key, reason.trim(), user, currentKeys), t('accepted'))
          }
          onClose={() => setAccepting(false)}
        >
          {(value, set) => (
            <NoteField
              label={t('acceptReason')}
              hint={t('acceptHint')}
              maxLength={1000}
              value={value.reason}
              onChange={(reason) => set({ reason })}
            />
          )}
        </EditForm>
      )}
    </li>
  );
}

interface PartProps {
  net: NetworkIndex;
  dossier: Dossier;
  /** Empty for the whole customer. */
  rackId: string;
  rackChoice: React.ReactNode;
}

function Findings({ net, dossier, rackId, rackChoice }: PartProps) {
  const t = useTranslate();
  const language = useStore((s) => s.language);
  const [status, setStatus] = useState<'open' | 'accepted' | 'solved'>('open');
  const [group, setGroup] = useState<'all' | Finding['group']>('all');
  const all = findingsOf(net, dossier);
  const currentKeys = useMemo(() => new Set(all.map((f) => f.key)), [all]);
  const solved = useSolved(status === 'solved');
  const inScope = (f: Finding) =>
    (group === 'all' || f.group === group) && (!rackId || f.rackIds.includes(rackId));
  const here = all.filter(inScope);
  const open = here.filter((f) => !f.acceptance);
  const accepted = here.filter((f) => f.acceptance);
  const shown = status === 'open' ? open : accepted;
  const unchecked = open.filter((f) => f.severity === 'unverifiable').length;
  const solvedHere = solved.filter((s) => inScope(s.finding));
  return (
    <>
      <div className="entry-tools">
        <SelectField
          label={t('status')}
          value={status}
          options={[
            ['open', `${t('statusOpen')} (${open.length})`],
            ['accepted', `${t('statusAccepted')} (${accepted.length})`],
            ['solved', t('statusSolved')],
          ]}
          onChange={setStatus}
        />
        <SelectField
          label={t('group')}
          value={group}
          options={[
            ['all', t('groupAll')],
            ['technical', t('groupTechnical')],
            ['security', t('groupSecurity')],
          ]}
          onChange={setGroup}
        />
        {rackChoice}
      </div>
      <p className="hint">
        {t(status === 'solved' ? 'solvedHint' : 'findingsBasis')}
        {status === 'open' &&
          unchecked > 0 &&
          ` ${unchecked === 1 ? t('uncheckedOne') : t('uncheckedCount', { n: unchecked })}`}
      </p>
      {status === 'solved' ? (
        solvedHere.length === 0 ? (
          <p>{t('solvedNone')}</p>
        ) : (
          <ul className="findings">
            {solvedHere.map((s) => (
              <FindingItem key={s.id} net={net} finding={s.finding} solved={s} currentKeys={currentKeys} />
            ))}
          </ul>
        )
      ) : (
        FINDING_SEVERITIES.map((severity) => {
          const own = shown.filter((f) => f.severity === severity);
          if (own.length === 0) return null;
          const id = `severity-${severity}`;
          return (
            <section key={severity} aria-labelledby={id}>
              <h3 id={id}>
                {nameOf(NAMES.severity, severity, language)} ({own.length})
              </h3>
              <ul className="findings">
                {own.map((f) => (
                  <FindingItem key={f.key} net={net} finding={f} currentKeys={currentKeys} />
                ))}
              </ul>
            </section>
          );
        })
      )}
      {status !== 'solved' && shown.length === 0 && (
        <p>{t(all.length === 0 ? 'findingsNone' : 'findingsNoneHere')}</p>
      )}
    </>
  );
}

/** What was solved is kept by the server, so it is fetched when it is shown and again after each change. */
function useSolved(wanted: boolean): SolvedFinding[] {
  const [list, setList] = useState<SolvedFinding[]>([]);
  const customerId = useStore((s) => s.dossier?.customer.id);
  const drawingId = useStore((s) => s.dossier?.drawing.id);
  const saved = useStore((s) => (s.sync === 'saved' ? s.dossier : null));
  useEffect(() => {
    if (!wanted || !saved) return;
    let current = true;
    void request<SolvedFinding[]>('GET', `/customers/${customerId}/drawings/${drawingId}/solved`).then(
      (result) => current && result.ok && setList(result.data),
    );
    return () => {
      current = false;
    };
  }, [wanted, saved, customerId, drawingId]);
  return list;
}

function Unknowns({ net, dossier, rackId, rackChoice }: PartProps) {
  const t = useTranslate();
  const language = useStore((s) => s.language);
  const all = useMemo(() => listUnknowns(net, dossier), [net, dossier]);
  const byKind = Map.groupBy(
    all.filter((u) => !rackId || u.rackIds.includes(rackId)),
    (u) => u.kind,
  );
  return (
    <>
      <div className="entry-tools">{rackChoice}</div>
      <p className="hint">{t('unknownsIntro')}</p>
      {byKind.size === 0 && <p>{t('unknownsNone')}</p>}
      {UNKNOWN_KINDS.map((kind) => {
        const own = byKind.get(kind);
        if (!own) return null;
        const id = `unknown-${kind}`;
        return (
          <section key={kind} aria-labelledby={id}>
            <h3 id={id}>
              {nameOf(NAMES.unknown, kind, language)} ({own.length})
            </h3>
            <Places places={own.map((u) => u.place)} short={24} />
          </section>
        );
      })}
    </>
  );
}

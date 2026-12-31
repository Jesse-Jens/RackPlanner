import {
  COMPARED_TYPES,
  type Comparison,
  type DifferenceStatus,
  type ObjectDifference,
} from '@rackplanner/core';
import type { Face } from '@rackplanner/schema';
import { useMemo, useState } from 'react';
import { collator } from '../describe.ts';
import { differenceText, sortedDifferences } from '../differences.ts';
import { NAMES, nameOf } from '../i18n.ts';
import { navigate } from '../router.ts';
import { CompareScene } from '../scene/CompareScene.tsx';
import { spotOf } from '../scene/compare.ts';
import type { Pick } from '../scene/picking.ts';
import { type Highlight, type Selection, useStore, useTranslate } from '../store.ts';
import { SelectField } from '../ui.tsx';
import { openRack, viewUrl } from '../workspace/view.ts';
import type { Review } from './CarryOutDialog.tsx';
import { countsOf, StatusMark } from './StatusMark.tsx';

/** A long list starts with this many lines per kind. */
const SHORT = 15;

interface Look {
  version: 'before' | 'after';
  rackId: string;
  camera: { side: Face; items: Highlight | null };
}

/** The differences between the current drawing and a design, in a list and in 3D. */
export function Changes({ plan }: { plan: Comparison }) {
  const t = useTranslate();
  const [status, setStatus] = useState<DifferenceStatus | null>(null);
  const [chosenId, setChosen] = useState<string | null>(null);
  const shown = useMemo(
    () => (status ? plan.differences.filter((d) => d.status === status) : plan.differences),
    [plan, status],
  );
  const chosen = shown.find((d) => d.id === chosenId) ?? null;
  const racks = useMemo(() => racksOf(plan), [plan]);
  const [look, setLook] = useState<Look>(() => ({
    version: 'after',
    rackId: racks.toSorted((a, b) => b.count - a.count)[0]?.id ?? '',
    camera: { side: 'front', items: null },
  }));
  if (plan.differences.length === 0) {
    return (
      <div className="checks-page">
        <p>{t('noDifferences')}</p>
      </div>
    );
  }

  /** Shows it in the version where it is. Choosing the same again shows everything. */
  const choose = (difference: ObjectDifference | null) => {
    if (!difference || difference.id === chosenId) {
      setChosen(null);
      return setLook({ ...look, camera: { side: look.camera.side, items: null } });
    }
    setChosen(difference.id);
    const only = difference.status === 'added' ? 'after' : difference.status === 'removed' ? 'before' : null;
    const version = only ?? look.version;
    const spot = spotOf(plan[version].net, difference);
    if (spot) setLook({ version, rackId: spot.rackId, camera: spot });
  };
  const pick = (hit: Pick | null) => {
    const { net } = plan[look.version];
    const ids = [hit?.id, net.ports.get(hit?.id ?? '')?.deviceId, net.endByPort.get(hit?.id ?? '')?.cableId];
    const found = shown.find((d) => ids.includes(d.id));
    if (found && found.id !== chosenId) choose(found);
  };
  const version = (which: Look['version']) => {
    const { net } = plan[which];
    const spot = chosen && spotOf(net, chosen);
    const camera = spot ?? { side: look.camera.side, items: null };
    setLook({ version: which, rackId: spot?.rackId ?? look.rackId, camera });
  };
  const flip = () => {
    const side = look.camera.side === 'front' ? 'rear' : 'front';
    setLook({ ...look, camera: { side, items: null } });
  };
  return (
    <div className="compare">
      <section className="compare-list" aria-label={t('differences')}>
        <div className="actions" role="group" aria-label={t('filterByStatus')}>
          <button type="button" aria-pressed={status === null} onClick={() => setStatus(null)}>
            {t('all')} ({plan.differences.length})
          </button>
          {countsOf(plan.differences).map(([key, n]) => (
            <button
              key={key}
              type="button"
              aria-pressed={status === key}
              disabled={n === 0}
              onClick={() => setStatus(status === key ? null : key)}
            >
              <StatusMark status={key} count={n} />
            </button>
          ))}
        </div>
        {COMPARED_TYPES.map((type) => {
          const own = shown.filter((d) => d.type === type);
          return own.length > 0 && <Group key={type} plan={plan} own={own} chosen={chosen} choose={choose} />;
        })}
      </section>
      <section className="pane pane--scene compare-scene" aria-label={t('view3d')}>
        <div className="pane-bar">
          <div className="segments" role="group" aria-label={t('situation')}>
            {(['before', 'after'] as const).map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={look.version === key}
                onClick={() => version(key)}
              >
                {t(key === 'before' ? 'situationNow' : 'situationNew')}
              </button>
            ))}
          </div>
          {racks.length > 1 && (
            <SelectField
              label={t('rack')}
              value={look.rackId}
              options={racks.map((r) => [r.id, `${r.name} (${r.count})`] as const)}
              onChange={(rackId) => {
                setChosen(null);
                const spot = spotOf(plan[look.version].net, { type: 'racks', id: rackId });
                const camera = { side: look.camera.side, items: spot?.items ?? null };
                setLook({ ...look, rackId, camera });
              }}
            />
          )}
          <button type="button" aria-keyshortcuts="F" onClick={flip}>
            {t('flip')}
          </button>
          <button
            type="button"
            aria-keyshortcuts="H"
            onClick={() => setLook({ ...look, camera: { side: look.camera.side, items: null } })}
          >
            {t('wholeRow')}
          </button>
          <span className="side-name" aria-live="polite">
            {t(look.camera.side)}
          </span>
        </div>
        <CompareScene
          net={plan[look.version].net}
          rackId={look.rackId}
          differences={shown}
          chosen={chosen}
          look={look.camera}
          onPick={pick}
        />
        <p className="hint scene-hint">{t(look.version === 'after' ? 'sceneNewHint' : 'sceneNowHint')}</p>
      </section>
    </div>
  );
}

/** All racks of both versions, with the number of differences that can be seen there. */
function racksOf({ before, after, differences }: Comparison) {
  const counts = new Map<string, number>();
  for (const d of differences) {
    const ids = new Set([before, after].map(({ net }) => spotOf(net, d)?.rackId));
    for (const id of ids) if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const racks = new Map([...before.net.racks, ...after.net.racks]);
  return [...racks.values()]
    .map(({ id, name }) => ({ id, name, count: counts.get(id) ?? 0 }))
    .toSorted((a, b) => collator.compare(a.name, b.name));
}

function Group(props: {
  plan: Comparison;
  own: readonly ObjectDifference[];
  chosen: ObjectDifference | null;
  choose: (difference: ObjectDifference) => void;
}) {
  const { plan, own, chosen, choose } = props;
  const t = useTranslate();
  const language = useStore((s) => s.language);
  const [all, setAll] = useState(false);
  const sorted = useMemo(() => sortedDifferences(plan, own), [plan, own]);
  const type = own[0]?.type ?? 'devices';
  const list = all ? sorted : sorted.filter((d, i) => i < SHORT || (chosen !== null && d.id === chosen.id));
  return (
    <section aria-labelledby={`changes-${type}`}>
      <h3 id={`changes-${type}`}>
        {nameOf(NAMES.compared, type, language)} ({own.length})
      </h3>
      <ul className="change-list">
        {list.map((d) => {
          const { name, lines } = differenceText(plan, d, t, language);
          const active = d.id === chosen?.id;
          return (
            <li key={d.id}>
              <button type="button" className="change" aria-pressed={active} onClick={() => choose(d)}>
                <span className="change-head">
                  <strong>{name}</strong> <StatusMark status={d.status} />
                </span>
                {lines.map((line) => (
                  <span key={line}>{line}</span>
                ))}
              </button>
              {active && <Chosen plan={plan} difference={d} />}
            </li>
          );
        })}
      </ul>
      {sorted.length > list.length && (
        <button type="button" onClick={() => setAll(true)}>
          {t('moreCount', { n: sorted.length - list.length })}
        </button>
      )}
    </section>
  );
}

const SELECTABLE = {
  devices: 'device',
  cables: 'cable',
  ports: 'port',
  endpoints: 'endpoint',
  vlans: 'vlan',
  racks: 'rack',
} as const satisfies Partial<Record<ObjectDifference['type'], Selection['kind']>>;

/** The way from a difference to the design itself, where it can be changed. */
function Chosen({ plan, difference }: { plan: Comparison; difference: ObjectDifference }) {
  const t = useTranslate();
  const { type, id, status } = difference;
  const { net, idOf } = plan.after;
  const kind = type in SELECTABLE ? SELECTABLE[type as keyof typeof SELECTABLE] : null;
  const inScene = spotOf(plan[status === 'removed' ? 'before' : 'after'].net, difference);
  const own = (key: string) => idOf.get(key) ?? key;
  const open = () => {
    if (!kind) return;
    useStore.getState().select({ kind, id: own(id) });
    const rackId = spotOf(net, difference)?.rackId;
    if (rackId) openRack(own(rackId), { view: 'selection' });
    else navigate(viewUrl(kind === 'endpoint' ? 'endpoints' : kind === 'vlan' ? 'vlans' : 'cables'));
  };
  return (
    <div className="actions change-more">
      {!inScene && <small>{t('notIn3d')}</small>}
      {kind && status !== 'removed' && (
        <button type="button" onClick={open}>
          {t('openInDesign')}
        </button>
      )}
    </div>
  );
}

/** Somebody changed the current drawing after the design was made. Shown, never merged. */
export function MissedChanges({ review }: { review: Review }) {
  const t = useTranslate();
  const { since, missed } = review;
  if (!since) return null;
  return (
    <div className="issue missed">
      <p>
        {missed.length === 0
          ? t('sinceAllIn')
          : missed.length === 1
            ? t('missedOne')
            : t('missedCount', { n: missed.length })}
      </p>
      {missed.length > 0 && (
        <details>
          <summary>{t('missedShow')}</summary>
          <MissedList review={review} />
        </details>
      )}
    </div>
  );
}

export function MissedList({ review: { since, missed } }: { review: Review }) {
  const t = useTranslate();
  const language = useStore((s) => s.language);
  if (!since) return null;
  return (
    <ul className="differences">
      {sortedDifferences(since, missed).map((d) => {
        const { name, lines } = differenceText(since, d, t, language);
        return (
          <li key={d.id}>
            <strong>{name}</strong> <StatusMark status={d.status} />
            {lines.map((line) => (
              <div key={line}>{line}</div>
            ))}
          </li>
        );
      })}
    </ul>
  );
}

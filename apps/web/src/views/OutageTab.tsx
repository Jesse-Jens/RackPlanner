import {
  type Loss,
  type NetworkIndex,
  NO_FILTER,
  type OutageCause,
  outageBasis,
  outageOf,
  type Place,
  powerNodes,
  weakPoints,
} from '@rackplanner/core';
import type { Dossier } from '@rackplanner/schema';
import { cableText, causeKind, causeName, collator, countList } from '@rackplanner/text';
import { useEffect, useMemo, useRef, useState } from 'react';
import { navigate, useQuery } from '../router.ts';
import { useStore, useTranslate } from '../store.ts';
import { Field, SelectField } from '../ui.tsx';
import { causeFrom, openRack, outageUrl } from '../workspace/view.ts';
import { DeviceSelect } from './DeviceSelect.tsx';
import { Places } from './Places.tsx';
import { Row } from './Tables.tsx';

type Kind = OutageCause['kind'];

export function OutageTab({ net, dossier }: { net: NetworkIndex; dossier: Dossier }) {
  const t = useTranslate();
  const cause = causeFrom(useQuery(), net);
  const basis = useMemo(() => outageBasis(net), [net]);
  const choose = (next: OutageCause | null) => navigate(outageUrl(next), { replace: true });
  return (
    <>
      <p className="hint">{t('outageBasis')}</p>
      {basis.gateways === 0 && <p className="issue issue--warning">{t('noGatewayRecorded')}</p>}
      {basis.withoutPower.length > 0 && (
        <div className="stack">
          <p className="hint">{t('countsAsOn', { n: basis.withoutPower.length })}</p>
          <Places places={basis.withoutPower.map((id) => ({ kind: 'device', id, name: nameIn(net, id) }))} />
        </div>
      )}
      <CauseChoice key={cause?.kind ?? ''} net={net} dossier={dossier} cause={cause} choose={choose} />
      {cause && <Result net={net} cause={cause} />}
      <WeakPoints net={net} cause={cause} choose={choose} />
    </>
  );
}

const nameIn = (net: NetworkIndex, id: string) =>
  net.devices.get(id)?.name ?? net.endpoints.get(id)?.name ?? '?';

function CauseChoice(props: {
  net: NetworkIndex;
  dossier: Dossier;
  cause: OutageCause | null;
  choose: (cause: OutageCause | null) => void;
}) {
  const { net, dossier, cause, choose } = props;
  const t = useTranslate();
  const [kind, setKind] = useState<Kind>(cause?.kind ?? 'device');
  const id = cause?.kind === kind ? cause.id : '';
  const mains = useMemo(() => {
    const ids = [...powerNodes(net).values()].flatMap((n) =>
      n.feeds.flatMap(({ source }) => (source.kind === 'mains' ? source.id : [])),
    );
    return [...new Set(ids)].map((one) => [one, nameIn(net, one)] as const).toSorted(byText);
  }, [net]);
  const cables = useMemo(
    () => dossier.cables.map((c) => [c.id, cableText(net, c.id)] as const).toSorted(byText),
    [net, dossier.cables],
  );
  return (
    <div className="entry-tools">
      <SelectField<Kind>
        label={t('whatFails')}
        value={kind}
        options={[
          ['device', t('device')],
          ['cable', t('cable')],
          ['endpoint', t('mainsGroup')],
        ]}
        onChange={setKind}
      />
      {kind === 'device' && (
        <DeviceSelect
          net={net}
          dossier={dossier}
          label={t('device')}
          value={id}
          include={(d) => net.portsByOwner.has(d.id)}
          onChange={(next) => choose(next ? { kind, id: next } : null)}
        />
      )}
      {kind === 'cable' && <CableChoice key={id} cables={cables} id={id} choose={choose} />}
      {kind === 'endpoint' && (
        <SelectField
          label={t('mainsGroup')}
          value={id}
          options={[['', '–'], ...mains]}
          onChange={(next) => choose(next ? { kind, id: next } : null)}
        />
      )}
    </div>
  );
}

const byText = (a: readonly [string, string], b: readonly [string, string]) => collator.compare(a[1], b[1]);

/** There can be more than a thousand cables, so this is a text field with suggestions. */
function CableChoice(props: {
  cables: readonly (readonly [id: string, text: string])[];
  id: string;
  choose: (cause: OutageCause | null) => void;
}) {
  const { cables, id, choose } = props;
  const t = useTranslate();
  const [text, setText] = useState(cables.find(([one]) => one === id)?.[1] ?? '');
  return (
    <>
      <Field label={t('cable')} hint={t('cableChoiceHint')}>
        <input
          list="outage-cables"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            const found = cables.find(([, name]) => name === event.target.value);
            if (found) choose({ kind: 'cable', id: found[0] });
          }}
        />
      </Field>
      <datalist id="outage-cables">
        {cables.map(([one, name]) => (
          <option key={one} value={name} />
        ))}
      </datalist>
    </>
  );
}

function Result({ net, cause }: { net: NetworkIndex; cause: OutageCause }) {
  const t = useTranslate();
  const { language, setFilter } = useStore();
  const section = useRef<HTMLElement>(null);
  // The list of weak points is long; what was chosen there is answered up here.
  // biome-ignore lint/correctness/useExhaustiveDependencies: scrolls again for every other cause
  useEffect(() => {
    section.current?.scrollIntoView({ block: 'nearest' });
  }, [cause.kind, cause.id]);
  const losses = useMemo(() => outageOf(net, cause), [net, cause]);
  const name = causeName(net, cause);
  const of = (kind: Loss['kind']) => losses.filter((l) => l.kind === kind).length;
  const groups = [
    [t('lostBoth'), losses.filter((l) => l.power && l.gateway)],
    [t('lostPower'), losses.filter((l) => l.power && !l.gateway)],
    [t('lostGateway'), losses.filter((l) => !l.power && l.gateway)],
  ] as const;
  const show = () => {
    setFilter({ ...NO_FILTER, outage: cause });
    useStore.getState().select(null);
    openRack(rackOfCause(net, cause));
  };
  return (
    <section ref={section} className="outage" aria-labelledby="outage-result">
      <h3 id="outage-result">{t('outageOf', { name })}</h3>
      <p role="status">
        {losses.length === 0
          ? t('nothingLost')
          : t('lostCount', {
              what: countList({ device: of('device'), endpoint: of('endpoint') }, language) ?? '',
            })}
      </p>
      {groups.map(([title, own]) => {
        if (own.length === 0) return null;
        const places = own.map((l): Place => ({ kind: l.kind, id: l.id, name: nameIn(net, l.id) }));
        return (
          <div key={title} className="stack">
            <h4>
              {title} ({own.length})
            </h4>
            <Places places={places} short={24} />
          </div>
        );
      })}
      <div className="actions">
        <button type="button" onClick={show}>
          {t('showInRack')}
        </button>
      </div>
    </section>
  );
}

function rackOfCause(net: NetworkIndex, { kind, id }: OutageCause): string | null {
  const ports =
    kind === 'cable'
      ? (net.endsByCable.get(id) ?? []).map((e) => net.ports.get(e.portId ?? ''))
      : (net.portsByOwner.get(id) ?? []).flatMap((p) => {
          const cable = net.endByPort.get(p.id)?.cableId;
          return (net.endsByCable.get(cable ?? '') ?? []).map((e) => net.ports.get(e.portId ?? ''));
        });
  if (kind === 'device') return net.devices.get(id)?.rackId ?? null;
  return ports.flatMap((p) => net.devices.get(p?.deviceId ?? '')?.rackId ?? [])[0] ?? null;
}

const SHOWN = 50;

function WeakPoints(props: {
  net: NetworkIndex;
  cause: OutageCause | null;
  choose: (cause: OutageCause) => void;
}) {
  const { net, cause, choose } = props;
  const t = useTranslate();
  const language = useStore((s) => s.language);
  const [kind, setKind] = useState<'all' | Kind>('all');
  const [all, setAll] = useState(false);
  const points = useMemo(() => weakPoints(net), [net]);
  const wanted = points.filter((p) => kind === 'all' || p.cause.kind === kind);
  const shown = all ? wanted : wanted.slice(0, SHOWN);
  return (
    <section aria-labelledby="weak-points">
      <h3 id="weak-points">
        {t('weakPoints')} ({wanted.length})
      </h3>
      <p className="hint">{t('weakPointsHint')}</p>
      <div className="entry-tools">
        <SelectField
          label={t('kind')}
          value={kind}
          options={[
            ['all', t('groupAll')],
            ['device', t('devices')],
            ['cable', t('cables')],
            ['endpoint', t('mainsGroups')],
          ]}
          onChange={setKind}
        />
      </div>
      {wanted.length === 0 ? (
        <p>{t('noWeakPoints')}</p>
      ) : (
        <div className="table-box">
          <table>
            <thead>
              <tr>
                <th scope="col">{t('whatFails')}</th>
                <th scope="col">{t('kind')}</th>
                <th scope="col">{t('devices')}</th>
                <th scope="col">{t('endpoints')}</th>
                <th scope="col">{t('internet')}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((point) => (
                <Row
                  key={point.cause.id}
                  label={causeName(net, point.cause)}
                  active={cause?.id === point.cause.id}
                  onSelect={() => choose(point.cause)}
                >
                  <td>{causeKind(net, point.cause, language)}</td>
                  <td>{point.devices}</td>
                  <td>{point.endpoints}</td>
                  <td>{point.provider ? t('goesDown') : '–'}</td>
                </Row>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {wanted.length > shown.length && (
        <button type="button" onClick={() => setAll(true)}>
          {t('moreCount', { n: wanted.length - shown.length })}
        </button>
      )}
    </section>
  );
}

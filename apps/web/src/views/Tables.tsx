import { useMemo, useState } from 'react';
import { collator, portLabel, roomName } from '../describe.ts';
import { formatLength, NAMES, nameOf } from '../i18n.ts';
import { EndpointFields } from '../panels/PathPanels.tsx';
import { useCanEdit, useShows, useStore, useTranslate } from '../store.ts';
import { Check, Dialog, EditForm, NumberField } from '../ui.tsx';
import { FilterBar } from './FilterBar.tsx';

export function Row(props: {
  active: boolean;
  onSelect: () => void;
  label: string;
  color?: string;
  children: React.ReactNode;
}) {
  const { active, onSelect, label, color, children } = props;
  return (
    <tr className={active ? 'is-active' : undefined} onClick={onSelect}>
      <td>
        {color && <span className="swatch" style={{ background: color }} />}
        <button type="button" className="row-button" aria-pressed={active}>
          {label}
        </button>
      </td>
      {children}
    </tr>
  );
}

const matches = (query: string, ...texts: (string | null | undefined)[]) =>
  query.trim() === '' || texts.some((text) => text?.toLowerCase().includes(query.trim().toLowerCase()));

function FilterInput({ value, onChange }: { value: string; onChange: (text: string) => void }) {
  const t = useTranslate();
  return (
    <input
      type="search"
      className="filter"
      value={value}
      placeholder={t('filter')}
      aria-label={t('filter')}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

export function CableTable() {
  const t = useTranslate();
  const { net, dossier, highlight, filtered, language, select } = useStore();
  const [query, setQuery] = useState('');
  const [between, setBetween] = useState(false);
  const rows = useMemo(() => {
    if (!net || !dossier) return [];
    const rackAt = (portId: string | null) =>
      net.devices.get(net.ports.get(portId ?? '')?.deviceId ?? '')?.rackId;
    return dossier.cables
      .map((cable) => {
        const ends = net.endsByCable.get(cable.id) ?? [];
        const at = (side: 'A' | 'B') => {
          const own = ends.filter((e) => e.side === side);
          const rack = net.racks.get(rackAt(own[0]?.portId ?? null) ?? '')?.name;
          return { text: own.map((e) => portLabel(net, e.portId)).join(', '), rack };
        };
        const racks = new Set(ends.flatMap((e) => rackAt(e.portId) ?? []));
        return { cable, from: at('A'), to: at('B'), between: racks.size > 1 };
      })
      .toSorted((a, b) => collator.compare(a.cable.label, b.cable.label));
  }, [net, dossier]);
  const shown = rows.filter(
    (r) =>
      (!between || r.between) &&
      (!filtered || filtered.cableIds.has(r.cable.id)) &&
      matches(
        query,
        r.cable.label,
        r.from.text,
        r.to.text,
        r.from.rack,
        r.to.rack,
        nameOf(NAMES.cableKind, r.cable.kind, language),
      ),
  );
  const severalRacks = (dossier?.racks.length ?? 0) > 1;
  return (
    <>
      <div className="pane-bar">
        <FilterInput value={query} onChange={setQuery} />
        {severalRacks && <Check label={t('onlyBetweenRacks')} checked={between} onChange={setBetween} />}
        <span className="count">
          {shown.length} / {rows.length}
        </span>
      </div>
      {net && dossier && <FilterBar net={net} dossier={dossier} />}
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">{t('label')}</th>
              <th scope="col">{t('from')}</th>
              <th scope="col">{t('to')}</th>
              <th scope="col">{t('kind')}</th>
              <th scope="col">{t('length')}</th>
              <th scope="col">{t('status')}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map(({ cable, from, to }) => (
              <Row
                key={cable.id}
                label={cable.label || '–'}
                active={highlight !== filtered && (highlight?.cableIds.has(cable.id) ?? false)}
                onSelect={() => select({ kind: 'cable', id: cable.id })}
              >
                {[from, to].map((end, i) => (
                  <td key={i === 0 ? 'from' : 'to'}>
                    {end.text}
                    {severalRacks && end.rack && <span className="tag">{end.rack}</span>}
                  </td>
                ))}
                <td>
                  <span className="swatch" style={{ background: cable.color }} />
                  {nameOf(NAMES.cableKind, cable.kind, language)}
                </td>
                <td>{cable.lengthMm ? formatLength(cable.lengthMm, language) : '?'}</td>
                <td>{nameOf(NAMES.cableStatus, cable.status, language)}</td>
              </Row>
            ))}
          </tbody>
        </table>
        {shown.length === 0 && <p className="empty-state">{t('nothingFound')}</p>}
      </div>
    </>
  );
}

export function EndpointTable() {
  const t = useTranslate();
  const canEdit = useCanEdit();
  const { showIp, showMac } = useShows();
  const { dossier, selection, language, select } = useStore();
  const [query, setQuery] = useState('');
  const [outlets, setOutlets] = useState(false);
  const [adding, setAdding] = useState(false);
  if (!dossier) return null;
  const all = dossier.endpoints.filter((e) => outlets || e.kind !== 'wall_outlet');
  const rows = all
    .map((endpoint) => ({ endpoint, room: roomName(dossier, endpoint.roomId) }))
    .filter(({ endpoint: e, room }) =>
      matches(query, e.name, e.ip, e.mac, room, nameOf(NAMES.endpointKind, e.kind, language)),
    )
    .toSorted((a, b) => collator.compare(a.endpoint.name, b.endpoint.name));
  return (
    <>
      <div className="pane-bar">
        <FilterInput value={query} onChange={setQuery} />
        <Check label={t('showOutlets')} checked={outlets} onChange={setOutlets} />
        <span className="count">
          {rows.length} / {all.length}
        </span>
        {canEdit && (
          <button type="button" className="primary" onClick={() => setAdding(true)}>
            {t('addEndpoint')}
          </button>
        )}
      </div>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">{t('name')}</th>
              <th scope="col">{t('kind')}</th>
              <th scope="col">{t('room')}</th>
              {showIp && <th scope="col">{t('ip')}</th>}
              {showMac && <th scope="col">{t('mac')}</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ endpoint, room }) => (
              <Row
                key={endpoint.id}
                label={endpoint.name}
                active={selection?.kind === 'endpoint' && selection.id === endpoint.id}
                onSelect={() => select({ kind: 'endpoint', id: endpoint.id })}
              >
                <td>{nameOf(NAMES.endpointKind, endpoint.kind, language)}</td>
                <td>{room ?? '?'}</td>
                {showIp && <td className="mono">{endpoint.ip ?? '–'}</td>}
                {showMac && <td className="mono">{endpoint.mac ?? '–'}</td>}
              </Row>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <p className="empty-state">{t('nothingFound')}</p>}
      </div>
      {adding && <AddEndpoint onClose={() => setAdding(false)} />}
    </>
  );
}

function AddEndpoint({ onClose }: { onClose: () => void }) {
  const t = useTranslate();
  const { dossier, edit, select } = useStore();
  if (!dossier) return null;
  return (
    <Dialog title={t('addEndpoint')} onClose={onClose}>
      <EditForm
        initial={{
          name: '',
          kind: 'wall_outlet' as const,
          roomId: dossier.rooms[0]?.id ?? '',
          mac: null,
          ip: null,
          poeWatts: null,
          ports: 1 as number | null,
        }}
        saveLabel={t('addEndpoint')}
        save={({ roomId, ports, ...rest }) => {
          let id = '';
          const done = edit(
            (e) => {
              id = e.addEndpoint({ ...rest, roomId: roomId || null, ports: ports ?? 1 }).endpoint.id;
            },
            t('createdPlace', { name: rest.name }),
          );
          if (done) select({ kind: 'endpoint', id });
          return done;
        }}
        onClose={onClose}
      >
        {(value, set) => (
          <>
            <EndpointFields dossier={dossier} value={value} set={(change) => set(change as typeof value)} />
            <NumberField
              label={t('portCount')}
              value={value.ports}
              min={1}
              max={48}
              required
              onChange={(ports) => set({ ports })}
            />
          </>
        )}
      </EditForm>
    </Dialog>
  );
}

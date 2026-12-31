import {
  CABLE_COLORS,
  type ConnectionIssue,
  checkConnection,
  colorName,
  connectionEnd,
  type NetworkIndex,
  possibleCableKinds,
} from '@rackplanner/core';
import { CABLE_KINDS, type CableKind, type CableStatus, type Dossier, type Port } from '@rackplanner/schema';
import { useMemo, useState } from 'react';
import { connectionText, placeOf } from '../describe.ts';
import { NAMES, nameOf, optionsOf } from '../i18n.ts';
import { type CableDraft, useStore, useTranslate } from '../store.ts';
import { Facts, Field, NumberField, SelectField, TextField } from '../ui.tsx';
import { byName } from './PlacePanels.tsx';

export function ConnectionIssues({ issues, net }: { issues: readonly ConnectionIssue[]; net: NetworkIndex }) {
  const t = useTranslate();
  if (issues.length === 0) return null;
  return (
    <ul className="issues">
      {issues.map((issue) => (
        <li key={`${issue.code}|${issue.portId}`} className={`issue issue--${issue.severity}`}>
          {connectionText(issue, net, t)}
        </li>
      ))}
    </ul>
  );
}

export function ColorField(props: { value: string; onChange: (hex: string) => void }) {
  const t = useTranslate();
  const language = useStore((s) => s.language);
  const known = CABLE_COLORS.some((c) => c.hex === props.value);
  return (
    <Field label={t('color')}>
      <span className="color-field">
        <span className="swatch" style={{ background: props.value }} />
        <select value={props.value} onChange={(e) => props.onChange(e.target.value)}>
          {!known && <option value={props.value}>{colorName(props.value, language)}</option>}
          {CABLE_COLORS.map((c) => (
            <option key={c.hex} value={c.hex}>
              {c[language]}
            </option>
          ))}
        </select>
      </span>
    </Field>
  );
}

const isPower = (port: Port) => port.function === 'power_in' || port.function === 'power_out';

/** Finds the other port without clicking on it: first the device or endpoint, then a free port. */
function PortPicker(props: {
  net: NetworkIndex;
  dossier: Dossier;
  from: Port;
  onPick: (portId: string) => void;
}) {
  const { net, dossier, from, onPick } = props;
  const t = useTranslate();
  const [ownerId, setOwnerId] = useState('');
  const freePorts = (id: string) =>
    (net.portsByOwner.get(id) ?? []).filter(
      (p) => !net.endByPort.has(p.id) && p.id !== from.id && isPower(p) === isPower(from),
    );
  const groups = useMemo(() => {
    const rooms = [...dossier.rooms.toSorted(byName), { id: null, name: t('noRoom') }];
    return [
      ...dossier.racks.toSorted(byName).map((rack) => ({
        key: rack.id,
        name: rack.name,
        owners: (net.devicesByRack.get(rack.id) ?? []).toSorted(
          (a, b) => (b.positionU ?? 0) - (a.positionU ?? 0),
        ),
      })),
      ...rooms.map((room) => ({
        key: room.id ?? 'none',
        name: room.name,
        owners: dossier.endpoints.filter((e) => e.roomId === room.id).toSorted(byName),
      })),
    ].filter((g) => g.owners.length > 0);
  }, [dossier, net, t]);
  const ports = freePorts(ownerId);
  return (
    <>
      <Field label={t('deviceOrEndpoint')} wide>
        <select value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
          <option value="">–</option>
          {groups.map((group) => (
            <optgroup key={group.key} label={group.name}>
              {group.owners
                .filter((o) => freePorts(o.id).length > 0)
                .map((owner) => (
                  <option key={owner.id} value={owner.id}>
                    {owner.name}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
      </Field>
      {ownerId && (
        <Field label={t('port')} wide>
          <select value="" onChange={(e) => onPick(e.target.value)}>
            <option value="">{ports.length > 0 ? '–' : t('noFreePorts')}</option>
            {ports.map((port) => (
              <option key={port.id} value={port.id}>
                {port.name}
              </option>
            ))}
          </select>
        </Field>
      )}
    </>
  );
}

const DEFAULT_COLORS: Partial<Record<CableKind, string>> = {
  dac: '#24282e',
  'dac-breakout': '#24282e',
  'fiber-om3': '#25a9a9',
  'fiber-om4': '#25a9a9',
  'fiber-os2': '#e0b020',
  'power-c13-c14': '#24282e',
  'power-c19-c20': '#24282e',
  'power-schuko-c13': '#24282e',
};
const defaultColor = (kind: CableKind) => DEFAULT_COLORS[kind] ?? '#9aa1ab';

export function ConnectPanel(props: { net: NetworkIndex; dossier: Dossier; draft: CableDraft }) {
  const { net, dossier, draft } = props;
  const t = useTranslate();
  const { language, edit, select, setDraft } = useStore();
  const own = draft.endId
    ? net.cables.get(dossier.cableEnds.find((e) => e.id === draft.endId)?.cableId ?? '')
    : undefined;
  const from = net.ports.get(draft.fromPortId);
  const a = connectionEnd(net, draft.fromPortId, own?.id);
  const b = draft.toPortId ? connectionEnd(net, draft.toPortId) : null;
  const [unknown, setUnknown] = useState(false);
  const [chosenKind, setKind] = useState<CableKind | null>(null);
  const [chosenColor, setColor] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [metres, setMetres] = useState<number | null>(null);
  const [status, setStatus] = useState<CableStatus>('connected');
  if (!a || !from) return null;

  const possible = possibleCableKinds(a, b ? [b] : []);
  const kind = own?.kind ?? (chosenKind && possible.includes(chosenKind) ? chosenKind : possible[0]);
  const issues = kind ? checkConnection(kind, a, b ? [b] : []) : [];
  const ready = (b !== null || unknown) && kind !== undefined && !issues.some((i) => i.severity === 'error');

  const save = () => {
    if (!kind) return;
    const { endId, toPortId } = draft;
    const done = edit((e) => {
      if (endId) return e.update('cableEnds', endId, { portId: toPortId });
      e.connect(draft.fromPortId, toPortId, {
        kind,
        color: chosenColor ?? defaultColor(kind),
        label: label.trim(),
        lengthMm: metres ? Math.round(metres * 1000) : null,
        lengthSource: metres ? 'measured' : 'unknown',
        status: toPortId ? status : 'unknown',
      });
    }, t('connected'));
    if (!done) return;
    setDraft(null);
    select({ kind: 'port', id: draft.fromPortId });
  };

  return (
    <section>
      <h2>{t('connect')}</h2>
      <Facts
        items={[
          [t('from'), placeOf(net, dossier, from.id)],
          [t('to'), b ? placeOf(net, dossier, b.port.id) : '…'],
        ]}
      />
      {!b && !unknown && (
        <>
          <p>{t('connectHint')}</p>
          <PortPicker
            net={net}
            dossier={dossier}
            from={from}
            onPick={(id) => id && select({ kind: 'port', id })}
          />
        </>
      )}
      {(b || unknown) && (
        <>
          {!own && (
            <form
              className="form"
              id="connect"
              onSubmit={(event) => {
                event.preventDefault();
                save();
              }}
            >
              <SelectField
                label={t('kind')}
                value={kind ?? 'other'}
                options={[
                  ...possible.map((k) => [k, nameOf(NAMES.cableKind, k, language)] as const),
                  ...CABLE_KINDS.filter((k) => !possible.includes(k)).map(
                    (k) => [k, `${nameOf(NAMES.cableKind, k, language)} (${t('impossible')})`, true] as const,
                  ),
                ]}
                onChange={setKind}
              />
              <ColorField value={chosenColor ?? defaultColor(kind ?? 'other')} onChange={setColor} />
              <TextField label={t('label')} value={label} maxLength={80} onChange={setLabel} />
              <NumberField
                label={t('length')}
                unit="m"
                hint={t('lengthEmpty')}
                value={metres}
                min={0.01}
                max={2000}
                step="any"
                onChange={setMetres}
              />
              {b && (
                <SelectField
                  label={t('status')}
                  value={status}
                  options={optionsOf(NAMES.cableStatus, language)}
                  onChange={setStatus}
                  wide
                />
              )}
            </form>
          )}
          <ConnectionIssues issues={issues} net={net} />
        </>
      )}
      <div className="actions">
        {(b || unknown) &&
          (own ? (
            <button type="button" className="primary" disabled={!ready} onClick={save}>
              {t('connectAction')}
            </button>
          ) : (
            <button type="submit" form="connect" className="primary" disabled={!ready}>
              {t('connectAction')}
            </button>
          ))}
        {b && (
          <button type="button" onClick={() => setDraft({ ...draft, toPortId: null })}>
            {t('chooseOther')}
          </button>
        )}
        {!b && !unknown && !own && (
          <button type="button" onClick={() => setUnknown(true)}>
            {t('otherEndUnknown')}
          </button>
        )}
        <button type="button" onClick={() => setDraft(null)}>
          {t('cancel')}
        </button>
      </div>
    </section>
  );
}

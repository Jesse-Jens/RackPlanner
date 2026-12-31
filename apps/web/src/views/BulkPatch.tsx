import {
  colorName,
  dataPorts,
  defaultColor,
  Edit,
  type NetworkIndex,
  type PatchStyle,
  patchPorts,
} from '@rackplanner/core';
import { CABLE_KINDS, type CableKind, type CableStatus, type Dossier } from '@rackplanner/schema';
import { useMemo, useState } from 'react';
import { connectionText } from '../describe.ts';
import { NAMES, nameOf, optionsOf } from '../i18n.ts';
import { ColorField } from '../panels/ConnectPanel.tsx';
import { byName } from '../panels/PlacePanels.tsx';
import { useQuery } from '../router.ts';
import { newId, useStore, useTranslate } from '../store.ts';
import { Check, Field, NumberField, SelectField, TextField } from '../ui.tsx';
import { openRack } from '../workspace/view.ts';

type Ports = ReturnType<typeof dataPorts>;

function DeviceSelect(props: {
  net: NetworkIndex;
  dossier: Dossier;
  label: string;
  value: string;
  onChange: (id: string) => void;
}) {
  const { net, dossier, label, value, onChange } = props;
  return (
    <Field label={label}>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">–</option>
        {dossier.racks.toSorted(byName).map((rack) => (
          <optgroup key={rack.id} label={rack.name}>
            {(net.devicesByRack.get(rack.id) ?? [])
              .filter((d) => dataPorts(d, net.portsByOwner.get(d.id) ?? []).length > 0)
              .toSorted((a, b) => (b.positionU ?? 0) - (a.positionU ?? 0))
              .map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
          </optgroup>
        ))}
      </select>
    </Field>
  );
}

function PortSelect(props: {
  net: NetworkIndex;
  label: string;
  ports: Ports;
  value: string;
  onChange: (id: string) => void;
}) {
  const { net, label, ports, value, onChange } = props;
  const t = useTranslate();
  const faces = [...new Set(ports.map((p) => p.placed.face))];
  return (
    <Field label={label}>
      <select value={value} disabled={ports.length === 0} onChange={(e) => onChange(e.target.value)}>
        {ports.length === 0 && <option value="">–</option>}
        {faces.map((face) => (
          <optgroup key={face} label={t(face)}>
            {ports
              .filter((p) => p.placed.face === face)
              .map(({ port }) => (
                <option key={port.id} value={port.id}>
                  {port.name}
                  {net.endByPort.has(port.id) ? ` (${t('inUse')})` : ''}
                </option>
              ))}
          </optgroup>
        ))}
      </select>
    </Field>
  );
}

/** "Panel 1 to 24 to switch 1 to 24": connects a range of ports, with a preview first. */
export function BulkPatch({ net, dossier }: { net: NetworkIndex; dossier: Dossier }) {
  const t = useTranslate();
  const { language, edit, select } = useStore();
  const wanted = new URLSearchParams(useQuery()).get('from') ?? '';

  const portsOf = (deviceId: string): Ports => {
    const device = net.devices.get(deviceId);
    return device ? dataPorts(device, net.portsByOwner.get(deviceId) ?? []) : [];
  };
  /** The free ports in the same block as the first free one, because that is what is usually meant. */
  const usual = (deviceId: string) => {
    const ports = portsOf(deviceId);
    const first = ports.find((p) => !net.endByPort.has(p.port.id)) ?? ports[0];
    const block = ports.filter(
      (p) => p.placed.blockId === first?.placed.blockId && p.placed.face === first.placed.face,
    );
    return { deviceId, first: first?.port.id ?? '', last: block.at(-1)?.port.id ?? '' };
  };
  const [from, setFrom] = useState(() => usual(net.devices.has(wanted) ? wanted : ''));
  const [to, setTo] = useState(() => usual(''));
  const [skipUsed, setSkipUsed] = useState(false);
  const [kind, setKind] = useState<CableKind | 'auto'>('auto');
  const [color, setColor] = useState<string | null>(null);
  const [firstLabel, setFirstLabel] = useState('');
  const [status, setStatus] = useState<CableStatus>('connected');
  const [metres, setMetres] = useState<number | null>(null);

  const run = (deviceId: string, first: string, last?: string): string[] => {
    const ports = portsOf(deviceId);
    const start = ports.findIndex((p) => p.port.id === first);
    const face = ports[start]?.placed.face;
    if (start < 0) return [];
    const end = last === undefined ? ports.length : ports.findIndex((p) => p.port.id === last) + 1;
    return ports
      .slice(start, Math.max(end, start + 1))
      .filter((p) => p.placed.face === face && !(skipUsed && net.endByPort.has(p.port.id)))
      .map((p) => p.port.id);
  };
  const fromIds = run(from.deviceId, from.first, from.last);
  const toIds = run(to.deviceId, to.first);
  const pairs = fromIds.flatMap((id, i) => (toIds[i] ? [[id, toIds[i]] as const] : []));
  const short = toIds.length > 0 ? fromIds.length - pairs.length : 0;

  const style: PatchStyle = {
    kind: kind === 'auto' ? null : kind,
    color,
    firstLabel,
    status,
    length: metres ? { mm: Math.round(metres * 1000) } : 'calculated',
  };
  const key = JSON.stringify([pairs, style]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key holds the pairs and the style
  const preview = useMemo(() => {
    const trial = new Edit(dossier, net, newId);
    return patchPorts(trial, pairs, style).map((row) => ({
      ...row,
      cable: row.cableId ? trial.get('cables', row.cableId) : undefined,
    }));
  }, [key, dossier, net]);
  const possible = preview.filter((row) => row.cableId).length;

  const save = () => {
    const done = edit((e) => patchPorts(e, pairs, style), t('patched', { n: possible }));
    if (!done) return;
    select(null);
    setFrom(usual(from.deviceId));
    setTo(usual(to.deviceId));
    setFirstLabel('');
  };
  const portName = (id: string) => net.ports.get(id)?.name ?? '?';

  return (
    <div className="entry-page">
      <p className="hint">{t('patchIntro')}</p>
      <form
        className="patch-form"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <fieldset>
          <legend>{t('from')}</legend>
          <DeviceSelect
            net={net}
            dossier={dossier}
            label={t('device')}
            value={from.deviceId}
            onChange={(id) => setFrom(usual(id))}
          />
          <PortSelect
            net={net}
            label={t('firstPort')}
            ports={portsOf(from.deviceId)}
            value={from.first}
            onChange={(first) => setFrom({ ...from, first })}
          />
          <PortSelect
            net={net}
            label={t('lastPort')}
            ports={portsOf(from.deviceId)}
            value={from.last}
            onChange={(last) => setFrom({ ...from, last })}
          />
        </fieldset>
        <fieldset>
          <legend>{t('to')}</legend>
          <DeviceSelect
            net={net}
            dossier={dossier}
            label={t('device')}
            value={to.deviceId}
            onChange={(id) => setTo(usual(id))}
          />
          <PortSelect
            net={net}
            label={t('firstPort')}
            ports={portsOf(to.deviceId)}
            value={to.first}
            onChange={(first) => setTo({ ...to, first })}
          />
          <Check label={t('skipUsed')} checked={skipUsed} onChange={setSkipUsed} />
        </fieldset>
        <fieldset>
          <legend>{t('cables')}</legend>
          <SelectField
            label={t('kind')}
            value={kind}
            options={[
              ['auto', t('automatic')] as const,
              ...CABLE_KINDS.filter((k) => !k.startsWith('power') && k !== 'dac-breakout').map(
                (k) => [k, nameOf(NAMES.cableKind, k, language)] as const,
              ),
            ]}
            onChange={setKind}
          />
          <ColorField value={color ?? defaultColor(kind === 'auto' ? 'cat6' : kind)} onChange={setColor} />
          <TextField
            label={t('firstLabel')}
            hint={t('firstLabelHint')}
            value={firstLabel}
            maxLength={80}
            onChange={setFirstLabel}
          />
          <NumberField
            label={t('length')}
            unit="m"
            hint={t('lengthRoute')}
            value={metres}
            min={0.01}
            max={2000}
            step="any"
            onChange={setMetres}
          />
          <SelectField
            label={t('status')}
            value={status}
            options={optionsOf(NAMES.cableStatus, language)}
            onChange={setStatus}
          />
        </fieldset>
        <div className="actions">
          <button type="submit" className="primary" disabled={possible === 0}>
            {t('patchCables', { n: possible })}
          </button>
          {from.deviceId && (
            <button
              type="button"
              onClick={() => {
                select({ kind: 'device', id: from.deviceId });
                openRack(net.devices.get(from.deviceId)?.rackId ?? null, { view: 'selection' });
              }}
            >
              {t('showInRack')}
            </button>
          )}
        </div>
      </form>
      {short > 0 && <p className="issue">{t('patchShort', { n: short })}</p>}
      {preview.length > 0 && (
        <table className="patch-preview">
          <caption>{t('preview')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('from')}</th>
              <th scope="col">{t('to')}</th>
              <th scope="col">{t('kind')}</th>
              <th scope="col">{t('color')}</th>
              <th scope="col">{t('label')}</th>
              <th scope="col">{t('result')}</th>
            </tr>
          </thead>
          <tbody>
            {preview.map((row) => (
              <tr key={row.fromPortId} className={row.cable ? undefined : 'is-skipped'}>
                <td>{portName(row.fromPortId)}</td>
                <td>{portName(row.toPortId)}</td>
                <td>{row.kind ? nameOf(NAMES.cableKind, row.kind, language) : '–'}</td>
                <td>
                  {row.cable && (
                    <>
                      <span className="swatch" style={{ background: row.cable.color }} />
                      {colorName(row.cable.color, language)}
                    </>
                  )}
                </td>
                <td>{(row.cable && row.label) || '–'}</td>
                <td>
                  {row.cable ? t('willConnect') : t('skipped')}
                  {row.issues[0] && `: ${connectionText(row.issues[0], net, t)}`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

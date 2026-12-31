import {
  checkConnection,
  connectionEnd,
  hasSettings,
  type NetworkIndex,
  type OutageCause,
  PORT_SPECS,
} from '@rackplanner/core';
import {
  type Cable,
  type Dossier,
  type Endpoint,
  type EndpointKind,
  type Port,
  TRANSCEIVER_CONNECTORS,
  type TransceiverConnector,
  type TransceiverKind,
} from '@rackplanner/schema';
import { useState } from 'react';
import { byName, portLabel, roomName } from '../describe.ts';
import { formatLength, NAMES, nameOf, optionsOf } from '../i18n.ts';
import { navigate } from '../router.ts';
import { newId, useCanEdit, useShows, useStore, useTranslate } from '../store.ts';
import {
  EditForm,
  Facts,
  IpField,
  MacField,
  NoteField,
  NumberField,
  RemoveButton,
  SelectField,
  TextField,
} from '../ui.tsx';
import { openRack, outageUrl } from '../workspace/view.ts';
import { ColorField, ConnectionIssues } from './ConnectPanel.tsx';

/** Buttons and forms for whatever the shown path was started from. The path itself is drawn below it. */

function CommonActions({ children }: { children?: React.ReactNode }) {
  const t = useTranslate();
  const select = useStore((s) => s.select);
  return (
    <div className="actions">
      {children}
      <button type="button" aria-keyshortcuts="Z" onClick={() => openRack(null, { view: 'selection' })}>
        {t('zoomSelection')}
      </button>
      <button type="button" onClick={() => select(null)}>
        {t('clear')}
      </button>
    </div>
  );
}

export function OutageButton({ cause }: { cause: OutageCause }) {
  const t = useTranslate();
  const { internal } = useShows();
  if (!internal) return null;
  return (
    <button type="button" onClick={() => navigate(outageUrl(cause))}>
      {t('whatGoesDown')}
    </button>
  );
}

const SPEEDS: Partial<Record<Port['portType'], number>> = {
  sfp: 1000,
  'sfp+': 10_000,
  sfp28: 25_000,
  'qsfp+': 40_000,
  qsfp28: 100_000,
};

export function PortHead({ net, port }: { net: NetworkIndex; port: Port }) {
  const t = useTranslate();
  const canEdit = useCanEdit();
  const { edit, setDraft, select } = useStore();
  const end = net.endByPort.get(port.id);
  const paired = port.pairedPortId ? net.ports.get(port.pairedPortId) : undefined;
  return (
    <section>
      <h2>{portLabel(net, port.id)}</h2>
      <CommonActions>
        {canEdit && !end && (
          <button
            type="button"
            className="primary"
            aria-keyshortcuts="C"
            onClick={() => setDraft({ fromPortId: port.id, toPortId: null, endId: null })}
          >
            {t('connect')}
          </button>
        )}
        {canEdit && end && (
          <button type="button" onClick={() => select({ kind: 'cable', id: end.cableId })}>
            {t('editCable')}
          </button>
        )}
        {canEdit && end && (
          <RemoveButton
            label={t('removeCable')}
            warning={null}
            onRemove={() => edit((e) => e.removeCable(end.cableId), t('cableRemoved'))}
          />
        )}
        {paired && (
          <button type="button" onClick={() => select({ kind: 'port', id: paired.id })}>
            {t('otherEnd')}
          </button>
        )}
      </CommonActions>
    </section>
  );
}

/** Name and transceiver of a port, below its path. */
export function PortSection({ net, port }: { net: NetworkIndex; port: Port }) {
  const t = useTranslate();
  const canEdit = useCanEdit();
  const { language, edit } = useStore();
  const [editing, setEditing] = useState(false);
  const module = net.transceivers.get(port.id);
  const cage = PORT_SPECS[port.portType].family === 'cage';
  const facts: [string, string][] = [
    [t('portName'), port.name],
    [t('portType'), `${port.portType.toUpperCase()}, ${nameOf(NAMES.portFunction, port.function, language)}`],
  ];
  if (cage) {
    const text = module && `${nameOf(NAMES.transceiver, module.kind, language)}, ${module.connector}`;
    facts.push([t('transceiver'), text ?? t('transceiverNone')]);
  }
  return (
    <section>
      <h3>{t('port')}</h3>
      {editing ? (
        <EditForm
          initial={{
            name: port.name,
            kind: (module?.kind ?? '') as TransceiverKind | '',
            connector: (module?.connector ?? 'lc-duplex') as TransceiverConnector,
          }}
          save={({ name, kind, connector }) =>
            edit((e) => {
              e.update('ports', port.id, { name });
              if (!cage) return;
              if (!kind) return module && e.removeTransceiver(module.id);
              if (module) return e.update('transceivers', module.id, { kind, connector });
              const { customerId, drawingId } = port;
              e.insert('transceivers', {
                id: newId(),
                customerId,
                drawingId,
                originId: null,
                portId: port.id,
                kind,
                connector,
                speedMbps: SPEEDS[port.portType] ?? null,
              });
            })
          }
          onClose={() => setEditing(false)}
        >
          {(value, set) => (
            <>
              <TextField
                label={t('portName')}
                value={value.name}
                maxLength={80}
                required
                onChange={(name) => set({ name })}
                wide
              />
              {cage && (
                <SelectField
                  label={t('transceiver')}
                  value={value.kind}
                  options={[['', t('transceiverNone')], ...optionsOf(NAMES.transceiver, language)]}
                  onChange={(kind) =>
                    set({
                      kind,
                      connector:
                        kind === 'rj45' ? 'rj45' : kind.startsWith('bx') ? 'lc-simplex' : 'lc-duplex',
                    })
                  }
                />
              )}
              {cage && value.kind && (
                <SelectField
                  label={t('connector')}
                  value={value.connector}
                  options={TRANSCEIVER_CONNECTORS.map((c) => [c, c.toUpperCase()] as const)}
                  onChange={(connector) => set({ connector })}
                />
              )}
            </>
          )}
        </EditForm>
      ) : (
        <>
          <Facts items={facts} />
          {canEdit && (
            <div className="actions">
              <button
                type="button"
                aria-keyshortcuts={hasSettings(port) ? undefined : 'E'}
                onClick={() => setEditing(true)}
              >
                {t('editPort')}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export function CableHead({ net, cable }: { net: NetworkIndex; cable: Cable }) {
  const t = useTranslate();
  const canEdit = useCanEdit();
  const { internal } = useShows();
  const { language, edit, select, setDraft } = useStore();
  const [editing, setEditing] = useState(false);
  const ends = net.endsByCable.get(cable.id) ?? [];
  const [a, ...bs] = ends
    .toSorted((x, y) => x.side.localeCompare(y.side) || x.lane - y.lane)
    .map((e) => (e.portId ? connectionEnd(net, e.portId, cable.id) : null));
  const issues =
    a && bs.every((b) => b)
      ? checkConnection(
          cable.kind,
          a,
          bs.flatMap((b) => b ?? []),
        )
      : [];
  const known = ends.find((e) => e.portId);

  if (editing) {
    return (
      <section>
        <h2>{cable.label || t('cable')}</h2>
        <EditForm
          initial={{ ...cable, metres: cable.lengthMm === null ? null : cable.lengthMm / 1000 }}
          save={({ label, kind, color, status, note, metres }) =>
            edit((e) => {
              const lengthMm = metres ? Math.round(metres * 1000) : null;
              e.update('cables', cable.id, {
                label: label.trim(),
                kind,
                color,
                status,
                note,
                ...(lengthMm !== cable.lengthMm && {
                  lengthMm,
                  lengthSource: lengthMm ? 'measured' : 'unknown',
                }),
              });
            })
          }
          onClose={() => setEditing(false)}
        >
          {(value, set) => (
            <>
              <TextField
                label={t('label')}
                value={value.label}
                maxLength={80}
                onChange={(label) => set({ label })}
              />
              <ColorField value={value.color} onChange={(color) => set({ color })} />
              <SelectField
                label={t('kind')}
                value={value.kind}
                options={optionsOf(NAMES.cableKind, language)}
                onChange={(kind) => set({ kind })}
              />
              <SelectField
                label={t('status')}
                value={value.status}
                options={optionsOf(NAMES.cableStatus, language)}
                onChange={(status) => set({ status })}
              />
              <NumberField
                label={t('length')}
                unit="m"
                hint={t('lengthEmpty')}
                value={value.metres}
                min={0.01}
                max={2000}
                step="any"
                onChange={(metres) => set({ metres })}
              />
              <NoteField label={t('note')} value={value.note} onChange={(note) => set({ note })} />
            </>
          )}
        </EditForm>
      </section>
    );
  }
  return (
    <section>
      <h2>{cable.label || t('cable')}</h2>
      <Facts
        items={[
          [
            t('kind'),
            <span key="kind">
              <span className="swatch" style={{ background: cable.color }} />
              {nameOf(NAMES.cableKind, cable.kind, language)}
            </span>,
          ],
          [t('status'), nameOf(NAMES.cableStatus, cable.status, language)],
          [
            t('length'),
            cable.lengthMm
              ? `${formatLength(cable.lengthMm, language)}, ${nameOf(NAMES.lengthSource, cable.lengthSource, language)}`
              : nameOf(NAMES.lengthSource, 'unknown', language),
          ],
          ...(cable.note ? [[t('note'), cable.note] as const] : []),
        ]}
      />
      {internal && <ConnectionIssues issues={issues} net={net} />}
      <CommonActions>
        {canEdit && (
          <button type="button" aria-keyshortcuts="E" onClick={() => setEditing(true)}>
            {t('edit')}
          </button>
        )}
        {canEdit && (
          <RemoveButton
            label={t('removeCable')}
            warning={null}
            onRemove={() => {
              if (edit((e) => e.removeCable(cable.id), t('cableRemoved'))) select(null);
            }}
          />
        )}
        <OutageButton cause={{ kind: 'cable', id: cable.id }} />
      </CommonActions>
      {canEdit && (
        <>
          <h3>{t('ends')}</h3>
          <ul className="rows">
            {ends.map((end) => (
              <li key={end.id}>
                {end.portId ? portLabel(net, end.portId) : t('otherEndUnknown')}
                {end.portId ? (
                  <button
                    type="button"
                    className="link"
                    disabled={ends.filter((e) => e.portId).length === 1}
                    onClick={() => edit((e) => e.update('cableEnds', end.id, { portId: null }))}
                  >
                    {t('unplug')}
                  </button>
                ) : (
                  known?.portId && (
                    <button
                      type="button"
                      className="link"
                      onClick={() =>
                        setDraft({ fromPortId: known.portId as string, toPortId: null, endId: end.id })
                      }
                    >
                      {t('plugIn')}
                    </button>
                  )
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

export interface EndpointDraft {
  name: string;
  kind: EndpointKind;
  roomId: string;
  mac: string | null;
  ip: string | null;
  poeWatts: number | null;
}

export function EndpointFields(props: {
  dossier: Dossier;
  value: EndpointDraft;
  set: (change: Partial<EndpointDraft>) => void;
}) {
  const { dossier, value, set } = props;
  const t = useTranslate();
  const language = useStore((s) => s.language);
  const device = value.kind !== 'mains' && value.kind !== 'wall_outlet' && value.kind !== 'provider';
  return (
    <>
      <TextField label={t('name')} value={value.name} required onChange={(name) => set({ name })} wide />
      <SelectField
        label={t('kind')}
        value={value.kind}
        options={optionsOf(NAMES.endpointKind, language)}
        onChange={(kind) => set({ kind })}
      />
      <SelectField
        label={t('room')}
        value={value.roomId}
        options={[['', t('noRoom')], ...dossier.rooms.toSorted(byName).map((r) => [r.id, r.name] as const)]}
        onChange={(roomId) => set({ roomId })}
      />
      {device && (
        <>
          <IpField label={t('ip')} value={value.ip} onChange={(ip) => set({ ip })} />
          <MacField value={value.mac} onChange={(mac) => set({ mac })} />
          <NumberField
            label={t('poeWatts')}
            unit="W"
            value={value.poeWatts}
            min={0.1}
            max={200}
            step="any"
            onChange={(poeWatts) => set({ poeWatts })}
          />
        </>
      )}
    </>
  );
}

export function EndpointHead({
  net,
  dossier,
  endpoint,
}: {
  net: NetworkIndex;
  dossier: Dossier;
  endpoint: Endpoint;
}) {
  const t = useTranslate();
  const canEdit = useCanEdit();
  const { language, edit, select, setDraft } = useStore();
  const [editing, setEditing] = useState(false);
  const ports = net.portsByOwner.get(endpoint.id) ?? [];
  const free = ports.filter((p) => !net.endByPort.has(p.id));
  const cables = ports.length - free.length;
  if (editing) {
    return (
      <section>
        <h2>{endpoint.name}</h2>
        <EditForm
          initial={{ ...endpoint, roomId: endpoint.roomId ?? '' }}
          save={({ name, kind, roomId, mac, ip, poeWatts }) =>
            edit((e) =>
              e.update('endpoints', endpoint.id, { name, kind, roomId: roomId || null, mac, ip, poeWatts }),
            )
          }
          onClose={() => setEditing(false)}
        >
          {(value, set) => <EndpointFields dossier={dossier} value={value} set={set} />}
        </EditForm>
      </section>
    );
  }
  const facts: [string, React.ReactNode][] = [
    [t('kind'), nameOf(NAMES.endpointKind, endpoint.kind, language)],
    [t('room'), roomName(dossier, endpoint.roomId) ?? t('noRoom')],
  ];
  const mono = (text: string) => <span className="mono">{text}</span>;
  if (endpoint.ip) facts.push([t('ip'), mono(endpoint.ip)]);
  if (endpoint.mac) facts.push([t('mac'), mono(endpoint.mac)]);
  if (endpoint.poeWatts) facts.push([t('poe'), `${endpoint.poeWatts} W`]);
  return (
    <section>
      <h2>{endpoint.name}</h2>
      <Facts items={facts} />
      <CommonActions>
        {endpoint.kind === 'mains' && <OutageButton cause={{ kind: 'endpoint', id: endpoint.id }} />}
        {canEdit &&
          free.map((port) => (
            <button
              key={port.id}
              type="button"
              className="primary"
              aria-keyshortcuts="C"
              onClick={() => setDraft({ fromPortId: port.id, toPortId: null, endId: null })}
            >
              {t('connect')}
              {ports.length > 1 &&
                ` (${port.name}${port.modelKey.endsWith(':back') ? `, ${t('rear')}` : ''})`}
            </button>
          ))}
        {canEdit && (
          <>
            <button type="button" aria-keyshortcuts="E" onClick={() => setEditing(true)}>
              {t('edit')}
            </button>
            <RemoveButton
              warning={cables === 0 ? null : cables === 1 ? t('hasCablesOne') : t('hasCables', { n: cables })}
              confirmLabel={cables === 1 ? t('removeWithCablesOne') : t('removeWithCables', { n: cables })}
              onRemove={() => {
                const done = edit(
                  (e) => e.remove('endpoints', endpoint.id),
                  t('removed', { name: endpoint.name }),
                );
                if (done) select(null);
              }}
            />
          </>
        )}
      </CommonActions>
    </section>
  );
}

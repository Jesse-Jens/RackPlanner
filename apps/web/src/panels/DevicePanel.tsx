import { checkPlacement, displayU, isPlaceable, type NetworkIndex, uRange } from '@rackplanner/core';
import type { Device, Dossier, Mount, Rack } from '@rackplanner/schema';
import { useState } from 'react';
import { NAMES, nameOf } from '../i18n.ts';
import { useRole } from '../session.ts';
import { useStore, useTranslate } from '../store.ts';
import {
  EditForm,
  Facts,
  IpField,
  MacField,
  NoteField,
  RemoveButton,
  SelectField,
  TextField,
} from '../ui.tsx';
import { openRack } from '../workspace/view.ts';
import { Issues, modelName } from './Issues.tsx';
import { byName, freeName } from './PlacePanels.tsx';

function MoveForm(props: { net: NetworkIndex; dossier: Dossier; rack: Rack; device: Device }) {
  const { net, dossier, device } = props;
  const t = useTranslate();
  const { language, edit } = useStore();
  const [rackId, setRackId] = useState(props.rack.id);
  const rack = net.racks.get(rackId) ?? props.rack;
  const [position, setPosition] = useState(displayU(props.rack, device.positionU ?? 1));
  const [mount, setMount] = useState<Mount>(device.mount);
  // The conversion between shown and stored U is its own inverse.
  const positionU = displayU(rack, position);
  const devices = net.devicesByRack.get(rackId) ?? [];
  const issues = Number.isInteger(position)
    ? checkPlacement(rack, devices, { ...device, mount, positionU })
    : [];
  const unchanged = positionU === device.positionU && mount === device.mount && rackId === device.rackId;
  if (device.mount === 'shelf') return null;
  return (
    <form
      className="inline-form"
      onSubmit={(event) => {
        event.preventDefault();
        edit((e) => e.moveDevice(device.id, { rackId, mount, positionU }), t('moved', { name: device.name }));
      }}
    >
      {dossier.racks.length > 1 && (
        <SelectField
          label={t('moveToRack')}
          value={rackId}
          options={dossier.racks.toSorted(byName).map((r) => [r.id, r.name] as const)}
          onChange={setRackId}
        />
      )}
      <label>
        {t('position')}
        <input
          type="number"
          min={1}
          max={rack.heightU}
          value={Number.isNaN(position) ? '' : position}
          onChange={(e) => setPosition(e.target.valueAsNumber)}
          required
        />
      </label>
      <label>
        {t('mount')}
        <select value={mount} onChange={(e) => setMount(e.target.value as Mount)}>
          {(['front', 'rear', 'both'] as const).map((m) => (
            <option key={m} value={m}>
              {nameOf(NAMES.mount, m, language)}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" className="primary" disabled={unchanged || !isPlaceable(issues)}>
        {t('move')}
      </button>
      {!unchanged && <Issues issues={issues} net={net} rack={rack} />}
    </form>
  );
}

/** The closest place where another one of these fits: below first, then above. */
function placeForCopy(net: NetworkIndex, rack: Rack, device: Device): number | null {
  const devices = net.devicesByRack.get(rack.id) ?? [];
  const from = device.positionU ?? 1;
  const candidates = Array.from({ length: rack.heightU }, (_, i) => i + 1).toSorted(
    (a, b) => Math.abs(a - from) - Math.abs(b - from) || a - b,
  );
  const fits = (positionU: number) => {
    const issues = checkPlacement(rack, devices, { ...device, id: 'copy', positionU });
    return isPlaceable(issues);
  };
  return candidates.find(fits) ?? null;
}

export function DevicePanel(props: { net: NetworkIndex; dossier: Dossier; rack: Rack; device: Device }) {
  const { net, dossier, rack, device } = props;
  const t = useTranslate();
  const { canEdit } = useRole();
  const { language, edit, select, notify } = useStore();
  const [editing, setEditing] = useState(false);
  const { model } = device;
  const devices = net.devicesByRack.get(rack.id) ?? [];
  const ports = net.portsByOwner.get(device.id) ?? [];
  const ends = ports.flatMap((p) => net.endByPort.get(p.id) ?? []);
  const cables = new Set(ends.map((e) => e.cableId)).size;
  const range = uRange(device);
  const shown = range && [displayU(rack, range.low), displayU(rack, range.high)].toSorted((a, b) => a - b);

  const facts: [string, React.ReactNode][] = [
    [t('model'), modelName(device)],
    [t('position'), shown ? `U${shown[0] === shown[1] ? shown[0] : shown.join('-')}` : '–'],
    [t('mount'), nameOf(NAMES.mount, device.mount, language)],
    [
      t('depth'),
      model.depthMm === null
        ? t('depthUnknown')
        : `${model.depthMm} mm${model.depthSource === 'estimate' ? `, ${t('estimated')}` : ''}`,
    ],
  ];
  if (ports.length > 0) facts.push([t('portsInUse'), `${ends.length} / ${ports.length}`]);
  const mono = (text: string) => <span className="mono">{text}</span>;
  if (device.managementIp) facts.push([t('managementIp'), mono(device.managementIp)]);
  if (device.mac) facts.push([t('mac'), mono(device.mac)]);
  if (device.serial) facts.push([t('serial'), mono(device.serial)]);
  if (device.externalId) facts.push([t('externalId'), device.externalId]);
  if (device.notes) facts.push([t('notes'), device.notes]);

  const duplicate = () => {
    const positionU = device.mount === 'shelf' ? device.positionU : placeForCopy(net, rack, device);
    if (positionU === null) return notify('problem', t('duplicateNoRoom'));
    const name = freeName(
      t('copyName', { name: device.name }),
      devices.map((d) => d.name),
    );
    let copyId = '';
    const done = edit(
      (e) => {
        copyId = e.duplicateDevice(device.id, { name, positionU })?.id ?? '';
      },
      t('duplicated', { name: device.name }),
    );
    if (done) select({ kind: 'device', id: copyId });
  };

  if (editing) {
    return (
      <section>
        <h2>{device.name}</h2>
        <EditForm
          initial={{
            name: device.name,
            managementIp: device.managementIp,
            mac: device.mac,
            serial: device.serial ?? '',
            externalId: device.externalId ?? '',
            notes: device.notes,
          }}
          save={({ serial, externalId, ...rest }) =>
            edit((e) =>
              e.update('devices', device.id, {
                ...rest,
                serial: serial.trim() || null,
                externalId: externalId.trim() || null,
              }),
            )
          }
          onClose={() => setEditing(false)}
        >
          {(value, set) => (
            <>
              <TextField
                label={t('name')}
                value={value.name}
                required
                onChange={(name) => set({ name })}
                wide
              />
              <IpField
                label={t('managementIp')}
                value={value.managementIp}
                onChange={(managementIp) => set({ managementIp })}
              />
              <MacField value={value.mac} onChange={(mac) => set({ mac })} />
              <TextField label={t('serial')} value={value.serial} onChange={(serial) => set({ serial })} />
              <TextField
                label={t('externalId')}
                value={value.externalId}
                maxLength={200}
                onChange={(externalId) => set({ externalId })}
              />
              <NoteField label={t('notes')} value={value.notes} onChange={(notes) => set({ notes })} />
            </>
          )}
        </EditForm>
      </section>
    );
  }
  return (
    <section>
      <h2>{device.name}</h2>
      {model.layoutStatus === 'approximate' && <p className="tag">{t('approximateLayout')}</p>}
      <Facts items={facts} />
      <Issues issues={checkPlacement(rack, devices, device)} net={net} rack={rack} />
      {canEdit && (
        <MoveForm
          key={`${device.positionU}|${device.mount}|${device.rackId}`}
          net={net}
          dossier={dossier}
          rack={rack}
          device={device}
        />
      )}
      <div className="actions">
        <button type="button" onClick={() => openRack(rack.id, { view: 'selection' })}>
          {t('zoomSelection')}
        </button>
        {canEdit && (
          <>
            <button type="button" onClick={() => setEditing(true)}>
              {t('edit')}
            </button>
            <button type="button" onClick={duplicate}>
              {t('duplicate')}
            </button>
            <RemoveButton
              warning={cables === 0 ? null : cables === 1 ? t('hasCablesOne') : t('hasCables', { n: cables })}
              confirmLabel={cables === 1 ? t('removeWithCablesOne') : t('removeWithCables', { n: cables })}
              onRemove={() => {
                if (edit((e) => e.remove('devices', device.id), t('removed', { name: device.name }))) {
                  select(null);
                }
              }}
            />
          </>
        )}
      </div>
    </section>
  );
}

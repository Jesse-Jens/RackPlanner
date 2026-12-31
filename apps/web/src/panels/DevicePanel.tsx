import {
  checkPlacement,
  displayU,
  freeOnShelf,
  isPlaceable,
  isVertical,
  type NetworkIndex,
  uRange,
} from '@rackplanner/core';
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
  NumberField,
  RemoveButton,
  SelectField,
  TextField,
} from '../ui.tsx';
import { openRack } from '../workspace/view.ts';
import { Issues, modelName } from './Issues.tsx';
import { ModelUpdate, ModulesSection, ShelfSection } from './ModelPanels.tsx';
import { byName, freeName } from './PlacePanels.tsx';

/** Another place for a device: on the rails, on a shelf, or for a power strip upright beside them. */
function MoveForm(props: { net: NetworkIndex; dossier: Dossier; rack: Rack; device: Device }) {
  const { net, dossier, device } = props;
  const t = useTranslate();
  const { language, edit } = useStore();
  const [rackId, setRackId] = useState(props.rack.id);
  const rack = net.racks.get(rackId) ?? props.rack;
  const devices = net.devicesByRack.get(rackId) ?? [];
  const shelves = devices.filter((d) => d.model.category === 'shelf' && d.id !== device.id);
  const [position, setPosition] = useState(displayU(props.rack, device.positionU ?? 1));
  const [mount, setMount] = useState<Mount>(device.mount);
  const [shelfId, setShelfId] = useState(device.shelfDeviceId);
  const [xMm, setXMm] = useState(device.xMm);

  const upright = isVertical(device.model);
  const shelf = shelves.find((d) => d.id === shelfId) ?? shelves[0];
  const onShelf = mount === 'shelf';
  const mounts: Mount[] = upright
    ? ['vertical_rear']
    : ['front', 'rear', 'both', ...(shelves.length > 0 && !device.model.ears ? ['shelf' as const] : [])];
  // The conversion between shown and stored U is its own inverse.
  const to = {
    rackId,
    mount,
    positionU: onShelf ? (shelf?.positionU ?? null) : displayU(rack, position),
    shelfDeviceId: onShelf ? (shelf?.id ?? null) : null,
    xMm: onShelf ? (xMm ?? 0) : upright ? (xMm ?? 1) : null,
  };
  const valid = onShelf ? shelf !== undefined : Number.isInteger(position);
  const issues = valid ? checkPlacement(rack, devices, { ...device, ...to }) : [];
  const unchanged = (Object.keys(to) as (keyof typeof to)[]).every((key) => to[key] === device[key]);
  return (
    <form
      className="inline-form"
      onSubmit={(event) => {
        event.preventDefault();
        edit((e) => e.moveDevice(device.id, to), t('moved', { name: device.name }));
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
      {upright ? (
        <SelectField
          label={t('besideRails')}
          value={(xMm ?? 1) < 0 ? 'left' : 'right'}
          options={[
            ['left', t('leftFromFront')],
            ['right', t('rightFromFront')],
          ]}
          onChange={(side) => setXMm(side === 'left' ? -1 : 1)}
        />
      ) : (
        <SelectField
          label={t('mount')}
          value={mount}
          options={mounts.map((m) => [m, nameOf(NAMES.mount, m, language)] as const)}
          onChange={setMount}
        />
      )}
      {onShelf ? (
        <>
          <SelectField
            label={t('shelf')}
            value={shelf?.id ?? ''}
            options={shelves.map((d) => [d.id, d.name] as const)}
            onChange={setShelfId}
          />
          <NumberField
            label={t('fromLeft')}
            unit="mm"
            min={0}
            max={442}
            step={1}
            value={xMm}
            onChange={setXMm}
          />
        </>
      ) : (
        <label>
          {t(upright ? 'fromUnit' : 'position')}
          <input
            type="number"
            min={1}
            max={rack.heightU}
            value={Number.isNaN(position) ? '' : position}
            onChange={(e) => setPosition(e.target.valueAsNumber)}
            required
          />
        </label>
      )}
      <button type="submit" className="primary" disabled={unchanged || !valid || !isPlaceable(issues)}>
        {t('move')}
      </button>
      {!unchanged && <Issues issues={issues} net={net} rack={rack} />}
    </form>
  );
}

/** The closest place where another one of these fits: below first, then above. */
function placeForCopy(
  net: NetworkIndex,
  rack: Rack,
  device: Device,
): Partial<Pick<Device, 'positionU' | 'xMm'>> | null {
  const devices = net.devicesByRack.get(rack.id) ?? [];
  const fits = (spot: Partial<Device>) =>
    isPlaceable(checkPlacement(rack, devices, { ...device, ...spot, id: 'copy' }));
  if (device.mount === 'shelf') {
    const shelf = devices.find((d) => d.id === device.shelfDeviceId);
    const xMm = shelf ? freeOnShelf(shelf, devices, device.model.widthMm) : null;
    return xMm === null ? null : { xMm };
  }
  if (device.mount === 'vertical_rear') return [-1, 1].map((xMm) => ({ xMm })).find(fits) ?? null;
  const from = device.positionU ?? 1;
  return (
    Array.from({ length: rack.heightU }, (_, i) => i + 1)
      .toSorted((a, b) => Math.abs(a - from) - Math.abs(b - from) || a - b)
      .map((positionU) => ({ positionU }))
      .find(fits) ?? null
  );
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
        : `${model.depthMm} mm, ${nameOf(NAMES.depthSource, model.depthSource, language).toLowerCase()}`,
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
    const spot = placeForCopy(net, rack, device);
    if (!spot) return notify('problem', t('duplicateNoRoom'));
    const name = freeName(
      t('copyName', { name: device.name }),
      devices.map((d) => d.name),
    );
    let copyId = '';
    const done = edit(
      (e) => {
        copyId = e.duplicateDevice(device.id, { name, ...spot })?.id ?? '';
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
            depthMm: model.depthMm,
          }}
          save={({ serial, externalId, depthMm, ...rest }) =>
            edit((e) =>
              e.update('devices', device.id, {
                ...rest,
                ...(depthMm !== model.depthMm && {
                  model: { ...model, depthMm, depthSource: depthMm === null ? 'unknown' : 'measured' },
                }),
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
              <NumberField
                label={t('depth')}
                unit="mm"
                min={1}
                max={3000}
                step="any"
                value={value.depthMm}
                hint={t('measuredDepthHint')}
                onChange={(depthMm) => set({ depthMm })}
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
      <ModelUpdate net={net} rack={rack} device={device} />
      {canEdit && (
        <MoveForm
          key={[device.rackId, device.mount, device.positionU, device.shelfDeviceId, device.xMm].join('|')}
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
      <ShelfSection net={net} rack={rack} device={device} />
      <ModulesSection net={net} device={device} />
    </section>
  );
}

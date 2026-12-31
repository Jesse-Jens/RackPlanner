import {
  checkPlacement,
  dataPorts,
  displayU,
  hasSettings,
  isPlaceable,
  isVertical,
  loadPercent,
  type NetworkIndex,
  powerLoads,
  powerNodes,
  spotForCopy,
  uRange,
} from '@rackplanner/core';
import type { Device, Dossier, Mount, Rack } from '@rackplanner/schema';
import { useState } from 'react';
import { byName, feedText, wattsText } from '../describe.ts';
import { NAMES, nameOf, type Translate } from '../i18n.ts';
import { navigate } from '../router.ts';
import { useCanEdit, useShows, useStore, useTranslate } from '../store.ts';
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
import { openPortTable, openRack, viewUrl } from '../workspace/view.ts';
import { Issues, modelName } from './Issues.tsx';
import { ModelUpdate, ModulesSection, ShelfSection } from './ModelPanels.tsx';
import { OutageButton } from './PathPanels.tsx';
import { freeName } from './PlacePanels.tsx';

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

/** Where a device gets its power, and how much it uses or has to supply. */
function powerFacts(net: NetworkIndex, device: Device, t: Translate): [string, React.ReactNode][] {
  const node = powerNodes(net).get(device.id);
  if (!node) return [];
  const { feeds, outlets, inlets } = node;
  const { maxWatts } = device.model.power;
  const facts: [string, React.ReactNode][] = [];
  if (inlets > 0) {
    const lines = feeds.map((feed) => <div key={feed.inletId}>{feedText(net, feed, node, t)}</div>);
    facts.push([t('supply'), feeds.length === 0 ? t('notRecorded') : lines]);
  }
  if (outlets === 0) {
    if (maxWatts !== null) facts.push([t('maximum'), wattsText(maxWatts)]);
    if (device.measuredWatts !== null) facts.push([t('measured'), wattsText(device.measuredWatts)]);
    return facts;
  }
  const load = powerLoads(net).find((l) => l.device.id === device.id);
  if (!load) return facts;
  const share = (watts: number) => {
    const percent = loadPercent(load, watts);
    return wattsText(watts) + (percent === null ? '' : `, ${percent}%`);
  };
  facts.push([t('canSupply'), maxWatts === null ? t('unknown') : wattsText(maxWatts)]);
  if (load.consumers.length > 0) facts.push([t('maximumBehind'), share(load.maxWatts)]);
  if (load.measuredWatts !== null) facts.push([t('measured'), share(load.measuredWatts)]);
  return facts;
}

export function DevicePanel(props: { net: NetworkIndex; dossier: Dossier; rack: Rack; device: Device }) {
  const { net, dossier, rack, device } = props;
  const t = useTranslate();
  const canEdit = useCanEdit();
  const { internal } = useShows();
  const { language, edit, select, notify } = useStore();
  const [editing, setEditing] = useState(false);
  const { model } = device;
  const devices = net.devicesByRack.get(rack.id) ?? [];
  const ports = net.portsByOwner.get(device.id) ?? [];
  const ends = ports.flatMap((p) => net.endByPort.get(p.id) ?? []);
  const cables = new Set(ends.map((e) => e.cableId)).size;
  const patchable = dataPorts(device, ports).length > 1;
  const range = uRange(device);
  const shown = range && [displayU(rack, range.low), displayU(rack, range.high)].toSorted((a, b) => a - b);

  const facts: [string, React.ReactNode][] = [
    [t('model'), modelName(device)],
    [t('position'), shown ? `U${shown[0] === shown[1] ? shown[0] : shown.join('-')}` : '–'],
    [t('mount'), nameOf(NAMES.mount, device.mount, language)],
  ];
  if (model.depthMm !== null) {
    const source = nameOf(NAMES.depthSource, model.depthSource, language).toLowerCase();
    facts.push([t('depth'), `${model.depthMm} mm, ${source}`]);
  } else if (internal) facts.push([t('depth'), t('depthUnknown')]);
  if (ports.length > 0) facts.push([t('portsInUse'), `${ends.length} / ${ports.length}`]);
  const mono = (text: string) => <span className="mono">{text}</span>;
  if (device.managementIp) facts.push([t('managementIp'), mono(device.managementIp)]);
  if (device.mac) facts.push([t('mac'), mono(device.mac)]);
  if (device.serial) facts.push([t('serial'), mono(device.serial)]);
  if (device.externalId) facts.push([t('externalId'), device.externalId]);
  if (internal) facts.push(...powerFacts(net, device, t));
  if (device.notes) facts.push([t('notes'), device.notes]);

  const duplicate = () => {
    const spot = spotForCopy(rack, devices, device);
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
            measuredWatts: device.measuredWatts,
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
              {powerNodes(net).has(device.id) && (
                <NumberField
                  label={t('measuredPower')}
                  unit="W"
                  min={0}
                  max={100_000}
                  step="any"
                  value={value.measuredWatts}
                  hint={t('measuredPowerHint')}
                  onChange={(measuredWatts) => set({ measuredWatts })}
                />
              )}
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
      {internal && (
        <>
          <Issues issues={checkPlacement(rack, devices, device)} net={net} rack={rack} />
          <ModelUpdate net={net} rack={rack} device={device} />
        </>
      )}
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
        <button type="button" aria-keyshortcuts="Z" onClick={() => openRack(rack.id, { view: 'selection' })}>
          {t('zoomSelection')}
        </button>
        {ports.length > 0 && <OutageButton cause={{ kind: 'device', id: device.id }} />}
        {canEdit && (
          <>
            <button type="button" aria-keyshortcuts="E" onClick={() => setEditing(true)}>
              {t('edit')}
            </button>
            <button type="button" aria-keyshortcuts="D" onClick={duplicate}>
              {t('duplicate')}
            </button>
            {ports.some(hasSettings) && (
              <button type="button" onClick={() => openPortTable(device.id)}>
                {t('configurePorts')}
              </button>
            )}
            {patchable && (
              <button
                type="button"
                onClick={() =>
                  navigate(`${viewUrl('entry')}&tab=patch&from=${encodeURIComponent(device.id)}`)
                }
              >
                {t('bulkPatch')}
              </button>
            )}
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

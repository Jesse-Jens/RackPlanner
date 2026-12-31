import {
  cachedLayout,
  checkPlacement,
  fitModule,
  fittingsOf,
  freeOnShelf,
  hasNewerModel,
  isPlaceable,
  lostPorts,
  matchesText,
  modulePorts,
  modulesFor,
  type NetworkIndex,
  type PlacedItem,
  type Rescue,
  sameConnector,
  updatedModel,
  withModule,
} from '@rackplanner/core';
import type {
  Device,
  DeviceModelDefinition,
  ModuleBay,
  ModuleDefinition,
  Port,
  Rack,
} from '@rackplanner/schema';
import { useEffect, useState } from 'react';
import { portCounts } from '../describe.ts';
import { NAMES, nameOf } from '../i18n.ts';
import { useLibrary, useModel } from '../library.ts';
import { useRole } from '../session.ts';
import { useStore, useTranslate } from '../store.ts';
import { Dialog, SelectField } from '../ui.tsx';
import { Issues } from './Issues.tsx';
import { ModelPicker } from './ModelPicker.tsx';

/**
 * Asks what happens to cables whose port disappears, before a model is changed. Nothing is thrown away
 * without the person saying so.
 */
function RescueDialog(props: {
  net: NetworkIndex;
  device: Device;
  model: DeviceModelDefinition;
  lost: readonly Port[];
  doneText: string;
  onClose: () => void;
}) {
  const { net, device, model, lost, doneText, onClose } = props;
  const t = useTranslate();
  const { edit } = useStore();
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const current = new Map((net.portsByOwner.get(device.id) ?? []).map((p) => [p.modelKey, p]));
  const lostKeys = new Set(lost.map((p) => p.modelKey));
  const inUse = (key: string) => {
    const port = current.get(key);
    return port !== undefined && !lostKeys.has(key) && net.endByPort.has(port.id);
  };
  const taken = new Set(Object.values(answers));
  const free = cachedLayout(model).ports.filter((p) => !inUse(p.key));
  const answerOf = (port: Port) => answers[port.modelKey] ?? '';
  const complete = lost.every((p) => answerOf(p) !== '');

  return (
    <Dialog title={t('lostPortsTitle')} wide onClose={onClose}>
      <p>{t('lostPortsText', { name: device.name })}</p>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          const rescue: Rescue = {};
          for (const port of lost) {
            const answer = answerOf(port);
            rescue[port.modelKey] =
              answer === 'remove' || answer === 'loose' ? answer : { moveTo: answer.slice('to:'.length) };
          }
          if (edit((e) => e.changeModel(device.id, model, rescue), doneText)) onClose();
        }}
      >
        {lost.map((port) => {
          const cable = net.cables.get(net.endByPort.get(port.id)?.cableId ?? '');
          // A cable without any known end would be gone from every view, so then there is nothing to keep.
          const heldElsewhere = (net.endsByCable.get(cable?.id ?? '') ?? []).some(
            (end) => end.portId !== null && end.portId !== port.id,
          );
          const targets = free.filter((p) => sameConnector(port.portType, p.portType));
          return (
            <SelectField
              key={port.id}
              label={t('lostPort', { port: port.name, cable: cable?.label || '–' })}
              value={answerOf(port)}
              options={[
                ['', t('choose'), true],
                ...targets.map((p) => {
                  const value = `to:${p.key}`;
                  return [
                    value,
                    t('plugInto', { port: p.name }),
                    taken.has(value) && answerOf(port) !== value,
                  ] as const;
                }),
                ...(heldElsewhere ? [['loose', t('keepLoose')] as const] : []),
                ['remove', t('removeCable')],
              ]}
              onChange={(value) => setAnswers((old) => ({ ...old, [port.modelKey]: value }))}
            />
          );
        })}
        <div className="actions">
          <button type="submit" className="primary" disabled={!complete}>
            {t('apply')}
          </button>
          <button type="button" onClick={onClose}>
            {t('cancel')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** Changes the model of a placed device, and first asks about cables when there is something to ask. */
function useModelChange(net: NetworkIndex, device: Device) {
  const { edit } = useStore();
  const [asking, setAsking] = useState<{
    model: DeviceModelDefinition;
    lost: Port[];
    doneText: string;
  } | null>(null);
  const change = (model: DeviceModelDefinition, doneText: string) => {
    const lost = lostPorts(net, device, model);
    if (lost.length > 0) setAsking({ model, lost, doneText });
    else edit((e) => e.changeModel(device.id, model), doneText);
  };
  const dialog = asking && (
    <RescueDialog net={net} device={device} {...asking} onClose={() => setAsking(null)} />
  );
  return { change, dialog };
}

/** Offers a newer version of the model from the library. Never changes a placed device by itself. */
export function ModelUpdate({ net, rack, device }: { net: NetworkIndex; rack: Rack; device: Device }) {
  const t = useTranslate();
  const { canEdit } = useRole();
  const library = useModel(device.modelId);
  const { change, dialog } = useModelChange(net, device);
  if (!library || !hasNewerModel(device.model, library.definition)) return null;
  const next = updatedModel(device.model, library.definition);
  const devices = net.devicesByRack.get(rack.id) ?? [];
  const issues = checkPlacement(rack, devices, { ...device, model: next });
  return (
    <div className="proposal">
      <p>{t('newerModel')}</p>
      {!isPlaceable(issues) && <Issues issues={issues} net={net} rack={rack} />}
      {canEdit && (
        <button
          type="button"
          disabled={!isPlaceable(issues)}
          onClick={() => change(next, t('modelUpdated', { name: device.name }))}
        >
          {t('updateModel')}
        </button>
      )}
      {dialog}
    </div>
  );
}

const moduleName = (m: ModuleDefinition) => `${m.vendor} ${m.model}`.trim();

/** The slots of a device with what is in them. */
export function ModulesSection({ net, device }: { net: NetworkIndex; device: Device }) {
  const t = useTranslate();
  const { canEdit } = useRole();
  const { language } = useStore();
  const { change, dialog } = useModelChange(net, device);
  const [filling, setFilling] = useState<ModuleBay | null>(null);
  const bays = device.model.moduleBays;
  if (bays.length === 0) return null;
  const install = (bay: ModuleBay, module: ModuleDefinition | null) => {
    setFilling(null);
    const text = module
      ? t('moduleInstalled', { name: moduleName(module), bay: bay.name })
      : t('moduleRemoved', { bay: bay.name });
    change(withModule(device.model, bay.id, module), text);
  };
  return (
    <section>
      <h3>{t('moduleSlots')}</h3>
      <ul className="rows">
        {bays.map((bay) => (
          <li key={bay.id}>
            <span>
              {bay.name}
              <small>
                {bay.module
                  ? [
                      moduleName(bay.module),
                      portCounts(Object.fromEntries(modulePorts(bay.module)), language),
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : `${t('emptySlot')}${bay.kind ? `, ${nameOf(NAMES.moduleKind, bay.kind, language).toLowerCase()}` : ''}`}
              </small>
            </span>
            {canEdit && (
              <span className="actions">
                <button
                  type="button"
                  onClick={() => setFilling(bay)}
                  aria-label={`${t(bay.module ? 'replace' : 'fill')}: ${bay.name}`}
                >
                  {t(bay.module ? 'replace' : 'fill')}
                </button>
                {bay.module && (
                  <button
                    type="button"
                    onClick={() => install(bay, null)}
                    aria-label={`${t('takeOut')}: ${bay.name}`}
                  >
                    {t('takeOut')}
                  </button>
                )}
              </span>
            )}
          </li>
        ))}
      </ul>
      {filling && (
        <ModuleDialog
          device={device}
          bay={filling}
          onClose={() => setFilling(null)}
          onChoose={(module) => install(filling, module)}
        />
      )}
      {dialog}
    </section>
  );
}

const MODULES_SHOWN = 30;

function ModuleDialog(props: {
  device: Device;
  bay: ModuleBay;
  onClose: () => void;
  onChoose: (module: ModuleDefinition) => void;
}) {
  const { device, bay, onClose, onChoose } = props;
  const t = useTranslate();
  const { language } = useStore();
  const { vendor } = device.model;
  const modules = useLibrary((s) => s.modules.get(vendor));
  const fetchModules = useLibrary((s) => s.fetchModules);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');
  useEffect(() => {
    void fetchModules(vendor).then((list) => setFailed(list === null));
  }, [fetchModules, vendor]);
  const found = modulesFor(modules ?? [], bay.kind, device.model).filter(({ module: { definition: d } }) =>
    matchesText(`${d.vendor} ${d.model} ${d.partNumber ?? ''}`, query),
  );
  return (
    <Dialog title={t('chooseModule', { bay: bay.name })} onClose={onClose}>
      <p>{t('chooseModuleText')}</p>
      <input
        type="search"
        value={query}
        placeholder={t('searchModel')}
        aria-label={t('searchModel')}
        onChange={(e) => setQuery(e.target.value)}
      />
      {failed && <p className="issue">{t('libraryFailed')}</p>}
      {!modules && !failed && <p>{t('loading')}</p>}
      {modules && found.length === 0 && <p>{t('nothingFound')}</p>}
      <ul className="models">
        {found.slice(0, MODULES_SHOWN).map(({ module: { id, definition }, likely }) => {
          const fitted = fitModule(definition, bay);
          return (
            <li key={id}>
              <button type="button" disabled={!fitted} onClick={() => fitted && onChoose(fitted)}>
                <span>{moduleName(definition)}</span>
                <span className="model-size">
                  {portCounts(Object.fromEntries(modulePorts(definition)), language) ||
                    nameOf(NAMES.moduleKind, definition.kind, language)}
                </span>
                {likely && <span className="verdict verdict--ok">{t('sameSeries')}</span>}
                {!fitted && <span className="verdict verdict--error">{t('tooWide')}</span>}
              </button>
            </li>
          );
        })}
      </ul>
      {found.length > MODULES_SHOWN && <p>{t('moreModels')}</p>}
    </Dialog>
  );
}

/** What stands on a shelf, and room for more. */
export function ShelfSection({ net, rack, device }: { net: NetworkIndex; rack: Rack; device: Device }) {
  const t = useTranslate();
  const { canEdit } = useRole();
  const { edit, select } = useStore();
  const [adding, setAdding] = useState(false);
  if (device.model.category !== 'shelf') return null;
  const devices = net.devicesByRack.get(rack.id) ?? [];
  const riders = devices.filter((d) => d.shelfDeviceId === device.id);
  const spotFor = (model: DeviceModelDefinition): Omit<PlacedItem, 'id' | 'model'> => ({
    mount: 'shelf',
    shelfDeviceId: device.id,
    positionU: device.positionU,
    xMm: freeOnShelf(device, devices, model.widthMm) ?? 0,
  });
  return (
    <section>
      <h3>{t('onThisShelf')}</h3>
      {riders.length === 0 && <p>{t('shelfEmpty')}</p>}
      <ul className="rows">
        {riders.map((d) => (
          <li key={d.id}>
            <button type="button" className="row-button" onClick={() => select({ kind: 'device', id: d.id })}>
              {d.name}
            </button>
          </li>
        ))}
      </ul>
      {canEdit && !adding && (
        <button type="button" onClick={() => setAdding(true)}>
          {t('putOnShelf')}
        </button>
      )}
      {adding && (
        <ModelPicker
          net={net}
          rack={rack}
          accepts={(m) => fittingsOf(m).includes('shelf')}
          check={(model) => checkPlacement(rack, devices, { ...spotFor(model), id: 'new-device', model })}
          place={(model, name) => {
            const { definition } = model;
            const spot = { ...spotFor(definition), rackId: rack.id, modelId: model.id };
            const done = edit(
              (e) => e.addDevice({ ...spot, name, model: definition }),
              t('placed', { name }),
            );
            if (done) setAdding(false);
          }}
        />
      )}
    </section>
  );
}

/** Upright power strips do not take rack units, so they are added to the rack as a whole. */
export function UprightSection({ net, rack }: { net: NetworkIndex; rack: Rack }) {
  const t = useTranslate();
  const { canEdit } = useRole();
  const { edit, select } = useStore();
  const [adding, setAdding] = useState(false);
  const devices = net.devicesByRack.get(rack.id) ?? [];
  const strips = devices.filter((d) => d.mount === 'vertical_rear');
  const spotOn = (xMm: number) =>
    ({ mount: 'vertical_rear', shelfDeviceId: null, positionU: 1, xMm }) as const;
  /** The left side, unless that is taken and the right side is not. */
  const spotFor = (model: DeviceModelDefinition) => {
    const fits = (xMm: number) =>
      isPlaceable(checkPlacement(rack, devices, { ...spotOn(xMm), id: 'new-device', model }));
    return spotOn(!fits(-1) && fits(1) ? 1 : -1);
  };
  return (
    <section>
      <h3>{t('uprightStrips')}</h3>
      {strips.length === 0 && !adding && <p>{t('noUprightStrips')}</p>}
      <ul className="rows">
        {strips.map((d) => (
          <li key={d.id}>
            <button type="button" className="row-button" onClick={() => select({ kind: 'device', id: d.id })}>
              {d.name}
            </button>
          </li>
        ))}
      </ul>
      {canEdit && !adding && (
        <button type="button" onClick={() => setAdding(true)}>
          {t('addUprightStrip')}
        </button>
      )}
      {adding && (
        <ModelPicker
          net={net}
          rack={rack}
          accepts={(m) => fittingsOf(m).includes('upright')}
          check={(model) => checkPlacement(rack, devices, { ...spotFor(model), id: 'new-device', model })}
          place={(model, name) => {
            const { definition } = model;
            const spot = { ...spotFor(definition), rackId: rack.id, modelId: model.id };
            const done = edit(
              (e) => e.addDevice({ ...spot, name, model: definition }),
              t('placed', { name }),
            );
            if (done) setAdding(false);
          }}
        />
      )}
    </section>
  );
}

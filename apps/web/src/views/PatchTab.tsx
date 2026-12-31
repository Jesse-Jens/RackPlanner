import { displayU, isDone, type NetworkIndex, type PatchStep, patchInstruction } from '@rackplanner/core';
import type { Device, Dossier } from '@rackplanner/schema';
import { byName, stepText } from '@rackplanner/text';
import { useMemo, useState } from 'react';
import type { CameraFocus } from '../scene/CameraRig.tsx';
import { portSpot } from '../scene/compare.ts';
import type { Pick } from '../scene/picking.ts';
import { StepScene } from '../scene/StepScene.tsx';
import { type Highlight, useCanEdit, useShows, useStore, useTranslate } from '../store.ts';
import { SelectField } from '../ui.tsx';
import { openRack } from '../workspace/view.ts';

const NOTHING = { portIds: new Set<string>(), cableIds: new Set<string>(), deviceIds: new Set<string>() };

interface Look {
  rackId: string;
  camera: CameraFocus;
}

const knownPorts = (step: PatchStep) => step.portIds.filter((id) => id !== null);
const litOf = (step: PatchStep): Highlight => ({
  ...NOTHING,
  cableIds: new Set([step.cable.id]),
  portIds: new Set(knownPorts(step)),
});

/** One numbered step per cable. Ticking a step says that the cable is in. */
export function PatchTab({ net, dossier }: { net: NetworkIndex; dossier: Dossier }) {
  const t = useTranslate();
  const groups = useMemo(() => patchInstruction(net, dossier), [net, dossier]);
  const steps = useMemo(() => groups.flatMap((g) => g.steps), [groups]);
  const done = steps.filter(isDone).length;
  const [all, setAll] = useState(done === steps.length);
  // What was ticked just now stays in the list, so the next step does not jump under the pointer.
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [onlyRack, setOnlyRack] = useState('');
  const [chosenId, setChosen] = useState<string | null>(null);
  const [end, setEnd] = useState<number | null>(null);
  const racks = dossier.racks.toSorted(byName);
  const [look, setLook] = useState<Look>({
    rackId: useStore.getState().rackId ?? racks[0]?.id ?? '',
    camera: { side: 'front', items: null },
  });
  const chosen = steps.find((s) => s.cable.id === chosenId) ?? null;
  const shown = groups
    .filter((g) => !onlyRack || g.device?.rackId === onlyRack)
    .map((g) => ({ ...g, steps: g.steps.filter((s) => all || !isDone(s) || ticked.has(s.cable.id)) }))
    .filter((g) => g.steps.length > 0);

  /** Points the camera at one end of the cable, or at all of it. */
  const show = (step: PatchStep, which: number | null) => {
    setEnd(which);
    const portId = which === null ? knownPorts(step).find((id) => portSpot(net, id)) : step.portIds[which];
    const spot = portSpot(net, portId ?? null);
    if (!spot || !portId) return;
    const deviceId = net.ports.get(portId)?.deviceId ?? '';
    const items = which === null ? litOf(step) : { ...NOTHING, deviceIds: new Set([deviceId]) };
    setLook({ rackId: spot.rackId, camera: { side: spot.side, items } });
  };
  const choose = (step: PatchStep) => {
    if (step.cable.id === chosenId) {
      setChosen(null);
      return setLook({ ...look, camera: { side: look.camera.side, items: null } });
    }
    setChosen(step.cable.id);
    show(step, null);
  };
  const pick = (hit: Pick | null) => {
    const cableId = hit?.kind === 'cable' ? hit.id : net.endByPort.get(hit?.id ?? '')?.cableId;
    const step = steps.find((s) => s.cable.id === cableId);
    if (step && step !== chosen) choose(step);
  };
  const filter = (everything: boolean) => {
    setAll(everything);
    setTicked(new Set());
  };
  if (steps.length === 0) {
    return (
      <div className="checks-page">
        <p>{t('patchNothing')}</p>
      </div>
    );
  }
  const lit = chosen && litOf(chosen);
  const nowhere = chosen !== null && !knownPorts(chosen).some((id) => portSpot(net, id));
  return (
    <div className="compare compare--patch">
      <section className="compare-list" aria-label={t('patchInstruction')}>
        <div className="stack">
          <p>
            <strong role="status">{t('stepsProgress', { done, total: steps.length })}</strong>
          </p>
          <p className="hint">{t('patchHint')}</p>
          <div className="actions" role="group" aria-label={t('filterByStatus')}>
            <button type="button" aria-pressed={!all} onClick={() => filter(false)}>
              {t('stepsToDo', { n: steps.length - done })}
            </button>
            <button type="button" aria-pressed={all} onClick={() => filter(true)}>
              {t('allSteps', { n: steps.length })}
            </button>
          </div>
          {racks.length > 1 && (
            <SelectField
              label={t('rack')}
              value={onlyRack}
              options={[['', t('allRacks')], ...racks.map((r) => [r.id, r.name] as const)]}
              onChange={setOnlyRack}
            />
          )}
        </div>
        {shown.length === 0 && <p>{t('patchAllDone')}</p>}
        {shown.map(({ device, steps: own }) => (
          <section key={device?.id ?? ''} aria-labelledby={`patch-${device?.id ?? 'outside'}`}>
            <h3 id={`patch-${device?.id ?? 'outside'}`}>
              {device ? <DeviceTitle net={net} device={device} /> : t('outsideRacks')}
            </h3>
            <ol className="change-list">
              {own.map((step) => (
                <Step
                  key={step.cable.id}
                  net={net}
                  dossier={dossier}
                  step={step}
                  active={step === chosen}
                  choose={() => choose(step)}
                  onTicked={() => setTicked((old) => new Set(old).add(step.cable.id))}
                />
              ))}
            </ol>
          </section>
        ))}
      </section>
      <section className="pane pane--scene compare-scene" aria-label={t('view3d')}>
        <div className="pane-bar">
          <div className="segments" role="group" aria-label={t('cable')}>
            {[null, 0, 1].map((which) => (
              <button
                key={which}
                type="button"
                disabled={!chosen || (which !== null && !portSpot(net, chosen.portIds[which] ?? null))}
                aria-pressed={chosen !== null && end === which}
                onClick={() => chosen && show(chosen, which)}
              >
                {t(which === null ? 'wholeCable' : which === 0 ? 'from' : 'to')}
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-keyshortcuts="F"
            onClick={() => {
              const side = look.camera.side === 'front' ? 'rear' : 'front';
              setLook({ ...look, camera: { side, items: null } });
            }}
          >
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
        <StepScene
          net={net}
          dossier={dossier}
          rackId={look.rackId}
          lit={lit}
          look={look.camera}
          onPick={pick}
        />
        {(!chosen || nowhere) && <p className="hint scene-hint">{t(nowhere ? 'notIn3d' : 'chooseStep')}</p>}
      </section>
    </div>
  );
}

function DeviceTitle({ net, device }: { net: NetworkIndex; device: Device }) {
  const rack = net.racks.get(device.rackId);
  const u = rack && device.positionU !== null ? `, U${displayU(rack, device.positionU)}` : '';
  return (
    <>
      {device.name}{' '}
      <small>
        {rack?.name}
        {u}
      </small>
    </>
  );
}

function Step(props: {
  net: NetworkIndex;
  dossier: Dossier;
  step: PatchStep;
  active: boolean;
  choose: () => void;
  onTicked: () => void;
}) {
  const { net, dossier, step, active, choose, onTicked } = props;
  const t = useTranslate();
  const canEdit = useCanEdit();
  const shows = useShows();
  const { language, edit, select } = useStore();
  const { cable, number } = step;
  const done = isDone(step);
  const text = stepText({ net, dossier, t, language, shows }, step);
  const tick = (on: boolean) => {
    onTicked();
    edit((e) => e.update('cables', cable.id, { status: on ? 'connected' : 'planned' }));
  };
  const open = () => {
    select({ kind: 'cable', id: cable.id });
    openRack(null, { view: 'selection' });
  };
  return (
    <li className={done ? 'patch-step patch-step--done' : 'patch-step'}>
      <label className="patch-tick">
        <input
          type="checkbox"
          checked={done}
          disabled={!canEdit}
          aria-label={t('stepDone', { n: number })}
          onChange={(e) => tick(e.target.checked)}
        />
        <span aria-hidden="true">{number}</span>
      </label>
      <button type="button" className="change" aria-pressed={active} onClick={choose}>
        <span className="change-head">
          <strong>{cable.label || '–'}</strong>
          <span className="patch-cable">
            <i className="swatch" style={{ background: cable.color }} />
            {[text.kind, text.color, text.length].join(', ')}
          </span>
        </span>
        <span>
          {t('from')} {text.from}
        </span>
        <span>
          {t('to')} {text.to}
        </span>
        {text.endpoint && (
          <span>
            {t('endpoint')}: {text.endpoint}
          </span>
        )}
        {text.config && <span>{text.config}</span>}
      </button>
      {active && (
        <div className="actions change-more">
          <button type="button" onClick={open}>
            {t('openPath')}
          </button>
        </div>
      )}
    </li>
  );
}

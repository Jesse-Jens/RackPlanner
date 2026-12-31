import {
  type Added,
  addBay,
  addBlock,
  addElement,
  addManagementPort,
  cachedLayout,
  duplicatePart,
  EMPTY_MODEL,
  movePart,
  type PartRef,
  partBoxes,
  partIssues,
  removePart,
} from '@rackplanner/core';
import {
  DEPTH_SOURCES,
  DEVICE_CATEGORIES,
  type DepthSource,
  type DeviceModelDefinition,
  type Face,
  LAYOUT_STATUSES,
  type LibraryModel,
  type ModelElement,
  type PortType,
  zDeviceModelDefinition,
  zModelInput,
} from '@rackplanner/schema';
import { NAMES, nameOf } from '@rackplanner/text';
import { useEffect, useRef, useState } from 'react';
import type { ApiFailure } from '../api.ts';
import { useLibrary, useModel } from '../library.ts';
import { guardLeaving, navigate, useQuery } from '../router.ts';
import { ModelPreview } from '../scene/ModelPreview.tsx';
import { useRole } from '../session.ts';
import { useStore, useTranslate } from '../store.ts';
import { Check, Field, Link, NumberField, Problem, RemoveButton, SelectField, TextField } from '../ui.tsx';
import { FaceEditor } from '../views/FaceEditor.tsx';
import { useHistory } from './history.ts';
import { PartForm, partFace, partName } from './PartForms.tsx';

interface Draft {
  definition: DeviceModelDefinition;
  source: string;
  /** The depth has to be chosen, and "unknown" is a choice too. */
  depthChosen: boolean;
}

/** Opens a model from the library, or starts a new one: empty or as a copy. */
export function ModelPage({ id }: { id: string | null }) {
  const t = useTranslate();
  const from = new URLSearchParams(useQuery()).get('from');
  const model = useModel(id ?? from);
  if (model === undefined) return <p className="empty-state">{t('loading')}</p>;
  if (model === null && (id || from)) return <p className="empty-state">{t('pageNotFound')}</p>;
  if (id && model) {
    const { definition, source } = model;
    return (
      <Builder
        key={`${id}|${model.version}`}
        saved={model}
        start={{ definition, source, depthChosen: true }}
      />
    );
  }
  if (!model)
    return <Builder saved={null} start={{ definition: EMPTY_MODEL, source: '', depthChosen: false }} />;
  // A template is only a shape: its depth is a guess and must be chosen again for a real device.
  const copied = model.origin !== 'template';
  const definition: DeviceModelDefinition = {
    ...model.definition,
    model: copied ? t('copyName', { name: model.definition.model }).slice(0, 120) : '',
    layoutStatus: 'approximate',
    ...(!copied && { depthMm: null, depthSource: 'unknown' }),
  };
  return (
    <Builder
      key={`from|${from}`}
      saved={null}
      start={{ definition, source: copied ? model.source : '', depthChosen: copied }}
    />
  );
}

const FAILURES = {
  offline: 'noConnection',
  conflict: 'modelConflict',
  in_use: 'modelInUse',
} as const;

function Builder({ saved, start }: { saved: LibraryModel | null; start: Draft }) {
  const t = useTranslate();
  const language = useStore((s) => s.language);
  const notify = useStore((s) => s.notify);
  const { canEdit } = useRole();
  const { save, remove } = useLibrary.getState();
  const { now, change, undo, redo, canUndo, canRedo } = useHistory(start);
  const [face, setFace] = useState<Face>('front');
  const [selected, setSelected] = useState<PartRef | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const { definition: model, source } = now;
  const editable = canEdit && saved?.origin !== 'template';
  const dirty = editable && canUndo;
  const issues = partIssues(model);
  const wrong = new Set(issues.flatMap((i) => i.parts).filter((p) => p !== null));
  const name = (ref: PartRef | null) => partName(model, ref, language, t('powerInlets'));
  const chosen = selected && partBoxes(model).some((b) => b.ref === selected) ? selected : null;

  const setModel = (next: (m: DeviceModelDefinition) => DeviceModelDefinition, tag?: string) =>
    change((d) => ({ ...d, definition: next(d.definition) }), tag ?? null);
  const set = (values: Partial<DeviceModelDefinition>) =>
    setModel((m) => ({ ...m, ...values }), Object.keys(values).join());
  const put = (result: Added | null) => {
    if (!result) return;
    setModel(() => result.def);
    setSelected(result.ref);
  };

  useEffect(() => (dirty ? guardLeaving(t('leaveUnsaved')) : undefined), [dirty, t]);
  useEffect(() => {
    if (!editable) return;
    const onKey = (event: KeyboardEvent) => {
      const typing = event.target instanceof HTMLElement && event.target.closest('input, textarea, select');
      if (typing || !(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      event.preventDefault();
      if (key === 'y' || event.shiftKey) redo();
      else undo();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editable, undo, redo]);

  const failed = (failure: ApiFailure) => {
    const reason = failure.error === 'other' ? failure.reason : failure.error;
    setProblem(t(FAILURES[reason as keyof typeof FAILURES] ?? 'requestFailed'));
  };

  const submit = async () => {
    const definition = cleaned(model);
    const input = zModelInput.safeParse({ definition, source: source.trim() });
    if (!input.success) {
      const about = [...new Set(input.error.issues.map((i) => i.path.slice(1).join(' ')))];
      return setProblem(t('modelInvalid', { fields: about.join(', ') }));
    }
    setBusy(true);
    const result = await save(saved?.id ?? null, input.data, saved?.version ?? 1);
    setBusy(false);
    if (!result.ok) return failed(result.failure);
    guardLeaving(null);
    notify('ok', t('modelSaved', { name: definition.model }));
    navigate(`/library/${encodeURIComponent(result.data.id)}`, { replace: true });
  };

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    const text = file.size < 1_000_000 ? await file.text() : '';
    try {
      const data = JSON.parse(text);
      const parsed = zDeviceModelDefinition.parse(data);
      const from = typeof data.source === 'string' ? data.source.slice(0, 500) : '';
      change(() => ({ definition: parsed, source: from, depthChosen: true }));
      setProblem(null);
    } catch {
      setProblem(t('importFailed'));
    }
  };

  return (
    <main className="builder">
      <div className="builder-bar">
        <Link to="/library">{t('backToLibrary')}</Link>
        <h2>{`${model.vendor} ${model.model}`.trim() || t('newModel')}</h2>
        <span className="tag">
          {issues.length > 0 ? t('draft') : nameOf(NAMES.layoutStatus, model.layoutStatus, language)}
        </span>
        <div className="actions">
          {editable && (
            <>
              <button type="button" onClick={undo} disabled={!canUndo}>
                {t('undo')}
              </button>
              <button type="button" onClick={redo} disabled={!canRedo}>
                {t('redo')}
              </button>
              <label className="button">
                {t('importJson')}
                <input
                  type="file"
                  accept=".json,application/json"
                  className="visually-hidden"
                  onChange={(e) => {
                    void readFile(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
            </>
          )}
          <button type="button" onClick={() => download(cleaned(model), source)}>
            {t('exportJson')}
          </button>
          {canEdit && saved && (
            <Link to={`/library/new?from=${encodeURIComponent(saved.id)}`} className="button">
              {t(saved.origin === 'template' ? 'useTemplate' : 'duplicate')}
            </Link>
          )}
          {editable && saved?.origin === 'own' && (
            <RemoveButton
              warning={t('removeModelText')}
              confirmLabel={t('remove')}
              onRemove={async () => {
                const result = await remove(saved.id);
                if (!result.ok) return failed(result.failure);
                guardLeaving(null);
                navigate('/library');
              }}
            />
          )}
          {editable && (
            <button
              type="submit"
              form="model-form"
              className="primary"
              disabled={busy || (saved !== null && !dirty)}
            >
              {t(issues.length > 0 ? 'saveDraft' : 'save')}
            </button>
          )}
        </div>
      </div>

      <section className="builder-preview" aria-label={t('preview')}>
        <div className="pane-bar" role="tablist" aria-label={t('side')}>
          {(['front', 'rear'] as const).map((side) => (
            <button
              key={side}
              type="button"
              role="tab"
              aria-selected={face === side}
              onClick={() => setFace(side)}
            >
              {t(side)}
            </button>
          ))}
          {editable && <span className="hint">{t('dragHint')}</span>}
        </div>
        <FaceEditor
          model={model}
          face={face}
          selected={chosen}
          wrong={wrong}
          nameOf={name}
          onSelect={setSelected}
          onMove={
            editable ? (ref, dx, dy) => setModel((m) => movePart(m, ref, dx, dy), `move|${ref}`) : undefined
          }
        />
        <ModelPreview model={model} side={face} />
      </section>

      <form
        id="model-form"
        className="builder-form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Problem>{problem}</Problem>
        {saved?.origin === 'template' && <p className="issue">{t('templateText')}</p>}
        {saved?.origin === 'netbox' && (
          <p className="issue">{t(saved.modified ? 'netboxCorrected' : 'netboxText')}</p>
        )}
        {issues.length > 0 && (
          <div className="issue issue--error">
            <p>{t('draftText')}</p>
            <ul>
              {issues.map((issue) => (
                <li key={`${issue.code}|${issue.parts.join()}`}>
                  {t(`layout_${issue.code}`, {
                    a: name(issue.parts[0] ?? null),
                    b: name(issue.parts[1] ?? null),
                  })}
                </li>
              ))}
            </ul>
          </div>
        )}
        <fieldset className="plain" disabled={!editable}>
          <Housing draft={now} set={set} change={change} />
          <Parts
            model={model}
            face={face}
            selected={chosen}
            name={name}
            onSelect={(ref) => {
              setSelected(ref);
              setFace(partFace(model, ref));
            }}
            onAddBlock={(type) => put(addBlock(model, type, face))}
            onAddManagement={() => put(addManagementPort(model, face))}
            onAddBay={() => put(addBay(model, face))}
            onAddElement={(kind) => put(addElement(model, kind, face))}
          />
          {chosen && (
            <section className="stack">
              <div className="section-head">
                <h3>{name(chosen)}</h3>
                <div className="actions">
                  <button type="button" onClick={() => put(duplicatePart(model, chosen))}>
                    {t('duplicate')}
                  </button>
                  <button
                    type="button"
                    className="danger"
                    onClick={() => {
                      setModel((m) => removePart(m, chosen));
                      setSelected(null);
                    }}
                  >
                    {t('remove')}
                  </button>
                </div>
              </div>
              <PartForm model={model} selected={chosen} change={setModel} />
            </section>
          )}
          <Power model={model} set={set} />
        </fieldset>
      </form>
    </main>
  );
}

/** Names per port are typed as text; blank lines at the end are not names. */
function cleaned(model: DeviceModelDefinition): DeviceModelDefinition {
  return {
    ...model,
    vendor: model.vendor.trim(),
    model: model.model.trim(),
    blocks: model.blocks.map((block) => {
      if (!block.names) return block;
      const names = block.names.map((n) => n.trim());
      while (names.at(-1) === '') names.pop();
      const { names: _, ...rest } = block;
      return names.length > 0 ? { ...rest, names } : rest;
    }),
  };
}

function download(model: DeviceModelDefinition, source: string): void {
  const data = JSON.stringify({ ...model, ...(source && { source }) }, null, 2);
  const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${`${model.vendor} ${model.model}`.trim().replace(/[^\p{L}\p{N}.+-]+/gu, '-') || 'model'}.json`;
  link.click();
  URL.revokeObjectURL(url);
}

const INLETS = ['c14', 'c20', 'dc', 'power-other'] as const;

function Housing(props: {
  draft: Draft;
  set: (values: Partial<DeviceModelDefinition>) => void;
  change: (next: (draft: Draft) => Draft, tag?: string) => void;
}) {
  const { draft, set, change } = props;
  const { definition: model, source, depthChosen } = draft;
  const t = useTranslate();
  const language = useStore((s) => s.language);
  const vendors = useVendors();
  const inRack = model.uHeight > 0;
  return (
    <>
      <section className="stack">
        <h3>{t('model')}</h3>
        <div className="form">
          <TextField
            label={t('vendor')}
            value={model.vendor}
            maxLength={80}
            list={vendors}
            onChange={(vendor) => set({ vendor })}
          />
          <TextField
            label={t('modelName')}
            value={model.model}
            required
            onChange={(value) => set({ model: value })}
          />
          <TextField
            label={t('partNumber')}
            value={model.partNumber ?? ''}
            maxLength={80}
            onChange={(partNumber) => set({ partNumber: partNumber || undefined })}
          />
          <SelectField
            label={t('category')}
            value={model.category}
            options={DEVICE_CATEGORIES.map((c) => [c, nameOf(NAMES.category, c, language)] as const)}
            onChange={(category) => set({ category })}
          />
          <SelectField
            label={t('layoutStatus')}
            value={model.layoutStatus}
            options={LAYOUT_STATUSES.map((s) => [s, nameOf(NAMES.layoutStatus, s, language)] as const)}
            hint={t('layoutStatusHint')}
            onChange={(layoutStatus) => set({ layoutStatus })}
          />
          <TextField
            label={t('sourceField')}
            value={source}
            maxLength={500}
            hint={t('sourceHint')}
            onChange={(value) => change((d) => ({ ...d, source: value }), 'source')}
          />
        </div>
      </section>
      <section className="stack">
        <h3>{t('housing')}</h3>
        <div className="form">
          <NumberField
            label={t('heightU')}
            value={model.uHeight}
            min={0}
            max={52}
            required
            hint={t('zeroUHint')}
            onChange={(u) => {
              if (u === null || u < 0) return;
              const uHeight = Math.min(52, Math.round(u));
              set({
                uHeight,
                heightMm: uHeight === 0 ? (model.heightMm ?? 44) : undefined,
                ...(uHeight === 0 && { ears: false }),
              });
            }}
          />
          {!inRack && (
            <NumberField
              label={t('height')}
              unit="mm"
              min={1}
              max={3000}
              step="any"
              required
              value={model.heightMm ?? null}
              onChange={(heightMm) => heightMm && heightMm > 0 && set({ heightMm })}
            />
          )}
          <NumberField
            label={t('width')}
            unit="mm"
            min={1}
            max={482.6}
            step="any"
            required
            value={model.widthMm}
            hint={t('widthHint')}
            onChange={(widthMm) => widthMm && widthMm > 0 && set({ widthMm: Math.min(482.6, widthMm) })}
          />
          <Field label={t('depthFrom')}>
            <select
              required
              value={depthChosen ? model.depthSource : ''}
              onChange={(e) => {
                const depthSource = e.target.value as DepthSource;
                change((d) => {
                  const known = d.definition.depthMm ?? 300;
                  const depthMm = depthSource === 'unknown' ? null : known;
                  return { ...d, depthChosen: true, definition: { ...d.definition, depthSource, depthMm } };
                });
              }}
            >
              <option value="" disabled>
                {t('choose')}
              </option>
              {DEPTH_SOURCES.map((s) => (
                <option key={s} value={s}>
                  {nameOf(NAMES.depthSource, s, language)}
                </option>
              ))}
            </select>
          </Field>
          {model.depthSource !== 'unknown' && (
            <NumberField
              label={t('depth')}
              unit="mm"
              min={1}
              max={3000}
              step="any"
              required
              value={model.depthMm}
              onChange={(depthMm) => depthMm && depthMm > 0 && set({ depthMm })}
            />
          )}
          <NumberField
            label={t('backClearance')}
            unit="mm"
            min={0}
            max={500}
            step="any"
            value={model.backClearanceMm}
            hint={t('backClearanceHint')}
            onChange={(backClearanceMm) => set({ backClearanceMm })}
          />
          <Field label={t('color')}>
            <input type="color" value={model.color} onChange={(e) => set({ color: e.target.value })} />
          </Field>
          {inRack && <Check label={t('ears')} checked={model.ears} onChange={(ears) => set({ ears })} />}
        </div>
      </section>
    </>
  );
}

function Power(props: {
  model: DeviceModelDefinition;
  set: (values: Partial<DeviceModelDefinition>) => void;
}) {
  const { set } = props;
  const { power } = props.model;
  const t = useTranslate();
  const language = useStore((s) => s.language);
  const setPower = (values: Partial<typeof power>) => set({ power: { ...power, ...values } });
  return (
    <section className="stack">
      <h3>{t('power')}</h3>
      <div className="form">
        <SelectField
          label={t('addInlet')}
          value=""
          options={[
            ['', t('choose'), true],
            ...INLETS.map((i) => [i, nameOf(NAMES.portType, i, language), power.inlets.length >= 8] as const),
          ]}
          onChange={(inlet) => inlet !== '' && setPower({ inlets: [...power.inlets, inlet] })}
        />
        <div className="chips">
          {power.inlets.length === 0 && t('noInlets')}
          {power.inlets.map((inlet, i) => (
            <button
              // biome-ignore lint/suspicious/noArrayIndexKey: inlets are only known by their place
              key={i}
              type="button"
              aria-label={`${t('remove')}: ${nameOf(NAMES.portType, inlet, language)} ${i + 1}`}
              onClick={() => setPower({ inlets: power.inlets.filter((_, j) => j !== i) })}
            >
              {nameOf(NAMES.portType, inlet, language)} ×
            </button>
          ))}
        </div>
        <NumberField
          label={t('maxPower')}
          unit="W"
          min={0}
          step="any"
          value={power.maxWatts}
          onChange={(w) => setPower({ maxWatts: w && w > 0 ? w : null })}
        />
        <NumberField
          label={t('poeBudget')}
          unit="W"
          min={0}
          step="any"
          value={power.poeBudgetWatts}
          onChange={(w) => setPower({ poeBudgetWatts: w && w > 0 ? w : null })}
        />
      </div>
    </section>
  );
}

function useVendors(): string[] {
  const models = useLibrary((s) => s.models);
  const load = useLibrary((s) => s.load);
  const asked = useRef(false);
  useEffect(() => {
    if (!models && !asked.current) {
      asked.current = true;
      void load();
    }
  }, [models, load]);
  return [...new Set(models?.map((m) => m.vendor).filter(Boolean))].toSorted();
}

const BLOCK_GROUPS: readonly { label: 'network' | 'consoleUsb' | 'outlets'; types: readonly PortType[] }[] = [
  {
    label: 'network',
    types: [
      'rj45',
      'sfp',
      'sfp+',
      'sfp28',
      'sfp56',
      'qsfp+',
      'qsfp28',
      'qsfp56',
      'qsfp-dd',
      'osfp',
      'lc-duplex',
      'sc',
      'st',
    ],
  },
  { label: 'consoleUsb', types: ['console-rj45', 'console-usb', 'usb-a', 'usb-c', 'other'] },
  { label: 'outlets', types: ['c13', 'c19', 'schuko'] },
];
const ELEMENTS: readonly ModelElement['kind'][] = [
  'display',
  'vent',
  'drive-bay',
  'fan',
  'brush',
  'cable-ring',
  'label',
];

function Parts(props: {
  model: DeviceModelDefinition;
  face: Face;
  selected: PartRef | null;
  name: (ref: PartRef) => string;
  onSelect: (ref: PartRef) => void;
  onAddBlock: (type: PortType) => void;
  onAddManagement: () => void;
  onAddBay: () => void;
  onAddElement: (kind: ModelElement['kind']) => void;
}) {
  const { model, face, selected, name, onSelect, onAddBlock, onAddManagement, onAddBay, onAddElement } =
    props;
  const t = useTranslate();
  const language = useStore((s) => s.language);
  const boxes = partBoxes(model);
  const count = cachedLayout(model).ports.length;
  return (
    <section className="stack">
      <h3>{t('parts')}</h3>
      <Field label={t(face === 'front' ? 'addToFront' : 'addToRear')}>
        <select
          value=""
          onChange={(e) => {
            const [kind, value] = e.target.value.split('|') as [string, string];
            if (kind === 'block') onAddBlock(value as PortType);
            if (kind === 'management') onAddManagement();
            if (kind === 'bay') onAddBay();
            if (kind === 'element') onAddElement(value as ModelElement['kind']);
          }}
        >
          <option value="" disabled>
            {t('choose')}
          </option>
          {BLOCK_GROUPS.map((group) => (
            <optgroup key={group.label} label={t(group.label)}>
              {group.types.map((type) => (
                <option key={type} value={`block|${type}`}>
                  {nameOf(NAMES.portType, type, language)}
                </option>
              ))}
            </optgroup>
          ))}
          <optgroup label={t('otherParts')}>
            <option value="management|">{t('managementPort')}</option>
            <option value="bay|">{t('moduleSlot')}</option>
            {ELEMENTS.map((kind) => (
              <option key={kind} value={`element|${kind}`}>
                {nameOf(NAMES.element, kind, language)}
              </option>
            ))}
          </optgroup>
        </select>
      </Field>
      {boxes.length === 0 ? (
        <p>{t('noParts')}</p>
      ) : (
        <ul className="part-list">
          {boxes.map((box) => (
            <li key={box.ref}>
              <button type="button" aria-pressed={box.ref === selected} onClick={() => onSelect(box.ref)}>
                {name(box.ref)}
                <small>{t(box.face)}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="hint">{t('portTotal', { n: count })}</p>
    </section>
  );
}

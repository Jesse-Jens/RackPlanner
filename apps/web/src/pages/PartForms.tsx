import type { PartRef } from '@rackplanner/core';
import { changePart, partBoxes } from '@rackplanner/core';
import {
  type DeviceModelDefinition,
  type Face,
  MODULE_KINDS,
  type ModelElement,
  type ModuleBay,
  type ModuleKind,
  PORT_TYPES,
  type PortBlock,
  type PortType,
} from '@rackplanner/schema';
import { NAMES, nameOf } from '@rackplanner/text';
import { useStore, useTranslate } from '../store.ts';
import { Check, Field, NumberField, SelectField, TextField } from '../ui.tsx';

type Change = (next: (model: DeviceModelDefinition) => DeviceModelDefinition, tag?: string) => void;

const PASSTHROUGH: readonly PortType[] = ['idc', 'rj45', 'lc-duplex', 'sc', 'st'];

/** Settings of the part that is selected in the drawing. */
export function PartForm(props: { model: DeviceModelDefinition; selected: PartRef; change: Change }) {
  const { model, selected, change } = props;
  const [kind, id] = selected.split(':') as ['block' | 'bay' | 'element', string];
  const set = (values: Parameters<typeof changePart>[2]) =>
    change((m) => changePart(m, selected, values), `${selected}|${Object.keys(values).join()}`);
  const block = kind === 'block' ? model.blocks.find((b) => b.id === id) : undefined;
  if (block) return <BlockForm block={block} set={set} />;
  const bay = kind === 'bay' ? model.moduleBays.find((b) => b.id === id) : undefined;
  if (bay) return <BayForm bay={bay} set={set} />;
  const element = kind === 'element' ? model.elements[Number(id)] : undefined;
  return element ? <ElementForm element={element} set={set} /> : null;
}

function FaceField({ face, onChange }: { face: Face; onChange: (face: Face) => void }) {
  const t = useTranslate();
  return (
    <SelectField
      label={t('side')}
      value={face}
      options={[
        ['front', t('front')],
        ['rear', t('rear')],
      ]}
      onChange={onChange}
    />
  );
}

function BlockForm({ block, set }: { block: PortBlock; set: (change: Partial<PortBlock>) => void }) {
  const t = useTranslate();
  const language = useStore((s) => s.language);
  const names = <T extends string>(keys: readonly T[], from: Record<T, [string, string]>) =>
    keys.map((k) => [k, nameOf(from, k, language)] as const);
  const network = !['c13', 'c19', 'schuko', 'c14', 'c20', 'power-other', 'dc'].includes(block.portType);
  const setRows = (rows: number) =>
    set({ rows, ...(rows !== 2 && { numbering: 'sequential' }), clusterSize: rowsFit(block, rows) });
  return (
    <div className="form">
      <SelectField
        label={t('portType')}
        value={block.portType}
        options={names(PORT_TYPES, NAMES.portType)}
        onChange={(portType) => set({ portType })}
      />
      <FaceField face={block.face} onChange={(face) => set({ face })} />
      <NumberField
        label={t('count')}
        value={block.count}
        min={1}
        max={96}
        required
        onChange={(count) => count && count > 0 && set({ count: Math.min(96, Math.round(count)) })}
      />
      <NumberField
        label={t('rowCount')}
        value={block.rows}
        min={1}
        max={48}
        required
        onChange={(rows) => rows && rows > 0 && setRows(Math.min(48, Math.round(rows)))}
      />
      <SelectField
        label={t('numberingOrder')}
        value={block.numbering}
        options={[
          ['sequential', t('sequential')],
          ['odd-top', t('oddTop'), block.rows !== 2],
          ['even-top', t('evenTop'), block.rows !== 2],
        ]}
        hint={block.rows === 2 ? undefined : t('twoRowsOnly')}
        onChange={(numbering) => set({ numbering })}
      />
      <NumberField
        label={t('startNumber')}
        value={block.startNumber}
        min={0}
        required
        onChange={(startNumber) =>
          startNumber !== null && set({ startNumber: Math.max(0, Math.round(startNumber)) })
        }
      />
      <TextField
        label={t('namePattern')}
        value={block.namePattern}
        required
        maxLength={60}
        hint={t('namePatternHint')}
        onChange={(namePattern) => set({ namePattern })}
      />
      <NumberField
        label={t('groupPer')}
        value={block.clusterSize ?? null}
        min={1}
        max={96}
        hint={t('groupPerHint')}
        onChange={(size) =>
          set({
            clusterSize: size && size > 0 ? Math.round(size) : undefined,
            clusterGapMm: size ? block.clusterGapMm || 4 : 0,
          })
        }
      />
      {block.clusterSize !== undefined && (
        <NumberField
          label={t('groupGap')}
          unit="mm"
          min={0}
          max={100}
          step="any"
          value={block.clusterGapMm}
          onChange={(gap) => set({ clusterGapMm: Math.max(0, gap ?? 0) })}
        />
      )}
      {network && (
        <>
          <NumberField
            label={t('speed')}
            unit="Mbps"
            min={1}
            value={block.speedMbps ?? null}
            onChange={(speed) => set({ speedMbps: speed && speed > 0 ? Math.round(speed) : undefined })}
          />
          <NumberField
            label={t('poePerPort')}
            unit="W"
            min={0}
            step="any"
            value={block.poeWatts ?? null}
            hint={t('noPoeHint')}
            onChange={(watts) => set({ poeWatts: watts && watts > 0 ? watts : undefined })}
          />
          <SelectField
            label={t('rearOfPort')}
            value={block.passthroughTo ?? ''}
            options={[['', t('noRear')], ...names(PASSTHROUGH, NAMES.portType)]}
            hint={t('rearOfPortHint')}
            onChange={(type) => set({ passthroughTo: type === '' ? undefined : type })}
          />
          <Check
            label={t('keystone')}
            checked={block.housing === 'keystone'}
            onChange={(on) => set({ housing: on ? 'keystone' : undefined })}
          />
        </>
      )}
      <SelectField
        label={t('alignX')}
        value={block.alignX}
        options={[
          ['left', t('left')],
          ['center', t('center')],
          ['right', t('right')],
        ]}
        onChange={(alignX) => set({ alignX, offsetXMm: 0 })}
      />
      <SelectField
        label={t('alignY')}
        value={block.alignY}
        options={[
          ['top', t('top')],
          ['middle', t('middle')],
          ['bottom', t('bottom')],
        ]}
        onChange={(alignY) => set({ alignY, offsetYMm: 0 })}
      />
      <NumberField
        label={t('offsetX')}
        unit="mm"
        step="any"
        value={block.offsetXMm}
        onChange={(offset) => set({ offsetXMm: offset ?? 0 })}
      />
      <NumberField
        label={t('offsetY')}
        unit="mm"
        step="any"
        value={block.offsetYMm}
        onChange={(offset) => set({ offsetYMm: offset ?? 0 })}
      />
      <NumberField
        label={t('pitchX')}
        unit="mm"
        min={1}
        step="any"
        value={block.pitchXMm ?? null}
        hint={t('pitchHint')}
        onChange={(pitch) => set({ pitchXMm: pitch && pitch > 0 ? pitch : undefined })}
      />
      <NumberField
        label={t('pitchY')}
        unit="mm"
        min={1}
        step="any"
        value={block.pitchYMm ?? null}
        hint={t('pitchHint')}
        onChange={(pitch) => set({ pitchYMm: pitch && pitch > 0 ? pitch : undefined })}
      />
      <NamesField key={block.id} block={block} set={set} />
    </div>
  );
}

/** A group is made of whole columns, so its size has to be a multiple of the number of rows. */
const rowsFit = (block: PortBlock, rows: number) =>
  block.clusterSize === undefined ? undefined : Math.max(1, Math.round(block.clusterSize / rows)) * rows;

/** Names that do not follow a pattern, one per line. An empty field goes back to the pattern. */
function NamesField({ block, set }: { block: PortBlock; set: (change: Partial<PortBlock>) => void }) {
  const t = useTranslate();
  const { names } = block;
  const wrong = names !== undefined && names.length !== block.count;
  return (
    <Field label={t('ownNames')} hint={t('ownNamesHint', { n: names?.length ?? 0, count: block.count })} wide>
      <textarea
        rows={Math.min(6, (names?.length ?? 0) + 2)}
        value={names?.join('\n') ?? ''}
        aria-invalid={wrong}
        onChange={(e) => {
          const text = e.target.value;
          set({ names: text === '' ? undefined : text.split('\n').map((line) => line.slice(0, 60)) });
        }}
      />
    </Field>
  );
}

interface Area {
  xMm: number;
  yMm: number;
  wMm: number;
  hMm: number;
}
function AreaFields({ area, set }: { area: Area; set: (change: Partial<Area>) => void }) {
  const t = useTranslate();
  const fields = [
    ['xMm', t('fromLeft')],
    ['yMm', t('fromTop')],
    ['wMm', t('width')],
    ['hMm', t('height')],
  ] as const;
  return fields.map(([key, label]) => (
    <NumberField
      key={key}
      label={label}
      unit="mm"
      step="any"
      min={key === 'wMm' || key === 'hMm' ? 1 : undefined}
      required
      value={area[key]}
      onChange={(value) =>
        value !== null && (key === 'xMm' || key === 'yMm' || value > 0) && set({ [key]: value })
      }
    />
  ));
}

function BayForm({ bay, set }: { bay: ModuleBay; set: (change: Partial<ModuleBay>) => void }) {
  const t = useTranslate();
  const language = useStore((s) => s.language);
  return (
    <div className="form">
      <TextField
        label={t('name')}
        value={bay.name}
        required
        maxLength={60}
        onChange={(name) => set({ name })}
      />
      <FaceField face={bay.face} onChange={(face) => set({ face })} />
      <SelectField<ModuleKind | ''>
        label={t('moduleKind')}
        value={bay.kind ?? ''}
        options={[
          ['', t('all')],
          ...MODULE_KINDS.map((k) => [k, nameOf(NAMES.moduleKind, k, language)] as const),
        ]}
        onChange={(kind) => set({ kind: kind === '' ? undefined : kind })}
      />
      <TextField
        label={t('bayPosition')}
        value={bay.position ?? ''}
        maxLength={20}
        hint={t('bayPositionHint')}
        onChange={(position) => set({ position: position || undefined })}
      />
      <AreaFields area={bay} set={set} />
    </div>
  );
}

function ElementForm(props: { element: ModelElement; set: (change: Partial<ModelElement>) => void }) {
  const { element, set } = props;
  return (
    <div className="form">
      <FaceField face={element.face} onChange={(face) => set({ face })} />
      <AreaFields area={element} set={set} />
    </div>
  );
}

/** What a part is called in lists and messages. */
export function partName(
  model: DeviceModelDefinition,
  ref: PartRef | null,
  language: 'nl' | 'en',
  inlets: string,
): string {
  if (ref === null) return inlets;
  const [kind, id = ''] = ref.split(':');
  if (kind === 'block') {
    const block = model.blocks.find((b) => b.id === id);
    if (!block) return id;
    const type = nameOf(NAMES.portType, block.portType, language);
    const last = block.startNumber + block.count - 1;
    return block.count === 1 ? type : `${block.count}x ${type} (${block.startNumber}–${last})`;
  }
  if (kind === 'bay') return model.moduleBays.find((b) => b.id === id)?.name ?? id;
  const element = model.elements[Number(id)];
  return element ? nameOf(NAMES.element, element.kind, language) : id;
}

export const partFace = (model: DeviceModelDefinition, ref: PartRef): Face =>
  partBoxes(model).find((b) => b.ref === ref)?.face ?? 'front';

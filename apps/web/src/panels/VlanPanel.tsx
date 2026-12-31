import { CABLE_COLORS, carriesVlan, type NetworkIndex } from '@rackplanner/core';
import type { Dossier, Port, Vlan } from '@rackplanner/schema';
import { useMemo, useState } from 'react';
import { portLabel, vlanText } from '../describe.ts';
import { NAMES, nameOf, optionsOf } from '../i18n.ts';
import { useCanEdit, useShows, useStore, useTranslate } from '../store.ts';
import {
  Dialog,
  EditForm,
  Facts,
  NumberField,
  RemoveButton,
  SelectField,
  SubnetField,
  TextField,
} from '../ui.tsx';
import { openRack } from '../workspace/view.ts';
import { ColorField } from './ConnectPanel.tsx';

type VlanDraft = Pick<Vlan, 'name' | 'purpose' | 'color' | 'subnet'> & { vid: number | null };

/** The ports on which a VLAN is set: without a tag, and on trunks. */
export function vlanPorts(net: NetworkIndex, vlanId: string): { untagged: Port[]; tagged: Port[] } {
  const untagged: Port[] = [];
  const tagged: Port[] = [];
  for (const [portId, config] of net.configs) {
    const port = net.ports.get(portId);
    if (!port || !carriesVlan(config, vlanId)) continue;
    (config.mode === 'trunk' ? tagged : untagged).push(port);
  }
  return { untagged, tagged };
}

function VlanFields(props: { value: VlanDraft; set: (change: Partial<VlanDraft>) => void }) {
  const { value, set } = props;
  const t = useTranslate();
  const language = useStore((s) => s.language);
  return (
    <>
      <NumberField
        label={t('vlanNumber')}
        value={value.vid}
        min={1}
        max={4094}
        step={1}
        required
        onChange={(vid) => set({ vid })}
      />
      <TextField label={t('name')} value={value.name} required onChange={(name) => set({ name })} />
      <SelectField
        label={t('purpose')}
        value={value.purpose}
        options={optionsOf(NAMES.vlanPurpose, language)}
        hint={t('purposeHint')}
        onChange={(purpose) => set({ purpose })}
      />
      <SubnetField value={value.subnet} onChange={(subnet) => set({ subnet })} />
      <ColorField value={value.color} onChange={(color) => set({ color })} />
    </>
  );
}

export function AddVlanDialog({ dossier, onClose }: { dossier: Dossier; onClose: () => void }) {
  const t = useTranslate();
  const { edit, select } = useStore();
  const used = new Set(dossier.vlans.map((v) => v.color));
  const color = CABLE_COLORS.find((c) => !used.has(c.hex))?.hex ?? '#9aa1ab';
  return (
    <Dialog title={t('addVlan')} onClose={onClose}>
      <EditForm
        initial={{ vid: null, name: '', purpose: 'users', color, subnet: null } as VlanDraft}
        saveLabel={t('addVlan')}
        save={({ vid, ...rest }) => {
          let id = '';
          const done = edit(
            (e) => {
              id = e.addVlan({ vid: vid ?? 0, ...rest }).id;
            },
            t('createdPlace', { name: `${vid} ${rest.name}` }),
          );
          if (done) select({ kind: 'vlan', id });
          return done;
        }}
        onClose={onClose}
      >
        {(value, set) => <VlanFields value={value} set={set} />}
      </EditForm>
    </Dialog>
  );
}

export function VlanPanel({ net, vlan }: { net: NetworkIndex; vlan: Vlan }) {
  const t = useTranslate();
  const canEdit = useCanEdit();
  const { showIp } = useShows();
  const { language, edit, select } = useStore();
  const [editing, setEditing] = useState(false);
  const { untagged, tagged } = useMemo(() => vlanPorts(net, vlan.id), [net, vlan.id]);
  const n = untagged.length + tagged.length;
  if (editing) {
    return (
      <section>
        <h2>{vlanText(vlan)}</h2>
        <EditForm
          initial={{ ...vlan } as VlanDraft}
          save={({ vid, name, purpose, color, subnet }) =>
            edit((e) => e.update('vlans', vlan.id, { vid: vid ?? vlan.vid, name, purpose, color, subnet }))
          }
          onClose={() => setEditing(false)}
        >
          {(value, set) => <VlanFields value={value} set={set} />}
        </EditForm>
      </section>
    );
  }
  const list = (ports: readonly Port[]) => (
    <ul className="chips">
      {ports.map((port) => (
        <li key={port.id}>
          <button type="button" className="place" onClick={() => select({ kind: 'port', id: port.id })}>
            {portLabel(net, port.id)}
          </button>
        </li>
      ))}
    </ul>
  );
  return (
    <section>
      <p className="kicker">{t('vlan')}</p>
      <h2>
        <span className="swatch" style={{ background: vlan.color }} />
        {vlanText(vlan)}
      </h2>
      <Facts
        items={[
          [t('purpose'), nameOf(NAMES.vlanPurpose, vlan.purpose, language)],
          ...(showIp
            ? [
                [
                  t('subnet'),
                  <span key="subnet" className="mono">
                    {vlan.subnet ?? '–'}
                  </span>,
                ] as const,
              ]
            : []),
        ]}
      />
      <div className="actions">
        {n > 0 && (
          <button
            type="button"
            className="primary"
            aria-keyshortcuts="Z"
            onClick={() => openRack(null, { view: 'selection' })}
          >
            {t('showInRack')}
          </button>
        )}
        {canEdit && (
          <>
            <button type="button" aria-keyshortcuts="E" onClick={() => setEditing(true)}>
              {t('edit')}
            </button>
            <RemoveButton
              warning={n === 0 ? null : n === 1 ? t('vlanInUseOne') : t('vlanInUse', { n })}
              onRemove={() => {
                if (edit((e) => e.remove('vlans', vlan.id), t('removed', { name: vlanText(vlan) }))) {
                  select(null);
                }
              }}
            />
          </>
        )}
        <button type="button" onClick={() => select(null)}>
          {t('clear')}
        </button>
      </div>
      {n === 0 && <p className="hint">{t('vlanUnused')}</p>}
      {untagged.length > 0 && (
        <>
          <h3>
            {t('untaggedPorts')} ({untagged.length})
          </h3>
          {list(untagged)}
        </>
      )}
      {tagged.length > 0 && (
        <>
          <h3>
            {t('taggedPorts')} ({tagged.length})
          </h3>
          {list(tagged)}
        </>
      )}
    </section>
  );
}

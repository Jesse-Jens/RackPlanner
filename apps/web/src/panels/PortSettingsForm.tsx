import {
  cachedLayout,
  hasSettings,
  type NetworkIndex,
  type PortSettings,
  settingsOf,
} from '@rackplanner/core';
import type { AllowedVlanMode, Dossier, Port, PortMode, TriState } from '@rackplanner/schema';
import { useState } from 'react';
import { portLabel, speedText, vlanText } from '../describe.ts';
import { type Language, NAMES, nameOf, optionsOf, type Translate } from '../i18n.ts';
import { type Shows, useCanEdit, useShows, useStore, useTranslate } from '../store.ts';
import { Check, Dialog, EditForm, Facts, SelectField, TextField } from '../ui.tsx';

/** What is recorded about how ports are set up: showing it, and changing it for one or many at once. */

const SPEEDS = [10, 100, 1000, 2500, 5000, 10_000, 25_000, 40_000, 50_000, 100_000];
/** A field of several ports that stays as it is on each of them. */
const KEEP = 'keep';
type Keep = typeof KEEP;

interface Draft {
  adminState: TriState | Keep;
  mode: PortMode | Keep;
  /** An id, or '' when it is not known. */
  nativeVlanId: string | Keep;
  allowedVlanMode: AllowedVlanMode | Keep;
  allowedVlanIds: string[];
  speed: string | Keep;
  poe: TriState | Keep;
  dot1x: TriState | Keep;
  lagGroup: string;
  description: string;
}

const KEEP_ALL: Draft = {
  adminState: KEEP,
  mode: KEEP,
  nativeVlanId: KEEP,
  allowedVlanMode: KEEP,
  allowedVlanIds: [],
  speed: KEEP,
  poe: KEEP,
  dot1x: KEEP,
  lagGroup: '',
  description: '',
};

const draftOf = (settings: PortSettings): Draft => ({
  ...settings,
  nativeVlanId: settings.nativeVlanId ?? '',
  speed: settings.speedMbps === null ? '' : String(settings.speedMbps),
  lagGroup: settings.lagGroup ?? '',
});

/** Only the fields that change. An empty text keeps what is there when several ports are changed. */
function settingsFrom(draft: Draft, several: boolean): Partial<PortSettings> {
  const { adminState, mode, nativeVlanId, allowedVlanMode, allowedVlanIds, speed, poe, dot1x } = draft;
  const [lagGroup, description] = [draft.lagGroup.trim(), draft.description.trim()];
  return {
    ...(adminState !== KEEP && { adminState }),
    ...(mode !== KEEP && { mode }),
    ...(nativeVlanId !== KEEP && { nativeVlanId: nativeVlanId || null }),
    ...(allowedVlanMode !== KEEP && { allowedVlanMode, allowedVlanIds }),
    ...(speed !== KEEP && { speedMbps: speed ? Number(speed) : null }),
    ...(poe !== KEEP && { poe }),
    ...(dot1x !== KEEP && { dot1x }),
    ...((!several || lagGroup) && { lagGroup: lagGroup || null }),
    ...((!several || description) && { description }),
  };
}

const suppliesPoe = (net: NetworkIndex, port: Port) => {
  const device = net.devices.get(port.deviceId ?? '');
  const placed = device && cachedLayout(device.model).ports.find((p) => p.key === port.modelKey);
  return Boolean(placed?.poeWatts);
};

const byVid = (dossier: Dossier) => dossier.vlans.toSorted((a, b) => a.vid - b.vid);

export function PortSettingsForm(props: {
  net: NetworkIndex;
  dossier: Dossier;
  portIds: readonly string[];
  onClose: () => void;
}) {
  const { net, dossier, portIds, onClose } = props;
  const t = useTranslate();
  const { language, edit } = useStore();
  const ports = portIds.flatMap((id) => net.ports.get(id) ?? []);
  const several = ports.length > 1;
  const vlans = byVid(dossier);
  const keep = several ? ([[KEEP, t('dontChange')]] as const) : [];
  const poe = ports.some((p) => suppliesPoe(net, p));
  return (
    <EditForm
      initial={several ? KEEP_ALL : draftOf(settingsOf(net, portIds[0] ?? ''))}
      save={(draft) =>
        edit(
          (e) => e.configure(portIds, settingsFrom(draft, several)),
          several ? t('settingsSaved', { n: ports.length }) : t('settingsSavedOne'),
        )
      }
      onClose={onClose}
    >
      {(value, set) => {
        const { mode } = value;
        const mayTrunk = mode === 'trunk' || mode === KEEP;
        return (
          <>
            <SelectField
              label={t('adminState')}
              value={value.adminState}
              options={[...keep, ...optionsOf(NAMES.triState, language)]}
              onChange={(adminState) => set({ adminState })}
            />
            <SelectField
              label={t('mode')}
              value={mode}
              options={[...keep, ...optionsOf(NAMES.portMode, language)]}
              onChange={(next) => set({ mode: next })}
            />
            {mode !== 'routed' && (
              <SelectField
                label={t(mode === 'trunk' ? 'nativeVlan' : 'accessVlan')}
                value={value.nativeVlanId}
                options={[
                  ...keep,
                  ['', t('unknownValue')],
                  ...vlans.map((v) => [v.id, vlanText(v)] as const),
                ]}
                onChange={(nativeVlanId) => set({ nativeVlanId })}
              />
            )}
            {mayTrunk && (
              <SelectField
                label={t('allowedVlans')}
                value={value.allowedVlanMode}
                options={[...keep, ...optionsOf(NAMES.allowedVlans, language)]}
                onChange={(allowedVlanMode) => set({ allowedVlanMode })}
              />
            )}
            {mayTrunk && value.allowedVlanMode === 'list' && (
              <fieldset className="field--wide vlan-ticks">
                <legend>{t('vlansOnTrunk')}</legend>
                {vlans.length === 0 && <p className="hint">{t('noVlans')}</p>}
                {vlans.map((vlan) => (
                  <Check
                    key={vlan.id}
                    label={vlanText(vlan)}
                    checked={value.allowedVlanIds.includes(vlan.id)}
                    onChange={(on) =>
                      set({
                        allowedVlanIds: on
                          ? [...value.allowedVlanIds, vlan.id]
                          : value.allowedVlanIds.filter((id) => id !== vlan.id),
                      })
                    }
                  />
                ))}
              </fieldset>
            )}
            <SelectField
              label={t('speed')}
              value={value.speed}
              options={[
                ...keep,
                ['', t('unknownValue')],
                ...SPEEDS.map((mbps) => [String(mbps), speedText(mbps)] as const),
              ]}
              onChange={(speed) => set({ speed })}
            />
            {poe && (
              <SelectField
                label={t('poe')}
                value={value.poe}
                options={[...keep, ...optionsOf(NAMES.triState, language)]}
                onChange={(next) => set({ poe: next })}
              />
            )}
            <SelectField
              label={t('dot1x')}
              value={value.dot1x}
              options={[...keep, ...optionsOf(NAMES.triState, language)]}
              onChange={(dot1x) => set({ dot1x })}
            />
            <TextField
              label={t('lagGroup')}
              value={value.lagGroup}
              maxLength={40}
              hint={several ? t('emptyKeeps') : t('lagHint')}
              onChange={(lagGroup) => set({ lagGroup })}
            />
            <TextField
              label={t('description')}
              value={value.description}
              maxLength={200}
              hint={several ? t('emptyKeeps') : undefined}
              onChange={(description) => set({ description })}
              wide
            />
            <p className="hint field--wide">{t('recordedOnly')}</p>
          </>
        );
      }}
    </EditForm>
  );
}

export function PortSettingsDialog(props: {
  net: NetworkIndex;
  dossier: Dossier;
  portIds: readonly string[];
  onClose: () => void;
}) {
  const t = useTranslate();
  const { portIds, onClose } = props;
  const n = portIds.length;
  return (
    <Dialog title={n === 1 ? t('configureChosenOne') : t('configureChosen', { n })} onClose={onClose}>
      <PortSettingsForm {...props} />
    </Dialog>
  );
}

/** The VLANs on a port: "20 Kantoor", or for a trunk "10, 20, 30 (native 10)". */
export function vlansText(dossier: Dossier, settings: PortSettings, t: Translate): string {
  const native = dossier.vlans.find((v) => v.id === settings.nativeVlanId);
  if (settings.mode !== 'trunk') return native ? vlanText(native) : '';
  const allowed =
    settings.allowedVlanMode === 'all'
      ? t('allVlans')
      : settings.allowedVlanMode === 'unknown'
        ? '?'
        : byVid(dossier)
            .filter((v) => settings.allowedVlanIds.includes(v.id))
            .map((v) => v.vid)
            .join(', ') || '–';
  return `${allowed} (${t('nativeShort', { vid: native?.vid ?? '?' })})`;
}

function settingFacts(
  net: NetworkIndex,
  dossier: Dossier,
  port: Port,
  t: Translate,
  language: Language,
  { showVlans, showPortConfig }: Shows,
): [string, string][] {
  const s = settingsOf(net, port.id);
  const state = (value: TriState) => nameOf(NAMES.triState, value, language);
  const facts: [string, string][] = [];
  if (showPortConfig) facts.push([t('adminState'), state(s.adminState)]);
  facts.push([t('mode'), nameOf(NAMES.portMode, s.mode, language)]);
  if (showVlans && s.mode !== 'routed') {
    const native = dossier.vlans.find((v) => v.id === s.nativeVlanId);
    facts.push([
      t(s.mode === 'trunk' ? 'nativeVlan' : 'accessVlan'),
      native ? vlanText(native) : t('unknownValue'),
    ]);
  }
  if (showVlans && s.mode === 'trunk') {
    const list = byVid(dossier).filter((v) => s.allowedVlanIds.includes(v.id));
    facts.push([
      t('allowedVlans'),
      s.allowedVlanMode === 'list'
        ? list.map(vlanText).join(', ') || '–'
        : nameOf(NAMES.allowedVlans, s.allowedVlanMode, language),
    ]);
  }
  if (!showPortConfig) return facts;
  facts.push([t('speed'), s.speedMbps ? speedText(s.speedMbps) : t('unknownValue')]);
  if (suppliesPoe(net, port)) facts.push([t('poe'), state(s.poe)]);
  facts.push([t('dot1x'), state(s.dot1x)]);
  if (s.lagGroup) facts.push([t('lagGroup'), s.lagGroup]);
  if (s.description) facts.push([t('description'), s.description]);
  return facts;
}

/** The settings of the selected port, with copy and paste. */
export function PortSettingsSection(props: { net: NetworkIndex; dossier: Dossier; port: Port }) {
  const { net, dossier, port } = props;
  const t = useTranslate();
  const canEdit = useCanEdit();
  const shows = useShows();
  const { language, copied, copySettings } = useStore();
  const paste = usePasteSettings();
  const [editing, setEditing] = useState(false);
  if (!hasSettings(port) || !(shows.showVlans || shows.showPortConfig)) return null;
  const known = net.configs.has(port.id);
  const name = portLabel(net, port.id);
  if (editing) {
    return (
      <section>
        <h3>{t('portSettings')}</h3>
        <PortSettingsForm net={net} dossier={dossier} portIds={[port.id]} onClose={() => setEditing(false)} />
      </section>
    );
  }
  return (
    <section>
      <h3>{t('portSettings')}</h3>
      {known ? (
        <Facts items={settingFacts(net, dossier, port, t, language, shows)} />
      ) : (
        <p className="hint">{t('notRecorded')}</p>
      )}
      <div className="actions">
        {canEdit && (
          <button type="button" aria-keyshortcuts="E" onClick={() => setEditing(true)}>
            {t('editSettings')}
          </button>
        )}
        {canEdit && known && (
          <button type="button" onClick={() => copySettings(port.id)}>
            {t('copySettings')}
          </button>
        )}
        {canEdit && copied && copied.from !== name && (
          <button type="button" onClick={() => paste([port.id])}>
            {t('pasteSettings', { name: copied.from })}
          </button>
        )}
      </div>
    </section>
  );
}

/** Puts the copied settings on ports. The description of each port stays its own. */
export function usePasteSettings() {
  const t = useTranslate();
  return (portIds: readonly string[]) => {
    const { copied, edit, net, dossier } = useStore.getState();
    if (!copied || !net || !dossier) return;
    const { poe, ...rest } = copied.settings;
    // A VLAN can have been removed after copying.
    const exists = (id: string | null) => dossier.vlans.some((v) => v.id === id);
    const settings = {
      ...rest,
      nativeVlanId: exists(rest.nativeVlanId) ? rest.nativeVlanId : null,
      allowedVlanIds: rest.allowedVlanIds.filter(exists),
    };
    edit(
      (e) => {
        for (const id of portIds) {
          const port = net.ports.get(id);
          // A port that cannot supply power has nothing to turn on or off.
          e.configure([id], { ...settings, ...(port && suppliesPoe(net, port) && { poe }) });
        }
      },
      portIds.length === 1 ? t('settingsSavedOne') : t('settingsSaved', { n: portIds.length }),
    );
  };
}

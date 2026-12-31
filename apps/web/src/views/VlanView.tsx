import { dataPorts, hasSettings, type NetworkIndex, settingsOf, type Wire, wiresOf } from '@rackplanner/core';
import type { Device, Dossier } from '@rackplanner/schema';
import { useMemo, useRef, useState } from 'react';
import { ownerName, portLabel, speedText, vlanText } from '../describe.ts';
import { NAMES, nameOf } from '../i18n.ts';
import { PortSettingsDialog, usePasteSettings, vlansText } from '../panels/PortSettingsForm.tsx';
import { AddVlanDialog, vlanPorts } from '../panels/VlanPanel.tsx';
import { useQuery } from '../router.ts';
import { useCanEdit, useShows, useStore, useTranslate } from '../store.ts';
import { Link } from '../ui.tsx';
import { openPortTable, viewUrl } from '../workspace/view.ts';
import { DeviceSelect } from './DeviceSelect.tsx';
import { Row } from './Tables.tsx';

const TABS = ['vlans', 'ports'] as const;

export function VlanView({ net, dossier }: { net: NetworkIndex; dossier: Dossier }) {
  const t = useTranslate();
  const wanted = new URLSearchParams(useQuery()).get('tab');
  const { showVlans } = useShows();
  const tabs = TABS.filter((name) => name === 'ports' || showVlans);
  const tab = tabs.find((name) => name === wanted) ?? tabs[0];
  return (
    <>
      <nav className="pane-bar tabs" aria-label={t('vlans')}>
        {tabs.map((name) => (
          <Link key={name} to={`${viewUrl('vlans')}&tab=${name}`} current={tab === name}>
            {t(name)}
          </Link>
        ))}
      </nav>
      {tab === 'vlans' ? (
        <VlanTable net={net} dossier={dossier} />
      ) : (
        <PortTable net={net} dossier={dossier} />
      )}
    </>
  );
}

function VlanTable({ net, dossier }: { net: NetworkIndex; dossier: Dossier }) {
  const t = useTranslate();
  const canEdit = useCanEdit();
  const { showIp } = useShows();
  const { language, selection, select } = useStore();
  const [adding, setAdding] = useState(false);
  const rows = useMemo(
    () =>
      dossier.vlans.toSorted((a, b) => a.vid - b.vid).map((vlan) => ({ vlan, ...vlanPorts(net, vlan.id) })),
    [net, dossier.vlans],
  );
  return (
    <>
      {canEdit && (
        <div className="pane-bar">
          <button type="button" className="primary" onClick={() => setAdding(true)}>
            {t('addVlan')}
          </button>
        </div>
      )}
      <div className="table-scroll">
        {rows.length === 0 ? (
          <p className="empty-state">{t('noVlans')}</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th scope="col">{t('vlan')}</th>
                <th scope="col">{t('purpose')}</th>
                {showIp && <th scope="col">{t('subnet')}</th>}
                <th scope="col">{t('untaggedPorts')}</th>
                <th scope="col">{t('taggedPorts')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ vlan, untagged, tagged }) => (
                <Row
                  key={vlan.id}
                  label={vlanText(vlan)}
                  color={vlan.color}
                  active={selection?.kind === 'vlan' && selection.id === vlan.id}
                  onSelect={() => select({ kind: 'vlan', id: vlan.id })}
                >
                  <td>{nameOf(NAMES.vlanPurpose, vlan.purpose, language)}</td>
                  {showIp && <td className="mono">{vlan.subnet ?? '–'}</td>}
                  <td>{untagged.length}</td>
                  <td>{tagged.length}</td>
                </Row>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {adding && <AddVlanDialog dossier={dossier} onClose={() => setAdding(false)} />}
    </>
  );
}

/** What is at the other side of a port, without the panels in between. */
function farText(net: NetworkIndex, wire: Wire | undefined): string {
  if (!wire || wire.idle) return '';
  if (wire.endpoints.length > 0) return wire.endpoints.map((e) => e.name).join(', ');
  return wire.far
    .flatMap((end) => {
      const port = net.ports.get(end.portId ?? '');
      return port && port.id !== wire.port.id
        ? [port.deviceId ? portLabel(net, port.id) : ownerName(net, port)]
        : [];
    })
    .join(', ');
}

function PortTable({ net, dossier }: { net: NetworkIndex; dossier: Dossier }) {
  const t = useTranslate();
  const canEdit = useCanEdit();
  const { showVlans, showPortConfig } = useShows();
  const { language, selection, select, picked, pick, copied } = useStore();
  const paste = usePasteSettings();
  const [configuring, setConfiguring] = useState(false);
  const lastTicked = useRef<string | null>(null);
  const wanted = new URLSearchParams(useQuery()).get('device') ?? '';
  const portsOf = (device: Device) =>
    dataPorts(device, net.portsByOwner.get(device.id) ?? []).filter(({ port }) => hasSettings(port));
  const wires = useMemo(() => new Map(wiresOf(net).map((w) => [w.port.id, w])), [net]);
  const device =
    net.devices.get(wanted) ??
    (selection?.kind === 'device' ? net.devices.get(selection.id) : undefined) ??
    net.devices.get(net.ports.get(selection?.kind === 'port' ? selection.id : '')?.deviceId ?? '');
  const rows = device ? portsOf(device) : [];
  const ids = rows.map(({ port }) => port.id);
  const chosen = ids.filter((id) => picked.has(id));
  const tick = (id: string, on: boolean, range: boolean) => {
    const from = range ? ids.indexOf(lastTicked.current ?? '') : -1;
    const to = ids.indexOf(id);
    const those = from < 0 ? [id] : ids.slice(Math.min(from, to), Math.max(from, to) + 1);
    lastTicked.current = id;
    const next = new Set(chosen);
    for (const one of those) {
      if (on) next.add(one);
      else next.delete(one);
    }
    pick(next);
  };
  const state = (value: 'on' | 'off' | 'unknown') => nameOf(NAMES.triState, value, language);
  return (
    <>
      <div className="pane-bar port-tools">
        <DeviceSelect
          net={net}
          dossier={dossier}
          label={t('device')}
          value={device?.id ?? ''}
          include={(d) => portsOf(d).length > 0}
          onChange={(id) => openPortTable(id)}
        />
        {canEdit && rows.length > 0 && (
          <>
            <button type="button" onClick={() => pick(ids.filter((id) => wires.get(id)?.idle))}>
              {t('tickIdle')}
            </button>
            <button type="button" disabled={chosen.length === 0} onClick={() => pick([])}>
              {t('tickNone')}
            </button>
            <button
              type="button"
              className="primary"
              disabled={chosen.length === 0}
              onClick={() => setConfiguring(true)}
            >
              {chosen.length === 0
                ? t('configurePorts')
                : chosen.length === 1
                  ? t('configureChosenOne')
                  : t('configureChosen', { n: chosen.length })}
            </button>
            {copied && (
              <button type="button" disabled={chosen.length === 0} onClick={() => paste(chosen)}>
                {t('pasteSettings', { name: copied.from })}
              </button>
            )}
          </>
        )}
      </div>
      {!device && <p className="empty-state">{t('chooseDevice')}</p>}
      {device && (
        <div className="table-scroll">
          <table className="port-table">
            <thead>
              <tr>
                {canEdit && (
                  <th scope="col">
                    <input
                      type="checkbox"
                      aria-label={t('tickAll')}
                      title={t('tickHint')}
                      checked={chosen.length === ids.length}
                      ref={(box) => {
                        if (box) box.indeterminate = chosen.length > 0 && chosen.length < ids.length;
                      }}
                      onChange={(e) => pick(e.target.checked ? ids : [])}
                    />
                  </th>
                )}
                <th scope="col">{t('port')}</th>
                {showPortConfig && <th scope="col">{t('adminState')}</th>}
                <th scope="col">{t('mode')}</th>
                {showVlans && <th scope="col">{t('vlans')}</th>}
                {showPortConfig && (
                  <>
                    <th scope="col">{t('speed')}</th>
                    <th scope="col">{t('poe')}</th>
                    <th scope="col">{t('dot1x')}</th>
                  </>
                )}
                <th scope="col">{t('connectedTo')}</th>
                {showPortConfig && <th scope="col">{t('description')}</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ port, placed }) => {
                const s = settingsOf(net, port.id);
                const active = selection?.kind === 'port' && selection.id === port.id;
                const choose = () => select({ kind: 'port', id: port.id });
                return (
                  <tr key={port.id} className={active ? 'is-active' : undefined} onClick={choose}>
                    {canEdit && (
                      // biome-ignore lint/a11y/useKeyWithClickEvents: only keeps a click on the box from selecting
                      <td onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          aria-label={t('tickPort', { name: port.name })}
                          checked={picked.has(port.id)}
                          onChange={(e) =>
                            tick(port.id, e.target.checked, (e.nativeEvent as MouseEvent).shiftKey === true)
                          }
                        />
                      </td>
                    )}
                    <td>
                      <button type="button" className="row-button" aria-pressed={active}>
                        {port.name}
                      </button>
                    </td>
                    {showPortConfig && <td>{state(s.adminState)}</td>}
                    <td>
                      {s.adminState === 'off' && s.mode === 'unknown'
                        ? '–'
                        : nameOf(NAMES.portMode, s.mode, language)}
                    </td>
                    {showVlans && <td>{vlansText(dossier, s, t) || '–'}</td>}
                    {showPortConfig && (
                      <>
                        <td>{s.speedMbps ? speedText(s.speedMbps) : '–'}</td>
                        <td>{placed.poeWatts ? state(s.poe) : '–'}</td>
                        <td>{s.mode === 'access' ? state(s.dot1x) : '–'}</td>
                      </>
                    )}
                    <td>{farText(net, wires.get(port.id)) || t('notConnected')}</td>
                    {showPortConfig && <td>{s.description || '–'}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {configuring && (
        <PortSettingsDialog
          net={net}
          dossier={dossier}
          portIds={chosen}
          onClose={() => setConfiguring(false)}
        />
      )}
    </>
  );
}

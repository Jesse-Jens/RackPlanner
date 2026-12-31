import type { Edit, NetworkIndex, NewRack } from '@rackplanner/core';
import { listUnknowns, rackLinks } from '@rackplanner/core';
import type { Dossier, Rack } from '@rackplanner/schema';
import { byName, countList, countOf, NAMES, nameOf, portLabel } from '@rackplanner/text';
import { useMemo, useState } from 'react';
import { findingsOf } from '../findings.ts';
import { useCanEdit, useShows, useStore, useTranslate } from '../store.ts';
import { EditForm, Facts, Link, NoteField, RemoveButton, TextField } from '../ui.tsx';
import { checksUrl, openRack, useView } from '../workspace/view.ts';
import { UprightSection } from './ModelPanels.tsx';
import { RackCheck } from './RackCheck.tsx';
import { AddRackDialog, type RackDraft, RackFields, rackSizes } from './RackForm.tsx';

/** Name that is not in use yet: "SR-01 kopie", "SR-01 kopie 2" and so on. */
export function freeName(wanted: string, taken: readonly string[]): string {
  const used = new Set(taken.map((n) => n.toLowerCase()));
  for (let n = 1; ; n++) {
    const name = n === 1 ? wanted : `${wanted} ${n}`;
    if (!used.has(name.toLowerCase())) return name;
  }
}

/** What disappears together with these racks. */
function contents(net: NetworkIndex, rackIds: readonly string[]) {
  const devices = rackIds.flatMap((id) => net.devicesByRack.get(id) ?? []);
  const ports = devices.flatMap((d) => net.portsByOwner.get(d.id) ?? []);
  return {
    device: devices.length,
    cable: new Set(ports.flatMap((p) => net.endByPort.get(p.id)?.cableId ?? [])).size,
  };
}

interface PlaceSelection {
  kind: 'site' | 'room' | 'row';
  id: string;
}
const LISTS = { site: 'sites', room: 'rooms', row: 'rackRows' } as const;

function PlacePanel({ net, dossier, at }: { net: NetworkIndex; dossier: Dossier; at: PlaceSelection }) {
  const t = useTranslate();
  const canEdit = useCanEdit();
  const { showEndpoints } = useShows();
  const { language, edit, select } = useStore();
  const [mode, setMode] = useState<'edit' | 'add' | 'rack' | null>(null);
  const place = dossier[LISTS[at.kind]].find((p) => p.id === at.id);
  if (!place) return null;

  const rooms = dossier.rooms.filter((r) => at.kind === 'site' && r.siteId === at.id);
  const racks = dossier.racks.filter((r) => {
    if (at.kind === 'site') return r.siteId === at.id;
    const row = dossier.rackRows.find((x) => x.id === r.rowId);
    return at.kind === 'row' ? r.rowId === at.id : row?.roomId === at.id;
  });
  const lost = countList(
    {
      room: rooms.length,
      rack: racks.length,
      ...contents(
        net,
        racks.map((r) => r.id),
      ),
    },
    language,
  );
  const facts: [string, string][] = [];
  if ('address' in place && place.address) facts.push([t('address'), place.address]);
  if ('floor' in place && place.floor) facts.push([t('floor'), place.floor]);
  if ('labelCode' in place && place.labelCode) facts.push([t('labelCode'), place.labelCode]);
  if ('note' in place && place.note) facts.push([t('note'), place.note]);
  if (at.kind === 'site') facts.push([t('room'), countOf('room', rooms.length, language)]);
  facts.push([t('racks'), countOf('rack', racks.length, language)]);
  const endpoints = dossier.endpoints.filter((e) => e.roomId === at.id).length;
  if (at.kind === 'room' && showEndpoints)
    facts.push([t('endpoints'), countOf('endpoint', endpoints, language)]);

  return (
    <section>
      <p className="kicker">{t(at.kind)}</p>
      <h2>{place.name}</h2>
      {mode === 'edit' ? (
        <EditForm
          initial={{ address: '', floor: '', labelCode: '', note: '', ...place }}
          save={({ name, address, floor, labelCode, note }) =>
            edit((e) => {
              if (at.kind === 'site') e.update('sites', at.id, { name, address });
              if (at.kind === 'room') e.update('rooms', at.id, { name, floor, labelCode, note });
              if (at.kind === 'row') e.update('rackRows', at.id, { name });
            })
          }
          onClose={() => setMode(null)}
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
              {at.kind === 'site' && (
                <TextField
                  label={t('address')}
                  value={value.address}
                  maxLength={400}
                  onChange={(address) => set({ address })}
                  wide
                />
              )}
              {at.kind === 'room' && (
                <>
                  <TextField
                    label={t('floor')}
                    value={value.floor}
                    maxLength={40}
                    onChange={(floor) => set({ floor })}
                    wide
                  />
                  <TextField
                    label={t('labelCode')}
                    hint={t('labelCodeHint')}
                    value={value.labelCode}
                    maxLength={20}
                    onChange={(labelCode) => set({ labelCode })}
                    wide
                  />
                  <NoteField label={t('note')} value={value.note} onChange={(note) => set({ note })} />
                </>
              )}
            </>
          )}
        </EditForm>
      ) : (
        <Facts items={facts} />
      )}
      {mode === 'add' && (
        <EditForm
          initial={{ name: '' }}
          saveLabel={t(at.kind === 'site' ? 'addRoom' : 'addRow')}
          save={({ name }) =>
            edit(
              (e) => (at.kind === 'site' ? e.addRoom(at.id, { name }) : e.addRow(at.id, name)),
              t('createdPlace', { name }),
            )
          }
          onClose={() => setMode(null)}
        >
          {(value, set) => (
            <TextField
              label={t(at.kind === 'site' ? 'roomName' : 'rowName')}
              value={value.name}
              required
              onChange={(name) => set({ name })}
              wide
            />
          )}
        </EditForm>
      )}
      {canEdit && mode === null && (
        <div className="actions">
          <button type="button" className="primary" onClick={() => setMode('rack')}>
            {t('addRack')}
          </button>
          {at.kind !== 'row' && (
            <button type="button" onClick={() => setMode('add')}>
              {t(at.kind === 'site' ? 'addRoom' : 'addRow')}
            </button>
          )}
          <button type="button" onClick={() => setMode('edit')}>
            {t('edit')}
          </button>
          <RemoveButton
            warning={lost && t('removeContents', { what: lost })}
            onRemove={() => {
              if (edit((e) => e.remove(LISTS[at.kind], at.id), t('removed', { name: place.name })))
                select(null);
            }}
          />
        </div>
      )}
      {mode === 'rack' && <AddRackDialog dossier={dossier} near={at} onClose={() => setMode(null)} />}
    </section>
  );
}

/** How much the checks found in a rack or, without one, for the whole customer. */
function ChecksSummary(props: { net: NetworkIndex; dossier: Dossier; rackId?: string }) {
  const { net, dossier, rackId } = props;
  const t = useTranslate();
  const here = (item: { rackIds: string[] }) => !rackId || item.rackIds.includes(rackId);
  const findings = findingsOf(net, dossier).filter((f) => !f.acceptance && here(f)).length;
  const unknowns = useMemo(() => listUnknowns(net, dossier), [net, dossier]).filter(here).length;
  return (
    <p className="links">
      <Link to={checksUrl('findings', rackId)}>{t('findingsCount', { n: findings })}</Link>
      <Link to={checksUrl('unknowns', rackId)}>{t('unknownsCount', { n: unknowns })}</Link>
    </p>
  );
}

export function RackPanel({ net, dossier, rack }: { net: NetworkIndex; dossier: Dossier; rack: Rack }) {
  const t = useTranslate();
  const canEdit = useCanEdit();
  const { internal } = useShows();
  const { language, edit, select, rackId } = useStore();
  const open = useView() === 'rack' && rackId === rack.id;
  const [editing, setEditing] = useState(false);
  const row = dossier.rackRows.find((r) => r.id === rack.rowId);
  const room = dossier.rooms.find((r) => r.id === row?.roomId);
  const site = dossier.sites.find((s) => s.id === rack.siteId);
  const inRow = dossier.racks
    .filter((r) => r.rowId === rack.rowId)
    .toSorted((a, b) => a.positionInRow - b.positionInRow);
  const place = inRow.findIndex((r) => r.id === rack.id);
  const lost = countList(contents(net, [rack.id]), language);
  const mm = (value: number | null) => (value === null ? '–' : `${value} mm`);
  const shift = (direction: -1 | 1) => () => edit((e) => e.shiftRack(rack.id, direction));
  const duplicate = () => {
    const taken = dossier.racks.filter((r) => r.siteId === rack.siteId).map((r) => r.name);
    const name = freeName(t('copyName', { name: rack.name }), taken);
    let copyId = '';
    const act = (e: Edit) => {
      copyId = e.duplicateRack(rack.id, name)?.id ?? '';
    };
    if (edit(act, t('duplicated', { name: rack.name }))) select({ kind: 'rack', id: copyId });
  };
  return (
    <section>
      <p className="kicker">{[site?.name, room?.name, row?.name].filter(Boolean).join(' · ')}</p>
      <h2>{rack.name}</h2>
      {editing ? (
        <EditForm
          initial={{ ...rackSizes(rack), rowId: rack.rowId } as RackDraft & { rowId: string }}
          save={({ rowId, ...sizes }) =>
            edit((e) => {
              if (rowId !== rack.rowId) e.moveRack(rack.id, rowId);
              e.update('racks', rack.id, sizes as NewRack);
            })
          }
          onClose={() => setEditing(false)}
        >
          {(value, set) => <RackFields dossier={dossier} value={value} set={set} chooseRow />}
        </EditForm>
      ) : (
        <Facts
          items={[
            [t('height'), `${rack.heightU}U`],
            [t('rackType'), nameOf(NAMES.rackType, rack.type, language)],
            [t('width'), mm(rack.widthMm)],
            [t('outerDepth'), mm(rack.outerDepthMm)],
            ...(internal
              ? ([
                  [t('railDistanceField'), mm(rack.railDistanceMm)],
                  [t('frontDoor'), mm(rack.frontRailToDoorMm)],
                  [t('rearDoor'), mm(rack.rearRailToDoorMm)],
                  [t('clearanceField'), mm(rack.cableClearanceMm)],
                  [t('numbering'), nameOf(NAMES.numbering, rack.numbering, language)],
                ] as const)
              : []),
          ]}
        />
      )}
      {!editing && (
        <div className="actions">
          {!open && (
            <button
              type="button"
              className="primary"
              onClick={() => {
                select(null);
                openRack(rack.id);
              }}
            >
              {t('openRack')}
            </button>
          )}
          {canEdit && (
            <>
              <button type="button" onClick={() => setEditing(true)}>
                {t('edit')}
              </button>
              <button type="button" onClick={duplicate}>
                {t('duplicate')}
              </button>
              {inRow.length > 1 && (
                <>
                  <button type="button" disabled={place === 0} onClick={shift(-1)}>
                    {t('moveLeft')}
                  </button>
                  <button type="button" disabled={place === inRow.length - 1} onClick={shift(1)}>
                    {t('moveRight')}
                  </button>
                </>
              )}
              <RemoveButton
                warning={lost && t('removeContents', { what: lost })}
                onRemove={() => {
                  if (edit((e) => e.remove('racks', rack.id), t('removed', { name: rack.name })))
                    select(null);
                }}
              />
            </>
          )}
        </div>
      )}
      {!editing && internal && <ChecksSummary net={net} dossier={dossier} rackId={rack.id} />}
      {!editing && <RackCheck dossier={dossier} rack={rack} />}
      {!editing && <UprightSection net={net} rack={rack} />}
    </section>
  );
}

function LinkPanel({ net, id }: { net: NetworkIndex; id: string }) {
  const t = useTranslate();
  const { language, select } = useStore();
  const link = rackLinks(net).find((l) => l.rackIds.join('|') === id);
  if (!link) return null;
  const [a = '', b = ''] = link.rackIds.map((rackId) => net.racks.get(rackId)?.name ?? '?');
  return (
    <section>
      <p className="kicker">{t('cablesBetween')}</p>
      <h2>{t('linkBetween', { a, b })}</h2>
      <ul className="rows">
        {link.cables.map((cable) => (
          <li key={cable.id}>
            <button
              type="button"
              className="row-button"
              onClick={() => select({ kind: 'cable', id: cable.id })}
            >
              <span className="swatch" style={{ background: cable.color }} />
              {cable.label || '–'}
              <small>
                {nameOf(NAMES.cableKind, cable.kind, language)},{' '}
                {(net.endsByCable.get(cable.id) ?? []).map((e) => portLabel(net, e.portId)).join(' – ')}
              </small>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Everything in the drawing as a list: the same as the map, for those who prefer or need text. */
function PlaceTree({ net, dossier }: { net: NetworkIndex; dossier: Dossier }) {
  const t = useTranslate();
  const canEdit = useCanEdit();
  const { internal } = useShows();
  const { edit, select } = useStore();
  const [adding, setAdding] = useState<'site' | 'rack' | null>(null);
  const button = (kind: 'site' | 'room' | 'rack', item: { id: string; name: string }) => (
    <button type="button" className="tree-item" onClick={() => select({ kind, id: item.id })}>
      {item.name}
    </button>
  );
  return (
    <section>
      <h2>{internal || dossier.drawing.kind === 'design' ? dossier.drawing.name : t('currentNetwork')}</h2>
      {dossier.sites.length === 0 && <p>{t(internal ? 'emptyDrawing' : 'emptyView')}</p>}
      <ul className="tree">
        {dossier.sites.toSorted(byName).map((site) => (
          <li key={site.id}>
            {button('site', site)}
            <ul>
              {dossier.rooms
                .filter((r) => r.siteId === site.id)
                .toSorted(byName)
                .map((room) => {
                  const rows = new Set(dossier.rackRows.filter((r) => r.roomId === room.id).map((r) => r.id));
                  return (
                    <li key={room.id}>
                      {button('room', room)}
                      <ul>
                        {dossier.racks
                          .filter((r) => rows.has(r.rowId))
                          .toSorted(byName)
                          .map((rack) => (
                            <li key={rack.id}>{button('rack', rack)}</li>
                          ))}
                      </ul>
                    </li>
                  );
                })}
            </ul>
          </li>
        ))}
      </ul>
      {internal && dossier.racks.length > 0 && <ChecksSummary net={net} dossier={dossier} />}
      {canEdit && adding !== 'site' && (
        <div className="actions">
          <button type="button" className="primary" onClick={() => setAdding('rack')}>
            {t('addRack')}
          </button>
          <button type="button" onClick={() => setAdding('site')}>
            {t('addSite')}
          </button>
        </div>
      )}
      {adding === 'site' && (
        <EditForm
          initial={{ name: '', address: '' }}
          saveLabel={t('addSite')}
          save={({ name, address }) => edit((e) => e.addSite(name, address), t('createdPlace', { name }))}
          onClose={() => setAdding(null)}
        >
          {(value, set) => (
            <>
              <TextField
                label={t('siteName')}
                value={value.name}
                required
                onChange={(name) => set({ name })}
                wide
              />
              <TextField
                label={t('address')}
                value={value.address}
                maxLength={400}
                onChange={(address) => set({ address })}
                wide
              />
            </>
          )}
        </EditForm>
      )}
      {adding === 'rack' && <AddRackDialog dossier={dossier} near={null} onClose={() => setAdding(null)} />}
    </section>
  );
}

export function MapPanel({ net, dossier }: { net: NetworkIndex; dossier: Dossier }) {
  const selection = useStore((s) => s.selection);
  switch (selection?.kind) {
    case 'site':
    case 'room':
    case 'row': {
      const { kind, id } = selection;
      return <PlacePanel key={id} net={net} dossier={dossier} at={{ kind, id }} />;
    }
    case 'link':
      return <LinkPanel net={net} id={selection.id} />;
    default:
      return <PlaceTree net={net} dossier={dossier} />;
  }
}

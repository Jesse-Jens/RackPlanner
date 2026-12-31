import type { NewRack } from '@rackplanner/core';
import type { Dossier, Rack } from '@rackplanner/schema';
import { useState } from 'react';
import { NAMES, optionsOf } from '../i18n.ts';
import { useStore, useTranslate } from '../store.ts';
import { Dialog, EditForm, NumberField, SelectField, TextField } from '../ui.tsx';
import { byName } from './PlacePanels.tsx';

const QUICK_HEIGHTS = [6, 9, 12, 18, 22, 27, 42, 47, 49];
const NEW = 'new';

export const rackSizes = (rack: Rack): NewRack => ({
  name: rack.name,
  heightU: rack.heightU,
  type: rack.type,
  widthMm: rack.widthMm,
  outerDepthMm: rack.outerDepthMm,
  railDistanceMm: rack.railDistanceMm,
  frontRailToDoorMm: rack.frontRailToDoorMm,
  rearRailToDoorMm: rack.rearRailToDoorMm,
  cableClearanceMm: rack.cableClearanceMm,
  numbering: rack.numbering,
});

/** Sizes stay empty until somebody fills them in; the form refuses to save without them. */
export type RackDraft = { [K in keyof NewRack]: NewRack[K] | null };

export function RackFields<T extends RackDraft & { rowId?: string }>(props: {
  dossier: Dossier;
  value: T;
  set: (change: Partial<RackDraft & { rowId: string }>) => void;
  chooseRow?: boolean;
}) {
  const { dossier, value, set, chooseRow } = props;
  const t = useTranslate();
  const language = useStore((s) => s.language);
  const roomName = (id: string) => dossier.rooms.find((r) => r.id === id)?.name ?? '?';
  return (
    <>
      <TextField
        label={t('rackName')}
        value={value.name ?? ''}
        required
        onChange={(name) => set({ name })}
        wide
      />
      {chooseRow && (
        <SelectField
          label={t('row')}
          value={value.rowId ?? ''}
          options={dossier.rackRows.map((r) => [r.id, `${roomName(r.roomId)} · ${r.name}`] as const)}
          onChange={(rowId) => set({ rowId })}
          wide
        />
      )}
      <NumberField
        label={t('heightU')}
        value={value.heightU}
        min={1}
        max={52}
        required
        onChange={(heightU) => set({ heightU })}
      />
      <SelectField
        label={t('rackType')}
        value={value.type ?? 'cabinet'}
        options={optionsOf(NAMES.rackType, language)}
        onChange={(type) => set({ type })}
      />
      <div className="quick field--wide">
        {QUICK_HEIGHTS.map((heightU) => (
          <button
            key={heightU}
            type="button"
            aria-pressed={value.heightU === heightU}
            onClick={() => set({ heightU })}
          >
            {heightU}U
          </button>
        ))}
      </div>
      <NumberField
        label={t('railDistanceField')}
        unit="mm"
        hint={t('railDistanceHint')}
        value={value.railDistanceMm}
        min={50}
        max={2000}
        required
        onChange={(railDistanceMm) => set({ railDistanceMm })}
        wide
      />
      <NumberField
        label={t('frontDoor')}
        unit="mm"
        hint={t('noDoorHint')}
        value={value.frontRailToDoorMm}
        min={0}
        max={1000}
        onChange={(frontRailToDoorMm) => set({ frontRailToDoorMm })}
      />
      <NumberField
        label={t('rearDoor')}
        unit="mm"
        hint={t('noDoorHint')}
        value={value.rearRailToDoorMm}
        min={0}
        max={1000}
        onChange={(rearRailToDoorMm) => set({ rearRailToDoorMm })}
      />
      <NumberField
        label={t('width')}
        unit="mm"
        value={value.widthMm}
        min={483}
        max={2000}
        required
        onChange={(widthMm) => set({ widthMm })}
      />
      <NumberField
        label={t('outerDepth')}
        unit="mm"
        value={value.outerDepthMm}
        min={50}
        max={2000}
        required
        onChange={(outerDepthMm) => set({ outerDepthMm })}
      />
      <NumberField
        label={t('clearanceField')}
        unit="mm"
        value={value.cableClearanceMm}
        min={0}
        max={1000}
        required
        onChange={(cableClearanceMm) => set({ cableClearanceMm })}
      />
      <SelectField
        label={t('numbering')}
        value={value.numbering ?? 'bottom_up'}
        options={optionsOf(NAMES.numbering, language)}
        onChange={(numbering) => set({ numbering })}
      />
    </>
  );
}

/** Adds a rack, and in the same step the site, room and row when those are not there yet. */
export function AddRackDialog(props: {
  dossier: Dossier;
  near: { kind: 'site' | 'room' | 'row'; id: string } | null;
  onClose: () => void;
}) {
  const { dossier, near, onClose } = props;
  const t = useTranslate();
  const { edit, select } = useStore();
  const [initial] = useState(() => {
    const row = dossier.rackRows.find((r) => near?.kind === 'row' && r.id === near.id);
    const room = dossier.rooms.find((r) => r.id === (row?.roomId ?? (near?.kind === 'room' ? near.id : '')));
    const site =
      dossier.sites.find((s) => s.id === (room?.siteId ?? (near?.kind === 'site' ? near.id : ''))) ??
      dossier.sites[0];
    const rooms = dossier.rooms.filter((r) => r.siteId === site?.id);
    const inRoom = room ?? rooms[0];
    const rowId = row?.id ?? dossier.rackRows.find((r) => r.roomId === inRoom?.id)?.id;
    return {
      siteId: site?.id ?? NEW,
      siteName: '',
      roomId: inRoom?.id ?? NEW,
      roomName: '',
      rowId: rowId ?? NEW,
      rowName: t('firstRow'),
      name: '',
      heightU: null,
      type: 'cabinet',
      widthMm: null,
      outerDepthMm: null,
      railDistanceMm: null,
      frontRailToDoorMm: null,
      rearRailToDoorMm: null,
      cableClearanceMm: 100,
      numbering: 'bottom_up',
    } as RackDraft & Record<'siteId' | 'siteName' | 'roomId' | 'roomName' | 'rowId' | 'rowName', string>;
  });
  type Value = typeof initial;

  const save = (value: Value) => {
    const { siteId, siteName, roomId, roomName, rowId, rowName, ...rack } = value;
    let id = '';
    const done = edit(
      (e) => {
        const site = siteId === NEW ? e.addSite(siteName).id : siteId;
        const room = roomId === NEW ? e.addRoom(site, { name: roomName }).id : roomId;
        const row = rowId === NEW ? e.addRow(room, rowName).id : rowId;
        // The browser does not submit the form while a required size is still empty.
        id = e.addRack(row, rack as NewRack).id;
      },
      t('createdPlace', { name: value.name ?? '' }),
    );
    if (done) select({ kind: 'rack', id });
    return done;
  };

  return (
    <Dialog title={t('addRack')} onClose={onClose}>
      <EditForm initial={initial} save={save} onClose={onClose} saveLabel={t('addRack')}>
        {(value, set) => {
          const rooms = dossier.rooms.filter((r) => r.siteId === value.siteId).toSorted(byName);
          const rows = dossier.rackRows.filter((r) => r.roomId === value.roomId);
          const firstRow = (roomId: string) => dossier.rackRows.find((r) => r.roomId === roomId)?.id ?? NEW;
          const pickRoom = (roomId: string) => set({ roomId, rowId: firstRow(roomId) });
          return (
            <>
              {dossier.sites.length > 0 && (
                <SelectField
                  label={t('site')}
                  value={value.siteId}
                  options={[
                    ...dossier.sites.toSorted(byName).map((s) => [s.id, s.name] as const),
                    [NEW, t('newSite')],
                  ]}
                  onChange={(siteId) => {
                    const roomId = dossier.rooms.find((r) => r.siteId === siteId)?.id ?? NEW;
                    set({ siteId, roomId, rowId: firstRow(roomId) });
                  }}
                  wide
                />
              )}
              {value.siteId === NEW && (
                <TextField
                  label={t('siteName')}
                  value={value.siteName}
                  required
                  onChange={(siteName) => set({ siteName })}
                  wide
                />
              )}
              {rooms.length > 0 && (
                <SelectField
                  label={t('room')}
                  value={value.roomId}
                  options={[...rooms.map((r) => [r.id, r.name] as const), [NEW, t('newRoom')]]}
                  onChange={pickRoom}
                />
              )}
              {value.roomId === NEW && (
                <TextField
                  label={t('roomName')}
                  value={value.roomName}
                  required
                  onChange={(roomName) => set({ roomName })}
                />
              )}
              {rows.length > 0 && (
                <SelectField
                  label={t('row')}
                  value={value.rowId}
                  options={[...rows.map((r) => [r.id, r.name] as const), [NEW, t('newRow')]]}
                  onChange={(rowId) => set({ rowId })}
                />
              )}
              {value.rowId === NEW && (
                <TextField
                  label={t('rowName')}
                  value={value.rowName}
                  required
                  onChange={(rowName) => set({ rowName })}
                />
              )}
              {dossier.racks.length > 0 && (
                <SelectField
                  label={t('sameSizeAs')}
                  value=""
                  options={[['', '–'], ...dossier.racks.toSorted(byName).map((r) => [r.id, r.name] as const)]}
                  onChange={(id) => {
                    const other = dossier.racks.find((r) => r.id === id);
                    if (other) set({ ...rackSizes(other), name: value.name });
                  }}
                  wide
                />
              )}
              <RackFields dossier={dossier} value={value} set={set} />
            </>
          );
        }}
      </EditForm>
    </Dialog>
  );
}

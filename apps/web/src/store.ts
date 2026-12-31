import {
  applyCommand,
  type CustomerView,
  copyableSettings,
  dossierFromView,
  Edit,
  type FullTrace,
  filterMembers,
  indexNetwork,
  invertChanges,
  type NetworkFilter,
  type NetworkIndex,
  NO_FILTER,
  type PortSettings,
  rackLinks,
  rebaseChanges,
  revisionsFor,
  traceMembers,
  traceToGateway,
  vlanMembers,
} from '@rackplanner/core';
import type { Change, Command, Dossier, Face, Photo } from '@rackplanner/schema';
import {
  type Language,
  type MessageKey,
  portLabel,
  problemText,
  type Translate,
  translator,
} from '@rackplanner/text';
import { create } from 'zustand';
import { type ApiFailure, api } from './api.ts';
import { openFindings } from './findings.ts';
import { loadQueue, saveQueue } from './queue-db.ts';
import { useRole, useSession } from './session.ts';

export type Selection =
  | { kind: 'port' | 'cable' | 'endpoint' | 'device' | 'vlan'; id: string }
  | { kind: 'site' | 'room' | 'row' | 'rack'; id: string }
  /** Everything between two racks. The id is the two rack ids with "|" in between. */
  | { kind: 'link'; id: string }
  | { kind: 'slot'; rackId: string; u: number; side: Face };

export interface Highlight {
  portIds: ReadonlySet<string>;
  cableIds: ReadonlySet<string>;
  deviceIds: ReadonlySet<string>;
}

export type CameraRequest = { view: 'fit' | 'row' | 'side' | 'selection' } | { view: 'port'; portId: string };

interface Notice {
  id: number;
  tone: 'ok' | 'problem';
  text: string;
}

/** A cable that is being plugged in: choose the second port in any view. */
export interface CableDraft {
  fromPortId: string;
  toPortId: string | null;
  /** Set when an existing cable gets this end. */
  endId: string | null;
}

/** Settings that were taken from a port, to put on others. */
interface CopiedSettings {
  /** Which port they came from. */
  from: string;
  settings: Omit<PortSettings, 'description'>;
}

/** Which parts the page may present. The customer view leaves out what the server did not send. */
export type Shows = CustomerView['shows'] & {
  /** What only staff may see, such as checks and notes. */
  internal: boolean;
};
const EVERYTHING: Shows = {
  internal: true,
  showIp: true,
  showMac: true,
  showSerial: true,
  showPhotos: true,
  showVlans: true,
  showPortConfig: true,
  showEndpoints: true,
  allowPdf: true,
};

/** A photo of a rack. Who added it and whether the customer may see it is only known to staff. */
export type RackPhoto = CustomerView['photos'][number] & Partial<Pick<Photo, 'addedBy' | 'shownAt'>>;

/** "offline" also covers a server that does not answer; the changes wait in the browser. */
type Sync = 'saved' | 'saving' | 'offline' | 'conflict';

interface State {
  status: 'idle' | 'loading' | 'ready' | 'missing' | 'failed';
  /** The drawing with all own changes, whether the server has them yet or not. */
  dossier: Dossier | null;
  net: NetworkIndex | null;
  /** The drawing as the server last confirmed it. */
  confirmed: Dossier | null;
  /** Set while the customer view is shown, also when staff look at it. Nothing can be changed then. */
  shows: Shows | null;
  photos: readonly RackPhoto[];
  pending: Command[];
  sync: Sync;
  /** Whether the browser has stored `pending`, so it survives when the page is closed. */
  kept: 'busy' | 'yes' | 'no';
  /** What the server has now, when that differs from what the pending changes were based on. */
  theirs: Dossier | null;
  undoable: Change[][];
  redoable: Change[][];

  rackId: string | null;
  side: Face;
  selection: Selection | null;
  trace: FullTrace | null;
  /** What stands out: the selection, or else whatever meets the filter. */
  highlight: Highlight | null;
  filter: NetworkFilter;
  /** What meets the filter, also while something is selected. Null without a filter. */
  filtered: Highlight | null;
  /** Ports that are ticked in the table of ports. */
  picked: ReadonlySet<string>;
  copied: CopiedSettings | null;
  hover: Selection | null;
  draft: CableDraft | null;
  camera: (CameraRequest & { serial: number }) | null;
  language: Language;
  notice: Notice | null;

  open(customerId: string, drawingId: string, rackId?: string | null): Promise<void>;
  reload(): Promise<void>;
  /** Shows a newer version of the customer view, or another drawing of the same customer. */
  showView(view: CustomerView): void;
  /** Photos of the open customer. For staff; customers get them with their view. */
  loadPhotos(): Promise<void>;
  /** Carries out one step. Returns false when it is not possible; the reason is shown. */
  edit(change: (edit: Edit) => void, done?: string): boolean;
  undo(): void;
  redo(): void;
  resolveConflict(keepMine: boolean): void;
  flush(): Promise<void>;
  /** Sends what is waiting. False when the server does not have everything after that. */
  settle(): Promise<boolean>;
  close(): void;

  showRack(rackId: string): void;
  select(selection: Selection | null): void;
  setDraft(draft: CableDraft | null): void;
  setFilter(filter: NetworkFilter): void;
  copySettings(portId: string): void;
  pick(portIds: Iterable<string>): void;
  setHover(hover: Selection | null): void;
  setSide(side: Face): void;
  requestCamera(request: CameraRequest): void;
  setLanguage(language: Language): void;
  notify(tone: Notice['tone'], text: string): void;
}

const LANGUAGE_KEY = 'rackplanner.language';
const UNDO_STEPS = 200;
const RETRY_MS = [2000, 5000, 10_000, 30_000];

function storedLanguage(): Language {
  try {
    return localStorage.getItem(LANGUAGE_KEY) === 'en' ? 'en' : 'nl';
  } catch {
    return 'nl';
  }
}

function resolveSelection(
  dossier: Dossier | null,
  net: NetworkIndex | null,
  selection: Selection | null,
  filter: NetworkFilter,
): Pick<State, 'selection' | 'trace' | 'highlight' | 'filtered'> {
  const none = { selection: null, trace: null, highlight: null };
  if (!dossier || !net) return { ...none, filtered: null };
  const filtered = filterMembers(net, filter, () => openFindings(net, dossier));
  const resolved = selection ? highlightSelection(dossier, net, selection) : none;
  return { ...resolved, filtered, highlight: resolved.highlight ?? filtered };
}

function highlightSelection(
  dossier: Dossier,
  net: NetworkIndex,
  selection: Selection,
): Pick<State, 'selection' | 'trace' | 'highlight'> {
  const none = { selection: null, trace: null, highlight: null };
  if (selection.kind === 'vlan') {
    if (!dossier.vlans.some((v) => v.id === selection.id)) return none;
    return { selection, trace: null, highlight: vlanMembers(net, selection.id) };
  }
  if (selection.kind === 'slot') return net.racks.has(selection.rackId) ? { ...none, selection } : none;
  if (selection.kind === 'device') {
    if (!net.devices.has(selection.id)) return none;
    const ports = net.portsByOwner.get(selection.id) ?? [];
    const cableIds = new Set(ports.flatMap((p) => net.endByPort.get(p.id)?.cableId ?? []));
    return {
      selection,
      trace: null,
      highlight: { portIds: new Set(), cableIds, deviceIds: new Set([selection.id]) },
    };
  }
  if (selection.kind === 'link') {
    const link = rackLinks(net).find((l) => l.rackIds.join('|') === selection.id);
    if (!link) return none;
    const cableIds = new Set(link.cables.map((c) => c.id));
    return { selection, trace: null, highlight: { portIds: new Set(), cableIds, deviceIds: new Set() } };
  }
  if (selection.kind === 'rack') return net.racks.has(selection.id) ? { ...none, selection } : none;
  if (selection.kind === 'site' || selection.kind === 'room' || selection.kind === 'row') {
    const list = { site: dossier.sites, room: dossier.rooms, row: dossier.rackRows }[selection.kind];
    return list.some((p) => p.id === selection.id) ? { ...none, selection } : none;
  }
  const exists = { port: net.ports, cable: net.cables, endpoint: net.endpoints }[selection.kind].has(
    selection.id,
  );
  if (!exists) return none;
  const trace = traceToGateway(net, { kind: selection.kind, id: selection.id });
  const members = traceMembers(trace);
  return { selection, trace, highlight: { ...members, deviceIds: new Set() } };
}

/** Rack that has to be in view for this selection. Null when what is shown can stay. */
function rackOf(
  net: NetworkIndex,
  selection: Selection,
  highlight: Highlight | null,
  shown: string | null,
): string | null {
  if (selection.kind === 'slot') return selection.rackId;
  if (selection.kind === 'rack') return selection.id;
  if (selection.kind === 'device') return net.devices.get(selection.id)?.rackId ?? null;
  const ports =
    selection.kind === 'port'
      ? [selection.id]
      : selection.kind === 'cable'
        ? (net.endsByCable.get(selection.id) ?? []).flatMap((e) => e.portId ?? [])
        : selection.kind === 'endpoint'
          ? [...(highlight?.portIds ?? [])]
          : [];
  const racks = ports.flatMap((id) => net.devices.get(net.ports.get(id)?.deviceId ?? '')?.rackId ?? []);
  return shown && racks.includes(shown) ? null : (racks[0] ?? null);
}

/** A design took the place of the drawing while changes were still waiting. */
const isArchived = (failure: ApiFailure) => failure.error === 'other' && failure.reason === 'archived';

export const newId = () => crypto.randomUUID();
let serial = 0;

export const useStore = create<State>()((set, get) => {
  let sending: Promise<void> | null = null;
  let failures = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  /** Raised when another drawing is opened, so late answers for the previous one are ignored. */
  let session = 0;
  /** Only the last time that something was stored says whether everything is there. */
  let writes = 0;

  const text = (key: MessageKey, values?: Record<string, string | number>) =>
    translator(get().language)(key, values);
  const base = () => {
    const { confirmed } = get();
    return confirmed ? `/customers/${confirmed.customer.id}/drawings/${confirmed.drawing.id}` : null;
  };
  const show = (dossier: Dossier, net = indexNetwork(dossier)) => {
    const { rackId, selection, draft, filter } = get();
    const rack = (rackId && net.racks.get(rackId)) || dossier.racks[0];
    set({
      dossier,
      net,
      rackId: rack?.id ?? null,
      draft: draft && net.ports.has(draft.fromPortId) ? draft : null,
      ...resolveSelection(dossier, net, selection, filter),
    });
  };
  const persist = () => {
    const { confirmed, pending } = get();
    const userId = useSession.getState().info?.user?.id;
    if (!confirmed || !userId) return;
    const { customer, drawing } = confirmed;
    const mine = ++writes;
    set({ kept: 'busy' });
    const done = (kept: 'yes' | 'no') => mine === writes && set({ kept });
    // Without storage, as in some private windows, the changes are still sent. They do not survive a reload.
    saveQueue({ customerId: customer.id, drawingId: drawing.id, userId, commands: pending }).then(
      () => done('yes'),
      () => done('no'),
    );
  };
  /** Applies commands on top of a version. Stops at the first one that no longer fits. */
  const replay = (dossier: Dossier, commands: readonly Command[]) => {
    let current = dossier;
    for (const command of commands) {
      const result = applyCommand(current, command);
      if (!result.ok) return null;
      current = result.dossier;
    }
    return current;
  };
  const enqueue = (changes: Change[]): boolean => {
    const { dossier, net, pending, sync } = get();
    if (!dossier || !net || sync === 'conflict') return false;
    const command: Command = { id: newId(), changes, revisions: revisionsFor(dossier, changes) };
    const result = applyCommand(dossier, command, net);
    if (!result.ok) {
      const [problem] = result.error === 'invalid' ? result.problems : [];
      get().notify('problem', problem ? problemText(problem, net, text) : text('requestFailed'));
      return false;
    }
    set({ pending: [...pending, command], sync: sync === 'offline' ? 'offline' : 'saving' });
    show(result.dossier, result.net);
    persist();
    void get().flush();
    return true;
  };
  const startConflict = async (commands: Command[]) => {
    const url = base();
    const theirs = url ? await api.dossier(url) : null;
    if (!theirs?.ok) return waitForConnection();
    set({ theirs: theirs.data, pending: commands, sync: 'conflict' });
  };
  const waitForConnection = () => {
    set({ sync: 'offline' });
    clearTimeout(retry);
    retry = setTimeout(() => void get().flush(), RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)]);
  };

  /** Sends the waiting commands one by one, in order. */
  const send = async (mine: number) => {
    for (;;) {
      const { pending, confirmed, sync } = get();
      const [command, ...rest] = pending;
      const url = base();
      if (!command || !confirmed || !url || sync === 'conflict' || mine !== session) return;
      const result = await api.command(url, command);
      if (mine !== session) return;
      if (result.ok) {
        failures = 0;
        const next = replay(confirmed, [command]);
        // New commands may have been added while this one was on its way.
        const waiting = get().pending.slice(1);
        set({ pending: waiting, sync: waiting.length > 0 ? 'saving' : 'saved' });
        if (next) set({ confirmed: next });
        else await get().reload();
        persist();
      } else if (result.failure.error === 'conflict' || isArchived(result.failure)) {
        return startConflict(get().pending);
      } else if (result.failure.error === 'invalid' || [400, 403, 404, 413].includes(result.failure.status)) {
        // The server will never accept this one. Take it back and keep the rest.
        set({ pending: get().pending.slice(1) });
        get().notify('problem', text('changeRefused'));
        if (rest.length > 0) return startConflict(get().pending);
        set({ sync: 'saved', undoable: [], redoable: [] });
        persist();
        await get().reload();
      } else {
        return waitForConnection();
      }
    }
  };

  return {
    status: 'idle',
    dossier: null,
    net: null,
    confirmed: null,
    shows: null,
    photos: [],
    pending: [],
    sync: 'saved',
    kept: 'yes',
    theirs: null,
    undoable: [],
    redoable: [],
    rackId: null,
    side: 'front',
    selection: null,
    trace: null,
    highlight: null,
    filter: NO_FILTER,
    filtered: null,
    picked: new Set(),
    copied: null,
    hover: null,
    draft: null,
    camera: null,
    language: storedLanguage(),
    notice: null,

    async open(customerId, drawingId, rackId = null) {
      const { confirmed, status } = get();
      if (confirmed?.drawing.id === drawingId && status === 'ready') {
        if (rackId) get().showRack(rackId);
        return;
      }
      get().close();
      const mine = ++session;
      set({ status: 'loading', rackId });
      const url = `/customers/${customerId}/drawings/${drawingId}`;
      const queue = await loadQueue(drawingId).catch(() => undefined);
      const userId = useSession.getState().info?.user?.id;
      let waiting = queue?.userId === userId ? (queue?.commands ?? []) : [];
      // First send what was left behind; the server knows which of them it already has.
      let clash = false;
      while (waiting[0] && !clash) {
        const result = await api.command(url, waiting[0]);
        if (result.ok) waiting = waiting.slice(1);
        else if (
          result.failure.error === 'other' &&
          ![400, 403, 404, 409, 413].includes(result.failure.status)
        )
          break;
        else clash = true;
      }
      const dossier = await api.dossier(url);
      if (mine !== session) return;
      if (!dossier.ok) {
        const missing = dossier.failure.error === 'other' && dossier.failure.status === 404;
        return set({ status: missing ? 'missing' : 'failed' });
      }
      set({ confirmed: dossier.data, status: 'ready', pending: waiting });
      const local = replay(dossier.data, waiting);
      show(local ?? dossier.data);
      if (!local) set({ theirs: dossier.data, sync: 'conflict' });
      else if (waiting.length > 0) waitForConnection();
      else persist();
    },

    async reload() {
      const url = base();
      const mine = session;
      const result = url ? await api.dossier(url) : null;
      if (!result?.ok || mine !== session) return;
      const local = replay(result.data, get().pending);
      if (!local) return set({ theirs: result.data, sync: 'conflict' });
      set({ confirmed: result.data });
      show(local);
    },

    showView(view) {
      const { shows, dossier } = get();
      if (!shows || dossier?.customer.id !== view.customer.id) get().close();
      set({ status: 'ready', shows: { ...view.shows, internal: false }, photos: view.photos });
      // The rack, the side, the camera and the selection stay: the ids are the same in every version.
      show(dossierFromView(view));
    },

    async loadPhotos() {
      const mine = session;
      const customerId = get().dossier?.customer.id;
      const result = customerId && !get().shows ? await api.photos(customerId) : null;
      if (result?.ok && mine === session) set({ photos: result.data });
    },

    edit(change, done) {
      const { dossier, net, undoable, shows } = get();
      if (!dossier || !net || shows || dossier.drawing.archivedAt) return false;
      const edit = new Edit(dossier, net, newId);
      change(edit);
      const { changes } = edit;
      if (changes.length === 0) return true;
      if (!enqueue(changes)) return false;
      set({ undoable: [...undoable, changes].slice(-UNDO_STEPS), redoable: [] });
      if (done) get().notify('ok', done);
      return true;
    },

    undo() {
      const { undoable, redoable } = get();
      const changes = undoable.at(-1);
      if (!changes) return;
      if (enqueue(invertChanges(changes))) {
        set({ undoable: undoable.slice(0, -1), redoable: [...redoable, changes] });
      }
    },
    redo() {
      const { undoable, redoable } = get();
      const changes = redoable.at(-1);
      if (changes && enqueue(changes)) {
        set({ redoable: redoable.slice(0, -1), undoable: [...undoable, changes] });
      }
    },

    resolveConflict(keepMine) {
      const { theirs, pending } = get();
      if (!theirs) return;
      set({ theirs: null, sync: 'saved', confirmed: theirs, pending: [], undoable: [], redoable: [] });
      show(theirs);
      persist();
      if (!keepMine) return;
      // One new command for all of them: its id has never been used.
      for (const command of pending) {
        const { dossier } = get();
        const changes = dossier ? rebaseChanges(dossier, command.changes) : [];
        if (changes.length > 0) enqueue(changes);
      }
    },

    async flush() {
      clearTimeout(retry);
      if (sending) return sending;
      sending = send(session).finally(() => {
        sending = null;
        // Another drawing may have been opened, and changed, while this was busy.
        if (get().sync === 'saving') void get().flush();
      });
      return sending;
    },

    async settle() {
      await get().flush();
      return get().pending.length === 0 && get().sync !== 'conflict';
    },

    close() {
      session++;
      writes++;
      clearTimeout(retry);
      set({
        status: 'idle',
        dossier: null,
        net: null,
        confirmed: null,
        shows: null,
        photos: [],
        pending: [],
        sync: 'saved',
        kept: 'yes',
        theirs: null,
        undoable: [],
        redoable: [],
        rackId: null,
        side: 'front',
        draft: null,
        hover: null,
        filter: NO_FILTER,
        picked: new Set(),
        copied: null,
        ...resolveSelection(null, null, null, NO_FILTER),
      });
    },

    showRack(rackId) {
      if (get().net?.racks.has(rackId)) set({ rackId });
    },
    select(selection) {
      const { dossier, net, draft, rackId, filter } = get();
      // While a cable is being connected only another port counts; clicking beside one changes nothing.
      if (draft && selection && selection.kind !== 'port') return;
      if (draft && selection?.kind === 'port' && net) {
        const taken = selection.id === draft.fromPortId || net.endByPort.has(selection.id);
        if (taken) get().notify('problem', text('portTaken'));
        else set({ draft: { ...draft, toPortId: selection.id } });
        return;
      }
      const resolved = resolveSelection(dossier, net, selection, filter);
      const next = net && selection ? rackOf(net, selection, resolved.highlight, rackId) : null;
      set({ ...resolved, draft: null, ...(next && { rackId: next }) });
    },
    setDraft: (draft) => set({ draft }),
    setFilter(filter) {
      const { dossier, net, selection } = get();
      set({ filter, ...resolveSelection(dossier, net, selection, filter) });
    },
    copySettings(portId) {
      const { net, notify, language } = get();
      if (!net) return;
      const from = portLabel(net, portId);
      set({ copied: { from, settings: copyableSettings(net, portId) } });
      notify('ok', translator(language)('settingsCopied', { name: from }));
    },
    pick: (portIds) => set({ picked: new Set(portIds) }),
    setHover(hover) {
      const old = get().hover;
      if (JSON.stringify(old) !== JSON.stringify(hover)) set({ hover });
    },
    setSide: (side) => set({ side }),
    requestCamera: (request) => set({ camera: { ...request, serial: ++serial } }),
    setLanguage(language) {
      try {
        localStorage.setItem(LANGUAGE_KEY, language);
      } catch {
        // Private browsing without storage: the choice just does not survive a reload.
      }
      set({ language });
    },
    notify: (tone, message) => set({ notice: { id: ++serial, tone, text: message } }),
  };
});

window.addEventListener('online', () => void useStore.getState().flush());
window.addEventListener('beforeunload', (event) => {
  // Waiting changes are kept, but the person should know that others do not see them yet.
  const { sync, pending, kept } = useStore.getState();
  if (sync === 'saving' || (pending.length > 0 && kept !== 'yes')) event.preventDefault();
});

export function useTranslate(): Translate {
  return translator(useStore((s) => s.language));
}

/** May this person change the drawing that is open? Nobody can change what is in the archive. */
export function useCanEdit(): boolean {
  const { canEdit } = useRole();
  return useStore((s) => !s.shows && !s.dossier?.drawing.archivedAt) && canEdit;
}

export const useShows = (): Shows => useStore((s) => s.shows) ?? EVERYTHING;

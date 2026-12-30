import {
  type FullTrace,
  indexNetwork,
  type NetworkIndex,
  traceMembers,
  traceToGateway,
} from '@rackplanner/core';
import type { AppInfo, Dossier, Face, LibraryModel, Mount } from '@rackplanner/schema';
import { create } from 'zustand';
import { type ApiFailure, api } from './api.ts';
import { type Language, type MessageKey, type Translate, translator } from './i18n.ts';

export type Selection =
  | { kind: 'port' | 'cable' | 'endpoint' | 'device'; id: string }
  | { kind: 'slot'; rackId: string; u: number; side: Face };

export interface Highlight {
  portIds: ReadonlySet<string>;
  cableIds: ReadonlySet<string>;
  deviceIds: ReadonlySet<string>;
}

export type CameraRequest = { view: 'fit' | 'side' | 'selection' } | { view: 'port'; portId: string };

export interface Notice {
  id: number;
  tone: 'ok' | 'problem';
  text: string;
}

interface State {
  status: 'loading' | 'ready' | 'empty' | 'failed';
  info: AppInfo | null;
  models: LibraryModel[];
  dossier: Dossier | null;
  net: NetworkIndex | null;
  rackId: string | null;
  side: Face;
  selection: Selection | null;
  trace: FullTrace | null;
  highlight: Highlight | null;
  hover: Selection | null;
  camera: (CameraRequest & { serial: number }) | null;
  language: Language;
  notice: Notice | null;
  busy: boolean;

  load(): Promise<void>;
  reload(): Promise<void>;
  select(selection: Selection | null): void;
  setHover(hover: Selection | null): void;
  setSide(side: Face): void;
  requestCamera(request: CameraRequest): void;
  setLanguage(language: Language): void;
  place(input: { modelId: string; name: string; mount: Mount; positionU: number }): Promise<boolean>;
  move(deviceId: string, mount: Mount, positionU: number): Promise<boolean>;
  remove(deviceId: string, removeCables: boolean): Promise<ApiFailure | null>;
}

const LANGUAGE_KEY = 'rackplanner.language';

function storedLanguage(): Language {
  try {
    return localStorage.getItem(LANGUAGE_KEY) === 'en' ? 'en' : 'nl';
  } catch {
    return 'nl';
  }
}

function resolveSelection(
  net: NetworkIndex | null,
  selection: Selection | null,
): Pick<State, 'selection' | 'trace' | 'highlight'> {
  const none = { selection: null, trace: null, highlight: null };
  if (!net || !selection) return none;
  if (selection.kind === 'slot') return { ...none, selection };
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
  const exists = { port: net.ports, cable: net.cables, endpoint: net.endpoints }[selection.kind].has(
    selection.id,
  );
  if (!exists) return none;
  const trace = traceToGateway(net, { kind: selection.kind, id: selection.id });
  const members = traceMembers(trace);
  return { selection, trace, highlight: { ...members, deviceIds: new Set() } };
}

let serial = 0;

export const useStore = create<State>()((set, get) => {
  const base = () => {
    const { dossier } = get();
    return dossier ? `/customers/${dossier.customer.id}/drawings/${dossier.drawing.id}` : '';
  };
  const revision = () => {
    const { net, rackId } = get();
    return (rackId && net?.racks.get(rackId)?.revision) || 0;
  };
  const notify = (tone: Notice['tone'], key: MessageKey, values?: Record<string, string>) =>
    set({ notice: { id: ++serial, tone, text: translator(get().language)(key, values) } });
  const show = (dossier: Dossier) => {
    const net = indexNetwork(dossier);
    const { rackId, selection } = get();
    const rack = (rackId && net.racks.get(rackId)) || dossier.racks[0];
    set({ dossier, net, rackId: rack?.id ?? null, status: 'ready', ...resolveSelection(net, selection) });
  };
  /** Handles the outcomes that are the same for every change. */
  const settle = async (failure: ApiFailure | null) => {
    if (!failure || failure.error === 'conflict') await get().reload();
    if (failure?.error === 'conflict') notify('problem', 'conflict');
    else if (failure && failure.error !== 'has_cables') notify('problem', 'requestFailed');
    set({ busy: false });
  };

  return {
    status: 'loading',
    info: null,
    models: [],
    dossier: null,
    net: null,
    rackId: null,
    side: 'front',
    selection: null,
    trace: null,
    highlight: null,
    hover: null,
    camera: null,
    language: storedLanguage(),
    notice: null,
    busy: false,

    async load() {
      set({ status: 'loading' });
      const [info, models, customers] = await Promise.all([api.info(), api.models(), api.customers()]);
      if (!info.ok || !models.ok || !customers.ok) return set({ status: 'failed' });
      set({ info: info.data, models: models.data });
      const customer = customers.data.find((c) => c.drawings.length > 0);
      const drawing = customer?.drawings.find((d) => d.kind === 'existing') ?? customer?.drawings[0];
      if (!customer || !drawing) return set({ status: 'empty' });
      const dossier = await api.dossier(`/customers/${customer.id}/drawings/${drawing.id}`);
      if (!dossier.ok) return set({ status: 'failed' });
      show(dossier.data);
    },

    async reload() {
      const result = await api.dossier(base());
      if (result.ok) show(result.data);
    },

    select: (selection) => set(resolveSelection(get().net, selection)),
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

    async place(input) {
      const { rackId } = get();
      if (!rackId) return false;
      set({ busy: true });
      const result = await api.place(base(), rackId, { ...input, expectedRevision: revision() });
      await settle(result.ok ? null : result.failure);
      if (!result.ok) return false;
      get().select({ kind: 'device', id: result.data.deviceId });
      notify('ok', 'placed', { name: input.name });
      return true;
    },

    async move(deviceId, mount, positionU) {
      set({ busy: true });
      const name = get().net?.devices.get(deviceId)?.name ?? '';
      const result = await api.move(base(), deviceId, { mount, positionU, expectedRevision: revision() });
      await settle(result.ok ? null : result.failure);
      if (result.ok) notify('ok', 'moved', { name });
      return result.ok;
    },

    async remove(deviceId, removeCables) {
      set({ busy: true });
      const name = get().net?.devices.get(deviceId)?.name ?? '';
      const result = await api.remove(base(), deviceId, { removeCables, expectedRevision: revision() });
      await settle(result.ok ? null : result.failure);
      if (result.ok) notify('ok', 'removed', { name });
      return result.ok ? null : result.failure;
    },
  };
});

export function useTranslate(): Translate {
  return translator(useStore((s) => s.language));
}

import { layoutModel, outlineOf, type PlacementIssue } from '@rackplanner/core';
import type { LibraryModel, LibraryModule, ModelChange, ModelInput, ModelSummary } from '@rackplanner/schema';
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { type ApiResult, request } from './api.ts';

/**
 * The model library. The list is loaded when it is needed for the first time, a definition when the
 * model is used. Both stay in memory, so placing the same model again also works without a connection.
 */
interface Library {
  models: ModelSummary[] | null;
  failed: boolean;
  definitions: ReadonlyMap<string, LibraryModel>;
  modules: ReadonlyMap<string, LibraryModule[]>;
  load(): Promise<void>;
  fetchModel(id: string): Promise<LibraryModel | null>;
  fetchModules(vendor: string): Promise<LibraryModule[] | null>;
  save(id: string | null, input: ModelInput, version: number): Promise<ApiResult<LibraryModel>>;
  remove(id: string): Promise<ApiResult<unknown>>;
}

const isDraft = (model: LibraryModel) => layoutModel(model.definition).issues.length > 0;

export const useLibrary = create<Library>()((set, get) => {
  let loading: Promise<void> | null = null;
  const remember = (model: LibraryModel) =>
    set({ definitions: new Map(get().definitions).set(model.id, model) });

  return {
    models: null,
    failed: false,
    definitions: new Map(),
    modules: new Map(),

    load() {
      loading ??= request<ModelSummary[]>('GET', '/models').then((result) => {
        loading = null;
        set(result.ok ? { models: result.data, failed: false } : { failed: true });
      });
      return loading;
    },

    async fetchModel(id) {
      const known = get().definitions.get(id);
      if (known) return known;
      const result = await request<LibraryModel>('GET', `/models/${encodeURIComponent(id)}`);
      if (!result.ok) return null;
      remember(result.data);
      return result.data;
    },

    async fetchModules(vendor) {
      const known = get().modules.get(vendor);
      if (known) return known;
      const result = await request<LibraryModule[]>('GET', `/modules?vendor=${encodeURIComponent(vendor)}`);
      if (!result.ok) return null;
      set({ modules: new Map(get().modules).set(vendor, result.data) });
      return result.data;
    },

    async save(id, input, version) {
      const change: ModelChange = { ...input, version };
      const result = await (id === null
        ? request<LibraryModel>('POST', '/models', input)
        : request<LibraryModel>('PUT', `/models/${encodeURIComponent(id)}`, change));
      if (result.ok) {
        remember(result.data);
        // The server writes the summary, so the list is fetched again instead of guessed.
        await get().load();
      }
      return result;
    },

    async remove(id) {
      const result = await request('DELETE', `/models/${encodeURIComponent(id)}`);
      if (result.ok) {
        const definitions = new Map(get().definitions);
        definitions.delete(id);
        set({ definitions, models: get().models?.filter((m) => m.id !== id) ?? null });
      }
      return result;
    },
  };
});

/** The list, or null while it is on its way. */
export function useModels(): { models: ModelSummary[] | null; failed: boolean; retry: () => void } {
  const { models, failed, load } = useLibrary();
  useEffect(() => {
    if (!models) void load();
  }, [models, load]);
  return { models, failed, retry: () => void load() };
}

/** Undefined while loading, null when it does not exist or could not be fetched. */
export function useModel(id: string | null): LibraryModel | null | undefined {
  const known = useLibrary((s) => (id === null ? undefined : s.definitions.get(id)));
  const fetchModel = useLibrary((s) => s.fetchModel);
  const [missing, setMissing] = useState<string | null>(null);
  useEffect(() => {
    if (id === null || known) return;
    let current = true;
    void fetchModel(id).then((model) => {
      if (current && !model) setMissing(id);
    });
    return () => {
      current = false;
    };
  }, [id, known, fetchModel]);
  return id === null || missing === id ? null : known;
}

/** Problems of a model that is only known from the list. A draft cannot be placed anywhere. */
export function checkSummary(
  summary: ModelSummary,
  check: (model: LibraryModel['definition']) => PlacementIssue[],
): PlacementIssue[] {
  if (summary.draft) {
    return [{ code: 'model_layout_invalid', severity: 'error', deviceId: summary.id }];
  }
  return check(outlineOf(summary));
}

export { isDraft };

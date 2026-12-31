import { randomUUIDv7 } from 'node:crypto';
import { summarizeModel } from '@rackplanner/core';
import type { LibraryModel, LibraryModule, ModelInput } from '@rackplanner/schema';
import { asc, eq, sql } from 'drizzle-orm';
import { type Actor, writeAudit } from './audit.ts';
import type { Db } from './client.ts';
import { deviceModels, devices, moduleTypes } from './schema.ts';

const summaryText = sql<string>`${deviceModels.summary}`;
const definitionText = sql<string>`${deviceModels.definition}`;

/** The list as JSON, because taking thousands of rows apart only to join them again would be a waste. */
export function listModels(db: Db): string {
  const rows = db
    .select({ summary: summaryText })
    .from(deviceModels)
    .orderBy(asc(deviceModels.vendor), asc(deviceModels.model), asc(deviceModels.id))
    .all();
  return `[${rows.map((r) => r.summary).join(',')}]`;
}

const COLUMNS = {
  id: deviceModels.id,
  origin: deviceModels.origin,
  version: deviceModels.version,
  modified: deviceModels.modified,
  source: deviceModels.source,
  definition: deviceModels.definition,
};

export function findModel(db: Db, id: string): LibraryModel | undefined {
  return db.select(COLUMNS).from(deviceModels).where(eq(deviceModels.id, id)).get();
}

export function listModules(db: Db, vendor?: string): LibraryModule[] {
  const { id, origin, definition } = moduleTypes;
  return db
    .select({ id, origin, definition })
    .from(moduleTypes)
    .where(vendor === undefined ? undefined : sql`${moduleTypes.vendor} in ('', ${vendor})`)
    .orderBy(asc(moduleTypes.vendor), asc(moduleTypes.model), asc(moduleTypes.id))
    .all();
}

function row(model: LibraryModel) {
  const { vendor, model: name, category, layoutStatus } = model.definition;
  return { ...model, vendor, model: name, category, layoutStatus, summary: summarizeModel(model) };
}

/** What a log entry says about a model. The definition itself is far too long for that. */
function logged({ definition, version, source }: LibraryModel) {
  const { vendor, model, uHeight, depthMm, layoutStatus } = definition;
  return { vendor, model, version, uHeight, depthMm, layoutStatus, source };
}

export type ModelResult =
  { ok: true; model: LibraryModel } | { ok: false; error: 'not_found' | 'conflict' | 'built_in' | 'in_use' };

export function createModel(db: Db, input: ModelInput, actor: Actor): LibraryModel {
  const model: LibraryModel = {
    id: randomUUIDv7(),
    origin: 'own',
    version: 1,
    modified: false,
    ...input,
  };
  db.transaction((tx) => {
    tx.insert(deviceModels).values(row(model)).run();
    writeAudit(db, actor, {
      action: 'model.create',
      objectType: 'model',
      objectId: model.id,
      after: logged(model),
    });
  });
  return model;
}

/** Templates stay as they are. Models from NetBox may be corrected, own models are free to change. */
export function updateModel(
  db: Db,
  id: string,
  { version, ...input }: ModelInput & { version: number },
  actor: Actor,
): ModelResult {
  return db.transaction((tx): ModelResult => {
    const before = findModel(db, id);
    if (!before) return { ok: false, error: 'not_found' };
    if (before.origin === 'template') return { ok: false, error: 'built_in' };
    if (before.version !== version) return { ok: false, error: 'conflict' };
    const model: LibraryModel = {
      ...before,
      ...input,
      version: version + 1,
      modified: before.origin === 'netbox',
    };
    tx.update(deviceModels).set(row(model)).where(eq(deviceModels.id, id)).run();
    writeAudit(db, actor, {
      action: 'model.update',
      objectType: 'model',
      objectId: id,
      before: logged(before),
      after: logged(model),
    });
    return { ok: true, model };
  });
}

/** Devices keep a copy of their model, but would lose the link to it, so a model in use stays. */
export function deleteModel(db: Db, id: string, actor: Actor): ModelResult {
  return db.transaction((tx): ModelResult => {
    const model = findModel(db, id);
    if (!model) return { ok: false, error: 'not_found' };
    if (model.origin !== 'own') return { ok: false, error: 'built_in' };
    if (tx.select({ id: devices.id }).from(devices).where(eq(devices.modelId, id)).limit(1).get()) {
      return { ok: false, error: 'in_use' };
    }
    tx.delete(deviceModels).where(eq(deviceModels.id, id)).run();
    writeAudit(db, actor, {
      action: 'model.delete',
      objectType: 'model',
      objectId: id,
      before: logged(model),
    });
    return { ok: true, model };
  });
}

export interface BuiltIn {
  models: readonly LibraryModel[];
  modules: readonly LibraryModule[];
}

/**
 * Installs what comes with the application. A changed model gets a new version, so a drawing can offer
 * to update its devices. A model that was corrected by a user is left alone.
 */
export function syncLibrary(db: Db, { models, modules }: BuiltIn): void {
  db.transaction((tx) => {
    const present = tx
      .select({
        id: deviceModels.id,
        version: deviceModels.version,
        modified: deviceModels.modified,
        source: deviceModels.source,
        definition: definitionText,
        summary: summaryText,
      })
      .from(deviceModels)
      .all();
    const known = new Map(present.map((m) => [m.id, m]));
    for (const model of models) {
      const old = known.get(model.id);
      if (!old) {
        tx.insert(deviceModels).values(row(model)).run();
        continue;
      }
      if (old.modified) continue;
      const changed = old.definition !== JSON.stringify(model.definition);
      const next = row({ ...model, version: old.version + (changed ? 1 : 0) });
      if (!changed && old.source === model.source && old.summary === JSON.stringify(next.summary)) continue;
      tx.update(deviceModels).set(next).where(eq(deviceModels.id, model.id)).run();
    }
    // Nothing refers to modules, so these are simply replaced.
    tx.delete(moduleTypes).where(sql`${moduleTypes.origin} <> 'own'`).run();
    for (const { id, origin, definition } of modules) {
      const { vendor, model } = definition;
      tx.insert(moduleTypes).values({ id, origin, vendor, model, definition }).run();
    }
  });
}

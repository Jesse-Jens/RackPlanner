import type { LibraryModel } from '@rackplanner/schema';
import { asc, eq, sql } from 'drizzle-orm';
import type { Db } from './client.ts';
import { deviceModels } from './schema.ts';

export function listModels(db: Db): LibraryModel[] {
  return db
    .select({
      id: deviceModels.id,
      isTemplate: deviceModels.isTemplate,
      version: deviceModels.version,
      definition: deviceModels.definition,
    })
    .from(deviceModels)
    .orderBy(asc(deviceModels.vendor), asc(deviceModels.model))
    .all();
}

export function findModel(db: Db, id: string): LibraryModel | undefined {
  return db.select().from(deviceModels).where(eq(deviceModels.id, id)).get();
}

/** Installs the built-in templates; a changed template gets a new version. */
export function syncTemplates(db: Db, models: readonly LibraryModel[]): void {
  db.transaction((tx) => {
    for (const { id, isTemplate, definition } of models) {
      const { vendor, model, category, layoutStatus } = definition;
      const values = { isTemplate, vendor, model, category, layoutStatus, definition };
      tx.insert(deviceModels)
        .values({ id, ...values })
        .onConflictDoUpdate({
          target: deviceModels.id,
          set: { ...values, version: sql`${deviceModels.version} + 1` },
          setWhere: sql`${deviceModels.definition} <> excluded.definition`,
        })
        .run();
    }
  });
}

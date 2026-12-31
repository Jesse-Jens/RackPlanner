import { DEFAULT_SETTINGS, type SessionUser, type Settings } from '@rackplanner/schema';
import { writeAudit } from './audit.ts';
import type { Db } from './client.ts';
import { settings } from './schema.ts';

/** What was stored, with the default for whatever was never set. A new setting needs no migration. */
export function readSettings(db: Db): Settings {
  const stored = db.select({ value: settings.value }).from(settings).get()?.value;
  return { ...DEFAULT_SETTINGS, ...stored };
}

export function saveSettings(db: Db, value: Settings, user: SessionUser): Settings {
  return db.transaction(
    () => {
      const before = readSettings(db);
      db.insert(settings)
        .values({ id: 1, value })
        .onConflictDoUpdate({ target: settings.id, set: { value } })
        .run();
      const changed = (Object.keys(value) as (keyof Settings)[]).filter((key) => value[key] !== before[key]);
      const pick = (from: Settings) => Object.fromEntries(changed.map((key) => [key, from[key]]));
      if (changed.length > 0) {
        writeAudit(db, user, {
          action: 'update',
          objectType: 'settings',
          objectId: 'settings',
          before: pick(before),
          after: pick(value),
        });
      }
      return value;
    },
    { behavior: 'immediate' },
  );
}

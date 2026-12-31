import { createHash } from 'node:crypto';
import type { Brand, SessionUser } from '@rackplanner/schema';
import type { Config } from '../config.ts';
import { writeAudit } from './audit.ts';
import type { Db } from './client.ts';
import { redrawLogo } from './photos.ts';
import { logo } from './schema.ts';
import { readSettings } from './settings.ts';

/** The name of this installation: from the settings, or else from the configuration of the server. */
export const appNameOf = (db: Db, config: Pick<Config, 'appName'>): string =>
  readSettings(db).appName || config.appName;

export function brandOf(db: Db): Brand {
  const { accentColor, barColor, logoOnWhite } = readSettings(db);
  const { hash, width, height } = logo;
  const found = db.select({ hash, width, height }).from(logo).get();
  return { accentColor, barColor, logo: found ? { ...found, onWhite: logoOnWhite } : null };
}

export const readLogo = (db: Db) => db.select({ png: logo.png, hash: logo.hash }).from(logo).get();

/** For documents, which are white: a logo that needs a dark background would not be seen. */
export const logoForPaper = (db: Db): Buffer | null =>
  readSettings(db).logoOnWhite ? (readLogo(db)?.png ?? null) : null;

/** False when it is not a picture. */
export async function saveLogo(db: Db, bytes: Buffer, user: SessionUser): Promise<boolean> {
  const drawn = await redrawLogo(bytes);
  if (!drawn) return false;
  const row = { ...drawn, hash: createHash('sha256').update(drawn.png).digest('hex').slice(0, 16) };
  db.transaction(() => {
    db.insert(logo)
      .values({ id: 1, ...row })
      .onConflictDoUpdate({ target: logo.id, set: row })
      .run();
    writeAudit(db, user, { action: 'update', objectType: 'settings', objectId: 'logo' });
  });
  return true;
}

export function removeLogo(db: Db, user: SessionUser): void {
  db.transaction(() => {
    if (db.delete(logo).run().changes === 0) return;
    writeAudit(db, user, { action: 'delete', objectType: 'settings', objectId: 'logo' });
  });
}

import { existsSync } from 'node:fs';
import { copyFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { type Db, migrationsLeft, openDatabase } from '../db/client.ts';
import { backupsIn, DATABASE, databaseIn, makeBackup, sameAsNow } from './files.ts';

/**
 * Opens the database of an installation. When this version of the application needs another structure, there
 * is a backup first and the update is tried on a copy. If that fails the data stays exactly as it was.
 */
export async function openInstallation(dataDir: string): Promise<Db> {
  const file = databaseIn(dataDir);
  if (existsSync(file) && migrationsLeft(file) > 0) {
    const name = (await sameAsNow(dataDir)) ?? (await makeBackup({ dataDir, reason: 'update' })).name;
    const trial = join(dataDir, 'update-trial.db');
    const remove = async () => {
      for (const end of ['', '-wal', '-shm']) await rm(trial + end, { force: true });
    };
    await remove();
    try {
      await copyFile(join(backupsIn(dataDir), name, DATABASE), trial);
      openDatabase(trial).$client.close();
    } catch (cause) {
      const reason =
        'Refusing to start: the database could not be updated for this version. Nothing was changed, so the ' +
        `previous version still works. There is also a backup: ${name}.`;
      throw new Error(reason, { cause });
    } finally {
      await remove();
    }
  }
  return openDatabase(file);
}

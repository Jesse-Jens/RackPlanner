import { createHash, randomUUID } from 'node:crypto';
import { constants, createReadStream, existsSync } from 'node:fs';
import {
  chmod,
  copyFile,
  link,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { BACKUP_REASONS, type BackupInfo, type BackupReason, zId } from '@rackplanner/schema';
import Database from 'better-sqlite3';
import { z } from 'zod';

/**
 * A backup is a folder with a complete copy of the database, the photos that belong to it and a short
 * description. It is written under another name first, so a folder with a good name is always complete.
 */

export const DATABASE = 'rackplanner.db';
const MANIFEST = 'backup.json';
const UNFINISHED = '.unfinished';
const NAME = /^(\d{4})-(\d\d)-(\d\d)_(\d\d)(\d\d)(\d\d)_([a-z]+)$/;
const SIZES = ['small', 'large'];

export const databaseIn = (dataDir: string) => join(dataDir, DATABASE);
export const backupsIn = (dataDir: string) => join(dataDir, 'backups');

const zManifest = z.object({
  format: z.literal('rackplanner-backup'),
  version: z.literal(1),
  createdAt: z.iso.datetime(),
  reason: z.enum(BACKUP_REASONS),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  bytes: z.number().int().min(0),
  photos: z.number().int().min(0),
  /** When the database was last written, to see whether a second copy would say anything new. */
  writtenAt: z.number().nullable(),
});
type Manifest = z.infer<typeof zManifest>;

function nameFor(at: Date, reason: BackupReason): string {
  const [day, time] = at.toISOString().slice(0, 19).split('T') as [string, string];
  return `${day}_${time.replaceAll(':', '')}_${reason}`;
}

async function sha256(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const part of createReadStream(file)) hash.update(part as Buffer);
  return hash.digest('hex');
}

/** Photos never change once they are written, so a second name for the same file is enough of a copy. */
async function share(from: string, to: string): Promise<void> {
  await mkdir(dirname(to), { recursive: true });
  try {
    await link(from, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw error;
    // Another disk, or a file system without links.
    await copyFile(from, to, constants.COPYFILE_EXCL);
  }
}

/** The photo files that this database refers to, as paths inside the folder with photos. */
function photosOf(client: Database.Database): string[] {
  const table = client.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'photos'").get();
  // A copy from before photos existed.
  if (!table) return [];
  const rows = client.prepare('SELECT customer_id AS customer, id FROM photos').all();
  return z
    .array(z.object({ customer: zId, id: zId }))
    .parse(rows)
    .flatMap(({ customer, id }) => SIZES.map((size) => join(customer, `${id}-${size}.jpg`)));
}

function problemsOf(client: Database.Database): string[] {
  const answers = client.pragma('integrity_check') as { integrity_check: string }[];
  const broken = client.pragma('foreign_key_check') as { table: string }[];
  return [
    ...answers.map((a) => a.integrity_check).filter((text) => text !== 'ok'),
    ...new Set(broken.map((b) => `broken reference in ${b.table}`)),
  ];
}

/** When the database was last written, also when the newest changes are still in the log next to it. */
async function lastWritten(dataDir: string): Promise<number | null> {
  const times = await Promise.all(
    ['', '-wal'].map(async (end) => {
      const found = await stat(databaseIn(dataDir) + end).catch(() => null);
      return found && (end === '' || found.size > 0) ? found.mtimeMs : null;
    }),
  );
  const known = times.filter((at) => at !== null);
  return known.length > 0 ? Math.max(...known) : null;
}

export interface BackupOptions {
  dataDir: string;
  reason: BackupReason;
  /** The open database. Without it the file is opened for reading. */
  client?: Database.Database;
  now?: Date;
}

/** Makes a backup and checks it. Throws when that fails, and then leaves nothing behind. */
export async function makeBackup(options: BackupOptions): Promise<BackupInfo> {
  const { dataDir, reason, now = new Date() } = options;
  const folder = backupsIn(dataDir);
  const work = join(folder, UNFINISHED);
  // Password hashes and secrets for codes are in here, so nobody else on this computer may look.
  await mkdir(folder, { recursive: true, mode: 0o700 });
  await chmod(folder, 0o700).catch(() => {});
  await rm(work, { recursive: true, force: true });
  await mkdir(work, { mode: 0o700 });
  const at = new Date(now);
  while (existsSync(join(folder, nameFor(at, reason)))) at.setSeconds(at.getSeconds() + 1);
  const name = nameFor(at, reason);
  try {
    const writtenAt = await lastWritten(dataDir);
    const copy = join(work, DATABASE);
    const client = options.client ?? new Database(databaseIn(dataDir), { readonly: true });
    try {
      // One moment in time, and without the remains of what was deleted.
      client.prepare('VACUUM INTO ?').run(copy);
    } finally {
      if (!options.client) client.close();
    }
    const { files, problems } = inspect(copy);
    if (problems.length > 0) throw new Error(`The copy of the database is damaged: ${problems[0]}`);
    let photos = 0;
    for (const file of files) {
      try {
        await share(join(dataDir, 'photos', file), join(work, 'photos', file));
        photos += 1;
      } catch (error) {
        // Removed by somebody after the copy of the database was made, or lost earlier.
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
    const manifest: Manifest = {
      ...{ format: 'rackplanner-backup', version: 1, createdAt: at.toISOString(), reason },
      ...{ sha256: await sha256(copy), bytes: (await stat(copy)).size, photos, writtenAt },
    };
    await writeFile(join(work, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
    await rename(work, join(folder, name));
    return infoOf(name, manifest);
  } catch (error) {
    await rm(work, { recursive: true, force: true });
    throw error;
  }
}

function inspect(file: string): { files: string[]; problems: string[] } {
  const client = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const problems = problemsOf(client);
    return { files: problems.length > 0 ? [] : photosOf(client), problems };
  } finally {
    client.close();
  }
}

const infoOf = (name: string, { createdAt, reason, bytes, photos }: Manifest): BackupInfo => ({
  ...{ name, createdAt, reason, bytes },
  // Every photo is two files, and nobody counts files.
  photos: Math.ceil(photos / SIZES.length),
});

async function manifestOf(folder: string): Promise<Manifest | null> {
  try {
    return zManifest.parse(JSON.parse(await readFile(join(folder, MANIFEST), 'utf8')));
  } catch {
    return null;
  }
}

async function readAll(dataDir: string): Promise<{ name: string; manifest: Manifest }[]> {
  const names = await readdir(backupsIn(dataDir)).catch(() => [] as string[]);
  const found = await Promise.all(
    names
      .filter((name) => NAME.test(name))
      .map(async (name) => ({ name, manifest: await manifestOf(join(backupsIn(dataDir), name)) })),
  );
  return found
    .flatMap(({ name, manifest }) => (manifest ? [{ name, manifest }] : []))
    .toSorted((a, b) => b.manifest.createdAt.localeCompare(a.manifest.createdAt));
}

/** Newest first. */
export async function listBackups(dataDir: string): Promise<BackupInfo[]> {
  return (await readAll(dataDir)).map(({ name, manifest }) => infoOf(name, manifest));
}

/** What is wrong with a backup; nothing means that it can be used. */
export async function checkBackup(dataDir: string, name: string): Promise<string[]> {
  if (!NAME.test(name)) return ['this is not the name of a backup'];
  const folder = join(backupsIn(dataDir), name);
  const manifest = await manifestOf(folder);
  if (!manifest) return ['the backup does not exist or its description cannot be read'];
  const copy = join(folder, DATABASE);
  if (!existsSync(copy)) return ['the database is missing'];
  if ((await sha256(copy)) !== manifest.sha256) return ['the database was changed after the backup was made'];
  const { files, problems } = inspect(copy);
  if (problems.length > 0) return problems;
  const present = files.filter((file) => existsSync(join(folder, 'photos', file))).length;
  return present < manifest.photos ? [`${manifest.photos - present} photo files are missing`] : [];
}

/** Removes what is older than the chosen number of days. The newest one always stays. */
export async function removeOldBackups(
  dataDir: string,
  keepDays: number,
  now = new Date(),
): Promise<string[]> {
  const limit = now.getTime() - keepDays * 86_400_000;
  const old = (await readAll(dataDir)).slice(1).filter((b) => Date.parse(b.manifest.createdAt) < limit);
  for (const { name } of old) await rm(join(backupsIn(dataDir), name), { recursive: true, force: true });
  return old.map((b) => b.name);
}

/** A backup from before an update that still says what the database holds now, for a server that keeps restarting. */
export async function sameAsNow(dataDir: string): Promise<string | null> {
  const writtenAt = await lastWritten(dataDir);
  const same = (await readAll(dataDir)).find(
    ({ manifest }) => manifest.reason === 'update' && manifest.writtenAt === writtenAt,
  );
  return same?.name ?? null;
}

/** Whether a server or another command has this database open. */
function inUse(dataDir: string): boolean {
  const file = databaseIn(dataDir);
  if (!existsSync(file)) return false;
  let client: Database.Database | null = null;
  try {
    client = new Database(file, { timeout: 0 });
    // Leaving this mode is only possible for the last one that has the database open.
    client.pragma('journal_mode = DELETE');
    return false;
  } catch (error) {
    // A damaged database is a good reason to restore one.
    return String((error as { code?: string }).code).startsWith('SQLITE_BUSY');
  } finally {
    client?.close();
  }
}

export type RestoreResult = { ok: true; before: string | null } | { ok: false; problems: string[] };

/**
 * Puts a backup in the place of the current data. The current data is kept as a backup first, or in a folder
 * of its own when it is damaged. Everybody has to sign in again, because the backup may hold sessions and
 * invitations that were ended since.
 */
export async function restoreBackup(dataDir: string, name: string, now = new Date()): Promise<RestoreResult> {
  const problems = await checkBackup(dataDir, name);
  if (problems.length > 0) return { ok: false, problems };
  if (inUse(dataDir)) return { ok: false, problems: ['the application is still running; stop it first'] };

  const from = join(backupsIn(dataDir), name);
  const work = join(dataDir, 'restore');
  await rm(work, { recursive: true, force: true });
  await mkdir(work, { mode: 0o700 });
  await copyFile(join(from, DATABASE), join(work, DATABASE));
  const client = new Database(join(work, DATABASE));
  try {
    for (const file of photosOf(client)) {
      if (existsSync(join(from, 'photos', file))) {
        await share(join(from, 'photos', file), join(work, 'photos', file));
      }
    }
    const tables = client.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").pluck().all();
    for (const table of ['sessions', 'invites']) {
      if (tables.includes(table)) client.exec(`DELETE FROM ${table}`);
    }
    if (tables.includes('audit_events')) {
      client
        .prepare(
          `INSERT INTO audit_events (id, at, actor_id, actor_name, action, object_type, object_id)
           VALUES (?, ?, 'system', 'RackPlanner', 'restore', 'backup', ?)`,
        )
        .run(randomUUID(), now.toISOString(), name);
    }
  } finally {
    client.close();
  }

  let before: string | null = null;
  if (existsSync(databaseIn(dataDir))) {
    try {
      before = (await makeBackup({ dataDir, reason: 'restore', now })).name;
    } catch {
      before = join('damaged', nameFor(now, 'restore'));
      const aside = join(dataDir, before);
      await mkdir(aside, { recursive: true, mode: 0o700 });
      for (const part of [DATABASE, `${DATABASE}-wal`, 'photos']) {
        if (existsSync(join(dataDir, part))) await rename(join(dataDir, part), join(aside, part));
      }
    }
  }
  // From here on there are only renames, so little can go wrong halfway. The log belongs to the old database.
  for (const end of ['-wal', '-shm']) await rm(databaseIn(dataDir) + end, { force: true });
  await rm(join(dataDir, 'photos'), { recursive: true, force: true });
  if (existsSync(join(work, 'photos'))) await rename(join(work, 'photos'), join(dataDir, 'photos'));
  await rename(join(work, DATABASE), databaseIn(dataDir));
  await rm(work, { recursive: true, force: true });
  return { ok: true, before };
}

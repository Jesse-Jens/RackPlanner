import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { copyFile, cp, mkdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { BackupInfo, BackupStatus, SessionUser } from '@rackplanner/schema';
import Database from 'better-sqlite3';
import { asc, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import sharp from 'sharp';
import { afterAll, describe, expect, it } from 'vitest';
import {
  backupsIn,
  checkBackup,
  databaseIn,
  listBackups,
  makeBackup,
  removeOldBackups,
  restoreBackup,
} from '../src/backup/files.ts';
import { lastPlanned } from '../src/backup/service.ts';
import { openInstallation } from '../src/backup/update.ts';
import { migrationsLeft, openDatabase } from '../src/db/client.ts';
import { insertDossier } from '../src/db/drawing-store.ts';
import { Photos } from '../src/db/photos.ts';
import * as t from '../src/db/schema.ts';
import { ADMIN, smallCustomer, testApp } from './helpers.ts';

const folders: string[] = [];
afterAll(async () => {
  for (const folder of folders) await rm(folder, { recursive: true, force: true });
});
function newFolder(): string {
  const folder = join(tmpdir(), 'rackplanner-test', crypto.randomUUID());
  folders.push(folder);
  return folder;
}
const DAY = 86_400_000;
const START = new Date('2026-01-10T02:00:00.000Z');
const later = (days: number) => new Date(START.getTime() + days * DAY);

/** An installation on disk with one customer, one photo, an account and a session. */
async function installation() {
  const dataDir = newFolder();
  const db = await openInstallation(dataDir);
  const one = smallCustomer('AA');
  insertDossier(db, one.dossier);
  const photos = new Photos(db, dataDir);
  const customerId = one.dossier.customer.id;
  const bytes = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#336699' } })
    .jpeg()
    .toBuffer();
  const taken = { rackId: one.rack.id, side: 'front', takenAt: START.toISOString() } as const;
  const added = await photos.add(customerId, taken, bytes, ADMIN);
  if (!added.ok) throw new Error('no photo');
  db.insert(t.users).values({ id: 'u1', name: 'Test', email: 'test@example.com', role: 'admin' }).run();
  db.insert(t.sessions)
    .values({ tokenHash: 'x', userId: 'u1', entrance: 'staff', createdAt: 1, lastSeenAt: 1 })
    .run();
  return { dataDir, db, one, photos, customerId, photoId: added.photo.id };
}

/** Everything in the database, table by table and in the order in which it was added. */
function contentsOf(file: string): Record<string, unknown[]> {
  const client = new Database(file, { readonly: true });
  try {
    const tables = client
      .prepare(
        "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .pluck()
      .all() as string[];
    return Object.fromEntries(
      tables.map((name) => [name, client.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all()]),
    );
  } finally {
    client.close();
  }
}

describe('a backup', () => {
  it('has the same contents as the database and the photos, while the application runs', async () => {
    const c = await installation();
    const made = await makeBackup({ dataDir: c.dataDir, reason: 'manual', now: START, client: c.db.$client });
    expect(made).toMatchObject({ name: '2026-01-10_020000_manual', reason: 'manual', photos: 1 });
    const folder = join(backupsIn(c.dataDir), made.name);
    expect(contentsOf(databaseIn(folder))).toEqual(contentsOf(databaseIn(c.dataDir)));
    const large = join('photos', c.customerId, `${c.photoId}-large.jpg`);
    expect(readFileSync(join(folder, large))).toEqual(readFileSync(join(c.dataDir, large)));
    // One file that is complete by itself.
    expect(readdirSync(folder).toSorted()).toEqual(['backup.json', 'photos', 'rackplanner.db']);
    expect(await checkBackup(c.dataDir, made.name)).toEqual([]);
    expect(await listBackups(c.dataDir)).toEqual([made]);
    c.db.$client.close();
  });

  it('contains nothing of a customer who was deleted before it was made', async () => {
    const c = await installation();
    c.db.run(sql`UPDATE customers SET internal_notes = 'HERKENBAAR-VERWIJDERD'`);
    c.db.delete(t.customers).run();
    await c.photos.removeAll(c.customerId);
    const made = await makeBackup({ dataDir: c.dataDir, reason: 'daily', client: c.db.$client });
    c.db.$client.pragma('wal_checkpoint(TRUNCATE)');
    for (const file of [databaseIn(join(backupsIn(c.dataDir), made.name)), databaseIn(c.dataDir)]) {
      expect(readFileSync(file).includes('HERKENBAAR-VERWIJDERD')).toBe(false);
    }
    expect(made.photos).toBe(0);
    c.db.$client.close();
  });

  it('is refused when it was damaged or is not a backup', async () => {
    const c = await installation();
    c.db.$client.close();
    const { name } = await makeBackup({ dataDir: c.dataDir, reason: 'manual', now: START });
    const folder = join(backupsIn(c.dataDir), name);
    await rm(join(folder, 'photos', c.customerId, `${c.photoId}-large.jpg`));
    expect(await checkBackup(c.dataDir, name)).toEqual(['1 photo files are missing']);
    const bytes = readFileSync(databaseIn(folder));
    bytes.writeUInt8((bytes.at(5000) ?? 0) ^ 1, 5000);
    await writeFile(databaseIn(folder), bytes);
    expect((await checkBackup(c.dataDir, name))[0]).toContain('changed after');
    const before = contentsOf(databaseIn(c.dataDir));
    for (const wrong of [name, '2026-01-10_020000_daily', '../..', '']) {
      expect(await restoreBackup(c.dataDir, wrong), wrong).toMatchObject({ ok: false });
    }
    expect(contentsOf(databaseIn(c.dataDir))).toEqual(before);
  });

  it('leaves nothing behind when it fails', async () => {
    const dataDir = newFolder();
    await mkdir(dataDir, { recursive: true });
    await writeFile(databaseIn(dataDir), 'this is not a database, but it is long enough to look like a file');
    await expect(makeBackup({ dataDir, reason: 'manual' })).rejects.toThrow();
    expect(readdirSync(backupsIn(dataDir))).toEqual([]);
  });

  it('is removed after the chosen number of days, but the newest one stays', async () => {
    const c = await installation();
    const names: string[] = [];
    for (const day of [0, 1, 2, 3]) {
      const now = later(day);
      names.unshift(
        (await makeBackup({ dataDir: c.dataDir, reason: 'daily', now, client: c.db.$client })).name,
      );
    }
    const left = async () => (await listBackups(c.dataDir)).map((b) => b.name);
    expect(await removeOldBackups(c.dataDir, 2, later(3.5))).toEqual(names.slice(2));
    expect(await left()).toEqual(names.slice(0, 2));
    await removeOldBackups(c.dataDir, 2, later(300));
    expect(await left()).toEqual(names.slice(0, 1));
    c.db.$client.close();
  });
});

describe('restoring', () => {
  it('brings back exactly what was there, and keeps what is replaced', async () => {
    const c = await installation();
    const { name } = await makeBackup({
      dataDir: c.dataDir,
      reason: 'daily',
      client: c.db.$client,
      now: START,
    });
    const before = contentsOf(databaseIn(c.dataDir));
    c.db.delete(t.customers).run();
    await c.photos.removeAll(c.customerId);
    insertDossier(c.db, smallCustomer('BB').dossier);

    expect(await restoreBackup(c.dataDir, name)).toEqual({
      ok: false,
      problems: ['the application is still running; stop it first'],
    });
    c.db.$client.close();
    const result = await restoreBackup(c.dataDir, name, later(1));
    expect(result).toEqual({ ok: true, before: '2026-01-11_020000_restore' });

    const after = contentsOf(databaseIn(c.dataDir));
    // Sessions end, and the restore itself is in the audit log.
    expect(after).toEqual({
      ...before,
      sessions: [],
      audit_events: [
        ...(before.audit_events ?? []),
        expect.objectContaining({ action: 'restore', object_id: name }),
      ],
    });
    expect(before.sessions).toHaveLength(1);
    const db = await openInstallation(c.dataDir);
    expect(new Photos(db, c.dataDir).file(c.customerId, c.photoId, 'large')).not.toBeNull();
    db.$client.close();

    // What was there before the restore can be put back in the same way.
    expect(await restoreBackup(c.dataDir, '2026-01-11_020000_restore', later(2))).toMatchObject({ ok: true });
    const again = openDatabase(databaseIn(c.dataDir));
    expect(again.select().from(t.customers).all()).toMatchObject([{ shortCode: 'BB' }]);
    again.$client.close();
    expect(readdirSync(c.dataDir).toSorted()).toEqual(['backups', 'rackplanner.db']);
  });

  it('works when the current database is damaged, and puts that one aside', async () => {
    const c = await installation();
    const { name } = await makeBackup({
      dataDir: c.dataDir,
      reason: 'daily',
      client: c.db.$client,
      now: START,
    });
    c.db.$client.close();
    await writeFile(databaseIn(c.dataDir), 'x'.repeat(20_000));
    const result = await restoreBackup(c.dataDir, name, later(1));
    expect(result).toEqual({ ok: true, before: join('damaged', '2026-01-11_020000_restore') });
    const aside = join(c.dataDir, 'damaged', '2026-01-11_020000_restore');
    expect(readdirSync(aside).toSorted()).toEqual(['photos', 'rackplanner.db']);
    const db = await openInstallation(c.dataDir);
    expect(db.select().from(t.customers).all()).toHaveLength(1);
    db.$client.close();
  });

  it('works from the command line', async () => {
    const c = await installation();
    c.db.$client.close();
    const run = (...args: string[]) =>
      promisify(execFile)(process.execPath, [resolve(import.meta.dirname, '../src/cli.ts'), ...args], {
        env: { ...process.env, DATA_DIR: c.dataDir },
      });
    expect((await run('backups')).stdout).toContain('no backups yet');
    await run('backup');
    const [made] = await listBackups(c.dataDir);
    expect((await run('check')).stdout).toBe(`${made?.name}: ok\n`);
    expect((await run('restore', made?.name ?? '')).stdout).toContain(`${made?.name} was restored.`);
    await expect(run('restore')).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('_manual'),
    });
    await expect(run('restore', 'nothing')).rejects.toMatchObject({ code: 1 });
    await expect(run('unknown')).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('Commands'),
    });
  });
});

describe('a new version of the application', () => {
  /** A database as an older version left it, without the last migration. */
  async function older() {
    const c = await installation();
    const client = c.db.$client;
    client.pragma('foreign_keys = OFF');
    client.exec(
      'DELETE FROM __drizzle_migrations WHERE created_at = (SELECT max(created_at) FROM __drizzle_migrations)',
    );
    return { ...c, client };
  }

  it('makes a backup first, and changes nothing when the update fails', async () => {
    const c = await older();
    // The last migration makes something that is already there, so it cannot run.
    c.client.close();
    const before = contentsOf(databaseIn(c.dataDir));
    await expect(openInstallation(c.dataDir)).rejects.toThrow(/Nothing was changed.*_update/s);
    expect(contentsOf(databaseIn(c.dataDir))).toEqual(before);
    // A server that keeps restarting does not fill the disk with copies of the same thing.
    await expect(openInstallation(c.dataDir)).rejects.toThrow();
    expect((await listBackups(c.dataDir)).map((b) => b.reason)).toEqual(['update']);
    expect(readdirSync(c.dataDir).filter((n) => n.startsWith('update-trial'))).toEqual([]);
  });

  it('brings an older database up to date, after a backup of how it was', async () => {
    const dataDir = newFolder();
    const migrations = join(dataDir, 'older');
    const all = resolve(import.meta.dirname, '../drizzle');
    await cp(all, migrations, { recursive: true });
    const journal = JSON.parse(readFileSync(join(all, 'meta/_journal.json'), 'utf8'));
    const last = journal.entries.pop();
    await writeFile(join(migrations, 'meta/_journal.json'), JSON.stringify(journal));
    const client = new Database(databaseIn(dataDir));
    migrate(drizzle(client), { migrationsFolder: migrations });
    client.exec("INSERT INTO customers (id, name, short_code) VALUES ('c1', 'Voorbeeld', 'VB')");
    client.close();
    expect(migrationsLeft(databaseIn(dataDir))).toBe(1);

    const db = await openInstallation(dataDir);
    expect(db.select().from(t.customers).all()).toMatchObject([{ name: 'Voorbeeld' }]);
    db.$client.close();
    expect(migrationsLeft(databaseIn(dataDir))).toBe(0);
    const [made] = await listBackups(dataDir);
    expect(made?.reason).toBe('update');
    expect(migrationsLeft(databaseIn(join(backupsIn(dataDir), made?.name ?? '')))).toBe(1);
    expect(last.idx).toBeGreaterThan(9);
  });

  it('makes no backup when there is nothing to update', async () => {
    const c = await installation();
    c.db.$client.close();
    (await openInstallation(c.dataDir)).$client.close();
    expect(await listBackups(c.dataDir)).toEqual([]);
  });

  it('refuses a database of a newer version', async () => {
    const c = await installation();
    c.db.$client.exec("INSERT INTO __drizzle_migrations (hash, created_at) VALUES ('x', 9999999999999)");
    c.db.$client.close();
    await expect(openInstallation(c.dataDir)).rejects.toThrow('newer version');
  });
});

describe('every day', () => {
  it('is planned at an hour of the server, also around that hour', () => {
    const at = (hour: number, minute = 0) => new Date(2026, 2, 10, hour, minute);
    expect(lastPlanned(at(2, 59), 3)).toEqual(new Date(2026, 2, 9, 3));
    expect(lastPlanned(at(3), 3)).toEqual(at(3));
    expect(lastPlanned(at(23), 3)).toEqual(at(3));
  });

  it('makes one backup, removes old ones and files that belong to nothing', async () => {
    const { apps, config: used } = await testApp();
    const { backups } = apps.services;
    folders.push(used.dataDir);
    const now = new Date(2026, 2, 10, 4);
    expect(await backups.look(now)).toMatchObject({ reason: 'daily' });
    expect(await backups.look(new Date(2026, 2, 11, 2))).toBeNull();
    const stray = join(used.dataDir, 'photos', 'x', 'y-large.jpg');
    const young = join(used.dataDir, 'photos', 'x', 'z-large.jpg');
    await mkdir(join(used.dataDir, 'photos', 'x'), { recursive: true });
    await writeFile(stray, '');
    await copyFile(stray, young);
    const old = new Date(2026, 2, 9);
    await utimes(stray, old, old);
    const next = new Date(2026, 2, 11, 3, 5);
    await utimes(young, next, next);
    expect(await backups.look(next)).toMatchObject({ reason: 'daily' });
    expect([existsSync(stray), existsSync(young)]).toEqual([false, true]);
    expect((await backups.status()).backups).toHaveLength(2);
    // The standard is 30 days.
    await backups.look(new Date(2026, 4, 1));
    expect((await backups.status()).backups).toHaveLength(1);
  });

  it('is shown to administrators only, who can also make one', async () => {
    const c = await testApp();
    folders.push(c.config.dataDir);
    const post = { method: 'POST', url: '/api/backups' } as const;
    const made = await c.app.inject(post);
    expect(made.statusCode, made.body).toBe(200);
    const status = (await c.app.inject('/api/backups')).json<BackupStatus>();
    expect(status).toEqual({ failedAt: null, backups: [made.json<BackupInfo>()] });
    const last = c.db.select().from(t.auditEvents).orderBy(asc(t.auditEvents.at)).all().at(-1);
    expect(last).toMatchObject({ action: 'backup', actorName: 'Test' });

    for (const role of ['technician', 'reader'] as const) {
      const user: SessionUser = { id: 'u2', name: 'Ander', role };
      const { app } = await testApp({ user });
      expect((await app.inject('/api/backups')).statusCode).toBe(403);
      expect((await app.inject(post)).statusCode).toBe(403);
    }
  });

  it('says so when a backup fails', async () => {
    const c = await testApp();
    folders.push(c.config.dataDir);
    await mkdir(c.config.dataDir, { recursive: true });
    await writeFile(backupsIn(c.config.dataDir), 'a file in the place of the folder');
    const response = await c.app.inject({ method: 'POST', url: '/api/backups' });
    expect([response.statusCode, response.json()]).toEqual([500, { error: 'backup_failed' }]);
    const status = (await c.app.inject('/api/backups')).json<BackupStatus>();
    expect(status.failedAt).not.toBeNull();
    const { backups } = c.apps.services;
    await backups.start({ info: () => {}, error: () => {} });
    expect((await c.app.inject('/api/session')).json()).toMatchObject({ backupAttention: true });
    await rm(backupsIn(c.config.dataDir));
    await backups.make('manual');
    expect((await c.app.inject('/api/session')).json()).toMatchObject({ backupAttention: false });
    await backups.stop();
  });
});

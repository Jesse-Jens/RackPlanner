import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { type BetterSQLite3Database, drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import * as schema from './schema.ts';

export type Db = BetterSQLite3Database<typeof schema> & { $client: Database.Database };

const MIGRATIONS = resolve(import.meta.dirname, '../../drizzle');
const HISTORY = "SELECT count(*) FROM sqlite_schema WHERE name = '__drizzle_migrations'";

/** How many migrations this database still has to get. Throws when it was made by a newer version. */
export function migrationsLeft(file: string): number {
  const journal = JSON.parse(readFileSync(join(MIGRATIONS, 'meta/_journal.json'), 'utf8'));
  const known = (journal.entries as { when: number }[]).map((e) => e.when);
  if (file === ':memory:' || !existsSync(file)) return known.length;
  const client = new Database(file, { readonly: true });
  try {
    if (client.prepare(HISTORY).pluck().get() === 0) return known.length;
    const last = client.prepare('SELECT max(created_at) FROM __drizzle_migrations').pluck().get();
    if (Number(last) > Math.max(...known)) {
      throw new Error('Refusing to start: the database was made by a newer version of the application.');
    }
    return known.filter((when) => when > Number(last)).length;
  } finally {
    client.close();
  }
}

/** Opens a database that is up to date, also while the application uses it. */
export function connect(file: string): Db {
  const client = new Database(file);
  client.pragma('journal_mode = WAL');
  client.pragma('busy_timeout = 5000');
  // What was deleted is overwritten, and not only marked as free space.
  client.pragma('secure_delete = ON');
  client.pragma('foreign_keys = ON');
  return drizzle(client, { schema });
}

/** Opens the database and brings it up to date. Throws when a migration fails, so the app does not start. */
export function openDatabase(file: string): Db {
  migrationsLeft(file);
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = connect(file);
  const client = db.$client;
  // A migration that rebuilds a table drops the old one, which would remove everything that refers to it.
  client.pragma('foreign_keys = OFF');
  dropTriggers(client);
  migrate(db, { migrationsFolder: MIGRATIONS });
  client.exec(readFileSync(join(import.meta.dirname, 'rules.sql'), 'utf8'));
  const broken = client.pragma('foreign_key_check') as { table: string }[];
  if (broken.length > 0) throw new Error(`The database has broken references in ${broken[0]?.table}.`);
  client.pragma('foreign_keys = ON');
  return db;
}

/** Only when there is something to migrate from; the first migrations still create their own triggers. */
function dropTriggers(client: Database.Database): void {
  if (client.prepare(HISTORY).pluck().get() === 0) return;
  // Up to migration 5 the triggers were part of the migrations, and 5 removes them itself.
  if ((client.prepare('SELECT count(*) FROM __drizzle_migrations').pluck().get() as number) <= 5) return;
  const names = client.prepare("SELECT name FROM sqlite_schema WHERE type = 'trigger'").pluck().all();
  for (const name of names as string[]) client.exec(`DROP TRIGGER "${name}"`);
}

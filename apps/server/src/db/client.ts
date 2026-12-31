import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { type BetterSQLite3Database, drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import * as schema from './schema.ts';

export type Db = BetterSQLite3Database<typeof schema> & { $client: Database.Database };

/** Opens the database and brings it up to date. Throws when a migration fails, so the app does not start. */
export function openDatabase(file: string): Db {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const client = new Database(file);
  client.pragma('journal_mode = WAL');
  client.pragma('busy_timeout = 5000');
  const db = drizzle(client, { schema });
  // A migration that rebuilds a table drops the old one, which would remove everything that refers to it.
  client.pragma('foreign_keys = OFF');
  dropTriggers(client);
  migrate(db, { migrationsFolder: resolve(import.meta.dirname, '../../drizzle') });
  client.exec(readFileSync(join(import.meta.dirname, 'rules.sql'), 'utf8'));
  const broken = client.pragma('foreign_key_check') as { table: string }[];
  if (broken.length > 0) throw new Error(`The database has broken references in ${broken[0]?.table}.`);
  client.pragma('foreign_keys = ON');
  return db;
}

/** Only when there is something to migrate from; the first migrations still create their own triggers. */
function dropTriggers(client: Database.Database): void {
  const count = client.prepare("SELECT count(*) FROM sqlite_schema WHERE name = '__drizzle_migrations'");
  if (count.pluck().get() === 0) return;
  // Up to migration 5 the triggers were part of the migrations, and 5 removes them itself.
  if ((client.prepare('SELECT count(*) FROM __drizzle_migrations').pluck().get() as number) <= 5) return;
  const names = client.prepare("SELECT name FROM sqlite_schema WHERE type = 'trigger'").pluck().all();
  for (const name of names as string[]) client.exec(`DROP TRIGGER "${name}"`);
}

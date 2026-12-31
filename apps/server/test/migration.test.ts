import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { openDatabase } from '../src/db/client.ts';

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'rackplanner-'));
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

/** A database as version 0.1 left it, with one switch, one panel and a cable between them. */
function oldDatabase(file: string): void {
  const migrations = join(folder, 'migrations');
  cpSync(resolve(import.meta.dirname, '../drizzle'), migrations, { recursive: true });
  const journal = join(migrations, 'meta/_journal.json');
  const content = JSON.parse(readFileSync(journal, 'utf8'));
  writeFileSync(journal, JSON.stringify({ ...content, entries: content.entries.slice(0, 5) }));
  const client = new Database(file);
  migrate(drizzle(client), { migrationsFolder: migrations });
  client.exec(`
    INSERT INTO customers (id, name, short_code) VALUES ('c', 'Voorbeeld', 'VB');
    INSERT INTO drawings (id, customer_id, kind, name) VALUES ('d', 'c', 'existing', 'Bestaand');
    INSERT INTO sites (id, customer_id, drawing_id, name) VALUES ('s', 'c', 'd', 'Vestiging');
    INSERT INTO rooms (id, customer_id, drawing_id, site_id, name) VALUES ('r', 'c', 'd', 's', 'Ruimte');
    INSERT INTO rack_rows (id, customer_id, drawing_id, site_id, room_id, name)
      VALUES ('w', 'c', 'd', 's', 'r', 'Rij');
    INSERT INTO racks (id, customer_id, drawing_id, site_id, row_id, name, position_in_row, height_u, type,
      width_mm, outer_depth_mm, rail_distance_mm)
      VALUES ('k', 'c', 'd', 's', 'w', 'R1', 1, 42, 'cabinet', 800, 1000, 740);
    INSERT INTO device_models (id, is_template, vendor, model, category, layout_status, definition)
      VALUES ('tpl-switch-24-4', 1, '', 'Switch', 'switch', 'approximate', '{}');
    INSERT INTO devices (id, customer_id, drawing_id, rack_id, model_id, name, mount, position_u, model_snapshot)
      VALUES ('x', 'c', 'd', 'k', 'tpl-switch-24-4', 'PP1', 'front', 10, '{}');
    INSERT INTO ports (id, customer_id, drawing_id, device_id, model_key, name, port_type, function, paired_port_id)
      VALUES ('p1', 'c', 'd', 'x', 'copper:1', '1', 'rj45', 'passthrough', NULL),
             ('p2', 'c', 'd', 'x', 'copper:1:back', '1', 'idc', 'passthrough', 'p1'),
             ('p3', 'c', 'd', 'x', 'uplink:1', 'SFP 1', 'sfp', 'network', NULL);
    INSERT INTO endpoints (id, customer_id, drawing_id, name, kind) VALUES ('n', 'c', 'd', 'WP-01', 'workstation');
    INSERT INTO ports (id, customer_id, drawing_id, endpoint_id, model_key, name, port_type, function)
      VALUES ('p4', 'c', 'd', 'n', 'port:1', '1', 'rj45', 'network');
    INSERT INTO cables (id, customer_id, drawing_id, kind, color) VALUES ('q', 'c', 'd', 'cat6', '#000000');
    INSERT INTO cable_ends (id, customer_id, drawing_id, cable_id, side, lane, port_id)
      VALUES ('e', 'c', 'd', 'q', 'A', 1, 'p1');
    INSERT INTO audit_events (id, actor_id, actor_name, action, object_type, object_id)
      VALUES ('a', 'u', 'Test', 'x', 'y', 'z');
  `);
  client.close();
}

it('keeps everything when a database of an earlier version is opened', () => {
  const file = join(folder, 'old.db');
  oldDatabase(file);
  const { $client: client } = openDatabase(file);
  const count = (table: string) => client.prepare(`SELECT count(*) FROM ${table}`).pluck().get();
  const tables = ['devices', 'endpoints', 'ports', 'cables', 'cable_ends', 'audit_events'];
  expect(tables.map(count)).toEqual([1, 1, 4, 1, 1, 1]);
  expect(client.prepare('SELECT id, paired_port_id AS pair FROM ports ORDER BY id').all()).toEqual([
    { id: 'p1', pair: 'p2' },
    { id: 'p2', pair: 'p1' },
    { id: 'p3', pair: null },
    { id: 'p4', pair: null },
  ]);
  expect(
    client.prepare('SELECT origin, model_id FROM device_models m JOIN devices ON model_id = m.id').all(),
  ).toEqual([{ origin: 'template', model_id: 'tpl-switch-24-4' }]);

  // The rules still hold after the tables were built again, also after opening it once more.
  client.close();
  const again = openDatabase(file).$client;
  expect(() => again.exec("UPDATE ports SET id = 'other' WHERE id = 'p3'")).toThrow(/permanent/);
  expect(() => again.exec('DELETE FROM audit_events')).toThrow(/append-only/);
  expect(() => again.exec("UPDATE ports SET port_type = 'token-ring' WHERE id = 'p3'")).toThrow(/CHECK/);
  expect(() => again.exec("UPDATE ports SET device_id = 'nothing' WHERE id = 'p3'")).toThrow(/FOREIGN KEY/);
  expect(() => again.exec("UPDATE endpoints SET kind = 'toaster' WHERE id = 'n'")).toThrow(/CHECK/);
  again.exec("UPDATE ports SET port_type = 'qsfp56' WHERE id = 'p3'");
  again.exec("UPDATE endpoints SET kind = 'guest' WHERE id = 'n'");
  again.exec("DELETE FROM customers WHERE id = 'c'");
  expect(again.prepare('SELECT count(*) FROM ports').pluck().get()).toBe(0);
  again.close();
});

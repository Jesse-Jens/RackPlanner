import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DossierBuilder, Edit, indexNetwork, revisionsFor, sequentialIds } from '@rackplanner/core';
import { LIBRARY, MODULE_LIBRARY, templateById } from '@rackplanner/library';
import type { Command, Dossier, SessionUser } from '@rackplanner/schema';
import type { FastifyInstance, InjectOptions } from 'fastify';
import { type AppOptions, buildApp } from '../src/app.ts';
import { type Config, loadConfig } from '../src/config.ts';
import { openDatabase } from '../src/db/client.ts';
import { insertDossier } from '../src/db/drawing-store.ts';
import { syncLibrary } from '../src/db/library.ts';

export const ADMIN: SessionUser = { id: 'u1', name: 'Test', role: 'admin' };

export function testDb() {
  const db = openDatabase(':memory:');
  syncLibrary(db, { models: LIBRARY, modules: MODULE_LIBRARY });
  return db;
}

/** A customer with one rack: a switch at U10, a panel at U11 and one patch cable. */
export function smallCustomer(prefix: string) {
  const b = new DossierBuilder(sequentialIds(prefix), { name: `Voorbeeld ${prefix}`, shortCode: prefix });
  const site = b.site('Vestiging');
  const row = b.row(b.room(site, 'Ruimte'), 'Rij');
  const rack = b.rack(row, { name: 'R1' });
  const sw = b.device(rack, 'SW1', templateById('tpl-switch-24-4'), 10);
  const panel = b.device(rack, 'PP1', templateById('tpl-panel-24'), 11);
  const patch = b.cable('cat6', b.port(sw, 'copper:1'), b.port(panel, 'copper:1'));
  return { b, dossier: b.dossier, site, row, rack, sw, panel, patch };
}

/** What the interface sends for one step of a person. */
export function command(dossier: Dossier, change: (edit: Edit) => void): Command {
  const edit = new Edit(dossier, indexNetwork(dossier), randomUUID);
  change(edit);
  const { changes } = edit;
  return { id: randomUUID(), changes, revisions: revisionsFor(dossier, changes) };
}

/** Behaves like a page of the application itself, which is what the check on changes asks for. */
export function asPage(app: FastifyInstance) {
  return {
    inject: (options: string | InjectOptions) => {
      const request = typeof options === 'string' ? { url: options } : options;
      const headers = { 'sec-fetch-site': 'same-origin', ...request.headers };
      return app.inject({ method: 'GET', ...request, headers });
    },
  };
}

export const testConfig = (env: Record<string, string> = { NODE_ENV: 'development' }): Config => ({
  ...loadConfig({ APP_NAME: 'Test', ...env }),
  webDir: '/nonexistent',
  dataDir: join(tmpdir(), 'rackplanner-test', randomUUID()),
});

export async function testApp(
  options: { user?: SessionUser | null; customerUser?: SessionUser | null; config?: Config } & Partial<
    Pick<AppOptions, 'accessKeys' | 'heartbeatMs'>
  > = {},
) {
  const { config = testConfig(), accessKeys, heartbeatMs } = options;
  const db = testDb();
  const one = smallCustomer('AA');
  const two = smallCustomer('BB');
  insertDossier(db, one.dossier);
  insertDossier(db, two.dossier);
  const user = options.user === undefined ? ADMIN : options.user;
  // Without a fixed user the configured way to sign in is used.
  const fixed = config.authMode === 'development';
  const apps = await buildApp({
    config,
    db,
    ...(fixed && { authenticate: { staff: () => user, customer: () => options.customerUser ?? null } }),
    ...(accessKeys && { accessKeys }),
    ...(heartbeatMs && { heartbeatMs }),
  });
  const base = (c: typeof one) => `/api/customers/${c.dossier.customer.id}/drawings/${c.dossier.drawing.id}`;
  return { app: asPage(apps.staff), customerApp: asPage(apps.customer), apps, config, db, one, two, base };
}

/** Every route of an app as "GET /api/customers", from its own route table. */
export async function allRoutes(app: FastifyInstance): Promise<string[]> {
  await app.ready();
  const routes: string[] = [];
  const stack: string[] = [];
  for (const line of app.printRoutes({ commonPrefix: false }).split('\n')) {
    const match = /^([│ ├└─]*)(\S.*?) \((.+)\)$/.exec(line) ?? /^([│ ├└─]*)(\S+)$/.exec(line);
    if (!match) continue;
    const depth = (match[1] ?? '').length / 4;
    stack.length = depth;
    stack[depth] = match[2] ?? '';
    for (const method of (match[3] ?? '').split(', ').filter((m) => m && m !== 'HEAD')) {
      routes.push(`${method} ${stack.join('')}`);
    }
  }
  return routes.toSorted();
}

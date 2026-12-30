import { DossierBuilder, sequentialIds } from '@rackplanner/core';
import { LIBRARY, templateById } from '@rackplanner/library';
import type { SessionUser } from '@rackplanner/schema';
import { buildApp } from '../src/app.ts';
import { openDatabase } from '../src/db/client.ts';
import { insertDossier } from '../src/db/drawing-store.ts';
import { syncTemplates } from '../src/db/library.ts';

export const ADMIN: SessionUser = { id: 'u1', name: 'Test', role: 'admin' };

export function testDb() {
  const db = openDatabase(':memory:');
  syncTemplates(db, LIBRARY);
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

export async function testApp(user: SessionUser | null = ADMIN) {
  const db = testDb();
  const one = smallCustomer('AA');
  const two = smallCustomer('BB');
  insertDossier(db, one.dossier);
  insertDossier(db, two.dossier);
  const app = await buildApp({
    config: { appName: 'Test', sourceUrl: 'https://example.com', webDir: '/nonexistent' },
    db,
    authenticate: () => user,
  });
  const base = (c: typeof one) => `/api/customers/${c.dossier.customer.id}/drawings/${c.dossier.drawing.id}`;
  return { app, db, one, two, base };
}

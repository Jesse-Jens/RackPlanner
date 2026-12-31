import type { SolvedFinding } from '@rackplanner/core';
import { templateById } from '@rackplanner/library';
import { DEFAULT_SETTINGS, type Dossier } from '@rackplanner/schema';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { DrawingStore } from '../src/db/drawing-store.ts';
import * as t from '../src/db/schema.ts';
import { ADMIN, allRoutes, command, testApp } from './helpers.ts';

/** Puts a name on the first site: the smallest possible change. */
const rename = (dossier: Dossier, name = 'Elders') =>
  command(dossier, (edit) => edit.update('sites', dossier.sites[0]?.id ?? '', { name }));

/** How to call every route with ids of another customer. A route that is missing here fails the test. */
const FOREIGN: Record<string, { ids: 'own-customer' | 'none' }> = {
  'GET /healthz': { ids: 'none' },
  'GET /api/session': { ids: 'none' },
  // Accounts belong to no customer; only administrators get this far.
  'GET /api/users': { ids: 'none' },
  'POST /api/users': { ids: 'none' },
  'PATCH /api/users/:id': { ids: 'none' },
  'POST /api/users/:id/invite': { ids: 'none' },
  'GET /api/audit': { ids: 'none' },
  'PUT /api/settings': { ids: 'none' },
  'GET /api/logo': { ids: 'none' },
  'PUT /api/logo': { ids: 'none' },
  'DELETE /api/logo': { ids: 'none' },
  'GET /api/backups': { ids: 'none' },
  'POST /api/backups': { ids: 'none' },
  // The library is shared and says nothing about customers.
  'GET /api/models': { ids: 'none' },
  'GET /api/models/:modelId': { ids: 'none' },
  'POST /api/models': { ids: 'none' },
  'PUT /api/models/:modelId': { ids: 'none' },
  'DELETE /api/models/:modelId': { ids: 'none' },
  'GET /api/modules': { ids: 'none' },
  'GET /api/customers': { ids: 'none' },
  'POST /api/customers': { ids: 'none' },
  // Staff may open every customer, and there is no second id in the address to mix up.
  'GET /api/customers/:customerId': { ids: 'none' },
  'PATCH /api/customers/:customerId': { ids: 'none' },
  'DELETE /api/customers/:customerId': { ids: 'none' },
  'GET /api/customers/:customerId/drawings/:drawingId': { ids: 'own-customer' },
  'GET /api/customers/:customerId/drawings/:drawingId/solved': { ids: 'own-customer' },
  'POST /api/customers/:customerId/drawings/:drawingId/commands': { ids: 'own-customer' },
  'POST /api/customers/:customerId/drawings': { ids: 'none' },
  'PATCH /api/customers/:customerId/drawings/:drawingId': { ids: 'own-customer' },
  'GET /api/customers/:customerId/drawings/:drawingId/context': { ids: 'own-customer' },
  'POST /api/customers/:customerId/drawings/:drawingId/carry-out': { ids: 'own-customer' },
  'PUT /api/customers/:customerId/pause': { ids: 'none' },
  'GET /api/customers/:customerId/drawings/:drawingId/export/:file': { ids: 'own-customer' },
  'POST /api/customers/:customerId/drawings/:drawingId/labels': { ids: 'own-customer' },
  'GET /api/customers/:customerId/archive': { ids: 'none' },
  'POST /api/customers/import': { ids: 'none' },
  'GET /api/customers/:customerId/photos': { ids: 'none' },
  'POST /api/customers/:customerId/photos': { ids: 'none' },
  // Photos have their own test for this in exports.test.ts.
  'GET /api/customers/:customerId/photos/:photoId/:size': { ids: 'none' },
  'PATCH /api/customers/:customerId/photos/:photoId': { ids: 'none' },
  'DELETE /api/customers/:customerId/photos/:photoId': { ids: 'none' },
  // Where a QR code leads to: staff may open every customer.
  'GET /api/racks/:rackId': { ids: 'none' },
  // "View as customer". The same routes are on the customer entrance, see view.test.ts.
  'GET /api/view/:customerId': { ids: 'none' },
  'GET /api/view/:customerId/live': { ids: 'none' },
  'GET /api/view/:customerId/designs/:drawingId': { ids: 'own-customer' },
  'GET /api/view/:customerId/designs/:drawingId/live': { ids: 'own-customer' },
  'GET /api/view/:customerId/documentation.pdf': { ids: 'none' },
  'GET /api/view/:customerId/designs/:drawingId/documentation.pdf': { ids: 'own-customer' },
  'GET /api/view/:customerId/photos/:photoId/:size': { ids: 'none' },
};

describe('isolation between customers', () => {
  it('covers every route', async () => {
    const { apps } = await testApp();
    expect(await allRoutes(apps.staff)).toEqual(Object.keys(FOREIGN).toSorted());
  });

  it('answers 404 for ids of another customer and changes nothing', async () => {
    const { app, base, one, two } = await testApp();
    const before = (await app.inject(base(two))).json();
    const [a, b] = [one.dossier, two.dossier];
    for (const [route, { ids }] of Object.entries(FOREIGN)) {
      if (ids === 'none') continue;
      const [method = '', path = ''] = route.split(' ');
      for (const [customer, drawing] of [
        [a.customer.id, b.drawing.id],
        [b.customer.id, a.drawing.id],
      ] as const) {
        const url = path
          .replace(':customerId', customer)
          .replace(':drawingId', drawing)
          .replace(':file', 'devices.csv');
        const payload = method === 'GET' ? undefined : rename(b);
        const response = await app.inject({ method: method as 'GET', url, ...(payload && { payload }) });
        expect(response.statusCode, `${method} ${url}`).toBe(404);
        expect(response.json()).toEqual({ error: 'not_found' });
      }
    }
    expect((await app.inject(base(two))).json()).toEqual(before);
  });

  it('does not let a command reach into another dossier', async () => {
    const { app, base, one, two } = await testApp();
    const before = (await app.inject(base(two))).json();
    const url = `${base(one)}/commands`;
    const [mine, theirs] = [one.dossier, two.dossier];
    const site = mine.sites[0];
    if (!site) throw new Error();
    const attempts = [
      // Changes and removals of records of the other customer.
      rename(theirs),
      command(theirs, (edit) => edit.remove('devices', two.sw.id)),
      // New records in the other dossier, or pointing at it.
      {
        ...rename(mine),
        changes: [{ op: 'insert', type: 'sites', key: 'x', value: { ...theirs.sites[0], id: 'x' } }],
      },
      command(mine, (edit) => edit.update('devices', one.sw.id, { rackId: two.rack.id })),
      command(mine, (edit) =>
        edit.update('cableEnds', mine.cableEnds[0]?.id ?? '', { portId: two.dossier.ports[5]?.id ?? '' }),
      ),
      // Moving an own record to the other dossier.
      {
        ...rename(mine),
        changes: [
          {
            op: 'update',
            type: 'sites',
            key: site.id,
            was: { customerId: site.customerId },
            set: { customerId: theirs.customer.id },
          },
        ],
      },
    ];
    for (const payload of attempts) {
      const response = await app.inject({ method: 'POST', url, payload });
      expect([400, 409, 422], response.body).toContain(response.statusCode);
    }
    expect((await app.inject(base(two))).json()).toEqual(before);
    expect((await app.inject(base(one))).json()).toEqual(mine);
  });
});

describe('access', () => {
  it('needs a user everywhere except for the health check and the sign-in page', async () => {
    const { app, base, one } = await testApp({ user: null });
    expect((await app.inject('/healthz')).json()).toEqual({ status: 'ok' });
    expect((await app.inject('/api/session')).json()).toMatchObject({ user: null, authMode: 'development' });
    for (const url of ['/api/models', '/api/customers', '/api/users', '/api/audit', base(one)]) {
      expect((await app.inject(url)).statusCode).toBe(401);
    }
  });

  it('lets readers read only', async () => {
    const { app, base, one } = await testApp({ user: { ...ADMIN, role: 'reader' } });
    const request = { method: 'POST', url: `${base(one)}/commands`, payload: rename(one.dossier) } as const;
    expect((await app.inject(base(one))).statusCode).toBe(200);
    expect((await app.inject(request)).statusCode).toBe(403);
  });

  it('keeps accounts, the audit log and removing customers for administrators', async () => {
    const { app, one } = await testApp({ user: { ...ADMIN, role: 'technician' } });
    expect((await app.inject('/api/users')).statusCode).toBe(403);
    expect((await app.inject('/api/audit')).statusCode).toBe(403);
    const url = `/api/customers/${one.dossier.customer.id}`;
    const payload = { name: one.dossier.customer.name };
    expect((await app.inject({ method: 'DELETE', url, payload })).statusCode).toBe(403);
  });

  it('refuses changes that do not come from one of our own pages', async () => {
    const { apps, base, one } = await testApp();
    const request = { method: 'POST', url: `${base(one)}/commands` } as const;
    for (const headers of [{}, { origin: 'https://evil.example' }, { 'sec-fetch-site': 'cross-site' }]) {
      const response = await apps.staff.inject({ ...request, headers, payload: rename(one.dossier) });
      expect(response.statusCode).toBe(403);
    }
  });

  it('sends a strict content security policy', async () => {
    const { app } = await testApp();
    const csp = (await app.inject('/api/session')).headers['content-security-policy'];
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain('unsafe');
  });
});

describe('the audit log', () => {
  it('cannot be changed, not even by the application', async () => {
    const { db, app, base, one } = await testApp();
    await app.inject({ method: 'POST', url: `${base(one)}/commands`, payload: rename(one.dossier) });
    expect(() => db.update(t.auditEvents).set({ actorName: 'Someone else' }).run()).toThrow(/append-only/);
    expect(() =>
      db
        .update(t.auditEvents)
        .set({ after: { name: 'x' } })
        .run(),
    ).toThrow(/append-only/);
    expect(() => db.delete(t.auditEvents).run()).toThrow(/append-only/);
    expect((await app.inject('/api/audit')).json()).toMatchObject([
      { action: 'update', objectType: 'sites', actorName: ADMIN.name, after: { name: 'Elders' } },
    ]);
  });

  it('keeps who, what and when after removing a customer, but not the contents', async () => {
    const { app, db, base, one, two } = await testApp();
    for (const c of [one, two]) {
      await app.inject({ method: 'POST', url: `${base(c)}/commands`, payload: rename(c.dossier) });
    }
    const url = `/api/customers/${one.dossier.customer.id}`;
    const wrong = await app.inject({ method: 'DELETE', url, payload: { name: 'Something else' } });
    expect(wrong.statusCode).toBe(400);
    const right = await app.inject({ method: 'DELETE', url, payload: { name: one.dossier.customer.name } });
    expect(right.json()).toEqual({ ok: true });

    const log = db.select().from(t.auditEvents).all();
    const mine = log.filter((e) => e.customerId === one.dossier.customer.id);
    expect(mine.map((e) => [e.action, e.actorName, e.before, e.after])).toEqual([
      ['update', ADMIN.name, null, null],
      ['delete', ADMIN.name, null, null],
    ]);
    expect(log.find((e) => e.customerId === two.dossier.customer.id)?.after).toMatchObject({
      name: 'Elders',
    });
    const left = db.select().from(t.devices).all();
    expect(new Set(left.map((d) => d.customerId))).toEqual(new Set([two.dossier.customer.id]));
  });
});

describe('settings', () => {
  const changed = { powerWarningPercent: 60, cableSlackMm: 300, checkIntervalMonths: 6 };
  const settings = { ...DEFAULT_SETTINGS, ...changed };
  const put = (payload: object) => ({ method: 'PUT', url: '/api/settings', payload }) as const;

  it('come with the session, with defaults until somebody changes them', async () => {
    const { app } = await testApp();
    const now = async () => (await app.inject('/api/session')).json().settings;
    expect(await now()).toEqual(DEFAULT_SETTINGS);
    expect((await app.inject(put(settings))).json()).toEqual(settings);
    expect(await now()).toEqual(settings);
    // Only what changed goes into the log.
    await app.inject(put({ ...settings, cableSlackMm: 200 }));
    expect((await app.inject('/api/audit')).json()).toMatchObject([
      {
        objectType: 'settings',
        customerId: null,
        before: { cableSlackMm: 300 },
        after: { cableSlackMm: 200 },
      },
      { before: { powerWarningPercent: 80, cableSlackMm: 200, checkIntervalMonths: 12 }, after: changed },
    ]);
  });

  it('are refused when incomplete or out of range', async () => {
    const { app } = await testApp();
    const wrongs = [
      {},
      { ...settings, powerWarningPercent: 0 },
      { ...settings, extra: 1 },
      { ...settings, backupKeepDays: 0 },
      // Too light for white text, and something that is not a colour.
      { ...settings, accentColor: '#ffcc00' },
      { ...settings, barColor: '#0e5a6b; background: url(https://example.com)' },
    ];
    for (const wrong of wrongs) expect((await app.inject(put(wrong))).statusCode).toBe(400);
  });

  it('have the name, colours and logo that everybody sees, also before signing in', async () => {
    const { app, customerApp, db, one, base } = await testApp();
    const style = { appName: 'Voorbeeld BV', accentColor: '#7a2048', barColor: '#1d1d3a' };
    expect((await app.inject(put({ ...settings, ...style }))).statusCode).toBe(200);
    const drawn = await sharp({ create: { width: 1600, height: 400, channels: 4, background: '#7a204880' } })
      .withExif({ IFD0: { Artist: 'GEHEIM' } })
      .png()
      .toBuffer();
    const send = (payload: Buffer, type = 'image/png') =>
      app.inject({ method: 'PUT', url: '/api/logo', payload, headers: { 'content-type': type } });
    expect((await send(drawn)).statusCode).toBe(200);
    const session = (await customerApp.inject('/api/session')).json();
    expect(session).toMatchObject({
      ...{ appName: 'Voorbeeld BV', user: null, settings: null, backupAttention: false },
      brand: {
        accentColor: '#7a2048',
        barColor: '#1d1d3a',
        logo: { width: 800, height: 200, onWhite: true },
      },
    });
    const file = await customerApp.inject('/api/logo');
    expect(file.headers['content-type']).toBe('image/png');
    expect((await sharp(file.rawPayload).metadata()).hasAlpha).toBe(true);
    expect(file.rawPayload.includes('GEHEIM')).toBe(false);

    // In a document only when it can be seen on white paper.
    const pdf = async () =>
      (await app.inject(`${base(one)}/export/findings.pdf?language=nl&planned=false`)).rawPayload;
    expect((await pdf()).includes('/Subtype /Image')).toBe(true);
    await app.inject(put({ ...settings, ...style, logoOnWhite: false }));
    expect((await pdf()).includes('/Subtype /Image')).toBe(false);
    await app.inject(put({ ...settings, ...style }));

    // A drawing in XML could contain scripts, and a name says nothing about the contents.
    expect((await send(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).statusCode).toBe(422);
    expect((await send(Buffer.from('<svg/>'), 'image/svg+xml')).statusCode).toBe(415);
    expect((await customerApp.inject('/api/session')).json().brand).toEqual(session.brand);
    await app.inject({ method: 'DELETE', url: '/api/logo' });
    expect((await customerApp.inject('/api/logo')).statusCode).toBe(404);
    expect(
      db
        .select()
        .from(t.auditEvents)
        .all()
        .filter((e) => e.objectId === 'logo')
        .map((e) => e.action),
    ).toEqual(['update', 'delete']);
  });

  it('are only for staff to see and for administrators to change', async () => {
    const technician = await testApp({ user: { ...ADMIN, role: 'technician' } });
    expect((await technician.app.inject(put(settings))).statusCode).toBe(403);
    expect((await technician.app.inject({ method: 'DELETE', url: '/api/logo' })).statusCode).toBe(403);
    const { app, customerApp } = await testApp({
      user: null,
      customerUser: { id: 'c1', name: 'Klant', role: 'customer' },
    });
    expect((await app.inject('/api/session')).json().settings).toBeNull();
    expect((await customerApp.inject('/api/session')).json()).toMatchObject({
      user: { role: 'customer' },
      settings: null,
    });
    expect((await customerApp.inject(put(settings))).statusCode).toBe(404);
  });

  it('decide when the server considers a UPS overloaded', async () => {
    const { app, db, one, base } = await testApp();
    const { b, rack } = one;
    // Stored directly, because the small test customer has no power.
    const store = DrawingStore.open(db, one.dossier.customer.id, one.dossier.drawing.id);
    const ups = b.device(rack, 'UPS1', templateById('tpl-ups-2u'), 1);
    const server = b.device(rack, 'SRV1', templateById('tpl-server-2u'), 5);
    const cable = b.cable('power-c13-c14', b.port(ups, 'outlet:1'), b.port(server, 'power:1'));
    const known = store?.dossier() as Dossier;
    const added = command(known, (edit) => {
      for (const device of [ups, server]) edit.insert('devices', device);
      for (const port of b.dossier.ports) {
        if (port.deviceId === ups.id || port.deviceId === server.id) edit.insert('ports', port);
      }
      edit.insert('cables', cable);
      for (const end of b.dossier.cableEnds) if (end.cableId === cable.id) edit.insert('cableEnds', end);
    });
    expect(
      (await app.inject({ method: 'POST', url: `${base(one)}/commands`, payload: added })).json(),
    ).toMatchObject({
      ok: true,
    });
    const solvedAfter = async (percent: number) => {
      await app.inject(put({ ...settings, powerWarningPercent: percent }));
      const measured = (watts: number | null) =>
        app.inject({
          method: 'POST',
          url: `${base(one)}/commands`,
          payload: command(store?.dossier() as Dossier, (edit) =>
            edit.update('devices', ups.id, { measuredWatts: watts }),
          ),
        });
      await measured(700);
      await measured(null);
      return (await app.inject(`${base(one)}/solved`)).json().map((s: SolvedFinding) => s.finding.code);
    };
    expect(await solvedAfter(80)).not.toContain('power_load');
    expect(await solvedAfter(70)).toContain('power_load');
  });
});

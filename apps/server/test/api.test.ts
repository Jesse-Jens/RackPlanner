import type { Dossier } from '@rackplanner/schema';
import { describe, expect, it } from 'vitest';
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
        const url = path.replace(':customerId', customer).replace(':drawingId', drawing);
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

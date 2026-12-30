import { describe, expect, it } from 'vitest';
import * as t from '../src/db/schema.ts';
import { ADMIN, allRoutes, testApp } from './helpers.ts';

const place = (over: object = {}) => ({
  modelId: 'tpl-ups-2u-short',
  name: 'UPS1',
  mount: 'rear',
  positionU: 9,
  expectedRevision: 0,
  ...over,
});

describe('placing devices', () => {
  it('accepts 325 + 300 mm and refuses 325 + 480 mm', async () => {
    const { app, base, one } = await testApp();
    const url = `${base(one)}/racks/${one.rack.id}/devices`;
    const refused = await app.inject({ method: 'POST', url, payload: place({ modelId: 'tpl-ups-2u' }) });
    expect(refused.statusCode).toBe(422);
    expect(refused.json()).toMatchObject({
      error: 'not_placeable',
      issues: [{ code: 'depth_conflict', neededMm: 905, availableMm: 740 }],
    });
    const accepted = await app.inject({ method: 'POST', url, payload: place() });
    expect(accepted.json()).toMatchObject({ ok: true, revision: 1, issues: [] });
    const dossier = (await app.inject(base(one))).json();
    expect(dossier.devices).toHaveLength(3);
    const { deviceId } = accepted.json();
    expect(dossier.ports.filter((p: { deviceId: string }) => p.deviceId === deviceId)).toHaveLength(10);
  });

  it('refuses a change based on an old revision and reports the current one', async () => {
    const { app, base, one } = await testApp();
    const url = `${base(one)}/racks/${one.rack.id}/devices`;
    await app.inject({ method: 'POST', url, payload: place() });
    const stale = await app.inject({ method: 'POST', url, payload: place({ positionU: 20 }) });
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toEqual({ error: 'conflict', revision: 1 });
  });

  it('moves a device and checks the new place', async () => {
    const { app, base, one } = await testApp();
    const url = `${base(one)}/devices/${one.sw.id}`;
    const move = (positionU: number, expectedRevision: number) =>
      app.inject({ method: 'PATCH', url, payload: { mount: 'front', positionU, expectedRevision } });
    expect((await move(11, 0)).json()).toMatchObject({
      error: 'not_placeable',
      issues: [{ code: 'u_occupied' }],
    });
    expect((await move(5, 0)).json()).toMatchObject({ ok: true, revision: 1 });
  });

  it('moves and removes what stands on a shelf together with the shelf', async () => {
    const { app, base, one } = await testApp();
    const url = `${base(one)}/racks/${one.rack.id}/devices`;
    const shelf = (
      await app.inject({
        method: 'POST',
        url,
        payload: place({ modelId: 'tpl-shelf', mount: 'front', positionU: 20 }),
      })
    ).json();
    const rider = place({
      modelId: 'tpl-desktop-8',
      mount: 'shelf',
      positionU: 20,
      shelfDeviceId: shelf.deviceId,
      xMm: 10,
      expectedRevision: 1,
    });
    const { deviceId } = (await app.inject({ method: 'POST', url, payload: rider })).json();
    const shelfUrl = `${base(one)}/devices/${shelf.deviceId}`;
    const moved = await app.inject({
      method: 'PATCH',
      url: shelfUrl,
      payload: { mount: 'front', positionU: 25, expectedRevision: 2 },
    });
    expect(moved.json()).toMatchObject({ ok: true, revision: 3 });
    const devices = async () =>
      (await app.inject(base(one))).json().devices as { id: string; positionU: number }[];
    expect((await devices()).find((d) => d.id === deviceId)?.positionU).toBe(25);
    const removed = await app.inject({ method: 'DELETE', url: shelfUrl, payload: { expectedRevision: 3 } });
    expect(removed.json()).toMatchObject({ ok: true });
    expect(await devices()).toHaveLength(2);
  });

  it('asks what to do with cables before removing a device, and logs what happened', async () => {
    const { app, base, one, db } = await testApp();
    const url = `${base(one)}/devices/${one.sw.id}`;
    const first = await app.inject({ method: 'DELETE', url, payload: { expectedRevision: 0 } });
    expect(first.statusCode).toBe(409);
    expect(first.json()).toEqual({ error: 'has_cables', cableIds: [one.patch.id] });
    const second = await app.inject({
      method: 'DELETE',
      url,
      payload: { expectedRevision: 0, removeCables: true },
    });
    expect(second.json()).toEqual({ ok: true, revision: 1 });
    const dossier = (await app.inject(base(one))).json();
    expect([dossier.devices.length, dossier.cables.length, dossier.cableEnds.length]).toEqual([1, 0, 0]);
    const log = db.select().from(t.auditEvents).all();
    expect(log.map((e) => `${e.action} ${e.objectType}`)).toEqual(['remove cable', 'remove device']);
    expect(log[0]).toMatchObject({ actorId: ADMIN.id, customerId: one.dossier.customer.id });
  });

  it('refuses unknown fields and invalid values', async () => {
    const { app, base, one } = await testApp();
    const url = `${base(one)}/racks/${one.rack.id}/devices`;
    for (const payload of [place({ positionU: 99 }), place({ customerId: 'x' }), place({ name: ' ' }), {}]) {
      expect((await app.inject({ method: 'POST', url, payload })).statusCode).toBe(400);
    }
  });
});

/** How to call every route with ids of another customer. A route that is missing here fails the test. */
const FOREIGN: Record<string, { ids: 'own-customer' | 'none'; payload?: object }> = {
  'GET /healthz': { ids: 'none' },
  'GET /api/session': { ids: 'none' },
  // Accounts belong to no customer; only administrators get this far.
  'GET /api/users': { ids: 'none' },
  'POST /api/users': { ids: 'none' },
  'PATCH /api/users/:id': { ids: 'none' },
  'POST /api/users/:id/invite': { ids: 'none' },
  'GET /api/audit': { ids: 'none' },
  'GET /api/models': { ids: 'none' },
  'GET /api/customers': { ids: 'none' },
  // Removing needs the name of the customer in the address, so there is no id to mix up.
  'DELETE /api/customers/:customerId': { ids: 'none' },
  'GET /api/customers/:customerId/drawings/:drawingId': { ids: 'own-customer' },
  'POST /api/customers/:customerId/drawings/:drawingId/racks/:id/devices': {
    ids: 'own-customer',
    payload: place(),
  },
  'PATCH /api/customers/:customerId/drawings/:drawingId/devices/:id': {
    ids: 'own-customer',
    payload: { mount: 'front', positionU: 30, expectedRevision: 0 },
  },
  'DELETE /api/customers/:customerId/drawings/:drawingId/devices/:id': {
    ids: 'own-customer',
    payload: { expectedRevision: 0, removeCables: true },
  },
};

describe('isolation between customers', () => {
  it('covers every route', async () => {
    const { apps } = await testApp();
    expect(await allRoutes(apps.staff)).toEqual(Object.keys(FOREIGN).toSorted());
  });

  it('answers 404 for ids of another customer and changes nothing', async () => {
    const { app, base, one, two } = await testApp();
    const before = (await app.inject(base(two))).json();
    const foreignId = (route: string) => (route.includes('/racks/') ? two.rack.id : two.sw.id);
    for (const [route, { ids, payload }] of Object.entries(FOREIGN)) {
      if (ids === 'none') continue;
      const [method = '', path = ''] = route.split(' ');
      const fill = (customer: string, drawing: string) =>
        path.replace(':customerId', customer).replace(':drawingId', drawing).replace(':id', foreignId(route));
      const [a, b] = [one.dossier, two.dossier];
      const attempts = [fill(a.customer.id, b.drawing.id), fill(b.customer.id, a.drawing.id)];
      if (path.includes(':id')) attempts.push(fill(a.customer.id, a.drawing.id));
      for (const url of attempts) {
        const response = await app.inject({ method: method as 'GET', url, ...(payload && { payload }) });
        expect(response.statusCode, `${method} ${url}`).toBe(404);
        expect(response.json()).toEqual({ error: 'not_found' });
      }
    }
    expect((await app.inject(base(two))).json()).toEqual(before);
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
    const url = `${base(one)}/racks/${one.rack.id}/devices`;
    expect((await app.inject(base(one))).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url, payload: place() })).statusCode).toBe(403);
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
    const request = { method: 'POST', url: `${base(one)}/racks/${one.rack.id}/devices` } as const;
    for (const headers of [{}, { origin: 'https://evil.example' }, { 'sec-fetch-site': 'cross-site' }]) {
      const response = await apps.staff.inject({ ...request, headers, payload: place() });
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
    await app.inject({ method: 'POST', url: `${base(one)}/racks/${one.rack.id}/devices`, payload: place() });
    expect(() => db.update(t.auditEvents).set({ actorName: 'Someone else' }).run()).toThrow(/append-only/);
    expect(() =>
      db
        .update(t.auditEvents)
        .set({ after: { name: 'x' } })
        .run(),
    ).toThrow(/append-only/);
    expect(() => db.delete(t.auditEvents).run()).toThrow(/append-only/);
    expect((await app.inject('/api/audit')).json()).toMatchObject([
      { action: 'place', objectType: 'device', actorName: ADMIN.name, after: { name: 'UPS1' } },
    ]);
  });

  it('keeps who, what and when after removing a customer, but not the contents', async () => {
    const { app, db, base, one, two } = await testApp();
    for (const c of [one, two]) {
      await app.inject({ method: 'POST', url: `${base(c)}/racks/${c.rack.id}/devices`, payload: place() });
    }
    const url = `/api/customers/${one.dossier.customer.id}`;
    const wrong = await app.inject({ method: 'DELETE', url, payload: { name: 'Something else' } });
    expect(wrong.statusCode).toBe(400);
    const right = await app.inject({ method: 'DELETE', url, payload: { name: one.dossier.customer.name } });
    expect(right.json()).toEqual({ ok: true });

    const log = db.select().from(t.auditEvents).all();
    const mine = log.filter((e) => e.customerId === one.dossier.customer.id);
    expect(mine.map((e) => [e.action, e.actorName, e.before, e.after])).toEqual([
      ['place', ADMIN.name, null, null],
      ['remove', ADMIN.name, null, null],
    ]);
    expect(log.find((e) => e.customerId === two.dossier.customer.id)?.after).toMatchObject({ name: 'UPS1' });
    const left = db.select().from(t.devices).all();
    expect(new Set(left.map((d) => d.customerId))).toEqual(new Set([two.dossier.customer.id]));
  });
});

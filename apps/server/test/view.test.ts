import { get, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ViewNews, ViewReply } from '@rackplanner/core';
import type { Role } from '@rackplanner/schema';
import type { FastifyInstance, InjectOptions } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { SYSTEM } from '../src/db/audit.ts';
import * as t from '../src/db/schema.ts';
import { allRoutes, command, testApp, testConfig } from './helpers.ts';

/** In this mode a listener only answers on its own address. */
const HOST = { staff: 'localhost:3000', customer: 'localhost:3001' };
const open: { close(): Promise<unknown> }[] = [];
afterEach(async () => {
  for (const app of open.splice(0)) await app.close();
});

/** Two customers, a design that is not shared, an administrator and a customer account, really signed in. */
async function views(options: { heartbeatMs?: number } = {}) {
  const context = await testApp({ config: testConfig({ AUTH_MODE: 'local' }), ...options });
  const { apps, db, one, two } = context;
  const { accounts, events } = apps.services;
  open.push(apps.staff, apps.customer);
  const signIn = (name: string, role: Role, customerIds: string[] = []) => {
    const email = `${name}@example.com`;
    const made = accounts.create({ name, email, role, customerIds }, SYSTEM);
    const user = made.ok && accounts.byId(made.id);
    if (!user) throw new Error('no account');
    const entrance = role === 'customer' ? 'customer' : 'staff';
    const token = accounts.startSession(user, entrance, 'test');
    return { id: user.id, token, cookie: `rp_${entrance}=${token}` };
  };
  const admin = signIn('beheer', 'admin');
  const customer = signIn('klant', 'customer', [one.dossier.customer.id]);
  const as = (app: FastifyInstance, cookie: string) => (request: string | InjectOptions) => {
    const host = app === apps.staff ? HOST.staff : HOST.customer;
    const options = typeof request === 'string' ? { url: request } : request;
    return app.inject({ ...options, headers: { host, cookie, 'sec-fetch-site': 'same-origin' } });
  };
  const staff = as(apps.staff, admin.cookie);
  const ask = as(apps.customer, customer.cookie);
  const ids = { one: one.dossier.customer.id, two: two.dossier.customer.id };
  const patchCustomer = (payload: object) =>
    staff({ method: 'PATCH', url: `/api/customers/${ids.one}`, payload });
  const pause = (paused: boolean) =>
    staff({ method: 'PUT', url: `/api/customers/${ids.one}/pause`, payload: { paused } });
  const edit = async (change: Parameters<typeof command>[1]) => {
    const url = context.base(one);
    const payload = command((await staff(url)).json(), change);
    const response = await staff({ method: 'POST', url: `${url}/commands`, payload });
    expect(response.statusCode, response.body).toBe(200);
  };
  const view = async (path = '') => (await ask(`/api/view/${ids.one}${path}`)).json<ViewReply>();
  return {
    ...{ ...context, db, accounts, events, admin, customer, signIn, as, staff, ask, ids },
    ...{ patchCustomer, pause, edit, view },
  };
}
type Context = Awaited<ReturnType<typeof views>>;

async function makeDesign(c: Context, name = 'Ontwerp A') {
  const url = `/api/customers/${c.ids.one}/drawings`;
  const { id } = (await c.staff({ method: 'POST', url, payload: { name } })).json<{ id: string }>();
  const patch = (payload: object) => c.staff({ method: 'PATCH', url: `${url}/${id}`, payload });
  return { id, patch };
}

/** A live connection over a real socket: only that shows whether it stays open and gets closed. */
async function listen(c: Context, path = '', cookie = c.customer.cookie) {
  const { customer } = c.apps;
  if (!customer.server.listening) await customer.listen({ host: '127.0.0.1', port: 0 });
  const { port } = customer.server.address() as AddressInfo;
  // `fetch` does not let the Host header be chosen.
  const response = await new Promise<IncomingMessage>((done, fail) => {
    const url = `/api/view/${c.ids.one}${path}/live`;
    const headers = { cookie, host: HOST.customer };
    get({ host: '127.0.0.1', port, path: url, headers, agent: false }, done).on('error', fail);
  });
  const messages: ViewNews[] = [];
  let text = '';
  const closed = new Promise<true>((done) => response.on('close', () => done(true)));
  response.setEncoding('utf8').on('data', (chunk: string) => {
    text += chunk;
    messages.splice(
      0,
      messages.length,
      ...[...text.matchAll(/^data: (.*)$/gm)].map((m) => JSON.parse(m[1] ?? '')),
    );
  });
  return {
    response,
    messages,
    closed,
    raw: () => text,
    until: (n: number) => expect.poll(() => messages.length, { timeout: 3000 }).toBeGreaterThanOrEqual(n),
  };
}

describe('the customer entrance', () => {
  it('has only these routes', async () => {
    const { apps } = await views();
    // Whoever adds a route here opens it to customers.
    expect(await allRoutes(apps.customer)).toEqual(
      [
        'GET /healthz',
        'GET /api/logo',
        'GET /api/session',
        // Only about the person's own account.
        'POST /api/auth/password',
        'POST /api/auth/passkey/options',
        'POST /api/auth/passkey',
        'POST /api/auth/sign-out',
        'POST /api/auth/invite',
        'POST /api/auth/setup/password',
        'POST /api/auth/setup/passkey/options',
        'POST /api/auth/setup/passkey',
        'GET /api/auth/account',
        'POST /api/auth/passkeys/options',
        'POST /api/auth/passkeys',
        'DELETE /api/auth/passkeys/:id',
        // Isolation is tested below.
        'GET /api/view',
        'GET /api/view/:customerId',
        'GET /api/view/:customerId/live',
        'GET /api/view/:customerId/designs/:drawingId',
        'GET /api/view/:customerId/designs/:drawingId/live',
        'GET /api/view/:customerId/documentation.pdf',
        'GET /api/view/:customerId/designs/:drawingId/documentation.pdf',
        'GET /api/view/:customerId/photos/:photoId/:size',
        'GET /api/racks/:rackId',
      ].toSorted(),
    );
  });

  it('answers 404 on every route for staff, also for an administrator', async () => {
    const c = await views();
    const own = new Set(await allRoutes(c.apps.customer));
    // An administrator who turns up at this entrance with a session of the other one, or one made for here.
    const admin = c.accounts.byId(c.admin.id);
    const token = admin && c.accounts.startSession(admin, 'customer', 'test');
    for (const route of await allRoutes(c.apps.staff)) {
      if (own.has(route)) continue;
      const [method = '', path = ''] = route.split(' ');
      const url = path.replace(':customerId', c.ids.one).replace(/:\w+/g, 'x');
      for (const cookie of ['', c.customer.cookie, `rp_customer=${token}`, `rp_staff=${c.admin.token}`]) {
        const response = await c.as(c.apps.customer, cookie)({ method: method as 'GET', url });
        expect(response.statusCode, route).toBe(404);
      }
    }
  });

  it('shows only what the account may open, and the same answer for everything else', async () => {
    const c = await views();
    const design = await makeDesign(c);
    expect((await c.ask('/api/view')).json()).toEqual([{ id: c.ids.one, name: 'Voorbeeld AA' }]);
    expect((await c.ask(`/api/view/${c.ids.one}`)).statusCode).toBe(200);
    for (const path of [
      c.ids.two,
      'nonsense',
      `${c.ids.one}/designs/${design.id}`,
      `${c.ids.one}/designs/${c.one.dossier.drawing.id}`,
      `${c.ids.one}/designs/${c.two.dossier.drawing.id}`,
      `${c.ids.two}/designs/${c.two.dossier.drawing.id}`,
    ]) {
      for (const end of ['', '/live', '/documentation.pdf']) {
        const url = `/api/view/${path}${end}`;
        const response = await c.ask(url);
        expect([response.statusCode, response.json()], url).toEqual([404, { error: 'not_found' }]);
      }
    }
    const nobody = await c.as(c.apps.customer, '')(`/api/view/${c.ids.one}`);
    expect(nobody.statusCode).toBe(401);
  });

  it('leads from the code on a rack to that rack, and only to an own rack', async () => {
    const c = await views();
    const own = await c.ask(`/api/racks/${c.one.rack.id}`);
    expect(own.json()).toEqual({ customerId: c.ids.one, rackId: c.one.rack.id });
    for (const id of [c.two.rack.id, 'nonsense']) {
      const response = await c.ask(`/api/racks/${id}`);
      expect([response.statusCode, response.json()], id).toEqual([404, { error: 'not_found' }]);
    }
    const nobody = await c.as(c.apps.customer, '')(`/api/racks/${c.one.rack.id}`);
    expect(nobody.statusCode).toBe(401);
  });

  it('gives staff exactly the same contents', async () => {
    const c = await views();
    const path = `/api/view/${c.ids.one}`;
    expect((await c.staff(path)).body).toBe((await c.ask(path)).body);
    const reader = c.signIn('lezer', 'reader');
    expect((await c.as(c.apps.staff, reader.cookie)(path)).body).toBe((await c.ask(path)).body);
  });
});

describe('what is sent', () => {
  const SECRET = 'INTERN';

  it('contains nothing internal, in any answer or message', async () => {
    const c = await views();
    const { one } = c;
    await c.patchCustomer({ internalNotes: `${SECRET} dossier`, shortCode: SECRET });
    await c.edit((e) => {
      e.update('devices', one.sw.id, {
        notes: `${SECRET} apparaat`,
        externalId: `${SECRET} id`,
        managementIp: '192.0.2.10',
        mac: '02:00:00:00:00:0A',
        serial: 'SN-0001',
      });
      e.update('cables', one.patch.id, { note: `${SECRET} kabel` });
    });
    const live = await listen(c);
    await c.edit((e) => e.update('devices', one.sw.id, { notes: `${SECRET} nieuw`, name: 'SW9' }));
    await live.until(2);
    const design = await makeDesign(c, `${SECRET} ontwerp`);
    const answers = [
      (await c.ask(`/api/view/${c.ids.one}`)).body,
      (await c.ask('/api/view')).body,
      (await c.ask('/api/session')).body,
      (await c.ask(`/api/view/${c.ids.one}/designs/${design.id}`)).body,
      (await c.ask(`/api/view/${c.ids.one}/designs/${design.id}/live`)).body,
      live.raw(),
    ];
    expect(answers[0]).toContain('SW9');
    for (const hidden of [SECRET, '192.0.2.10', '02:00:00:00:00:0A', 'SN-0001', 'beheer']) {
      for (const answer of answers) expect(answer).not.toContain(hidden);
    }
    // Only the version goes over the live connection.
    for (const message of live.messages) expect(Object.keys(message)).toEqual(['version']);
    await c.patchCustomer({ showIp: true });
    expect((await c.view()).devices.find((d) => d.name === 'SW9')).toMatchObject({
      managementIp: '192.0.2.10',
    });
  });

  it('keeps its version while nothing visible changes', async () => {
    const c = await views();
    const { version } = await c.view();
    await c.patchCustomer({ internalNotes: 'Iets nieuws' });
    expect((await c.view()).version).toBe(version);
    await c.edit((e) => e.update('devices', c.one.sw.id, { name: 'SW2' }));
    expect((await c.view()).version).not.toBe(version);
  });

  it('includes a design from the moment it is shared until it is not', async () => {
    const c = await views();
    const design = await makeDesign(c);
    const path = `/designs/${design.id}`;
    expect((await c.view()).designs).toEqual([]);
    expect((await design.patch({ shared: true })).statusCode).toBe(200);
    expect((await c.view()).designs).toEqual([{ id: design.id, name: 'Ontwerp A' }]);
    expect((await c.view(path)).drawing).toMatchObject({ id: design.id, kind: 'design' });

    await design.patch({ archived: true });
    expect((await c.view()).designs).toEqual([]);
    expect(await c.view(path)).toEqual({ error: 'not_found' });
    // Taking it out of the archive does not show it again, and what is in the archive cannot be shared.
    expect((await design.patch({ shared: true })).statusCode).toBe(409);
    await design.patch({ archived: false });
    expect((await c.view()).designs).toEqual([]);

    const existing = { method: 'PATCH', url: c.base(c.one), payload: { shared: false } } as const;
    expect((await c.staff(existing)).statusCode).toBe(409);
    const log = c.db.select().from(t.auditEvents).all();
    expect(log.filter((l) => JSON.stringify(l.after)?.includes('sharedAt'))).toHaveLength(2);
  });
});

describe('a paused view', () => {
  it('stays as it was until it is released', async () => {
    const c = await views();
    const [kept, late] = [await makeDesign(c, 'Eerst'), await makeDesign(c, 'Later')];
    await kept.patch({ shared: true });
    const before = await c.view();
    const live = await listen(c);
    expect((await c.pause(true)).statusCode).toBe(200);
    await c.edit((e) => e.update('devices', c.one.sw.id, { name: 'SW-NIEUW' }));
    await late.patch({ shared: true });
    expect(await c.view()).toEqual(before);
    expect((await c.view(`/designs/${kept.id}`)).drawing.name).toBe('Eerst');
    expect(await c.view(`/designs/${late.id}`)).toEqual({ error: 'not_found' });

    // Hiding something or not sharing it any more does not wait for the release.
    await c.patchCustomer({ showEndpoints: false, showVlans: false });
    expect((await c.view()).shows).toMatchObject({ showEndpoints: false, showVlans: false });
    await kept.patch({ shared: false });
    expect((await c.view()).designs).toEqual([]);
    expect(await c.view(`/designs/${kept.id}`)).toEqual({ error: 'not_found' });
    expect((await c.view()).devices.map((d) => d.name)).toEqual(['SW1', 'PP1']);

    expect((await c.pause(false)).statusCode).toBe(200);
    const after = await c.view();
    expect(after.devices.map((d) => d.name)).toEqual(['SW-NIEUW', 'PP1']);
    expect(after.designs).toEqual([{ id: late.id, name: 'Later' }]);
    await expect.poll(() => live.messages.at(-1)?.version).toBe(after.version);
    expect(c.db.select().from(t.releasedDrawings).all()).toEqual([]);
  });

  it('survives a design that is carried out in the meantime', async () => {
    const c = await views();
    const before = await c.view();
    const design = await makeDesign(c);
    await c.pause(true);
    const url = `/api/customers/${c.ids.one}/drawings/${design.id}/carry-out`;
    const drawing = (await c.staff(`/api/customers/${c.ids.one}/drawings/${design.id}`)).json();
    const existing = (await c.staff(c.base(c.one))).json();
    const payload = {
      designRevision: drawing.drawing.revision,
      existingId: existing.drawing.id,
      existingRevision: existing.drawing.revision,
      changesSeen: false,
      connectPlanned: false,
    };
    const response = await c.staff({ method: 'POST', url, payload });
    expect(response.statusCode, response.body).toBe(200);
    expect(await c.view()).toEqual(before);
    await c.pause(false);
    const after = await c.view();
    // The same devices and cables, so what a customer was looking at is still there.
    expect(after.devices.map((d) => d.id)).toEqual(before.devices.map((d) => d.id));
    expect(after.cables.map((d) => d.id)).toEqual(before.cables.map((d) => d.id));
  });

  it('needs somebody who may change things, and is in the audit log', async () => {
    const c = await views();
    const reader = c.signIn('lezer', 'reader');
    const request = { method: 'PUT', url: `/api/customers/${c.ids.one}/pause` } as const;
    const refused = await c.as(c.apps.staff, reader.cookie)({ ...request, payload: { paused: true } });
    expect(refused.statusCode).toBe(403);
    const unknown = { ...request, url: '/api/customers/x/pause', payload: { paused: true } };
    expect((await c.staff(unknown)).statusCode).toBe(404);
    await c.pause(true);
    await c.pause(true);
    const details = (await c.staff(`/api/customers/${c.ids.one}`)).json();
    expect(details.viewPausedAt).not.toBeNull();
    const log = c.db.select().from(t.auditEvents).all();
    expect(log.filter((l) => JSON.stringify(l.after)?.includes('viewPausedAt'))).toHaveLength(1);
  });
});

describe('the live connection', () => {
  it('starts with the version and says when it changes', async () => {
    const c = await views();
    const live = await listen(c);
    expect(live.response.headers['content-type']).toContain('text/event-stream');
    expect(live.response.headers['cache-control']).toContain('no-store');
    expect(live.response.headers['content-security-policy']).toContain("script-src 'self'");
    await live.until(1);
    expect(live.messages).toEqual([{ version: (await c.view()).version }]);
    // Several changes in a row are one message, and other customers make no noise here.
    for (const name of ['A', 'B', 'C']) await c.edit((e) => e.update('devices', c.one.sw.id, { name }));
    c.events.emit('changed', c.ids.two);
    await live.until(2);
    await new Promise((done) => setTimeout(done, 500));
    expect(live.messages.slice(1)).toEqual([{ version: (await c.view()).version }]);
  });

  it('gives a sign of life', async () => {
    const c = await views({ heartbeatMs: 50 });
    const live = await listen(c);
    await live.until(4);
    expect(new Set(live.messages.map((m) => m.version)).size).toBe(1);
  });

  it('is closed at once when the account is withdrawn or may not see the dossier any more', async () => {
    const c = await views();
    const { one } = c.ids;
    const ways: ((id: string) => void)[] = [
      (id) => c.accounts.update(id, { disabled: true }, SYSTEM),
      (id) => c.accounts.update(id, { customerIds: [] }, SYSTEM),
    ];
    for (const [i, withdraw] of ways.entries()) {
      const person = c.signIn(`klant${i}`, 'customer', [one]);
      const live = await listen(c, '', person.cookie);
      const other = await listen(c);
      await live.until(1);
      withdraw(person.id);
      expect(await live.closed).toBe(true);
      expect(live.messages).toHaveLength(1);
      const again = await c.as(c.apps.customer, person.cookie)(`/api/view/${one}`);
      expect(again.statusCode).toBe(i === 0 ? 401 : 404);
      await c.edit((e) => e.update('devices', c.one.sw.id, { name: `SW-${i}` }));
      await other.until(2);
    }
  });

  it('is closed after signing out, but not on the other device of the same person', async () => {
    const c = await views();
    const user = c.accounts.byId(c.customer.id);
    if (!user) throw new Error();
    const phone = await listen(c, '', `rp_customer=${c.accounts.startSession(user, 'customer', 'test')}`);
    const laptop = await listen(c);
    await laptop.until(1);
    c.accounts.endSession(c.customer.token);
    expect(await laptop.closed).toBe(true);
    await c.edit((e) => e.update('devices', c.one.sw.id, { name: 'SW2' }));
    await phone.until(2);
  });

  it('ends when a design is not shared any more or the dossier is removed', async () => {
    const c = await views();
    const design = await makeDesign(c);
    await design.patch({ shared: true });
    const [onDesign, onExisting] = [await listen(c, `/designs/${design.id}`), await listen(c)];
    await design.patch({ shared: false });
    expect(await onDesign.closed).toBe(true);
    expect(onDesign.messages.at(-1)).toEqual({ version: null });
    await onExisting.until(2);
    const url = `/api/customers/${c.ids.one}`;
    const removed = await c.staff({ method: 'DELETE', url, payload: { name: 'Voorbeeld AA' } });
    expect(removed.statusCode).toBe(200);
    expect(await onExisting.closed).toBe(true);
  });

  it('has a limit for one person, and does not hold up a shutdown', async () => {
    const c = await views();
    const first = await listen(c);
    const all = [first, ...(await Promise.all(Array.from({ length: 19 }, () => listen(c))))];
    expect(all.every((l) => l.response.statusCode === 200)).toBe(true);
    expect((await listen(c)).response.statusCode).toBe(429);
    await c.apps.customer.close();
    for (const live of all) expect(await live.closed).toBe(true);
    // Only the memory of the composed views still listens.
    expect(c.events.listenerCount('changed')).toBe(1);
    expect(c.events.listenerCount('revoked')).toBe(0);
  });
});

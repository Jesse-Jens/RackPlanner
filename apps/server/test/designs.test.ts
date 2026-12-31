import { compareDrawings } from '@rackplanner/core';
import type { CustomerDetails, CustomerSummary, Dossier } from '@rackplanner/schema';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as t from '../src/db/schema.ts';
import { ADMIN, command, testApp } from './helpers.ts';

async function withDesign(options: Parameters<typeof testApp>[0] = {}) {
  const context = await testApp(options);
  const { app, one, base } = context;
  const customer = `/api/customers/${one.dossier.customer.id}`;
  const post = (url: string, payload: object) => app.inject({ method: 'POST', url, payload });
  const patch = (url: string, payload: object) => app.inject({ method: 'PATCH', url, payload });
  const get = async <T>(url: string) => (await app.inject(url)).json() as T;
  const created = await post(`${customer}/drawings`, { name: 'Uitbreiding' });
  const id = created.json().id as string;
  const design = `${customer}/drawings/${id}`;
  const change = async (url: string, step: Parameters<typeof command>[1]) => {
    const response = await post(`${url}/commands`, command(await get<Dossier>(url), step));
    expect(response.statusCode, response.body).toBe(200);
  };
  /** What a browser sends that shows the latest version of both drawings. */
  const seen = async (more: object = {}) => {
    const [plan, context] = [
      await get<Dossier>(design),
      await get<{ existing: Dossier }>(`${design}/context`),
    ];
    return {
      designRevision: plan.drawing.revision,
      existingId: context.existing.drawing.id,
      existingRevision: context.existing.drawing.revision,
      changesSeen: false,
      connectPlanned: false,
      ...more,
    };
  };
  return { ...context, customer, created, id, design, existing: base(one), post, patch, get, change, seen };
}

describe('designs', () => {
  it('start as a copy of the current drawing, stored with that drawing', async () => {
    const { created, get, design, existing, customer, id } = await withDesign();
    expect(created.statusCode).toBe(200);
    const [copy, now] = [await get<Dossier>(design), await get<Dossier>(existing)];
    expect(copy.drawing).toMatchObject({ kind: 'design', name: 'Uitbreiding', basedOnId: now.drawing.id });
    expect(compareDrawings(now, copy).differences).toEqual([]);
    expect(copy.devices.map((d) => d.id)).not.toEqual(now.devices.map((d) => d.id));
    expect(await get(`${design}/context`)).toEqual({ ok: true, existing: now, base: null });
    const file = await get<CustomerDetails>(customer);
    expect(file.drawings.map((d) => d.id)).toEqual([now.drawing.id, id]);
    expect((await get<{ action: string; after: object }[]>('/api/audit'))[0]).toMatchObject({
      action: 'insert',
      objectType: 'drawings',
      after: { name: 'Uitbreiding', kind: 'design', basedOn: now.drawing.name },
    });
  });

  it('show what changed in the current drawing since they were made', async () => {
    const { change, existing, get, design, one } = await withDesign();
    await change(existing, (e) => e.update('devices', one.sw.id, { serial: 'VB-1' }));
    const context = await get<{ existing: Dossier; base: Dossier }>(`${design}/context`);
    expect(context.base.devices.find((d) => d.id === one.sw.id)?.serial).toBeNull();
    expect(context.existing.devices.find((d) => d.id === one.sw.id)?.serial).toBe('VB-1');
  });

  it('take the place of the current drawing when they are carried out', async () => {
    const { change, design, existing, get, post, seen, id, one, customer, db } = await withDesign();
    const at = '2026-05-01T10:00:00.000Z';
    db.update(t.racks)
      .set({ lastCheckedAt: at, lastCheckedBy: 'Test' })
      .where(eq(t.racks.id, one.rack.id))
      .run();
    await change(design, (e) => {
      const [cable] = e.all('cables');
      const [end] = e.endsOf(cable?.id ?? '');
      const device = e.all('devices').find((d) => d.name === 'SW1');
      const free = e.portsOf(device?.id ?? '').find((p) => p.modelKey === 'copper:7');
      e.update('cableEnds', end?.id ?? '', { portId: free?.id ?? '' });
    });
    expect((await get<Dossier>(design)).cables[0]?.status).toBe('planned');
    const result = await post(`${design}/carry-out`, await seen({ connectPlanned: true }));
    expect(result.json()).toEqual({ ok: true });

    const [now, old] = [await get<Dossier>(design), await get<Dossier>(existing)];
    expect(now.drawing).toMatchObject({ kind: 'existing', archivedAt: null });
    expect(now.cables[0]?.status).toBe('connected');
    // The visit of the technician was to the rack, whatever drawing it is in.
    expect(now.racks[0]).toMatchObject({ lastCheckedAt: at, lastCheckedBy: 'Test' });
    expect(old.drawing.archivedAt).not.toBeNull();
    const [summary] = await get<CustomerSummary[]>('/api/customers');
    expect(summary).toMatchObject({ drawings: [{ id }], racks: 1, devices: 2 });
    expect((await get<CustomerDetails>(customer)).drawings.map((d) => d.id)).toEqual([id, old.drawing.id]);
    expect(db.select().from(t.designBases).all()).toEqual([]);
    expect((await get<object[]>('/api/audit')).slice(0, 2)).toMatchObject([
      { objectType: 'drawings', before: { kind: 'design' }, after: { kind: 'existing' } },
      { objectType: 'drawings', before: { archivedAt: null } },
    ]);

    // Nothing in the archive can change any more.
    const late = command(one.dossier, (e) => e.update('devices', one.sw.id, { name: 'Laat' }));
    const refused = await post(`${existing}/commands`, late);
    expect([refused.statusCode, refused.json()]).toEqual([409, { ok: false, error: 'archived' }]);
    // The next design is based on what was just built, and still knows where everything came from.
    const next = (await post(`${customer}/drawings`, { name: 'Volgende' })).json().id;
    const second = await get<Dossier>(`${customer}/drawings/${next}`);
    expect(second.devices.map((d) => d.originId)).toEqual(old.devices.map((d) => d.id));
  });

  it('are not carried out over changes that nobody looked at', async () => {
    const { change, design, existing, post, seen, one, get } = await withDesign();
    const early = await seen();
    await change(existing, (e) => e.update('devices', one.sw.id, { serial: 'VB-1' }));
    // Somebody else changed the current drawing while this person was deciding.
    const outdated = await post(`${design}/carry-out`, { ...early, changesSeen: true });
    expect([outdated.statusCode, outdated.json()]).toEqual([409, { error: 'changed' }]);
    const unseen = await post(`${design}/carry-out`, await seen());
    expect([unseen.statusCode, unseen.json()]).toEqual([409, { error: 'base_changed' }]);
    expect((await get<Dossier>(existing)).drawing.archivedAt).toBeNull();
    expect((await post(`${design}/carry-out`, await seen({ changesSeen: true }))).statusCode).toBe(200);
  });

  it('can be compared and carried out after another design was', async () => {
    const { change, customer, design, post, seen, get, app } = await withDesign();
    const other = `${customer}/drawings/${(await post(`${customer}/drawings`, { name: 'Ander' })).json().id}`;
    await change(other, (e) => {
      const [device] = e.all('devices');
      e.update('devices', device?.id ?? '', { name: 'SW-A' });
    });
    expect((await post(`${design}/carry-out`, await seen())).statusCode).toBe(200);
    const context = await get<{ existing: Dossier; base: Dossier }>(`${other}/context`);
    expect(context.base).not.toBeNull();
    const plan = compareDrawings(context.existing, await get<Dossier>(other));
    expect(plan.differences).toMatchObject([
      { type: 'devices', status: 'changed', fields: [{ field: 'name' }] },
    ]);
    // Removing a customer also removes drawings that point at each other.
    const name = context.existing.customer.name;
    expect((await app.inject({ method: 'DELETE', url: customer, payload: { name } })).statusCode).toBe(200);
  });

  it('can be renamed and put away, which the current drawing cannot', async () => {
    const { patch, design, existing, get, post, seen, change } = await withDesign();
    expect((await patch(design, { name: 'Fase 1', archived: true })).statusCode).toBe(200);
    const { drawing } = await get<Dossier>(design);
    expect(drawing).toMatchObject({ name: 'Fase 1', kind: 'design' });
    expect(drawing.archivedAt).not.toBeNull();
    expect((await post(`${design}/carry-out`, await seen())).json()).toEqual({ error: 'not_a_design' });
    await patch(design, { archived: false });
    await change(design, (e) => e.addSite('Tweede vestiging'));

    expect((await patch(existing, { name: 'Netwerk' })).statusCode).toBe(200);
    expect((await patch(existing, { archived: true })).json()).toEqual({ error: 'not_a_design' });
    expect((await post(`${existing}/carry-out`, await seen())).json()).toEqual({ error: 'not_a_design' });
    expect((await get<{ error: string }>(`${existing}/context`)).error).toBe('not_a_design');
  });

  it('can only be made and carried out by staff who may change drawings', async () => {
    const { app, one } = await testApp({ user: { ...ADMIN, role: 'reader' } });
    const url = `/api/customers/${one.dossier.customer.id}/drawings`;
    const response = await app.inject({ method: 'POST', url, payload: { name: 'x' } });
    expect(response.statusCode).toBe(403);
  });

  it('need a customer that exists', async () => {
    const { post, db } = await withDesign();
    expect((await post('/api/customers/nobody/drawings', { name: 'x' })).statusCode).toBe(404);
    // The database itself refuses a second current drawing.
    const values = { id: 'x', customerId: 'AA-000001', name: 'x', kind: 'existing' } as const;
    expect(() => db.insert(t.drawings).values(values).run()).toThrow(/UNIQUE/);
  });
});

import { MODULE_LIBRARY, templateById } from '@rackplanner/library';
import { netboxModels, netboxModules } from '@rackplanner/library/netbox';
import type { LibraryModel, ModelSummary } from '@rackplanner/schema';
import { beforeEach, describe, expect, it } from 'vitest';
import { syncLibrary } from '../src/db/library.ts';
import { ADMIN, testApp } from './helpers.ts';

const definition = { ...templateById('tpl-switch-24-4'), vendor: 'Voorbeeldmerk', model: 'SW-24' };
const netbox = netboxModels().filter((m) => m.definition.vendor === 'MikroTik');
const id = netbox[0]?.id ?? '';

let test: Awaited<ReturnType<typeof testApp>>;
beforeEach(async () => {
  test = await testApp();
  syncLibrary(test.db, { models: netbox, modules: MODULE_LIBRARY });
});
const get = async <T>(url: string) => (await test.app.inject(url)).json() as T;
const send = (method: 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
  test.app.inject({ method, url, ...(payload && { payload }) });

describe('library', () => {
  it('lists short versions and gives the definition when asked', async () => {
    const list = await get<ModelSummary[]>('/api/models');
    expect(list.length).toBe(61 + netbox.length);
    expect(list.find((m) => m.id === 'tpl-switch-24-4')).toMatchObject({
      origin: 'template',
      uHeight: 1,
      draft: false,
      ports: { rj45: 24 },
    });
    expect(list[0]).not.toHaveProperty('definition');
    const full = await get<LibraryModel>('/api/models/tpl-switch-24-4');
    expect(full.definition).toEqual(templateById('tpl-switch-24-4'));
    expect((await test.app.inject('/api/models/nothing')).statusCode).toBe(404);
  });

  it('stores, changes and removes an own model, and writes that down', async () => {
    const created = (await send('POST', '/api/models', { definition, source: 'datasheet' })).json();
    expect(created).toMatchObject({ origin: 'own', version: 1, definition, source: 'datasheet' });
    const url = `/api/models/${created.id}`;
    const next = { ...definition, depthMm: 200, depthSource: 'datasheet' };
    const change = { definition: next, source: 'datasheet', version: 1 };
    expect((await send('PUT', url, change)).json()).toMatchObject({ version: 2, modified: false });
    // Somebody else was first.
    expect((await send('PUT', url, change)).statusCode).toBe(409);
    expect(await get(url)).toMatchObject({ version: 2, definition: { depthMm: 200 } });
    expect((await send('DELETE', url)).statusCode).toBe(200);
    expect((await test.app.inject(url)).statusCode).toBe(404);
    const log = await get<{ action: string; before: unknown; after: unknown }[]>('/api/audit');
    expect(log.map((e) => e.action)).toEqual(['model.delete', 'model.update', 'model.create']);
    expect(log[1]).toMatchObject({ before: { depthMm: 325 }, after: { depthMm: 200, version: 2 } });
  });

  it('keeps an unknown depth only as a deliberate choice, and refuses broken definitions', async () => {
    const post = async (change: object) =>
      (await send('POST', '/api/models', { source: '', definition: { ...definition, ...change } }))
        .statusCode;
    expect(await post({ depthMm: null, depthSource: 'unknown' })).toBe(200);
    expect(await post({ depthMm: null })).toBe(400);
    expect(await post({ depthMm: undefined })).toBe(400);
    expect(await post({ color: 'red' })).toBe(400);
  });

  it('does not change templates, and keeps corrections of built-in models', async () => {
    const template = '/api/models/tpl-switch-24-4';
    expect((await send('PUT', template, { definition, source: '', version: 1 })).statusCode).toBe(409);
    expect((await send('DELETE', template)).statusCode).toBe(409);
    expect((await send('DELETE', `/api/models/${id}`)).statusCode).toBe(409);

    const before = await get<LibraryModel>(`/api/models/${id}`);
    const corrected = {
      ...before.definition,
      layoutStatus: 'verified',
      depthMm: 144,
      depthSource: 'measured',
    };
    const change = { definition: corrected, source: 'measured', version: before.version };
    expect((await send('PUT', `/api/models/${id}`, change)).json()).toMatchObject({ modified: true });
    syncLibrary(test.db, { models: netbox, modules: MODULE_LIBRARY });
    expect(await get(`/api/models/${id}`)).toMatchObject({ definition: corrected, version: 2 });
  });

  it('gives a built-in model a new version only when it really changed', async () => {
    const [first, ...rest] = netbox;
    if (!first) throw new Error();
    const changed = { ...first, definition: { ...first.definition, color: '#123456' } };
    syncLibrary(test.db, { models: [changed, ...rest], modules: [] });
    expect(await get(`/api/models/${id}`)).toMatchObject({ version: 2, definition: { color: '#123456' } });
    expect(await get(`/api/models/${rest[0]?.id}`)).toMatchObject({ version: 1 });
  });

  it('keeps a model that is still used in a rack', async () => {
    const { app, base, one, db } = test;
    const created = (await send('POST', '/api/models', { definition, source: '' })).json();
    db.$client.prepare('UPDATE devices SET model_id = ? WHERE id = ?').run(created.id, one.sw.id);
    expect((await send('DELETE', `/api/models/${created.id}`)).json()).toEqual({ error: 'in_use' });
    expect((await app.inject(base(one))).statusCode).toBe(200);
  });

  it('offers modules of the same vendor and general ones', async () => {
    syncLibrary(test.db, { models: [], modules: [...MODULE_LIBRARY, ...netboxModules()] });
    const cisco = await get<{ definition: { vendor: string } }[]>('/api/modules?vendor=Cisco');
    expect(new Set(cisco.map((m) => m.definition.vendor))).toEqual(new Set(['', 'Cisco']));
    expect((await get<unknown[]>('/api/modules')).length).toBeGreaterThan(cisco.length);
  });

  it('is read only for readers', async () => {
    test = await testApp({ user: { ...ADMIN, role: 'reader' } });
    expect((await send('POST', '/api/models', { definition, source: '' })).statusCode).toBe(403);
    expect((await test.app.inject('/api/models')).statusCode).toBe(200);
  });
});

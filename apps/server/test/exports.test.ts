import { existsSync, readdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { checkDossier, indexNetwork, type ViewReply } from '@rackplanner/core';
import {
  A4,
  type CustomerDetails,
  type CustomerSummary,
  DEFAULT_SETTINGS,
  type Dossier,
  type LabelRequest,
  type Photo,
  type SessionUser,
  sheetFits,
} from '@rackplanner/schema';
import { TABLE_NAMES } from '@rackplanner/text';
import type { InjectOptions } from 'fastify';
import sharp from 'sharp';
import { extractText, getDocumentProxy } from 'unpdf';
import { afterAll, describe, expect, it } from 'vitest';
import yazl from 'yazl';
import { insertDesign } from '../src/db/designs.ts';
import { insertDossier } from '../src/db/drawing-store.ts';
import * as t from '../src/db/schema.ts';
import { demoCustomers } from '../src/demo/index.ts';
import { toCsv } from '../src/export/csv.ts';
import { command, testApp } from './helpers.ts';

const READER: SessionUser = { id: 'u2', name: 'Lezer', role: 'reader' };
const folders: string[] = [];
afterAll(async () => {
  for (const folder of folders) await rm(folder, { recursive: true, force: true });
});

async function open(options: Parameters<typeof testApp>[0] = {}) {
  const context = await testApp(options);
  folders.push(context.config.dataDir);
  const { app, base, one } = context;
  const edit = async (change: Parameters<typeof command>[1], url = base(one)) => {
    const payload = command((await app.inject(url)).json(), change);
    const response = await app.inject({ method: 'POST', url: `${url}/commands`, payload });
    expect(response.statusCode, response.body).toBe(200);
  };
  const customer = `/api/customers/${one.dossier.customer.id}`;
  const patch = (payload: object) => app.inject({ method: 'PATCH', url: customer, payload });
  const audit = () => context.db.select().from(t.auditEvents).all();
  return { ...context, edit, customer, patch, audit };
}
type Context = Awaited<ReturnType<typeof open>>;

/** All words of a PDF; line breaks fall wherever a column ends. */
async function wordsOf(pdf: Buffer): Promise<string> {
  const { text } = await extractText(await getDocumentProxy(new Uint8Array(pdf)), { mergePages: true });
  return text.replace(/\s+/g, ' ');
}

describe('CSV', () => {
  it('makes formulas harmless and keeps numbers', () => {
    const cells = ['=1+1', '+31', '-2', '@SUM(A1)', '\tx', '\rx', 'a=b', -5, 1.5, null];
    const csv = toCsv({ columns: ['=naam'], rows: cells.map((c) => [c]) }, 'nl');
    expect(csv.split('\r\n').slice(0, 6)).toEqual([
      "\uFEFF'=naam",
      "'=1+1",
      "'+31",
      "'-2",
      "'@SUM(A1)",
      "'\tx",
    ]);
    expect(csv).toContain('"\'\rx"');
    expect(csv).toContain('\r\na=b\r\n-5\r\n"1,5"\r\n');
    expect(toCsv({ columns: ['a', 'b'], rows: [['x "y", z', 1.5]] }, 'en')).toBe(
      '\uFEFFa,b\r\n"x ""y"", z",1.5\r\n',
    );
  });

  it('has a file for every list, in the language that was asked for', async () => {
    const c = await open();
    await c.edit((e) => e.update('devices', c.one.sw.id, { name: '=HYPERLINK("x")', serial: 'SN-1' }));
    for (const name of TABLE_NAMES) {
      const response = await c.app.inject(`${c.base(c.one)}/export/${name}.csv?language=en`);
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-disposition']).toBe(`attachment; filename="AA-${name}.csv"`);
      for (const line of response.body.slice(1).split('\r\n')) expect(line).not.toMatch(/(^|,)"?[=+@]/);
    }
    const devices = (await c.app.inject(`${c.base(c.one)}/export/devices.csv?language=en`)).body;
    expect(devices).toContain('"\'=HYPERLINK(""x"")"');
    expect(devices).toContain('SN-1');
    expect((await c.app.inject(`${c.base(c.one)}/export/devices.csv`)).body).toContain('Merk;');
  });
});

describe('documents', () => {
  it('describe the drawing', async () => {
    const c = await open();
    const pdf = async (file: string) => {
      const response = await c.app.inject(`${c.base(c.one)}/export/${file}`);
      expect(response.headers['content-type']).toBe('application/pdf');
      return wordsOf(response.rawPayload);
    };
    const documentation = await pdf('documentation.pdf');
    for (const word of [
      'Voorbeeld AA',
      'Voorkant',
      'Achterkant',
      'SW1',
      'PP1',
      'Patchlijst',
      'Pagina 1 van',
    ]) {
      expect(documentation).toContain(word);
    }
    expect(await pdf('findings.pdf?language=en')).toContain('Nothing was scanned');
    expect(await pdf('patch.pdf')).toContain('1 kabel');
    // The one cable is not planned any more.
    expect(await pdf('patch.pdf?planned=true')).toContain('geen kabel');
    expect(c.audit().map((l) => [l.action, (l.after as { file: string }).file])).toEqual([
      ['export', 'documentation.pdf'],
      ['export', 'findings.pdf'],
      ['export', 'patch.pdf'],
      ['export', 'patch.pdf'],
    ]);
  });

  it('are there for everybody on the staff side, and only the files that exist', async () => {
    const c = await open({ user: READER });
    const status = async (file: string) => (await c.app.inject(`${c.base(c.one)}/export/${file}`)).statusCode;
    expect(await status('documentation.pdf')).toBe(200);
    expect(await status('secrets.csv')).toBe(404);
    expect(await status('documentation.pdf?language=fr')).toBe(400);
    expect(c.audit()[0]).toMatchObject({ actorName: 'Lezer', action: 'export' });
  });
});

describe('labels', () => {
  const sheet = {
    ...{ columns: 3, rows: 7, widthMm: 63.5, heightMm: 38.1, leftMm: 7.25, topMm: 15.15 },
    ...{ gapXMm: 2.5, gapYMm: 0 },
  };
  const request: LabelRequest = {
    language: 'nl',
    subject: 'ports',
    format: { kind: 'tia606' },
    rackId: null,
    onlyPlanned: false,
    sheet,
    skip: 0,
    outlines: false,
    opensFor: 'staff',
  };

  it('fill as many sheets as they need', async () => {
    const c = await open();
    await c.edit((e) => e.update('rooms', c.one.dossier.rooms[0]?.id ?? '', { labelCode: '1A' }));
    const url = `${c.base(c.one)}/labels`;
    const pages = async (payload: object) => {
      const response = await c.app.inject({ method: 'POST', url, payload });
      expect(response.statusCode, response.body.slice(0, 200)).toBe(200);
      const document = await getDocumentProxy(new Uint8Array(response.rawPayload));
      const { width, height } = (await document.getPage(1)).getViewport({ scale: 25.4 / 72 });
      expect([Math.round(width), Math.round(height)]).toEqual([A4.widthMm, A4.heightMm]);
      return { count: document.numPages, text: await wordsOf(response.rawPayload) };
    };
    const ports = await pages(request);
    // 24 ports on sheets of 21.
    expect(ports.count).toBe(2);
    expect(ports.text).toContain('1A.R1-11:01');
    expect((await pages({ ...request, skip: 19 })).count).toBe(3);
    const racks = await pages({ ...request, subject: 'racks' });
    expect(racks.text).toContain('R1');
    expect(racks.text).not.toContain('Voorbeeld');
  });

  it('refuse a sheet that is larger than the paper, and a rack of another drawing', async () => {
    const c = await open();
    const url = `${c.base(c.one)}/labels`;
    const send = async (payload: object) => (await c.app.inject({ method: 'POST', url, payload })).statusCode;
    expect(sheetFits(sheet)).toBe(true);
    expect(await send({ ...request, sheet: { ...sheet, columns: 4 } })).toBe(400);
    expect(await send({ ...request, rackId: c.two.rack.id })).toBe(404);
  });
});

/** A photo with a place and a camera in it, like phones make them. */
const photo = (width = 3000, height = 2000) =>
  sharp({ create: { width, height, channels: 3, background: '#2a6f97' } })
    .withExif({ IFD0: { Make: 'GEHEIM', ImageDescription: 'GEHEIM' }, IFD3: { GPSLatitude: '52/1 0/1 0/1' } })
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();

const addPhoto = async (c: Context, payload: Buffer, more: Partial<InjectOptions> = {}) =>
  c.app.inject({
    method: 'POST',
    url: `${c.customer}/photos?rackId=${c.one.rack.id}&side=front&takenAt=2026-01-02T10:00:00.000Z`,
    headers: { 'content-type': 'image/jpeg' },
    payload,
    ...more,
  });

describe('photos', () => {
  it('are drawn again: smaller, upright and without anything about the place or the camera', async () => {
    const c = await open();
    const original = await photo();
    expect(original.includes('GEHEIM')).toBe(true);
    const response = await addPhoto(c, original);
    expect(response.statusCode, response.body).toBe(200);
    const added = response.json<Photo>();
    expect(added).toMatchObject({ rackId: c.one.rack.id, side: 'front', addedBy: 'Test', shownAt: null });
    for (const [size, longest] of [
      ['large', 2560],
      ['small', 480],
    ] as const) {
      const file = await c.app.inject(`${c.customer}/photos/${added.id}/${size}`);
      expect(file.headers['content-type']).toBe('image/jpeg');
      expect(file.headers['cache-control']).toBe('no-store');
      const about = await sharp(file.rawPayload).metadata();
      expect([about.width, about.height, about.exif, about.orientation]).toEqual([
        Math.round((longest * 2) / 3),
        longest,
        undefined,
        undefined,
      ]);
      expect(file.rawPayload.includes('GEHEIM')).toBe(false);
    }
  });

  it('have to be photos, whatever the sender calls them', async () => {
    const c = await open();
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
    const jpeg = await photo(60, 40);
    const png = await sharp(jpeg).png().toBuffer();
    const gif = await sharp(jpeg).gif().toBuffer();
    expect((await addPhoto(c, png)).statusCode).toBe(200);
    for (const bytes of [
      Buffer.from(svg),
      Buffer.from('GIF89a<html>'),
      gif,
      Buffer.concat([Buffer.from('\xff\xd8\xff', 'latin1'), Buffer.from(svg)]),
      jpeg.subarray(0, 200),
      Buffer.alloc(0),
    ]) {
      const response = await addPhoto(c, bytes);
      expect([400, 422], response.body).toContain(response.statusCode);
    }
    const html = { headers: { 'content-type': 'text/html' } };
    expect((await addPhoto(c, jpeg, html)).statusCode).toBe(415);
    expect((await addPhoto(c, Buffer.alloc(21 * 1024 * 1024))).statusCode).toBe(413);
    expect(c.db.select().from(t.photos).all()).toHaveLength(1);
    expect(readdirSync(join(c.config.dataDir, 'photos', c.one.dossier.customer.id))).toHaveLength(2);
  });

  it('belong to one customer', async () => {
    const c = await open();
    const { id } = (await addPhoto(c, await photo(60, 40))).json<Photo>();
    const other = `/api/customers/${c.two.dossier.customer.id}/photos`;
    const elsewhere = `${other}?rackId=${c.one.rack.id}&side=front`;
    expect((await addPhoto(c, await photo(60, 40), { url: elsewhere })).statusCode).toBe(404);
    expect((await c.app.inject(`${other}/${id}/large`)).statusCode).toBe(404);
    for (const method of ['PATCH', 'DELETE'] as const) {
      const payload = method === 'PATCH' ? { shown: true } : undefined;
      const response = await c.app.inject({ method, url: `${other}/${id}`, ...(payload && { payload }) });
      expect(response.statusCode).toBe(404);
    }
    expect((await c.app.inject(other)).json()).toEqual([]);
    expect((await c.app.inject(`${c.customer}/photos/${id}/original`)).statusCode).toBe(404);
    expect((await c.app.inject(`${c.customer}/photos/..%2F..%2Fx/large`)).statusCode).toBe(404);
  });

  it('are gone, files included, when they or the customer are removed', async () => {
    const c = await open();
    const folder = join(c.config.dataDir, 'photos', c.one.dossier.customer.id);
    const [first] = [
      (await addPhoto(c, await photo(60, 40))).json<Photo>(),
      await addPhoto(c, await photo(60, 40)),
    ];
    expect(readdirSync(folder)).toHaveLength(4);
    await c.app.inject({ method: 'DELETE', url: `${c.customer}/photos/${first.id}` });
    expect(readdirSync(folder)).toHaveLength(2);
    const payload = { name: c.one.dossier.customer.name };
    expect((await c.app.inject({ method: 'DELETE', url: c.customer, payload })).statusCode).toBe(200);
    expect(existsSync(folder)).toBe(false);
    expect(c.db.select().from(t.photos).all()).toEqual([]);
  });

  it('need somebody who may change things', async () => {
    const c = await open({ user: READER });
    expect((await addPhoto(c, await photo(60, 40))).statusCode).toBe(403);
  });
});

describe('what a customer can take along', () => {
  const view = (c: Context) => `/api/view/${c.one.dossier.customer.id}`;
  /** The customer routes are the same for staff; that they check the account is in view.test.ts. */
  const read = async (c: Context) => (await c.app.inject(view(c))).json<ViewReply>();

  it('has photos that were chosen, while photos are switched on', async () => {
    const c = await open();
    const { id } = (await addPhoto(c, await photo(60, 40))).json<Photo>();
    const file = async () => (await c.app.inject(`${view(c)}/photos/${id}/large`)).statusCode;
    const show = (shown: boolean) =>
      c.app.inject({ method: 'PATCH', url: `${c.customer}/photos/${id}`, payload: { shown } });
    await c.patch({ showPhotos: true });
    expect([(await read(c)).photos, await file()]).toEqual([[], 404]);
    await show(true);
    expect((await read(c)).photos).toMatchObject([{ id, rackId: c.one.rack.id, side: 'front' }]);
    expect(await file()).toBe(200);
    expect((await c.app.inject(view(c))).body).not.toContain('addedBy');
    await c.patch({ showPhotos: false });
    expect([(await read(c)).photos, await file()]).toEqual([[], 404]);
    await c.patch({ showPhotos: true });
    const other = `/api/view/${c.two.dossier.customer.id}/photos/${id}/large`;
    expect((await c.app.inject(other)).statusCode).toBe(404);

    // While the view is paused nothing new comes in, and what is taken back disappears at once.
    const pause = (paused: boolean) =>
      c.app.inject({ method: 'PUT', url: `${c.customer}/pause`, payload: { paused } });
    await pause(true);
    const late = (await addPhoto(c, await photo(60, 40))).json<Photo>();
    await c.app.inject({
      method: 'PATCH',
      url: `${c.customer}/photos/${late.id}`,
      payload: { shown: true },
    });
    expect((await read(c)).photos.map((p) => p.id)).toEqual([id]);
    await show(false);
    expect((await read(c)).photos).toEqual([]);
    await pause(false);
    expect((await read(c)).photos.map((p) => p.id)).toEqual([late.id]);
  });

  it('has a PDF only when that is allowed, without anything that is hidden', async () => {
    const c = await open();
    const SECRET = 'INTERN';
    await c.patch({ internalNotes: SECRET, shortCode: SECRET });
    await c.edit((e) => {
      const room = c.one.dossier.rooms[0]?.id ?? '';
      const vlan = e.addVlan({
        ...{ vid: 20, name: 'Kantoor', purpose: 'users', color: '#2f6fd0' },
        subnet: '198.51.100.0/24',
      });
      const desk = e.addEndpoint({ name: 'WP-1', kind: 'workstation', roomId: room, ip: '192.0.2.20' });
      e.update('rooms', room, { note: SECRET, labelCode: SECRET });
      e.update('racks', c.one.rack.id, { lastCheckedAt: '2001-01-01T00:00:00.000Z', lastCheckedBy: 'x' });
      e.update('devices', c.one.sw.id, {
        ...{ notes: SECRET, externalId: SECRET, managementIp: '192.0.2.10', serial: 'SN-0001' },
        mac: '02:00:00:00:00:0A',
      });
      e.update('cables', c.one.patch.id, { note: SECRET });
      return [vlan, desk];
    });
    const url = `${view(c)}/documentation.pdf`;
    expect((await c.app.inject(url)).statusCode).toBe(404);
    await c.patch({ allowPdf: true });
    const pdf = async () => {
      const response = await c.app.inject(url);
      expect(response.statusCode, response.body.slice(0, 100)).toBe(200);
      expect(response.headers['content-disposition']).toBe('attachment; filename="documentation.pdf"');
      return wordsOf(response.rawPayload);
    };
    const text = await pdf();
    for (const word of ['Voorbeeld AA', 'SW1', 'PP1', 'Kantoor']) expect(text).toContain(word);
    for (const hidden of [SECRET, '192.0.2.', '198.51.100', '02:00:00', 'SN-0001', '2001', 'Test']) {
      expect(text, hidden).not.toContain(hidden);
    }
    await c.patch({ showIp: true, showSerial: true, showVlans: false });
    const more = await pdf();
    for (const word of ['192.0.2.10', 'SN-0001']) expect(more).toContain(word);
    expect(more).not.toContain('Kantoor');
    expect(c.audit().filter((l) => l.action === 'export')).toHaveLength(2);
  });

  it('is found with the code on a rack, also after a design has been carried out', async () => {
    const c = await open();
    const where = async () => (await c.app.inject(`/api/racks/${c.one.rack.id}`)).json();
    const customerId = c.one.dossier.customer.id;
    expect(await where()).toEqual({
      customerId,
      drawingId: c.one.dossier.drawing.id,
      rackId: c.one.rack.id,
    });
    const url = `${c.customer}/drawings`;
    const { id } = (await c.app.inject({ method: 'POST', url, payload: { name: 'Nieuw' } })).json();
    const { drawing } = (await c.app.inject(c.base(c.one))).json<Dossier>();
    const seen = { designRevision: 0, existingId: drawing.id, existingRevision: drawing.revision };
    const payload = { ...seen, changesSeen: false, connectPlanned: false };
    const done = await c.app.inject({ method: 'POST', url: `${url}/${id}/carry-out`, payload });
    expect(done.statusCode, done.body).toBe(200);
    const now = await where();
    expect(now).toMatchObject({ customerId, drawingId: id });
    expect(now.rackId).not.toBe(c.one.rack.id);
    expect((await c.app.inject('/api/racks/nonsense')).statusCode).toBe(404);
  });
});

describe('a check on site', () => {
  it('is signed by whoever sends it, but undo gives back the name that was there', async () => {
    const c = await open();
    const rack = async () => (await c.app.inject(c.base(c.one))).json<Dossier>().racks[0];
    const check = (lastCheckedAt: string | null, lastCheckedBy: string | null) =>
      c.edit((e) => e.update('racks', c.one.rack.id, { lastCheckedAt, lastCheckedBy }));
    await check('2026-01-01T00:00:00.000Z', 'Iemand anders');
    expect(await rack()).toMatchObject({ lastCheckedBy: 'Test' });
    c.db.update(t.racks).set({ lastCheckedBy: 'Collega' }).run();
    await check('2026-02-01T00:00:00.000Z', 'x');
    expect(await rack()).toMatchObject({ lastCheckedBy: 'Test' });
    await check('2026-01-01T00:00:00.000Z', 'Collega');
    expect(await rack()).toMatchObject({
      lastCheckedAt: '2026-01-01T00:00:00.000Z',
      lastCheckedBy: 'Collega',
    });
    await check(null, 'x');
    expect(await rack()).toMatchObject({ lastCheckedAt: null, lastCheckedBy: null });
  });

  it('counts for a customer until the chosen number of months has passed', async () => {
    const c = await open();
    const { id } = c.one.dossier.customer;
    const waiting = async () => {
      const list = (await c.app.inject('/api/customers')).json<CustomerSummary[]>();
      return list.find((one) => one.id === id)?.racksToCheck;
    };
    const months = (checkIntervalMonths: number) =>
      c.app.inject({
        ...{ method: 'PUT', url: '/api/settings' },
        payload: { ...DEFAULT_SETTINGS, checkIntervalMonths },
      });
    const count = c.one.dossier.racks.length;
    expect(await waiting()).toBe(count);
    const lastCheckedAt = new Date(Date.now() - 100 * 86_400_000).toISOString();
    await c.edit((e) => e.update('racks', c.one.rack.id, { lastCheckedAt, lastCheckedBy: 'x' }));
    expect(await waiting()).toBe(count - 1);
    expect((await months(3)).statusCode).toBe(200);
    expect(await waiting()).toBe(count);
    const { racks } = (await c.app.inject(c.customer)).json<CustomerDetails>();
    expect(racks.find((r) => r.id === c.one.rack.id)).toMatchObject({ lastCheckedAt, lastCheckedBy: 'Test' });
  });
});

describe('a dossier as one file', () => {
  const send = (c: Context, payload: Buffer) =>
    c.app.inject({
      method: 'POST',
      url: '/api/customers/import',
      headers: { 'content-type': 'application/zip' },
      payload,
    });
  const zipOf = (files: Record<string, string | Buffer>) =>
    new Promise<Buffer>((done, fail) => {
      const zip = new yazl.ZipFile();
      for (const [name, contents] of Object.entries(files)) zip.addBuffer(Buffer.from(contents), name);
      zip.end();
      const parts: Buffer[] = [];
      zip.outputStream.on('data', (p: Buffer) => parts.push(p));
      zip.outputStream.on('end', () => done(Buffer.concat(parts)));
      zip.outputStream.on('error', fail);
    });

  /** Everything of a customer without what is different in another place. */
  const everything = async (c: Context, customerId: string) => {
    const url = `/api/customers/${customerId}`;
    const details = (await c.app.inject(url)).json();
    const names = new Map<string, string>();
    const drawings: unknown[] = [];
    const nameOf = (id: string) => {
      const known = names.get(id) ?? `#${names.size}`;
      names.set(id, known);
      return known;
    };
    // The drawings come in the same order: the current one first.
    for (const { id } of details.drawings) {
      const dossier = (await c.app.inject(`${url}/drawings/${id}`)).json<Dossier>();
      const solved = (await c.app.inject(`${url}/drawings/${id}/solved`)).json();
      const context = await c.app.inject(`${url}/drawings/${id}/context`);
      const net = indexNetwork(dossier);
      const findings = checkDossier(net, dossier, DEFAULT_SETTINGS).map((f) => f.key);
      const accepted = dossier.acceptances.map((a) => findings.indexOf(a.findingKey));
      drawings.push([dossier, accepted, solved, context.json()]);
    }
    const photos = (await c.app.inject(`${url}/photos`)).json<Photo[]>();
    const { shortCode: _, ...rest } = details;
    // Ids become numbers in the order in which they are met.
    const text = JSON.stringify([rest, drawings, photos.map((p) => ({ ...p, id: '' }))], (key, value) => {
      // The places of the decisions are compared instead, because these are made out of ids.
      if (key === 'shortCode' || key === 'key' || key === 'findingKey') return '';
      if (typeof value === 'string' && (/Id$|^id$/.test(key) || names.has(value))) return nameOf(value);
      return value;
    });
    return JSON.parse(text, (key, value) =>
      key === 'rackIds' || key === 'allowedVlanIds' ? value.map(nameOf) : value,
    );
  };

  /** The large demo customer with a design, a photo, an accepted and a solved finding. */
  async function demo() {
    const c = await open();
    const made = demoCustomers()[1];
    if (!made) throw new Error('no demo');
    insertDossier(c.db, made.dossier);
    for (const design of made.designs) insertDesign(c.db, design, made.dossier);
    const { customer, drawing, racks } = made.dossier;
    const url = `/api/customers/${customer.id}/drawings/${drawing.id}`;
    const now = (await c.app.inject(url)).json<Dossier>();
    const findings = checkDossier(indexNetwork(now), now, DEFAULT_SETTINGS);
    const address = findings.find((f) => f.code === 'ip_double');
    await c.edit((e) => {
      const about = { acceptedBy: 'Test', acceptedAt: '2026-01-01T00:00:00.000Z', reason: 'Bekend' };
      for (const f of findings.filter((other) => other !== address))
        e.insert('acceptances', {
          ...bound(now),
          id: `acc-${f.key}`.slice(0, 60),
          findingKey: f.key,
          ...about,
        });
      e.update('endpoints', address?.places[0]?.id ?? '', { ip: null });
    }, url);
    const photos = `/api/customers/${customer.id}/photos?rackId=${racks[0]?.id}&side=rear`;
    expect((await addPhoto(c, await photo(90, 60), { url: photos })).statusCode).toBe(200);
    await c.app.inject({
      method: 'PATCH',
      url: `/api/customers/${customer.id}`,
      payload: { internalNotes: 'Aanmelden bij de receptie.', showSerial: true },
    });
    const response = await c.app.inject(`/api/customers/${customer.id}/archive`);
    expect(response.headers['content-disposition']).toMatch(/filename="VL-\d{4}-\d\d-\d\d\.zip"/);
    return { c, customerId: customer.id, zip: response.rawPayload };
  }
  const bound = ({ customer, drawing }: Dossier) => ({
    customerId: customer.id,
    drawingId: drawing.id,
    originId: null,
  });

  it('gives the same dossier again next to the original', async () => {
    const { c, customerId, zip } = await demo();
    const response = await send(c, zip);
    expect(response.statusCode, response.body).toBe(200);
    const made = response.json();
    expect(made).toMatchObject({ name: 'Voorbeeldlogistiek', shortCode: 'VL-2' });
    expect(made.id).not.toBe(customerId);
    const [before, after] = [await everything(c, customerId), await everything(c, made.id)];
    expect(after).toEqual(before);
    // It really compared something.
    const [, [[current, accepted, solved], [design, , , context]], photos] = before;
    expect(current.devices.length).toBeGreaterThan(10);
    expect(accepted.length).toBeGreaterThan(5);
    expect(accepted).not.toContain(-1);
    expect(solved).toHaveLength(1);
    expect(design.drawing.kind).toBe('design');
    expect(context.base).not.toBeNull();
    expect(photos).toHaveLength(1);
    // Two customers with the same drawing share no record.
    const devices = c.db.select().from(t.devices).all();
    expect(new Set(devices.map((d) => d.id)).size).toBe(devices.length);
    expect(c.audit().at(-1)).toMatchObject({ action: 'import', customerId: made.id, actorName: 'Test' });
  });

  it('keeps its ids where it is not known, so codes on racks go on working', async () => {
    const from = await open();
    const name = { name: 'Nieuw', shortCode: 'N', drawingName: 'Bestaand netwerk' };
    const { id, drawingId } = (
      await from.app.inject({ method: 'POST', url: '/api/customers', payload: name })
    ).json();
    const url = `/api/customers/${id}/drawings/${drawingId}`;
    await from.edit((e) => {
      const site = e.addSite('Vestiging');
      const room = e.addRoom(site.id, { name: 'Ruimte' });
      e.addRow(room.id, 'Rij');
    }, url);
    const zip = (await from.app.inject(`/api/customers/${id}/archive`)).rawPayload;
    const to = await open();
    const made = await send(to, zip);
    expect(made.json(), made.body).toMatchObject({ id, shortCode: 'N' });
    expect((await to.app.inject(url)).json()).toEqual((await from.app.inject(url)).json());
  });

  it('is refused as a whole when anything in it is wrong, and leaves nothing behind', async () => {
    const { c, zip } = await demo();
    const at = '2026-01-01T00:00:00.000Z';
    const manifest = JSON.stringify({ format: 'rackplanner-dossier', version: 1, exportedAt: at });
    const settings = {
      ...{ showIp: false, showMac: false, showSerial: false, showPhotos: false },
      ...{ showVlans: true, showPortConfig: true, showEndpoints: true, allowPdf: false },
    };
    const { dossier } = c.one;
    const { customer } = dossier;
    const about = { id: customer.id, name: 'X', shortCode: 'X', internalNotes: '', ...settings };
    const good = {
      'manifest.json': manifest,
      'customer.json': JSON.stringify(about),
      'drawings/1.json': JSON.stringify({ dossier, base: null, solved: [] }),
      'photos.json': '[]',
    };
    const drawing = (change: (d: Dossier) => void) => {
      const copy = structuredClone(dossier);
      change(copy);
      return { ...good, 'drawings/1.json': JSON.stringify({ dossier: copy, base: null, solved: [] }) };
    };
    const listed = (file: string) =>
      JSON.stringify([
        { file, rackId: 'r', side: 'front', takenAt: at, addedAt: at, addedBy: 'x', shownAt: null },
      ]);
    const stored = () => ({
      customers: c.db.select().from(t.customers).all().length,
      files: readdirSync(join(c.config.dataDir, 'photos'), { recursive: true }).toSorted(),
    });
    const before = stored();
    const refused = async (files: Record<string, string | Buffer>, error: string) => {
      const response = await send(c, await zipOf(files));
      expect([response.statusCode, response.json().error], Object.keys(files).join()).toEqual([422, error]);
    };
    await refused({ 'readme.txt': 'x' }, 'archive_invalid');
    await refused({ 'customer.json': '{}' }, 'not_an_archive');
    await refused({ ...good, 'manifest.json': manifest.replace(':1,', ':2,') }, 'too_new');
    await refused({ ...good, 'customer.json': '{"name":' }, 'archive_invalid');
    await refused(
      { ...good, 'customer.json': JSON.stringify({ ...about, isAdmin: true }) },
      'archive_invalid',
    );
    await refused({ ...good, 'photos/1.jpg': 'x', 'photos.json': listed('photos/1.jpg') }, 'archive_invalid');
    await refused({ ...good, 'photos.json': listed('photos/2.jpg') }, 'archive_invalid');
    await refused({ ...good, 'photos.json': listed('../../etc/passwd') }, 'archive_invalid');
    // Records of somebody else, references into nothing, and what the rules do not allow.
    const [first] = dossier.devices;
    for (const wrong of [
      drawing((d) => Object.assign(d.customer, { id: c.two.dossier.customer.id })),
      drawing((d) => Object.assign(d.devices[0] ?? {}, { rackId: c.two.rack.id })),
      drawing((d) => Object.assign(d.devices[0] ?? {}, { positionU: 11 })),
      drawing((d) => d.cableEnds.pop()),
      drawing((d) => d.devices.push({ ...(first as Dossier['devices'][number]) })),
      drawing((d) => Object.assign(d.drawing, { kind: 'design', basedOnRevision: 1 })),
      drawing((d) => Object.assign(d.drawing, { basedOnId: c.two.dossier.drawing.id })),
    ]) {
      await refused(wrong, 'archive_invalid');
    }
    for (const bytes of [Buffer.from('geen zip'), zip.subarray(0, zip.length - 100), Buffer.alloc(0)]) {
      const response = await send(c, bytes);
      expect([400, 422], response.body).toContain(response.statusCode);
    }
    expect(stored()).toEqual(before);
    expect(readdirSync(join(c.config.dataDir, 'incoming'))).toEqual([]);
    // The good one was good, so the others failed for the reason they were made for.
    const fine = await send(c, await zipOf(good));
    expect(fine.statusCode, fine.body).toBe(200);
  });

  it('cannot write outside its folder or fill the disk', async () => {
    const c = await open();
    const attempt = async (zip: Buffer) => {
      const response = await send(c, zip);
      expect(response.statusCode, response.body).toBe(422);
    };
    await attempt(rawZip([{ name: '../../../tmp/evil.json', data: Buffer.from('{}') }]));
    await attempt(rawZip([{ name: '/etc/evil.json', data: Buffer.from('{}') }]));
    await attempt(rawZip([{ name: 'photos\\..\\evil.jpg', data: Buffer.from('{}') }]));
    const twice = { name: 'manifest.json', data: Buffer.from('{}') };
    await attempt(rawZip([twice, twice]));
    // A hundred megabytes of spaces in a hundred kilobytes, first honest about it and then not.
    const bomb = Buffer.alloc(100 * 1024 * 1024, ' ');
    await attempt(rawZip([{ name: 'manifest.json', data: bomb }]));
    await attempt(rawZip([{ name: 'manifest.json', data: bomb, says: 10 }]));
    await attempt(rawZip([{ name: 'manifest.json', data: Buffer.from('{}') }], 60_000));
    expect(c.db.select().from(t.customers).all()).toHaveLength(2);
    expect(readdirSync(join(c.config.dataDir, 'incoming'))).toEqual([]);
  });

  it('is for whoever may change things', async () => {
    const c = await open({ user: READER });
    expect((await c.app.inject(`${c.customer}/archive`)).statusCode).toBe(200);
    expect((await send(c, Buffer.from('x'))).statusCode).toBe(403);
  });
});

/** A ZIP file by hand, because no library makes one that lies. */
function rawZip(files: { name: string; data: Buffer; says?: number }[], entries = files.length): Buffer {
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const { name, data, says = data.length } of files) {
    const packed = deflateRawSync(data);
    const title = Buffer.from(name);
    const about = Buffer.alloc(26);
    about.writeUInt16LE(20, 0);
    about.writeUInt16LE(8, 4);
    about.writeUInt32LE(packed.length, 14);
    about.writeUInt32LE(says, 18);
    about.writeUInt16LE(title.length, 22);
    const local = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), about, title, packed]);
    const more = Buffer.alloc(14);
    more.writeUInt32LE(offset, 10);
    directory.push(Buffer.concat([Buffer.from('PK\x01\x02\x14\x00', 'latin1'), about, more, title]));
    parts.push(local);
    offset += local.length;
  }
  const central = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 0, 'latin1');
  end.writeUInt16LE(entries, 8);
  end.writeUInt16LE(entries, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, central, end]);
}

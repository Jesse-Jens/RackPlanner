import { templateById } from '@rackplanner/library';
import type { Command, Dossier } from '@rackplanner/schema';
import { describe, expect, it } from 'vitest';
import * as t from '../src/db/schema.ts';
import { ADMIN, command, type smallCustomer, testApp } from './helpers.ts';

type Small = ReturnType<typeof smallCustomer>;

async function setup() {
  const context = await testApp();
  const { app, base, one } = context;
  const read = async () => (await app.inject(base(one))).json() as Dossier;
  const send = (payload: Command) => app.inject({ method: 'POST', url: `${base(one)}/commands`, payload });
  return { ...context, read, send };
}
const ups = ({ rack }: Small, template: string, positionU = 9) =>
  ({ rackId: rack.id, name: 'UPS1', mount: 'rear', positionU, model: templateById(template) }) as const;

describe('commands on the server', () => {
  it('accept 325 + 300 mm and refuse 325 + 480 mm', async () => {
    const { send, read, one } = await setup();
    const refused = await send(command(one.dossier, (edit) => edit.addDevice(ups(one, 'tpl-ups-2u'))));
    expect(refused.statusCode).toBe(422);
    expect(refused.json()).toMatchObject({
      problems: [{ issue: { code: 'depth_conflict', neededMm: 905, availableMm: 740 } }],
    });
    const accepted = await send(command(one.dossier, (edit) => edit.addDevice(ups(one, 'tpl-ups-2u-short'))));
    expect(accepted.json()).toEqual({ ok: true, revision: 1, revisions: { [one.rack.id]: 1 } });
    const dossier = await read();
    const device = dossier.devices.find((d) => d.name === 'UPS1');
    expect(dossier.ports.filter((p) => p.deviceId === device?.id)).toHaveLength(10);
  });

  it('count once when they are sent twice', async () => {
    const { send, read, one, db } = await setup();
    const payload = command(one.dossier, (edit) => edit.addDevice(ups(one, 'tpl-ups-2u-short')));
    const first = await send(payload);
    const second = await send(payload);
    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual(first.json());
    expect((await read()).devices).toHaveLength(3);
    expect(db.select().from(t.auditEvents).all()).toHaveLength(1);
  });

  it('are refused when the rack changed in the meantime, also for a different device', async () => {
    const { send, read, one } = await setup();
    const mine = command(one.dossier, (edit) => edit.update('devices', one.sw.id, { name: 'Core' }));
    const theirs = command(one.dossier, (edit) => edit.update('devices', one.panel.id, { name: 'PP9' }));
    expect((await send(theirs)).statusCode).toBe(200);
    const late = await send(mine);
    expect(late.statusCode).toBe(409);
    expect(late.json()).toMatchObject({ error: 'conflict', rackIds: [one.rack.id] });
    expect((await read()).devices.map((d) => d.name)).toEqual(['SW1', 'PP9']);
  });

  it('notice a change to something outside a rack', async () => {
    const { send, read, one } = await setup();
    const id = one.site.id;
    const mine = command(one.dossier, (edit) => edit.update('sites', id, { name: 'Mijn naam' }));
    await send(command(one.dossier, (edit) => edit.update('sites', id, { name: 'Hun naam' })));
    expect((await send(mine)).json()).toMatchObject({ objects: [{ type: 'sites', key: id }] });
    expect((await read()).sites[0]?.name).toBe('Hun naam');
  });

  it('store exactly what the screen calculated', async () => {
    const { send, read, one } = await setup();
    const payload = command(one.dossier, (edit) => {
      edit.duplicateRack(one.rack.id, 'R2');
      const vlan = edit.insert('vlans', {
        id: 'v1',
        customerId: one.dossier.customer.id,
        drawingId: one.dossier.drawing.id,
        originId: null,
        vid: 20,
        name: 'Gebruikers',
        subnet: '192.0.2.0/24',
        color: '#336699',
        purpose: 'users',
      });
      edit.insert('portConfigs', {
        portId: one.b.port(one.sw, 'copper:2').id,
        customerId: vlan.customerId,
        drawingId: vlan.drawingId,
        adminState: 'on',
        mode: 'trunk',
        nativeVlanId: vlan.id,
        allowedVlanMode: 'list',
        allowedVlanIds: [vlan.id],
        speedMbps: 1000,
        poe: 'off',
        lagGroup: null,
        dot1x: 'unknown',
        description: '',
      });
    });
    expect((await send(payload)).statusCode).toBe(200);
    const { applyCommand } = await import('@rackplanner/core');
    const local = applyCommand(one.dossier, payload);
    if (!local.ok) throw new Error();
    const sorted = (list: unknown) =>
      (list as object[]).map((x) => JSON.stringify(x, Object.keys(x).toSorted()));
    const stored = await read();
    for (const [name, value] of Object.entries(local.dossier)) {
      if (!Array.isArray(value)) continue;
      expect(sorted(stored[name as 'racks']).toSorted(), name).toEqual(sorted(value).toSorted());
    }
  });

  it('swap two cables and remove a device with its cable', async () => {
    const { send, read, one } = await setup();
    const port = (key: string) => one.b.port(one.sw, key).id;
    const add = command(one.dossier, (edit) => {
      edit.connect(port('copper:2'), one.b.port(one.panel, 'copper:2').id, {
        kind: 'cat6',
        color: '#112233',
      });
    });
    await send(add);
    const now = await read();
    const [a, b] = ['copper:1', 'copper:2'].map((k) => now.cableEnds.find((e) => e.portId === port(k)));
    const swap = command(now, (edit) => {
      edit.update('cableEnds', a?.id ?? '', { portId: port('copper:2') });
      edit.update('cableEnds', b?.id ?? '', { portId: port('copper:1') });
    });
    expect((await send(swap)).statusCode).toBe(200);
    const swapped = await read();
    expect(swapped.cableEnds.find((e) => e.id === a?.id)?.portId).toBe(port('copper:2'));
    await send(command(swapped, (edit) => edit.remove('devices', one.sw.id)));
    const left = await read();
    expect([left.devices.length, left.cables.length, left.cableEnds.length]).toEqual([1, 0, 0]);
  });

  it('are written to the audit log with names', async () => {
    const { send, one, db } = await setup();
    await send(command(one.dossier, (edit) => edit.remove('devices', one.sw.id)));
    const log = db.select().from(t.auditEvents).all();
    expect(log.map((e) => `${e.action} ${e.objectType}`)).toEqual(['delete cables', 'delete devices']);
    expect(log[0]).toMatchObject({ actorId: ADMIN.id, before: { from: 'SW1 Port 1', to: 'PP1 Port 1' } });
    expect(log[1]).toMatchObject({ before: { name: 'SW1' } });
  });

  it('are refused as a whole when anything in them is wrong', async () => {
    const { send, read, one } = await setup();
    const good = command(one.dossier, (edit) => edit.update('devices', one.sw.id, { name: 'Core' }));
    const change = (over: object) => ({ ...good, changes: [{ ...good.changes[0], ...over }] }) as Command;
    const bad: Command[] = [
      { ...good, id: 'not-a-uuid' },
      { ...good, changes: [] },
      change({ set: { name: '' } }),
      change({ set: { id: 'other' } }),
      change({ set: { revision: 9 } }),
      change({ set: { secret: 'x' } }),
      change({ set: { managementIp: '999.1.1.1' } }),
      change({ type: 'customers' }),
      { ...good, extra: 1 } as Command,
    ];
    for (const payload of bad) expect((await send(payload)).statusCode, JSON.stringify(payload)).toBe(400);
    expect(await read()).toEqual(one.dossier);
  });
});

describe('customers', () => {
  it('are created with an empty drawing, changed, and have a unique code', async () => {
    const { app } = await testApp();
    const payload = { name: 'Voorbeeldbakkerij', shortCode: 'VBB', drawingName: 'Bestaand netwerk' };
    const created = await app.inject({ method: 'POST', url: '/api/customers', payload });
    const { id, drawingId } = created.json();
    const again = await app.inject({
      method: 'POST',
      url: '/api/customers',
      payload: { ...payload, shortCode: 'vbb' },
    });
    expect(again.json()).toEqual({ error: 'code_taken' });
    const patch = { internalNotes: 'Bellen voor bezoek', showIp: true };
    expect(
      (await app.inject({ method: 'PATCH', url: `/api/customers/${id}`, payload: patch })).statusCode,
    ).toBe(200);
    expect((await app.inject(`/api/customers/${id}`)).json()).toMatchObject({ ...patch, showMac: false });
    const dossier = (await app.inject(`/api/customers/${id}/drawings/${drawingId}`)).json();
    expect(dossier).toMatchObject({ customer: { name: 'Voorbeeldbakkerij' }, racks: [] });
    // Internal notes never travel with a dossier.
    expect(JSON.stringify(dossier)).not.toContain('Bellen');
  });
});

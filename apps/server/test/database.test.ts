import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { insertDossier } from '../src/db/drawing-store.ts';
import * as t from '../src/db/schema.ts';
import { demoCustomers } from '../src/demo/index.ts';
import { smallCustomer, testDb } from './helpers.ts';

function setup() {
  const db = testDb();
  const a = smallCustomer('AA');
  const b = smallCustomer('BB');
  insertDossier(db, a.dossier);
  insertDossier(db, b.dossier);
  const cable = (id: string, kind: 'cat6' | 'dac-breakout' = 'cat6', c = a) =>
    db
      .insert(t.cables)
      .values({
        id,
        customerId: c.dossier.customer.id,
        drawingId: c.dossier.drawing.id,
        kind,
        color: '#000000',
      })
      .run();
  const end = (id: string, cableId: string, side: 'A' | 'B', portId: string | null, lane = 1, c = a) =>
    db
      .insert(t.cableEnds)
      .values({
        id,
        customerId: c.dossier.customer.id,
        drawingId: c.dossier.drawing.id,
        cableId,
        side,
        lane,
        portId,
      })
      .run();
  return { db, a, b, cable, end };
}

describe('customer isolation in the database', () => {
  it('cannot connect a cable to a port of another customer', () => {
    const { a, b, cable, end } = setup();
    cable('x');
    expect(() => end('e1', 'x', 'A', b.b.port(b.sw, 'copper:2').id)).toThrow(/FOREIGN KEY/);
    expect(() => end('e1', 'x', 'A', a.b.port(a.sw, 'copper:2').id)).not.toThrow();
  });

  it('cannot move a device to a rack of another customer, or claim another customer id', () => {
    const { db, a, b } = setup();
    const move = db.update(t.devices).set({ rackId: b.rack.id }).where(eq(t.devices.id, a.sw.id));
    expect(() => move.run()).toThrow(/FOREIGN KEY/);
    const claim = db
      .update(t.devices)
      .set({ customerId: b.dossier.customer.id })
      .where(eq(t.devices.id, a.sw.id));
    expect(() => claim.run()).toThrow(/FOREIGN KEY/);
  });

  it('removes everything of one customer and nothing of the other', () => {
    const { db, a, b } = setup();
    db.delete(t.customers).where(eq(t.customers.id, a.dossier.customer.id)).run();
    for (const table of [t.racks, t.devices, t.ports, t.cables, t.cableEnds]) {
      const owners = new Set(
        db
          .select({ c: table.customerId })
          .from(table)
          .all()
          .map((r) => r.c),
      );
      expect([...owners]).toEqual([b.dossier.customer.id]);
    }
  });
});

describe('cable rules', () => {
  it('allows one cable per port', () => {
    const { a, cable, end } = setup();
    cable('x');
    expect(() => end('e1', 'x', 'A', a.b.port(a.sw, 'copper:1').id)).toThrow(/UNIQUE/);
  });

  it('allows a second lane only on a breakout cable', () => {
    const { db, cable, end } = setup();
    cable('x');
    cable('y', 'dac-breakout');
    end('e1', 'x', 'B', null);
    expect(() => end('e2', 'x', 'B', null, 2)).toThrow(/breakout/);
    expect(() => end('e3', 'x', 'A', null, 2)).toThrow(/CHECK/);
    end('e4', 'y', 'B', null, 1);
    end('e5', 'y', 'B', null, 2);
    expect(() => db.update(t.cables).set({ kind: 'cat6' }).where(eq(t.cables.id, 'y')).run()).toThrow(
      /breakout/,
    );
  });

  it('refuses a dossier with a cable that misses an end', () => {
    const db = testDb();
    const { dossier } = smallCustomer('CC');
    dossier.cableEnds.pop();
    expect(() => insertDossier(db, dossier)).toThrow(/both ends/);
    expect(db.select().from(t.customers).all()).toEqual([]);
  });

  it('needs a length source for a length, and none without', () => {
    const { db, a } = setup();
    const set = (values: { lengthMm: number | null; lengthSource?: 'measured' | 'unknown' }) =>
      db.update(t.cables).set(values).where(eq(t.cables.id, a.patch.id)).run();
    expect(() => set({ lengthMm: 500 })).toThrow(/CHECK/);
    expect(() => set({ lengthMm: 500, lengthSource: 'measured' })).not.toThrow();
  });
});

describe('port rules', () => {
  it('never changes a port id, but does allow renaming', () => {
    const { db, a } = setup();
    const { id } = a.b.port(a.sw, 'copper:3');
    expect(() => db.update(t.ports).set({ id: 'other' }).where(eq(t.ports.id, id)).run()).toThrow(
      /permanent/,
    );
    expect(() => db.update(t.ports).set({ name: 'Uplink' }).where(eq(t.ports.id, id)).run()).not.toThrow();
  });

  it('keeps pairs symmetrical and within one device', () => {
    const { db, a } = setup();
    const front = a.b.port(a.panel, 'copper:5');
    const get = (id: string) => db.select().from(t.ports).where(eq(t.ports.id, id)).get();
    const back = front.pairedPortId as string;
    expect(get(back)?.pairedPortId).toBe(front.id);
    db.update(t.ports).set({ pairedPortId: null }).where(eq(t.ports.id, front.id)).run();
    expect(get(back)?.pairedPortId).toBeNull();
    db.update(t.ports).set({ pairedPortId: back }).where(eq(t.ports.id, front.id)).run();
    expect(get(back)?.pairedPortId).toBe(front.id);
    const taken = a.b.port(a.panel, 'copper:6').id;
    const steal = db.update(t.ports).set({ pairedPortId: taken }).where(eq(t.ports.id, front.id));
    expect(() => steal.run()).toThrow(/belong together|UNIQUE/);
  });

  it('does not delete a port that still has a cable', () => {
    const { db, a } = setup();
    expect(() => db.delete(t.devices).where(eq(t.devices.id, a.sw.id)).run()).toThrow(/FOREIGN KEY/);
  });
});

describe('other rules', () => {
  it('has unique rack names per site, ignoring case', () => {
    const { db, a } = setup();
    const { rack } = a;
    expect(() =>
      db
        .insert(t.racks)
        .values({ ...rack, id: 'r2', name: 'r1' })
        .run(),
    ).toThrow(/UNIQUE/);
    expect(() =>
      db
        .insert(t.racks)
        .values({ ...rack, id: 'r2', name: 'R2' })
        .run(),
    ).not.toThrow();
    expect(() =>
      db
        .insert(t.racks)
        .values({ ...rack, id: 'r3', name: 'R3', heightU: 53 })
        .run(),
    ).toThrow(/CHECK/);
  });

  it('limits VLAN numbers', () => {
    const { db, a } = setup();
    const scope = { customerId: a.dossier.customer.id, drawingId: a.dossier.drawing.id };
    const vlan = (id: string, vid: number) =>
      db
        .insert(t.vlans)
        .values({ id, ...scope, vid, name: 'x', color: '#000000', purpose: 'other' })
        .run();
    vlan('v1', 4094);
    expect(() => vlan('v2', 4095)).toThrow(/CHECK/);
    expect(() => vlan('v3', 0)).toThrow(/CHECK/);
    expect(() => vlan('v4', 4094)).toThrow(/UNIQUE/);
  });

  it('has an append-only audit log', () => {
    const { db } = setup();
    const event = { id: 'e', actorId: 'u', actorName: 'U', action: 'x', objectType: 'y', objectId: 'z' };
    db.insert(t.auditEvents).values(event).run();
    expect(() => db.update(t.auditEvents).set({ action: 'q' }).run()).toThrow(/append-only/);
    expect(() => db.delete(t.auditEvents).run()).toThrow(/append-only/);
  });

  it('accepts the demo data', () => {
    const db = testDb();
    for (const { dossier } of demoCustomers()) expect(() => insertDossier(db, dossier)).not.toThrow();
  });
});

import { zCreateCustomer, zPauseView, zUpdateCustomer } from '@rackplanner/schema';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Services } from '../app.ts';
import { pauseView } from '../db/customer-views.ts';
import {
  createCustomer,
  deleteCustomer,
  findCustomer,
  listCustomers,
  updateCustomer,
} from '../db/customers.ts';
import { parse, sendError } from '../http.ts';

const read = { config: { access: 'read' } } as const;
const write = { config: { access: 'write' } } as const;
const admin = { config: { access: 'admin' } } as const;
const STATUS = { not_found: 404, code_taken: 409 } as const;
type OfCustomer = { Params: { customerId: string } };

export function customerRoutes(app: FastifyInstance, { db, events, photos }: Services): void {
  app.get('/customers', read, () => listCustomers(db));

  app.post('/customers', write, (request, reply) => {
    const schema = zCreateCustomer.extend({ drawingName: z.string().trim().min(1).max(120) });
    const body = parse(schema, request, reply);
    if (!body) return reply;
    const result = createCustomer(db, body, request.user);
    return result.ok ? reply.send(result) : sendError(reply, STATUS[result.error], result.error);
  });

  app.get<OfCustomer>(
    '/customers/:customerId',
    read,
    (request, reply) => findCustomer(db, request.params.customerId) ?? sendError(reply, 404, 'not_found'),
  );

  app.patch<OfCustomer>('/customers/:customerId', write, (request, reply) => {
    const { customerId } = request.params;
    const body = parse(zUpdateCustomer, request, reply);
    if (!body) return reply;
    const result = updateCustomer(db, customerId, body, request.user);
    if (!result.ok) return sendError(reply, STATUS[result.error], result.error);
    events.emit('changed', customerId);
    return reply.send(result);
  });

  /** While paused the customer keeps seeing the last released version. */
  app.put<OfCustomer>('/customers/:customerId/pause', write, (request, reply) => {
    const { customerId } = request.params;
    const body = parse(zPauseView, request, reply);
    if (!body) return reply;
    if (!pauseView(db, customerId, body.paused, request.user)) return sendError(reply, 404, 'not_found');
    events.emit('changed', customerId);
    return reply.send({ ok: true });
  });

  app.delete<OfCustomer>('/customers/:customerId', admin, async (request, reply) => {
    const { customerId } = request.params;
    const customer = findCustomer(db, customerId);
    if (!customer) return sendError(reply, 404, 'not_found');
    // Typing the name prevents removing the wrong one.
    const body = parse(z.strictObject({ name: z.literal(customer.name) }), request, reply);
    if (!body) return reply;
    deleteCustomer(db, customerId, request.user);
    events.emit('changed', customerId);
    await photos.removeAll(customerId);
    // Otherwise the log next to the database still has the old pages.
    db.$client.pragma('wal_checkpoint(TRUNCATE)');
    return { ok: true };
  });
}

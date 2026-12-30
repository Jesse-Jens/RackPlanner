import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Services } from '../app.ts';
import { deleteCustomer, listCustomers } from '../db/customers.ts';
import { parse, sendError } from '../http.ts';

const read = { config: { access: 'read' } } as const;
const admin = { config: { access: 'admin' } } as const;

export function customerRoutes(app: FastifyInstance, { db, events }: Services): void {
  app.get('/customers', read, () => listCustomers(db));

  app.delete<{ Params: { customerId: string } }>('/customers/:customerId', admin, (request, reply) => {
    const { customerId } = request.params;
    const customer = listCustomers(db).find((c) => c.id === customerId);
    if (!customer) return sendError(reply, 404, 'not_found');
    // Typing the name prevents removing the wrong one.
    const body = parse(z.strictObject({ name: z.literal(customer.name) }), request, reply);
    if (!body) return reply;
    deleteCustomer(db, customerId, request.user);
    events.emit('changed', customerId);
    return reply.send({ ok: true });
  });
}

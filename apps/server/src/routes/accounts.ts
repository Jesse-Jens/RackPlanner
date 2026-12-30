import { zCreateUser, zUpdateUser } from '@rackplanner/schema';
import type { FastifyInstance } from 'fastify';
import { generateSecret } from 'otplib';
import type { Services } from '../app.ts';
import type { AccountError } from '../auth/accounts.ts';
import { readAudit, writeAudit } from '../db/audit.ts';
import { parse, sendError } from '../http.ts';

const STATUS: Record<AccountError, number> = {
  not_found: 404,
  email_taken: 409,
  last_admin: 409,
  unknown_customer: 422,
};
const admin = { config: { access: 'admin' } } as const;

/** Accounts and the audit log. Administrators only. */
export function accountRoutes(app: FastifyInstance, { config, db, accounts }: Services): void {
  app.get('/users', admin, () => accounts.list());

  app.post('/users', admin, (request, reply) => {
    const body = parse(zCreateUser, request, reply);
    if (!body) return reply;
    const result = accounts.create(body, request.user);
    return result.ok ? reply.send(result) : sendError(reply, STATUS[result.error], result.error);
  });

  app.patch<{ Params: { id: string } }>('/users/:id', admin, (request, reply) => {
    const body = parse(zUpdateUser, request, reply);
    if (!body) return reply;
    const result = accounts.update(request.params.id, body, request.user);
    return result.ok ? reply.send(result) : sendError(reply, STATUS[result.error], result.error);
  });

  /** A link with which someone sets up a local account, or starts over after losing a device. */
  app.post<{ Params: { id: string } }>('/users/:id/invite', admin, (request, reply) => {
    const user = accounts.byId(request.params.id);
    if (!user || user.disabledAt || config.authMode !== 'local') return sendError(reply, 404, 'not_found');
    const token = accounts.invite(user.id, generateSecret());
    writeAudit(db, request.user, { action: 'invite', objectType: 'user', objectId: user.id });
    const base = config.publicUrls[user.role === 'customer' ? 'customer' : 'staff'];
    // Behind the #, so the token does not end up in the logs of a proxy.
    return reply.send({ url: `${base?.replace(/\/$/, '')}/setup#${token}` });
  });

  app.get<{ Querystring: { customerId?: string; before?: string } }>('/audit', admin, (request) => {
    const { customerId, before } = request.query;
    return readAudit(db, { ...(customerId && { customerId }), ...(before && { before }) });
  });
}

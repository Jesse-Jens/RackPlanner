import type { Entrance } from '@rackplanner/schema';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Services } from '../app.ts';
import { onLoopback, type SessionCookies } from '../auth/authenticate.ts';
import { parse, sendError } from '../http.ts';

/** Signing in as a demo customer without a password. Only registered in development mode. */
export function developmentRoutes(
  app: FastifyInstance,
  { accounts, config }: Services,
  entrance: Entrance,
  cookies: SessionCookies,
): void {
  if (config.mode !== 'development' || entrance !== 'customer') return;
  app.get('/dev/accounts', { config: { access: 'public' } }, (request, reply) => {
    if (!onLoopback(request)) return sendError(reply, 404, 'not_found');
    return accounts
      .list()
      .filter((u) => u.role === 'customer' && !u.disabled)
      .map(({ name, email }) => ({ name, email }));
  });
  app.post('/dev/sign-in', { config: { access: 'public' } }, (request, reply) => {
    if (!onLoopback(request)) return sendError(reply, 404, 'not_found');
    const body = parse(z.strictObject({ email: z.email() }), request, reply);
    if (!body) return reply;
    const user = accounts.findActive(body.email, entrance);
    if (!user) return sendError(reply, 404, 'not_found');
    cookies.start(reply, user, 'development');
    return reply.send({ ok: true });
  });
}

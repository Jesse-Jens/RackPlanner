import { existsSync } from 'node:fs';
import { join } from 'node:path';
import fastifyStatic from '@fastify/static';
import {
  type AppInfo,
  type SessionUser,
  zMoveDeviceRequest,
  zPlaceDeviceRequest,
  zRemoveDeviceRequest,
} from '@rackplanner/schema';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import type { z } from 'zod';
import type { Authenticate } from './auth.ts';
import type { Config } from './config.ts';
import type { Db } from './db/client.ts';
import { DrawingStore, listCustomers, type Rejection } from './db/drawing-store.ts';
import { listModels } from './db/library.ts';

declare module 'fastify' {
  interface FastifyRequest {
    user: SessionUser;
  }
}

const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  // React sets element styles through the DOM, which CSP does not restrict; no 'unsafe-inline' needed.
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const STATUS = { not_found: 404, conflict: 409, has_cables: 409, not_placeable: 422 } as const;

const WRITERS: ReadonlySet<SessionUser['role']> = new Set(['admin', 'technician']);

function sendRejection(reply: FastifyReply, rejection: Rejection) {
  const { ok: _, ...body } = rejection as Rejection & { ok?: false };
  return reply.code(STATUS[rejection.error]).send(body);
}

export interface AppOptions {
  config: Pick<Config, 'appName' | 'sourceUrl' | 'webDir'>;
  db: Db;
  authenticate: Authenticate;
  logger?: boolean;
}

export async function buildApp({
  config,
  db,
  authenticate,
  logger = false,
}: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger, bodyLimit: 256 * 1024 });

  app.addHook('onSend', async (_request, reply) => {
    reply.headers({
      'content-security-policy': CSP,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'cross-origin-opener-policy': 'same-origin',
      'cross-origin-resource-policy': 'same-origin',
    });
  });

  app.setErrorHandler((error, request, reply) => {
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) request.log.error(error);
    // Internal messages can contain data from the database, so they stay in the log.
    return reply.code(status).send({ error: status >= 500 ? 'internal' : 'bad_request' });
  });

  app.get('/healthz', () => {
    db.$client.prepare('select 1').get();
    return { status: 'ok' };
  });

  await app.register(
    async (api) => {
      api.decorateRequest('user');
      api.addHook('onRequest', async (request, reply) => {
        const user = await authenticate(request);
        if (!user) return reply.code(401).send({ error: 'unauthorized' });
        request.user = user;
        // Customers get their own read-only endpoints; nothing here is meant for them.
        if (user.role === 'customer') return reply.code(404).send({ error: 'not_found' });
        const reads = request.method === 'GET' || request.method === 'HEAD';
        if (!reads && !WRITERS.has(user.role)) return reply.code(403).send({ error: 'forbidden' });
      });
      api.addHook('onSend', async (_request, reply) => {
        reply.header('cache-control', 'no-store');
      });
      api.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: 'not_found' }));

      api.get(
        '/info',
        (request): AppInfo => ({ appName: config.appName, sourceUrl: config.sourceUrl, user: request.user }),
      );
      api.get('/models', () => listModels(db));
      api.get('/customers', () => listCustomers(db));

      type Params = { customerId: string; drawingId: string; id: string };
      const drawing = '/customers/:customerId/drawings/:drawingId';

      /** Validates the body and opens the store, so no handler can touch data without a customer. */
      const mutation =
        <S extends z.ZodType>(
          schema: S,
          run: (
            store: DrawingStore,
            id: string,
            body: z.output<S>,
          ) => { ok: true } | ({ ok: false } & Rejection),
        ) =>
        async (request: { params: unknown; body: unknown; user: SessionUser }, reply: FastifyReply) => {
          const { customerId, drawingId, id } = request.params as Params;
          const body = schema.safeParse(request.body);
          if (!body.success) {
            const fields = body.error.issues.map((i) => i.path.join('.'));
            return reply.code(400).send({ error: 'invalid', fields });
          }
          const store = DrawingStore.open(db, customerId, drawingId, request.user);
          if (!store) return sendRejection(reply, { error: 'not_found' });
          const result = run(store, id, body.data);
          return result.ok ? result : sendRejection(reply, result);
        };

      api.get<{ Params: Params }>(drawing, (request, reply) => {
        const { customerId, drawingId } = request.params;
        const store = DrawingStore.open(db, customerId, drawingId, request.user);
        return store ? store.dossier() : sendRejection(reply, { error: 'not_found' });
      });
      api.post(
        `${drawing}/racks/:id/devices`,
        mutation(zPlaceDeviceRequest, (store, rackId, body) => store.placeDevice(rackId, body)),
      );
      api.patch(
        `${drawing}/devices/:id`,
        mutation(zMoveDeviceRequest, (store, deviceId, body) => store.moveDevice(deviceId, body)),
      );
      api.delete(
        `${drawing}/devices/:id`,
        mutation(zRemoveDeviceRequest, (store, deviceId, body) => store.removeDevice(deviceId, body)),
      );
    },
    { prefix: '/api' },
  );

  if (existsSync(join(config.webDir, 'index.html'))) {
    await app.register(fastifyStatic, { root: config.webDir });
    app.setNotFoundHandler((request, reply) =>
      request.method === 'GET' && !request.url.startsWith('/api/')
        ? reply.sendFile('index.html')
        : reply.code(404).send({ error: 'not_found' }),
    );
  } else {
    app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: 'not_found' }));
  }
  return app;
}

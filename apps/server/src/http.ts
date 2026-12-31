import { existsSync } from 'node:fs';
import { join } from 'node:path';
import fastifyCookie from '@fastify/cookie';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import type { Entrance, Role, SessionUser } from '@rackplanner/schema';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import type { z } from 'zod';
import type { Authenticate } from './auth/authenticate.ts';
import type { Config } from './config.ts';

/** Who may use a route. Every API route has to say so; see the onRoute hook. */
export type AccessLevel = 'public' | 'signed-in' | 'read' | 'write' | 'admin' | 'customer';

declare module 'fastify' {
  interface FastifyContextConfig {
    access?: AccessLevel;
  }
  interface FastifyRequest {
    user: SessionUser;
  }
}

const ROLES_FOR: Record<Exclude<AccessLevel, 'public' | 'signed-in'>, readonly Role[]> = {
  read: ['admin', 'technician', 'reader'],
  write: ['admin', 'technician'],
  admin: ['admin'],
  customer: ['customer'],
};

const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  // React sets element styles through the DOM, which CSP does not restrict; no 'unsafe-inline' needed.
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export function sendError(reply: FastifyReply, status: number, error: string, more: object = {}) {
  return reply.code(status).send({ error, ...more });
}

/** The validated body, or undefined after answering with 400. Never repeats the values that were sent. */
export function parse<S extends z.ZodType>(
  schema: S,
  request: FastifyRequest,
  reply: FastifyReply,
): z.output<S> | undefined {
  const result = schema.safeParse(request.body);
  if (result.success) return result.data;
  const fields = [...new Set(result.error.issues.map((i) => i.path.join('.')))].slice(0, 20);
  sendError(reply, 400, 'invalid', { fields });
  return undefined;
}

/**
 * Browsers say where a request comes from. A change is only accepted from our own pages; together
 * with SameSite cookies this stops forged requests from other sites.
 */
function fromOwnPage(request: FastifyRequest): boolean {
  const { origin, host } = request.headers;
  if (origin) {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  return request.headers['sec-fetch-site'] === 'same-origin';
}

export interface ServerOptions {
  config: Pick<Config, 'webDir' | 'trustProxy' | 'publicUrls'>;
  entrance: Entrance;
  authenticate: Authenticate;
  healthy: () => boolean;
  logger?: boolean;
  /** Registers everything below /api. */
  api: (app: FastifyInstance) => Promise<void>;
}

/** One listener with all protection that does not depend on what the routes do. */
export async function createServer(options: ServerOptions): Promise<FastifyInstance> {
  const { config, entrance, authenticate, healthy, logger = false, api } = options;
  const publicUrl = config.publicUrls[entrance];
  const ownHost = publicUrl ? new URL(publicUrl).host : null;
  const app = Fastify({
    logger: logger && { redact: ['req.headers.cookie', 'req.headers["cf-access-jwt-assertion"]'] },
    bodyLimit: 256 * 1024,
    // Only the proxy in the same private network is believed about the address of the visitor.
    trustProxy: config.trustProxy ? ['loopback', 'uniquelocal'] : false,
  });

  app.addHook('onSend', async (_request, reply) => {
    reply.headers({
      'content-security-policy': CSP,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'cross-origin-opener-policy': 'same-origin',
      'cross-origin-resource-policy': 'same-origin',
      'permissions-policy': 'camera=(self), microphone=(), geolocation=(), payment=()',
      ...(publicUrl?.startsWith('https:') && { 'strict-transport-security': 'max-age=31536000' }),
    });
  });

  app.setErrorHandler((error, request, reply) => {
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) request.log.error(error);
    if (status === 429) return sendError(reply, 429, 'too_many_requests');
    // Internal messages can contain data from the database, so they stay in the log.
    return sendError(reply, status, status >= 500 ? 'internal' : 'bad_request');
  });

  app.get('/healthz', { config: { access: 'public' }, logLevel: 'warn' }, (_request, reply) =>
    healthy() ? { status: 'ok' } : reply.code(503).send({ status: 'unavailable' }),
  );

  // A host name that was pointed at the wrong port must not open the other entrance.
  app.addHook('onRequest', async (request, reply) => {
    if (ownHost && request.url !== '/healthz' && request.headers.host !== ownHost) {
      return sendError(reply, 404, 'not_found');
    }
  });

  await app.register(fastifyCookie);
  await app.register(fastifyRateLimit, { max: 1200, timeWindow: '1 minute' });

  await app.register(
    async (scope) => {
      scope.decorateRequest('user');
      scope.addHook('onRoute', (route) => {
        if (!route.config?.access) throw new Error(`Route ${route.url} does not say who may use it`);
      });
      scope.addHook('onRequest', async (request, reply) => {
        // What is not here is not here for anybody, whether they are signed in or not.
        if (request.is404) return;
        const { access } = request.routeOptions.config;
        const reads = request.method === 'GET' || request.method === 'HEAD';
        if (!reads && !fromOwnPage(request)) return sendError(reply, 403, 'forbidden');
        if (access === 'public') return;
        const user = await authenticate(request);
        if (!user) return sendError(reply, 401, 'unauthorized');
        request.user = user;
        if (access === 'signed-in') return;
        if (!access || (user.role === 'customer') !== (entrance === 'customer')) {
          return sendError(reply, 404, 'not_found');
        }
        if (!ROLES_FOR[access].includes(user.role)) return sendError(reply, 403, 'forbidden');
      });
      scope.addHook('onSend', async (_request, reply) => {
        if (!reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store');
      });
      scope.setNotFoundHandler((_request, reply) => sendError(reply, 404, 'not_found'));
      await api(scope);
    },
    { prefix: '/api' },
  );

  const page = entrance === 'staff' ? 'index.html' : 'customer.html';
  if (existsSync(join(config.webDir, page))) {
    const other = entrance === 'staff' ? '/customer.html' : '/index.html';
    await app.register(fastifyStatic, { root: config.webDir, index: page, allowedPath: (p) => p !== other });
    app.setNotFoundHandler((request, reply) =>
      request.method === 'GET' && !request.url.startsWith('/api/')
        ? reply.sendFile(page)
        : sendError(reply, 404, 'not_found'),
    );
  } else {
    app.setNotFoundHandler((_request, reply) => sendError(reply, 404, 'not_found'));
  }
  return app;
}

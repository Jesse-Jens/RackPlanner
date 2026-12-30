import type { SessionUser } from '@rackplanner/schema';
import type { FastifyRequest } from 'fastify';
import type { Config } from './config.ts';

/** Decides who is making a request, or null when nobody is signed in. */
export type Authenticate = (request: FastifyRequest) => SessionUser | null | Promise<SessionUser | null>;

const DEV_USER: SessionUser = { id: 'dev-user', name: 'Testgebruiker', role: 'admin' };
const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

/**
 * Real sign-in (Cloudflare Access and local accounts) is not built yet. Until then the only user is
 * a fixed one, which exists in development mode on the loopback address and nowhere else.
 */
export function createAuthenticator(config: Pick<Config, 'mode' | 'host'>): Authenticate {
  if (config.mode !== 'development') {
    throw new Error('Refusing to start: no sign-in method is available outside development mode yet.');
  }
  if (!LOOPBACK.has(config.host)) {
    throw new Error('Refusing to start: the development user is only available on the loopback address.');
  }
  // A page on another site can resolve its own name to 127.0.0.1, so the Host header has to match too.
  return (request) => (LOOPBACK.has(request.hostname) ? DEV_USER : null);
}

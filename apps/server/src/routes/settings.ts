import { LOGO_MAX_BYTES, zSettings } from '@rackplanner/schema';
import type { FastifyInstance } from 'fastify';
import type { Services } from '../app.ts';
import { readLogo, removeLogo, saveLogo } from '../db/brand.ts';
import { saveSettings } from '../db/settings.ts';
import { parse, sendError } from '../http.ts';

/** For both entrances, and before signing in: the page to sign in has the logo too. */
export function logoRoute(app: FastifyInstance, { db }: Services): void {
  app.get('/logo', { config: { access: 'public' } }, (_request, reply) => {
    const found = readLogo(db);
    if (!found) return sendError(reply, 404, 'not_found');
    // The page asks for it with the hash in the address, so a new logo has a new address.
    return reply
      .header('cache-control', 'public, max-age=31536000, immutable')
      .type('image/png')
      .send(found.png);
  });
}

export function settingsRoutes(app: FastifyInstance, { db }: Services): void {
  /** Reading them comes with the session. */
  app.put('/settings', { config: { access: 'admin' } }, (request, reply) => {
    const body = parse(zSettings, request, reply);
    return body ? saveSettings(db, body, request.user) : reply;
  });

  app.put('/logo', { config: { access: 'admin' }, bodyLimit: LOGO_MAX_BYTES }, async (request, reply) => {
    if (!Buffer.isBuffer(request.body)) return sendError(reply, 400, 'invalid');
    if (!(await saveLogo(db, request.body, request.user))) return sendError(reply, 422, 'not_a_photo');
    return { ok: true };
  });

  app.delete('/logo', { config: { access: 'admin' } }, (request) => {
    removeLogo(db, request.user);
    return { ok: true };
  });
}

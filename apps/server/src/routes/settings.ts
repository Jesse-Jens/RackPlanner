import { zSettings } from '@rackplanner/schema';
import type { FastifyInstance } from 'fastify';
import type { Services } from '../app.ts';
import { saveSettings } from '../db/settings.ts';
import { parse } from '../http.ts';

export function settingsRoutes(app: FastifyInstance, { db }: Services): void {
  /** Reading them comes with the session. */
  app.put('/settings', { config: { access: 'admin' } }, (request, reply) => {
    const body = parse(zSettings, request, reply);
    return body ? saveSettings(db, body, request.user) : reply;
  });
}

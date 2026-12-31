import type { FastifyInstance } from 'fastify';
import type { Services } from '../app.ts';
import { writeAudit } from '../db/audit.ts';
import { sendError } from '../http.ts';

/**
 * Making and listing only. A backup holds everything of everybody, so it does not go through the browser;
 * taking one away or putting it back is done on the server itself.
 */
export function backupRoutes(app: FastifyInstance, { db, backups }: Services): void {
  app.get('/backups', { config: { access: 'admin' } }, () => backups.status());

  app.post('/backups', { config: { access: 'admin' } }, async (request, reply) => {
    if (backups.busy) return sendError(reply, 409, 'busy');
    try {
      const made = await backups.make('manual');
      writeAudit(db, request.user, { action: 'backup', objectType: 'backup', objectId: made.name });
      return made;
    } catch (error) {
      request.log.error(error);
      return sendError(reply, 500, 'backup_failed');
    }
  });
}

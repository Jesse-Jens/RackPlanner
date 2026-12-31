import { parseChanges, zCommand } from '@rackplanner/schema';
import type { FastifyInstance } from 'fastify';
import type { Services } from '../app.ts';
import { DrawingStore } from '../db/drawing-store.ts';
import { parse, sendError } from '../http.ts';

type OfDrawing = { Params: { customerId: string; drawingId: string } };
/** Copying a full rack sends every port of every device. */
const COMMAND_LIMIT = 16 * 1024 * 1024;

export function drawingRoutes(app: FastifyInstance, { db, events }: Services): void {
  const drawing = '/customers/:customerId/drawings/:drawingId';

  app.get<OfDrawing>(drawing, { config: { access: 'read' } }, (request, reply) => {
    const { customerId, drawingId } = request.params;
    return DrawingStore.open(db, customerId, drawingId)?.dossier() ?? sendError(reply, 404, 'not_found');
  });

  /** Findings of the checks that somebody solved. What is still open follows from the drawing. */
  app.get<OfDrawing>(`${drawing}/solved`, { config: { access: 'read' } }, (request, reply) => {
    const { customerId, drawingId } = request.params;
    return DrawingStore.open(db, customerId, drawingId)?.solved() ?? sendError(reply, 404, 'not_found');
  });

  /** Every change to a drawing comes in here, so checking, logging and conflicts work the same for all. */
  app.post<OfDrawing>(
    `${drawing}/commands`,
    { config: { access: 'write' }, bodyLimit: COMMAND_LIMIT },
    (request, reply) => {
      const { customerId, drawingId } = request.params;
      const store = DrawingStore.open(db, customerId, drawingId);
      if (!store) return sendError(reply, 404, 'not_found');
      const command = parse(zCommand, request, reply);
      if (!command) return reply;
      const changes = parseChanges(command.changes);
      if (!changes) return sendError(reply, 400, 'invalid');
      const result = store.execute({ ...command, changes }, request.user);
      if (!result.ok) return reply.code(result.error === 'conflict' ? 409 : 422).send(result);
      events.emit('changed', customerId);
      return reply.send(result);
    },
  );
}

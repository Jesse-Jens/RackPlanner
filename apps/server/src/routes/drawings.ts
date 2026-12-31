import { parseChanges, zCarryOut, zCommand, zCreateDesign, zUpdateDrawing } from '@rackplanner/schema';
import type { FastifyInstance } from 'fastify';
import type { Services } from '../app.ts';
import { carryOut, createDesign, designContext, updateDrawing } from '../db/designs.ts';
import { DrawingStore } from '../db/drawing-store.ts';
import { parse, sendError } from '../http.ts';

type OfCustomer = { Params: { customerId: string } };
type OfDrawing = { Params: { customerId: string; drawingId: string } };
const STATUS = { not_found: 404, not_a_design: 409, changed: 409, base_changed: 409 } as const;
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
      if (!result.ok) return reply.code(result.error === 'invalid' ? 422 : 409).send(result);
      events.emit('changed', customerId);
      return reply.send(result);
    },
  );

  /** A design is always a copy of the current drawing, also when that is still empty. */
  app.post<OfCustomer>(
    '/customers/:customerId/drawings',
    { config: { access: 'write' } },
    (request, reply) => {
      const body = parse(zCreateDesign, request, reply);
      if (!body) return reply;
      const result = createDesign(db, request.params.customerId, body.name, request.user);
      return result.ok ? reply.send(result) : sendError(reply, STATUS[result.error], result.error);
    },
  );

  app.patch<OfDrawing>(drawing, { config: { access: 'write' } }, (request, reply) => {
    const { customerId, drawingId } = request.params;
    if (!DrawingStore.open(db, customerId, drawingId)) return sendError(reply, 404, 'not_found');
    const body = parse(zUpdateDrawing, request, reply);
    if (!body) return reply;
    const result = updateDrawing(db, customerId, drawingId, body, request.user);
    if (!result.ok) return sendError(reply, STATUS[result.error], result.error);
    events.emit('changed', customerId);
    return reply.send(result);
  });

  app.get<OfDrawing>(`${drawing}/context`, { config: { access: 'read' } }, (request, reply) => {
    const { customerId, drawingId } = request.params;
    const result = designContext(db, customerId, drawingId);
    return result.ok ? reply.send(result) : sendError(reply, STATUS[result.error], result.error);
  });

  app.post<OfDrawing>(`${drawing}/carry-out`, { config: { access: 'write' } }, (request, reply) => {
    const { customerId, drawingId } = request.params;
    if (!DrawingStore.open(db, customerId, drawingId)) return sendError(reply, 404, 'not_found');
    const body = parse(zCarryOut, request, reply);
    if (!body) return reply;
    const result = carryOut(db, customerId, drawingId, body, request.user);
    if (!result.ok) return sendError(reply, STATUS[result.error], result.error);
    events.emit('changed', customerId);
    return reply.send(result);
  });
}

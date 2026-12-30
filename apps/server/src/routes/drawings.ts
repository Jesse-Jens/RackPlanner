import { zMoveDeviceRequest, zPlaceDeviceRequest, zRemoveDeviceRequest } from '@rackplanner/schema';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import type { Services } from '../app.ts';
import { DrawingStore, type Rejection } from '../db/drawing-store.ts';
import { parse, sendError } from '../http.ts';

const read = { config: { access: 'read' } } as const;
const write = { config: { access: 'write' } } as const;
const STATUS = { not_found: 404, conflict: 409, has_cables: 409, not_placeable: 422 } as const;

type Params = { customerId: string; drawingId: string; id: string };

function sendRejection(reply: FastifyReply, rejection: Rejection) {
  const { ok: _, ...body } = rejection as Rejection & { ok?: false };
  return reply.code(STATUS[rejection.error]).send(body);
}

export function drawingRoutes(app: FastifyInstance, { db }: Services): void {
  const drawing = '/customers/:customerId/drawings/:drawingId';

  /** Validates the body and opens the store, so no handler can touch data without a customer. */
  const mutation =
    <S extends z.ZodType>(
      schema: S,
      run: (store: DrawingStore, id: string, body: z.output<S>) => { ok: true } | ({ ok: false } & Rejection),
    ) =>
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { customerId, drawingId, id } = request.params as Params;
      const body = parse(schema, request, reply);
      if (body === undefined) return reply;
      const store = DrawingStore.open(db, customerId, drawingId, request.user);
      if (!store) return sendError(reply, 404, 'not_found');
      const result = run(store, id, body);
      return result.ok ? result : sendRejection(reply, result);
    };

  app.get<{ Params: Params }>(drawing, read, (request, reply) => {
    const { customerId, drawingId } = request.params;
    const store = DrawingStore.open(db, customerId, drawingId, request.user);
    return store ? store.dossier() : sendError(reply, 404, 'not_found');
  });
  app.post(
    `${drawing}/racks/:id/devices`,
    write,
    mutation(zPlaceDeviceRequest, (store, rackId, body) => store.placeDevice(rackId, body)),
  );
  app.patch(
    `${drawing}/devices/:id`,
    write,
    mutation(zMoveDeviceRequest, (store, deviceId, body) => store.moveDevice(deviceId, body)),
  );
  app.delete(
    `${drawing}/devices/:id`,
    write,
    mutation(zRemoveDeviceRequest, (store, deviceId, body) => store.removeDevice(deviceId, body)),
  );
}

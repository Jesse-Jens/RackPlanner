import { zModelChange, zModelInput } from '@rackplanner/schema';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Services } from '../app.ts';
import {
  createModel,
  deleteModel,
  findModel,
  listModels,
  listModules,
  type ModelResult,
  updateModel,
} from '../db/library.ts';
import { parse, sendError } from '../http.ts';

const read = { config: { access: 'read' } } as const;
const write = { config: { access: 'write' } } as const;
const STATUS = { not_found: 404, conflict: 409, built_in: 409, in_use: 409 } as const;
type OfModel = { Params: { modelId: string } };

/** The library is shared by all customers and says nothing about any of them. */
export function libraryRoutes(app: FastifyInstance, { db }: Services): void {
  app.get('/models', read, (_request, reply) =>
    reply.type('application/json; charset=utf-8').send(listModels(db)),
  );

  app.get<OfModel>(
    '/models/:modelId',
    read,
    (request, reply) => findModel(db, request.params.modelId) ?? sendError(reply, 404, 'not_found'),
  );

  app.post('/models', write, (request, reply) => {
    const body = parse(zModelInput, request, reply);
    return body ? reply.send(createModel(db, body, request.user)) : reply;
  });

  const send = (reply: Parameters<typeof sendError>[0], result: ModelResult) =>
    result.ok ? reply.send(result.model) : sendError(reply, STATUS[result.error], result.error);

  app.put<OfModel>('/models/:modelId', write, (request, reply) => {
    const body = parse(zModelChange, request, reply);
    return body ? send(reply, updateModel(db, request.params.modelId, body, request.user)) : reply;
  });

  app.delete<OfModel>('/models/:modelId', write, (request, reply) =>
    send(reply, deleteModel(db, request.params.modelId, request.user)),
  );

  /** Modules that suit a device: those of its own vendor and the general ones. */
  app.get('/modules', read, (request, reply) => {
    const query = z.object({ vendor: z.string().max(80).optional() }).safeParse(request.query);
    return query.success ? listModules(db, query.data.vendor) : sendError(reply, 400, 'invalid');
  });
}

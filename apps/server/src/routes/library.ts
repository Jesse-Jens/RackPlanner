import type { FastifyInstance } from 'fastify';
import type { Services } from '../app.ts';
import { listModels } from '../db/library.ts';

const read = { config: { access: 'read' } } as const;

export function libraryRoutes(app: FastifyInstance, { db }: Services): void {
  app.get('/models', read, () => listModels(db));
}

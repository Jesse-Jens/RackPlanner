import { createReadStream } from 'node:fs';
import { FACES, PHOTO_MAX_BYTES, PHOTO_SIZES, PHOTO_TYPES, zId, zUpdatePhoto } from '@rackplanner/schema';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { Services } from '../app.ts';
import { parse, sendError } from '../http.ts';

const read = { config: { access: 'read' } } as const;
const write = { config: { access: 'write' } } as const;
const STATUS = { not_found: 404, not_a_photo: 422, too_many: 409 } as const;
type OfCustomer = { Params: { customerId: string } };
type OfPhoto = { Params: { customerId: string; photoId: string } };
export type PhotoFile = { Params: { customerId: string; photoId: string; size: string } };

const zAbout = z.strictObject({
  rackId: zId,
  side: z.enum(FACES),
  takenAt: z.iso.datetime({ offset: true }).optional(),
});

/** Photos only leave through here: there is no address at which the files themselves can be found. */
export function sendPhoto({ photos }: Services, params: PhotoFile['Params'], reply: FastifyReply) {
  const size = PHOTO_SIZES.find((s) => s === params.size);
  const path = size && photos.file(params.customerId, params.photoId, size);
  if (!path) return sendError(reply, 404, 'not_found');
  return reply.type('image/jpeg').send(createReadStream(path));
}

export function photoRoutes(app: FastifyInstance, services: Services): void {
  const { photos, events } = services;
  const all = '/customers/:customerId/photos';
  app.addContentTypeParser([...PHOTO_TYPES], { parseAs: 'buffer' }, (_request, body, done) =>
    done(null, body),
  );

  app.get<OfCustomer>(all, read, (request) => photos.list(request.params.customerId));

  app.get<PhotoFile>(`${all}/:photoId/:size`, read, (request, reply) =>
    sendPhoto(services, request.params, reply),
  );

  app.post<OfCustomer>(all, { ...write, bodyLimit: PHOTO_MAX_BYTES }, async (request, reply) => {
    const { customerId } = request.params;
    const about = zAbout.safeParse(request.query);
    if (!about.success || !Buffer.isBuffer(request.body)) return sendError(reply, 400, 'invalid');
    const { rackId, side, takenAt } = about.data;
    // A phone with the wrong date must not put a photo in the future.
    const at = new Date(Math.min(Date.now(), takenAt ? Date.parse(takenAt) : Date.now())).toISOString();
    const result = await photos.add(customerId, { rackId, side, takenAt: at }, request.body, request.user);
    if (!result.ok) return sendError(reply, STATUS[result.error], result.error);
    events.emit('changed', customerId);
    return result.photo;
  });

  app.patch<OfPhoto>(`${all}/:photoId`, write, (request, reply) => {
    const { customerId, photoId } = request.params;
    const body = parse(zUpdatePhoto, request, reply);
    if (!body) return reply;
    if (!photos.update(customerId, photoId, body, request.user)) return sendError(reply, 404, 'not_found');
    events.emit('changed', customerId);
    return reply.send({ ok: true });
  });

  app.delete<OfPhoto>(`${all}/:photoId`, write, async (request, reply) => {
    const { customerId, photoId } = request.params;
    if (!(await photos.remove(customerId, photoId, request.user))) return sendError(reply, 404, 'not_found');
    events.emit('changed', customerId);
    return { ok: true };
  });
}

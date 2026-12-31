import { PassThrough } from 'node:stream';
import { dossierFromView, indexNetwork, type ViewNews, type ViewReply } from '@rackplanner/core';
import type { Entrance } from '@rackplanner/schema';
import { translator } from '@rackplanner/text';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Services } from '../app.ts';
import { mayEnter } from '../auth/accounts.ts';
import type { Authenticate } from '../auth/authenticate.ts';
import { writeAudit } from '../db/audit.ts';
import { appNameOf, logoForPaper } from '../db/brand.ts';
import { current, findRack } from '../db/designs.ts';
import { documentationPdf } from '../export/documents.ts';
import { type AccessLevel, sendError } from '../http.ts';
import { EXPORT_LIMIT, exportQuery, sendFile } from './exports.ts';
import { type PhotoFile, sendPhoto } from './photos.ts';

const HEARTBEAT_MS = 25_000;
/** Changes come in groups; one message for all of them is enough. */
const GATHER_MS = 300;
/** Enough for a wall full of screens, and an end to a page that keeps opening new ones. */
const PER_PERSON = 20;

type OfView = { Params: { customerId: string; drawingId?: string } };

/**
 * What customers see. Reading only: there is nothing in here that changes anything. Staff get the same
 * routes for "view as customer", with the same contents.
 */
export function viewRoutes(
  app: FastifyInstance,
  services: Services,
  options: { entrance: Entrance; authenticate: Authenticate; heartbeatMs?: number },
): void {
  const { accounts, config: settings, db, events, views } = services;
  const { entrance, authenticate, heartbeatMs = HEARTBEAT_MS } = options;
  const access: AccessLevel = entrance === 'customer' ? 'customer' : 'read';
  const config = { config: { access } };
  const mayOpen = (userId: string, customerId: string) =>
    entrance === 'staff' || accounts.mayOpen(userId, customerId);
  /** Undefined after answering with 404, the same for whatever does not exist and what is not theirs. */
  const find = (request: FastifyRequest<OfView>, reply: FastifyReply) => {
    const { customerId, drawingId: designId = null } = request.params;
    const view = mayOpen(request.user.id, customerId) ? views.read(customerId, designId) : null;
    if (view) return { customerId, designId, view };
    sendError(reply, 404, 'not_found');
    return undefined;
  };

  if (entrance === 'customer') {
    app.get('/view', config, (request) => views.list(accounts.customersOf(request.user.id)));
  }

  /** Where a QR code on a rack leads to, for whoever may see that rack. */
  app.get<{ Params: { rackId: string } }>('/racks/:rackId', config, (request, reply) => {
    const { rackId } = request.params;
    const found = findRack(db, rackId);
    if (!found || !mayOpen(request.user.id, found.customerId)) return sendError(reply, 404, 'not_found');
    // Customers never see ids other than those of the first records.
    return reply.send(entrance === 'staff' ? found : { customerId: found.customerId, rackId });
  });

  app.get<PhotoFile>('/view/:customerId/photos/:photoId/:size', config, (request, reply) => {
    const { customerId, photoId } = request.params;
    const view = mayOpen(request.user.id, customerId) ? views.read(customerId, null) : null;
    if (!view?.photoIds.has(photoId)) return sendError(reply, 404, 'not_found');
    return sendPhoto(services, request.params, reply);
  });

  const open = new Set<() => void>();
  const perPerson = new Map<string, number>();
  // Without this the server would wait for ever for the connections to end by themselves.
  app.addHook('preClose', async () => {
    for (const end of [...open]) end();
  });

  for (const path of ['/view/:customerId', '/view/:customerId/designs/:drawingId']) {
    app.get<OfView>(path, config, (request, reply) => {
      const found = find(request, reply);
      return found ? reply.type('application/json; charset=utf-8').send(found.view.json) : reply;
    });

    /** Made from the same contents as the page, so what is hidden there cannot be in here either. */
    app.get<OfView>(
      `${path}/documentation.pdf`,
      { config: { access, ...EXPORT_LIMIT } },
      async (request, reply) => {
        const found = find(request, reply);
        const query = found && exportQuery(request, reply);
        if (!found || !query) return reply;
        const { customerId, designId } = found;
        const view = JSON.parse(found.view.json) as ViewReply;
        if (!view.shows.allowPdf) return sendError(reply, 404, 'not_found');
        const now = designId ? views.read(customerId, null) : null;
        const { language } = query;
        const dossier = dossierFromView(view);
        writeAudit(db, request.user, {
          customerId,
          action: 'export',
          objectType: 'drawings',
          objectId: designId ?? current(db, customerId)?.id ?? customerId,
          after: { name: view.drawing.name, file: 'documentation.pdf' },
        });
        const pdf = await documentationPdf({
          net: indexNetwork(dossier),
          dossier,
          t: translator(language),
          language,
          shows: view.shows,
          appName: appNameOf(db, settings),
          logo: logoForPaper(db),
          current: now && dossierFromView(JSON.parse(now.json) as ViewReply),
        });
        return sendFile(reply, 'documentation.pdf', pdf);
      },
    );

    /** Says which version there is, at once and after every change. The page fetches it when it is behind. */
    app.get<OfView>(`${path}/live`, config, (request, reply) => {
      const found = find(request, reply);
      if (!found) return reply;
      const { customerId, designId } = found;
      const userId = request.user.id;
      const others = perPerson.get(userId) ?? 0;
      if (others >= PER_PERSON) return sendError(reply, 429, 'too_many_requests');
      perPerson.set(userId, others + 1);

      const stream = new PassThrough();
      let sent: string | null = null;
      let waiting: NodeJS.Timeout | undefined;
      const send = (news: ViewNews) => stream.write(`data: ${JSON.stringify(news)}\n\n`);
      /** Signing out, an expired token and a withdrawn account all end up here. */
      const allowed = async () => {
        const user = await authenticate(request);
        return user?.id === userId && mayEnter(user.role, entrance) && mayOpen(userId, customerId);
      };
      const check = async (heartbeat: boolean) => {
        if (!(await allowed().catch(() => false))) return end();
        if (stream.writableEnded) return;
        const version = views.read(customerId, designId)?.version ?? null;
        if (heartbeat || version !== sent) send({ version });
        sent = version;
        if (version === null) end();
      };
      const onChanged = (id: string) => {
        if (id !== customerId || waiting) return;
        waiting = setTimeout(() => {
          waiting = undefined;
          void check(false);
        }, GATHER_MS);
      };
      const onRevoked = (id: string) => {
        if (id === userId) void check(false);
      };
      const heartbeat = setInterval(() => void check(true), heartbeatMs);
      const end = () => {
        if (!open.delete(end)) return;
        clearInterval(heartbeat);
        clearTimeout(waiting);
        events.off('changed', onChanged);
        events.off('revoked', onRevoked);
        const left = (perPerson.get(userId) ?? 1) - 1;
        if (left > 0) perPerson.set(userId, left);
        else perPerson.delete(userId);
        stream.end();
      };
      open.add(end);
      events.on('changed', onChanged);
      events.on('revoked', onRevoked);
      reply.raw.on('close', end);

      sent = found.view.version;
      send({ version: sent });
      return reply
        .headers({ 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' })
        .type('text/event-stream')
        .send(stream);
    });
  }
}

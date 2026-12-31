import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { checkDossier, indexNetwork, judgeFindings, labelsFor } from '@rackplanner/core';
import { type Dossier, zExportQuery, zLabelRequest } from '@rackplanner/schema';
import { ALL_SHOWN, type Language, TABLE_NAMES, tableOf, translator } from '@rackplanner/text';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Services } from '../app.ts';
import { writeAudit } from '../db/audit.ts';
import { appNameOf, logoForPaper } from '../db/brand.ts';
import type { Imported } from '../db/customer-file.ts';
import { contents, current } from '../db/designs.ts';
import { DrawingStore } from '../db/drawing-store.ts';
import { readSettings } from '../db/settings.ts';
import { ArchiveError, readArchive, writeArchive } from '../export/archive.ts';
import { toCsv } from '../export/csv.ts';
import { documentationPdf, findingsPdf, type PrintSource, patchPdf } from '../export/documents.ts';
import { labelsPdf } from '../export/label-sheet.ts';
import { parse, sendError } from '../http.ts';

/** Making a file takes more work than anything else, so nobody may ask for too many at once. */
export const EXPORT_LIMIT = { rateLimit: { max: 60, timeWindow: '1 minute' } } as const;
const read = { config: { access: 'read', ...EXPORT_LIMIT } } as const;
const PDFS = ['documentation.pdf', 'patch.pdf', 'findings.pdf'] as const;
const FILES: ReadonlySet<string> = new Set([...PDFS, ...TABLE_NAMES.map((name) => `${name}.csv`)]);
/** A customer with a thousand photos fits. */
const ARCHIVE_LIMIT = 1024 * 1024 * 1024;

type OfCustomer = { Params: { customerId: string } };
type OfDrawing = { Params: { customerId: string; drawingId: string } };

/** Offers a file under a name without the name of the customer, which could be anything. */
export function sendFile(reply: FastifyReply, name: string, body: Buffer | string | NodeJS.ReadableStream) {
  const safe = name.replace(/[^A-Za-z0-9._-]+/g, '-');
  const type = { pdf: 'application/pdf', csv: 'text/csv; charset=utf-8', zip: 'application/zip' };
  return reply
    .header('content-disposition', `attachment; filename="${safe}"`)
    .type(type[safe.split('.').at(-1) as keyof typeof type] ?? 'application/octet-stream')
    .send(body);
}

/** "nl" unless the address says otherwise. Undefined after answering with 400. */
export function exportQuery(request: FastifyRequest, reply: FastifyReply) {
  const query = zExportQuery.safeParse(request.query);
  if (query.success) return query.data;
  sendError(reply, 400, 'invalid');
  return undefined;
}

export function exportRoutes(app: FastifyInstance, services: Services): void {
  const { db, config, photos } = services;
  const drawingPath = '/customers/:customerId/drawings/:drawingId';

  /** Undefined after answering with 404. */
  const open = (request: FastifyRequest<OfDrawing>, reply: FastifyReply): Dossier | undefined => {
    const { customerId, drawingId } = request.params;
    const dossier = DrawingStore.open(db, customerId, drawingId)?.dossier();
    if (!dossier) sendError(reply, 404, 'not_found');
    return dossier;
  };
  const source = (dossier: Dossier, language: Language): PrintSource => {
    const now = dossier.drawing.kind === 'design' ? current(db, dossier.customer.id) : undefined;
    return {
      net: indexNetwork(dossier),
      dossier,
      t: translator(language),
      language,
      shows: ALL_SHOWN,
      appName: appNameOf(db, config),
      logo: logoForPaper(db),
      current: now ? contents(db, now) : null,
    };
  };
  const log = (request: FastifyRequest, { drawing }: Dossier, file: string) =>
    writeAudit(db, request.user, {
      customerId: drawing.customerId,
      action: 'export',
      objectType: 'drawings',
      objectId: drawing.id,
      after: { name: drawing.name, file },
    });
  const named = ({ customer, drawing }: Dossier, file: string) =>
    [customer.shortCode, drawing.kind === 'design' ? drawing.name : '', file].filter(Boolean).join('-');

  app.get<{ Params: OfDrawing['Params'] & { file: string } }>(
    `${drawingPath}/export/:file`,
    read,
    async (request, reply) => {
      const { file } = request.params;
      const dossier = open(request, reply);
      if (!dossier) return reply;
      if (!FILES.has(file)) return sendError(reply, 404, 'not_found');
      const query = exportQuery(request, reply);
      if (!query) return reply;
      const { language, planned } = query;
      const from = source(dossier, language);
      log(request, dossier, file);
      const make = (): Promise<Buffer> | string => {
        switch (file) {
          case 'documentation.pdf':
            return documentationPdf(from);
          case 'patch.pdf':
            return patchPdf(from, planned);
          case 'findings.pdf': {
            const findings = checkDossier(from.net, dossier, readSettings(db));
            return findingsPdf(from, judgeFindings(findings, dossier));
          }
          default: {
            const name = TABLE_NAMES.find((n) => file === `${n}.csv`) as (typeof TABLE_NAMES)[number];
            return toCsv(tableOf(name, from, from.current), language);
          }
        }
      };
      return sendFile(reply, named(dossier, file), await make());
    },
  );

  app.post<OfDrawing>(`${drawingPath}/labels`, read, async (request, reply) => {
    const dossier = open(request, reply);
    if (!dossier) return reply;
    const body = parse(zLabelRequest, request, reply);
    if (!body) return reply;
    const net = indexNetwork(dossier);
    if (body.rackId && !net.racks.has(body.rackId)) return sendError(reply, 404, 'not_found');
    const labels = labelsFor(net, dossier, body);
    log(request, dossier, 'labels.pdf');
    const base = config.publicUrls[body.opensFor] ?? `${request.protocol}://${request.headers.host}`;
    const pdf = await labelsPdf({
      title: translator(body.language)('labels'),
      appName: appNameOf(db, config),
      labels,
      sheet: body.sheet,
      skip: body.skip,
      outlines: body.outlines,
      // No name of the customer in here, and whoever scans it still has to sign in.
      urlOf: (rackId) => new URL(`/r/${rackId}`, base).href,
    });
    return sendFile(reply, named(dossier, 'labels.pdf'), pdf);
  });

  app.get<OfCustomer>('/customers/:customerId/archive', read, (request, reply) => {
    const { customerId } = request.params;
    const archive = writeArchive(db, photos, customerId);
    if (!archive) return sendError(reply, 404, 'not_found');
    const file = `${archive.shortCode}-${new Date().toISOString().slice(0, 10)}.zip`;
    writeAudit(db, request.user, {
      customerId,
      action: 'export',
      objectType: 'customers',
      objectId: customerId,
      after: { file: 'archive.zip' },
    });
    return sendFile(reply, file, archive.stream);
  });

  // Straight to a file on disk: an archive can be larger than what fits in memory.
  app.addContentTypeParser('application/zip', (_request, payload, done) => done(null, payload));
  const folder = join(config.dataDir, 'incoming');
  const receive = async (request: FastifyRequest): Promise<Imported | ArchiveError> => {
    const path = join(folder, `${randomUUID()}.zip`);
    try {
      // Only one comes in at a time, so anything here was left by a server that stopped halfway.
      await rm(folder, { recursive: true, force: true });
      await mkdir(folder, { recursive: true });
      let size = 0;
      const limited = new Transform({
        transform(part: Buffer, _encoding, done) {
          size += part.length;
          done(size > ARCHIVE_LIMIT ? new ArchiveError('archive_invalid') : null, part);
        },
      });
      await pipeline(request.body as NodeJS.ReadableStream, limited, createWriteStream(path));
      return await readArchive(db, photos, path, request.user);
    } catch (error) {
      if (error instanceof ArchiveError) return error;
      throw error;
    } finally {
      await rm(path, { force: true });
    }
  };
  let busy = false;
  app.post(
    '/customers/import',
    { config: { access: 'write', ...EXPORT_LIMIT }, bodyLimit: ARCHIVE_LIMIT },
    async (request, reply) => {
      if (request.headers['content-type'] !== 'application/zip') return sendError(reply, 415, 'bad_request');
      if (busy) return sendError(reply, 409, 'busy');
      busy = true;
      try {
        const result = await receive(request);
        if (!(result instanceof ArchiveError)) return result;
        return sendError(reply, 422, result.reason, { file: result.file });
      } finally {
        busy = false;
      }
    },
  );
}

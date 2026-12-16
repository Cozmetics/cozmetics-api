import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { Repository } from '../db/repository.js';
import { AppConfig } from '../config.js';

const ALLOWED_EQUIP_CATEGORIES = new Set([
  'PET', 'WINGS', 'AURA', 'HEADWEAR', 'FACE', 'BACK', 'FISTS', 'BOOTS'
]);

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function registerPublicRoutes(fastify: FastifyInstance, repo: Repository, config: AppConfig) {
  let cachedCatalogGzip: { key: string; raw: Buffer; gzip: Buffer } | null = null;
  // Service health
  fastify.get('/api/health', async () => {
    return {
      status: 'ok',
      service: 'Cozmetics Publishing Service',
      version: '1.0.0',
      timestamp: Date.now(),
      revision: repo.getRevision(),
      publishedCount: repo.getPublishedCosmetics().length
    };
  });

  // Helper to format catalogue response
  const handleCatalogRequest = async (request: FastifyRequest, reply: FastifyReply) => {
    const revision = repo.getRevision();
    const etag = `W/"rev-${revision}"`;

    if (request.headers['if-none-match'] === etag) {
      return reply.status(304).send();
    }

    const host = request.headers.host || `localhost:${config.port}`;
    const proto = request.headers['x-forwarded-proto'] || (host.includes('localhost') ? 'http' : (config.isProduction ? 'https' : 'http'));
    const effectiveBaseUrl = (host.includes('localhost') || host.includes('127.0.0.1'))
      ? `${proto}://${host}`
      : config.baseUrl;

    const published = repo.getPublishedCosmetics();

    const cosmetics = published.map((item) => {
      const packageUrl = `${effectiveBaseUrl}/api/packages/${encodeURIComponent(item.id)}/${encodeURIComponent(item.version)}`;
      const thumbnailUrl = `${effectiveBaseUrl}/api/thumbnails/${encodeURIComponent(item.thumbnail_filename)}`;

      return {
        id: item.id,
        cosmetic_number: item.cosmetic_number,
        name: item.name,
        category: item.category,
        slot: item.slot,
        version: item.version,
        hash: item.hash,
        package_url: packageUrl,
        thumbnail_url: thumbnailUrl,
        description: item.description,
        author: item.author,
        transform: {
          translate_y: item.translate_y,
          translate_z: item.translate_z ?? 0.0,
          scale: item.scale,
          static_lighting: Boolean(item.static_lighting),
          floating: Boolean(item.floating)
        }
      };
    });

    reply.header('ETag', etag);
    reply.header('Cache-Control', 'public, max-age=15, stale-while-revalidate=60');
    reply.header('Vary', 'Accept-Encoding');

    const cacheKey = `${revision}:${effectiveBaseUrl}`;
    if (!cachedCatalogGzip || cachedCatalogGzip.key !== cacheKey) {
      const payloadBuf = Buffer.from(JSON.stringify({ revision, cosmetics }), 'utf8');
      cachedCatalogGzip = {
        key: cacheKey,
        raw: payloadBuf,
        gzip: zlib.gzipSync(payloadBuf, { level: 6 })
      };
    }

    reply.header('Content-Type', 'application/json; charset=utf-8');
    const acceptEncoding = String(request.headers['accept-encoding'] || '');
    if (acceptEncoding.includes('gzip')) {
      reply.header('Content-Encoding', 'gzip');
      return reply.send(cachedCatalogGzip.gzip);
    }
    return reply.send(cachedCatalogGzip.raw);
  };

  // Primary catalogue route
  fastify.get('/api/catalog', handleCatalogRequest);

  // Mod compatibility routes (so HttpCosmeticsClient and legacy config URLs work seamlessly)
  fastify.get('/mod/catalogue', handleCatalogRequest);
  fastify.get('/api/mod/catalogue', handleCatalogRequest);
  fastify.get('/api/v1/mod/catalogue', handleCatalogRequest);

  // Single item details
  fastify.get<{ Params: { id: string } }>('/api/catalog/:id', async (request, reply) => {
    const item = repo.getCosmeticById(request.params.id);
    if (!item || item.status !== 'published') {
      return reply.status(404).send({ error: 'Not Found', message: `Cosmetic '${request.params.id}' not found` });
    }

    const host = request.headers.host || `localhost:${config.port}`;
    const proto = request.headers['x-forwarded-proto'] || (host.includes('localhost') ? 'http' : (config.isProduction ? 'https' : 'http'));
    const effectiveBaseUrl = (host.includes('localhost') || host.includes('127.0.0.1'))
      ? `${proto}://${host}`
      : config.baseUrl;

    return reply.send({
      id: item.id,
      name: item.name,
      category: item.category,
      slot: item.slot,
      version: item.version,
      hash: item.hash,
      package_url: `${effectiveBaseUrl}/api/packages/${encodeURIComponent(item.id)}/${encodeURIComponent(item.version)}`,
      thumbnail_url: `${effectiveBaseUrl}/api/thumbnails/${encodeURIComponent(item.thumbnail_filename)}`,
      description: item.description,
      author: item.author,
      transform: {
        translate_y: item.translate_y,
        translate_z: item.translate_z ?? 0.0,
        scale: item.scale,
        static_lighting: Boolean(item.static_lighting),
        floating: Boolean(item.floating)
      }
    });
  });

  // Package download endpoint
  fastify.get<{ Params: { id: string; version: string } }>(
    '/api/packages/:id/:version',
    async (request, reply) => {
      const { id, version } = request.params;
      const item = repo.getCosmeticById(id);

      if (!item) {
        return reply.status(404).send({ error: 'Not Found', message: `Cosmetic '${id}' not found` });
      }

      if (item.version !== version) {
        return reply.status(404).send({
          error: 'Not Found',
          message: `Version '${version}' not found for cosmetic '${id}' (available: ${item.version})`
        });
      }

      const filePath = path.join(config.packagesDir, item.package_filename);
      if (!fs.existsSync(filePath)) {
        return reply.status(404).send({ error: 'Not Found', message: 'Package file not found on disk' });
      }

      const etag = `"${item.hash}"`;
      if (request.headers['if-none-match'] === etag) {
        return reply.status(304).send();
      }

      const stream = fs.createReadStream(filePath);
      reply.header('Content-Type', 'application/zip');
      reply.header('Content-Disposition', `attachment; filename="${path.basename(item.package_filename)}"`);
      reply.header('X-Package-SHA256', item.hash);
      reply.header('ETag', etag);
      reply.header('Cache-Control', 'public, max-age=31536000, immutable');

      return reply.send(stream);
    }
  );

  // Static thumbnail delivery
  fastify.get<{ Params: { filename: string } }>(
    '/api/thumbnails/:filename',
    async (request, reply) => {
      const filename = path.basename(request.params.filename); // Protect against path traversal

      // Security check
      if (filename.includes('..') || filename.includes('/') || filename.includes('\\')) {
        return reply.status(400).send({ error: 'Bad Request', message: 'Invalid thumbnail filename' });
      }

      const filePath = path.join(config.thumbnailsDir, filename);
      if (!fs.existsSync(filePath)) {
        return reply.status(404).send({ error: 'Not Found', message: 'Thumbnail not found' });
      }

      const ext = path.extname(filename).toLowerCase();
      const MIME_MAP: Record<string, string> = {
        '.png': 'image/png',
        '.apng': 'image/apng',
        '.webp': 'image/webp',
        '.gif': 'image/gif',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.bmp': 'image/bmp',
        '.tif': 'image/tiff',
        '.tiff': 'image/tiff'
      };
      const contentType = MIME_MAP[ext] || 'application/octet-stream';

      reply.header('Content-Type', contentType);
      reply.header('Cache-Control', 'no-cache');
      return reply.send(fs.createReadStream(filePath));
    }
  );

  // Mod account linking mock/stubs for non-blocking client compatibility
  const linkHandler = async () => {
    return {
      code: 'MC-FREE-DEMO',
      expiresInSeconds: 600,
      verificationUrl: '/link?code=MC-FREE-DEMO'
    };
  };
  fastify.post('/mod/link/code', linkHandler);
  fastify.post('/api/v1/mod/link/code', linkHandler);

  const statusHandler = async () => ({ status: 'CONFIRMED' });
  fastify.get('/mod/link/status', statusHandler);
  fastify.get('/api/v1/mod/link/status', statusHandler);

  // Single player equipped GET
  const getEquippedHandler = async (
    request: FastifyRequest<{ Params: { uuid: string } }>,
    reply: FastifyReply
  ) => {
    const uuid = request.params.uuid.trim().toLowerCase();
    if (!UUID_REGEX.test(uuid)) {
      return reply.status(400).send({ error: 'Bad Request', message: 'Invalid player UUID' });
    }
    reply.header('Cache-Control', 'public, max-age=10');
    return reply.send({ equipped: repo.getPlayerEquipped(uuid) });
  };
  fastify.get('/mod/players/:uuid/equipped', getEquippedHandler);
  fastify.get('/api/v1/mod/players/:uuid/equipped', getEquippedHandler);

  // Offline & online client sync: save equipped map with client-local token
  const putEquippedHandler = async (
    request: FastifyRequest<{
      Params: { uuid: string };
      Body: { username?: string; clientToken?: string; equipped?: Record<string, string> };
    }>,
    reply: FastifyReply
  ) => {
    const uuid = request.params.uuid.trim().toLowerCase();
    if (!UUID_REGEX.test(uuid)) {
      return reply.status(400).send({ error: 'Bad Request', message: 'Invalid player UUID' });
    }

    const body = request.body || {};
    const clientToken = typeof body.clientToken === 'string' ? body.clientToken.trim() : '';
    if (clientToken.length < 16 || clientToken.length > 128) {
      return reply.status(400).send({ error: 'Bad Request', message: 'Valid clientToken required' });
    }

    const sanitized: Record<string, string> = {};
    if (body.equipped && typeof body.equipped === 'object') {
      for (const [k, v] of Object.entries(body.equipped)) {
        const cat = String(k).toUpperCase();
        if (ALLOWED_EQUIP_CATEGORIES.has(cat) && typeof v === 'string' && v.trim().length > 0 && v.length <= 128) {
          sanitized[cat] = v.trim();
        }
      }
    }

    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const result = repo.savePlayerEquipped(uuid, username, clientToken, sanitized);
    if (!result.ok) {
      return reply.status(403).send({ error: 'Forbidden', message: result.error || 'Unauthorized' });
    }

    return reply.send({ ok: true, equipped: sanitized });
  };
  fastify.put('/mod/players/:uuid/equipped', putEquippedHandler);
  fastify.post('/mod/players/:uuid/equipped', putEquippedHandler);
  fastify.put('/api/v1/mod/players/:uuid/equipped', putEquippedHandler);
  fastify.post('/api/v1/mod/players/:uuid/equipped', putEquippedHandler);

  // Batch fetch equipped cosmetics for up to 50 nearby players in 1 request
  const batchEquippedHandler = async (
    request: FastifyRequest<{ Body: { uuids?: string[] } }>,
    reply: FastifyReply
  ) => {
    const raw = Array.isArray(request.body?.uuids) ? request.body.uuids : [];
    const valid = raw
      .filter((u): u is string => typeof u === 'string' && UUID_REGEX.test(u.trim()))
      .map((u) => u.trim().toLowerCase());
    return reply.send({ players: repo.getPlayersEquippedBatch(valid) });
  };
  fastify.post('/mod/players/equipped-batch', batchEquippedHandler);
  fastify.post('/api/v1/mod/players/equipped-batch', batchEquippedHandler);
}

import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import AdmZip from 'adm-zip';
import {
  Repository,
  CosmeticRecord,
  AdminPermission,
  ALL_PERMISSIONS,
  DEFAULT_ADMIN_PERMISSIONS
} from '../db/repository.js';
import { AppConfig } from '../config.js';
import {
  verifyPassword,
  generateSessionToken,
  createAuthMiddleware,
  requirePermission,
  requireOwner,
  hasPermission,
  parsePermissions,
  SESSION_TTL_MS
} from '../auth/auth.js';
import { CozmeticsDiscordBot } from '../discord/bot.js';
import { inspectDirectoryOrZip } from '../packager/inspector.js';
import {
  ALLOWED_CATEGORIES,
  ALLOWED_SLOTS,
  validatePackageZip,
  computeSha256
} from '../packager/validator.js';
import { buildCosmeticPackage } from '../packager/builder.js';

export function registerAdminRoutes(
  fastify: FastifyInstance,
  repo: Repository,
  config: AppConfig,
  discordBot?: CozmeticsDiscordBot
) {
  const requireAdmin = createAuthMiddleware(repo);

  const getEffectiveOrigin = (request: FastifyRequest): string => {
    const host = request.headers.host || `localhost:${config.port}`;
    const proto =
      (request.headers['x-forwarded-proto'] as string) ||
      (host.includes('localhost') || host.includes('127.0.0.1') ? 'http' : config.isProduction ? 'https' : 'http');
    if (host.includes('localhost') || host.includes('127.0.0.1')) {
      return `${proto}://${host}`;
    }
    return config.baseUrl;
  };

  const getDiscordRedirectUri = (request: FastifyRequest): string => {
    if (config.discordRedirectUri) return config.discordRedirectUri;
    return `${getEffectiveOrigin(request)}/api/auth/discord/callback`;
  };

  // 0. Public auth config (tells frontend if Discord OAuth2 is enabled)
  fastify.get('/api/auth/config', async () => {
    return {
      discordOAuthEnabled: Boolean(config.discordClientId && config.discordClientSecret)
    };
  });

  // 0b. Discord OAuth2 Login Redirect
  fastify.get('/api/auth/discord/login', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!config.discordClientId || !config.discordClientSecret) {
      return reply.status(503).send({
        error: 'Service Unavailable',
        message: 'Discord OAuth2 is not configured on the server.'
      });
    }

    const state = crypto.randomBytes(16).toString('hex');
    const redirectUri = getDiscordRedirectUri(request);
    reply.setCookie('cozmetics_oauth_state', state, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 300
    });

    const params = new URLSearchParams({
      client_id: config.discordClientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'identify',
      state
    });

    return reply.redirect(`https://discord.com/api/oauth2/authorize?${params.toString()}`);
  });

  // 0c. Discord OAuth2 Callback
  fastify.get(
    '/api/auth/discord/callback',
    async (request: FastifyRequest<{ Querystring: { code?: string; state?: string; error?: string } }>, reply: FastifyReply) => {
      if (request.query.error) {
        return reply.redirect(`/?auth_error=${encodeURIComponent(request.query.error)}`);
      }

      const { code, state } = request.query;
      const expectedState = request.cookies?.cozmetics_oauth_state;
      reply.clearCookie('cozmetics_oauth_state', { path: '/' });

      if (!code || !state || !expectedState || state !== expectedState) {
        return reply.redirect('/?auth_error=invalid_state');
      }

      try {
        const redirectUri = getDiscordRedirectUri(request);
        const tokenRes = await fetch('https://discord.com/api/oauth2/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: config.discordClientId,
            client_secret: config.discordClientSecret,
            grant_type: 'authorization_code',
            code,
            redirect_uri: redirectUri
          })
        });

        if (!tokenRes.ok) {
          return reply.redirect('/?auth_error=token_exchange_failed');
        }

        const tokenJson = (await tokenRes.json()) as { access_token?: string };
        if (!tokenJson.access_token) {
          return reply.redirect('/?auth_error=no_access_token');
        }

        const userRes = await fetch('https://discord.com/api/users/@me', {
          headers: { Authorization: `Bearer ${tokenJson.access_token}` }
        });
        if (!userRes.ok) {
          return reply.redirect('/?auth_error=user_fetch_failed');
        }

        const user = (await userRes.json()) as {
          id: string;
          username: string;
          global_name?: string;
          avatar?: string;
        };

        const displayName = user.global_name || user.username;
        const avatarUrl = user.avatar
          ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png`
          : null;

        let admin = repo.getAdminByDiscordId(user.id);

        // Determine if user is Owner (explicitly configured or first Discord login)
        const isConfiguredOwner = Boolean(config.ownerDiscordId && config.ownerDiscordId === user.id);
        const shouldBecomeFirstOwner = !config.ownerDiscordId && !repo.hasOwner();

        if (isConfiguredOwner || shouldBecomeFirstOwner) {
          admin = repo.upsertDiscordAdmin({
            discordId: user.id,
            username: displayName,
            avatarUrl,
            role: 'owner',
            permissions: [...ALL_PERMISSIONS]
          });
          if (admin.role !== 'owner') {
            repo.updateAdminRole(admin.id, 'owner');
            repo.updateAdminPermissions(admin.id, [...ALL_PERMISSIONS]);
            admin = repo.getAdminById(admin.id)!;
          }
        } else if (admin) {
          // Refresh username & avatar
          admin = repo.upsertDiscordAdmin({
            discordId: user.id,
            username: displayName,
            avatarUrl,
            role: admin.role
          });
        } else {
          // Unauthorized user attempted login
          repo.addAuditLog({
            action: 'AUTH_DENIED',
            actorId: user.id,
            actorName: displayName,
            target: 'Discord OAuth2',
            details: `Unauthorized Discord user @${user.username} (${user.id}) tried to sign in.`
          });
          await discordBot?.logAdminAction(
            'Unauthorized Login Attempt',
            `<@${user.id}> (\`${user.username}\`) tried to sign in to Cozmetics Studio without permission.`,
            displayName,
            0xf59e0b
          );
          return reply.redirect('/?auth_error=not_authorized');
        }

        const sessionToken = generateSessionToken();
        const expiresAt = Date.now() + SESSION_TTL_MS;
        repo.createSession(sessionToken, admin.id, expiresAt);

        repo.addAuditLog({
          action: 'AUTH_LOGIN',
          actorId: admin.discord_id || admin.id,
          actorName: admin.username,
          target: 'Web Studio',
          details: `Signed in via Discord (${admin.role})`
        });

        reply.setCookie('cozmetics_session', sessionToken, {
          path: '/',
          httpOnly: true,
          secure:
            request.headers['x-forwarded-proto'] === 'https' ||
            request.protocol === 'https' ||
            (config.isProduction && !request.headers.host?.includes('localhost')),
          sameSite: 'lax',
          maxAge: Math.floor(SESSION_TTL_MS / 1000)
        });

        return reply.redirect('/');
      } catch (err) {
        fastify.log.error(err);
        return reply.redirect('/?auth_error=oauth_error');
      }
    }
  );

  // 1. Admin login with rate limiting
  fastify.post(
    '/api/admin/login',
    {
      config: {
        rateLimit: {
          max: 10,
          timeWindow: '1 minute'
        }
      }
    },
    async (request: FastifyRequest<{ Body: { username?: string; password?: string } }>, reply: FastifyReply) => {
      const rawUsername = request.body?.username?.trim();
      const rawPassword = request.body?.password?.trim();
      if (!rawUsername || !rawPassword) {
        return reply.status(400).send({ error: 'Bad Request', message: 'Username and password required' });
      }

      const admin = repo.getAdminByUsername(rawUsername);
      if (!admin || !admin.password_hash || !admin.salt) {
        return reply.status(401).send({ error: 'Unauthorized', message: 'Invalid credentials' });
      }

      const isValid = verifyPassword(rawPassword, admin.password_hash, admin.salt);
      if (!isValid) {
        return reply.status(401).send({ error: 'Unauthorized', message: 'Invalid credentials' });
      }

      const token = generateSessionToken();
      const expiresAt = Date.now() + SESSION_TTL_MS;
      repo.createSession(token, admin.id, expiresAt);

      reply.setCookie('cozmetics_session', token, {
        path: '/',
        httpOnly: true,
        secure: request.headers['x-forwarded-proto'] === 'https' || request.protocol === 'https' || (config.isProduction && !request.headers.host?.includes('localhost')),
        sameSite: 'lax',
        maxAge: Math.floor(SESSION_TTL_MS / 1000)
      });

      return reply.send({
        token,
        username: admin.username,
        expiresAt
      });
    }
  );

  // 2. Admin logout
  fastify.post('/api/admin/logout', async (request: FastifyRequest, reply: FastifyReply) => {
    const token = request.cookies?.cozmetics_session;
    if (token) {
      repo.deleteSession(token);
    }
    reply.clearCookie('cozmetics_session', { path: '/' });
    return reply.send({ success: true, message: 'Logged out successfully' });
  });

  // 3. Admin status check
  fastify.get('/api/admin/me', { preHandler: requireAdmin }, async (request: FastifyRequest) => {
    return {
      authenticated: true,
      admin: request.admin
    };
  });

  // 4. List all cosmetic items (admin view)
  fastify.get('/api/admin/items', { preHandler: requireAdmin }, async () => {
    return {
      items: repo.getAllCosmetics(),
      revision: repo.getRevision()
    };
  });

  // 5. Temporary upload endpoint (supports multipart file uploads or zip archives, and appending to existing uploadId)
  fastify.post(
    '/api/admin/upload-temp',
    { preHandler: [requireAdmin, requirePermission('upload_cosmetics')] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const query = request.query as { uploadId?: string };
      const uploadId = (query.uploadId && /^[a-f0-9-]+$/i.test(query.uploadId))
        ? query.uploadId
        : crypto.randomUUID();

      const targetDir = path.join(config.tempDir, uploadId);
      fs.mkdirSync(targetDir, { recursive: true });

      const parts = request.parts();

      for await (const part of parts) {
        if (part.type === 'file') {
          const safeName = path.basename(part.filename);
          if (safeName.includes('..') || safeName.includes('/') || safeName.includes('\\')) {
            continue;
          }

          const filePath = path.join(targetDir, safeName);
          const buffer = await part.toBuffer();
          fs.writeFileSync(filePath, buffer);

          // If it's a zip archive, safely extract its contents into the upload folder for inspection
          if (safeName.toLowerCase().endsWith('.zip')) {
            try {
              const zip = new AdmZip(filePath);
              const entries = zip.getEntries();
              for (const entry of entries) {
                if (entry.isDirectory) continue;
                const entryName = entry.entryName.replace(/\\/g, '/');
                if (entryName.includes('..') || entryName.startsWith('/') || entryName.includes(':')) {
                  continue;
                }
                const extractedPath = path.join(targetDir, path.basename(entryName));
                fs.writeFileSync(extractedPath, entry.getData());
              }
            } catch {
              // Leave zip as-is if extraction fails
            }
          }
        }
      }

      // Return all accumulated files in this upload session
      const allFiles = fs.readdirSync(targetDir).map((fn) => ({
        filename: fn,
        size: fs.statSync(path.join(targetDir, fn)).size
      }));

      return reply.send({
        uploadId,
        files: allFiles
      });
    }
  );

  // 5b. Remove individual file from temporary upload session
  fastify.delete<{ Params: { uploadId: string; filename: string } }>(
    '/api/admin/upload-temp/:uploadId/:filename',
    { preHandler: [requireAdmin, requirePermission('upload_cosmetics')] },
    async (request, reply) => {
      const { uploadId, filename } = request.params;
      if (!/^[a-f0-9-]+$/i.test(uploadId)) {
        return reply.status(400).send({ error: 'Bad Request', message: 'Invalid uploadId' });
      }

      const safeFilename = path.basename(filename);
      if (safeFilename.includes('..') || safeFilename.includes('/') || safeFilename.includes('\\')) {
        return reply.status(400).send({ error: 'Bad Request', message: 'Invalid filename' });
      }

      const filePath = path.join(config.tempDir, uploadId, safeFilename);
      if (fs.existsSync(filePath)) {
        fs.rmSync(filePath, { force: true });
      }

      const targetDir = path.join(config.tempDir, uploadId);
      const remainingFiles = fs.existsSync(targetDir)
        ? fs.readdirSync(targetDir).map((fn) => ({
            filename: fn,
            size: fs.statSync(path.join(targetDir, fn)).size
          }))
        : [];

      return reply.send({
        uploadId,
        files: remainingFiles
      });
    }
  );

  // 5c. Delete entire temporary upload session (reset)
  fastify.delete<{ Params: { uploadId: string } }>(
    '/api/admin/upload-temp/:uploadId',
    { preHandler: [requireAdmin, requirePermission('upload_cosmetics')] },
    async (request, reply) => {
      const { uploadId } = request.params;
      if (!/^[a-f0-9-]+$/i.test(uploadId)) {
        return reply.status(400).send({ error: 'Bad Request', message: 'Invalid uploadId' });
      }

      const targetDir = path.join(config.tempDir, uploadId);
      if (fs.existsSync(targetDir)) {
        fs.rmSync(targetDir, { recursive: true, force: true });
      }

      return reply.send({ success: true, message: 'Upload session cleaned up' });
    }
  );

  // 6. Inspect uploaded files
  fastify.post<{ Body: { uploadId?: string } }>(
    '/api/admin/inspect',
    { preHandler: [requireAdmin, requirePermission('upload_cosmetics')] },
    async (request, reply) => {
      const { uploadId } = request.body || {};
      if (!uploadId) {
        return reply.status(400).send({ error: 'Bad Request', message: 'uploadId required' });
      }

      // Security check on uploadId
      if (!/^[a-f0-9-]+$/i.test(uploadId)) {
        return reply.status(400).send({ error: 'Bad Request', message: 'Invalid uploadId' });
      }

      const targetDir = path.join(config.tempDir, uploadId);
      if (!fs.existsSync(targetDir)) {
        return reply.status(404).send({ error: 'Not Found', message: 'Upload session expired or not found' });
      }

      const inspection = inspectDirectoryOrZip(targetDir);
      return reply.send({
        uploadId,
        ...inspection
      });
    }
  );

  // 7. Validate cosmetic draft configuration & files
  fastify.post<{
    Body: {
      uploadId: string;
      id: string;
      name: string;
      category: string;
      slot?: string;
      version?: string;
      modelFile: string;
      textureFile: string;
      thumbnailFile?: string;
      isAnimated?: boolean;
      animationFile?: string;
      idleAnimation?: string;
      transform?: {
        translate_y?: number;
        translate_z?: number;
        scale?: number;
        static_lighting?: boolean;
        floating?: boolean;
      };
    };
  }>(
    '/api/admin/validate',
    { preHandler: [requireAdmin, requirePermission('upload_cosmetics')] },
    async (request, reply) => {
      const data = request.body;
      const errors: string[] = [];

      if (!data.uploadId) errors.push('uploadId is required');
      if (!data.id || !/^[a-z0-9_.-]+:[a-z0-9_.-]+$/.test(data.id.trim())) {
        errors.push("Invalid cosmetic ID format. Expected namespace format, e.g. 'cozmetics:blood_dragon_wings'");
      }
      if (!data.name || data.name.trim() === '') errors.push('Cosmetic display name is required');
      if (!data.category || !ALLOWED_CATEGORIES.has(data.category.toUpperCase())) {
        errors.push(`Invalid category. Allowed: ${Array.from(ALLOWED_CATEGORIES).join(', ')}`);
      }
      if (data.slot && !ALLOWED_SLOTS.has(data.slot.toUpperCase())) {
        errors.push(`Invalid equipment slot. Allowed: ${Array.from(ALLOWED_SLOTS).join(', ')}`);
      }

      const targetDir = path.join(config.tempDir, data.uploadId);
      if (!fs.existsSync(targetDir)) {
        return reply.status(404).send({ error: 'Not Found', message: 'Upload folder not found' });
      }

      // Check model file
      if (!data.modelFile) {
        errors.push('Model file must be specified');
      } else {
        const modelPath = path.join(targetDir, path.basename(data.modelFile));
        if (!fs.existsSync(modelPath)) {
          errors.push(`Model file '${data.modelFile}' not found in uploaded assets`);
        }
      }

      // Check texture file
      if (!data.textureFile) {
        errors.push('Texture file must be specified');
      } else {
        const texturePath = path.join(targetDir, path.basename(data.textureFile));
        if (!fs.existsSync(texturePath)) {
          errors.push(`Texture file '${data.textureFile}' not found in uploaded assets`);
        }
      }

      // Check animation file if animated
      if (data.isAnimated) {
        if (!data.animationFile) {
          errors.push('Animation file is required for animated cosmetics');
        } else {
          const animPath = path.join(targetDir, path.basename(data.animationFile));
          if (!fs.existsSync(animPath)) {
            errors.push(`Animation file '${data.animationFile}' not found in uploaded assets`);
          }
        }
      }

      // Check thumbnail
      if (data.thumbnailFile) {
        const thumbPath = path.join(targetDir, path.basename(data.thumbnailFile));
        if (!fs.existsSync(thumbPath)) {
          errors.push(`Thumbnail file '${data.thumbnailFile}' not found in uploaded assets`);
        }
      }

      const resolvedSlot = (data.slot || 'BODY').toUpperCase();
      const version = data.version?.trim() || '1.0.0';

      const validateTranslateZ = data.transform?.translate_z ?? 0.0;
      const validateFloating = Boolean(data.transform?.floating);

      const manifestPreview: any = {
        id: data.id,
        version,
        model: path.basename(data.modelFile || 'model.geo.json'),
        texture: path.basename(data.textureFile || 'texture.webp'),
        slot: resolvedSlot,
        transform: {
          translate_y: data.transform?.translate_y ?? 0.0,
          ...(validateTranslateZ !== 0 ? { translate_z: validateTranslateZ } : {}),
          scale: data.transform?.scale ?? 1.0,
          static_lighting: Boolean(data.transform?.static_lighting),
          ...(validateFloating ? { floating: true } : {})
        }
      };

      if (data.isAnimated && data.animationFile) {
        manifestPreview.animation = path.basename(data.animationFile);
        if (data.idleAnimation) {
          manifestPreview.idle_animation = data.idleAnimation;
        }
      }

      if (errors.length > 0) {
        return reply.status(400).send({
          valid: false,
          errors,
          manifestPreview
        });
      }

      return reply.send({
        valid: true,
        errors: [],
        manifestPreview
      });
    }
  );

  // 8. Build package and save to draft or publish
  fastify.post<{
    Body: {
      uploadId: string;
      id: string;
      name: string;
      category: string;
      slot?: string;
      version?: string;
      description?: string;
      author?: string;
      modelFile: string;
      textureFile: string;
      thumbnailFile: string;
      isAnimated?: boolean;
      animationFile?: string;
      idleAnimation?: string;
      transform?: {
        translate_y?: number;
        translate_z?: number;
        scale?: number;
        static_lighting?: boolean;
        floating?: boolean;
      };
      publishImmediately?: boolean;
    };
  }>(
    '/api/admin/packages',
    { preHandler: [requireAdmin, requirePermission('upload_cosmetics')] },
    async (request, reply) => {
      const data = request.body;

      if (!data.uploadId || !data.id || !data.name || !data.category || !data.modelFile || !data.textureFile || !data.thumbnailFile) {
        return reply.status(400).send({
          error: 'Bad Request',
          message: 'Missing required fields (uploadId, id, name, category, modelFile, textureFile, thumbnailFile)'
        });
      }

      const canPublish = hasPermission(request.admin, 'publish_cosmetics');
      const existing = repo.getCosmeticById(data.id);
      if (existing && existing.status === 'published' && !canPublish) {
        return reply.status(403).send({
          error: 'Forbidden',
          message: "You do not have the 'publish_cosmetics' permission to overwrite a live published cosmetic."
        });
      }

      const targetDir = path.join(config.tempDir, data.uploadId);
      if (!fs.existsSync(targetDir)) {
        return reply.status(404).send({ error: 'Not Found', message: 'Upload folder not found or expired' });
      }

      const modelPath = path.join(targetDir, path.basename(data.modelFile));
      const texturePath = path.join(targetDir, path.basename(data.textureFile));
      const thumbPath = path.join(targetDir, path.basename(data.thumbnailFile));

      if (!fs.existsSync(modelPath) || !fs.existsSync(texturePath) || !fs.existsSync(thumbPath)) {
        return reply.status(400).send({
          error: 'Bad Request',
          message: 'Specified model, texture, or thumbnail file not found on disk'
        });
      }

      const modelBuffer = fs.readFileSync(modelPath);
      const textureBuffer = fs.readFileSync(texturePath);

      let animData: { filename: string; buffer: Buffer; idleAnimation?: string } | undefined;
      if (data.isAnimated && data.animationFile) {
        const animPath = path.join(targetDir, path.basename(data.animationFile));
        if (fs.existsSync(animPath)) {
          animData = {
            filename: path.basename(data.animationFile),
            buffer: fs.readFileSync(animPath),
            idleAnimation: data.idleAnimation
          };
        }
      }

      const version = data.version?.trim() || '1.0.0';
      const slot = (data.slot || 'BODY').toUpperCase();

      // Build deterministically
      const buildResult = await buildCosmeticPackage({
        id: data.id,
        version,
        slot,
        transform: data.transform,
        model: { filename: path.basename(data.modelFile), buffer: modelBuffer },
        texture: { filename: path.basename(data.textureFile), buffer: textureBuffer },
        animation: animData
      });

      // Save ZIP to packages directory
      const sanitizedId = data.id.replace(':', '_').replace(/[^a-zA-Z0-9._-]/g, '_');
      const packageFilename = `${sanitizedId}-${version}.zip`;
      const packageFilePath = path.join(config.packagesDir, packageFilename);
      fs.mkdirSync(config.packagesDir, { recursive: true });
      fs.writeFileSync(packageFilePath, buildResult.zipBuffer);

      // Save thumbnail to thumbnails directory
      const thumbExt = path.extname(data.thumbnailFile).toLowerCase();
      const thumbFilename = `${sanitizedId}${thumbExt}`;
      const thumbDestPath = path.join(config.thumbnailsDir, thumbFilename);
      fs.mkdirSync(config.thumbnailsDir, { recursive: true });
      fs.copyFileSync(thumbPath, thumbDestPath);

      const status = data.publishImmediately && canPublish ? 'published' : 'draft';
      const now = Date.now();

      const hasAnimatedTexture = Boolean(
        buildResult.manifestObj.texture_frames && buildResult.manifestObj.texture_frames > 1
      );

      const record: CosmeticRecord = {
        id: data.id,
        name: data.name.trim(),
        category: data.category.toUpperCase(),
        slot,
        version,
        hash: buildResult.hash,
        package_filename: packageFilename,
        thumbnail_filename: thumbFilename,
        description: data.description?.trim() || '',
        author: data.author?.trim() || 'Cozmetics Official',
        is_animated: data.isAnimated || hasAnimatedTexture ? 1 : 0,
        model_filename: buildResult.manifestObj.model,
        texture_filename: buildResult.manifestObj.texture,
        animation_filename: buildResult.manifestObj.animation || null,
        idle_animation: data.idleAnimation || null,
        translate_y: data.transform?.translate_y ?? 0.0,
        translate_z: data.transform?.translate_z ?? 0.0,
        scale: data.transform?.scale ?? 1.0,
        static_lighting: data.transform?.static_lighting ? 1 : 0,
        floating: data.transform?.floating ? 1 : 0,
        status,
        created_at: now,
        updated_at: now
      };

      const saved = repo.saveCosmetic(record);

      repo.addAuditLog({
        action: 'COSMETIC_CREATE',
        actorId: request.admin!.discordId || request.admin!.id,
        actorName: request.admin!.username,
        target: `#${saved.cosmetic_number} ${saved.id}`,
        details: `Created/updated ${saved.name} (${saved.category} / ${saved.slot}, status: ${saved.status})`
      });

      const createSummary = [
        `• **Status:** ${saved.status}`,
        `• **Model:** \`${saved.model_filename}\``,
        `• **Texture:** \`${saved.texture_filename}\``,
        ...(saved.animation_filename ? [`• **Animation:** \`${saved.animation_filename}\``] : [])
      ].join('\n');

      await discordBot?.logCosmeticAction('added', saved, request.admin!.username, createSummary);
      if (saved.status === 'published') {
        await discordBot?.syncCosmeticToCatalog(saved);
      }

      // Clean up temp dir
      try {
        fs.rmSync(targetDir, { recursive: true, force: true });
      } catch {}

      return reply.send({
        success: true,
        id: saved.id,
        cosmeticNumber: saved.cosmetic_number,
        version: saved.version,
        hash: saved.hash,
        status: saved.status,
        packageFilename,
        thumbnailFilename: thumbFilename,
        manifest: buildResult.manifestObj
      });
    }
  );

  // 9. Publish package
  fastify.post<{ Params: { id: string } }>(
    '/api/admin/packages/:id/publish',
    { preHandler: [requireAdmin, requirePermission('publish_cosmetics')] },
    async (request, reply) => {
      const id = request.params.id;
      const item = repo.getCosmeticById(id);
      if (!item) {
        return reply.status(404).send({ error: 'Not Found', message: `Cosmetic '${id}' not found` });
      }

      repo.updateCosmeticStatus(id, 'published');
      const updated = repo.getCosmeticById(id)!;
      repo.addAuditLog({
        action: 'COSMETIC_PUBLISH',
        actorId: request.admin!.discordId || request.admin!.id,
        actorName: request.admin!.username,
        target: `#${updated.cosmetic_number} ${updated.id}`,
        details: `Published ${updated.name}`
      });
      await discordBot?.logCosmeticAction('published', updated, request.admin!.username, '• Cosmetic set live in catalog');
      await discordBot?.syncCosmeticToCatalog(updated);

      return reply.send({
        success: true,
        id,
        status: 'published',
        revision: repo.getRevision()
      });
    }
  );

  // 10. Unpublish package
  fastify.post<{ Params: { id: string } }>(
    '/api/admin/packages/:id/unpublish',
    { preHandler: [requireAdmin, requirePermission('publish_cosmetics')] },
    async (request, reply) => {
      const id = request.params.id;
      const item = repo.getCosmeticById(id);
      if (!item) {
        return reply.status(404).send({ error: 'Not Found', message: `Cosmetic '${id}' not found` });
      }

      repo.updateCosmeticStatus(id, 'unpublished');
      const updated = repo.getCosmeticById(id)!;
      repo.addAuditLog({
        action: 'COSMETIC_UNPUBLISH',
        actorId: request.admin!.discordId || request.admin!.id,
        actorName: request.admin!.username,
        target: `#${updated.cosmetic_number} ${updated.id}`,
        details: `Unpublished ${updated.name}`
      });
      await discordBot?.logCosmeticAction('unpublished', updated, request.admin!.username, '• Cosmetic hidden from live catalog');
      await discordBot?.syncCosmeticToCatalog(updated);

      return reply.send({
        success: true,
        id,
        status: 'unpublished',
        revision: repo.getRevision()
      });
    }
  );

  // 10b. Edit cosmetic metadata & transform
  fastify.patch<{
    Params: { id: string };
    Body: {
      name?: string;
      category?: string;
      slot?: string;
      description?: string;
      author?: string;
      transform?: {
        translate_y?: number;
        translate_z?: number;
        scale?: number;
        static_lighting?: boolean;
        floating?: boolean;
      };
    };
  }>(
    '/api/admin/packages/:id',
    { preHandler: [requireAdmin, requirePermission('edit_cosmetics')] },
    async (request, reply) => {
      const id = request.params.id;
      const existing = repo.getCosmeticById(id);
      if (!existing) {
        return reply.status(404).send({ error: 'Not Found', message: `Cosmetic '${id}' not found` });
      }

      const body = request.body || {};
      const nextName = body.name?.trim() || existing.name;
      const nextCategory = (body.category || existing.category).toUpperCase();
      const nextSlot = (body.slot || existing.slot).toUpperCase();
      const nextDesc = body.description !== undefined ? body.description.trim() : existing.description;
      const nextAuthor = body.author?.trim() || existing.author;
      const nextTranslateY =
        typeof body.transform?.translate_y === 'number' ? body.transform.translate_y : existing.translate_y;
      const nextTranslateZ =
        typeof body.transform?.translate_z === 'number'
          ? body.transform.translate_z
          : (existing.translate_z ?? 0.0);
      const nextScale =
        typeof body.transform?.scale === 'number' ? body.transform.scale : existing.scale;
      const nextStaticLighting =
        body.transform?.static_lighting !== undefined
          ? body.transform.static_lighting
            ? 1
            : 0
          : existing.static_lighting;
      const nextFloating =
        body.transform?.floating !== undefined
          ? body.transform.floating
            ? 1
            : 0
          : (existing.floating ?? 0);

      if (!ALLOWED_CATEGORIES.has(nextCategory)) {
        return reply.status(400).send({ error: 'Bad Request', message: `Invalid category '${nextCategory}'` });
      }
      if (!ALLOWED_SLOTS.has(nextSlot)) {
        return reply.status(400).send({ error: 'Bad Request', message: `Invalid slot '${nextSlot}'` });
      }

      // If slot or transform changed, update manifest.json inside the ZIP and recompute SHA-256
      let nextHash = existing.hash;
      const pkgPath = path.join(config.packagesDir, existing.package_filename);
      const manifestChanged =
        nextSlot !== existing.slot ||
        nextTranslateY !== existing.translate_y ||
        nextTranslateZ !== (existing.translate_z ?? 0.0) ||
        nextScale !== existing.scale ||
        nextStaticLighting !== existing.static_lighting ||
        nextFloating !== (existing.floating ?? 0);

      if (manifestChanged && fs.existsSync(pkgPath)) {
        try {
          const zip = new AdmZip(pkgPath);
          const manifestEntry = zip.getEntry('manifest.json');
          if (manifestEntry) {
            const manifestObj = JSON.parse(manifestEntry.getData().toString('utf8'));
            manifestObj.slot = nextSlot;
            manifestObj.transform = {
              translate_y: nextTranslateY,
              ...(nextTranslateZ !== 0 ? { translate_z: nextTranslateZ } : {}),
              scale: nextScale,
              static_lighting: Boolean(nextStaticLighting),
              ...(nextFloating ? { floating: true } : {})
            };
            zip.updateFile('manifest.json', Buffer.from(JSON.stringify(manifestObj, null, 2), 'utf8'));
            zip.writeZip(pkgPath);
            nextHash = computeSha256(pkgPath);
          }
        } catch (err: any) {
          fastify.log.error(err, 'Failed to update manifest inside ZIP');
        }
      }

      const updated = repo.updateCosmeticMetadata(id, {
        name: nextName,
        category: nextCategory,
        slot: nextSlot,
        description: nextDesc,
        author: nextAuthor,
        translate_y: nextTranslateY,
        translate_z: nextTranslateZ,
        scale: nextScale,
        static_lighting: nextStaticLighting,
        floating: nextFloating,
        hash: nextHash
      });

      if (updated) {
        const diffs: string[] = [];
        if (nextName !== existing.name) diffs.push(`• **Name:** ${existing.name} → ${updated.name}`);
        if (nextCategory !== existing.category) diffs.push(`• **Category:** ${existing.category} → ${updated.category}`);
        if (nextSlot !== existing.slot) diffs.push(`• **Slot:** ${existing.slot} → ${updated.slot}`);
        if (nextAuthor !== existing.author) diffs.push(`• **Author:** ${existing.author} → ${updated.author}`);
        if (nextDesc !== existing.description) diffs.push('• **Description:** updated');
        if (nextScale !== existing.scale) diffs.push(`• **Scale:** ${existing.scale.toFixed(2)}x → ${updated.scale.toFixed(2)}x`);
        if (nextTranslateY !== existing.translate_y) diffs.push(`• **Height (Y):** ${existing.translate_y.toFixed(2)} → ${updated.translate_y.toFixed(2)}`);
        if (nextTranslateZ !== (existing.translate_z ?? 0.0)) diffs.push(`• **Depth (Z):** ${(existing.translate_z ?? 0.0).toFixed(2)} → ${(updated.translate_z ?? 0.0).toFixed(2)}`);
        if (nextFloating !== (existing.floating ?? 0)) diffs.push(`• **Floating mode:** ${existing.floating ? 'On' : 'Off'} → ${updated.floating ? 'On' : 'Off'}`);
        if (nextStaticLighting !== existing.static_lighting) diffs.push(`• **Static Fullbright:** ${existing.static_lighting ? 'On' : 'Off'} → ${updated.static_lighting ? 'On' : 'Off'}`);

        const changeSummary = diffs.length > 0 ? diffs.join('\n') : '• Re-saved without property changes';

        repo.addAuditLog({
          action: 'COSMETIC_UPDATE',
          actorId: request.admin!.discordId || request.admin!.id,
          actorName: request.admin!.username,
          target: `#${updated.cosmetic_number} ${updated.id}`,
          details: diffs.length > 0 ? diffs.map((d) => d.replace(/\*\*/g, '').replace(/^• /, '')).join('; ') : `Re-saved ${updated.name}`
        });
        await discordBot?.logCosmeticAction('updated', updated, request.admin!.username, changeSummary);
        if (updated.status === 'published') {
          await discordBot?.syncCosmeticToCatalog(updated);
        }
      }

      return reply.send({
        success: true,
        item: updated,
        revision: repo.getRevision()
      });
    }
  );

  // 10c. Replace cosmetic thumbnail
  fastify.post<{ Params: { id: string } }>(
    '/api/admin/packages/:id/thumbnail',
    { preHandler: [requireAdmin, requirePermission('edit_cosmetics')] },
    async (request, reply) => {
      const id = request.params.id;
      const existing = repo.getCosmeticById(id);
      if (!existing) {
        return reply.status(404).send({ error: 'Not Found', message: `Cosmetic '${id}' not found` });
      }

      const file = await request.file();
      if (!file) {
        return reply.status(400).send({ error: 'Bad Request', message: 'Thumbnail file is required' });
      }

      const ext = path.extname(file.filename || '.png').toLowerCase() || '.png';
      const allowedExts = new Set(['.png', '.apng', '.webp', '.gif', '.jpg', '.jpeg', '.bmp', '.tif', '.tiff']);
      if (!allowedExts.has(ext)) {
        return reply.status(400).send({ error: 'Bad Request', message: `Unsupported image extension '${ext}'` });
      }

      const chunks: Buffer[] = [];
      for await (const chunk of file.file) {
        chunks.push(chunk);
      }
      const buffer = Buffer.concat(chunks);
      if (buffer.length === 0) {
        return reply.status(400).send({ error: 'Bad Request', message: 'Uploaded thumbnail is empty' });
      }

      const safeId = id.replace(/:/g, '_').replace(/[^a-zA-Z0-9_-]/g, '');
      const thumbFilename = `${safeId}${ext}`;
      const destThumbPath = path.join(config.thumbnailsDir, thumbFilename);

      if (existing.thumbnail_filename) {
        fs.rmSync(path.join(config.thumbnailsDir, existing.thumbnail_filename), { force: true });
      }
      fs.writeFileSync(destThumbPath, buffer);

      const updated = repo.updateCosmeticMetadata(id, {
        name: existing.name,
        category: existing.category,
        slot: existing.slot,
        description: existing.description,
        author: existing.author,
        translate_y: existing.translate_y,
        scale: existing.scale,
        static_lighting: existing.static_lighting,
        thumbnail_filename: thumbFilename
      });

      if (updated) {
        repo.addAuditLog({
          action: 'COSMETIC_UPDATE',
          actorId: request.admin!.discordId || request.admin!.id,
          actorName: request.admin!.username,
          target: `#${updated.cosmetic_number} ${updated.id}`,
          details: `Updated thumbnail (${thumbFilename})`
        });
        await discordBot?.logCosmeticAction(
          'updated',
          updated,
          request.admin!.username,
          `• **Thumbnail replaced:** \`${thumbFilename}\``
        );
        if (updated.status === 'published') {
          await discordBot?.syncCosmeticToCatalog(updated);
        }
      }

      return reply.send({
        success: true,
        thumbnailFilename: thumbFilename,
        item: updated,
        revision: repo.getRevision()
      });
    }
  );

  // 10d. Replace, add, or remove package asset files (model / texture / animation)
  fastify.post<{ Params: { id: string } }>(
    '/api/admin/packages/:id/assets',
    { preHandler: [requireAdmin, requirePermission('edit_cosmetics')] },
    async (request, reply) => {
      const id = request.params.id;
      const existing = repo.getCosmeticById(id);
      if (!existing) {
        return reply.status(404).send({ error: 'Not Found', message: `Cosmetic '${id}' not found` });
      }

      const pkgPath = path.join(config.packagesDir, existing.package_filename);
      if (!fs.existsSync(pkgPath)) {
        return reply.status(404).send({ error: 'Not Found', message: 'Existing package ZIP file missing on disk' });
      }

      const zip = new AdmZip(pkgPath);
      const manifestEntry = zip.getEntry('manifest.json');
      const existingManifest = manifestEntry ? JSON.parse(manifestEntry.getData().toString('utf8')) : {};

      const readEntryBuffer = (name?: string | null): { filename: string; buffer: Buffer } | undefined => {
        if (!name) return undefined;
        const entry = zip.getEntry(name) || zip.getEntry(path.basename(name));
        if (!entry) return undefined;
        return { filename: path.basename(name), buffer: entry.getData() };
      };

      let modelAsset = readEntryBuffer(existingManifest.model || existing.model_filename);
      let textureAsset = readEntryBuffer(existingManifest.texture || existing.texture_filename);
      let animAsset = readEntryBuffer(existingManifest.animation || existing.animation_filename);
      let idleAnimation: string = existingManifest.idle_animation ?? existing.idle_animation ?? '';
      let removeAnimation = false;
      const changedLabels: string[] = [];

      const parts = request.parts();
      for await (const part of parts) {
        if (part.type === 'file') {
          const chunks: Buffer[] = [];
          for await (const chunk of part.file) chunks.push(chunk);
          const buf = Buffer.concat(chunks);
          if (buf.length === 0) continue;
          const filename = path.basename(part.filename || 'file');

          if (part.fieldname === 'model') {
            if (!filename.toLowerCase().endsWith('.json')) {
              return reply.status(400).send({ error: 'Bad Request', message: 'Model file must be .geo.json / .json' });
            }
            modelAsset = { filename, buffer: buf };
            changedLabels.push(`model=${filename}`);
          } else if (part.fieldname === 'texture') {
            const ext = path.extname(filename).toLowerCase();
            if (!['.png', '.apng', '.webp', '.gif', '.jpg', '.jpeg', '.bmp', '.tif', '.tiff'].includes(ext)) {
              return reply.status(400).send({ error: 'Bad Request', message: `Unsupported texture extension '${ext}'` });
            }
            textureAsset = { filename, buffer: buf };
            changedLabels.push(`texture=${filename}`);
          } else if (part.fieldname === 'animation') {
            if (!filename.toLowerCase().endsWith('.json')) {
              return reply.status(400).send({ error: 'Bad Request', message: 'Animation file must be .animation.json / .json' });
            }
            animAsset = { filename, buffer: buf };
            removeAnimation = false;
            changedLabels.push(`animation=${filename}`);
          }
        } else {
          if (part.fieldname === 'removeAnimation' && String(part.value) === 'true') {
            removeAnimation = true;
          } else if (part.fieldname === 'idleAnimation') {
            idleAnimation = String(part.value || '').trim();
            changedLabels.push(`idle=${idleAnimation || '(auto)'}`);
          }
        }
      }

      if (!modelAsset || !textureAsset) {
        return reply.status(400).send({ error: 'Bad Request', message: 'Package must contain both a model and texture' });
      }

      if (removeAnimation) {
        animAsset = undefined;
        idleAnimation = '';
        changedLabels.push('removed animation');
      }

      const buildResult = await buildCosmeticPackage({
        id: existing.id,
        version: existing.version,
        slot: existing.slot,
        transform: {
          translate_y: existing.translate_y,
          translate_z: existing.translate_z ?? 0.0,
          scale: existing.scale,
          static_lighting: Boolean(existing.static_lighting),
          floating: Boolean(existing.floating)
        },
        model: modelAsset,
        texture: textureAsset,
        animation: animAsset ? { ...animAsset, idleAnimation: idleAnimation || undefined } : undefined
      });

      fs.writeFileSync(pkgPath, buildResult.zipBuffer);

      const hasAnimatedTexture = Boolean(
        buildResult.manifestObj.texture_frames && buildResult.manifestObj.texture_frames > 1
      );
      const updated = repo.updateCosmeticAssets(id, {
        model_filename: buildResult.manifestObj.model,
        texture_filename: buildResult.manifestObj.texture,
        animation_filename: buildResult.manifestObj.animation || null,
        idle_animation: buildResult.manifestObj.animation ? (idleAnimation || null) : null,
        is_animated: buildResult.manifestObj.animation || hasAnimatedTexture ? 1 : 0,
        hash: buildResult.hash
      });

      if (updated) {
        repo.addAuditLog({
          action: 'COSMETIC_UPDATE',
          actorId: request.admin!.discordId || request.admin!.id,
          actorName: request.admin!.username,
          target: `#${updated.cosmetic_number} ${updated.id}`,
          details: `Updated package assets: ${changedLabels.join(', ') || 'rebuilt package'}`
        });
        const assetLines = changedLabels.length > 0
          ? changedLabels.map((c) => `• ${c}`).join('\n')
          : '• Package rebuilt cleanly';
        await discordBot?.logCosmeticAction('updated', updated, request.admin!.username, assetLines);
        if (updated.status === 'published') {
          await discordBot?.syncCosmeticToCatalog(updated);
        }
      }

      return reply.send({
        success: true,
        item: updated,
        revision: repo.getRevision()
      });
    }
  );

  // 11. Delete package completely
  fastify.delete<{ Params: { id: string } }>(
    '/api/admin/packages/:id',
    { preHandler: [requireAdmin, requirePermission('delete_cosmetics')] },
    async (request, reply) => {
      const id = request.params.id;
      const item = repo.getCosmeticById(id);
      if (!item) {
        return reply.status(404).send({ error: 'Not Found', message: `Cosmetic '${id}' not found` });
      }

      // Delete package file and thumbnail
      const pkgPath = path.join(config.packagesDir, item.package_filename);
      const thumbPath = path.join(config.thumbnailsDir, item.thumbnail_filename);

      await discordBot?.logCosmeticAction(
        'deleted',
        item,
        request.admin!.username,
        `• Permanently deleted package \`${item.package_filename}\` and Discord catalog post`
      );
      await discordBot?.deleteCosmeticFromCatalog(item.discord_message_id);

      fs.rmSync(pkgPath, { force: true });
      fs.rmSync(thumbPath, { force: true });

      repo.deleteCosmetic(id);
      repo.addAuditLog({
        action: 'COSMETIC_DELETE',
        actorId: request.admin!.discordId || request.admin!.id,
        actorName: request.admin!.username,
        target: `#${item.cosmetic_number} ${item.id}`,
        details: `Deleted ${item.name} permanently`
      });

      return reply.send({
        success: true,
        id,
        message: `Cosmetic '${id}' deleted successfully`,
        revision: repo.getRevision()
      });
    }
  );

  // 12. Audit Logs
  fastify.get<{ Querystring: { limit?: string; offset?: string } }>(
    '/api/admin/logs',
    { preHandler: [requireAdmin, requirePermission('view_logs')] },
    async (request) => {
      const limit = Math.min(200, Math.max(1, parseInt(request.query.limit || '100', 10) || 100));
      const offset = Math.max(0, parseInt(request.query.offset || '0', 10) || 0);
      return {
        logs: repo.getAuditLogs(limit, offset)
      };
    }
  );

  // 13. Staff / Admin Management
  fastify.get('/api/admin/staff', { preHandler: requireAdmin }, async () => {
    const admins = repo.getAllAdmins().map((a) => ({
      id: a.id,
      username: a.username,
      discordId: a.discord_id,
      avatarUrl: a.avatar_url,
      role: a.role,
      permissions: a.role === 'owner' ? [...ALL_PERMISSIONS] : parsePermissions(a.permissions),
      addedBy: a.added_by,
      createdAt: a.created_at
    }));
    return {
      admins,
      availablePermissions: ALL_PERMISSIONS
    };
  });

  fastify.post<{ Body: { discordId?: string; username?: string; permissions?: AdminPermission[] } }>(
    '/api/admin/staff',
    { preHandler: [requireAdmin, requireOwner()] },
    async (request, reply) => {
      const discordId = request.body?.discordId?.trim();
      if (!discordId || !/^\d{15,22}$/.test(discordId)) {
        return reply.status(400).send({
          error: 'Bad Request',
          message: 'A valid Discord User ID (17-20 digits) is required.'
        });
      }

      const username = request.body?.username?.trim() || `Discord User (${discordId})`;
      const validPerms = Array.isArray(request.body?.permissions)
        ? request.body.permissions.filter((p): p is AdminPermission => (ALL_PERMISSIONS as readonly string[]).includes(p))
        : [...DEFAULT_ADMIN_PERMISSIONS];

      const existing = repo.getAdminByDiscordId(discordId);
      if (existing) {
        return reply.status(409).send({ error: 'Conflict', message: 'This Discord user is already an admin.' });
      }

      const created = repo.upsertDiscordAdmin({
        discordId,
        username,
        role: 'admin',
        permissions: validPerms,
        addedBy: request.admin!.username
      });

      repo.addAuditLog({
        action: 'ADMIN_ADD',
        actorId: request.admin!.discordId || request.admin!.id,
        actorName: request.admin!.username,
        target: `${created.username} (${discordId})`,
        details: `Added via Web Admin Panel with permissions: [${validPerms.join(', ')}]`
      });

      await discordBot?.logAdminAction(
        'Admin Added',
        `<@${discordId}> was granted admin access by **${request.admin!.username}**.`,
        request.admin!.username,
        0x10b981
      );

      return reply.send({ success: true, admin: created });
    }
  );

  fastify.patch<{ Params: { id: string }; Body: { permissions?: AdminPermission[] } }>(
    '/api/admin/staff/:id/permissions',
    { preHandler: [requireAdmin, requireOwner()] },
    async (request, reply) => {
      const target = repo.getAdminById(request.params.id);
      if (!target) {
        return reply.status(404).send({ error: 'Not Found', message: 'Admin not found' });
      }
      if (target.role === 'owner') {
        return reply.status(400).send({ error: 'Bad Request', message: 'Owner always has all permissions.' });
      }

      const perms = Array.isArray(request.body?.permissions)
        ? request.body.permissions.filter((p): p is AdminPermission => (ALL_PERMISSIONS as readonly string[]).includes(p))
        : [];

      repo.updateAdminPermissions(target.id, perms);
      repo.addAuditLog({
        action: 'ADMIN_PERMISSIONS',
        actorId: request.admin!.discordId || request.admin!.id,
        actorName: request.admin!.username,
        target: `${target.username} (${target.discord_id || target.id})`,
        details: `Updated permissions: [${perms.join(', ')}]`
      });

      return reply.send({ success: true, permissions: perms });
    }
  );

  fastify.delete<{ Params: { id: string } }>(
    '/api/admin/staff/:id',
    { preHandler: [requireAdmin, requireOwner()] },
    async (request, reply) => {
      const target = repo.getAdminById(request.params.id);
      if (!target) {
        return reply.status(404).send({ error: 'Not Found', message: 'Admin not found' });
      }
      if (target.role === 'owner') {
        return reply.status(400).send({ error: 'Bad Request', message: 'Cannot remove the Owner.' });
      }

      repo.deleteAdmin(target.id);
      repo.addAuditLog({
        action: 'ADMIN_REMOVE',
        actorId: request.admin!.discordId || request.admin!.id,
        actorName: request.admin!.username,
        target: `${target.username} (${target.discord_id || target.id})`,
        details: 'Removed via Web Admin Panel'
      });

      await discordBot?.logAdminAction(
        'Admin Removed',
        `${target.discord_id ? `<@${target.discord_id}>` : target.username} was removed by **${request.admin!.username}**.`,
        request.admin!.username,
        0xef4444
      );

      return reply.send({ success: true });
    }
  );

  // 14. Bot & Channel Settings + Manual Catalog Sync
  fastify.get('/api/admin/settings', { preHandler: requireAdmin }, async () => {
    return {
      settings: repo.getAllSettings(),
      botStatus: discordBot?.getStatus() ?? { enabled: false, ready: false, tag: null, guilds: 0 }
    };
  });

  fastify.patch<{
    Body: {
      log_channel_id?: string;
      catalog_channel_id?: string;
      commands_channel_id?: string;
      discord_guild_id?: string;
      sticky_enabled?: string;
      sticky_title?: string;
      sticky_description?: string;
      sticky_button_label?: string;
      auto_react_enabled?: string;
      auto_react_emojis?: string;
    };
  }>(
    '/api/admin/settings',
    { preHandler: [requireAdmin, requirePermission('manage_bot_settings')] },
    async (request) => {
      const allowedKeys = [
        'log_channel_id',
        'catalog_channel_id',
        'commands_channel_id',
        'discord_guild_id',
        'sticky_enabled',
        'sticky_title',
        'sticky_description',
        'sticky_button_label',
        'auto_react_enabled',
        'auto_react_emojis'
      ] as const;
      const updated: string[] = [];
      let stickyChanged = false;
      for (const key of allowedKeys) {
        const val = request.body?.[key];
        if (typeof val === 'string') {
          repo.setSetting(key, val.trim());
          updated.push(`${key}=${val.trim() || '(cleared)'}`);
          if (key.startsWith('sticky_') || key === 'catalog_channel_id') {
            stickyChanged = true;
          }
        }
      }

      if (updated.length > 0) {
        repo.addAuditLog({
          action: 'BOT_SETTINGS',
          actorId: request.admin!.discordId || request.admin!.id,
          actorName: request.admin!.username,
          target: 'Discord Settings',
          details: updated.join(', ')
        });
      }

      if (stickyChanged) {
        await discordBot?.refreshStickyMessage();
      }
      if (
        (typeof request.body?.auto_react_enabled === 'string' || typeof request.body?.auto_react_emojis === 'string') &&
        repo.getSetting('auto_react_enabled') === 'true'
      ) {
        void discordBot?.syncCatalogReactions();
      }

      return {
        success: true,
        settings: repo.getAllSettings()
      };
    }
  );

  fastify.post(
    '/api/admin/catalog-sync',
    { preHandler: [requireAdmin, requirePermission('catalog_sync')] },
    async (request, reply) => {
      const catalogChannelId = repo.getSetting('catalog_channel_id');
      if (!catalogChannelId) {
        return reply.status(400).send({
          error: 'Bad Request',
          message: 'No Catalog Channel ID configured. Set it in Bot Settings or run /setup catalog in Discord.'
        });
      }
      const syncedCount = (await discordBot?.syncAllCatalog()) ?? 0;
      repo.addAuditLog({
        action: 'CATALOG_SYNC',
        actorId: request.admin!.discordId || request.admin!.id,
        actorName: request.admin!.username,
        target: catalogChannelId,
        details: `Synced ${syncedCount} published cosmetic(s) via Web Admin Panel`
      });
      return { success: true, syncedCount };
    }
  );

  // 15. Owner-only Complete Catalogue Clear & Reset (starts numbering from #100 again)
  fastify.post(
    '/api/admin/catalog-reset',
    { preHandler: [requireAdmin, requireOwner()] },
    async (request) => {
      const allItems = repo.getAllCosmetics();

      for (const item of allItems) {
        if (item.discord_message_id) {
          await discordBot?.deleteCosmeticFromCatalog(item.discord_message_id);
        }
        const pkgPath = path.join(config.packagesDir, item.package_filename);
        const thumbPath = path.join(config.thumbnailsDir, item.thumbnail_filename);
        fs.rmSync(pkgPath, { force: true });
        fs.rmSync(thumbPath, { force: true });
      }

      repo.resetCatalogue();

      repo.addAuditLog({
        action: 'CATALOG_RESET',
        actorId: request.admin!.discordId || request.admin!.id,
        actorName: request.admin!.username,
        target: 'All Cosmetics',
        details: `Cleared ${allItems.length} cosmetic(s) and reset numbering to #100`
      });

      await discordBot?.logAdminAction(
        'Catalogue Cleared & Reset',
        `**${request.admin!.username}** cleared all **${allItems.length}** cosmetic(s), deleted their Discord catalog posts, and reset numbering to **#100**.`,
        request.admin!.username,
        0xef4444
      );

      return {
        success: true,
        clearedCount: allItems.length,
        revision: repo.getRevision()
      };
    }
  );
}

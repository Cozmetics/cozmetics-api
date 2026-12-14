import { test, describe, before, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../src/server/config.js';
import { createServer } from '../src/server/server.js';
import { hashPassword } from '../src/server/auth/auth.js';

describe('Admin Panel, Cosmetic Numbering, Permissions & Audit Logs', () => {
  const testDataDir = path.join(process.cwd(), 'data', 'temp', 'test-admin-panel');
  let app: any;
  let repo: any;
  let ownerCookie = '';
  let limitedAdminCookie = '';

  before(async () => {
    fs.rmSync(testDataDir, { recursive: true, force: true });
    fs.mkdirSync(testDataDir, { recursive: true });

    const baseConfig = loadConfig();
    const testConfig = {
      ...baseConfig,
      dataDir: testDataDir,
      packagesDir: path.join(testDataDir, 'packages'),
      thumbnailsDir: path.join(testDataDir, 'thumbnails'),
      tempDir: path.join(testDataDir, 'temp'),
      dbPath: path.join(testDataDir, 'metadata.db'),
      discordBotToken: '',
      discordClientId: '',
      discordClientSecret: ''
    };
    fs.mkdirSync(testConfig.packagesDir, { recursive: true });
    fs.mkdirSync(testConfig.thumbnailsDir, { recursive: true });
    fs.mkdirSync(testConfig.tempDir, { recursive: true });

    const srv = await createServer(testConfig);
    app = srv.app;
    repo = srv.repo;

    // Create owner account
    const { hash: h1, salt: s1 } = hashPassword('ownerpass');
    repo.createAdmin('owner-1', 'owneruser', h1, s1, { role: 'owner' });

    const resOwner = await app.inject({
      method: 'POST',
      url: '/api/admin/login',
      payload: { username: 'owneruser', password: 'ownerpass' }
    });
    ownerCookie = resOwner.headers['set-cookie'];

    // Create limited admin (only view_logs)
    const { hash: h2, salt: s2 } = hashPassword('staffpass');
    repo.createAdmin('staff-1', 'staffuser', h2, s2, {
      role: 'admin',
      permissions: ['view_logs']
    });

    const resStaff = await app.inject({
      method: 'POST',
      url: '/api/admin/login',
      payload: { username: 'staffuser', password: 'staffpass' }
    });
    limitedAdminCookie = resStaff.headers['set-cookie'];
  });

  after(async () => {
    await app.close();
    fs.rmSync(testDataDir, { recursive: true, force: true });
  });

  test('should assign permanent cosmetic_number starting at 100 and never renumber on delete', () => {
    const now = Date.now();
    const baseItem = {
      category: 'PET',
      slot: 'PET',
      version: '1.0.0',
      hash: 'abc',
      package_filename: 'a.zip',
      thumbnail_filename: 'a.png',
      description: '',
      author: 'Cozmetics Official',
      is_animated: 0,
      model_filename: 'm.geo.json',
      texture_filename: 't.png',
      animation_filename: null,
      idle_animation: null,
      translate_y: 0,
      scale: 1,
      static_lighting: 0,
      status: 'published' as const,
      created_at: now,
      updated_at: now
    };

    const c1 = repo.saveCosmetic({ ...baseItem, id: 'cozmetics:one', name: 'One' });
    const c2 = repo.saveCosmetic({ ...baseItem, id: 'cozmetics:two', name: 'Two' });
    const c3 = repo.saveCosmetic({ ...baseItem, id: 'cozmetics:three', name: 'Three' });

    assert.strictEqual(c1.cosmetic_number, 100);
    assert.strictEqual(c2.cosmetic_number, 101);
    assert.strictEqual(c3.cosmetic_number, 102);

    // Delete middle (#101) and last (#102)
    repo.deleteCosmetic('cozmetics:two');
    repo.deleteCosmetic('cozmetics:three');

    // #100 remains #100, next item gets #103 (never renumbered or reused)
    const c4 = repo.saveCosmetic({ ...baseItem, id: 'cozmetics:four', name: 'Four' });
    assert.strictEqual(repo.getCosmeticById('cozmetics:one')?.cosmetic_number, 100);
    assert.strictEqual(c4.cosmetic_number, 103);
  });

  test('should enforce owner-only staff management and granular permissions', async () => {
    // Limited admin cannot add staff
    const deniedStaff = await app.inject({
      method: 'POST',
      url: '/api/admin/staff',
      headers: { cookie: limitedAdminCookie },
      payload: { discordId: '123456789012345678', username: 'helper' }
    });
    assert.strictEqual(deniedStaff.statusCode, 403);

    // Limited admin cannot sync catalog without catalog_sync permission
    const deniedSync = await app.inject({
      method: 'POST',
      url: '/api/admin/catalog-sync',
      headers: { cookie: limitedAdminCookie }
    });
    assert.strictEqual(deniedSync.statusCode, 403);

    // Owner can add Discord admin and customize permissions
    const addRes = await app.inject({
      method: 'POST',
      url: '/api/admin/staff',
      headers: { cookie: ownerCookie },
      payload: { discordId: '987654321098765432', username: 'helper_bot_user' }
    });
    assert.strictEqual(addRes.statusCode, 200);

    const permRes = await app.inject({
      method: 'PATCH',
      url: '/api/admin/staff/discord_987654321098765432/permissions',
      headers: { cookie: ownerCookie },
      payload: { permissions: ['upload_cosmetics', 'catalog_sync'] }
    });
    assert.strictEqual(permRes.statusCode, 200);
    assert.deepStrictEqual(permRes.json().permissions, ['upload_cosmetics', 'catalog_sync']);
  });

  test('should persist bot channel settings and record audit logs', async () => {
    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: { cookie: ownerCookie },
      payload: {
        log_channel_id: '111222333444555666',
        catalog_channel_id: '222333444555666777',
        commands_channel_id: '333444555666777888'
      }
    });
    assert.strictEqual(patchRes.statusCode, 200);

    const getRes = await app.inject({
      method: 'GET',
      url: '/api/admin/settings',
      headers: { cookie: ownerCookie }
    });
    assert.strictEqual(getRes.statusCode, 200);
    assert.strictEqual(getRes.json().settings.log_channel_id, '111222333444555666');
    assert.strictEqual(getRes.json().settings.catalog_channel_id, '222333444555666777');
    assert.strictEqual(getRes.json().settings.commands_channel_id, '333444555666777888');

    const logsRes = await app.inject({
      method: 'GET',
      url: '/api/admin/logs',
      headers: { cookie: limitedAdminCookie }
    });
    assert.strictEqual(logsRes.statusCode, 200);
    const logs = logsRes.json().logs;
    assert.ok(logs.some((l: any) => l.action === 'ADMIN_ADD'));
    assert.ok(logs.some((l: any) => l.action === 'ADMIN_PERMISSIONS'));
    assert.ok(logs.some((l: any) => l.action === 'BOT_SETTINGS'));
  });
});

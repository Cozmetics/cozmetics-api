import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';

export type AdminRole = 'owner' | 'admin';

export const ALL_PERMISSIONS = [
  'upload_cosmetics',
  'edit_cosmetics',
  'publish_cosmetics',
  'delete_cosmetics',
  'catalog_sync',
  'manage_bot_settings',
  'view_logs'
] as const;

export type AdminPermission = (typeof ALL_PERMISSIONS)[number];

export const DEFAULT_ADMIN_PERMISSIONS: AdminPermission[] = [
  'upload_cosmetics',
  'edit_cosmetics',
  'publish_cosmetics',
  'catalog_sync',
  'view_logs'
];

export interface CosmeticRecord {
  id: string;
  cosmetic_number?: number;
  discord_message_id?: string | null;
  name: string;
  category: string;
  slot: string;
  version: string;
  hash: string;
  package_filename: string;
  thumbnail_filename: string;
  description: string;
  author: string;
  is_animated: number;
  model_filename: string;
  texture_filename: string;
  animation_filename: string | null;
  idle_animation: string | null;
  translate_y: number;
  translate_z?: number;
  scale: number;
  static_lighting: number;
  floating?: number;
  status: 'published' | 'draft' | 'unpublished';
  created_at: number;
  updated_at: number;
}

export interface AdminRecord {
  id: string;
  username: string;
  password_hash: string;
  salt: string;
  discord_id: string | null;
  avatar_url: string | null;
  role: AdminRole;
  permissions: string;
  added_by: string | null;
  created_at: number;
}

export interface AuditLogRecord {
  id: number;
  action: string;
  actor_id: string;
  actor_name: string;
  target: string | null;
  details: string | null;
  created_at: number;
}

export interface SessionRecord {
  token: string;
  admin_id: string;
  expires_at: number;
  created_at: number;
}

export class Repository {
  constructor(private db: DatabaseSync) {}

  // Revision handling
  getRevision(): number {
    const row = this.db.prepare("SELECT value FROM catalogue_meta WHERE key = 'revision'").get() as { value: string } | undefined;
    return row ? parseInt(row.value, 10) : 1;
  }

  bumpRevision(): number {
    const next = this.getRevision() + 1;
    this.db.prepare("INSERT OR REPLACE INTO catalogue_meta (key, value) VALUES ('revision', ?)").run(next.toString());
    return next;
  }

  // Cosmetics
  getPublishedCosmetics(): CosmeticRecord[] {
    const stmt = this.db.prepare("SELECT * FROM cosmetics WHERE status = 'published' ORDER BY created_at DESC");
    return stmt.all() as unknown as CosmeticRecord[];
  }

  getAllCosmetics(): CosmeticRecord[] {
    const stmt = this.db.prepare("SELECT * FROM cosmetics ORDER BY created_at DESC");
    return stmt.all() as unknown as CosmeticRecord[];
  }

  getCosmeticById(id: string): CosmeticRecord | null {
    const stmt = this.db.prepare("SELECT * FROM cosmetics WHERE id = ?");
    const row = stmt.get(id);
    return row ? (row as unknown as CosmeticRecord) : null;
  }

  getCosmeticByNumber(cosmeticNumber: number): CosmeticRecord | null {
    const stmt = this.db.prepare("SELECT * FROM cosmetics WHERE cosmetic_number = ?");
    const row = stmt.get(cosmeticNumber);
    return row ? (row as unknown as CosmeticRecord) : null;
  }

  searchCosmetics(query: string): CosmeticRecord[] {
    const clean = query.trim().replace(/^#/, '');
    if (/^\d+$/.test(clean)) {
      const byNum = this.getCosmeticByNumber(parseInt(clean, 10));
      if (byNum) return [byNum];
    }
    const like = `%${clean.toLowerCase()}%`;
    const stmt = this.db.prepare(
      "SELECT * FROM cosmetics WHERE LOWER(id) LIKE ? OR LOWER(name) LIKE ? ORDER BY cosmetic_number ASC LIMIT 10"
    );
    return stmt.all(like, like) as unknown as CosmeticRecord[];
  }

  allocateNextCosmeticNumber(): number {
    const row = this.db
      .prepare("SELECT value FROM catalogue_meta WHERE key = 'next_cosmetic_number'")
      .get() as { value: string } | undefined;
    const maxRow = this.db
      .prepare("SELECT MAX(cosmetic_number) as maxNum FROM cosmetics")
      .get() as { maxNum: number | null };
    const currentNext = Math.max(
      100,
      row ? parseInt(row.value, 10) : 100,
      (maxRow?.maxNum ?? 99) + 1
    );
    this.db
      .prepare("INSERT OR REPLACE INTO catalogue_meta (key, value) VALUES ('next_cosmetic_number', ?)")
      .run(String(currentNext + 1));
    return currentNext;
  }

  saveCosmetic(item: CosmeticRecord): CosmeticRecord {
    const existing = this.getCosmeticById(item.id);
    const cosmeticNumber =
      item.cosmetic_number ?? existing?.cosmetic_number ?? this.allocateNextCosmeticNumber();
    const discordMessageId =
      item.discord_message_id !== undefined
        ? item.discord_message_id
        : (existing?.discord_message_id ?? null);

    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO cosmetics (
        id, cosmetic_number, discord_message_id, name, category, slot, version, hash,
        package_filename, thumbnail_filename, description, author, is_animated,
        model_filename, texture_filename, animation_filename, idle_animation,
        translate_y, translate_z, scale, static_lighting, floating, status, created_at, updated_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?, ?
      )
    `);

    stmt.run(
      item.id,
      cosmeticNumber,
      discordMessageId,
      item.name,
      item.category,
      item.slot,
      item.version,
      item.hash,
      item.package_filename,
      item.thumbnail_filename,
      item.description,
      item.author,
      item.is_animated,
      item.model_filename,
      item.texture_filename,
      item.animation_filename,
      item.idle_animation,
      item.translate_y,
      item.translate_z ?? 0.0,
      item.scale,
      item.static_lighting,
      item.floating ?? 0,
      item.status,
      existing ? existing.created_at : item.created_at,
      item.updated_at
    );

    this.bumpRevision();
    return this.getCosmeticById(item.id)!;
  }

  updateDiscordMessageId(id: string, messageId: string | null): void {
    this.db.prepare("UPDATE cosmetics SET discord_message_id = ? WHERE id = ?").run(messageId, id);
  }

  updateCosmeticMetadata(
    id: string,
    updates: {
      name: string;
      category: string;
      slot: string;
      description: string;
      author: string;
      translate_y: number;
      translate_z?: number;
      scale: number;
      static_lighting: number;
      floating?: number;
      thumbnail_filename?: string;
      hash?: string;
    }
  ): CosmeticRecord | null {
    const existing = this.getCosmeticById(id);
    if (!existing) return null;

    const now = Date.now();
    this.db
      .prepare(`
        UPDATE cosmetics
        SET name = ?, category = ?, slot = ?, description = ?, author = ?,
            translate_y = ?, translate_z = ?, scale = ?, static_lighting = ?, floating = ?,
            thumbnail_filename = ?, hash = ?, updated_at = ?
        WHERE id = ?
      `)
      .run(
        updates.name,
        updates.category,
        updates.slot,
        updates.description,
        updates.author,
        updates.translate_y,
        updates.translate_z ?? existing.translate_z ?? 0.0,
        updates.scale,
        updates.static_lighting,
        updates.floating ?? existing.floating ?? 0,
        updates.thumbnail_filename ?? existing.thumbnail_filename,
        updates.hash ?? existing.hash,
        now,
        id
      );

    this.bumpRevision();
    return this.getCosmeticById(id);
  }

  updateCosmeticAssets(
    id: string,
    updates: {
      model_filename: string;
      texture_filename: string;
      animation_filename: string | null;
      idle_animation: string | null;
      is_animated: number;
      hash: string;
    }
  ): CosmeticRecord | null {
    const existing = this.getCosmeticById(id);
    if (!existing) return null;

    const now = Date.now();
    this.db
      .prepare(`
        UPDATE cosmetics
        SET model_filename = ?, texture_filename = ?, animation_filename = ?,
            idle_animation = ?, is_animated = ?, hash = ?, updated_at = ?
        WHERE id = ?
      `)
      .run(
        updates.model_filename,
        updates.texture_filename,
        updates.animation_filename,
        updates.idle_animation,
        updates.is_animated,
        updates.hash,
        now,
        id
      );

    this.bumpRevision();
    return this.getCosmeticById(id);
  }

  updateCosmeticStatus(id: string, status: 'published' | 'draft' | 'unpublished'): boolean {
    const stmt = this.db.prepare("UPDATE cosmetics SET status = ?, updated_at = ? WHERE id = ?");
    const result = stmt.run(status, Date.now(), id);
    if (result.changes > 0) {
      this.bumpRevision();
      return true;
    }
    return false;
  }

  deleteCosmetic(id: string): boolean {
    const stmt = this.db.prepare("DELETE FROM cosmetics WHERE id = ?");
    const result = stmt.run(id);
    if (result.changes > 0) {
      this.bumpRevision();
      return true;
    }
    return false;
  }

  resetCatalogue(): void {
    this.db.prepare("DELETE FROM cosmetics").run();
    this.db
      .prepare("INSERT OR REPLACE INTO catalogue_meta (key, value) VALUES ('next_cosmetic_number', '100')")
      .run();
    this.bumpRevision();
  }

  // Admins
  createAdmin(
    id: string,
    username: string,
    passwordHash: string,
    salt: string,
    options?: {
      discordId?: string | null;
      avatarUrl?: string | null;
      role?: AdminRole;
      permissions?: AdminPermission[];
      addedBy?: string | null;
    }
  ): void {
    const role: AdminRole = options?.role ?? 'owner';
    const perms = options?.permissions ?? (role === 'owner' ? [...ALL_PERMISSIONS] : [...DEFAULT_ADMIN_PERMISSIONS]);
    const stmt = this.db.prepare(`
      INSERT INTO admins (id, username, password_hash, salt, discord_id, avatar_url, role, permissions, added_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      id,
      username,
      passwordHash,
      salt,
      options?.discordId ?? null,
      options?.avatarUrl ?? null,
      role,
      JSON.stringify(perms),
      options?.addedBy ?? null,
      Date.now()
    );
  }

  upsertDiscordAdmin(params: {
    discordId: string;
    username: string;
    avatarUrl?: string | null;
    role: AdminRole;
    permissions?: AdminPermission[];
    addedBy?: string | null;
  }): AdminRecord {
    const existing = this.getAdminByDiscordId(params.discordId);
    if (existing) {
      this.db
        .prepare("UPDATE admins SET username = ?, avatar_url = ? WHERE id = ?")
        .run(params.username, params.avatarUrl ?? existing.avatar_url, existing.id);
      return this.getAdminById(existing.id)!;
    }
    const id = `discord_${params.discordId}`;
    const perms = params.permissions ?? (params.role === 'owner' ? [...ALL_PERMISSIONS] : [...DEFAULT_ADMIN_PERMISSIONS]);
    this.db
      .prepare(`
        INSERT INTO admins (id, username, password_hash, salt, discord_id, avatar_url, role, permissions, added_by, created_at)
        VALUES (?, ?, '', '', ?, ?, ?, ?, ?, ?)
      `)
      .run(
        id,
        params.username,
        params.discordId,
        params.avatarUrl ?? null,
        params.role,
        JSON.stringify(perms),
        params.addedBy ?? null,
        Date.now()
      );
    return this.getAdminById(id)!;
  }

  getAdminByUsername(username: string): AdminRecord | null {
    const stmt = this.db.prepare("SELECT * FROM admins WHERE username = ?");
    const row = stmt.get(username);
    return row ? (row as unknown as AdminRecord) : null;
  }

  getAdminByDiscordId(discordId: string): AdminRecord | null {
    const stmt = this.db.prepare("SELECT * FROM admins WHERE discord_id = ?");
    const row = stmt.get(discordId);
    return row ? (row as unknown as AdminRecord) : null;
  }

  getAdminById(id: string): AdminRecord | null {
    const stmt = this.db.prepare("SELECT * FROM admins WHERE id = ?");
    const row = stmt.get(id);
    return row ? (row as unknown as AdminRecord) : null;
  }

  getAllAdmins(): AdminRecord[] {
    const stmt = this.db.prepare("SELECT * FROM admins ORDER BY CASE WHEN role = 'owner' THEN 0 ELSE 1 END, created_at ASC");
    return stmt.all() as unknown as AdminRecord[];
  }

  hasOwner(): boolean {
    const row = this.db.prepare("SELECT COUNT(*) as cnt FROM admins WHERE role = 'owner'").get() as { cnt: number | bigint };
    return Number(row.cnt) > 0;
  }

  hasDiscordAdmins(): boolean {
    const row = this.db.prepare("SELECT COUNT(*) as cnt FROM admins WHERE discord_id IS NOT NULL").get() as { cnt: number | bigint };
    return Number(row.cnt) > 0;
  }

  updateAdminPermissions(id: string, permissions: AdminPermission[]): boolean {
    const res = this.db.prepare("UPDATE admins SET permissions = ? WHERE id = ?").run(JSON.stringify(permissions), id);
    return res.changes > 0;
  }

  updateAdminRole(id: string, role: AdminRole): boolean {
    const res = this.db.prepare("UPDATE admins SET role = ? WHERE id = ?").run(role, id);
    return res.changes > 0;
  }

  deleteAdmin(id: string): boolean {
    const res = this.db.prepare("DELETE FROM admins WHERE id = ?").run(id);
    return res.changes > 0;
  }

  countAdmins(): number {
    const row = this.db.prepare("SELECT COUNT(*) as cnt FROM admins").get() as { cnt: number | bigint };
    return Number(row.cnt);
  }

  // Sessions
  createSession(token: string, adminId: string, expiresAt: number): void {
    const stmt = this.db.prepare(`
      INSERT INTO sessions (token, admin_id, expires_at, created_at)
      VALUES (?, ?, ?, ?)
    `);
    stmt.run(token, adminId, expiresAt, Date.now());
  }

  getSession(token: string): (SessionRecord & {
    username: string;
    discord_id: string | null;
    avatar_url: string | null;
    role: AdminRole;
    permissions: string;
  }) | null {
    const stmt = this.db.prepare(`
      SELECT s.token, s.admin_id, s.expires_at, s.created_at,
             a.username, a.discord_id, a.avatar_url, a.role, a.permissions
      FROM sessions s
      JOIN admins a ON s.admin_id = a.id
      WHERE s.token = ? AND s.expires_at > ?
    `);
    const row = stmt.get(token, Date.now());
    return row ? (row as any) : null;
  }

  deleteSession(token: string): void {
    this.db.prepare("DELETE FROM sessions WHERE token = ?").run(token);
  }

  pruneExpiredSessions(): void {
    this.db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(Date.now());
  }

  // Audit Logs
  addAuditLog(entry: {
    action: string;
    actorId: string;
    actorName: string;
    target?: string | null;
    details?: string | null;
  }): void {
    this.db
      .prepare(`
        INSERT INTO audit_logs (action, actor_id, actor_name, target, details, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `)
      .run(
        entry.action,
        entry.actorId,
        entry.actorName,
        entry.target ?? null,
        entry.details ?? null,
        Date.now()
      );
  }

  getAuditLogs(limit = 100, offset = 0): AuditLogRecord[] {
    return this.db
      .prepare("SELECT * FROM audit_logs ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?")
      .all(limit, offset) as unknown as AuditLogRecord[];
  }

  // App / Bot Settings
  getSetting(key: string): string | null {
    const row = this.db.prepare("SELECT value FROM app_settings WHERE key = ?").get(key) as { value: string } | undefined;
    return row ? row.value : null;
  }

  setSetting(key: string, value: string): void {
    this.db
      .prepare("INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)")
      .run(key, value, Date.now());
  }

  getAllSettings(): Record<string, string> {
    const rows = this.db.prepare("SELECT key, value FROM app_settings").all() as Array<{ key: string; value: string }>;
    const out: Record<string, string> = {};
    for (const r of rows) {
      out[r.key] = r.value;
    }
    return out;
  }

  // Multiplayer Player Equipped Storage (compact SQLite, empty entries deleted)
  getPlayerEquipped(uuid: string): Record<string, string> {
    const row = this.db
      .prepare("SELECT equipped_json FROM player_equipped WHERE uuid = ?")
      .get(uuid) as { equipped_json: string } | undefined;
    if (!row) return {};
    try {
      return JSON.parse(row.equipped_json) as Record<string, string>;
    } catch {
      return {};
    }
  }

  getPlayersEquippedBatch(uuids: string[]): Record<string, Record<string, string>> {
    const cleanUuids = Array.from(new Set(uuids.filter((u) => typeof u === 'string' && u.length >= 8 && u.length <= 64))).slice(0, 50);
    const out: Record<string, Record<string, string>> = {};
    if (cleanUuids.length === 0) return out;

    const placeholders = cleanUuids.map(() => '?').join(', ');
    const rows = this.db
      .prepare(`SELECT uuid, equipped_json FROM player_equipped WHERE uuid IN (${placeholders})`)
      .all(...cleanUuids) as Array<{ uuid: string; equipped_json: string }>;

    for (const r of rows) {
      try {
        const parsed = JSON.parse(r.equipped_json) as Record<string, string>;
        if (parsed && Object.keys(parsed).length > 0) {
          out[r.uuid] = parsed;
        }
      } catch {
        // skip corrupt JSON
      }
    }
    return out;
  }

  savePlayerEquipped(
    uuid: string,
    username: string,
    clientToken: string,
    equipped: Record<string, string>
  ): { ok: boolean; error?: string } {
    const now = Date.now();
    const tokenHash = crypto.createHash('sha256').update(clientToken).digest('hex');

    const existing = this.db
      .prepare("SELECT client_token_hash, updated_at FROM player_equipped WHERE uuid = ?")
      .get(uuid) as { client_token_hash: string; updated_at: number } | undefined;

    // Allow overwrite if token matches OR existing record is stale (> 14 days old)
    const fourteenDaysMs = 14 * 24 * 60 * 60 * 1000;
    if (existing && existing.client_token_hash !== tokenHash && (now - existing.updated_at) < fourteenDaysMs) {
      return { ok: false, error: 'Token mismatch for player UUID' };
    }

    // Prune very old rows (> 60 days) occasionally so SQLite stays tiny
    if (Math.random() < 0.05) {
      this.db.prepare("DELETE FROM player_equipped WHERE updated_at < ?").run(now - 60 * 24 * 60 * 60 * 1000);
    }

    if (Object.keys(equipped).length === 0) {
      this.db.prepare("DELETE FROM player_equipped WHERE uuid = ?").run(uuid);
      return { ok: true };
    }

    this.db
      .prepare(`
        INSERT OR REPLACE INTO player_equipped (uuid, username, client_token_hash, equipped_json, updated_at)
        VALUES (?, ?, ?, ?, ?)
      `)
      .run(uuid, username.slice(0, 32), tokenHash, JSON.stringify(equipped), now);

    return { ok: true };
  }
}


import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export function initDatabase(dbPath: string): DatabaseSync {
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);

  // Enable WAL mode for high performance & concurrency
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS admins (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      admin_id TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (admin_id) REFERENCES admins(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS cosmetics (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      slot TEXT NOT NULL,
      version TEXT NOT NULL,
      hash TEXT NOT NULL,
      package_filename TEXT NOT NULL,
      thumbnail_filename TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      author TEXT NOT NULL DEFAULT 'Cozmetics Official',
      is_animated INTEGER NOT NULL DEFAULT 0,
      model_filename TEXT NOT NULL,
      texture_filename TEXT NOT NULL,
      animation_filename TEXT,
      idle_animation TEXT,
      translate_y REAL NOT NULL DEFAULT 0.0,
      scale REAL NOT NULL DEFAULT 1.0,
      static_lighting INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'published',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS catalogue_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      target TEXT,
      details TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS player_equipped (
      uuid TEXT PRIMARY KEY,
      username TEXT NOT NULL DEFAULT '',
      client_token_hash TEXT NOT NULL,
      equipped_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_player_equipped_updated ON player_equipped(updated_at);
  `);

  // Safe column migrations for existing databases
  const ensureColumn = (table: string, column: string, definition: string) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  };

  ensureColumn('admins', 'discord_id', 'TEXT');
  ensureColumn('admins', 'avatar_url', 'TEXT');
  ensureColumn('admins', 'role', "TEXT NOT NULL DEFAULT 'admin'");
  ensureColumn('admins', 'permissions', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn('admins', 'added_by', 'TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_admins_discord_id ON admins(discord_id)');

  ensureColumn('cosmetics', 'cosmetic_number', 'INTEGER');
  ensureColumn('cosmetics', 'discord_message_id', 'TEXT');
  ensureColumn('cosmetics', 'translate_z', 'REAL NOT NULL DEFAULT 0.0');
  ensureColumn('cosmetics', 'floating', 'INTEGER NOT NULL DEFAULT 0');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_cosmetics_number ON cosmetics(cosmetic_number)');

  // Backfill cosmetic_number starting at 100 for any existing cosmetics without one
  const missingNums = db
    .prepare('SELECT id FROM cosmetics WHERE cosmetic_number IS NULL ORDER BY created_at ASC')
    .all() as Array<{ id: string }>;

  const maxRow = db
    .prepare('SELECT MAX(cosmetic_number) as maxNum FROM cosmetics')
    .get() as { maxNum: number | null };
  let nextNum = Math.max(100, (maxRow?.maxNum ?? 99) + 1);

  if (missingNums.length > 0) {
    const updateNum = db.prepare('UPDATE cosmetics SET cosmetic_number = ? WHERE id = ?');
    for (const row of missingNums) {
      updateNum.run(nextNum, row.id);
      nextNum++;
    }
  }

  // Initialize catalogue revision counter & next_cosmetic_number if not present
  const checkStmt = db.prepare("SELECT value FROM catalogue_meta WHERE key = 'revision'");
  const row = checkStmt.get() as { value: string } | undefined;
  if (!row) {
    db.prepare("INSERT INTO catalogue_meta (key, value) VALUES ('revision', '1')").run();
  }

  const nextNumRow = db
    .prepare("SELECT value FROM catalogue_meta WHERE key = 'next_cosmetic_number'")
    .get() as { value: string } | undefined;
  if (!nextNumRow) {
    db.prepare("INSERT INTO catalogue_meta (key, value) VALUES ('next_cosmetic_number', ?)").run(String(nextNum));
  } else {
    const storedNext = parseInt(nextNumRow.value, 10);
    if (Number.isNaN(storedNext) || storedNext < nextNum) {
      db.prepare("UPDATE catalogue_meta SET value = ? WHERE key = 'next_cosmetic_number'").run(String(nextNum));
    }
  }

  return db;
}


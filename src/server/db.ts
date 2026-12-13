import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { StoredTitle } from '../types/media'
import { getServerConfig } from './env'

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
  must_change_password INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS wishlist_items (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'tv')),
  tmdb_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  original_title TEXT NOT NULL DEFAULT '',
  release_date TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '',
  original_language TEXT NOT NULL DEFAULT '',
  poster_path TEXT NOT NULL DEFAULT '',
  imdb_id TEXT NOT NULL DEFAULT '',
  tvdb_id INTEGER,
  origin_country TEXT,
  trashed INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, media_type, tmdb_id)
);
CREATE INDEX IF NOT EXISTS idx_wishlist_user_pos ON wishlist_items(user_id, trashed, position);

CREATE TABLE IF NOT EXISTS rss_sources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`

export function hashPasswordSync(password: string): string {
  const salt = crypto.randomBytes(16)
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 })
  return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`
}

export function verifyPasswordSync(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$')
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false
  const [, saltHex, hashHex] = parts
  try {
    const salt = Buffer.from(saltHex, 'hex')
    const expected = Buffer.from(hashHex, 'hex')
    if (salt.length === 0 || expected.length === 0) return false
    const actual = crypto.scryptSync(password, salt, expected.length, { N: 16384, r: 8, p: 1 })
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected)
  } catch {
    return false
  }
}

function assertNotSymlinkSync(filePath: string): void {
  try {
    const stats = fs.lstatSync(filePath)
    if (stats.isSymbolicLink()) {
      throw new Error(`Refusing to access symlinked file: ${path.basename(filePath)}`)
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return
    throw err
  }
}

function readLegacyJSONSync<T>(filePath: string): T | null {
  try {
    assertNotSymlinkSync(filePath)
    const raw = fs.readFileSync(filePath, 'utf8')
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

export function openDatabase(dbPath: string, legacyDir?: string): DatabaseSync {
  const isMemory = dbPath === ':memory:'
  if (!isMemory) {
    const dir = path.dirname(dbPath)
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    assertNotSymlinkSync(dbPath)
  }

  const db = new DatabaseSync(dbPath)
  if (!isMemory) {
    try {
      fs.chmodSync(dbPath, 0o600)
    } catch {
      // Ignore chmod error on exotic filesystems
    }
  }

  db.exec('PRAGMA journal_mode = WAL;')
  db.exec('PRAGMA foreign_keys = ON;')
  db.exec('PRAGMA busy_timeout = 5000;')
  db.exec('PRAGMA synchronous = NORMAL;')
  db.exec(SCHEMA_SQL)

  const adminId = ensureDefaultAdmin(db)
  if (legacyDir) {
    migrateLegacyJsonFiles(db, legacyDir, adminId)
  }

  return db
}

function ensureDefaultAdmin(db: DatabaseSync): number {
  const existing = db.prepare('SELECT id FROM users ORDER BY id ASC LIMIT 1').get() as
    | { id: number }
    | undefined
  if (existing) {
    return Number(existing.id)
  }

  const username = (process.env.ADMIN_USERNAME || 'admin').trim() || 'admin'
  const envPassword = (process.env.ADMIN_PASSWORD || '').trim()
  const password = envPassword || 'admin'
  const mustChange = envPassword ? 0 : 1
  const now = new Date().toISOString()

  const result = db
    .prepare(
      `INSERT INTO users (username, password_hash, role, must_change_password, created_at)
       VALUES (?, ?, 'admin', ?, ?)`,
    )
    .run(username, hashPasswordSync(password), mustChange, now)

  if (!envPassword && process.env.VITEST !== 'true') {
    console.warn(
      `[listarr] Seeded default admin account (username: "${username}", password: "${password}"). Change this password immediately after signing in.`,
    )
  }

  return Number(result.lastInsertRowid)
}

function migrateLegacyJsonFiles(db: DatabaseSync, dataDir: string, adminUserId: number): void {
  const migrated = db
    .prepare('SELECT value FROM app_settings WHERE key = ?')
    .get('legacy_json_migrated_v1')
  if (migrated) return

  const now = new Date().toISOString()

  // 1. Migrate legacy wishlist.json into admin's personal wishlist
  const legacyWishlist = readLegacyJSONSync<StoredTitle[]>(path.join(dataDir, 'wishlist.json'))
  if (Array.isArray(legacyWishlist) && legacyWishlist.length > 0) {
    const insertTitle = db.prepare(
      `INSERT OR IGNORE INTO wishlist_items (
        user_id, media_type, tmdb_id, title, original_title, release_date,
        status, original_language, poster_path, imdb_id, tvdb_id,
        origin_country, trashed, position, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    legacyWishlist.forEach((item, index) => {
      if (!item || (item.media_type !== 'movie' && item.media_type !== 'tv') || !item.id) return
      insertTitle.run(
        adminUserId,
        item.media_type,
        item.id,
        item.title || '',
        item.original_title || '',
        item.release_date || '',
        item.status || '',
        item.original_language || '',
        item.poster_path || '',
        item.imdb_id || '',
        item.tvdb_id ?? null,
        item.origin_country === null || item.origin_country === undefined
          ? null
          : JSON.stringify(item.origin_country),
        item.trashed ? 1 : 0,
        index,
        now,
      )
    })
  }

  // 2. Migrate legacy prowlarr.json
  const legacyProwlarr = readLegacyJSONSync<{ url?: string; api_key?: string }>(
    path.join(dataDir, 'prowlarr.json'),
  )
  if (legacyProwlarr?.url && legacyProwlarr?.api_key) {
    db.prepare(
      `INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)`,
    ).run(
      'prowlarr',
      JSON.stringify({
        url: String(legacyProwlarr.url).trim().replace(/\/+$/, ''),
        api_key: String(legacyProwlarr.api_key).trim(),
      }),
      now,
    )
  }

  // 3. Migrate legacy rss.json
  const legacyRss = readLegacyJSONSync<Array<{ id?: string; name?: string; url?: string }>>(
    path.join(dataDir, 'rss.json'),
  )
  if (Array.isArray(legacyRss) && legacyRss.length > 0) {
    const insertSource = db.prepare(
      `INSERT OR IGNORE INTO rss_sources (id, name, url, created_at) VALUES (?, ?, ?, ?)`,
    )
    for (const source of legacyRss) {
      if (!source?.id || !source?.url) continue
      insertSource.run(source.id, source.name || '', source.url, now)
    }
  }

  db.prepare(
    `INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)`,
  ).run('legacy_json_migrated_v1', '1', now)
}

let defaultDb: DatabaseSync | null = null

export function getDatabase(): DatabaseSync {
  if (!defaultDb) {
    const { dataDir } = getServerConfig()
    defaultDb = openDatabase(path.join(dataDir, 'listarr.db'), dataDir)
  }
  return defaultDb
}

export function resetDatabaseForTests(): void {
  if (defaultDb) {
    try {
      defaultDb.close()
    } catch {
      // Ignore already closed
    }
    defaultDb = null
  }
}

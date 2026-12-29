import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Postgres everywhere:
 *  - DATABASE_URL set (production): a real Postgres server via `pg`.
 *  - Otherwise (local dev): PGlite, Postgres compiled to WebAssembly, stored in ./data.
 * Both expose query(sql, params) → rows, with $1-style parameters.
 */

const dataDir = process.env.DATA_DIR || path.resolve(import.meta.dirname, '../data');

async function connect() {
  if (process.env.DATABASE_URL) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
    pool.on('error', (err) => console.error('Postgres pool error', err));
    return { query: async (sql, params) => (await pool.query(sql, params)).rows, kind: 'postgres' };
  }
  fs.mkdirSync(dataDir, { recursive: true });
  const { PGlite } = await import('@electric-sql/pglite');
  const lite = new PGlite(path.join(dataDir, 'pglite'));
  return { query: async (sql, params) => (await lite.query(sql, params)).rows, kind: 'pglite' };
}

const conn = await connect();

export const query = conn.query;
export const one = async (sql, params) => (await conn.query(sql, params))[0] ?? null;
export const dbKind = conn.kind;

for (const statement of [
  `CREATE TABLE IF NOT EXISTS users (
     id            SERIAL PRIMARY KEY,
     email         TEXT NOT NULL UNIQUE,
     password_hash TEXT NOT NULL,
     created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  // One notepad per user per page (URL without #hash).
  `CREATE TABLE IF NOT EXISTS pages (
     id         SERIAL PRIMARY KEY,
     user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     url        TEXT NOT NULL,
     title      TEXT NOT NULL DEFAULT '',
     favicon    TEXT NOT NULL DEFAULT '',
     note       TEXT NOT NULL DEFAULT '',
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     UNIQUE (user_id, url)
   )`,
  `CREATE TABLE IF NOT EXISTS highlights (
     id         SERIAL PRIMARY KEY,
     page_id    INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
     text       TEXT NOT NULL,
     color      TEXT NOT NULL DEFAULT 'yellow',
     created_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  'CREATE INDEX IF NOT EXISTS highlights_page ON highlights(page_id)',
  'CREATE INDEX IF NOT EXISTS pages_user_updated ON pages(user_id, updated_at DESC)',
]) {
  await conn.query(statement);
}

// JWT signing secret: env var in production, or a random one persisted locally.
function loadSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Set JWT_SECRET in production.');
  }
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'jwt-secret');
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  const secret = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}

export const secret = loadSecret();

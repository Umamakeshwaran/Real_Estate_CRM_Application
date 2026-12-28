import { readdir, readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { PGlite } from '@electric-sql/pglite';

export type Q = <T = any>(sql: string, params?: unknown[]) => Promise<T[]>;
export interface Db { q: Q; tx<T>(fn: (q: Q) => Promise<T>): Promise<T>; close(): Promise<void> }

// bigint and numeric as numbers (rupee values stay far below 2^53); dates as 'YYYY-MM-DD'.
const NUMERIC = [20, 1700], DATE = 1082;

/** DATABASE_URL -> real Postgres. Otherwise embedded Postgres, on disk or 'memory' for tests. */
export async function openDb(url = process.env.DATABASE_URL, dataDir = '../data'): Promise<Db> {
  if (url) {
    for (const oid of NUMERIC) pg.types.setTypeParser(oid as any, Number);
    pg.types.setTypeParser(DATE as any, (v: string) => v);
    const pool = new pg.Pool({ connectionString: url, max: 10 });
    // Without a listener, a dropped idle connection would stop the whole server.
    pool.on('error', (e) => console.error('Database connection lost:', e.message));
    return {
      q: async (sql, params) => (await pool.query(sql, params as any[])).rows as any,
      async tx(fn) {
        const c = await pool.connect();
        try {
          await c.query('BEGIN');
          const out = await fn(async (sql, params) => (await c.query(sql, params as any[])).rows as any);
          await c.query('COMMIT');
          return out;
        } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
      },
      close: () => pool.end(),
    };
  }
  if (process.env.NODE_ENV === 'production') throw new Error('DATABASE_URL is required in production');
  const parsers = { 20: Number, 1700: Number, [DATE]: (v: string) => v };
  if (dataDir !== 'memory') await mkdir(dataDir, { recursive: true });
  const lite = await PGlite.create({ dataDir: dataDir === 'memory' ? undefined : dataDir, parsers });
  return {
    q: async (sql, params) => (await lite.query(sql, params as any[])).rows as any,
    tx: (fn) => lite.transaction((t) => fn(async (sql, params) => (await t.query(sql, params as any[])).rows as any)) as any,
    close: () => lite.close(),
  };
}

export async function migrate(db: Db) {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../migrations');
  await db.q('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now())');
  const done = new Set((await db.q('SELECT name FROM schema_migrations')).map((r) => r.name));
  for (const f of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) {
    if (done.has(f)) continue;
    const statements = (await readFile(path.join(dir, f), 'utf8')).replace(/^\s*--.*$/gm, '').split(/;\s*(?:\r?\n|$)/).map((s) => s.trim()).filter(Boolean);
    await db.tx(async (q) => {
      for (const s of statements) await q(s);
      await q('INSERT INTO schema_migrations (name) VALUES ($1)', [f]);
    });
  }
}

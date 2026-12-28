import { DatabaseSync } from 'node:sqlite';
import { sqliteDb } from '../src/sqlite.ts';

/** The same adapter Cloudflare uses, on Node's own SQLite. */
export function memorySqlite() {
  const d = new DatabaseSync(':memory:');
  return sqliteDb({
    exec: (sql, params) => d.prepare(sql).all(...(params as any[])) as any,
    async transaction(fn) { d.exec('BEGIN'); try { const r = await fn(); d.exec('COMMIT'); return r; } catch (e) { d.exec('ROLLBACK'); throw e; } },
  });
}

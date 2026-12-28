import type { Db } from './db.ts';

/** Applies each migration once, in name order. */
export async function applyMigrations(db: Db, files: [name: string, sql: string][]) {
  await db.q('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now())');
  const done = new Set((await db.q('SELECT name FROM schema_migrations')).map((r) => r.name));
  for (const [name, sql] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (done.has(name)) continue;
    const statements = sql.replace(/^\s*--.*$/gm, '').split(/;\s*(?:\r?\n|$)/).map((s) => s.trim()).filter(Boolean);
    await db.tx(async (q) => {
      for (const s of statements) await q(s);
      await q('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
    });
  }
}

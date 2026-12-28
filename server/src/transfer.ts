// Moves every record between databases as plain JSON. Used for backups and for the move to Cloudflare.
import type { Db } from './db.ts';

// Parents before children, so foreign keys hold while loading. Sessions are left out: people sign in again.
export const TABLES = ['branches', 'users', 'settings', 'stages', 'lead_sources', 'projects', 'project_phases', 'units', 'media', 'clients', 'consents', 'leads', 'activities',
  'followups', 'bookings', 'payments', 'documents', 'voice_calls', 'voice_turns', 'audit_log'] as const;
export interface Dump { version: 1; exported_at: string; tables: Record<string, Record<string, unknown>[]>; files: Record<string, string> }

export async function dump(db: Db, file: ((key: string) => Promise<Buffer>) | null): Promise<Dump> {
  const out: Dump = { version: 1, exported_at: new Date().toISOString(), tables: {}, files: {} };
  for (const t of TABLES) out.tables[t] = await db.q(`SELECT * FROM ${t}`);
  if (file) for (const k of fileKeys(out)) out.files[k] = (await file(k)).toString('base64');
  return out;
}
export const fileKeys = (d: Dump) => [...d.tables.media, ...d.tables.documents].map((r) => r.storage_key as string);
export const counts = (d: Dump) => Object.fromEntries([...TABLES.map((t) => [t, d.tables[t]?.length ?? 0]), ['files', fileKeys(d).length]]);

/** Fills an empty database. Files are stored separately. Ids are kept, so every link between records survives. */
export async function load(db: Db, d: Dump) {
  await db.tx(async (q) => {
    if ((await q('SELECT 1 FROM users LIMIT 1')).length) throw new Error('This database already has users. A backup loads only into an empty one.');
    for (const t of ['settings', 'stages', 'lead_sources']) await q(`DELETE FROM ${t}`);
    for (const t of TABLES) for (const row of d.tables[t] ?? []) {
      const cols = Object.keys(row);
      if (!cols.every((c) => /^[a-z_0-9]+$/.test(c))) throw new Error(`Bad column name in ${t}`);
      await q(`INSERT INTO ${t} (${cols}) VALUES (${cols.map((_, i) => `$${i + 1}`)})`, Object.values(row));
    }
  });
}

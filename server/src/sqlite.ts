// Runs the CRM's PostgreSQL on SQLite, which is what a Cloudflare Durable Object stores data in.
// It covers the SQL this project uses, not PostgreSQL in general: test/api.sqlite.test.ts runs the whole API suite through it.
import type { Db, Q } from './db.ts';

export interface SqliteDriver { exec(sql: string, params: unknown[]): Record<string, unknown>[]; transaction<T>(fn: () => Promise<T>): Promise<T> }

const NOW = `strftime('%Y-%m-%dT%H:%M:%fZ','now')`;
const cache = new Map<string, string>();
let indexes = 0;

export function translate(sql: string): string {
  const hit = cache.get(sql);
  if (hit) return hit;
  let s = sql.trim();
  if (/^CREATE TABLE/i.test(s)) s = s
    .replace(/\bint GENERATED ALWAYS AS IDENTITY PRIMARY KEY/g, 'INTEGER PRIMARY KEY').replace(/text\[\] NOT NULL DEFAULT '\{(\w+)\}'/g, `TEXT NOT NULL DEFAULT '["$1"]'`)
    .replace(/\btimestamptz\b/g, 'TEXT').replace(/\bjsonb\b/g, 'TEXT').replace(/\bboolean\b/g, 'INTEGER').replace(/\bdouble precision\b/g, 'REAL')
    .replace(/\bnumeric\(\d+,\d+\)/g, 'NUMERIC').replace(/(\w+) date\b/g, '$1 TEXT').replace(/DEFAULT now\(\)/g, `DEFAULT (${NOW})`);
  s = s.replace(/^CREATE INDEX ON (\w+)/i, (_, t) => `CREATE INDEX ix_${t}_${++indexes} ON ${t}`)
    .replace(/to_char\((\S+) AT TIME ZONE 'Asia\/Kolkata',\s*'YYYY-MM(-DD)?'\)/g, (_, c, d) => `strftime('%Y-%m${d ? '-%d' : ''}', ${c}, '+330 minutes')`)
    .replace(/now\(\)\s*([+-])\s*interval '(\d+ \w+)'/g, `strftime('%Y-%m-%dT%H:%M:%fZ','now','$1$2')`).replace(/\bnow\(\)/g, NOW)
    .replace(/(\$\d+)::text = ANY\((\S+?)\)/g, 'EXISTS (SELECT 1 FROM json_each($2) WHERE value = $1)')
    .replace(/split_part\((\w+), '(.)', 1\)/g, `substr($1, 1, instr($1 || '$2', '$2') - 1)`)
    .replace(/::(int|text|jsonb|numeric)\b/g, '').replace(/\s+FOR UPDATE( OF \w+)?( SKIP LOCKED)?/g, '')
    .replace(/\bI?LIKE (\$\d+)/g, `LIKE $1 ESCAPE '\\'`).replace(/\$(\d+)/g, '?$1');
  if (/::\w|\binterval '|date_trunc|LATERAL|generate_series|AT TIME ZONE/.test(s)) throw new Error(`SQL not supported on SQLite: ${s.slice(0, 120)}`);
  // Lists build their WHERE clause from fixed parts, so there are few distinct statements; the cap is only a safeguard.
  if (cache.size > 2000) cache.clear();
  cache.set(sql, s);
  return s;
}

const bind = (v: unknown) => v === undefined || v === null ? null : typeof v === 'boolean' ? Number(v) : v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v) : v;

// SQLite has no boolean, timestamp or JSON type, so values get their types back by column name.
const BOOL = new Set(['active', 'client_confirmed', 'has_key', 'opted_out']);
const JSONS = new Set(['value', 'layout', 'geom', 'meta', 'compliance', 'detail', 'languages']);
const TIME = /_at$|^(next_followup|last_activity|last_active)$/;
function revive(row: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (typeof v === 'number') out[k] = BOOL.has(k) ? v !== 0 : Number.isInteger(v) ? v : Number(v.toFixed(8)); // decimals are binary here, so drop the float noise in sums
    else if (typeof v === 'string' && TIME.test(k)) out[k] = new Date(v);
    // "state" is a conversation on voice_calls and an Indian state everywhere else.
    else if (typeof v === 'string' && (JSONS.has(k) || (k === 'state' && 'compliance' in row))) out[k] = JSON.parse(v);
    else out[k] = v;
  }
  return out;
}
const CODES: [RegExp, string][] = [[/UNIQUE constraint failed/i, '23505'], [/FOREIGN KEY constraint failed/i, '23503'], [/CHECK constraint failed/i, '23514']];

export function sqliteDb(d: SqliteDriver): Db {
  const run: Q = async (sql, params = []) => {
    try { return d.exec(translate(sql), params.map(bind)).map(revive) as any; } catch (e: any) {
      const code = CODES.find(([r]) => r.test(String(e?.message)))?.[1];
      throw code ? Object.assign(new Error(e.message), { code }) : e;
    }
  };
  // There is one connection, so a query from another request must wait until an open transaction has finished.
  let tail: Promise<unknown> = Promise.resolve(), open = 0;
  return {
    q: async (sql, params) => { while (open) await tail; return run(sql, params); },
    tx(fn) {
      open++;
      const mine = tail.then(() => d.transaction(() => fn(run)));
      tail = mine.then(() => {}, () => {}).then(() => { open--; });
      return mine;
    },
    close: async () => {},
  };
}

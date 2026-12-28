// The CRM on Cloudflare. The Worker passes /api requests to one Durable Object, which holds the database, the uploaded files and the scheduler.
// The web app itself is served as static assets and never reaches this code.
import { createServer, type Server } from 'node:http';
import { handleAsNodeRequest } from 'cloudflare:node';
import { DurableObject } from 'cloudflare:workers';
import type { Db } from './db.ts';
import { buildApp } from './app.ts';
import { putFile, read, useFileStore } from './files.ts';
import { safeEqual } from './lib.ts';
import { applyMigrations } from './migrate.ts';
import { sqliteDb } from './sqlite.ts';
import { counts, dump, load, type Dump } from './transfer.ts';
import { tick } from './voice.ts';
// One line per file in server/migrations.
import m001 from '../migrations/001_init.sql';
const MIGRATIONS: [string, string][] = [['001_init.sql', m001]];

interface Env { CRM: DurableObjectNamespace<Crm>; DATABASE: string }
const PORT = 8080, CHUNK = 1_000_000, MINUTE = 60_000; // a stored row may not pass 2 MB

// Fastify compiles its routes with "new Function", which Workers allow only while starting, so the app is built before the database is known.
let live: Db, server!: Server;
const app = await buildApp({ q: (s, p) => live.q(s, p), tx: (f) => live.tx(f), close: async () => {} }, { apiOnly: true, serverFactory: (handler) => (server = createServer(handler)) });
await app.ready();
server.listen(PORT);

export class Crm extends DurableObject<Env> {
  private uploads: Promise<void> = Promise.resolve();
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const { storage } = ctx, { sql } = storage;
    live = sqliteDb({ exec: (s, p) => sql.exec(s, ...(p as any[])).toArray() as any, transaction: (fn) => storage.transaction(fn) });
    useFileStore({
      async put(key, data) {
        storage.transactionSync(() => {
          sql.exec('DELETE FROM file_chunks WHERE key = ?', key);
          for (let n = 0; n * CHUNK < data.length; n++) sql.exec('INSERT INTO file_chunks (key,n,data) VALUES (?,?,?)', key, n, new Uint8Array(data.subarray(n * CHUNK, (n + 1) * CHUNK)).buffer);
        });
      },
      async get(key) {
        const parts = [...sql.exec('SELECT data FROM file_chunks WHERE key = ? ORDER BY n', key)].map((r) => Buffer.from(r.data as ArrayBuffer));
        if (!parts.length) throw new Error('A stored file is missing');
        return Buffer.concat(parts);
      },
    });
    ctx.blockConcurrencyWhile(async () => {
      sql.exec('CREATE TABLE IF NOT EXISTS file_chunks (key TEXT NOT NULL, n INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (key, n)) WITHOUT ROWID');
      await applyMigrations(live, MIGRATIONS);
      if ((await storage.getAlarm()) === null) await storage.setAlarm(Date.now() + MINUTE);
    });
  }

  /** Expires holds and starts due calls, once a minute. */
  async alarm() {
    await this.ctx.storage.setAlarm(Date.now() + MINUTE);
    try { await tick(live, (e) => console.error(e)); } catch (e) { console.error(e); }
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url), limit = (Number(process.env.MAX_UPLOAD_MB) || 20) * 1e6 + 100_000;
    if (Number(req.headers.get('content-length') ?? 0) > limit) return Response.json({ error: `The file is larger than ${process.env.MAX_UPLOAD_MB || 20} MB`, code: 'too_large' }, { status: 413 });
    if (url.pathname.startsWith('/api/maintenance/')) return this.maintenance(req, url);
    // Fastify trusts this header for rate limits, so whatever the visitor sent is replaced by the address Cloudflare saw.
    const headers = new Headers(req.headers);
    headers.set('x-forwarded-for', req.headers.get('cf-connecting-ip') ?? '127.0.0.1');
    const run = () => handleAsNodeRequest(PORT, new Request(req, { headers })) as Promise<Response>;
    // Uploads are checked in memory, so they take turns: several at once could pass the 128 MB limit and restart the CRM.
    if (!req.headers.get('content-type')?.startsWith('multipart/')) return run();
    const mine = this.uploads.then(run);
    this.uploads = mine.then(() => {}, () => {});
    return mine;
  }

  /** Backup and first load, for the scripts in cloudflare-data.ts. Closed unless the MAINTENANCE_KEY secret is set. */
  private async maintenance(req: Request, url: URL): Promise<Response> {
    const want = process.env.MAINTENANCE_KEY ?? '';
    if (want.length < 32 || !safeEqual(req.headers.get('x-maintenance-key') ?? '', want)) return Response.json({ error: 'Not found', code: 'not_found' }, { status: 404 });
    const what = `${req.method} ${url.pathname.slice('/api/maintenance/'.length)}`, key = url.searchParams.get('key') ?? '';
    try {
      // Files travel one at a time, so a large library never has to fit in memory.
      if (what === 'GET export') return Response.json(await dump(live, null));
      if (what === 'GET file') return new Response(new Uint8Array(await read(key)));
      if (what === 'POST load') { const d = (await req.json()) as Dump; await load(live, d); return Response.json(counts(await dump(live, null))); }
      if (what === 'PUT file') {
        await putFile(key, Buffer.from(await req.arrayBuffer()));
        return Response.json({ ok: true });
      }
    } catch (e: any) { return Response.json({ error: String(e?.message ?? e) }, { status: 409 }); }
    return Response.json({ error: 'Not found', code: 'not_found' }, { status: 404 });
  }
}

export default {
  fetch: (req, env) => env.CRM.get(env.CRM.idFromName(env.DATABASE), { locationHint: 'apac' }).fetch(req),
} satisfies ExportedHandler<Env>;

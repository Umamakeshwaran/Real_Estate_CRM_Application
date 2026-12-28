import { migrate, openDb } from './db.ts';
import { buildApp } from './app.ts';
import { tick } from './voice.ts';

const db = await openDb();
await migrate(db);
const app = await buildApp(db, { logger: true });
let busy = false;
const timer = setInterval(async () => {
  if (busy) return;
  busy = true;
  try { await tick(db, (e) => app.log.error(e)); } catch (e) { app.log.error(e); } finally { busy = false; }
}, 30_000);
for (const s of ['SIGINT', 'SIGTERM'] as const) process.once(s, async () => { clearInterval(timer); await app.close(); await db.close(); process.exit(0); });
await app.listen({ port: Number(process.env.PORT) || 4000, host: process.env.HOST ?? (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1') });

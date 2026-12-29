// npm run voice:demo
// Starts a temporary CRM in memory with made-up clients, plus the voice server. Nothing is saved, no phone rings, and your own CRM is not touched.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';
delete process.env.ANTHROPIC_API_KEY; // the demo uses the fixed script and sends nothing to any outside service
const secret = (process.env.VOICE_BRIDGE_SECRET = randomBytes(24).toString('hex'));
const { openDb, migrate } = await import('../server/src/db.ts'), { seed } = await import('../server/src/seed.ts'), { buildApp } = await import('../server/src/app.ts'), { scheduleCall } = await import('../server/src/voice.ts');

const db = await openDb('', 'memory');
await migrate(db); await seed(db, randomBytes(12).toString('hex'));
const leads = await db.q(`SELECT l.id, l.client_id FROM leads l JOIN clients c ON c.id = l.client_id WHERE l.stage_key = 'contacted' AND c.opted_out_at IS NULL ORDER BY l.id LIMIT 6`);
await db.q('DELETE FROM voice_turns'); await db.q('DELETE FROM voice_calls');
const watch = new Map<number, string>();
for (const [i, language] of ['en', 'ta', 'hi', 'en', 'ta', 'hi'].entries()) {
  const name = `Demo client ${i + 1}`, { id: leadId, client_id } = leads[i];
  await db.q('UPDATE clients SET name = $2 WHERE id = $1', [client_id, name]);
  await db.q(`INSERT INTO consents (client_id,basis,origin,evidence,notice_version,obtained_at) VALUES ($1,'explicit','client_initiated','Made-up demo client','v1',now() - interval '1 minute')`, [client_id]);
  const call = await scheduleCall(db.q, { leadId, purpose: 'requirements', language, at: new Date((Math.floor(Date.now() / 864e5) + 2) * 864e5 + 6.5 * 36e5), userId: 1 });
  await db.q(`UPDATE voice_calls SET status = 'ready' WHERE id = $1`, [call.id]);
  watch.set(call.id, name);
}
const app = await buildApp(db);
await app.listen({ port: Number(process.env.DEMO_CRM_PORT) || 4100, host: '127.0.0.1' }).catch((e) => {
  if (e.code !== 'EADDRINUSE') throw e;
  console.error('\nThe demo is already running, probably in another terminal tab. Press Ctrl+C there, then try again.\n');
  process.exit(1);
});
const { port } = app.server.address() as { port: number }, windows = process.platform === 'win32';
const python = path.join(import.meta.dirname, '.venv-ears', windows ? 'Scripts/python.exe' : 'bin/python');
const earsPort = process.env.EARS_PORT ?? '8101', tamil = existsSync(path.join(import.meta.dirname, 'models/indicconformer-ta/model.onnx'));
const listens = existsSync(python) && existsSync(path.join(import.meta.dirname, 'models/whisper-small.en/model.bin'));
const ears = listens ? spawn(python, ['worker.py', 'hear-pc'], { cwd: import.meta.dirname, stdio: ['ignore', 'ignore', 'inherit'] }) : null;
ears?.on('exit', (code) => { if (code) console.error('The listening program stopped. Is port ' + earsPort + ' already in use?'); });
process.on('exit', () => ears?.kill());
// Questions such as "where is it?" are recognised by a small language model in Ollama, when it is there. Without it the call follows the fixed script.
const mindUrl = 'http://127.0.0.1:11434', mindModel = process.env.MIND_MODEL ?? 'gemma4:e2b';
const mind = await fetch(`${mindUrl}/api/tags`, { signal: AbortSignal.timeout(2000) }).then((r) => r.json()).then((d: any) => d.models.some((m: any) => m.name === mindModel)).catch(() => false);
// Staff phone test: read only for the voice server, from a file that never goes to GitHub. Without it no phone can ring.
const file = path.join(import.meta.dirname, '.env'), LINE = ['PLIVO_AUTH_ID', 'PLIVO_AUTH_TOKEN', 'PLIVO_NUMBER', 'STAFF_NUMBERS', 'PHONE_PUBLIC_URL', 'PHONE_PORT'];
const line = existsSync(file) ? Object.fromEntries(Object.entries(parseEnv(readFileSync(file, 'utf8'))).filter(([k, v]) => LINE.includes(k) && v)) : {};
const voice = spawn(listens ? python : windows ? 'py' : 'python3', ['server.py'], { cwd: import.meta.dirname, stdio: 'inherit', env: { ...process.env, ...line, CRM_URL: `http://127.0.0.1:${port}`, VOICE_BRIDGE_SECRET: secret, ...(mind && { MIND_URL: mindUrl, MIND_MODEL: mindModel }), ...(listens && { EARS_URL: `http://127.0.0.1:${earsPort}`, EARS_LANGUAGES: tamil ? 'en,ta' : 'en' }), VOICE_URL: process.env.VOICE_URL ?? (windows ? 'windows' : '') } });
voice.on('error', () => { console.error('Python was not found. Install Python 3.11 or newer, then: py -m pip install aiohttp numpy'); process.exit(1); });
voice.on('exit', (code) => process.exit(code ?? 0));
for (const s of ['SIGINT', 'SIGTERM'] as const) process.once(s, () => { voice.kill(); process.exit(0); });
console.log(`\nTest phone: http://127.0.0.1:${process.env.PORT ?? 8100}${listens ? `\n${tamil ? 'English and Tamil' : 'English'} calls listen to your microphone after about 15 seconds of loading. Open this address in Chrome or Edge.` : ''}\n${mind ? 'Clients can ask questions. The answers come from the CRM.' : `Questions from clients are not recognised: start Ollama with ${mindModel} first.`}\nPress Ctrl+C to stop. After each call, every line and what the CRM saved appear here. This is for made-up demo clients only.\n`);

setInterval(async () => {
  for (const c of await db.q(`SELECT v.id, v.summary, l.id lead, s.name stage FROM voice_calls v JOIN leads l ON l.id = v.lead_id JOIN stages s ON s.key = l.stage_key WHERE v.status = 'completed'`)) {
    if (!watch.has(c.id)) continue;
    const [f] = await db.q(`SELECT title, to_char(due_at AT TIME ZONE 'Asia/Kolkata', 'Dy DD Mon, HH24:MI') due FROM followups WHERE lead_id = $1 AND status = 'pending' ORDER BY id DESC LIMIT 1`, [c.lead]);
    const said = await db.q('SELECT speaker, text FROM voice_turns WHERE call_id = $1 ORDER BY id', [c.id]);
    console.log(`${watch.get(c.id)}\n${said.map((t) => `  ${t.speaker === 'client' ? 'Client heard as' : 'Assistant'}: ${t.text}`).join('\n')}\n  ---\n  Summary: ${c.summary}\n  Status: ${c.stage}\n  Next follow-up: ${f ? `${f.title}, ${f.due}` : 'none'}\n`);
    watch.delete(c.id);
  }
}, 1000);

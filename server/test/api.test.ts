import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { migrate, openDb, type Db } from '../src/db.ts';
import { buildApp, type App } from '../src/app.ts';
import { seed } from '../src/seed.ts';
import { tick } from '../src/voice.ts';
import { memorySqlite } from './memory-sqlite.ts';

let db: Db, app: App, dir: string; const PW = 'test-password-1', jar: Record<string, string> = {};
before(async () => {
  delete process.env.ANTHROPIC_API_KEY; delete process.env.DATABASE_URL;
  process.env.VOICE_BRIDGE_SECRET = 'bridge'; process.env.WHATSAPP_APP_SECRET = 'wa';
  process.env.STORAGE_DIR = dir = await mkdtemp(path.join(tmpdir(), 'manai-'));
  db = process.env.TEST_DB === 'sqlite' ? memorySqlite() : await openDb('', 'memory'); await migrate(db); await seed(db, PW); app = await buildApp(db);
  for (const u of ['admin', 'chennai.manager', 'divya', 'joseph', 'ananya']) {
    const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: `${u}@demo.manai.test`, password: PW } });
    assert.equal(r.statusCode, 200); jar[u] = r.cookies[0].value;
  }
});
after(async () => { await app.close(); await db.close(); await rm(dir, { recursive: true, force: true }); });
const call = async (u: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, payload?: any) => {
  const r = await app.inject({ method, url: `/api${url}`, payload, headers: { 'x-requested-with': 'manai' }, cookies: { manai_session: jar[u] } });
  return { status: r.statusCode, body: r.headers['content-type']?.includes('json') ? r.json() : r.body };
};
let phone = 9000000000;
const newLead = async (u = 'divya', extra = {}) => { const r = await call(u, 'POST', '/leads', { name: 'Test Client', phone: String(++phone), source_key: 'manual', project_id: 1, ...extra }); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body as { id: number; client_id: number }; };
const freeUnit = async (project = 1) => (await db.q(`SELECT * FROM units WHERE project_id = $1 AND status = 'available' ORDER BY id LIMIT 1`, [project]))[0];
const middayTomorrow = () => { const d = new Date(Date.now() + 86_400_000); d.setUTCHours(6, 30, 0, 0); return d.toISOString(); };

test('sign-in, CSRF header and sign-out', async () => {
  assert.equal((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'admin@demo.manai.test', password: 'wrong' } })).statusCode, 401);
  assert.equal((await app.inject({ url: '/api/leads' })).statusCode, 401);
  assert.equal((await app.inject({ method: 'POST', url: '/api/leads', payload: {}, cookies: { manai_session: jar.admin } })).statusCode, 403);
});
test('every read endpoint answers for every role', async () => {
  for (const u of ['admin', 'chennai.manager', 'divya']) for (const p of ['/meta', '/dashboard', '/leads', '/leads?q=kar&stage=new&source=ads&project=1&agent=5', '/clients', '/clients?q=priya', '/projects', '/projects/1', '/followups', '/followups?status=all', '/bookings', '/reports', '/voice-calls'])
    { const r = await call(u, 'GET', p); assert.equal(r.status, 200, `${u} ${p} ${JSON.stringify(r.body)}`); }
  for (const p of ['/team', '/team/5/activity', '/audit', '/settings/calling', '/reports/leads.csv']) assert.equal((await call('admin', 'GET', p)).status, 200, p);
  for (const p of ['/team', '/audit', '/settings/calling', '/reports/leads.csv']) assert.equal((await call('divya', 'GET', p)).status, 403, p);
});
test('agents and branches cannot see each other', async () => {
  const l = await newLead('divya');
  for (const u of ['joseph', 'ananya']) {
    assert.equal((await call(u, 'GET', `/leads/${l.id}`)).status, 404);
    assert.equal((await call(u, 'PATCH', `/leads/${l.id}`, { interest: 'hot' })).status, 404);
    assert.equal((await call(u, 'POST', `/clients/${l.client_id}/opt-out`)).status, 404);
  }
  assert.equal((await call('chennai.manager', 'GET', `/leads/${l.id}`)).status, 200);
  assert.equal((await call('divya', 'PATCH', `/leads/${l.id}`, { assigned_to: 6 })).status, 403);
  assert.equal((await call('chennai.manager', 'PATCH', `/leads/${l.id}`, { assigned_to: 10 })).status, 400);
  assert.equal((await call('chennai.manager', 'PATCH', `/leads/${l.id}`, { assigned_to: 6 })).status, 200);
  assert.equal((await call('joseph', 'GET', `/leads/${l.id}`)).status, 200);
});
test('same phone and project joins the open lead', async () => {
  const p = String(++phone), a = await newLead('divya', { phone: p }), b = await newLead('divya', { phone: `+91 ${p}` });
  assert.equal(a.id, b.id);
  assert.equal((await call('joseph', 'POST', '/leads', { name: 'X', phone: p, source_key: 'manual', project_id: 1 })).status, 409);
});
test('stage rules', async () => {
  const l = await newLead();
  assert.equal((await call('divya', 'POST', `/leads/${l.id}/stage`, { stage: 'booking' })).body.code, 'needs_booking');
  assert.equal((await call('divya', 'POST', `/leads/${l.id}/stage`, { stage: 'not_interested' })).body.code, 'needs_reason');
  assert.equal((await call('divya', 'POST', `/leads/${l.id}/stage`, { stage: 'contacted' })).status, 200);
  assert.equal((await call('divya', 'POST', '/followups', { lead_id: l.id, kind: 'site_visit', title: 'Visit', due_at: middayTomorrow() })).status, 201);
  assert.equal((await call('divya', 'GET', `/leads/${l.id}`)).body.stage_key, 'site_visit');
});
test('booking life cycle with the RERA advance cap', async () => {
  const l = await newLead(), u = await freeUnit(), hold = await call('divya', 'POST', '/bookings', { lead_id: l.id, unit_id: u.id });
  assert.equal(hold.status, 201); const b = hold.body.id, today = new Date().toISOString().slice(0, 10);
  const pay = (amount: number, reference: string) => call('divya', 'POST', `/bookings/${b}/payments`, { amount, mode: 'upi', reference, paid_on: today });
  assert.equal((await call('chennai.manager', 'POST', `/bookings/${b}/agreement`, { agreement_date: today, agreement_no: 'A1' })).status, 409);
  assert.equal((await pay(u.price * 0.1 + 1, 'REF1')).body.code, 'rera_advance');
  assert.equal((await pay(u.price * 0.06, 'REF1')).status, 201);
  assert.equal((await pay(1000, 'REF1')).status, 409); // same reference twice
  assert.equal((await pay(u.price * 0.05, 'REF2')).body.code, 'rera_advance');
  assert.equal((await call('divya', 'GET', `/leads/${l.id}`)).body.stage_key, 'booking');
  assert.equal((await call('divya', 'POST', `/bookings/${b}/agreement`, { agreement_date: today, agreement_no: 'A1' })).status, 403);
  assert.equal((await call('chennai.manager', 'POST', `/bookings/${b}/agreement`, { agreement_date: today, agreement_no: 'A1' })).status, 200);
  assert.equal((await db.q('SELECT status FROM units WHERE id = $1', [u.id]))[0].status, 'sold');
  assert.equal((await call('chennai.manager', 'POST', `/bookings/${b}/register`, { registered_on: today })).status, 409);
  assert.equal((await pay(u.price * 0.94, 'REF3')).status, 201);
  assert.equal((await pay(5000, 'REF4')).status, 409);
  assert.equal((await call('chennai.manager', 'POST', `/bookings/${b}/register`, { registered_on: today })).status, 200);
  assert.equal((await call('divya', 'GET', `/leads/${l.id}`)).body.stage_key, 'closed');
  assert.equal((await call('admin', 'POST', `/bookings/${b}/cancel`, { reason: 'test' })).status, 409);
});
test('one unit, many buyers at once', async () => {
  const leads = await Promise.all([1, 2, 3, 4, 5].map(() => newLead())), u = await freeUnit();
  const r = await Promise.all(leads.map((l) => call('divya', 'POST', '/bookings', { lead_id: l.id, unit_id: u.id })));
  assert.deepEqual(r.map((x) => x.status).sort(), [201, 409, 409, 409, 409]);
  await assert.rejects(db.q(`INSERT INTO bookings (lead_id,unit_id,status,price) VALUES ($1,$2,'hold',1)`, [leads[0].id, u.id]));
});
test('no booking without RERA, no agent discounts, cancel frees the unit', async () => {
  const l = await newLead('divya', { project_id: 4 }), shop = await freeUnit(4);
  assert.equal((await call('divya', 'POST', '/bookings', { lead_id: l.id, unit_id: shop.id })).body.code, 'rera');
  const u = await freeUnit(), body = { lead_id: l.id, unit_id: u.id };
  assert.equal((await call('divya', 'POST', '/bookings', { ...body, price: u.price - 1000 })).body.code, 'discount');
  const h = await call('chennai.manager', 'POST', '/bookings', { ...body, price: u.price - 1000 }); assert.equal(h.status, 201);
  assert.equal((await call('chennai.manager', 'PATCH', `/units/${u.id}`, { price: 1 })).status, 409);
  assert.equal((await call('divya', 'POST', `/bookings/${h.body.id}/cancel`, { reason: 'changed mind' })).status, 200);
  assert.equal((await db.q('SELECT status FROM units WHERE id = $1', [u.id]))[0].status, 'available');
});
test('expired holds are released', async () => {
  const l = await newLead(), u = await freeUnit(), h = await call('divya', 'POST', '/bookings', { lead_id: l.id, unit_id: u.id });
  await db.q(`UPDATE bookings SET hold_expires_at = now() - interval '1 minute' WHERE id = $1`, [h.body.id]); await tick(db, (e) => assert.fail(String(e)));
  assert.equal((await db.q('SELECT status FROM units WHERE id = $1', [u.id]))[0].status, 'available');
});
test('AI call: consent, conversation, CRM update, opt-out, re-consent rule', async () => {
  const l = await newLead('divya', { language: 'en' }), at = middayTomorrow(), body = { purpose: 'requirements', language: 'en', at };
  assert.equal((await call('divya', 'POST', `/leads/${l.id}/voice-calls`, body)).body.code, 'compliance');
  assert.equal((await call('divya', 'POST', `/leads/${l.id}/voice-calls`, { ...body, language: 'te' })).body.code, 'language_needs_ai');
  const consent = (origin: string, basis = 'explicit') => call('divya', 'POST', `/clients/${l.client_id}/consents`, { basis, origin, evidence: 'Signed form at the site office' });
  assert.equal((await consent('agent_requested')).status, 201);
  const c = await call('divya', 'POST', `/leads/${l.id}/voice-calls`, body); assert.equal(c.status, 201, JSON.stringify(c.body));
  assert.equal((await call('joseph', 'GET', `/voice-calls/${c.body.id}`)).status, 404);
  assert.match((await call('divya', 'POST', `/voice-calls/${c.body.id}/start`)).body.text, /automated/);
  assert.equal((await call('divya', 'POST', `/voice-calls/${c.body.id}/start`)).status, 409);
  for (const text of ['yes', 'plot in Kelambakkam', '60 lakhs', 'Saturday, any time']) assert.equal((await call('divya', 'POST', `/voice-calls/${c.body.id}/turn`, { text })).status, 200);
  const done = (await call('divya', 'GET', `/voice-calls/${c.body.id}`)).body; assert.equal(done.outcome, 'visit_requested'); assert.equal(done.token, undefined); assert.match(done.summary, /₹60 lakh/);
  const lead = (await call('divya', 'GET', `/leads/${l.id}`)).body;
  assert.equal(lead.budget_max, 6e6); assert.equal(lead.interest, 'hot'); assert.equal(lead.stage_key, 'interested'); assert.ok(lead.followups.some((f: any) => /Saturday/.test(f.title)));
  // second call ends in an opt-out while a third is queued
  const c2 = await call('divya', 'POST', `/leads/${l.id}/voice-calls`, body), c3 = await call('divya', 'POST', `/leads/${l.id}/voice-calls`, body);
  assert.equal(c3.status, 201); assert.equal((await call('divya', 'POST', `/leads/${l.id}/voice-calls`, body)).body.code, 'compliance'); // 3 in 7 days
  await call('divya', 'POST', `/voice-calls/${c2.body.id}/start`); assert.equal((await call('divya', 'POST', `/voice-calls/${c2.body.id}/turn`, { text: 'stop calling me' })).body.end, true);
  assert.equal((await call('divya', 'GET', `/voice-calls/${c3.body.id}`)).body.status, 'cancelled');
  assert.equal((await consent('agent_requested')).body.code, 'reconsent');
  await consent('client_initiated', 'inquiry'); assert.ok((await call('divya', 'GET', `/leads/${l.id}`)).body.opted_out_at);
  assert.equal((await consent('client_initiated')).status, 201); assert.equal((await call('divya', 'GET', `/leads/${l.id}`)).body.opted_out_at, null);
});
test('a call scheduled before an opt-out is blocked when it starts', async () => {
  const l = await newLead(); await call('divya', 'POST', `/clients/${l.client_id}/consents`, { basis: 'explicit', origin: 'client_initiated', evidence: 'Website form' });
  const c = await call('divya', 'POST', `/leads/${l.id}/voice-calls`, { purpose: 'requirements', language: 'en', at: middayTomorrow() });
  await db.q('UPDATE consents SET revoked_at = $2 WHERE client_id = $1', [l.client_id, new Date()]);
  assert.ok((await call('divya', 'POST', `/voice-calls/${c.body.id}/start`)).body.blocked);
});
test('live mode cannot be switched on half configured; bridge needs its secret', async () => {
  const s = (await call('admin', 'GET', '/settings/calling')).body;
  assert.equal((await call('admin', 'PUT', '/settings/calling', { ...s, mode: 'live' })).body.code, 'not_ready');
  const [v] = await db.q(`SELECT token FROM voice_calls WHERE status = 'ready' LIMIT 1`), url = `/api/voice/bridge/${v.token}/start`;
  assert.equal((await app.inject({ method: 'POST', url })).statusCode, 401);
  assert.equal((await app.inject({ method: 'POST', url, headers: { 'x-bridge-secret': 'bridge' } })).statusCode, 200);
  const t = await app.inject({ method: 'POST', url: url.replace('start', 'turn'), headers: { 'x-bridge-secret': 'bridge' }, payload: { text: 'stop' } }); assert.equal(t.json().end, true);
});
test('voice server: books the visit, sets the next follow-up and reports failures', async () => {
  const ask = (method: 'GET' | 'POST', path: string, payload?: any, secret = 'bridge') => app.inject({ method, url: `/api/voice/bridge/${path}`, headers: { 'x-bridge-secret': secret }, payload });
  const ready = async () => {
    const l = await newLead('divya', { language: 'ta' }); await call('divya', 'POST', `/clients/${l.client_id}/consents`, { basis: 'explicit', origin: 'client_initiated', evidence: 'Website form' });
    const c = await call('divya', 'POST', `/leads/${l.id}/voice-calls`, { purpose: 'requirements', language: 'ta', at: middayTomorrow() });
    await db.q(`UPDATE voice_calls SET status = 'ready' WHERE id = $1`, [c.body.id]);
    const [{ token }] = await db.q('SELECT token FROM voice_calls WHERE id = $1', [c.body.id]);
    return { lead: l.id, token, get: async () => (await call('divya', 'GET', `/leads/${l.id}`)).body };
  };
  const a = await ready();
  assert.equal((await ask('GET', 'calls', undefined, 'wrong')).statusCode, 401);
  assert.ok((await ask('GET', 'calls')).json().some((c: any) => c.token === a.token && c.language === 'ta'));
  await ask('POST', `${a.token}/start`);
  for (const text of ['சரி', 'தாம்பரம் பக்கத்துல மனை', 'எழுபது லட்சம்', 'சனிக்கிழமை காலைல பத்தரை மணிக்கு']) assert.equal((await ask('POST', `${a.token}/turn`, { text })).json().end, false, text);
  assert.equal((await ask('POST', `${a.token}/turn`, { text: 'சரி' })).json().end, true);
  const lead = await a.get(), visit = lead.followups.find((f: any) => f.kind === 'site_visit');
  assert.equal(lead.stage_key, 'site_visit'); assert.equal(lead.budget_max, 7e6);
  const ist = new Date(+new Date(visit.due_at) + 330 * 60_000); assert.equal(ist.getUTCDay(), 6); assert.equal(ist.toISOString().slice(11, 16), '10:30');
  const b = await ready(); await ask('POST', `${b.token}/start`); assert.equal((await ask('POST', `${b.token}/end`, { reason: 'not_understood' })).statusCode, 200);
  assert.ok((await b.get()).followups.some((f: any) => /could not understand/.test(f.title)));
  // A question is labelled first, answered from the project, and left for the advisor when a person has to finish it.
  const d = await ready(); await db.q('UPDATE leads SET project_id = (SELECT min(id) FROM projects) WHERE id = $1', [d.lead]); await ask('POST', `${d.token}/start`);
  await ask('POST', `${d.token}/turn`, { text: 'சரி', can_label: true });
  const turns = async () => +(await db.q('SELECT count(*)::int n FROM voice_turns t JOIN voice_calls v ON v.id = t.call_id WHERE v.token = $1', [d.token]))[0].n, before = await turns();
  assert.match((await ask('POST', `${d.token}/turn`, { text: 'மனை எங்கே இருக்கு', can_label: true })).json().label, /which area/); assert.equal(await turns(), before);
  const [p] = await db.q('SELECT name, locality FROM projects ORDER BY id LIMIT 1');
  const told = (await ask('POST', `${d.token}/turn`, { text: 'மனை எங்கே இருக்கு', topic: 'location' })).json(); assert.ok(told.text.includes(p.name) && told.text.includes(p.locality)); assert.equal(told.end, false);
  assert.match((await ask('POST', `${d.token}/turn`, { text: 'என்ன விலை', topic: 'price' })).json().text, /ரூபாய்/);
  assert.equal((await ask('POST', `${d.token}/turn`, { text: 'x', topic: 'made_up' })).statusCode, 400);
  await ask('POST', `${d.token}/end`); assert.ok((await d.get()).followups.some((f: any) => f.title === 'Answer the client: மனை எங்கே இருக்கு'));
});
test('pressing 9 stops the calls before, during and after a conversation', async () => {
  const press = (token: string, key = '9', secret = 'bridge') => app.inject({ method: 'POST', url: `/api/voice/bridge/${token}/key`, headers: { 'x-bridge-secret': secret }, payload: { key } });
  const bridge = (token: string, path: string, payload: any = {}) => app.inject({ method: 'POST', url: `/api/voice/bridge/${token}/${path}`, headers: { 'x-bridge-secret': 'bridge' }, payload });
  const waiting = async () => {
    const l = await newLead('divya', { language: 'en' }); await call('divya', 'POST', `/clients/${l.client_id}/consents`, { basis: 'explicit', origin: 'client_initiated', evidence: 'Website form' });
    const book = async () => { const c = await call('divya', 'POST', `/leads/${l.id}/voice-calls`, { purpose: 'requirements', language: 'en', at: middayTomorrow() }); assert.equal(c.status, 201); return (await db.q('SELECT id, token FROM voice_calls WHERE id = $1', [c.body.id]))[0]; };
    return { now: await book(), later: await book(), lead: async () => (await call('divya', 'GET', `/leads/${l.id}`)).body, row: async (id: number) => (await db.q('SELECT status, outcome, summary FROM voice_calls WHERE id = $1', [id]))[0], turns: async (id: number) => (await db.q('SELECT text FROM voice_turns WHERE call_id = $1 ORDER BY id', [id])).map((t: any) => t.text) };
  };
  const a = await waiting(), tasks = (await a.lead()).followups.length; assert.match((await bridge(a.now.token, 'start', { keypad: true })).json().text, /Press 9/);
  assert.equal((await press(a.now.token, '9', 'wrong')).statusCode, 401); assert.equal((await press(a.now.token, '1')).statusCode, 400); assert.equal((await a.lead()).opted_out_at, null);
  await bridge(a.now.token, 'turn', { text: 'yes' });
  const r = (await press(a.now.token)).json(); assert.equal(r.end, true); assert.match(r.text, /not receive any more calls/);
  const l = await a.lead(); assert.ok(l.opted_out_at); assert.equal((await a.row(a.now.id)).outcome, 'opted_out'); assert.equal((await a.row(a.now.id)).status, 'completed'); assert.equal((await a.row(a.later.id)).status, 'cancelled');
  assert.ok(l.consents.every((c: any) => c.revoked_at)); assert.equal(l.followups.length, tasks);
  const n = (await a.turns(a.now.id)).length; await press(a.now.token); await bridge(a.now.token, 'end'); assert.equal((await a.turns(a.now.id)).length, n); assert.equal((await a.turns(a.now.id)).at(-2), 'Pressed 9');
  const b = await waiting(); await bridge(b.now.token, 'start'); await bridge(b.now.token, 'turn', { text: 'agent' }); assert.equal((await b.row(b.now.id)).status, 'completed');
  await press(b.now.token); assert.ok((await b.lead()).opted_out_at); assert.equal((await b.row(b.now.id)).outcome, 'opted_out'); assert.match((await b.row(b.now.id)).summary, /speak to a person.*pressed 9/); assert.equal((await b.row(b.later.id)).status, 'cancelled');
  const c = await waiting(); await press(c.now.token); assert.ok((await c.lead()).opted_out_at); assert.equal((await c.row(c.now.id)).status, 'cancelled'); assert.notEqual((await bridge(c.now.token, 'start')).statusCode, 200);
});
test('intake: website key and WhatsApp signature', async () => {
  const { key } = (await call('admin', 'POST', '/sources/website/intake-key')).body;
  const send = (k: string) => app.inject({ method: 'POST', url: '/api/intake/lead', headers: { 'x-intake-key': k }, payload: { name: 'Web Visitor', phone: '9000099999', project_id: 1, ai_call_consent: true } });
  assert.equal((await send('nope')).statusCode, 401); assert.equal((await send(key)).statusCode, 201); assert.equal((await send(key)).json().duplicate, true);
  const wa = (text: string, sig?: string) => { const payload = JSON.stringify({ entry: [{ changes: [{ value: { contacts: [{ wa_id: '919000099998', profile: { name: 'Wa User' } }], messages: [{ from: '919000099998', text: { body: text } }] } }] }] });
    return app.inject({ method: 'POST', url: '/api/intake/whatsapp', headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig ?? `sha256=${createHmac('sha256', 'wa').update(payload).digest('hex')}` }, payload }); };
  assert.equal((await wa('hi', 'sha256=bad')).statusCode, 401); assert.equal((await wa('Price for plots?')).statusCode, 200); await wa('STOP');
  const [c] = await db.q(`SELECT opted_out_at, (SELECT source_key FROM leads WHERE client_id = clients.id) src FROM clients WHERE phone = '+919000099998'`); assert.ok(c.opted_out_at); assert.equal(c.src, 'whatsapp');
});
test('uploads are checked by content and scoped', async () => {
  const [b] = await db.q(`SELECT b.id FROM bookings b JOIN leads l ON l.id = b.lead_id WHERE l.assigned_to = 5 LIMIT 1`);
  const up = (body: Buffer) => { const x = 'zzz'; return app.inject({ method: 'POST', url: `/api/bookings/${b.id}/documents?kind=receipt&title=Receipt`, cookies: { manai_session: jar.divya }, headers: { 'x-requested-with': 'manai', 'content-type': `multipart/form-data; boundary=${x}` },
    payload: Buffer.concat([Buffer.from(`--${x}\r\nContent-Disposition: form-data; name="file"; filename="a.pdf"\r\nContent-Type: application/pdf\r\n\r\n`), body, Buffer.from(`\r\n--${x}--\r\n`)]) }); };
  assert.equal((await up(Buffer.from('<script>'))).statusCode, 400); assert.equal((await up(Buffer.from('%PDF-1.4 test'))).statusCode, 201);
  const [d] = await db.q('SELECT id FROM documents ORDER BY id DESC LIMIT 1');
  assert.equal((await call('divya', 'GET', `/documents/${d.id}`)).status, 200); assert.equal((await call('ananya', 'GET', `/documents/${d.id}`)).status, 404);
});
test('erasure keeps no personal text', async () => {
  const l = await newLead('divya', { requirements: 'secret wish' }); await call('divya', 'POST', `/leads/${l.id}/activities`, { kind: 'note', body: 'secret note' });
  assert.equal((await call('divya', 'POST', `/clients/${l.client_id}/erase`)).status, 403); assert.equal((await call('admin', 'POST', `/clients/${l.client_id}/erase`)).status, 200);
  assert.ok(!JSON.stringify((await call('admin', 'GET', `/leads/${l.id}`)).body).match(/secret|Test Client|90000/));
});
test('admin settings', async () => {
  const { stages } = (await call('admin', 'GET', '/meta')).body; const next = stages.map(({ position, ...s }: any) => s);
  assert.equal((await call('admin', 'PUT', '/settings/stages', { stages: [...next.slice(0, 6), { key: 'loan_check', name: 'Loan Check', kind: 'open', active: true }, ...next.slice(6)] })).status, 200);
  assert.equal((await call('admin', 'PUT', '/settings/stages', { stages: next.map((s: any) => (s.key === 'interested' ? { ...s, active: false } : s)) })).status, 409);
  assert.equal((await call('admin', 'POST', '/team', { name: 'New Agent', email: 'New@demo.manai.test', role: 'agent', branch_id: 1, languages: ['ta'], password: 'long-enough-1' })).status, 201);
  assert.equal((await call('admin', 'PATCH', '/team/1', { active: false })).status, 409);
  assert.equal((await call('admin', 'PATCH', '/projects/4', { rera_status: 'registered' })).status, 400);
  assert.equal((await call('admin', 'PATCH', '/projects/2', { description: 'New text' })).status, 200); assert.equal((await call('admin', 'GET', '/projects/2')).body.gst_percent, 5);
  assert.equal((await call('admin', 'POST', '/projects/4/units', { units: [{ code: 'S-501', area_sqft: 500, rate_per_sqft: 9000 }] })).status, 201);
});

test('an approved layout can be loaded and its extent is worked out', async () => {
  const p = await call('admin', 'POST', '/projects', { branch_id: 1, name: 'Loaded Layout', kind: 'plots', address: 'Survey 12', locality: 'Tambaram', city: 'Chennai', state: 'Tamil Nadu', pincode: '600045', rera_status: 'applied' });
  assert.equal(p.status, 201);
  const url = `/projects/${p.body.id}`;
  assert.equal((await call('admin', 'PATCH', url, { layout: { roads: [{ x: 0, z: 10, w: 40, d: 8 }] } })).status, 200);
  assert.equal((await call('admin', 'POST', `${url}/units`, { units: [{ code: 'P-1', area_sqft: 1200, rate_per_sqft: 3000, geom: { x: 5, z: 0, w: 10, d: 12 } }] })).status, 201);
  const got = (await call('divya', 'GET', url)).body;
  assert.deepEqual(got.layout.bounds, { w: 40, d: 20, cz: 4 }); assert.equal(got.units[0].price, 3_600_000);
  assert.equal((await call('admin', 'PATCH', url, { layout: { roads: [{ x: 0, z: 0, w: -1, d: 8 }] } })).status, 400);
});

test('an administrator can reset a password, which signs that person out', async () => {
  const { id } = (await call('admin', 'POST', '/team', { name: 'Reset Me', email: 'reset@demo.manai.test', role: 'agent', branch_id: 1, languages: ['en'], password: 'first-password' })).body;
  const login = (password: string) => app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'reset@demo.manai.test', password } });
  jar.reset = (await login('first-password')).cookies[0].value;
  assert.equal((await call('chennai.manager', 'PATCH', `/team/${id}`, { password: 'second-password' })).status, 403);
  assert.equal((await call('admin', 'PATCH', `/team/${id}`, { password: 'short' })).status, 400);
  assert.equal((await call('admin', 'PATCH', `/team/${id}`, { password: 'second-password' })).status, 200);
  assert.equal((await call('reset', 'GET', '/leads')).status, 401);
  assert.equal((await login('first-password')).statusCode, 401); assert.equal((await login('second-password')).statusCode, 200);
  assert.ok(!JSON.stringify(await db.q('SELECT detail FROM audit_log')).includes('second-password'));
});

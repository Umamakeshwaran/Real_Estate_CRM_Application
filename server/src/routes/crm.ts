import { z } from 'zod';
import type { Db } from '../db.ts';
import type { App } from '../app.ts';
import { addConsent, createLead } from '../leads.ts';
import { audit, bad, clientFor, conflict, DAY, HttpError, istParts, leadFor, log, need, notFound, scope, setting, type User } from '../lib.ts';
import { LANGUAGES, aiReady } from '../dialogue.ts';
import { optOut } from '../voice.ts';

const id = (r: any) => z.coerce.number().int().parse(r.params.id);
const money = z.number().nonnegative().max(1e11).nullish();
const Fields = {
  project_id: z.number().int().nullish(), property_type: z.enum(['plots', 'apartments', 'villas', 'commercial']).nullish(),
  preferred_location: z.string().max(300).nullish(), budget_min: money, budget_max: money, requirements: z.string().max(4000).nullish(), timeline: z.string().max(200).nullish(),
  interest: z.enum(['hot', 'warm', 'cold']).nullish(),
};
const IST = 330 * 60_000;
const NEXT = `(SELECT min(f.due_at) FROM followups f WHERE f.lead_id = l.id AND f.status = 'pending') next_followup`;

/** Builds "a = $2, b = $3" from validated keys only. */
export function sets(body: Record<string, unknown>, params: unknown[]) {
  return Object.entries(body).filter(([, v]) => v !== undefined).map(([k, v]) => { params.push(v); return `${k} = $${params.length}`; }).join(', ');
}
async function assertAssignee(db: Db, u: User, assignee: number, branch: number) {
  const [a] = await db.q('SELECT id, branch_id, role FROM users WHERE id = $1 AND active', [assignee]);
  if (!a || (a.role !== 'admin' && a.branch_id !== branch)) throw bad('Choose someone from the same branch as the lead');
}

export async function crmRoutes(app: App, db: Db) {
  const { q } = db;
  app.get('/meta', async (req) => {
    const u = req.user;
    const [stages, sources, branches, projects, users, company, calling] = await Promise.all([
      q('SELECT key,name,position,kind,active FROM stages ORDER BY position'), q('SELECT key,name,active,branch_id,intake_key_hash IS NOT NULL has_key FROM lead_sources ORDER BY name'),
      q('SELECT * FROM branches ORDER BY id'), q('SELECT id,name,kind,city,branch_id,rera_status FROM projects WHERE active ORDER BY id'),
      q(`SELECT id,name,role,branch_id FROM users WHERE active AND ($1::int IS NULL OR branch_id = $1 OR role = 'admin') ORDER BY name`, [u.role === 'admin' ? null : u.branch_id]),
      setting(q, 'company'), setting(q, 'calling'),
    ]);
    return { me: u, max_upload_mb: Number(process.env.MAX_UPLOAD_MB) || null, stages, sources, branches, projects, users, company, voice: { mode: calling.mode, ai: aiReady(), languages: Object.entries(LANGUAGES).map(([key, l]) => ({ key, ...l })) } };
  });

  app.get('/dashboard', async (req) => {
    const p: unknown[] = [], s = scope(req.user, p);
    const [k] = await q(`SELECT count(*)::int total_leads,
        count(DISTINCT l.client_id) FILTER (WHERE st.kind IN ('open','booking'))::int active_clients,
        count(*) FILTER (WHERE l.project_id IS NOT NULL AND l.created_at > now() - interval '30 days')::int property_enquiries
      FROM leads l JOIN stages st ON st.key = l.stage_key WHERE ${s}`, p);
    const [f] = await q(`SELECT count(*) FILTER (WHERE f.status = 'pending')::int pending_followups, count(*) FILTER (WHERE f.status = 'pending' AND f.due_at < now())::int overdue,
        count(*) FILTER (WHERE f.kind = 'site_visit' AND f.status = 'done' AND f.completed_at > now() - interval '30 days')::int site_visits,
        count(*) FILTER (WHERE f.kind = 'site_visit' AND f.status = 'pending')::int visits_ahead
      FROM followups f JOIN leads l ON l.id = f.lead_id WHERE ${s}`, p);
    const [b] = await q(`SELECT count(*) FILTER (WHERE b.status IN ('booked','agreement','registered'))::int bookings,
        count(*) FILTER (WHERE b.status IN ('agreement','registered'))::int sales, COALESCE(sum(b.price) FILTER (WHERE b.status IN ('agreement','registered')),0) sales_value,
        count(*) FILTER (WHERE b.status = 'hold')::int holds
      FROM bookings b JOIN leads l ON l.id = b.lead_id WHERE ${s}`, p);
    // Twelve weeks, each starting on a Monday in India.
    const ist = new Date(Date.now() + IST), monday = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() - ((ist.getUTCDay() + 6) % 7)) - IST;
    const weeks = Array.from({ length: 12 }, (_, i) => new Date(monday - (11 - i) * 7 * DAY)), wp = [...p, weeks[0]];
    const [pipeline, sources, recent, today] = await Promise.all([
      q(`SELECT st.key, st.name, st.kind, count(l.id)::int n, COALESCE(sum(l.budget_max),0) value FROM stages st LEFT JOIN leads l ON l.stage_key = st.key AND ${s} WHERE st.active GROUP BY st.key ORDER BY st.position`, p),
      q(`SELECT so.name, count(*)::int n FROM leads l JOIN lead_sources so ON so.key = l.source_key WHERE ${s} GROUP BY so.name ORDER BY n DESC, so.name`, p),
      q<{ created_at: Date }>(`SELECT l.created_at FROM leads l WHERE ${s} AND l.created_at >= $${wp.length}`, wp),
      q(`SELECT f.id, f.kind, f.title, f.due_at, f.client_confirmed, f.lead_id, c.name client_name, c.phone, u.name agent, pr.name project
         FROM followups f JOIN leads l ON l.id = f.lead_id JOIN clients c ON c.id = l.client_id LEFT JOIN users u ON u.id = f.assigned_to LEFT JOIN projects pr ON pr.id = l.project_id
         WHERE ${s} AND f.status = 'pending' AND f.due_at < now() + interval '36 hours' ORDER BY f.due_at, f.id LIMIT 12`, p),
    ]);
    const trend = weeks.map((w) => ({ week: istParts(w).date, n: recent.filter((r) => +r.created_at >= +w && +r.created_at < +w + 7 * DAY).length }));
    return { kpi: { ...k, ...f, ...b }, pipeline, sources, trend, today };
  });

  app.get('/leads', async (req) => {
    const f = z.object({ q: z.string().max(100).optional(), stage: z.string().optional(), source: z.string().optional(), project: z.coerce.number().int().optional(), agent: z.coerce.number().int().optional(),
      page: z.coerce.number().int().min(1).default(1), size: z.coerce.number().int().min(1).max(200).default(50) }).parse(req.query);
    const p: unknown[] = [], w = [scope(req.user, p)];
    const add = (sql: string, v: unknown) => { p.push(v); w.push(sql.replaceAll('?', `$${p.length}`)); };
    if (f.q) add(`(c.name ILIKE ? OR c.phone LIKE ? OR l.preferred_location ILIKE ?)`, `%${f.q.replace(/[%_\\]/g, '\\$&')}%`);
    if (f.stage) add('l.stage_key = ?', f.stage);
    if (f.source) add('l.source_key = ?', f.source);
    if (f.project) add('l.project_id = ?', f.project);
    if (f.agent) add('l.assigned_to = ?', f.agent);
    const from = `FROM leads l JOIN clients c ON c.id = l.client_id LEFT JOIN projects pr ON pr.id = l.project_id LEFT JOIN users u ON u.id = l.assigned_to WHERE ${w.join(' AND ')}`;
    const [{ total }] = await q(`SELECT count(*)::int total ${from}`, p);
    const rows = await q(`SELECT l.id, l.client_id, c.name, c.phone, c.language, c.opted_out_at IS NOT NULL opted_out, l.stage_key, l.source_key, l.interest, l.property_type, l.preferred_location,
      l.budget_min, l.budget_max, l.assigned_to, u.name agent, pr.name project, l.created_at, l.stage_changed_at, ${NEXT} ${from} ORDER BY l.updated_at DESC, l.id DESC LIMIT ${f.size} OFFSET ${(f.page - 1) * f.size}`, p);
    return { total, rows };
  });

  app.post('/leads', async (req, reply) => {
    const b = z.object({ name: z.string().trim().min(1, 'Enter a name').max(120), phone: z.string().max(20), email: z.union([z.email(), z.literal('')]).nullish(), language: z.enum(Object.keys(LANGUAGES) as [string, ...string[]]).default('en'),
      city: z.string().max(80).nullish(), pincode: z.union([z.string().regex(/^[1-9]\d{5}$/, 'PIN code has 6 digits'), z.literal('')]).nullish(), source_key: z.string(), assigned_to: z.number().int().nullish(), ...Fields }).parse(req.body);
    const u = req.user;
    if (b.budget_min && b.budget_max && b.budget_min > b.budget_max) throw bad('The minimum budget is higher than the maximum');
    const r = await db.tx(async (t) => {
      const [pr] = b.project_id ? await t('SELECT branch_id FROM projects WHERE id = $1', [b.project_id]) : [];
      if (u.role !== 'admin' && pr && pr.branch_id !== u.branch_id) throw bad('That project belongs to another branch');
      const out = await createLead(t, { ...b, branch_id: u.branch_id, assigned_to: u.role === 'agent' ? u.id : b.assigned_to }, u.id);
      await audit(t, u.id, 'create', 'lead', out.id);
      return out;
    });
    const p: unknown[] = [r.id];
    const visible = (await q(`SELECT 1 FROM leads l WHERE l.id = $1 AND ${scope(u, p)}`, p)).length > 0;
    if (!visible) throw conflict('This client already has an open lead with a colleague. The enquiry was added to it.', 'other_owner');
    return reply.code(201).send(r);
  });

  app.get('/leads/:id', async (req) => {
    const lead = await leadFor(q, req.user, id(req));
    const [client, activities, followups, bookings, calls, consents] = await Promise.all([
      q('SELECT * FROM clients WHERE id = $1', [lead.client_id]).then((r) => r[0]),
      q('SELECT a.id, a.kind, a.body, a.meta, a.created_at, u.name user_name FROM activities a LEFT JOIN users u ON u.id = a.user_id WHERE a.lead_id = $1 ORDER BY a.created_at DESC, a.id DESC LIMIT 200', [lead.id]),
      q('SELECT f.*, u.name agent FROM followups f LEFT JOIN users u ON u.id = f.assigned_to WHERE f.lead_id = $1 ORDER BY (f.status = \'pending\') DESC, f.due_at, f.id', [lead.id]),
      q('SELECT b.id, b.status, b.price, un.code, p.name project FROM bookings b JOIN units un ON un.id = b.unit_id JOIN projects p ON p.id = un.project_id WHERE b.lead_id = $1 ORDER BY b.id DESC', [lead.id]),
      q('SELECT id, purpose, language, mode, status, scheduled_at, outcome, summary, block_reason FROM voice_calls WHERE lead_id = $1 ORDER BY scheduled_at DESC', [lead.id]),
      q('SELECT id, channel, basis, origin, evidence, dlt_ref, obtained_at, expires_at, revoked_at FROM consents WHERE client_id = $1 ORDER BY id DESC', [lead.client_id]),
    ]);
    return { ...lead, client, activities, followups, bookings, calls, consents };
  });

  app.patch('/leads/:id', async (req) => {
    const u = req.user, lead = await leadFor(q, u, id(req));
    const b = z.object({ ...Fields, assigned_to: z.number().int().optional() }).parse(req.body);
    if (b.assigned_to !== undefined && b.assigned_to !== lead.assigned_to) { need(u, 'admin', 'manager'); await assertAssignee(db, u, b.assigned_to, lead.branch_id); }
    if (b.project_id) { const [p] = await q('SELECT branch_id FROM projects WHERE id = $1', [b.project_id]); if (p?.branch_id !== lead.branch_id) throw bad('That project belongs to another branch'); }
    const lo = b.budget_min === undefined ? lead.budget_min : b.budget_min, hi = b.budget_max === undefined ? lead.budget_max : b.budget_max;
    if (lo && hi && lo > hi) throw bad('The minimum budget is higher than the maximum');
    await db.tx(async (t) => {
      const p: unknown[] = [lead.id], set = sets(b, p);
      if (!set) return;
      await t(`UPDATE leads SET ${set}, updated_at = now() WHERE id = $1`, p);
      if (b.assigned_to && b.assigned_to !== lead.assigned_to) {
        await t(`UPDATE followups SET assigned_to = $2 WHERE lead_id = $1 AND status = 'pending'`, [lead.id, b.assigned_to]);
        const [a] = await t('SELECT name FROM users WHERE id = $1', [b.assigned_to]);
        await log(t, lead.id, u.id, 'assign', `Assigned to ${a.name}`);
      } else await log(t, lead.id, u.id, 'edit', 'Requirements updated');
      await audit(t, u.id, 'update', 'lead', lead.id, b);
    });
    return { ok: true };
  });

  app.post('/leads/:id/stage', async (req) => {
    const u = req.user, lead = await leadFor(q, u, id(req));
    const b = z.object({ stage: z.string(), reason: z.string().trim().max(500).optional() }).parse(req.body);
    const [st] = await q('SELECT * FROM stages WHERE key = $1 AND active', [b.stage]);
    if (!st) throw bad('Unknown stage');
    if (st.key === lead.stage_key) return { ok: true };
    const live = await q(`SELECT status FROM bookings WHERE lead_id = $1 AND status IN ('booked','agreement','registered')`, [lead.id]);
    if ((st.kind === 'booking' || st.kind === 'won') && !live.length) throw conflict('Create the booking first. The stage then moves by itself.', 'needs_booking');
    if (['open', 'lost', 'paused'].includes(st.kind) && live.length) throw conflict('This lead has a live booking. Cancel the booking before moving it back.', 'has_booking');
    if (st.kind === 'lost' && !b.reason) throw bad('Say why the lead was lost', 'needs_reason');
    await db.tx(async (t) => {
      const [old] = await t('SELECT name FROM stages WHERE key = $1', [lead.stage_key]);
      await t('UPDATE leads SET stage_key = $2, lost_reason = $3, stage_changed_at = now(), updated_at = now() WHERE id = $1', [lead.id, st.key, st.kind === 'lost' ? b.reason : null]);
      if (st.kind === 'lost') await t(`UPDATE followups SET status = 'cancelled' WHERE lead_id = $1 AND status = 'pending'`, [lead.id]);
      await log(t, lead.id, u.id, 'stage', `${old.name} → ${st.name}${b.reason ? `: ${b.reason}` : ''}`, { from: lead.stage_key, to: st.key });
    });
    return { ok: true };
  });

  app.post('/leads/:id/activities', async (req, reply) => {
    const lead = await leadFor(q, req.user, id(req));
    const b = z.object({ kind: z.enum(['note', 'call', 'whatsapp', 'email', 'meeting']), body: z.string().trim().min(1, 'Write something first').max(4000) }).parse(req.body);
    await log(q, lead.id, req.user.id, b.kind, b.body);
    await q('UPDATE leads SET updated_at = now() WHERE id = $1', [lead.id]);
    return reply.code(201).send({ ok: true });
  });

  app.get('/clients', async (req) => {
    const f = z.object({ q: z.string().max(100).default(''), page: z.coerce.number().int().min(1).default(1) }).parse(req.query);
    const p: unknown[] = [`%${f.q.replace(/[%_\\]/g, '\\$&')}%`], s = scope(req.user, p);
    const where = `c.erased_at IS NULL AND (c.name ILIKE $1 OR c.phone LIKE $1 OR c.city ILIKE $1) AND EXISTS (SELECT 1 FROM leads l WHERE l.client_id = c.id AND ${s})`;
    const [{ total }] = await q(`SELECT count(*)::int total FROM clients c WHERE ${where}`, p);
    const rows = await q(`SELECT c.id, c.name, c.phone, c.city, c.language, c.opted_out_at IS NOT NULL opted_out, l.id lead_id, l.stage_key, u.name agent, l.budget_max, l.property_type, l.preferred_location, ${NEXT}, (SELECT max(a.created_at) FROM activities a WHERE a.lead_id = l.id) last_activity
      FROM clients c JOIN leads l ON l.id = (SELECT m.id FROM leads m WHERE m.client_id = c.id AND ${s.replace('l.', 'm.')} ORDER BY m.updated_at DESC, m.id DESC LIMIT 1) LEFT JOIN users u ON u.id = l.assigned_to WHERE ${where} ORDER BY c.name, c.id LIMIT 50 OFFSET ${(f.page - 1) * 50}`, p);
    return { total, rows };
  });
  app.patch('/clients/:id', async (req) => {
    const c = await clientFor(q, req.user, id(req));
    const b = z.object({ name: z.string().trim().min(1).max(120).optional(), email: z.union([z.email(), z.literal('')]).nullish(), language: z.string().refine((l) => l in LANGUAGES).optional(), address: z.string().max(400).nullish(), city: z.string().max(80).nullish(), state: z.string().max(80).nullish(),
      pincode: z.union([z.string().regex(/^[1-9]\d{5}$/, 'PIN code has 6 digits'), z.literal('')]).nullish() }).parse(req.body);
    const p: unknown[] = [c.id], set = sets(b, p);
    if (set) { await q(`UPDATE clients SET ${set} WHERE id = $1`, p); await audit(q, req.user.id, 'update', 'client', c.id, { fields: Object.keys(b) }); }
    return { ok: true };
  });
  app.post('/clients/:id/consents', async (req, reply) => {
    const c = await clientFor(q, req.user, id(req));
    const b = z.object({ channel: z.enum(['ai_voice', 'whatsapp', 'sms']).default('ai_voice'), basis: z.enum(['explicit', 'inquiry', 'booking']), origin: z.enum(['client_initiated', 'agent_requested']),
      evidence: z.string().trim().min(5, 'Say how and where the client agreed').max(500), dlt_ref: z.string().max(100).nullish() }).parse(req.body);
    await db.tx(async (t) => { await addConsent(t, c.id, { ...b, dlt_ref: b.dlt_ref || null }, req.user.id); await audit(t, req.user.id, 'consent', 'client', c.id, b); });
    return reply.code(201).send({ ok: true });
  });
  app.post('/clients/:id/opt-out', async (req) => {
    const c = await clientFor(q, req.user, id(req));
    await db.tx((t) => optOut(t, c.id, 'agent', req.user.id));
    return { ok: true };
  });
  // Data-protection erasure: personal details go, booking and money records stay.
  app.post('/clients/:id/erase', async (req) => {
    need(req.user, 'admin');
    const c = await clientFor(q, req.user, id(req));
    const live = await q(`SELECT 1 FROM bookings b JOIN leads l ON l.id = b.lead_id WHERE l.client_id = $1 AND b.status IN ('hold','booked','agreement','registered')`, [c.id]);
    if (live.length) throw conflict('This client has a live booking, so their records must be kept.');
    await db.tx(async (t) => {
      await optOut(t, c.id, 'erasure', req.user.id);
      await t(`UPDATE clients SET name = 'Erased client', phone = 'erased-' || id, email = NULL, address = NULL, city = NULL, pincode = NULL, erased_at = now() WHERE id = $1`, [c.id]);
      const leads = 'SELECT id FROM leads WHERE client_id = $1';
      await t(`UPDATE leads SET requirements = NULL, preferred_location = NULL, timeline = NULL WHERE client_id = $1`, [c.id]);
      await t(`UPDATE activities SET body = '[erased]', meta = '{}' WHERE lead_id IN (${leads}) AND kind <> 'stage'`, [c.id]);
      await t(`UPDATE activities SET body = split_part(body, ':', 1) WHERE lead_id IN (${leads}) AND kind = 'stage'`, [c.id]);
      await t(`UPDATE followups SET title = '[erased]', outcome = NULL, status = CASE WHEN status = 'pending' THEN 'cancelled' ELSE status END WHERE lead_id IN (${leads})`, [c.id]);
      await t(`DELETE FROM voice_turns WHERE call_id IN (SELECT id FROM voice_calls WHERE lead_id IN (${leads}))`, [c.id]);
      await t(`UPDATE voice_calls SET summary = NULL, state = '{}' WHERE lead_id IN (${leads})`, [c.id]);
      await t(`UPDATE consents SET evidence = '[erased]' WHERE client_id = $1`, [c.id]);
    });
    return { ok: true };
  });

  app.get('/followups', async (req) => {
    const f = z.object({ status: z.enum(['pending', 'done', 'all']).default('pending'), agent: z.coerce.number().int().optional() }).parse(req.query);
    const p: unknown[] = [], w = [scope(req.user, p)];
    if (f.status !== 'all') { p.push(f.status); w.push(`f.status = $${p.length}`); }
    if (f.agent) { p.push(f.agent); w.push(`f.assigned_to = $${p.length}`); }
    return q(`SELECT f.*, c.name client_name, c.phone, l.stage_key, u.name agent, pr.name project FROM followups f JOIN leads l ON l.id = f.lead_id JOIN clients c ON c.id = l.client_id
      LEFT JOIN users u ON u.id = f.assigned_to LEFT JOIN projects pr ON pr.id = l.project_id WHERE ${w.join(' AND ')} ORDER BY f.due_at ${f.status === 'pending' ? 'ASC' : 'DESC'}, f.id LIMIT 300`, p);
  });
  app.post('/followups', async (req, reply) => {
    const b = z.object({ lead_id: z.number().int(), kind: z.enum(['call', 'reminder', 'meeting', 'site_visit']), title: z.string().trim().min(1, 'Give it a title').max(200), due_at: z.coerce.date() }).parse(req.body);
    const lead = await leadFor(q, req.user, b.lead_id);
    if (+b.due_at < Date.now() - 60_000) throw bad('Choose a time in the future');
    await db.tx(async (t) => {
      await t('INSERT INTO followups (lead_id,kind,title,due_at,assigned_to,created_by) VALUES ($1,$2,$3,$4,$5,$6)', [lead.id, b.kind, b.title, b.due_at, lead.assigned_to ?? req.user.id, req.user.id]);
      await log(t, lead.id, req.user.id, 'followup', `Scheduled: ${b.title}`, { kind: b.kind, due_at: b.due_at });
      const to = b.kind === 'site_visit' ? 'site_visit' : 'followup';
      const early = b.kind === 'site_visit' ? ['new', 'contacted', 'interested', 'followup', 'no_response'] : ['contacted', 'interested'];
      if (early.includes(lead.stage_key) && (await t('SELECT 1 FROM stages WHERE key = $1 AND active', [to])).length)
        await t('UPDATE leads SET stage_key = $2, stage_changed_at = now(), updated_at = now() WHERE id = $1', [lead.id, to]);
    });
    return reply.code(201).send({ ok: true });
  });
  app.patch('/followups/:id', async (req) => {
    const b = z.object({ status: z.enum(['done', 'cancelled', 'no_show']).optional(), outcome: z.string().max(1000).optional(), due_at: z.coerce.date().optional() }).parse(req.body);
    const [f] = await q('SELECT * FROM followups WHERE id = $1', [id(req)]);
    if (!f) throw notFound('Follow-up');
    const lead = await leadFor(q, req.user, f.lead_id);
    if (f.status !== 'pending') throw conflict('This follow-up is already closed');
    if (b.due_at && +b.due_at < Date.now() - 60_000) throw bad('Choose a time in the future');
    await db.tx(async (t) => {
      if (b.due_at) { await t('UPDATE followups SET due_at = $2, client_confirmed = NULL WHERE id = $1', [f.id, b.due_at]); await log(t, lead.id, req.user.id, 'followup', `Rescheduled: ${f.title}`, { due_at: b.due_at }); }
      if (b.status) {
        await t('UPDATE followups SET status = $2, outcome = $3, completed_at = now() WHERE id = $1', [f.id, b.status, b.outcome ?? null]);
        await log(t, lead.id, req.user.id, f.kind === 'site_visit' ? 'site_visit' : 'followup', `${{ done: 'Completed', cancelled: 'Cancelled', no_show: 'Client did not come' }[b.status]}: ${f.title}${b.outcome ? `. ${b.outcome}` : ''}`);
        if (b.status === 'done' && f.kind === 'call' && lead.stage_key === 'new') await t(`UPDATE leads SET stage_key = 'contacted', stage_changed_at = now() WHERE id = $1`, [lead.id]);
      }
      await t('UPDATE leads SET updated_at = now() WHERE id = $1', [lead.id]);
    });
    return { ok: true };
  });

  const range = (req: any) => {
    const today = istParts(new Date()).date;
    const r = z.object({ from: z.iso.date().default(istParts(new Date(Date.now() - 90 * 86_400_000)).date), to: z.iso.date().default(today) }).parse(req.query);
    if (r.from > r.to) throw bad('The start date is after the end date');
    return r;
  };
  // Whole days in India, as instants.
  const span = (r: { from: string; to: string }): unknown[] => [new Date(`${r.from}T00:00:00+05:30`), new Date(+new Date(`${r.to}T00:00:00+05:30`) + DAY)];
  const between = (col: string, a: number) => `${col} >= $${a} AND ${col} < $${a + 1}`;
  app.get('/reports', async (req) => {
    const { from, to } = range(req), p = span({ from, to }), s = scope(req.user, p);
    const lin = `${s} AND ${between('l.created_at', 1)}`, bin = `${s} AND ${between('b.booked_at', 1)} AND b.status IN ('booked','agreement','registered')`;
    const has = `EXISTS (SELECT 1 FROM bookings b WHERE b.lead_id = l.id AND b.status IN ('booked','agreement','registered'))`;
    const visited = `EXISTS (SELECT 1 FROM followups f WHERE f.lead_id = l.id AND f.kind = 'site_visit' AND f.status = 'done')`;
    const contacted = `EXISTS (SELECT 1 FROM activities a WHERE a.lead_id = l.id AND a.kind IN ('call','whatsapp','email','meeting','site_visit','ai_call','followup'))`;
    const [conv, sources, agents, sales, byProject] = await Promise.all([
      q(`SELECT count(*)::int leads, count(*) FILTER (WHERE ${contacted})::int contacted, count(*) FILTER (WHERE ${visited})::int visited, count(*) FILTER (WHERE ${has})::int booked FROM leads l WHERE ${lin}`, p),
      q(`SELECT so.name, count(*)::int leads, count(*) FILTER (WHERE ${visited})::int visited, count(*) FILTER (WHERE ${has})::int booked FROM leads l JOIN lead_sources so ON so.key = l.source_key WHERE ${lin} GROUP BY so.name ORDER BY leads DESC, so.name`, p),
      q(`SELECT u.id, u.name, br.name branch, x.leads, x.visited, x.booked, COALESCE(y.value,0) value, y.n bookings, (SELECT count(*)::int FROM followups f WHERE f.assigned_to = u.id AND f.status = 'pending' AND f.due_at < now()) overdue
         FROM (SELECT l.assigned_to, count(*)::int leads, count(*) FILTER (WHERE ${visited})::int visited, count(*) FILTER (WHERE ${has})::int booked FROM leads l WHERE ${lin} GROUP BY 1) x
         JOIN users u ON u.id = x.assigned_to LEFT JOIN branches br ON br.id = u.branch_id
         LEFT JOIN (SELECT b.agent_id, sum(b.price) value, count(*)::int n FROM bookings b JOIN leads l ON l.id = b.lead_id WHERE ${bin} GROUP BY 1) y ON y.agent_id = u.id ORDER BY value DESC, booked DESC, u.id`, p),
      q(`SELECT to_char(b.booked_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month, count(*)::int n, sum(b.price) value FROM bookings b JOIN leads l ON l.id = b.lead_id WHERE ${bin} GROUP BY 1 ORDER BY 1`, p),
      q(`SELECT pr.name, count(*)::int n, sum(b.price) value FROM bookings b JOIN leads l ON l.id = b.lead_id JOIN units un ON un.id = b.unit_id JOIN projects pr ON pr.id = un.project_id WHERE ${bin} GROUP BY 1 ORDER BY 3 DESC`, p),
    ]);
    return { from, to, conversion: conv[0], sources, agents, sales, by_project: byProject };
  });
  app.get('/reports/leads.csv', async (req, reply) => {
    need(req.user, 'admin', 'manager');
    const { from, to } = range(req), p = span({ from, to }), s = scope(req.user, p);
    const rows = await q(`SELECT l.id, c.name client, c.phone, so.name source, st.name stage, pr.name project, u.name agent, l.budget_max, l.preferred_location, to_char(l.created_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD') created
      FROM leads l JOIN clients c ON c.id = l.client_id JOIN lead_sources so ON so.key = l.source_key JOIN stages st ON st.key = l.stage_key LEFT JOIN projects pr ON pr.id = l.project_id LEFT JOIN users u ON u.id = l.assigned_to
      WHERE ${s} AND ${between('l.created_at', 1)} ORDER BY l.id`, p);
    await audit(q, req.user.id, 'export', 'leads', '', { from, to, rows: rows.length });
    const cols = ['id', 'client', 'phone', 'source', 'stage', 'project', 'agent', 'budget_max', 'preferred_location', 'created'];
    // A leading = + - @ would run as a formula in Excel, so such text is prefixed.
    const cell = (v: unknown) => { let t = v == null ? '' : String(v); if (typeof v === 'string' && /^[=+\-@\t\r]/.test(t)) t = `'${t}`; return `"${t.replace(/"/g, '""')}"`; };
    return reply.type('text/csv; charset=utf-8').header('content-disposition', `attachment; filename="leads-${from}-${to}.csv"`)
      .send('\ufeff' + [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n'));
  });
}

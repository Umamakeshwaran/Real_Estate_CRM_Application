import { z } from 'zod';
import type { Db } from '../db.ts';
import type { App } from '../app.ts';
import { audit, bad, conflict, hashPassword, need, newToken, notFound, setting, sha256 } from '../lib.ts';
import { LANGUAGES } from '../dialogue.ts';
import { sets } from './crm.ts';

const id = (r: any) => z.coerce.number().int().parse(r.params.id);
const Member = z.object({ name: z.string().trim().min(2).max(120), email: z.email().transform((e) => e.toLowerCase()), phone: z.string().max(20).nullish(), role: z.enum(['admin', 'manager', 'agent']), branch_id: z.number().int().nullish(),
  languages: z.array(z.string().refine((l) => l in LANGUAGES)).min(1), rera_agent_no: z.string().max(80).nullish(), active: z.boolean().optional() });
const Password = z.string().min(10, 'Use at least 10 characters').max(200);

export async function adminRoutes(app: App, db: Db) {
  const { q } = db;
  app.get('/team', async (req) => {
    need(req.user, 'admin', 'manager');
    const all = req.user.role === 'admin';
    return q(`SELECT u.id, u.name, u.email, u.phone, u.role, u.branch_id, b.name branch, u.languages, u.rera_agent_no, u.active,
      (SELECT count(*)::int FROM leads l JOIN stages s ON s.key = l.stage_key WHERE l.assigned_to = u.id AND s.kind = 'open') open_leads,
      (SELECT count(*)::int FROM followups f WHERE f.assigned_to = u.id AND f.status = 'pending' AND f.due_at < now()) overdue,
      (SELECT count(*)::int FROM activities a WHERE a.user_id = u.id AND a.created_at > now() - interval '7 days') activities_7d,
      (SELECT count(*)::int FROM bookings k WHERE k.agent_id = u.id AND k.status IN ('booked','agreement','registered')) bookings,
      (SELECT max(a.created_at) FROM activities a WHERE a.user_id = u.id) last_active
      FROM users u LEFT JOIN branches b ON b.id = u.branch_id WHERE ($1 OR u.branch_id = $2) ORDER BY u.active DESC, u.role, u.name`, [all, req.user.branch_id]);
  });
  app.get('/team/:id/activity', async (req) => {
    need(req.user, 'admin', 'manager');
    return q(`SELECT a.id, a.kind, a.body, a.created_at, a.lead_id, c.name client_name FROM activities a JOIN leads l ON l.id = a.lead_id JOIN clients c ON c.id = l.client_id JOIN users u ON u.id = a.user_id
      WHERE a.user_id = $1 AND ($2 OR u.branch_id = $3) ORDER BY a.created_at DESC, a.id DESC LIMIT 30`, [id(req), req.user.role === 'admin', req.user.branch_id]);
  });
  app.post('/team', async (req, reply) => {
    need(req.user, 'admin');
    const { password, ...b } = Member.extend({ password: Password }).parse(req.body);
    if (b.role !== 'admin' && !b.branch_id) throw bad('Choose a branch');
    const [u] = await q('INSERT INTO users (name,email,phone,role,branch_id,languages,rera_agent_no,password_hash) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
      [b.name, b.email, b.phone || null, b.role, b.branch_id ?? null, b.languages, b.rera_agent_no || null, await hashPassword(password)]);
    await audit(q, req.user.id, 'create', 'user', u.id, { role: b.role });
    return reply.code(201).send(u);
  });
  app.patch('/team/:id', async (req) => {
    need(req.user, 'admin');
    const uid = id(req), { password, ...b } = Member.partial().extend({ password: Password.optional() }).parse(req.body);
    if (uid === req.user.id && (b.active === false || (b.role && b.role !== 'admin'))) throw conflict('You cannot remove your own admin access');
    const p: unknown[] = [uid], s = sets({ ...b, password_hash: password && (await hashPassword(password)) }, p);
    if (!s) return { ok: true };
    await db.tx(async (t) => {
      if (!(await t(`UPDATE users SET ${s} WHERE id = $1 RETURNING id`, p)).length) throw notFound('User');
      // A new password also signs the person out everywhere, in case the old one leaked.
      if (b.active === false || password) await t('DELETE FROM sessions WHERE user_id = $1', [uid]);
      await audit(t, req.user.id, password ? 'reset_password' : 'update', 'user', uid, b);
    });
    return { ok: true };
  });

  app.post('/branches', async (req, reply) => {
    need(req.user, 'admin');
    const b = z.object({ name: z.string().trim().min(2).max(80), city: z.string().trim().min(2).max(80), state: z.string().trim().min(2).max(80), pincode: z.string().regex(/^[1-9]\d{5}$/, 'PIN code has 6 digits').nullish() }).parse(req.body);
    return reply.code(201).send((await q('INSERT INTO branches (name,city,state,pincode) VALUES ($1,$2,$3,$4) RETURNING id', [b.name, b.city, b.state, b.pincode ?? null]))[0]);
  });
  app.put('/settings/company', async (req) => {
    need(req.user, 'admin');
    const b = z.object({ name: z.string().trim().min(1).max(80), tagline: z.string().max(120) }).parse(req.body);
    await q(`UPDATE settings SET value = $1::jsonb WHERE key = 'company'`, [JSON.stringify(b)]);
    return { ok: true };
  });
  app.get('/settings/booking', async () => setting(q, 'booking'));
  app.put('/settings/booking', async (req) => {
    need(req.user, 'admin');
    await q(`UPDATE settings SET value = $1::jsonb WHERE key = 'booking'`, [JSON.stringify(z.object({ hold_hours: z.number().int().min(1).max(720) }).parse(req.body))]);
    return { ok: true };
  });
  // Stage keys never change, so history stays readable after a rename or reorder.
  app.put('/settings/stages', async (req) => {
    need(req.user, 'admin');
    const { stages } = z.object({ stages: z.array(z.object({ key: z.string().regex(/^[a-z0-9_]{2,40}$/), name: z.string().trim().min(1).max(40), kind: z.enum(['open', 'booking', 'won', 'lost', 'paused']), active: z.boolean() })).min(3).max(30) }).parse(req.body);
    await db.tx(async (t) => {
      const old = new Map((await t('SELECT * FROM stages')).map((s) => [s.key, s]));
      for (const [i, s] of stages.entries()) {
        const was = old.get(s.key);
        if (was && was.kind !== s.kind) throw bad(`${was.name} cannot change type`);
        if (['new', 'booking', 'closed'].includes(s.key) && !s.active) throw bad(`${s.name} is needed by the system and cannot be hidden`);
        if (!s.active && (await t('SELECT 1 FROM leads WHERE stage_key = $1 LIMIT 1', [s.key])).length) throw conflict(`Move the leads out of ${s.name} first`);
        await t('INSERT INTO stages (key,name,position,kind,active) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (key) DO UPDATE SET name = EXCLUDED.name, position = EXCLUDED.position, active = EXCLUDED.active', [s.key, s.name, i + 1, s.kind, s.active]);
      }
      await audit(t, req.user.id, 'update', 'settings', 'stages');
    });
    return { ok: true };
  });
  app.post('/sources', async (req, reply) => {
    need(req.user, 'admin');
    const b = z.object({ key: z.string().regex(/^[a-z0-9_]{2,40}$/, 'Use small letters, numbers and _'), name: z.string().trim().min(2).max(60), branch_id: z.number().int().nullish() }).parse(req.body);
    await q('INSERT INTO lead_sources (key,name,branch_id) VALUES ($1,$2,$3)', [b.key, b.name, b.branch_id ?? null]);
    return reply.code(201).send({ ok: true });
  });
  // Shown once. Only its hash is stored; calling this again replaces the old key.
  app.post('/sources/:key/intake-key', async (req) => {
    need(req.user, 'admin');
    const key = `mk_${newToken()}`, k = (req.params as any).key;
    if (!(await q('UPDATE lead_sources SET intake_key_hash = $2 WHERE key = $1 RETURNING key', [k, sha256(key)])).length) throw notFound('Source');
    await audit(q, req.user.id, 'rotate_key', 'source', k);
    return { key };
  });
  app.get('/audit', async (req) => {
    need(req.user, 'admin');
    return q('SELECT a.id, a.action, a.entity, a.entity_id, a.created_at, u.name user_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 100');
  });
}

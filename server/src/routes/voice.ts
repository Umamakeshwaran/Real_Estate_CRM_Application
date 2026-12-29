import { z } from 'zod';
import type { Db } from '../db.ts';
import type { App } from '../app.ts';
import { audit, conflict, HttpError, leadFor, need, notFound, safeEqual, scope } from '../lib.ts';
import { calling, finishCall, scheduleCall, startCall, stopByKey, takeTurn, verdictFor } from '../voice.ts';
import { TOPICS } from '../questions.ts';

const id = (r: any) => z.coerce.number().int().parse(r.params.id);
const Purpose = z.enum(['requirements', 'visit_confirm', 'feedback']);

export const voiceRoutes = {
  /** Called by the telephony provider and the speech bridge, never by a browser. */
  async public(app: App, db: Db) {
    const byToken = async (req: any) => {
      const want = process.env.VOICE_BRIDGE_SECRET;
      if (!want || !safeEqual(String(req.headers['x-bridge-secret'] ?? ''), want)) throw new HttpError(401, 'Bad bridge secret');
      const [c] = await db.q('SELECT id, language, mode FROM voice_calls WHERE token = $1', [req.params.token]);
      if (!c) throw notFound('Call');
      return c;
    };
    // Practice calls waiting for a client. The voice server shows them on its test phone.
    app.get('/voice/bridge/calls', async (req) => {
      const want = process.env.VOICE_BRIDGE_SECRET;
      if (!want || !safeEqual(String(req.headers['x-bridge-secret'] ?? ''), want)) throw new HttpError(401, 'Bad bridge secret');
      return db.q(`SELECT v.token, v.language, v.purpose, v.scheduled_at, c.name client_name FROM voice_calls v JOIN leads l ON l.id = v.lead_id JOIN clients c ON c.id = l.client_id
        WHERE v.mode = 'simulated' AND v.status = 'ready' ORDER BY v.scheduled_at LIMIT 50`);
    });
    app.post('/voice/bridge/:token/start', async (req) => {
      const c = await byToken(req), { keypad } = z.object({ keypad: z.boolean().optional() }).parse(req.body ?? {});
      return { ...(await startCall(db, c.id, keypad)), language: c.language };
    });
    // A key on the phone, so stopping the calls never depends on speech being understood.
    app.post('/voice/bridge/:token/key', async (req) => { const c = await byToken(req); z.object({ key: z.literal('9') }).parse(req.body); return stopByKey(db, c.id); });
    app.post('/voice/bridge/:token/turn', async (req) => {
      const c = await byToken(req), { text, topic, can_label } = z.object({ text: z.string().trim().min(1).max(2000), topic: z.enum(TOPICS).optional(), can_label: z.boolean().optional() }).parse(req.body);
      return takeTurn(db, c.id, text, (e) => req.log.error(e), { topic, canLabel: can_label });
    });
    app.post('/voice/bridge/:token/end', async (req) => {
      const { reason } = z.object({ reason: z.enum(['not_understood', 'technical']).optional() }).parse(req.body ?? {});
      await finishCall(db, (await byToken(req)).id, reason);
      return { ok: true };
    });
    // The unguessable per-call token in the URL authenticates this callback.
    app.post('/voice/status/:token', async (req) => {
      const [c] = await db.q('SELECT id, status FROM voice_calls WHERE token = $1', [(req.params as any).token]);
      if (!c) throw notFound('Call');
      const st = String((req.body as any)?.Status ?? '');
      if (c.status === 'in_progress') await finishCall(db, c.id);
      else if (c.status === 'dialling' && ['no-answer', 'busy', 'failed', 'canceled'].includes(st))
        await db.q('UPDATE voice_calls SET status = $2, ended_at = now(), outcome = $3 WHERE id = $1', [c.id, st === 'failed' ? 'failed' : 'no_answer', st]);
      return { ok: true };
    });
  },

  async private(app: App, db: Db) {
    const { q } = db;
    const callFor = async (req: any) => {
      const p: unknown[] = [id(req)];
      const [c] = await q(`SELECT v.* FROM voice_calls v JOIN leads l ON l.id = v.lead_id WHERE v.id = $1 AND ${scope(req.user, p)}`, p);
      if (!c) throw notFound('Call');
      return c;
    };
    const practice = async (req: any) => { const c = await callFor(req); if (c.mode !== 'simulated') throw conflict('Live calls run on the phone line, not in the browser'); return c; };

    app.get('/voice-calls', async (req) => {
      const p: unknown[] = [], s = scope(req.user, p);
      return q(`SELECT v.id, v.lead_id, v.purpose, v.language, v.mode, v.status, v.scheduled_at, v.outcome, v.summary, v.block_reason, c.name client_name, c.phone, u.name agent
        FROM voice_calls v JOIN leads l ON l.id = v.lead_id JOIN clients c ON c.id = l.client_id LEFT JOIN users u ON u.id = l.assigned_to WHERE ${s} ORDER BY v.scheduled_at DESC, v.id DESC LIMIT 200`, p);
    });
    app.get('/voice-calls/:id', async (req) => {
      const c = await callFor(req), lead = await leadFor(q, req.user, c.lead_id);
      const { token, ...safe } = c;
      return { ...safe, client_name: lead.client_name, turns: await q('SELECT id, speaker, text, created_at FROM voice_turns WHERE call_id = $1 ORDER BY id', [c.id]) };
    });
    app.get('/leads/:id/call-check', async (req) => {
      const lead = await leadFor(q, req.user, id(req));
      const b = z.object({ purpose: Purpose, at: z.coerce.date() }).parse(req.query);
      return verdictFor(q, lead.id, b.purpose, b.at);
    });
    app.post('/leads/:id/voice-calls', async (req, reply) => {
      const lead = await leadFor(q, req.user, id(req));
      const b = z.object({ purpose: Purpose, language: z.string(), at: z.coerce.date(), followup_id: z.number().int().nullish() }).parse(req.body);
      if (b.followup_id && !(await q('SELECT 1 FROM followups WHERE id = $1 AND lead_id = $2', [b.followup_id, lead.id])).length) throw notFound('Follow-up');
      const call = await db.tx((t) => scheduleCall(t, { leadId: lead.id, purpose: b.purpose, language: b.language, at: b.at, userId: req.user.id, followupId: b.followup_id }));
      return reply.code(201).send(call);
    });
    app.post('/voice-calls/:id/start', async (req) => startCall(db, (await practice(req)).id));
    app.post('/voice-calls/:id/turn', async (req) => {
      const c = await practice(req), { text } = z.object({ text: z.string().trim().min(1).max(2000) }).parse(req.body);
      return takeTurn(db, c.id, text, (e) => req.log.error(e));
    });
    app.post('/voice-calls/:id/end', async (req) => { await finishCall(db, (await practice(req)).id); return { ok: true }; });
    app.post('/voice-calls/:id/cancel', async (req) => {
      const c = await callFor(req);
      const done = await q(`UPDATE voice_calls SET status = 'cancelled' WHERE id = $1 AND status IN ('scheduled','ready') RETURNING id`, [c.id]);
      if (!done.length) throw conflict('This call can no longer be cancelled');
      return { ok: true };
    });

    app.get('/settings/calling', async (req) => { need(req.user, 'admin'); return calling(q); });
    app.put('/settings/calling', async (req) => {
      need(req.user, 'admin');
      const b = z.object({ mode: z.enum(['simulated', 'live']), window_start: z.number().int().min(9).max(20), window_end: z.number().int().min(10).max(21), max_attempts_7d: z.number().int().min(1).max(7),
        a2p_declared: z.boolean(), a2p_declared_on: z.iso.date().nullish(), dlt_entity_id: z.string().max(60), cli_promotional: z.string().max(20), cli_service: z.string().max(20), notice_version: z.string().min(1).max(20) })
        .refine((v) => v.window_start < v.window_end, 'The calling window must end after it starts').parse(req.body);
      if (b.mode === 'live') {
        const missing = [!b.a2p_declared && 'A2P declaration', !b.dlt_entity_id && 'DLT entity ID', !b.cli_promotional && !b.cli_service && 'a 140 or 1600-series number',
          !(process.env.EXOTEL_SID && process.env.EXOTEL_API_KEY && process.env.EXOTEL_API_TOKEN && process.env.EXOTEL_FLOW_ID) && 'telephony credentials on the server', !process.env.VOICE_BRIDGE_SECRET && 'the speech bridge secret'].filter(Boolean);
        if (missing.length) throw conflict(`Live calling still needs: ${missing.join(', ')}`, 'not_ready');
      }
      await q(`UPDATE settings SET value = $1::jsonb WHERE key = 'calling'`, [JSON.stringify(b)]);
      await audit(q, req.user.id, 'update', 'settings', 'calling', b);
      return { ok: true };
    });
  },
};

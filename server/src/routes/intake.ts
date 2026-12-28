import { createHmac } from 'node:crypto';
import { z } from 'zod';
import type { Db } from '../db.ts';
import type { App } from '../app.ts';
import { createLead } from '../leads.ts';
import { HttpError, safeEqual, sha256 } from '../lib.ts';
import { optOut } from '../voice.ts';

const Lead = z.object({
  name: z.string().trim().min(1).max(120), phone: z.string().max(20), email: z.email().max(200).nullish(), language: z.string().max(5).optional(),
  city: z.string().max(80).nullish(), pincode: z.string().regex(/^[1-9]\d{5}$/).nullish(), project_id: z.number().int().nullish(), campaign: z.string().max(120).nullish(),
  property_type: z.enum(['plots', 'apartments', 'villas', 'commercial']).nullish(), preferred_location: z.string().max(200).nullish(),
  budget_max: z.number().positive().max(1e11).nullish(), requirements: z.string().max(2000).nullish(),
  // True only when the person ticked an unticked box that named automated calls.
  ai_call_consent: z.boolean().optional(), form_url: z.string().max(300).optional(),
});

export async function intakeRoutes(app: App, db: Db) {
  const limit = { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } };
  // Server-to-server: website backend, ad-platform connector or call centre, each with its own key.
  app.post('/intake/lead', limit, async (req, reply) => {
    const key = String(req.headers['x-intake-key'] ?? '');
    const [src] = key ? await db.q('SELECT key, branch_id FROM lead_sources WHERE intake_key_hash = $1 AND active', [sha256(key)]) : [];
    if (!src) throw new HttpError(401, 'Unknown intake key', 'bad_key');
    const { ai_call_consent, form_url, ...b } = Lead.parse(req.body);
    const r = await db.tx((q) => createLead(q, { ...b, source_key: src.key, branch_id: src.branch_id,
      ai_consent: ai_call_consent ? { basis: 'explicit', evidence: `Ticked the automated-call box on ${form_url ?? src.key}` } : null }, null));
    return reply.code(r.duplicate ? 200 : 201).send({ lead_id: r.id, duplicate: r.duplicate });
  });

  app.get('/intake/whatsapp', async (req, reply) => {
    const q = req.query as Record<string, string>, want = process.env.WHATSAPP_VERIFY_TOKEN;
    if (!want || q['hub.mode'] !== 'subscribe' || !safeEqual(q['hub.verify_token'] ?? '', want)) throw new HttpError(403, 'Verification failed');
    return reply.type('text/plain').send(q['hub.challenge'] ?? '');
  });
  app.post('/intake/whatsapp', async (req) => {
    const secret = process.env.WHATSAPP_APP_SECRET;
    const sig = String(req.headers['x-hub-signature-256'] ?? '');
    if (!secret || !safeEqual(sig, `sha256=${createHmac('sha256', secret).update(req.rawBody ?? '').digest('hex')}`)) throw new HttpError(401, 'Bad signature');
    for (const change of ((req.body as any)?.entry ?? []).flatMap((e: any) => e.changes ?? [])) {
      const names = new Map((change.value?.contacts ?? []).map((c: any) => [c.wa_id, c.profile?.name]));
      for (const m of change.value?.messages ?? []) {
        const text = String(m.text?.body ?? m.button?.text ?? '').slice(0, 1000);
        await db.tx(async (q) => {
          const lead = await createLead(q, { name: String(names.get(m.from) ?? 'WhatsApp enquiry'), phone: `+${m.from}`, source_key: 'whatsapp', requirements: text || null }, null);
          if (/^\s*(stop|unsubscribe|நிறுத்து|बंद करो)\s*$/i.test(text)) await optOut(q, lead.client_id, 'whatsapp', null);
        });
      }
    }
    return { ok: true };
  });
}

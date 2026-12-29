import type { Q } from './db.ts';
import { bad, log, normalisePhone } from './lib.ts';

export interface NewLead {
  name: string; phone: string; email?: string | null; language?: string; city?: string | null; pincode?: string | null;
  source_key: string; campaign?: string | null; project_id?: number | null; branch_id?: number | null; assigned_to?: number | null;
  property_type?: string | null; preferred_location?: string | null; budget_min?: number | null; budget_max?: number | null; requirements?: string | null;
  ai_consent?: { evidence: string; basis: 'explicit' | 'inquiry' } | null;
}

/** One person is one client, matched by phone. A repeat enquiry on the same project joins the open lead. */
export async function createLead(q: Q, i: NewLead, userId: number | null) {
  const phone = normalisePhone(i.phone);
  if (!phone) throw bad('Enter a valid phone number, for example 98400 12345');
  const [project] = i.project_id ? await q('SELECT id, branch_id FROM projects WHERE id = $1', [i.project_id]) : [];
  if (i.project_id && !project) throw bad('That project does not exist');
  const [client] = await q(`INSERT INTO clients (name,phone,email,language,city,pincode) VALUES ($1,$2,$3,$4,$5,$6)
    ON CONFLICT (phone) DO UPDATE SET email = COALESCE(clients.email, EXCLUDED.email), city = COALESCE(clients.city, EXCLUDED.city) RETURNING id, opted_out_at`,
    [i.name.trim(), phone, i.email || null, i.language ?? 'en', i.city || null, i.pincode || null]);
  const [open] = await q(`SELECT l.id, l.assigned_to, l.branch_id FROM leads l JOIN stages s ON s.key = l.stage_key
    WHERE l.client_id = $1 AND l.project_id IS NOT DISTINCT FROM $2::int AND s.kind IN ('open','paused','booking') ORDER BY l.id DESC LIMIT 1`, [client.id, i.project_id ?? null]);
  let lead = open, duplicate = !!open;
  if (open) {
    await log(q, open.id, userId, 'enquiry', 'The client enquired again', { source: i.source_key, requirements: i.requirements ?? null });
  } else {
    const branch = project?.branch_id ?? i.branch_id ?? (await q('SELECT id FROM branches WHERE active ORDER BY id LIMIT 1'))[0]?.id;
    if (!branch) throw bad('Add a branch before creating leads');
    const assignee = i.assigned_to ?? (await pickAgent(q, branch, i.language ?? 'en'));
    [lead] = await q(`INSERT INTO leads (client_id,project_id,branch_id,source_key,campaign,assigned_to,property_type,preferred_location,budget_min,budget_max,requirements)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id, assigned_to, branch_id`,
      [client.id, i.project_id ?? null, branch, i.source_key, i.campaign || null, assignee, i.property_type || null, i.preferred_location || null, i.budget_min ?? null, i.budget_max ?? null, i.requirements || null]);
    await log(q, lead.id, userId, 'created', 'Lead created', { source: i.source_key });
    if (assignee) await q(`INSERT INTO followups (lead_id,kind,title,due_at,assigned_to) VALUES ($1,'call','First call to new lead',$2,$3)`, [lead.id, new Date(Date.now() + 30 * 60_000), assignee]);
  }
  if (i.ai_consent) await addConsent(q, client.id, { ...i.ai_consent, channel: 'ai_voice', origin: 'client_initiated', dlt_ref: null }, userId);
  return { id: lead.id as number, client_id: client.id as number, duplicate };
}

/** Fewest open leads first, preferring someone who speaks the client's language. */
async function pickAgent(q: Q, branch: number, language: string): Promise<number | null> {
  const [u] = await q(`SELECT u.id FROM users u WHERE u.active AND u.role = 'agent' AND u.branch_id = $1
    ORDER BY ($2::text = ANY(u.languages)) DESC, (SELECT count(*) FROM leads l JOIN stages s ON s.key = l.stage_key WHERE l.assigned_to = u.id AND s.kind = 'open'), u.id LIMIT 1`, [branch, language]);
  return u?.id ?? null;
}

export async function addConsent(q: Q, clientId: number, c: { channel: string; basis: string; origin: string; evidence: string; dlt_ref: string | null }, userId: number | null) {
  const [client] = await q('SELECT opted_out_at FROM clients WHERE id = $1 FOR UPDATE', [clientId]);
  if (client.opted_out_at) {
    const again = new Date(+new Date(client.opted_out_at) + 90 * 86_400_000);
    if (c.origin === 'agent_requested' && again > new Date())
      throw bad(`This client opted out. You may not ask for consent again until ${again.toISOString().slice(0, 10)}. The client can still opt in on their own.`, 'reconsent');
    // An inquiry is not an opt-in, so it never undoes an opt-out.
    if (c.basis === 'inquiry') return;
    await q('UPDATE clients SET opted_out_at = NULL, opt_out_channel = NULL WHERE id = $1', [clientId]);
  }
  const { notice_version } = (await q(`SELECT value FROM settings WHERE key = 'calling'`))[0].value;
  // The app's clock, because the app also checks the consent. The database's clock can be some milliseconds ahead.
  const at = new Date();
  await q(`INSERT INTO consents (client_id,channel,basis,origin,evidence,notice_version,dlt_ref,obtained_at,expires_at,recorded_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [clientId, c.channel, c.basis, c.origin, c.evidence, notice_version, c.dlt_ref, at, c.basis === 'inquiry' ? new Date(+at + 7 * 86_400_000) : null, userId]);
}

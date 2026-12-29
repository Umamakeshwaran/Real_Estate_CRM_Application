import type { Db, Q } from './db.ts';
import { audit, bad, conflict, DAY, log, newToken, normalisePhone, notFound, setting } from './lib.ts';
import { checkCall, type CallingSettings, type Purpose, type Verdict } from './compliance.ts';
import { aiReady, greeting, LANGUAGES, needsLabel, outcomeOf, reply, stopped, summarise, type Ctx, type State, type Turn } from './dialogue.ts';
import type { Topic } from './questions.ts';

export const calling = (q: Q) => setting<CallingSettings & Record<string, any>>(q, 'calling');

export async function verdictFor(q: Q, leadId: number, purpose: Purpose, at: Date, excludeCall = 0): Promise<Verdict> {
  const [c] = await q('SELECT c.id, c.opted_out_at FROM leads l JOIN clients c ON c.id = l.client_id WHERE l.id = $1', [leadId]);
  const consents = await q(`SELECT * FROM consents WHERE client_id = $1 AND channel = 'ai_voice' ORDER BY obtained_at DESC`, [c.id]);
  const [{ n }] = await q(`SELECT count(*)::int n FROM voice_calls v JOIN leads l ON l.id = v.lead_id
    WHERE l.client_id = $1 AND v.id <> $2 AND v.status IN ('scheduled','ready','dialling','in_progress','completed','no_answer')
      AND v.scheduled_at > $3 AND v.scheduled_at <= $4`, [c.id, excludeCall, new Date(+at - 7 * DAY), new Date(+at + 7 * DAY)]);
  return checkCall({ at, purpose, optedOut: !!c.opted_out_at, consents, attempts7d: n, calling: await calling(q) });
}

export async function scheduleCall(q: Q, i: { leadId: number; purpose: Purpose; language: string; at: Date; userId: number; followupId?: number | null }) {
  if (!LANGUAGES[i.language]) throw bad('Unsupported language');
  if (!LANGUAGES[i.language].scripted && !aiReady()) throw bad(`${LANGUAGES[i.language].name} calls need the Claude connection. English, Hindi and Tamil work without it.`, 'language_needs_ai');
  if (+i.at < Date.now() - 5 * 60_000) throw bad('Choose a time in the future');
  // Serialise scheduling per lead so two clicks cannot slip past the attempt limit.
  await q('SELECT id FROM leads WHERE id = $1 FOR UPDATE', [i.leadId]);
  const v = await verdictFor(q, i.leadId, i.purpose, i.at);
  if (!v.allowed) throw conflict(v.checks.find((c) => !c.ok)!.message, 'compliance', v);
  const { mode } = await calling(q);
  const [call] = await q(`INSERT INTO voice_calls (lead_id,followup_id,purpose,language,mode,scheduled_at,token,compliance,state,scheduled_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,'{"step":0}',$9) RETURNING id, status, scheduled_at, mode`,
    [i.leadId, i.followupId ?? null, i.purpose, i.language, mode, i.at, newToken(), JSON.stringify(v), i.userId]);
  await log(q, i.leadId, i.userId, 'ai_call', 'AI call scheduled', { call_id: call.id, purpose: i.purpose });
  return call;
}

async function contextOf(q: Q, call: any): Promise<Ctx> {
  const [r] = await q(`SELECT c.name, p.name pname, p.locality, p.city, p.kind, p.rera_no, p.rera_status, p.rera_valid_until, p.id pid, f.due_at
    FROM leads l JOIN clients c ON c.id = l.client_id LEFT JOIN projects p ON p.id = l.project_id LEFT JOIN followups f ON f.id = $2 WHERE l.id = $1`, [call.lead_id, call.followup_id]);
  const [u] = r.pid ? await q(`SELECT count(*)::int n, min(price) p, min(area_sqft) small, max(area_sqft) large FROM units WHERE project_id = $1 AND status = 'available'`, [r.pid]) : [];
  const company = await setting(q, 'company');
  return {
    company: company.name, clientName: r.name.split(' ')[0], purpose: call.purpose, language: call.language,
    project: r.pid ? { name: r.pname, locality: r.locality, city: r.city, kind: r.kind, rera_no: r.rera_no, available: u.n, from_price: u.p && +u.p, min_sqft: u.small && +u.small, max_sqft: u.large && +u.large,
      rera_valid: r.rera_status === 'registered' && +new Date(r.rera_valid_until) > Date.now() } : null,
    appointment: r.due_at ? new Intl.DateTimeFormat(`${call.language}-IN`, { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }).format(new Date(r.due_at)) : null,
  };
}

/** Opens the conversation: re-checks opt-out and consent, then returns the spoken opening line. */
export async function startCall(db: Db, id: number, keypad = false) {
  return db.tx(async (q) => {
    const [call] = await q('SELECT * FROM voice_calls WHERE id = $1 FOR UPDATE', [id]);
    if (!call) throw notFound('Call');
    if (!['scheduled', 'ready', 'dialling'].includes(call.status)) throw conflict('This call has already been handled');
    const v = await verdictFor(q, call.lead_id, call.purpose, new Date(), id);
    // Nobody's phone rings in a simulated call, so the clock is the one check that does not apply.
    const fail = v.checks.find((c) => !c.ok && !(call.mode === 'simulated' && c.code === 'window'));
    if (fail) { await block(q, call, fail.message); return { blocked: fail.message }; }
    const text = greeting(await contextOf(q, call), keypad);
    await q(`UPDATE voice_calls SET status = 'in_progress', started_at = now() WHERE id = $1`, [id]);
    await q(`INSERT INTO voice_turns (call_id,speaker,text) VALUES ($1,'assistant',$2)`, [id, text]);
    return { text };
  });
}
async function block(q: Q, call: any, reason: string) {
  await q(`UPDATE voice_calls SET status = 'blocked', block_reason = $2, ended_at = now() WHERE id = $1`, [call.id, reason]);
  await log(q, call.lead_id, null, 'ai_call', `AI call blocked: ${reason}`, { call_id: call.id });
}

export async function takeTurn(db: Db, id: number, text: string, onError: (e: unknown) => void, label: { topic?: Topic; canLabel?: boolean } = {}) {
  const [call] = await db.q('SELECT * FROM voice_calls WHERE id = $1', [id]);
  if (!call) throw notFound('Call');
  if (call.status !== 'in_progress') throw conflict('This call is not in progress');
  const ctx = await contextOf(db.q, call);
  // The voice server can have a language model say what kind of words these are. Nothing is saved until it answers.
  if (label.canLabel && !label.topic) { const question = needsLabel(ctx, call.state, text); if (question) return { label: question }; }
  await db.q(`INSERT INTO voice_turns (call_id,speaker,text) VALUES ($1,'client',$2)`, [id, text]);
  const turns = await db.q<Turn>('SELECT speaker, text FROM voice_turns WHERE call_id = $1 ORDER BY id', [id]);
  const r = await reply(ctx, call.state, turns, onError, label.topic);
  await db.q(`INSERT INTO voice_turns (call_id,speaker,text) VALUES ($1,'assistant',$2)`, [id, r.text]);
  await db.q('UPDATE voice_calls SET state = $2::jsonb WHERE id = $1', [id, JSON.stringify(r.state)]);
  if (r.end) await finishCall(db, id);
  return { text: r.text, end: r.end };
}

export async function optOut(q: Q, clientId: number, channel: string, userId: number | null) {
  await q('UPDATE clients SET opted_out_at = COALESCE(opted_out_at, now()), opt_out_channel = $2 WHERE id = $1', [clientId, channel]);
  await q('UPDATE consents SET revoked_at = $2 WHERE client_id = $1 AND revoked_at IS NULL', [clientId, new Date()]);
  await q(`UPDATE voice_calls SET status = 'cancelled', block_reason = 'Client opted out' WHERE status IN ('scheduled','ready','dialling') AND lead_id IN (SELECT id FROM leads WHERE client_id = $1)`, [clientId]);
  await audit(q, userId, 'opt_out', 'client', clientId, { channel });
}

/** Writes the result of a call into the CRM. Safe to call twice. */
export const finishCall = (db: Db, id: number, gaveUp?: State['gave_up']) => db.tx((q) => finish(q, id, gaveUp));

/** The client pressed 9. Works before, during and just after the conversation, and is safe to repeat. */
export async function stopByKey(db: Db, id: number) {
  return db.tx(async (q) => {
    const [call] = await q('SELECT v.*, l.client_id FROM voice_calls v JOIN leads l ON l.id = v.lead_id WHERE v.id = $1 FOR UPDATE OF v', [id]);
    if (!call) throw notFound('Call');
    const text = stopped(call.language), done = { text, end: true };
    if (call.outcome === 'opted_out') return done;
    for (const [speaker, words] of [['client', 'Pressed 9'], ['assistant', text]]) await q('INSERT INTO voice_turns (call_id,speaker,text) VALUES ($1,$2,$3)', [id, speaker, words]);
    if (call.status === 'in_progress') {
      await q('UPDATE voice_calls SET state = $2::jsonb WHERE id = $1', [id, JSON.stringify({ ...call.state, opted_out: true })]);
      await finish(q, id);
      return done;
    }
    await optOut(q, call.client_id, 'ai_call', null);
    await q(`UPDATE voice_calls SET outcome = 'opted_out', summary = $2 WHERE id = $1`, [id, `${call.summary ? `${call.summary} ` : ''}The client then pressed 9. Opt-out recorded.`]);
    await log(q, call.lead_id, null, 'ai_call', 'Client pressed 9 to stop the calls. Opt-out recorded', { call_id: id, outcome: 'opted_out' });
    return done;
  });
}

async function finish(q: Q, id: number, gaveUp?: State['gave_up']) {
  const [call] = await q('SELECT * FROM voice_calls WHERE id = $1 FOR UPDATE', [id]);
  if (!call || call.status !== 'in_progress') return;
  const s: State = { ...call.state, ...(gaveUp && { gave_up: gaveUp }) }, purpose: Purpose = call.purpose;
  const [{ n }] = await q(`SELECT count(*)::int n FROM voice_turns WHERE call_id = $1 AND speaker = 'client'`, [id]);
  const silent = n === 0 && !gaveUp;
  const partial = !silent && !gaveUp && s.step < 2 && !s.opted_out && !s.wants_human && !s.not_interested && !s.callback && !s.visit_confirmed && !s.feedback;
  const outcome = silent ? 'no_reply' : partial ? 'ended_early' : outcomeOf(s, purpose);
  const summary = silent ? 'The client did not speak.' : partial ? 'The call ended before the client shared anything.' + (s.questions?.length ? ` They asked: ${s.questions.map((x) => `"${x}"`).join(', ')}.` : '') : summarise(s, purpose);
  await q(`UPDATE voice_calls SET status = 'completed', ended_at = now(), outcome = $2, summary = $3 WHERE id = $1`, [id, outcome, summary]);
  const [lead] = await q('SELECT l.*, st.kind stage_kind FROM leads l JOIN stages st ON st.key = l.stage_key WHERE l.id = $1 FOR UPDATE OF l', [call.lead_id]);
  await q(`UPDATE leads SET interest = COALESCE($2, interest), property_type = COALESCE($3, property_type), preferred_location = COALESCE(preferred_location, $4),
    budget_max = COALESCE($5, budget_max), budget_min = CASE WHEN $5::numeric < budget_min THEN NULL ELSE budget_min END, timeline = COALESCE($6, timeline), updated_at = now() WHERE id = $1`,
    [lead.id, s.interest ?? null, s.property_type ?? null, s.location ?? null, s.budget_max ?? null, s.timeline ?? null]);
  await log(q, lead.id, null, 'ai_call', `${call.mode === 'simulated' ? 'Simulated AI call' : 'AI call'}: ${summary}`, { call_id: id, outcome });

  const at = (iso: string | undefined, inHours: number) => (iso ? new Date(iso) : new Date(Date.now() + inHours * 3_600_000));
  const task = (kind: string, title: string, inHours: number, iso?: string) =>
    q('INSERT INTO followups (lead_id,kind,title,due_at,assigned_to) VALUES ($1,$2,$3,$4,$5)', [lead.id, kind, title, at(iso, inHours), lead.assigned_to]);
  if (outcome === 'opted_out') await optOut(q, lead.client_id, 'ai_call', null);
  if (outcome === 'human_requested') await task('call', 'Client asked to speak to a person', 0.5);
  if (outcome === 'callback') await task('call', 'Client was busy, call back', 24, s.callback_at);
  if (outcome === 'visit_booked') await task('site_visit', 'Site visit booked on the AI call', 0, s.visit_at);
  if (outcome === 'not_understood') await task('call', 'The AI assistant could not understand the client. Call them', 0.5);
  if (outcome === 'technical') await task('call', 'The AI call broke off. Call the client', 0.5);
  if (outcome === 'visit_requested') await task('call', `Confirm site visit${s.visit_preference ? `, client prefers: ${s.visit_preference}` : ', ask for a day and time'}`, 2);
  if (outcome === 'reschedule_requested') await task('call', `Reschedule site visit${s.visit_preference ? `, client prefers: ${s.visit_preference}` : ''}`, 2);
  if (s.questions?.length && !['opted_out', 'human_requested', 'not_interested'].includes(outcome)) await task('call', `Answer the client: ${s.questions.join(' / ')}`.slice(0, 300), 2);
  if (purpose === 'visit_confirm' && call.followup_id && outcome === 'visit_confirmed') await q('UPDATE followups SET client_confirmed = true WHERE id = $1', [call.followup_id]);
  // Only early open stages move by themselves. Everything later is a person's decision.
  const next = outcome === 'visit_booked' ? 'site_visit' : outcome === 'visit_requested' || outcome === 'requirements_collected' ? 'interested' : null;
  if (next && ['new', 'contacted', 'no_response', ...(next === 'site_visit' ? ['interested', 'followup'] : [])].includes(lead.stage_key)) {
    await q('UPDATE leads SET stage_key = $2, stage_changed_at = now() WHERE id = $1', [lead.id, next]);
    await log(q, lead.id, null, 'stage', `Stage moved to ${next === 'site_visit' ? 'Site Visit' : 'Interested'} after the AI call`, { from: lead.stage_key, to: next });
  }
  if (outcome === 'not_interested' && lead.stage_kind === 'open') await task('call', 'Client said they are not interested. Confirm and close the lead', 24);
}

/** Exotel "connect to a call flow". The flow's Voicebot applet streams audio to the speech bridge. */
async function dialExotel(call: any, phone: string, cli: string) {
  const { EXOTEL_SID: sid, EXOTEL_API_KEY: key, EXOTEL_API_TOKEN: tok, EXOTEL_FLOW_ID: flow, EXOTEL_SUBDOMAIN: host = 'api.in.exotel.com', PUBLIC_URL } = process.env;
  if (!sid || !key || !tok || !flow || !PUBLIC_URL) throw new Error('Telephony is not configured');
  const res = await fetch(`https://${host}/v1/Accounts/${sid}/Calls/connect.json`, {
    method: 'POST', signal: AbortSignal.timeout(15_000),
    headers: { authorization: `Basic ${Buffer.from(`${key}:${tok}`).toString('base64')}` },
    body: new URLSearchParams({ From: phone, CallerId: cli, Url: `http://my.exotel.com/${sid}/exoml/start_voice/${flow}`, CustomField: call.token,
      StatusCallback: `${PUBLIC_URL}/api/voice/status/${call.token}`, 'StatusCallbackEvents[0]': 'terminal', StatusCallbackContentType: 'application/json' }),
  });
  if (!res.ok) throw new Error(`Exotel returned ${res.status}`);
  return ((await res.json()) as any).Call.Sid as string;
}

/** Runs every 30 seconds: releases expired holds and moves due calls forward. */
export async function tick(db: Db, onError: (e: unknown) => void) {
  await db.tx(async (q) => {
    const rows = await q(`UPDATE bookings SET status = 'expired' WHERE status = 'hold' AND hold_expires_at < now()
      AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.booking_id = bookings.id) RETURNING id, unit_id, lead_id`);
    for (const b of rows) {
      await q(`UPDATE units SET status = 'available' WHERE id = $1 AND status = 'reserved'`, [b.unit_id]);
      await log(q, b.lead_id, null, 'booking', 'Hold expired and the unit was released', { booking_id: b.id });
    }
  });
  await db.q('DELETE FROM sessions WHERE expires_at < now()');
  // Simulated calls wait for a person to play the client.
  await db.q(`UPDATE voice_calls SET status = 'ready' WHERE status = 'scheduled' AND mode = 'simulated' AND scheduled_at <= now()`);
  const due = await db.tx(async (q) => {
    const claimed = [];
    for (const call of await q(`SELECT * FROM voice_calls WHERE status = 'scheduled' AND mode = 'live' AND scheduled_at <= now() ORDER BY scheduled_at LIMIT 5 FOR UPDATE SKIP LOCKED`)) {
      const v = await verdictFor(q, call.lead_id, call.purpose, new Date(), call.id);
      const [{ phone }] = await q('SELECT c.phone FROM leads l JOIN clients c ON c.id = l.client_id WHERE l.id = $1', [call.lead_id]);
      const reason = (await calling(q)).mode !== 'live' ? 'Live calling is switched off' : !normalisePhone(phone) ? 'The phone number is not valid' : v.checks.find((c) => !c.ok)?.message;
      if (reason) { await block(q, call, reason); continue; }
      await q(`UPDATE voice_calls SET status = 'dialling' WHERE id = $1`, [call.id]);
      claimed.push({ call, phone, cli: v.cli! });
    }
    return claimed;
  });
  for (const d of due) {
    try { await db.q('UPDATE voice_calls SET provider_ref = $2 WHERE id = $1', [d.call.id, await dialExotel(d.call, d.phone, d.cli)]); }
    catch (e) { onError(e); await db.q(`UPDATE voice_calls SET status = 'failed', block_reason = 'The telephony provider did not accept the call' WHERE id = $1`, [d.call.id]); }
  }
}

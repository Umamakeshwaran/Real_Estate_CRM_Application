import { DAY, istParts } from './lib.ts';

/**
 * Gate for every AI voice call. Runs when a call is scheduled and again just before dialling.
 * Sources: TCCCPR 2018 as amended by the Third Amendment Regulations, 2026 (TRAI, 18 Sep 2026).
 * See docs/COMPLIANCE.md for the rule-by-rule mapping and what still needs legal review.
 */
export const INQUIRY_DAYS = 7;      // reg. 2(bb)(ii): inquiry supports contact for seven days
export const RECONSENT_DAYS = 90;   // no fresh consent request for 90 days after an opt-out
export const LEGAL_WINDOW = [9, 21] as const;

export type Purpose = 'requirements' | 'visit_confirm' | 'feedback';
export const categoryOf = (p: Purpose) => (p === 'requirements' ? 'promotional' : 'service') as 'promotional' | 'service';

export interface Consent { basis: 'explicit' | 'inquiry' | 'booking'; dlt_ref: string | null; obtained_at: Date | string; expires_at: Date | string | null; revoked_at: Date | string | null }
export interface CallingSettings {
  mode: 'simulated' | 'live'; window_start: number; window_end: number; max_attempts_7d: number;
  a2p_declared: boolean; dlt_entity_id: string; cli_promotional: string; cli_service: string;
}
export interface Verdict { allowed: boolean; category: 'promotional' | 'service'; basis: string | null; cli: string | null; checks: { code: string; ok: boolean; message: string }[] }

export function consentState(c: Consent, at: Date) {
  if (c.revoked_at && new Date(c.revoked_at) <= at) return 'revoked';
  if (new Date(c.obtained_at) > at) return 'future';
  const cap = c.basis === 'inquiry' ? new Date(new Date(c.obtained_at).getTime() + INQUIRY_DAYS * DAY) : null;
  const end = [cap, c.expires_at && new Date(c.expires_at)].filter(Boolean).map((d) => +(d as Date));
  return end.length && Math.min(...end) <= +at ? 'expired' : 'active';
}

export function checkCall(i: { at: Date; purpose: Purpose; optedOut: boolean; consents: Consent[]; attempts7d: number; calling: CallingSettings }): Verdict {
  const { at, calling } = i;
  const live = calling.mode === 'live';
  const category = categoryOf(i.purpose);
  const usable = i.consents.filter((c) => consentState(c, at) === 'active')
    .filter((c) => c.basis !== 'booking' || category === 'service')
    // Explicit consent for promotion must sit on the operators' DLT consent register before a live call.
    .filter((c) => !(live && category === 'promotional' && c.basis === 'explicit' && !c.dlt_ref));
  const basis = usable[0]?.basis ?? null;
  const cli = category === 'promotional' ? calling.cli_promotional : calling.cli_service;
  const { hour } = istParts(at);
  const from = Math.max(calling.window_start, LEGAL_WINDOW[0]), to = Math.min(calling.window_end, LEGAL_WINDOW[1]);
  const checks = [
    { code: 'opt_out', ok: !i.optedOut, message: i.optedOut ? 'The client has opted out of calls.' : 'No opt-out on record.' },
    { code: 'consent', ok: !!basis, message: basis ? `Valid ${basis} consent for AI voice calls.` : live && i.consents.some((c) => c.basis === 'explicit' && !c.dlt_ref && consentState(c, at) === 'active') && category === 'promotional' ? 'Consent is recorded but has no DLT reference yet.' : 'No valid consent for AI voice calls. Record it first.' },
    { code: 'window', ok: hour >= from && hour < to, message: `Calls are allowed ${from}:00 to ${to}:00 IST.` },
    { code: 'attempts', ok: i.attempts7d < calling.max_attempts_7d, message: `${i.attempts7d} of ${calling.max_attempts_7d} calls used in the last 7 days.` },
  ];
  if (live) checks.push(
    { code: 'a2p', ok: calling.a2p_declared && !!calling.dlt_entity_id, message: calling.a2p_declared && calling.dlt_entity_id ? 'Automated calling is declared to the operator.' : 'Automated (A2P) calling is not declared to your operator.' },
    { code: 'series', ok: seriesOk(category, cli), message: seriesOk(category, cli) ? `Calling from the ${category} number series.` : category === 'promotional' ? 'Promotional calls need a 140-series number.' : 'Service calls need a 1600/1601-series number.' },
  );
  return { allowed: checks.every((c) => c.ok), category, basis, cli: live ? cli : null, checks };
}
export function seriesOk(category: 'promotional' | 'service', cli: string) {
  const n = (cli ?? '').replace(/\D/g, '').replace(/^(91|0)(?=1)/, '');
  return category === 'promotional' ? /^140\d{4,}$/.test(n) : /^160[01]\d{4,}$/.test(n);
}

/** RERA s.13(1): at most 10% of the cost may be taken before a registered agreement for sale. */
export function advanceCheck(price: number, alreadyPaid: number, amount: number, agreementDate: string | null) {
  const cap = Math.floor(price * 10) / 100;
  return { ok: !!agreementDate || alreadyPaid + amount <= cap + 0.001, cap, remaining: Math.max(0, cap - alreadyPaid) };
}
export function reraCheck(p: { rera_status: string; rera_valid_until: string | null }, today: string): string | null {
  if (p.rera_status === 'exempt') return null;
  if (p.rera_status !== 'registered') return 'This project has no RERA registration yet, so units cannot be booked.';
  if (p.rera_valid_until && p.rera_valid_until < today) return `RERA registration expired on ${p.rera_valid_until}. Update it before booking.`;
  return null;
}
/** Buyer's 1% TDS duty applies when consideration is Rs 50 lakh or more. */
export const buyerTds = (price: number) => (price >= 5_000_000 ? Math.round(price * 0.01) : 0);

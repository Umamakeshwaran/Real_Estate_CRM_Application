import { createHash, randomBytes, scrypt as _scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Q } from './db.ts';
const scrypt = promisify(_scrypt) as (p: string, s: Buffer, n: number) => Promise<Buffer>;

export class HttpError extends Error { constructor(public status: number, message: string, public code = 'error', public extra?: unknown) { super(message); } }
export const bad = (m: string, code = 'invalid') => new HttpError(400, m, code);
export const conflict = (m: string, code = 'conflict', extra?: unknown) => new HttpError(409, m, code, extra);
export const notFound = (what: string) => new HttpError(404, `${what} not found`, 'not_found');

export interface User { id: number; name: string; email: string; role: 'admin' | 'manager' | 'agent'; branch_id: number | null }

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');
export async function hashPassword(p: string) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await scrypt(p, salt, 64)).toString('hex')}`;
}
export async function checkPassword(p: string, stored: string) {
  const [salt, hash] = stored.split(':');
  return timingSafeEqual(await scrypt(p, Buffer.from(salt, 'hex'), 64), Buffer.from(hash, 'hex'));
}
export function safeEqual(a: string, b: string) {
  return timingSafeEqual(Buffer.from(sha256(a)), Buffer.from(sha256(b)));
}

/** Indian mobile or landline to E.164. Returns null when it cannot be one. */
export function normalisePhone(raw: string): string | null {
  let d = raw.replace(/[^\d+]/g, '');
  if (d.startsWith('+') && !d.startsWith('+91')) return /^\+[1-9]\d{7,14}$/.test(d) ? d : null; // NRI buyers
  d = d.replace(/^\+?91(?=\d{10}$)/, '').replace(/^0+/, '');
  return /^[1-9]\d{9}$/.test(d) ? `+91${d}` : null;
}

/** Hour and calendar date in India, whatever the server's own time zone is. */
export function istParts(d: Date) {
  const t = new Date(d.getTime() + 330 * 60_000);
  return { hour: t.getUTCHours(), date: t.toISOString().slice(0, 10) };
}
export const DAY = 86_400_000;

/** Agents see their own leads, managers their branch, admins everything. */
export function scope(u: User, params: unknown[], alias = 'l'): string {
  if (u.role === 'admin') return 'true';
  if (u.role === 'manager') { params.push(u.branch_id); return `${alias}.branch_id = $${params.length}`; }
  params.push(u.id); return `${alias}.assigned_to = $${params.length}`;
}
export async function leadFor(q: Q, u: User, id: number) {
  const p: unknown[] = [id];
  const [l] = await q(`SELECT l.*, c.name client_name, c.phone, c.language client_language, c.opted_out_at
    FROM leads l JOIN clients c ON c.id = l.client_id WHERE l.id = $1 AND ${scope(u, p)}`, p);
  if (!l) throw notFound('Lead');
  return l;
}
export async function clientFor(q: Q, u: User, id: number) {
  const p: unknown[] = [id];
  const [c] = await q(`SELECT c.* FROM clients c WHERE c.id = $1 AND EXISTS (SELECT 1 FROM leads l WHERE l.client_id = c.id AND ${scope(u, p)})`, p);
  if (!c) throw notFound('Client');
  return c;
}
export const need = (u: User, ...roles: User['role'][]) => { if (!roles.includes(u.role)) throw new HttpError(403, 'Your role cannot do this', 'forbidden'); };

export const log = (q: Q, lead: number, user: number | null, kind: string, body: string, meta: object = {}) =>
  q('INSERT INTO activities (lead_id,user_id,kind,body,meta) VALUES ($1,$2,$3,$4,$5::jsonb)', [lead, user, kind, body, JSON.stringify(meta)]);
export const audit = (q: Q, user: number | null, action: string, entity: string, id: unknown, detail: object = {}) =>
  q('INSERT INTO audit_log (user_id,action,entity,entity_id,detail) VALUES ($1,$2,$3,$4,$5::jsonb)', [user, action, entity, String(id ?? ''), JSON.stringify(detail)]);
export async function setting<T = any>(q: Q, key: string): Promise<T> {
  return (await q('SELECT value FROM settings WHERE key = $1', [key]))[0]?.value;
}

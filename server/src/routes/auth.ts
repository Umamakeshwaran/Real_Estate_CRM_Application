import { z } from 'zod';
import type { Db } from '../db.ts';
import { COOKIE, type App } from '../app.ts';
import { checkPassword, hashPassword, HttpError, newToken, sha256, setting } from '../lib.ts';

let dummy: Promise<string> | undefined;
export async function authRoutes(app: App, db: Db) {
  app.get('/health', async () => { await db.q('SELECT 1'); return { ok: true }; });
  app.get('/company', async () => setting(db.q, 'company'));
  app.post('/auth/login', { config: { rateLimit: { max: 10, timeWindow: '5 minutes' } } }, async (req, reply) => {
    const b = z.object({ email: z.string().max(200), password: z.string().max(200) }).parse(req.body);
    const [u] = await db.q('SELECT id, password_hash FROM users WHERE email = $1 AND active', [b.email.trim().toLowerCase()]);
    // Hash either way, so timing does not reveal which emails exist.
    const ok = await checkPassword(b.password, u?.password_hash ?? (await (dummy ??= hashPassword(newToken()))));
    if (!u || !ok) throw new HttpError(401, 'Email or password is incorrect', 'bad_login');
    const token = newToken();
    await db.q(`INSERT INTO sessions (token_hash,user_id,expires_at) VALUES ($1,$2, now() + interval '12 hours')`, [sha256(token), u.id]);
    reply.setCookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' || process.env.SECURE_COOKIES === 'true', path: '/', maxAge: 43_200 });
    return { ok: true };
  });
  app.post('/auth/logout', async (req, reply) => {
    const t = req.cookies[COOKIE];
    if (t) await db.q('DELETE FROM sessions WHERE token_hash = $1', [sha256(t)]);
    reply.clearCookie(COOKIE, { path: '/' });
    return { ok: true };
  });
}

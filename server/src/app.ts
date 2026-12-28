import Fastify, { type FastifyInstance, type FastifyRequest, type FastifyServerFactory } from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { ZodError } from 'zod';
import type { Db } from './db.ts';
import { HttpError, sha256, type User } from './lib.ts';
import { authRoutes } from './routes/auth.ts';
import { crmRoutes } from './routes/crm.ts';
import { projectRoutes } from './routes/projects.ts';
import { bookingRoutes } from './routes/bookings.ts';
import { voiceRoutes } from './routes/voice.ts';
import { adminRoutes } from './routes/admin.ts';
import { intakeRoutes } from './routes/intake.ts';

declare module 'fastify' { interface FastifyRequest { user: User; rawBody?: string } }
export type App = FastifyInstance;
export const COOKIE = 'manai_session';

export async function buildApp(db: Db, opts: { logger?: boolean; apiOnly?: boolean; serverFactory?: FastifyServerFactory } = {}) {
  // Phone numbers and call tokens appear in some URLs, so only method, route and status are logged.
  const app = Fastify({
    logger: opts.logger ? { serializers: { req: (r: any) => ({ method: r.method, route: r.routeOptions?.url }) } } : false,
    trustProxy: process.env.TRUST_PROXY === 'true', bodyLimit: 1_000_000, pluginTimeout: opts.apiOnly ? 0 : 10_000, ...(opts.serverFactory && { serverFactory: opts.serverFactory }),
  });
  await app.register(helmet, { contentSecurityPolicy: { directives: {
    defaultSrc: ["'self'"], imgSrc: ["'self'", 'data:', 'blob:'], connectSrc: ["'self'", 'blob:', 'data:'], styleSrc: ["'self'", "'unsafe-inline'"],
    scriptSrc: ["'self'", "'wasm-unsafe-eval'"], workerSrc: ["'self'", 'blob:'], fontSrc: ["'self'", 'data:'], upgradeInsecureRequests: null } } });
  await app.register(cookie);
  await app.register(rateLimit, { max: 600, timeWindow: '1 minute' });
  await app.register(multipart, { limits: { fileSize: (Number(process.env.MAX_UPLOAD_MB) || 60) * 1e6, files: 1 } });
  // The raw body is kept because webhook signatures are computed over it.
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    req.rawBody = body as string;
    try { done(null, body ? JSON.parse(body as string) : {}); } catch { done(new HttpError(400, 'Invalid JSON')); }
  });

  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof HttpError) return reply.code(err.status).send({ error: err.message, code: err.code, detail: err.extra });
    if (err instanceof ZodError) return reply.code(400).send({ error: err.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '), code: 'invalid' });
    if (err.code === '23505') return reply.code(409).send({ error: 'That record already exists', code: 'duplicate' });
    if (err.code === '23503' || err.code === '23514') return reply.code(400).send({ error: 'The values do not fit together. Check the related records.', code: 'invalid' });
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: err.message, code: err.code });
    req.log.error(err);
    if (!opts.logger) console.error(err);
    return reply.code(500).send({ error: 'Something went wrong on our side. Try again.', code: 'server' });
  });

  await app.register(async (api) => {
    await intakeRoutes(api, db);
    await authRoutes(api, db);
    await voiceRoutes.public(api, db);
    await api.register(async (priv) => {
      priv.addHook('preHandler', async (req) => { req.user = await authenticate(db, req); });
      await crmRoutes(priv, db);
      await projectRoutes(priv, db);
      await bookingRoutes(priv, db);
      await voiceRoutes.private(priv, db);
      await adminRoutes(priv, db);
    });
    api.setNotFoundHandler((_, r) => r.code(404).send({ error: 'Not found', code: 'not_found' }));
  }, { prefix: '/api' });

  const dist = path.resolve('../web/dist');
  if (!opts.apiOnly && existsSync(dist)) {
    const { default: fstatic } = await import('@fastify/static');
    await app.register(fstatic, { root: dist, setHeaders: (res, p) => { if (p.includes(`${path.sep}assets${path.sep}`)) res.header('cache-control', 'public, max-age=31536000, immutable'); } });
    app.setNotFoundHandler((req, r) => (req.method === 'GET' ? r.sendFile('index.html') : r.code(404).send({ error: 'Not found' })));
  }
  return app;
}

async function authenticate(db: Db, req: FastifyRequest): Promise<User> {
  // Cookies are SameSite=Lax; the custom header also stops cross-site form posts.
  if (!['GET', 'HEAD'].includes(req.method) && req.headers['x-requested-with'] !== 'manai') throw new HttpError(403, 'Missing request header', 'csrf');
  const token = req.cookies[COOKIE];
  const [u] = token ? await db.q<User>(`SELECT u.id, u.name, u.email, u.role, u.branch_id FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = $1 AND s.expires_at > now() AND u.active`, [sha256(token)]) : [];
  if (!u) throw new HttpError(401, 'Sign in to continue', 'unauthenticated');
  return u;
}

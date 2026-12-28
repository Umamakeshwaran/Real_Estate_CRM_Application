import { z } from 'zod';
import type { Db } from '../db.ts';
import type { App } from '../app.ts';
import { audit, bad, conflict, need, notFound, type User } from '../lib.ts';
import { read, store } from '../files.ts';
import { sets } from './crm.ts';

const id = (r: any) => z.coerce.number().int().parse(r.params.id);
// Metres, x to the east and z to the south, measured from the centre of each rectangle.
const Rect = z.object({ x: z.number(), z: z.number(), w: z.number().positive(), d: z.number().positive() });
const Layout = z.object({ roads: z.array(Rect).max(500).default([]), parks: z.array(Rect).max(200).default([]), floor_height: z.number().min(2).max(10).optional(),
  bounds: z.object({ w: z.number().positive(), d: z.number().positive(), cz: z.number() }).optional() });
/** The site extent, worked out from what is drawn unless the layout states it. The site is centred on x = 0. */
export function withBounds(layout: any, units: { geom: any }[]) {
  const all = [...units.map((u) => u.geom).filter(Boolean), ...(layout?.roads ?? []), ...(layout?.parks ?? [])];
  if (layout?.bounds || !all.length) return layout;
  const x = Math.max(...all.map((r) => Math.abs(r.x) + r.w / 2)), z0 = Math.min(...all.map((r) => r.z - r.d / 2)), z1 = Math.max(...all.map((r) => r.z + r.d / 2));
  return { ...layout, bounds: { w: 2 * x, d: z1 - z0, cz: (z0 + z1) / 2 } };
}
const Project = z.object({
  branch_id: z.number().int(), name: z.string().trim().min(2).max(120), kind: z.enum(['plots', 'apartments', 'villas', 'commercial']), description: z.string().max(3000).default(''),
  address: z.string().trim().min(3).max(300), locality: z.string().trim().min(2).max(120), city: z.string().trim().min(2).max(80), state: z.string().trim().min(2).max(80), pincode: z.string().regex(/^[1-9]\d{5}$/, 'PIN code has 6 digits'),
  total_acres: z.number().positive().nullish(), lat: z.number().min(6).max(38).nullish(), lng: z.number().min(68).max(98).nullish(),
  rera_status: z.enum(['registered', 'applied', 'exempt']), rera_no: z.string().trim().max(80).nullish(), rera_valid_until: z.iso.date().nullish(), rera_website: z.string().max(200).nullish(), rera_exempt_reason: z.string().max(300).nullish(),
  approval_authority: z.string().max(80).nullish(), approval_no: z.string().max(80).nullish(), approval_date: z.iso.date().nullish(), survey_nos: z.string().max(200).nullish(),
  gst_percent: z.number().min(0).max(28).default(0), local_unit: z.enum(['cent', 'ground', 'sqyd', 'guntha', 'acre', 'sqm']).default('cent'),
  layout: Layout.optional(),
});
const rera = (p: any) => {
  if (p.rera_status === 'registered' && !(p.rera_no && p.rera_valid_until)) throw bad('A registered project needs its RERA number and validity date');
  if (p.rera_status === 'exempt' && !p.rera_exempt_reason) throw bad('Say why the project is exempt from RERA');
};
const Unit = z.object({
  code: z.string().trim().min(1).max(20), area_sqft: z.number().positive().max(1e8), carpet_sqft: z.number().positive().nullish(), rate_per_sqft: z.number().nonnegative().max(1e7),
  price: z.number().nonnegative().max(1e11).optional(), phase_id: z.number().int().nullish(), facing: z.string().max(20).nullish(), floor: z.number().int().nullish(), bedrooms: z.number().int().nullish(),
  geom: z.object({ x: z.number(), z: z.number(), w: z.number().positive(), d: z.number().positive(), rot: z.number().default(0) }).nullish(),
});

export async function projectRoutes(app: App, db: Db) {
  const { q } = db;
  const canEdit = async (u: User, pid: number) => {
    need(u, 'admin', 'manager');
    const [p] = await q('SELECT * FROM projects WHERE id = $1', [pid]);
    if (!p || (u.role === 'manager' && p.branch_id !== u.branch_id)) throw notFound('Project');
    return p;
  };
  app.get('/projects', async () => q(`SELECT p.*, b.name branch, count(u.id)::int units, count(u.id) FILTER (WHERE u.status = 'available')::int available, count(u.id) FILTER (WHERE u.status = 'reserved')::int reserved,
      count(u.id) FILTER (WHERE u.status = 'sold')::int sold, min(u.price) FILTER (WHERE u.status = 'available') from_price
    FROM projects p JOIN branches b ON b.id = p.branch_id LEFT JOIN units u ON u.project_id = p.id WHERE p.active GROUP BY p.id, b.name ORDER BY p.id`));
  app.get('/projects/:id', async (req) => {
    const pid = id(req), [p] = await q('SELECT p.*, b.name branch FROM projects p JOIN branches b ON b.id = p.branch_id WHERE p.id = $1', [pid]);
    if (!p) throw notFound('Project');
    const [units, phases, media] = await Promise.all([
      q('SELECT * FROM units WHERE project_id = $1 ORDER BY id', [pid]), q('SELECT * FROM project_phases WHERE project_id = $1 ORDER BY id', [pid]), q('SELECT id, kind, title, mime, size_bytes FROM media WHERE project_id = $1 ORDER BY id', [pid]),
    ]);
    return { ...p, layout: withBounds(p.layout, units), units, phases, media };
  });
  app.post('/projects', async (req, reply) => {
    need(req.user, 'admin', 'manager');
    const b = Project.parse(req.body); rera(b);
    if (req.user.role === 'manager' && b.branch_id !== req.user.branch_id) throw bad('You can only add projects to your own branch');
    const cols = Object.keys(b), [p] = await q(`INSERT INTO projects (${cols}) VALUES (${cols.map((_, i) => `$${i + 1}`)}) RETURNING id`, Object.values(b).map((v) => v ?? null));
    await audit(q, req.user.id, 'create', 'project', p.id);
    return reply.code(201).send(p);
  });
  app.patch('/projects/:id', async (req) => {
    const old = await canEdit(req.user, id(req)), raw = req.body as object;
    // Zod fills defaults even on partial input, so keep only the keys that were sent.
    const b = Object.fromEntries(Object.entries(Project.partial().parse(raw)).filter(([k]) => k in raw));
    if (req.user.role === 'manager') delete b.branch_id;
    rera({ ...old, ...b });
    const p: unknown[] = [old.id], s = sets(b, p);
    if (s) { await q(`UPDATE projects SET ${s} WHERE id = $1`, p); await audit(q, req.user.id, 'update', 'project', old.id, b); }
    return { ok: true };
  });
  app.post('/projects/:id/phases', async (req, reply) => {
    const pr = await canEdit(req.user, id(req));
    const b = z.object({ name: z.string().trim().min(1).max(80), status: z.enum(['planned', 'under_construction', 'ready']), possession_date: z.iso.date().nullish() }).parse(req.body);
    return reply.code(201).send((await q('INSERT INTO project_phases (project_id,name,status,possession_date) VALUES ($1,$2,$3,$4) RETURNING id', [pr.id, b.name, b.status, b.possession_date ?? null]))[0]);
  });
  // Bulk upsert, so an approved layout can be loaded from a spreadsheet in one go.
  app.post('/projects/:id/units', async (req, reply) => {
    const pr = await canEdit(req.user, id(req));
    const { units } = z.object({ units: z.array(Unit).min(1).max(3000) }).parse(req.body);
    await db.tx(async (t) => {
      for (const u of units) {
        const price = u.price ?? Math.round(u.area_sqft * u.rate_per_sqft);
        await t(`INSERT INTO units (project_id,code,area_sqft,carpet_sqft,rate_per_sqft,price,phase_id,facing,floor,bedrooms,geom) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)
          ON CONFLICT (project_id, code) DO UPDATE SET area_sqft = EXCLUDED.area_sqft, carpet_sqft = EXCLUDED.carpet_sqft, rate_per_sqft = EXCLUDED.rate_per_sqft, price = EXCLUDED.price,
            phase_id = EXCLUDED.phase_id, facing = EXCLUDED.facing, floor = EXCLUDED.floor, bedrooms = EXCLUDED.bedrooms, geom = COALESCE(EXCLUDED.geom, units.geom) WHERE units.status IN ('available','blocked')`,
          [pr.id, u.code, u.area_sqft, u.carpet_sqft ?? null, u.rate_per_sqft, price, u.phase_id ?? null, u.facing ?? null, u.floor ?? null, u.bedrooms ?? null, u.geom ? JSON.stringify(u.geom) : null]);
      }
      await audit(t, req.user.id, 'units_import', 'project', pr.id, { count: units.length });
    });
    return reply.code(201).send({ count: units.length });
  });
  app.patch('/units/:id', async (req) => {
    const [u] = await q('SELECT * FROM units WHERE id = $1', [id(req)]);
    if (!u) throw notFound('Unit');
    await canEdit(req.user, u.project_id);
    // reserved and sold are set only by bookings.
    const b = z.object({ rate_per_sqft: z.number().nonnegative().max(1e7).optional(), price: z.number().nonnegative().max(1e11).optional(), status: z.enum(['available', 'blocked']).optional() }).parse(req.body);
    if (!['available', 'blocked'].includes(u.status)) throw conflict('This unit has a live booking, so it cannot be edited');
    if (b.rate_per_sqft !== undefined && b.price === undefined) b.price = Math.round(u.area_sqft * b.rate_per_sqft);
    const p: unknown[] = [u.id], s = sets(b, p);
    if (s) {
      const done = await q(`UPDATE units SET ${s} WHERE id = $1 AND status IN ('available','blocked') RETURNING id`, p);
      if (!done.length) throw conflict('This unit was just booked');
      await audit(q, req.user.id, 'update', 'unit', u.id, { from: { price: u.price, status: u.status }, to: b });
    }
    return { ok: true };
  });

  const types: Record<string, [string[], number]> = { photo: [['image/jpeg', 'image/png', 'image/webp'], 15], panorama: [['image/jpeg', 'image/png', 'image/webp'], 40], model: [['model/gltf-binary'], 50], brochure: [['application/pdf'], 40] };
  app.post('/projects/:id/media', async (req, reply) => {
    const pr = await canEdit(req.user, id(req));
    const k = z.object({ kind: z.enum(['photo', 'panorama', 'model', 'brochure']), title: z.string().trim().min(1).max(120) }).parse(req.query);
    const file = await req.file();
    if (!file) throw bad('Choose a file');
    const f = await store(file, ...types[k.kind]);
    const [m] = await q('INSERT INTO media (project_id,kind,title,storage_key,mime,size_bytes) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [pr.id, k.kind, k.title, f.key, f.mime, f.size]);
    return reply.code(201).send(m);
  });
  app.get('/media/:id', async (req, reply) => {
    const [m] = await q('SELECT * FROM media WHERE id = $1', [id(req)]);
    if (!m) throw notFound('File');
    return reply.type(m.mime).header('cache-control', 'private, max-age=86400').send(await read(m.storage_key));
  });
}

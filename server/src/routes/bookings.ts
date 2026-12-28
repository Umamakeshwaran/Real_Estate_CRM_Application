import { z } from 'zod';
import type { Db, Q } from '../db.ts';
import type { App } from '../app.ts';
import { audit, bad, conflict, istParts, leadFor, log, need, notFound, scope, setting, type User } from '../lib.ts';
import { advanceCheck, buyerTds, reraCheck } from '../compliance.ts';
import { read, store } from '../files.ts';

const id = (r: any) => z.coerce.number().int().parse(r.params.id);
const LIVE = ['hold', 'booked', 'agreement', 'registered'];
const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;

export async function bookingRoutes(app: App, db: Db) {
  const { q } = db;
  async function bookingFor(t: Q, u: User, bid: number, lock = false) {
    const p: unknown[] = [bid];
    const [b] = await t(`SELECT b.* FROM bookings b JOIN leads l ON l.id = b.lead_id WHERE b.id = $1 AND ${scope(u, p)} ${lock ? 'FOR UPDATE OF b' : ''}`, p);
    if (!b) throw notFound('Booking');
    return b;
  }
  const paid = async (t: Q, bid: number): Promise<number> => (await t('SELECT COALESCE(sum(amount),0) s FROM payments WHERE booking_id = $1', [bid]))[0].s;
  const stage = async (t: Q, lead: number, key: string) => {
    if ((await t('SELECT 1 FROM stages WHERE key = $1', [key])).length) await t('UPDATE leads SET stage_key = $2, stage_changed_at = now(), updated_at = now() WHERE id = $1 AND stage_key <> $2', [lead, key]);
  };

  app.get('/bookings', async (req) => {
    const p: unknown[] = [], s = scope(req.user, p);
    return q(`SELECT b.*, un.code, un.area_sqft, pr.name project, pr.id project_id, c.name client_name, c.phone, u.name agent, (SELECT COALESCE(sum(amount),0) FROM payments x WHERE x.booking_id = b.id) paid
      FROM bookings b JOIN leads l ON l.id = b.lead_id JOIN clients c ON c.id = l.client_id JOIN units un ON un.id = b.unit_id JOIN projects pr ON pr.id = un.project_id LEFT JOIN users u ON u.id = b.agent_id WHERE ${s} ORDER BY b.id DESC LIMIT 300`, p);
  });
  app.get('/bookings/:id', async (req) => {
    const b = await bookingFor(q, req.user, id(req));
    const [[x], payments, documents] = await Promise.all([
      q(`SELECT un.code, un.area_sqft, un.facing, pr.name project, pr.id project_id, pr.rera_no, pr.local_unit, pr.kind, c.name client_name, c.phone, u.name agent FROM bookings b JOIN leads l ON l.id = b.lead_id JOIN clients c ON c.id = l.client_id
         JOIN units un ON un.id = b.unit_id JOIN projects pr ON pr.id = un.project_id LEFT JOIN users u ON u.id = b.agent_id WHERE b.id = $1`, [b.id]),
      q('SELECT p.*, u.name recorded_by_name FROM payments p LEFT JOIN users u ON u.id = p.recorded_by WHERE booking_id = $1 ORDER BY paid_on, id', [b.id]),
      q('SELECT id, kind, title, mime, size_bytes, created_at FROM documents WHERE booking_id = $1 ORDER BY id', [b.id]),
    ]);
    const total = payments.reduce((s, p) => s + p.amount, 0), gst = Math.round(b.price * b.gst_percent) / 100;
    return { ...b, ...x, payments, documents, money: { paid: total, gst, total: b.price + gst, balance: b.price + gst - total, buyer_tds: buyerTds(b.price), advance: advanceCheck(b.price, total, 0, b.agreement_date) } };
  });

  app.post('/bookings', async (req, reply) => {
    const b = z.object({ lead_id: z.number().int(), unit_id: z.number().int(), price: z.number().positive().max(1e11).optional() }).parse(req.body);
    const u = req.user, lead = await leadFor(q, u, b.lead_id);
    const out = await db.tx(async (t) => {
      const [unit] = await t(`SELECT un.*, pr.rera_status, pr.rera_valid_until, pr.gst_percent, pr.branch_id FROM units un JOIN projects pr ON pr.id = un.project_id WHERE un.id = $1 FOR UPDATE OF un`, [b.unit_id]);
      if (!unit) throw notFound('Unit');
      if (unit.branch_id !== lead.branch_id) throw bad('That unit belongs to another branch');
      const r = reraCheck(unit, istParts(new Date()).date);
      if (r) throw conflict(r, 'rera');
      if (unit.status !== 'available') throw conflict(`${unit.code} is no longer available`, 'unit_taken');
      const price = b.price ?? unit.price;
      if (price < unit.price && u.role === 'agent') throw conflict('Only a manager can hold a unit below its list price', 'discount');
      const { hold_hours } = await setting(t, 'booking');
      await t(`UPDATE units SET status = 'reserved' WHERE id = $1`, [unit.id]);
      const [bk] = await t(`INSERT INTO bookings (lead_id,unit_id,agent_id,status,price,gst_percent,hold_expires_at) VALUES ($1,$2,$3,'hold',$4,$5,$6) RETURNING id, hold_expires_at`,
        [lead.id, unit.id, lead.assigned_to ?? u.id, price, unit.gst_percent, new Date(Date.now() + hold_hours * 3_600_000)]);
      await log(t, lead.id, u.id, 'booking', `Held ${unit.code} at ${inr(price)} for ${hold_hours} hours`, { booking_id: bk.id });
      await audit(t, u.id, 'create', 'booking', bk.id, { price, list_price: unit.price });
      return bk;
    });
    return reply.code(201).send(out);
  });

  app.post('/bookings/:id/payments', async (req, reply) => {
    const b = z.object({ amount: z.number().positive().max(1e11), mode: z.enum(['upi', 'neft', 'rtgs', 'imps', 'cheque', 'dd', 'home_loan']), reference: z.string().trim().min(3, 'Enter the transaction reference').max(80), paid_on: z.iso.date(), note: z.string().max(300).optional() }).parse(req.body);
    if (b.paid_on > istParts(new Date()).date) throw bad('The payment date is in the future');
    await db.tx(async (t) => {
      const bk = await bookingFor(t, req.user, id(req), true);
      if (!LIVE.includes(bk.status)) throw conflict('This booking is closed');
      const so = await paid(t, bk.id), chk = advanceCheck(bk.price, so, b.amount, bk.agreement_date);
      if (!chk.ok) throw conflict(`RERA section 13 allows at most 10% (${inr(chk.cap)}) before the agreement for sale is registered. You can take ${inr(chk.remaining)} more now.`, 'rera_advance', chk);
      const due = bk.price * (1 + bk.gst_percent / 100);
      if (so + b.amount > due + 1) throw conflict(`This is more than the balance of ${inr(Math.round(due - so))}`);
      await t('INSERT INTO payments (booking_id,amount,mode,reference,paid_on,note,recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7)', [bk.id, b.amount, b.mode, b.reference, b.paid_on, b.note ?? null, req.user.id]);
      await log(t, bk.lead_id, req.user.id, 'payment', `Payment recorded: ${inr(b.amount)} by ${b.mode.replace('_', ' ').toUpperCase()}`, { booking_id: bk.id });
      if (bk.status === 'hold') { await t(`UPDATE bookings SET status = 'booked', booked_at = now(), hold_expires_at = NULL WHERE id = $1`, [bk.id]); await stage(t, bk.lead_id, 'booking'); }
      await audit(t, req.user.id, 'payment', 'booking', bk.id, { amount: b.amount, reference: b.reference });
    });
    return reply.code(201).send({ ok: true });
  });

  app.post('/bookings/:id/agreement', async (req) => {
    need(req.user, 'admin', 'manager');
    const b = z.object({ agreement_date: z.iso.date(), agreement_no: z.string().trim().min(2, 'Enter the registration number').max(80) }).parse(req.body);
    if (b.agreement_date > istParts(new Date()).date) throw bad('The agreement date is in the future');
    await db.tx(async (t) => {
      const bk = await bookingFor(t, req.user, id(req), true);
      if (bk.status !== 'booked') throw conflict('Record a booking payment before the agreement');
      await t(`UPDATE bookings SET status = 'agreement', agreement_date = $2, agreement_no = $3 WHERE id = $1`, [bk.id, b.agreement_date, b.agreement_no]);
      await t(`UPDATE units SET status = 'sold' WHERE id = $1`, [bk.unit_id]);
      await log(t, bk.lead_id, req.user.id, 'booking', `Agreement for sale registered (${b.agreement_no})`, { booking_id: bk.id });
      await audit(t, req.user.id, 'agreement', 'booking', bk.id, b);
    });
    return { ok: true };
  });
  app.post('/bookings/:id/register', async (req) => {
    need(req.user, 'admin', 'manager');
    const b = z.object({ registered_on: z.iso.date() }).parse(req.body);
    if (b.registered_on > istParts(new Date()).date) throw bad('The registration date is in the future');
    await db.tx(async (t) => {
      const bk = await bookingFor(t, req.user, id(req), true);
      if (bk.status !== 'agreement') throw conflict('Register the agreement for sale first');
      const due = bk.price * (1 + bk.gst_percent / 100) - (await paid(t, bk.id));
      if (due > 1) throw conflict(`${inr(Math.round(due))} is still due. Record it before the sale deed.`);
      await t(`UPDATE bookings SET status = 'registered', registered_on = $2 WHERE id = $1`, [bk.id, b.registered_on]);
      await stage(t, bk.lead_id, 'closed');
      await log(t, bk.lead_id, req.user.id, 'booking', 'Sale deed registered', { booking_id: bk.id });
      await audit(t, req.user.id, 'register', 'booking', bk.id, b);
    });
    return { ok: true };
  });
  app.post('/bookings/:id/cancel', async (req) => {
    const b = z.object({ reason: z.string().trim().min(3, 'Say why it is being cancelled').max(500), refund_amount: z.number().nonnegative().default(0) }).parse(req.body);
    await db.tx(async (t) => {
      const bk = await bookingFor(t, req.user, id(req), true);
      if (!LIVE.includes(bk.status)) throw conflict('This booking is already closed');
      if (bk.status === 'registered') throw conflict('A registered sale cannot be cancelled here');
      if (bk.status !== 'hold') need(req.user, 'admin', 'manager');
      if (b.refund_amount > (await paid(t, bk.id))) throw bad('The refund is more than the client has paid');
      await t(`UPDATE bookings SET status = 'cancelled', cancelled_at = now(), cancel_reason = $2, refund_amount = $3 WHERE id = $1`, [bk.id, b.reason, b.refund_amount]);
      await t(`UPDATE units SET status = 'available' WHERE id = $1`, [bk.unit_id]);
      const others = await t(`SELECT 1 FROM bookings WHERE lead_id = $1 AND status IN ('booked','agreement','registered')`, [bk.lead_id]);
      if (!others.length && bk.status !== 'hold') await stage(t, bk.lead_id, 'negotiation');
      await log(t, bk.lead_id, req.user.id, 'booking', `Booking cancelled: ${b.reason}`, { booking_id: bk.id, refund: b.refund_amount });
      await audit(t, req.user.id, 'cancel', 'booking', bk.id, b);
    });
    return { ok: true };
  });

  app.post('/bookings/:id/documents', async (req, reply) => {
    const bk = await bookingFor(q, req.user, id(req));
    const k = z.object({ kind: z.enum(['application', 'id_proof', 'allotment', 'agreement', 'receipt', 'sale_deed', 'other']), title: z.string().trim().min(1).max(120) }).parse(req.query);
    const file = await req.file();
    if (!file) throw bad('Choose a file');
    const f = await store(file, ['application/pdf', 'image/jpeg', 'image/png'], 15);
    await q('INSERT INTO documents (booking_id,kind,title,storage_key,mime,size_bytes,uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7)', [bk.id, k.kind, k.title, f.key, f.mime, f.size, req.user.id]);
    await log(q, bk.lead_id, req.user.id, 'document', `Document added: ${k.title}`, { booking_id: bk.id });
    return reply.code(201).send({ ok: true });
  });
  app.get('/documents/:id', async (req, reply) => {
    const [d] = await q('SELECT * FROM documents WHERE id = $1', [id(req)]);
    if (!d) throw notFound('Document');
    await bookingFor(q, req.user, d.booking_id);
    await audit(q, req.user.id, 'view', 'document', d.id);
    return reply.type(d.mime).header('cache-control', 'private, no-store').header('content-disposition', 'inline').send(await read(d.storage_key));
  });
}

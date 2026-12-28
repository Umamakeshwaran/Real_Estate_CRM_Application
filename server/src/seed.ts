// Demo data. Every person, phone number and approval number here is invented:
// phones start +910, which no Indian line does, so nobody can be called by accident.
import type { Db, Q } from './db.ts';
import { addSampleMedia } from './sample-media.ts';
import { migrate, openDb } from './db.ts';
import { DAY, hashPassword, newToken } from './lib.ts';
import { pathToFileURL } from 'node:url';

function rng(seed: number) { return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; }; }
const FT = 0.3048;
type U = { code: string; area: number; carpet?: number; rate: number; facing: string; floor?: number; beds?: number; geom: any; phase: number };

/** Four back-to-back blocks either side of a 40 ft spine road, park at the north-east. Metres. */
function plotted(rate: number) {
  const units: U[] = [], roads: any[] = [], main = 12.2, road = 9.1; let z = 0, n = 1;
  const rows = [{ w: 30, d: 40 }, { w: 30, d: 40 }, { w: 40, d: 60 }, { w: 24, d: 50 }];
  const half = 8 * 30 * FT, W = half * 2 + main;
  roads.push({ x: 0, z: -road / 2, w: W, d: road });
  for (const [bi, r] of rows.entries()) {
    const w = r.w * FT, d = r.d * FT, count = Math.floor(half / w + 0.01);
    for (const side of [0, 1]) for (const wing of [-1, 1]) for (let i = 0; i < count; i++) {
      if (bi === 0 && wing === 1 && i >= count - 3) continue; // open space reservation
      const corner = i === 0, cz = z + d / 2 + side * d;
      units.push({ code: `N-${String(n++).padStart(2, '0')}`, area: r.w * r.d, rate: rate + (corner ? 250 : 0) + (r.d >= 60 ? 150 : 0), facing: side ? 'South' : 'North', phase: bi < 2 ? 0 : 1,
        geom: { x: +(wing * (main / 2 + w / 2 + i * w)).toFixed(2), z: +cz.toFixed(2), w: +w.toFixed(2), d: +d.toFixed(2), rot: 0 } });
    }
    if (bi === 0) roads.push();
    z += d * 2; roads.push({ x: 0, z: z + road / 2, w: W, d: road }); z += road;
  }
  roads.push({ x: 0, z: z / 2 - road / 2, w: main, d: z + road });
  const parkW = 3 * 30 * FT, d0 = 40 * FT * 2;
  return { units, layout: { roads, parks: [{ x: +(W / 2 - parkW / 2).toFixed(2), z: d0 / 2, w: parkW, d: d0 }], bounds: { w: W, d: z + road, cz: z / 2 - road / 2 } } };
}
function tower(prefix: string, floors: number, rate: number) {
  const units: U[] = [], spec = [{ x: -9, z: -6, beds: 3, a: 1640 }, { x: 9, z: -6, beds: 3, a: 1640 }, { x: -9, z: 6, beds: 2, a: 1180 }, { x: 9, z: 6, beds: 2, a: 1180 }];
  for (const [t, ox] of [['A', -21], ['B', 21]] as const) for (let f = 1; f <= floors; f++) spec.forEach((s, i) =>
    units.push({ code: `${prefix}${t}-${f}0${i + 1}`, area: s.a, carpet: Math.round(s.a * 0.72), rate: rate + f * 40, facing: s.z < 0 ? 'North' : 'South', floor: f, beds: s.beds, phase: t === 'A' ? 0 : 1, geom: { x: ox + s.x, z: s.z, w: 15.5, d: 11, rot: 0 } }));
  return { units, layout: { roads: [{ x: 0, z: 26, w: 104, d: 9 }], parks: [{ x: 0, z: 0, w: 8, d: 24 }, { x: 0, z: -24, w: 96, d: 14 }], bounds: { w: 104, d: 66, cz: 0 }, floor_height: 3.1 } };
}
function villas(rate: number) {
  const units: U[] = []; let n = 1;
  for (const z of [-24, 0, 24]) for (let i = 0; i < 7; i++) units.push({ code: `V-${String(n++).padStart(2, '0')}`, area: 2400, carpet: 2850, rate: rate + (i === 0 || i === 6 ? 300 : 0), facing: 'South', beds: 4, phase: z === 24 ? 1 : 0, geom: { x: (i - 3) * 13.6, z, w: 12.2, d: 15, rot: 0 } });
  return { units, layout: { roads: [-12, 12, 36.5].map((z) => ({ x: 0, z, w: 104, d: 8 })), parks: [{ x: 0, z: -40, w: 96, d: 14 }], bounds: { w: 104, d: 96, cz: -2 } } };
}
function shops(rate: number) {
  const units: U[] = [];
  for (let f = 1; f <= 4; f++) for (let i = 0; i < 6; i++) units.push({ code: `S-${f}0${i + 1}`, area: f === 1 ? 640 : 820, carpet: f === 1 ? 520 : 660, rate: rate - (f - 1) * 1400, facing: 'East', floor: f, phase: 0, geom: { x: (i - 2.5) * 8.4, z: 0, w: 8, d: 16, rot: 0 } });
  return { units, layout: { roads: [{ x: 0, z: 18, w: 74, d: 12 }], parks: [{ x: 0, z: -15, w: 60, d: 8 }], bounds: { w: 74, d: 50, cz: 0 }, floor_height: 4 } };
}

export async function seed(db: Db, password: string) {
  await db.tx(async (q: Q) => {
    if ((await q('SELECT 1 FROM users LIMIT 1')).length) throw new Error('The database already has users. Demo data goes only into an empty one.');
    const r = rng(20261228), pick = <T>(a: readonly T[]) => a[Math.floor(r() * a.length)], hash = await hashPassword(password), now = Date.now();
    const ago = (days: number) => new Date(now - days * DAY);
    const ids = async (sql: string, rows: unknown[][]) => { const out: number[] = []; for (const x of rows) out.push((await q(sql, x))[0].id); return out; };
    const branches = await ids('INSERT INTO branches (name,city,state,pincode) VALUES ($1,$2,$3,$4) RETURNING id', [['Chennai', 'Chennai', 'Tamil Nadu', '600041'], ['Coimbatore', 'Coimbatore', 'Tamil Nadu', '641018'], ['Bengaluru', 'Bengaluru', 'Karnataka', '560001']]);
    const people: [string, string, string, number | null, string[]][] = [
      ['Meenakshi Raman', 'admin', 'admin', null, ['en', 'ta']],
      ['Arvind Subramaniam', 'chennai.manager', 'manager', 0, ['en', 'ta']], ['Fathima Begum', 'coimbatore.manager', 'manager', 1, ['en', 'ta', 'ml']], ['Raghav Shetty', 'bengaluru.manager', 'manager', 2, ['en', 'kn', 'hi']],
      ['Divya Krishnan', 'divya', 'agent', 0, ['en', 'ta']], ['Joseph Antony', 'joseph', 'agent', 0, ['en', 'ta', 'ml']], ['Imran Khan', 'imran', 'agent', 0, ['en', 'hi']],
      ['Selvi Murugan', 'selvi', 'agent', 1, ['ta', 'en']], ['Prakash Gounder', 'prakash', 'agent', 1, ['ta', 'en']], ['Ananya Rao', 'ananya', 'agent', 2, ['en', 'kn']], ['Vikram Singh', 'vikram', 'agent', 2, ['en', 'hi']],
    ];
    const users = await ids('INSERT INTO users (name,email,role,branch_id,languages,password_hash,rera_agent_no) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
      people.map(([n, e, role, b, l]) => [n, `${e}@demo.manai.test`, role, b === null ? null : branches[b], l, hash, role === 'agent' ? `DEMO-AGENT-${e.toUpperCase()}` : null]));
    const agents = [[4, 5, 6], [7, 8], [9, 10]].map((g) => g.map((i) => users[i]));

    const defs = [
      { b: 0, name: 'Neithal Shores', kind: 'plots', g: plotted(3150), acres: 7.2, addr: 'East Coast Road, near Muttukadu', loc: 'Muttukadu', city: 'Chennai', st: 'Tamil Nadu', pin: '603112', lat: 12.82, lng: 80.24, auth: 'CMDA', gst: 0, unit: 'ground', survey: '114/2A, 114/2B, 115/1', desc: 'Plotted development a short walk from the backwaters, with 40 ft and 30 ft tar roads, street lights and a gated entrance.', phases: ['Phase 1', 'Phase 2'] },
      { b: 1, name: 'Kurinji Heights', kind: 'apartments', g: tower('', 9, 5600), acres: 2.1, addr: 'Thadagam Road', loc: 'Vadavalli', city: 'Coimbatore', st: 'Tamil Nadu', pin: '641041', lat: 11.03, lng: 76.9, auth: 'DTCP', gst: 5, unit: 'cent', survey: '87/3', desc: 'Two towers of 2 and 3 bedroom homes facing the Western Ghats.', phases: ['Tower A', 'Tower B'] },
      { b: 2, name: 'Mullai Greens', kind: 'villas', g: villas(7200), acres: 3.4, addr: 'Off Bellary Road', loc: 'Devanahalli', city: 'Bengaluru', st: 'Karnataka', pin: '562110', lat: 13.25, lng: 77.71, auth: 'BIAAPA', gst: 5, unit: 'guntha', survey: '42/1, 42/2', desc: 'Four bedroom independent villas on 40 by 60 sites, twenty minutes from the airport.', phases: ['Phase 1', 'Phase 2'] },
      { b: 0, name: 'Palai Trade Centre', kind: 'commercial', g: shops(11800), acres: 0.8, addr: '100 Feet Road', loc: 'Velachery', city: 'Chennai', st: 'Tamil Nadu', pin: '600042', lat: 12.98, lng: 80.22, auth: 'CMDA', gst: 12, unit: 'ground', survey: '9/4', desc: 'Street-facing showrooms with offices above. RERA registration has been applied for, so nothing can be booked yet.', phases: ['Building'] },
    ];
    const projects: number[] = [], stock: { id: number; price: number }[][] = [];
    for (const [i, d] of defs.entries()) {
      const reg = i !== 3;
      const [p] = await q(`INSERT INTO projects (branch_id,name,kind,description,address,locality,city,state,pincode,lat,lng,total_acres,rera_status,rera_no,rera_valid_until,rera_website,approval_authority,approval_no,approval_date,survey_nos,gst_percent,local_unit,layout)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23::jsonb) RETURNING id`,
        [branches[d.b], d.name, d.kind, d.desc, d.addr, d.loc, d.city, d.st, d.pin, d.lat, d.lng, d.acres, reg ? 'registered' : 'applied', reg ? `DEMO/RERA/000${i + 1}/2026` : null, reg ? '2029-03-31' : null, d.st === 'Karnataka' ? 'rera.karnataka.gov.in' : 'rera.tn.gov.in', d.auth, `DEMO/${d.auth}/${210 + i}`, '2026-02-14', d.survey, d.gst, d.unit, JSON.stringify(d.g.layout)]);
      projects.push(p.id);
      const ph = await ids('INSERT INTO project_phases (project_id,name,status,possession_date) VALUES ($1,$2,$3,$4) RETURNING id', d.phases.map((n, k) => [p.id, n, k ? 'planned' : i === 0 ? 'ready' : 'under_construction', k ? '2028-12-31' : i === 0 ? null : '2027-12-31']));
      const list = [];
      for (const u of d.g.units) {
        const price = Math.round(u.area * u.rate);
        const [x] = await q('INSERT INTO units (project_id,phase_id,code,area_sqft,carpet_sqft,rate_per_sqft,price,facing,floor,bedrooms,geom) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb) RETURNING id', [p.id, ph[u.phase], u.code, u.area, u.carpet ?? null, u.rate, price, u.facing, u.floor ?? null, u.beds ?? null, JSON.stringify(u.geom)]);
        list.push({ id: x.id, price });
      }
      stock.push(list);
    }

    const first = ['Karthik', 'Lakshmi', 'Suresh', 'Priya', 'Venkatesh', 'Kavitha', 'Rajesh', 'Deepa', 'Mohammed', 'Anitha', 'Ganesh', 'Shalini', 'Balaji', 'Revathi', 'Thomas', 'Nithya', 'Sanjay', 'Pooja', 'Harish', 'Swathi', 'Manoj', 'Geetha', 'Naveen', 'Aishwarya', 'Rahul', 'Sangeetha', 'Vijay', 'Bhavani', 'Ashok', 'Keerthana'];
    const last = ['Iyer', 'Natarajan', 'Reddy', 'Kumar', 'Pillai', 'Sharma', 'Nair', 'Chandran', 'Gupta', 'Menon', 'Rajan', 'Patel', 'Hegde', 'Mathew', 'Sundaram', 'Verma'];
    const areas = [['Sholinganallur', 'Thoraipakkam', 'Adyar', 'Tambaram', 'Kelambakkam'], ['RS Puram', 'Saravanampatti', 'Peelamedu', 'Singanallur'], ['Yelahanka', 'Hebbal', 'Whitefield', 'Thanisandra']];
    const sources = ['website', 'website', 'ads', 'ads', 'ads', 'whatsapp', 'whatsapp', 'call', 'manual', 'referral'];
    const mix: [string, number][] = [['new', 14], ['contacted', 18], ['interested', 22], ['followup', 15], ['site_visit', 16], ['negotiation', 11], ['booking', 34], ['closed', 14], ['no_response', 10], ['on_hold', 6], ['not_interested', 12]];
    const past: Record<string, string[]> = { new: [], contacted: [], interested: ['contacted'], followup: ['contacted', 'interested'], site_visit: ['contacted', 'interested', 'followup'], negotiation: ['contacted', 'interested', 'site_visit'], booking: ['contacted', 'interested', 'site_visit', 'negotiation'], closed: ['contacted', 'interested', 'site_visit', 'negotiation', 'booking'], no_response: ['contacted'], on_hold: ['contacted', 'interested'], not_interested: ['contacted'] };
    const names = Object.fromEntries((await q('SELECT key,name FROM stages')).map((s) => [s.key, s.name]));
    let n = 0;
    for (const [stage, count] of mix) for (let i = 0; i < count; i++, n++) {
      const pi = pick([0, 0, 0, 1, 1, 2, 2]), d = defs[pi], b = d.b, agent = pick(agents[b]), lang = b === 2 ? pick(['en', 'hi', 'en']) : pick(['ta', 'ta', 'en', 'hi']);
      const age = stage === 'new' ? r() * 3 : stage === 'closed' ? 45 + r() * 38 : stage === 'booking' ? 15 + r() * 60 : 4 + r() * 60, created = ago(age), sale = stage === 'booking' || stage === 'closed';
      const [c] = await q('INSERT INTO clients (name,phone,email,language,city,state,pincode,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id', [`${first[n % 30]} ${last[(n * 7 + Math.floor(n / 30)) % 16]}`, `+910000${String(100000 + n * 137).slice(-6)}`, n % 3 ? `client${n}@example.com` : null, lang, d.city, d.st, d.pin, created]);
      let deal: { id: number; price: number } | undefined;
      if (sale) deal = stock[pi].splice(Math.floor(r() * Math.min(stock[pi].length, 60)), 1)[0];
      const list = deal?.price ?? pick(stock[pi]).price, max = Math.round((list * (0.95 + r() * 0.25)) / 1e5) * 1e5;
      const moved = ago(age * (stage === 'new' ? 1 : sale ? 0.35 : r() * 0.5));
      const [l] = await q(`INSERT INTO leads (client_id,project_id,branch_id,source_key,campaign,stage_key,assigned_to,property_type,preferred_location,budget_min,budget_max,interest,requirements,lost_reason,created_at,stage_changed_at,updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$16) RETURNING id`, [c.id, projects[pi], branches[b], pick(sources), null, stage, agent, d.kind, pick(areas[b]), Math.round((max * 0.75) / 1e5) * 1e5, max,
        stage === 'new' ? null : pick(['hot', 'warm', 'warm', 'cold']), pick(['Wants a corner plot or an end unit.', 'Buying for parents, prefers a quiet street.', 'Investment, will need a home loan.', 'Prefers east facing.', 'Moving from a rented flat next year.', null]), stage === 'not_interested' ? pick(['Bought elsewhere', 'Budget does not fit', 'Location too far']) : null, created, moved]);
      const act = (kind: string, body: string, at: Date, meta: object = {}) => q('INSERT INTO activities (lead_id,user_id,kind,body,meta,created_at) VALUES ($1,$2,$3,$4,$5::jsonb,$6)', [l.id, agent, kind, body, JSON.stringify(meta), at]);
      await act('created', 'Lead created', created);
      const path = [...past[stage], stage].filter((s) => s !== 'new'); let prev = 'new';
      for (const [k, s] of path.entries()) { const at = new Date(+created + ((+moved - +created) * (k + 1)) / path.length); await act('stage', `${names[prev]} → ${names[s]}`, at, { from: prev, to: s }); if (s === 'contacted') await act('call', pick(['Spoke for five minutes, shared the brochure on WhatsApp.', 'Explained the approvals and price list.', 'Asked for the location map and payment plan.']), at); prev = s; }
      if (['negotiation', 'booking', 'closed'].includes(stage) || (stage === 'site_visit' && i % 2)) {
        const at = new Date(+created + (+moved - +created) * 0.7);
        await q(`INSERT INTO followups (lead_id,kind,title,due_at,assigned_to,status,completed_at,created_at) VALUES ($1,'site_visit','Site visit',$2,$3,'done',$2,$4)`, [l.id, at, agent, created]);
        await act('site_visit', 'Completed: Site visit', at);
      }
      if (['contacted', 'interested', 'followup', 'site_visit', 'negotiation', 'new', 'no_response'].includes(stage) && i % 5) {
        const visit = stage === 'site_visit' && i % 2 === 0, due = new Date(now + (i % 6 === 1 ? -1 : 1) * (0.1 + r() * (i % 3 ? 1.2 : 5)) * DAY);
        // Keep appointments inside Indian working hours.
        due.setUTCHours(5 + Math.floor(r() * 7), pick([0, 30]), 0, 0);
        await q('INSERT INTO followups (lead_id,kind,title,due_at,assigned_to) VALUES ($1,$2,$3,$4,$5)', [l.id, visit ? 'site_visit' : pick(['call', 'call', 'meeting', 'reminder']), visit ? `Site visit at ${d.name}` : stage === 'new' ? 'First call to new lead' : pick(['Call back about pricing', 'Send the payment schedule', 'Discuss loan options', 'Share the approval copies']), due, agent]);
      }
      if (n % 3 === 0 && stage !== 'not_interested') await q(`INSERT INTO consents (client_id,channel,basis,origin,evidence,notice_version,obtained_at) VALUES ($1,'ai_voice','explicit','client_initiated','Ticked the automated-call box on the enquiry form','v1',$2)`, [c.id, created]);
      if (stage === 'not_interested' && i % 3 === 0) await q(`UPDATE clients SET opted_out_at = $2, opt_out_channel = 'agent' WHERE id = $1`, [c.id, moved]);
      if (deal) {
        const p = deal.price, signed = stage === 'closed' || i % 3 !== 0, status = stage === 'closed' ? 'registered' : signed ? 'agreement' : 'booked', on = (f: number) => new Date(+moved + (now - +moved) * f);
        const day = (x: Date) => x.toISOString().slice(0, 10), gst = d.gst, due = Math.round(p * (1 + gst / 100));
        const [bk] = await q(`INSERT INTO bookings (lead_id,unit_id,agent_id,status,price,gst_percent,booked_at,agreement_date,agreement_no,registered_on,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$7) RETURNING id`, [l.id, deal.id, agent, status, p, gst, moved, signed ? day(on(0.3)) : null, signed ? `DEMO-AFS-${1000 + n}` : null, stage === 'closed' ? day(on(0.8)) : null]);
        const pays: [number, string, Date][] = [[Math.round(p * 0.05), 'upi', moved]];
        if (signed) pays.push([Math.round(p * 0.2), 'neft', on(0.4)]);
        if (stage === 'closed') pays.push([due - pays[0][0] - pays[1][0], 'home_loan', on(0.7)]);
        for (const [k, [amt, mode, at]] of pays.entries()) await q('INSERT INTO payments (booking_id,amount,mode,reference,paid_on,recorded_by,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)', [bk.id, amt, mode, `DEMO${n}${k}`, day(at), agent, at]);
        await q('UPDATE units SET status = $2 WHERE id = $1', [deal.id, signed ? 'sold' : 'reserved']);
      }
    }
    // Two calls waiting to be tried in the practice console, one in Tamil and one in English.
    for (const lang of ['ta', 'en']) {
      const [l] = await q(`SELECT l.id FROM leads l JOIN clients c ON c.id = l.client_id JOIN consents k ON k.client_id = c.id WHERE c.language = $1 AND l.stage_key IN ('contacted','interested') AND c.opted_out_at IS NULL ORDER BY l.id LIMIT 1`, [lang]);
      if (l) await q(`INSERT INTO voice_calls (lead_id,purpose,language,mode,status,scheduled_at,token,state) VALUES ($1,'requirements',$2,'simulated','ready',now(),$3,'{"step":0}')`, [l.id, lang, newToken()]);
    }
  });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.env.NODE_ENV === 'production') throw new Error('Demo data is for development only');
  if (!process.env.DEMO_PASSWORD) throw new Error('Copy .env.example to .env first, it sets DEMO_PASSWORD');
  const db = await openDb();
  await migrate(db);
  await seed(db, process.env.DEMO_PASSWORD);
  await addSampleMedia(db);
  await db.close();
  console.log('Demo data ready. Accounts are listed in README.md.');
}

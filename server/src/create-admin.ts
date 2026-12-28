// ADMIN_EMAIL=... ADMIN_PASSWORD=... ADMIN_NAME=... npm run create-admin -w server
import { migrate, openDb } from './db.ts';
import { hashPassword } from './lib.ts';
const { ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_NAME = 'Administrator' } = process.env;
if (!ADMIN_EMAIL || !ADMIN_PASSWORD || ADMIN_PASSWORD.length < 10) { console.error('Set ADMIN_EMAIL and ADMIN_PASSWORD (at least 10 characters).'); process.exit(1); }
const db = await openDb();
await migrate(db);
await db.q(`INSERT INTO users (name,email,role,password_hash) VALUES ($1,$2,'admin',$3) ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, role = 'admin', active = true`, [ADMIN_NAME, ADMIN_EMAIL.toLowerCase(), await hashPassword(ADMIN_PASSWORD)]);
console.log('Administrator ready.');
await db.close();

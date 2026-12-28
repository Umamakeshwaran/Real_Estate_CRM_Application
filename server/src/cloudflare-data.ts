// Moves records to and from the CRM on Cloudflare. Reads CRM_URL and MAINTENANCE_KEY from .env.cloudflare.
//   npm run cf:backup                     saves the live records and files to backups/
//   npm run cf:load -- <backup.json>      fills an EMPTY live database from a backup
//   ... --new-passwords                   gives every account its own new password, written to backups/
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { hashPassword } from './lib.ts';
import { counts, fileKeys, type Dump } from './transfer.ts';

const { CRM_URL, MAINTENANCE_KEY } = process.env, [cmd, file, flag] = process.argv.slice(2);
if (!CRM_URL || !MAINTENANCE_KEY) throw new Error('Set CRM_URL and MAINTENANCE_KEY in .env.cloudflare');
const api = async (method: string, what: string, body?: BodyInit) => {
  const r = await fetch(`${CRM_URL.replace(/\/$/, '')}/api/maintenance/${what}`, { method, body, headers: { 'x-maintenance-key': MAINTENANCE_KEY } });
  if (!r.ok) throw new Error(`${method} ${what.split('?')[0]}: ${r.status} ${await r.text()}`);
  return r;
};
await mkdir('../backups', { recursive: true });

if (cmd === 'backup') {
  const d = (await (await api('GET', 'export')).json()) as Dump;
  for (const k of fileKeys(d)) d.files[k] = Buffer.from(await (await api('GET', `file?key=${encodeURIComponent(k)}`)).arrayBuffer()).toString('base64');
  const name = path.resolve('../backups', `cloudflare-${d.exported_at.replace(/[:.]/g, '-')}.json`);
  await writeFile(name, JSON.stringify(d));
  console.log(name); console.log(counts(d));
} else if (cmd === 'load' && file) {
  const d = JSON.parse(await readFile(path.resolve(process.env.INIT_CWD ?? '.', file), 'utf8')) as Dump;
  if (flag === '--new-passwords') {
    const lines = [];
    for (const u of d.tables.users as any[]) { const p = randomBytes(12).toString('base64url'); u.password_hash = await hashPassword(p); lines.push(`${u.role}\t${u.email}\t${p}`); }
    const out = path.resolve('../backups', 'cloudflare-sign-ins.txt');
    await writeFile(out, `Sign-ins for ${CRM_URL}\nKeep this file private. Delete it once the passwords are in a password manager.\n\n${lines.join('\n')}\n`, { flag: 'wx', mode: 0o600 });
    console.log(`New passwords written to ${out}`);
  }
  const live = await (await api('POST', 'load', JSON.stringify({ ...d, files: {} }))).json();
  for (const [k, v] of Object.entries(d.files)) await api('PUT', `file?key=${encodeURIComponent(k)}`, Buffer.from(v, 'base64'));
  if (JSON.stringify(live) !== JSON.stringify(counts(d))) throw new Error(`Counts differ. Backup ${JSON.stringify(counts(d))}, live ${JSON.stringify(live)}`);
  console.log('Loaded, and every count matches:'); console.log(live);
} else throw new Error('Use "backup" or "load <file> [--new-passwords]"');

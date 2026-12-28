// npm run backup: writes every record and uploaded file to backups/<time>.json. Stop the server first when using the embedded database.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { migrate, openDb } from './db.ts';
import { counts, dump } from './transfer.ts';
const db = await openDb();
await migrate(db);
const root = path.resolve(process.env.STORAGE_DIR || '../storage');
const d = await dump(db, (k) => readFile(path.join(root, path.basename(k))));
await db.close();
await mkdir('../backups', { recursive: true });
const name = path.resolve('../backups', `${d.exported_at.replace(/[:.]/g, '-')}.json`);
await writeFile(name, JSON.stringify(d));
console.log(name); console.log(counts(d));

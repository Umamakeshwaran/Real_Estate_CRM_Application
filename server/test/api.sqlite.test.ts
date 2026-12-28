// The full API suite again, on SQLite as used on Cloudflare.
process.env.TEST_DB = 'sqlite';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
await import('./api.test.ts');
test('the Cloudflare build includes every migration', () => {
  const worker = readFileSync(new URL('../src/worker.ts', import.meta.url), 'utf8');
  for (const f of readdirSync(new URL('../migrations', import.meta.url))) assert.ok(worker.includes(`['${f}',`), f);
});
export {};

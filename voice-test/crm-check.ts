// Runs the CRM's own call rules on the script lines and on every transcript in results/.
// From the project folder: npx tsx voice-test/crm-check.ts
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { globalIntent, parseBudget } from '../server/src/dialogue.ts';

const here = new URL('.', import.meta.url);
const read = (p: string) => JSON.parse(readFileSync(new URL(p, here), 'utf8'));
type Phrase = { id: string; lang: string; text?: string; facts: { budget?: number; intent?: string } };
const phrases: Phrase[] = read('phrases.json');
const results = new URL('results/', here);

function check(p: Phrase, text: string) {
  const s = globalIntent(text, { step: 1 }, p.lang)?.state;
  const heard = s?.opted_out ? 'stop' : s?.wants_human ? 'human' : undefined;
  if (p.facts.budget) return { kind: 'budget', ok: parseBudget(text) === p.facts.budget };
  if (p.facts.intent === 'stop' || p.facts.intent === 'human') return { kind: p.facts.intent, ok: heard === p.facts.intent };
  return { kind: 'false alarm', ok: !heard }; // an ordinary line must not end the call
}

const rows: Record<string, unknown>[] = [];
const add = (source: string, condition: string, id: string, text: string) => {
  const p = phrases.find((x) => x.id === id);
  if (p) rows.push({ source, condition, id, lang: p.lang, text, ...check(p, text) });
};
for (const p of phrases) if (p.text) add('script', 'exact', p.id, p.text);
if (existsSync(results)) for (const f of readdirSync(results).filter((x) => /^stt-.*\.json$/.test(x))) {
  const r = read(`results/${f}`);
  for (const c of r.clips) add(r.engine, c.condition, c.id, c.text);
}
mkdirSync(results, { recursive: true });
writeFileSync(new URL('crm.json', results), JSON.stringify({ rows }, null, 1));
const bad = rows.filter((r) => !r.ok);
console.log(`${rows.length - bad.length} of ${rows.length} lines handled correctly by the CRM's rules.`);
for (const r of bad) console.log(`  missed ${r.kind}: ${r.id} (${r.source}, ${r.condition}) ${r.text}`);

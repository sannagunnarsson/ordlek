// data/vocab/answer-words.json: every single word the vocabulary uses as an English or Swedish translation, normalised
// like an answer. The answer check uses it so that a "typo" is never another real word (hose / house, har / här).
// Run after the vocabulary or the overrides change: npm run vocab:answer-words
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LANG_CODES } from '../../shared/languages.ts';
import { glossCandidates } from '../../shared/text.ts';
import { finalEntry } from '../../server/scripts/seed-lib.ts';

const DATA = join(import.meta.dirname, '..', '..', 'data', 'vocab');
const out = { en: new Set<string>(), sv: new Set<string>() };
for (const l of LANG_CODES) for (const raw of JSON.parse(readFileSync(join(DATA, `${l}.json`), 'utf8'))) {
  const v = finalEntry(raw);
  for (const tl of ['en', 'sv'] as const) for (const g of glossCandidates([...(v.translations[tl] ?? []), ...(v.senses ?? []).flatMap((s) => s[tl] ?? [])], tl)) if (/^\p{L}{2,}$/u.test(g)) out[tl].add(g);
  // Swedish is also a language learners study here: its own words are real words too.
  if (l === 'sv') for (const f of [v.lemma, ...(v.forms ?? [])]) if (/^\p{L}{2,}$/u.test(f)) out.sv.add(f.toLowerCase());
}
writeFileSync(join(DATA, 'answer-words.json'), JSON.stringify({ en: [...out.en].sort(), sv: [...out.sv].sort() }) + '\n');
console.log(`en ${out.en.size}, sv ${out.sv.size}`);

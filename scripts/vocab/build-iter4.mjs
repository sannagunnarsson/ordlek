// Iteration 4 entry point: Spanish + Italian end to end, plus clean-ups of the existing fr/sv data that do not need a
// full rebuild. Run after download.mjs:  node scripts/vocab/build-iter4.mjs
//  1. es/it vocabularies (build-romance.mjs)          4. examples + sentence bank for es/it (build-sentences.mjs, with
//  2. Swedish glosses for es/it (sv-gloss.mjs),           Tatoeba indirect Swedish translations as a fallback)
//     also per sense (senses split by word class)    5. sense -> example indexes
//  3. generic English gloss clean-up for fr/sv         6. sources.json + validate.mjs
// zh/ja/fr/sv examples are NOT regenerated here (curated sense overrides point at their example indexes); their extra
// Swedish examples come from build-sv-examples.mjs (data/vocab/overrides/sv-examples.json).
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OUT, RAW, readJson, writeJson, cleanGlossList, englishVerbCounts, rawGlossNoise, glossKey } from './lib.mjs';
import { buildRomance } from './build-romance.mjs';
import { addSwedishGlosses, loadTransGroups, loadSwedishEnglish, rankSwedish, groupsFor } from './sv-gloss.mjs';
import { buildSentences, glossRegex } from './build-sentences.mjs';
import { writeSources } from './sources.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const langs = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const doRomance = !langs.length || langs.includes('es') || langs.includes('it');

// --- 3. fr/sv English gloss clean-up (generic; see lib.mjs glossProblem)
const existing = Object.fromEntries(['fr', 'sv', 'es', 'it'].map((l) => { try { return [l, readJson(join(OUT, `${l}.json`))]; } catch { return [l, []]; } }));
const enVerbs = englishVerbCounts(Object.values(existing));
for (const lang of ['fr', 'sv']) {
  const arr = existing[lang];
  const noise = await rawGlossNoise(join(RAW, 'kaikki', lang === 'fr' ? 'French.jsonl' : 'Swedish.jsonl'), new Set(arr.map((e) => e.lemma)));
  let changed = 0;
  for (const e of arr) {
    const before = e.translations.en.length;
    const bad = noise.get(e.lemma);
    e.translations.en = cleanGlossList(e.translations.en, e.pos, enVerbs).filter((g, i) => i === 0 || !bad?.has(glossKey(g)));
    if (e.translations.en.length !== before) changed++;
  }
  writeJson(join(OUT, `${lang}.json`), arr);
  console.log(`gloss clean-up ${lang}: ${changed} entries changed`);
}

if (doRomance) {
  const all = {};
  for (const l of ['es', 'it']) if (!langs.length || langs.includes(l)) all[l] = await buildRomance(l, enVerbs);
  // --- 2. Swedish glosses (entry + per sense)
  const idx = await loadTransGroups();
  const svEnglish = await loadSwedishEnglish();
  console.log('swedish glosses:', await addSwedishGlosses(all, { idx, svEnglish }));
  for (const arr of Object.values(all)) for (const e of arr) {
    if (!e.senses) continue;
    for (const s of e.senses) {
      if (s.pos === e.pos && e.translations.sv) { s.sv = e.translations.sv.slice(0, 3); continue; }
      const r = rankSwedish({ lang: e.lang, lemma: e.lemma, pos: s.pos, translations: { en: s.en } }, groupsFor(e, idx), svEnglish);
      if (r.length) s.sv = r.map((x) => x.sv).slice(0, 3);
    }
  }
  // --- 4. examples
  const stats = await buildSentences(all, { svIndirect: true, svBonus: 1.6 });
  console.log(stats);
  // --- 5. senses -> example indexes (an example belongs to the sense whose gloss its English translation contains)
  for (const arr of Object.values(all)) for (const e of arr) {
    if (!e.senses || !e.examples) continue;
    e.senses.forEach((s) => {
      const res = s.en.map(glossRegex).filter(Boolean);
      const ix = e.examples.map((x, i) => (res.some((r) => r.test(x.translations.en)) ? i : -1)).filter((i) => i >= 0);
      if (ix.length) s.examples = ix;
    });
  }
  for (const [l, arr] of Object.entries(all)) { writeJson(join(OUT, `${l}.json`), arr); console.log(l, arr.length); }
}
writeSources();
execFileSync('node', [join(here, 'validate.mjs')], { stdio: 'inherit' });

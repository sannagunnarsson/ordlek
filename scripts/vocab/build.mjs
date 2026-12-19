// Single entry point: node scripts/vocab/build.mjs [--skip-download]
// Downloads raw data (cached in data/raw), then builds vocab, sentences, illustrations and validates.
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OUT, writeJson, LEVELS } from './lib.mjs';
import { buildZh } from './build-zh.mjs';
import { buildJa } from './build-ja.mjs';
import { buildFr } from './build-fr.mjs';
import { buildSv } from './build-sv.mjs';
import { addSwedishGlosses } from './sv-gloss.mjs';
import { writeSources } from './sources.mjs';
import { buildIllustrations } from './build-illustrations.mjs';
import { buildSentences } from './build-sentences.mjs';

const here = dirname(fileURLToPath(import.meta.url));
if (!process.argv.includes('--skip-download')) execFileSync('node', [join(here, 'download.mjs')], { stdio: 'inherit' });

// English gloss hygiene: verbs from Wiktionary-style sources get a uniform "to " prefix.
const fixVerb = (e) => {
  if (e.pos !== 'verb' || e.lang === 'zh' || e.lang === 'ja') return;
  e.translations.en = [...new Set(e.translations.en.map((g) => (/^to /i.test(g) ? 'to ' + g.slice(3) : 'to ' + g)))];
};
const fixCase = (e) => { e.translations.en = e.translations.en.map((g) => (/^[A-Z][a-z]+$/.test(g) && e.lang === 'sv' && e.pos !== 'noun' ? g.toLowerCase() : g)); };

const zh = buildZh(); const ja = buildJa(); const fr = await buildFr(); const sv = await buildSv();
for (const e of [...fr, ...sv]) { fixCase(e); fixVerb(e); }
const all = { fr, sv, zh, ja };
console.log('swedish glosses (wiktionary-trans):', await addSwedishGlosses(all));
await buildIllustrations(all);
const sents = await buildSentences(all);
for (const l of Object.keys(all)) {
  writeJson(join(OUT, `${l}.json`), all[l]);
  console.log(l, all[l].length);
}
writeSources();
execFileSync('node', [join(here, 'validate.mjs')], { stdio: 'inherit' });

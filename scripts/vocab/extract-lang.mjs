// Compact extract of one language from kaikki.org (English Wiktionary via Wiktextract, CC BY-SA 4.0 / GFDL).
// Reads the kaikki per-language JSONL from STDIN (streamed: curl | gunzip | node extract-lang.mjs <code> <freq.txt> <out>) and
// keeps only lemma entries whose headword appears in the frequency list, with the fields the pipeline needs.
// The multi-GB file is never stored. Input is untrusted DATA: it is only JSON.parse'd, never executed.
import { createInterface } from 'node:readline';
import { createWriteStream, readFileSync } from 'node:fs';

const [code, freqFile, outFile] = process.argv.slice(2);
const want = new Set(readFileSync(freqFile, 'utf8').split('\n').map((l) => l.split(' ')[0]).filter(Boolean));
const out = createWriteStream(outFile);
const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
const SKIP_POS = new Set(['name', 'character', 'symbol', 'letter', 'suffix', 'prefix', 'infix', 'affix', 'phrase', 'proverb', 'abbrev', 'romanization']);
const BAD_FORM_TAGS = new Set(['table-tags', 'inflection-template', 'class']);
let n = 0, kept = 0;
rl.on('line', (line) => {
  n++;
  let d; try { d = JSON.parse(line); } catch { return; }
  if (d.lang_code !== code || typeof d.word !== 'string' || SKIP_POS.has(d.pos)) return;
  const w = d.word;
  const reflexiveLemma = (code === 'es' && /se$/.test(w) && want.has(w.slice(0, -2))) || (code === 'it' && /si$/.test(w) && want.has(w.slice(0, -2) + 'e'));
  if (!want.has(w) && !reflexiveLemma) return;
  const senses = (d.senses || []).map((s) => ({
    glosses: s.glosses, tags: s.tags, raw_tags: s.raw_tags,
    ...(s.form_of ? { form_of: s.form_of.map((f) => f.word) } : {}), ...(s.alt_of ? { alt_of: s.alt_of.map((f) => f.word) } : {}),
    ...(s.qualifier ? { qualifier: s.qualifier } : {}),
    ...(s.synonyms?.length ? { synonyms: s.synonyms.slice(0, 10).map((x) => ({ word: x.word, tags: x.tags, raw_tags: x.raw_tags })) } : {}),
  }));
  const synonyms = (d.synonyms || []).slice(0, 12).map((x) => ({ word: x.word, tags: x.tags, raw_tags: x.raw_tags, sense: x.sense }));
  if (!senses.some((s) => s.glosses?.length)) return;
  const forms = (d.forms || []).filter((f) => f.form && !(f.tags || []).some((t) => BAD_FORM_TAGS.has(t))).map((f) => ({ form: f.form, tags: f.tags || [] }));
  const ipa = (d.sounds || []).find((s) => typeof s.ipa === 'string')?.ipa;
  const head = (d.head_templates || []).map((h) => ({ name: h.name, args: h.args, expansion: h.expansion }));
  out.write(JSON.stringify({ word: w, pos: d.pos, etym: d.etymology_number || 0, senses, forms, head, ...(synonyms.length ? { synonyms } : {}), ...(ipa ? { ipa } : {}) }) + '\n');
  kept++;
});
rl.on('close', () => { out.end(); console.error(`extract-lang ${code}: ${n} lines read, ${kept} entries kept`); });

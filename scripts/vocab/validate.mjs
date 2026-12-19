// Validates data/vocab/*.json and data/sentences/*.json against the VocabEntry schema. Exit code 1 on any problem.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { OUT, SENT_OUT, ROOT, LEVELS } from './lib.mjs';

const POS = new Set(['noun', 'verb', 'adjective', 'adverb', 'pronoun', 'preposition', 'conjunction', 'numeral', 'determiner', 'interjection', 'particle', 'classifier', 'other']);
const LS = new Set(['official', 'dataset', 'estimated']);
const errs = [];
const err = (m) => { if (errs.length < 60) errs.push(m); };
const sources = JSON.parse(readFileSync(join(OUT, 'sources.json'), 'utf8'));
const sourceIds = new Set(sources.map((s) => s.id));
for (const s of sources) for (const k of ['id', 'name', 'url', 'license', 'licenseUrl', 'attribution', 'usedFor']) if (!s[k]) err(`source ${s.id} missing ${k}`);
const allIds = new Set();
const isStr = (x) => typeof x === 'string' && x.length > 0;
const gOk = (v) => isStr(v) || typeof v === 'boolean' || (Array.isArray(v) && v.every(gOk)) || (!!v && typeof v === 'object' && Object.values(v).every(gOk));

for (const lang of ['fr', 'sv', 'zh', 'ja', 'es', 'it']) {
  const arr = JSON.parse(readFileSync(join(OUT, `${lang}.json`), 'utf8'));
  const ids = new Set();
  const byLevel = {}; let sv = 0, ill = 0, ex = 0, freq = 0;
  for (const e of arr) {
    const p = `${lang} ${e.id}`;
    if (!isStr(e.id) || !e.id.startsWith(lang + ':')) err(`${p}: bad id`);
    if (ids.has(e.id)) err(`${p}: duplicate id`); ids.add(e.id); allIds.add(e.id);
    if (e.lang !== lang) err(`${p}: lang`);
    if (!isStr(e.lemma)) err(`${p}: lemma`);
    if (!POS.has(e.pos)) err(`${p}: pos ${e.pos}`);
    if (!LEVELS[lang].includes(e.level)) err(`${p}: level ${e.level}`);
    if (!LS.has(e.levelSource)) err(`${p}: levelSource`);
    if ((lang === 'zh' || lang === 'ja') && !isStr(e.reading)) err(`${p}: reading required`);
    if (e.traditional !== undefined && (lang !== 'zh' || !isStr(e.traditional))) err(`${p}: traditional`);
    if (e.freqRank !== undefined && !(Number.isInteger(e.freqRank) && e.freqRank > 0)) err(`${p}: freqRank`);
    if (!e.translations || !Array.isArray(e.translations.en) || !e.translations.en.length || !e.translations.en.every(isStr) || e.translations.en.length > 6) err(`${p}: translations.en`);
    if (e.translations?.sv !== undefined && (!Array.isArray(e.translations.sv) || !e.translations.sv.length || !e.translations.sv.every(isStr))) err(`${p}: translations.sv`);
    if (!e.grammar || typeof e.grammar !== 'object' || !Object.values(e.grammar).every(gOk)) err(`${p}: grammar`);
    if (!Array.isArray(e.forms) || !e.forms.includes(e.lemma)) err(`${p}: forms must include lemma`);
    if (e.forms && new Set(e.forms).size !== e.forms.length) err(`${p}: duplicate forms`);
    if (e.example !== undefined && !(isStr(e.example.text) && isStr(e.example.translation) && /^tatoeba:\d+$/.test(e.example.source))) err(`${p}: example`);
    if (e.examples !== undefined) {
      if (!Array.isArray(e.examples) || !e.examples.length || e.examples.length > 3) err(`${p}: examples length`);
      for (const x of e.examples || []) {
        if (!(isStr(x.text) && isStr(x.translations?.en) && /^tatoeba:\d+$/.test(x.source))) err(`${p}: examples item`);
        if (x.translations?.sv !== undefined && !isStr(x.translations.sv)) err(`${p}: examples sv`);
        if (x.pinyin !== undefined && (lang !== 'zh' || !isStr(x.pinyin))) err(`${p}: examples pinyin`);
        if (x.ruby !== undefined && (lang !== 'ja' || !Array.isArray(x.ruby) || x.ruby.map((r) => r[0]).join('') !== x.text)) err(`${p}: examples ruby`);
      }
      if (!e.example || e.example.text !== e.examples[0].text) err(`${p}: example must equal examples[0]`);
    }
    if (e.senses !== undefined && (!Array.isArray(e.senses) || e.senses.some((x) => !POS.has(x.pos) || !Array.isArray(x.en) || !x.en.length || (x.examples && !x.examples.every((i) => Number.isInteger(i) && i >= 0 && i < (e.examples?.length ?? 0)))))) err(`${p}: senses`);
    if (e.grammar?.verb?.tenses && !Object.values(e.grammar.verb.tenses).every((t) => Array.isArray(t) && t.length === 6 && t.every(isStr))) err(`${p}: verb tenses`);
    if ((e.sources || []).includes('wiktionary-pivot')) err(`${p}: retired source wiktionary-pivot`);
    if (e.translations?.sv && e.sources.includes('wiktionary-trans') && e.translations.sv.length > 4) err(`${p}: too many sv glosses`);
    if (e.illustration !== undefined && !existsSync(join(ROOT, 'public', 'illustrations', e.illustration + '.svg'))) err(`${p}: illustration file missing`);
    if (!Array.isArray(e.sources) || !e.sources.length || !e.sources.every((s) => sourceIds.has(s))) err(`${p}: sources`);
    byLevel[e.level] = (byLevel[e.level] || 0) + 1;
    if (e.translations?.sv) sv++; if (e.illustration) ill++; if (e.example) ex++; if (e.freqRank) freq++;
  }
  const sents = JSON.parse(readFileSync(join(SENT_OUT, `${lang}.json`), 'utf8'));
  const sid = new Set(); let pin = 0, rub = 0;
  for (const s of sents) {
    if (!/^tatoeba:\d+$/.test(s.id) || sid.has(s.id)) err(`${lang} sentence ${s.id}: id`); sid.add(s.id);
    if (!isStr(s.text) || !s.translations?.en?.length) err(`${lang} sentence ${s.id}: text/en`);
    if (!Array.isArray(s.words) || !s.words.every((w) => ids.has(w))) err(`${lang} sentence ${s.id}: words`);
    if (!(s.length > 0)) err(`${lang} sentence ${s.id}: length`);
    if (s.ruby !== undefined && s.ruby.map((r) => r[0]).join('') !== s.text) err(`${lang} sentence ${s.id}: ruby`);
    if (s.level !== undefined && !LEVELS[lang].includes(s.level)) err(`${lang} sentence ${s.id}: level`);
    if (s.pinyin) pin++; if (s.ruby) rub++;
  }
  const pct = (n) => ((100 * n) / arr.length).toFixed(1) + '%';
  console.log(`${lang}: ${arr.length} entries | levels ${LEVELS[lang].map((l) => `${l}=${byLevel[l] || 0}`).join(' ')}`);
  console.log(`    sv gloss ${sv} (${pct(sv)}) | illustration ${ill} (${pct(ill)}) | example ${ex} (${pct(ex)}) | freqRank ${freq} (${pct(freq)}) | sentences ${sents.length}${lang === 'zh' ? ` (pinyin ${pin})` : lang === 'ja' ? ` (ruby ${rub})` : ''}`);
}
if (errs.length) { console.error('\nVALIDATION ERRORS:\n' + errs.join('\n')); process.exit(1); }
console.log('validation OK');

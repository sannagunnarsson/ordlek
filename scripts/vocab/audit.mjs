#!/usr/bin/env node
// Vocabulary audit (report, not a gate). Usage: node scripts/vocab/audit.mjs [--md] [--strict] [--lang=zh,fr]
// Prints a JSON summary to stdout (or a markdown table with --md). Exit 0 unless --strict and issues exist.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LANGUAGES } from '../../shared/languages.ts';
import { glossProblem, svGlossProblem, isValidPinyin, isKana, nounHasGender, senseIssues } from './audit-lib.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const langArg = args.find((a) => a.startsWith('--lang='));
const langs = langArg ? langArg.slice(7).split(',') : ['zh', 'ja', 'fr', 'sv', 'es', 'it'];
const REQUIRED = ['id', 'lang', 'lemma', 'pos', 'level', 'translations'];
const EX = 5; // examples kept per check

export function auditLang(lang, entries) {
  const levels = LANGUAGES[lang].levels;
  const c = {}, ex = {};
  const add = (k, e) => { c[k] = (c[k] || 0) + 1; (ex[k] ||= []).length < EX && ex[k].push(typeof e === 'string' ? e : e.id); };
  const ids = new Set(), keys = new Set();
  for (const e of entries) {
    for (const f of REQUIRED) if (e[f] == null || e[f] === '') add('missing_field:' + f, e);
    if (ids.has(e.id)) add('duplicate_id', e); ids.add(e.id);
    const k = `${e.lemma}|${e.pos}`; if (keys.has(k)) add('duplicate_lemma_pos', e); keys.add(k);
    if (!levels.includes(e.level)) add('invalid_level', `${e.id}(${e.level})`);
    const en = e.translations?.en || [], sv = e.translations?.sv || [];
    if (!en.length) add('missing_en', e);
    if (!sv.length) add('missing_sv', e);
    for (const g of en) { const p = glossProblem(g, e.pos); if (p) { add('gloss_en:' + p, `${e.id}: "${g}"`); } }
    for (const g of sv) { const p = svGlossProblem(g); if (p) add('gloss_sv:' + p, `${e.id}: "${g}"`); }
    if (lang === 'zh' && e.reading && !isValidPinyin(e.reading)) add('invalid_pinyin', `${e.id}: ${e.reading}`);
    if (lang === 'zh' && !e.reading) add('missing_reading', e);
    if (lang === 'ja' && !isKana(e.reading)) add('invalid_kana', `${e.id}: ${e.reading}`);
    if (e.pos === 'noun' && !nounHasGender(lang, e.grammar)) add('noun_no_gender', e);
    for (const s of senseIssues(e)) add('sense:' + s.replace(/\d+/g, 'N').replace(/-N$/, ''), `${e.id} ${s}`);
  }
  return { total: entries.length, counts: c, examples: ex };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = {};
  for (const l of langs) out[l] = auditLang(l, JSON.parse(fs.readFileSync(path.join(root, 'data/vocab', l + '.json'), 'utf8')));
  if (args.includes('--md')) {
    const keys = [...new Set(langs.flatMap((l) => Object.keys(out[l].counts)))].sort();
    console.log(`| check | ${langs.join(' | ')} |\n|---|${langs.map(() => '---').join('|')}|`);
    console.log(`| entries | ${langs.map((l) => out[l].total).join(' | ')} |`);
    for (const k of keys) console.log(`| ${k} | ${langs.map((l) => out[l].counts[k] || 0).join(' | ')} |`);
  } else console.log(JSON.stringify(out, null, 1));
  const bad = Object.values(out).some((r) => Object.keys(r.counts).some((k) => !k.startsWith('missing_sv') && !k.startsWith('gloss_')));
  if (args.includes('--strict') && bad) process.exit(1);
}

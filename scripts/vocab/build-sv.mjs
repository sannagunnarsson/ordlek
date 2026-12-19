// Swedish: Kelly list (Språkbanken; CEFR + frequency; CC BY-SA 3.0) + Wiktionary via kaikki.org (English glosses, inflections)
import { RAW, readText, OUT, forEachLine, writeJson, goodWiktGloss, uniqLimit, hasBadTag, LEVELS } from './lib.mjs';

import { join } from 'node:path';

const CAP = 500;
const KPOS = { 'noun-en': 'noun', 'noun-ett': 'noun', noun: 'noun', 'noun-en/-ett': 'noun', verb: 'verb', 'aux verb': 'verb', adjective: 'adjective', adverb: 'adverb', prep: 'preposition', pronoun: 'pronoun', numeral: 'numeral', particle: 'particle', interj: 'interjection', conj: 'conjunction', subj: 'conjunction', det: 'determiner' };
const WPOS = { noun: ['noun'], verb: ['verb'], adjective: ['adj'], adverb: ['adv'], preposition: ['prep'], pronoun: ['pron'], numeral: ['num'], particle: ['particle', 'adv', 'prep'], interjection: ['intj'], conjunction: ['conj'], determiner: ['det', 'article', 'pron'] };
const FUNCTIONAL = new Set(['pronoun', 'preposition', 'conjunction', 'determiner', 'particle']);
const MAX_FUNCTION_WORDS = 30;

export function kellyRanked() {
  const k = parseKelly().filter((x) => !x.manual).sort((a, b) => b.wpm - a.wpm);
  return k.map((x, i) => ({ lemma: x.lemma, pos: x.pos, freqRank: i + 1 }));
}

function parseKelly() {
  const x = readText(join(RAW, 'kelly', 'kelly.xml'));
  const out = [];
  for (const m of x.matchAll(/<LexicalEntry>([\s\S]*?)<\/LexicalEntry>/g)) {
    const g = (t) => (new RegExp(`<${t}>([\\s\\S]*?)</${t}>`).exec(m[1]) || [, ''])[1].trim();
    const pos = KPOS[g('pos')];
    const lemma = g('gf');
    if (!pos || !/^[a-zåäöéèü]+$/i.test(lemma) || lemma.length < 2 || lemma !== lemma.toLowerCase()) continue;
    const cefr = +g('cefr');
    if (!(cefr >= 1 && cefr <= 6)) continue;
    out.push({ lemma, pos, kpos: g('pos'), level: LEVELS.sv[cefr - 1], wpm: parseFloat(g('wpm').replace(',', '.')) || 0, manual: g('source') === 'manual' });
  }
  return out;
}

export async function buildSv() {
  const kelly = parseKelly();
  const want = new Set(kelly.map((k) => k.lemma));
  const wk = new Map();
  await forEachLine(join(RAW, 'kaikki', 'Swedish.jsonl'), (line) => {
    let d; try { d = JSON.parse(line); } catch { return; }
    if (!want.has(d.word)) return;
    const senses = d.senses || [];
    if (!senses.length || senses.every((s) => s.form_of || s.alt_of)) return;
    const real = senses.filter((s) => !s.form_of && !s.alt_of);
    const key = d.word + '|' + d.pos;
    let e = wk.get(key);
    if (!e) wk.set(key, (e = { glosses: [], forms: [], skip: false, gender: null }));
    if (real[0] && (real[0].tags || []).some((t) => ['vulgar', 'offensive', 'slur', 'derogatory', 'ethnic-slur'].includes(t))) e.skip = true;
    for (const s of real) {
      if (hasBadTag(s.tags)) continue;
      const g = s.glosses?.[s.glosses.length - 1];
      if (g) e.glosses.push(...goodWiktGloss(g));
    }
    if (!e.gender && d.pos === 'noun') {
      const a = d.head_templates?.find((h) => h.name === 'sv-noun')?.args?.['1'] || d.head_templates?.[0]?.args?.g;
      if (a === 'c') e.gender = 'en'; else if (a === 'n') e.gender = 'ett';
    }
    if (d.forms) e.forms.push(...d.forms.filter((f) => f.form && !f.tags?.some((t) => ['table-tags', 'inflection-template', 'class'].includes(t))));
  });

  // rank frequency over non-manual Kelly entries
  const ranked = kelly.filter((k) => !k.manual).sort((a, b) => b.wpm - a.wpm);
  const rankOf = new Map(ranked.map((k, i) => [k.lemma + '|' + k.pos, i + 1]));
  const out = []; const ids = new Set(); const counts = {}; let funcCount = 0;
  const order = [...kelly].sort((a, b) => (b.manual - a.manual) || b.wpm - a.wpm);
  for (const k of order) {
    if ((counts[k.level] ||= 0) >= CAP) continue;
    let e = null;
    for (const wp of WPOS[k.pos]) { const x = wk.get(k.lemma + '|' + wp); if (x && !x.skip && x.glosses.length) { e = x; break; } }
    if (!e) continue;
    if (FUNCTIONAL.has(k.pos)) { if (funcCount >= MAX_FUNCTION_WORDS || k.lemma.length <= 2) continue; funcCount++; }
    const id0 = `sv:${k.lemma}:${k.pos}`;
    if (ids.has(id0)) continue;
    ids.add(id0); counts[k.level]++;
    const F = (...t) => e.forms.find((f) => t.every((x) => f.tags?.includes(x)) && !f.tags.includes('error-unrecognized-form') && /^[\p{L}]+$/u.test(f.form))?.form
      || e.forms.find((f) => t.every((x) => f.tags?.includes(x)) && /^[\p{L}]+$/u.test(f.form))?.form;
    const grammar = {};
    if (k.pos === 'noun') {
      const gender = k.kpos === 'noun-en' ? 'en' : k.kpos === 'noun-ett' ? 'ett' : e.gender;
      if (gender) { grammar.enEtt = gender; grammar.indefinite = `${gender} ${k.lemma}`; }
      const def = F('definite', 'nominative', 'singular'); if (def) grammar.definite = def;
      const pl = F('indefinite', 'nominative', 'plural'); if (pl) grammar.plural = pl;
      const dpl = F('definite', 'nominative', 'plural'); if (dpl) grammar.definitePlural = dpl;
    } else if (k.pos === 'verb') {
      grammar.infinitive = k.lemma;
      const p = (t) => e.forms.find((f) => f.tags?.includes(t) && !f.tags.includes('passive') && f.form !== '-' && /^[\p{L}]+$/u.test(f.form))?.form;
      for (const [key, t] of [['present', 'present'], ['past', 'preterite'], ['supine', 'supine'], ['imperative', 'imperative']]) { const v = p(t); if (v) grammar[key] = v; }
    } else if (k.pos === 'adjective') {
      const n = F('indefinite', 'neuter', 'singular', 'positive'); if (n) grammar.neuter = n;
      const pl = F('indefinite', 'plural', 'positive') || F('plural', 'positive'); if (pl) grammar.plural = pl;
      const c = F('comparative', 'indefinite') || F('comparative'); if (c) grammar.comparative = c;
      const s = F('superlative', 'indefinite') || F('superlative'); if (s) grammar.superlative = s;
    }
    const forms = [...new Set([k.lemma, ...e.forms.map((f) => f.form.toLowerCase()).filter((f) => /^[\p{L}]+$/u.test(f) && f.length < 25)])];
    out.push({
      id: id0, lang: 'sv', lemma: k.lemma, pos: k.pos, level: k.level, levelSource: 'dataset',
      ...(k.manual ? {} : { freqRank: rankOf.get(k.lemma + '|' + k.pos) }),
      translations: { en: uniqLimit(e.glosses, 6) },
      grammar, forms, sources: ['kelly', 'wiktionary'],
    });
  }
  out.sort((a, b) => LEVELS.sv.indexOf(a.level) - LEVELS.sv.indexOf(b.level) || (a.freqRank ?? 0) - (b.freqRank ?? 0));
  return out;
}
if (process.argv[1]?.endsWith('build-sv.mjs')) {
  const o = await buildSv();
  writeJson(join(OUT, 'sv.json'), o);
  console.log('sv', o.length);
}

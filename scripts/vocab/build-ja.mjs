// Japanese: JLPT lists (Waller/tanos.co.uk CC BY, via open-anki-jlpt-decks MIT) joined to JMdict (EDRDG, CC BY-SA 4.0)
import { RAW, readText, OUT, readJson, writeJson, cleanGloss, uniqLimit, isOffensiveGloss, hasBadTag } from './lib.mjs';
import { verbForms, iAdjForms, naAdjForms } from './ja-conj.mjs';

import { join } from 'node:path';

const CAPS = { N5: 600, N4: 600, N3: 600, N2: 600, N1: 600 };

function parseCsv(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (c !== '\r') cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows;
}

function posOf(tags) {
  const has = (p) => tags.includes(p);
  const t = tags;
  if (t.some((x) => x.startsWith('v5') || x === 'v1' || x === 'v1-s' || x === 'vs-i' || x === 'vs-s' || x === 'vk' || x === 'vz')) return 'verb';
  if (has('adj-i') || has('adj-ix')) return 'adjective';
  if (has('adj-na') || has('adj-no') || has('adj-f') || has('adj-t')) return 'adjective';
  if (t.some((x) => x.startsWith('adv'))) return 'adverb';
  if (has('conj')) return 'conjunction';
  if (has('prt')) return 'particle';
  if (has('int')) return 'interjection';
  if (has('ctr')) return 'classifier';
  if (has('num')) return 'numeral';
  if (has('pn')) return 'pronoun';
  if (has('prep')) return 'preposition';
  if (t.some((x) => x === 'n' || x === 'n-adv' || x === 'n-t' || x === 'n-suf' || x === 'n-pref')) return 'noun';
  return 'other';
}

export function buildJa() {
  const eng = readJson(join(RAW, 'jmdict', 'jmdict-eng.json')).words;
  const swe = readJson(join(RAW, 'jmdict', 'jmdict-swe.json')).words;
  const sweById = new Map(swe.map((w) => [w.id, w]));
  const idx = new Map();
  const add = (k, w) => { let a = idx.get(k); if (!a) idx.set(k, (a = [])); a.push(w); };
  for (const w of eng) { for (const k of w.kanji) add(k.text, w); for (const k of w.kana) add(k.text, w); }

  const nfOf = (w) => { let m = 99; for (const k of [...w.kanji, ...w.kana]) for (const t of k.tags || []) { const r = /^nf(\d+)$/.exec(t); if (r) m = Math.min(m, +r[1]); } return m; };
  const isCommon = (w) => [...w.kanji, ...w.kana].some((k) => k.common);

  const cands = [];
  for (const lvl of ['N5', 'N4', 'N3', 'N2', 'N1']) {
    const rows = parseCsv(readText(join(RAW, 'jlpt', lvl.toLowerCase() + '.csv'))).slice(1);
    for (const [expr, reading, meaning] of rows) {
      if (!expr || !reading) continue;
      const lemma = expr.trim().replace(/[~〜]/g, '');
      const rd = reading.trim();
      if (!/^[\u3040-\u30ff\u4e00-\u9fffー々]+$/.test(lemma) || lemma.length > 7) continue;
      const matches = (idx.get(lemma) || []).filter((w) => w.kana.some((k) => k.text === rd || lemma === k.text));
      const words = new Set(meaning.toLowerCase().split(/[^a-z]+/).filter((x) => x.length > 2));
      const overlap = (w) => w.sense.reduce((n, s) => n + s.gloss.filter((g) => g.lang === 'eng' && g.text.toLowerCase().split(/[^a-z]+/).some((x) => words.has(x))).length, 0);
      matches.sort((a, b) => (overlap(b) > 0) - (overlap(a) > 0) || (isCommon(b) - isCommon(a)) || nfOf(a) - nfOf(b));
      const w = matches[0];
      let glosses = [], tags = [], sweGl = [];
      if (w) {
        const senses = w.sense.filter((s) => !hasBadTag(s.misc) && (!s.appliesToKanji.length || s.appliesToKanji.includes('*') || s.appliesToKanji.includes(lemma)));
        const first = senses[0];
        if (!first) continue;
        tags = first.partOfSpeech;
        glosses = uniqLimit(senses.slice(0, 4).flatMap((s) => s.gloss.filter((g) => g.lang === 'eng').map((g) => cleanGloss(g.text))), 6);
        const sw = sweById.get(w.id);
        if (sw) sweGl = uniqLimit(sw.sense.slice(0, 4).flatMap((s) => s.gloss.map((g) => cleanGloss(g.text))), 6);
      }
      if (!glosses.length) glosses = uniqLimit(meaning.split(/[,;]\s*/).map(cleanGloss), 6);
      glosses = glosses.filter((g) => !isOffensiveGloss(g));
      if (!glosses.length) continue;
      cands.push({ lemma, reading: rd, level: lvl, tags, glosses, sweGl, nf: w ? nfOf(w) : 98, common: w ? isCommon(w) : false, jm: w?.id });
    }
  }
  // JMdict-id / lemma dedupe: keep lowest (easiest) level
  const seen = new Map();
  for (const c of cands) { const k = c.lemma + '|' + c.reading; if (!seen.has(k)) seen.set(k, c); }
  const list = [...seen.values()].sort((a, b) => (b.common - a.common) || a.nf - b.nf);
  const counts = {}; const ids = new Set(); const out = [];
  for (const c of list) {
    if ((counts[c.level] ||= 0) >= CAPS[c.level]) continue;
    counts[c.level]++;
    const pos = posOf(c.tags);
    const grammar = {};
    let extra = [];
    const T = c.tags;
    if (pos === 'verb') {
      const vt = T.includes('v1') || T.includes('v1-s') ? 'ichidan' : T.some((x) => x.startsWith('v5') && x !== 'v5r-i' && x !== 'v5aru') ? 'godan' : 'irregular';
      let forms = null, formsKana = null;
      const iku = c.lemma.endsWith('行く') || c.reading.endsWith('いく') && T.includes('v5k-s');
      if (vt === 'irregular' && T.some((x) => x === 'v5r-i' || x === 'v5aru')) { /* ある/ござる style: treat as godan */ }
      const type2 = vt === 'irregular' && (T.includes('v5r-i') || T.includes('v5aru')) ? 'godan' : vt;
      forms = verbForms(c.lemma, type2, { iku }) || null;
      formsKana = verbForms(c.reading, type2, { iku }) || null;
      if (forms) { grammar.verbType = vt; grammar.masu = forms.masu; grammar.te = forms.te; grammar.ta = forms.ta; grammar.nai = forms.nai; extra = [...forms.forms, ...(formsKana?.forms || [])]; if (T.includes('vt')) grammar.transitivity = 'transitive'; else if (T.includes('vi')) grammar.transitivity = 'intransitive'; }
      else { grammar.verbType = vt; }
    } else if (pos === 'adjective') {
      if (T.includes('adj-i') || T.includes('adj-ix')) { grammar.adjType = 'i'; extra = [...iAdjForms(c.lemma), ...iAdjForms(c.reading)]; }
      else if (T.includes('adj-na')) { grammar.adjType = 'na'; extra = [...naAdjForms(c.lemma), ...naAdjForms(c.reading)]; }
      else if (c.lemma.endsWith('い')) { grammar.adjType = 'i'; extra = [...iAdjForms(c.lemma), ...iAdjForms(c.reading)]; }
    } else if (T.includes('vs')) { grammar.suruVerb = 'true'; extra = ['する', 'し', 'します', 'して', 'した', 'しない'].map((s) => c.lemma + s); }
    if (pos === 'noun' && T.includes('vs')) { grammar.suruVerb = 'true'; }
    let id = `ja:${c.lemma}:${pos}`;
    for (let i = 2; ids.has(id); i++) id = `ja:${c.lemma}:${pos}:${i}`;
    ids.add(id);
    const forms = [...new Set([c.lemma, c.reading, ...extra].filter(Boolean))];
    out.push({
      id, lang: 'ja', lemma: c.lemma, reading: c.reading, pos, level: c.level, levelSource: 'dataset',
      translations: { en: c.glosses, ...(c.sweGl.length ? { sv: c.sweGl } : {}) },
      grammar, forms, sources: ['jlpt', 'jmdict', ...(c.sweGl.length ? ['jmdict-swe'] : [])],
    });
  }
  const order = ['N5', 'N4', 'N3', 'N2', 'N1'];
  out.sort((a, b) => order.indexOf(a.level) - order.indexOf(b.level));
  return out;
}
if (process.argv[1]?.endsWith('build-ja.mjs')) {
  const o = buildJa();
  writeJson(join(OUT, 'ja.json'), o);
  console.log('ja', o.length);
}

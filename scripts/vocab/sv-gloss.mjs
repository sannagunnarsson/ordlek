// Swedish glosses (translations.sv) for zh / fr / ja entries from English Wiktionary TRANSLATION TABLES
// (kaikki.org English edition, CC BY-SA 4.0 / GFDL; compact extract data/raw/kaikki/en-trans.jsonl made by extract-trans.mjs).
//
// A translation table belongs to one sense of one English headword ("can", verb, "to be able to") and lists equivalents in
// many languages. When the same table lists our target word (e.g. Mandarin 会) AND Swedish words (kunna), the pairing is
// anchored on that sense. We only accept a table if it agrees with the entry's own English glosses (headword equals a gloss,
// or the sense description shares content words with the glosses), score it, and back-check every Swedish candidate
// against its own English Wiktionary glosses (Swedish edition data, kaikki.org). Low-confidence candidates are dropped.
import { RAW, forEachLine, hasBadTag, readJson } from './lib.mjs';
import { POS as HSK_POS } from './build-zh.mjs';
import { normEn, contentWords } from './text.mjs';
import { join } from 'node:path';
import { existsSync } from 'node:fs';

const POSMAP = { noun: 'noun', verb: 'verb', adj: 'adjective', adv: 'adverb', pron: 'pronoun', prep: 'preposition', conj: 'conjunction', num: 'numeral', intj: 'interjection', particle: 'particle', det: 'determiner', article: 'determiner', postp: 'preposition', prep_phrase: 'other', phrase: 'other', classifier: 'classifier', counter: 'classifier' };
const SKIP_POS = new Set(['name', 'proverb', 'character', 'symbol', 'suffix', 'prefix', 'affix', 'infix', 'abbrev', 'letter', 'contraction']);
// POS pairs that are routinely interchangeable across languages (Chinese "adjectives" are stative verbs, etc.)
const SOFT = new Set(['adjective|verb', 'verb|adjective', 'adverb|adjective', 'adjective|adverb', 'noun|verb', 'verb|noun', 'preposition|verb', 'verb|preposition', 'particle|interjection', 'interjection|particle', 'pronoun|determiner', 'determiner|pronoun', 'numeral|determiner', 'adverb|conjunction', 'conjunction|adverb', 'interjection|noun', 'noun|interjection', 'interjection|adverb', 'adverb|interjection']);

/** Variants of one English gloss used for matching: "to be able to" -> ["be able to", "able to", "able"]. */
export function glossKeys(g) {
  const n = normEn(g);
  const out = new Set([n]);
  const noBe = n.replace(/^be\s+/, ''); out.add(noBe);
  out.add(noBe.replace(/\s+(to|of|for|with|at|on|in|about)$/, ''));
  out.add(n.replace(/\s+(sth|sb|something|someone|somebody|oneself)$/, ''));
  return [...out].filter(Boolean);
}

/**
 * Rank Swedish candidates for one entry.
 * @param entry  {lang, lemma, reading?, traditional?, pos, translations:{en}}
 * @param groups translation-table groups that list the entry's lemma ({w, p, s, sv, zh?, fr?, ja?})
 * @param svEnglish (word) => array of English glosses of the Swedish word (from Swedish Wiktionary data) or null if unknown
 * @returns [{sv, score}] sorted, already thresholded, at most 4
 */
export function rankSwedish(entry, groups, svEnglish = () => null, opts = {}) {
  const minScore = opts.minScore ?? 4;
  const en = entry.translations.en || [];
  const keyW = new Map(); // gloss key -> weight (earlier glosses weigh more)
  en.forEach((g, i) => { const w = i === 0 ? 1 : i < 3 ? 0.75 : 0.5; for (const k of glossKeys(g)) if (!keyW.has(k) || keyW.get(k) < w) keyW.set(k, w); });
  const glossWords = new Set(en.flatMap(contentWords));
  const cjk = entry.lang === 'zh' || entry.lang === 'ja';
  const seen = new Set();
  const tot = new Map();
  for (const g of groups) {
    const gk = g.w + '|' + g.p + '|' + g.s;
    if (seen.has(gk)) continue; seen.add(gk);
    if (SKIP_POS.has(g.p)) continue;
    let hm = 0; for (const k of glossKeys(g.w)) hm = Math.max(hm, keyW.get(k) || 0);
    const senseWords = contentWords(g.s);
    const ov = senseWords.filter((w) => glossWords.has(w)).length;
    if (!hm && ov < 2) continue; // the table's sense does not agree with any of the entry's glosses
    const gp = POSMAP[g.p] || 'other';
    let pos = 0;
    if (gp === entry.pos || opts.altPos?.has(gp)) pos = 1; // altPos: other POS the source lists for the word (zh HSK list)
    else if (SOFT.has(gp + '|' + entry.pos) || entry.pos === 'other' || gp === 'other') pos = cjk ? 0 : -0.5;
    else pos = cjk ? -0.75 : -2;
    const list = g[entry.lang] || [];
    let tIdx, readPen = 0;
    if (entry.lang === 'fr' || entry.lang === 'es' || entry.lang === 'it') tIdx = list.indexOf(entry.lemma);
    else tIdx = list.findIndex((x) => x[0] === entry.lemma || (entry.traditional && x[0] === entry.traditional));
    if (entry.lang === 'zh' && tIdx >= 0) {
      // the table's pinyin must be the entry's reading (会 huì "can" vs 会 kuài "accounting"; 打 dǎ vs dá "dozen")
      const cmp = comparePinyin(list[tIdx][1], entry.reading);
      if (cmp === 'differs') continue;
      if (cmp === 'tone') readPen = 1.5;
    }
    const first = tIdx === 0 || (entry.lang === 'zh' && tIdx === 1 && list[0][0] === entry.traditional);
    const score = 3 * hm + Math.min(ov, 3) * 0.8 + pos + (first ? 0.4 : 0) - (list.length > 8 ? 0.5 : 0) - readPen;
    if (score <= 0.5) continue;
    g.sv.forEach((raw, k) => {
      const sv = cleanSv(raw);
      if (!sv) return;
      const back = svEnglish(sv);
      let s = score * (k === 0 ? 1 : k === 1 ? 0.9 : 0.8);
      if (back) {
        const backKeys = new Set(back.flatMap((b) => b.split(/[;,]\s*/)).flatMap(glossKeys));
        const agrees = glossKeys(g.w).some((k2) => backKeys.has(k2)) || [...keyW.keys()].some((k2) => backKeys.has(k2));
        if (agrees) s += 1.5;
      } else if (!sv.includes(' ')) s *= 0.6; // not a known Swedish lemma: possibly a typo or very rare
      const cur = tot.get(sv) || { sv, score: 0, n: 0 };
      cur.score = Math.max(cur.score, s); cur.n++;
      tot.set(sv, cur);
    });
  }
  const ranked = [...tot.values()].map((x) => ({ sv: x.sv, score: Math.round((x.score + Math.min(3, 0.75 * (x.n - 1))) * 100) / 100 }))
    .sort((a, b) => b.score - a.score || a.sv.localeCompare(b.sv, 'sv'));
  if (!ranked.length) return [];
  const top = ranked[0].score;
  return ranked.filter((x) => x.score >= minScore && x.score >= top * 0.7).slice(0, 4);
}

const stripTone = (p) => p.normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC');
/** 'same' | 'tone' (same letters, other tones) | 'differs' | 'unknown' (no romanisation given). */
export function comparePinyin(roman, reading) {
  if (!roman || !reading) return 'unknown';
  const a = roman.toLowerCase().replace(/[\s'’·-]/g, ''), b = reading.toLowerCase().replace(/[\s'’·-]/g, '');
  if (a === b) return 'same';
  if (stripTone(a).replace(/ü/g, 'u') === stripTone(b).replace(/ü/g, 'u')) return 'tone';
  return 'differs';
}

export function cleanSv(raw) {
  const s = String(raw).replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s || s.length > 30 || /[0-9=/\\]/.test(s) || s.split(' ').length > 3) return '';
  if (/^-|-$/.test(s)) return ''; // affixes
  if (!/^[\p{L}\s'-]+$/u.test(s)) return '';
  return s;
}

/** Index of translation-table groups by target word, per language. */
export async function loadTransGroups() {
  const file = join(RAW, 'kaikki', 'en-trans.jsonl');
  if (!existsSync(file)) throw new Error('missing ' + file + ' (run scripts/vocab/download.mjs)');
  const idx = { zh: new Map(), fr: new Map(), ja: new Map(), es: new Map(), it: new Map() };
  const add = (m, k, g) => { let a = m.get(k); if (!a) m.set(k, (a = [])); a.push(g); };
  await forEachLine(file, (line) => {
    let g; try { g = JSON.parse(line); } catch { return; }
    for (const [w] of g.zh || []) add(idx.zh, w, g);
    for (const w of g.fr || []) add(idx.fr, w, g);
    for (const w of g.es || []) add(idx.es, w, g);
    for (const w of g.it || []) add(idx.it, w, g);
    for (const [w, alt] of g.ja || []) { add(idx.ja, w, g); if (alt && alt !== w) add(idx.ja, 'kana:' + alt, g); }
  });
  return idx;
}

/** English glosses of Swedish words (Swedish entries of English Wiktionary via kaikki.org), for the back-check. */
export async function loadSwedishEnglish() {
  const m = new Map();
  await forEachLine(join(RAW, 'kaikki', 'Swedish.jsonl'), (line) => {
    let d; try { d = JSON.parse(line); } catch { return; }
    if (!d.word || d.pos === 'name') return;
    const gl = [];
    for (const s of d.senses || []) { if (s.form_of || s.alt_of || hasBadTag(s.tags)) continue; for (const g of s.glosses || []) gl.push(g); }
    if (!gl.length) return;
    const k = d.word.toLowerCase();
    const cur = m.get(k); if (cur) cur.push(...gl); else m.set(k, gl);
  });
  return (w) => m.get(w.toLowerCase()) || null;
}

/** Groups relevant to one entry (lemma match; ja kanji lemma must also agree on reading when the table gives one). */
export function groupsFor(entry, idx) {
  const m = idx[entry.lang];
  if (!m) return [];
  if (entry.lang === 'zh') return [...new Set([...(m.get(entry.lemma) || []), ...(entry.traditional ? m.get(entry.traditional) || [] : [])])];
  if (entry.lang === 'fr' || entry.lang === 'es' || entry.lang === 'it') return m.get(entry.lemma) || [];
  const kanaLemma = /^[\u3040-\u30ffー]+$/.test(entry.lemma);
  return (m.get(entry.lemma) || []).filter((g) => {
    const t = g.ja.find((x) => x[0] === entry.lemma);
    return kanaLemma || !t?.[1] || t[1] === entry.reading;
  });
}

/** Adds translations.sv + source 'wiktionary-trans' to zh/fr/es/it entries and to ja entries without JMdict Swedish glosses. */
export async function addSwedishGlosses(all, preloaded = {}) {
  const idx = preloaded.idx ?? await loadTransGroups();
  const svEnglish = preloaded.svEnglish ?? await loadSwedishEnglish();
  // every POS the HSK list gives for a Chinese word (entries keep only the main one)
  const zhPos = new Map();
  if (all.zh) for (const h of readJson(join(RAW, 'hsk', 'complete.json'))) zhPos.set(h.simplified, new Set((h.pos || []).map((p) => HSK_POS[p]).filter(Boolean)));
  const stats = {};
  for (const lang of ['zh', 'fr', 'ja', 'es', 'it'].filter((l) => all[l])) {
    let n = 0;
    for (const e of all[lang]) {
      e.sources = e.sources.filter((s) => s !== 'wiktionary-pivot');
      if (lang === 'ja' && e.sources.includes('jmdict-swe')) continue;
      delete e.translations.sv;
      const r = rankSwedish(e, groupsFor(e, idx), svEnglish, lang === 'zh' ? { altPos: zhPos.get(e.lemma) } : {});
      if (r.length) { e.translations.sv = r.map((x) => x.sv); e.sources.push('wiktionary-trans'); n++; }
    }
    stats[lang] = n;
  }
  return stats;
}

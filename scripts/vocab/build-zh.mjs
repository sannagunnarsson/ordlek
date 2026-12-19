// Mandarin: HSK 3.0 word list (drkameleon/complete-hsk-vocabulary, MIT; definitions from CC-CEDICT, CC BY-SA 4.0)
import { RAW, readText, OUT, readJson, writeJson, cleanGloss, uniqLimit, isOffensiveGloss } from './lib.mjs';
import { join } from 'node:path';
import { existsSync } from 'node:fs';

const normNum = (p) => String(p).toLowerCase().replace(/u:|ü/g, 'v').replace(/[\s']/g, '');
/**
 * How often each pinyin reading of a word is used in Tatoeba (transcriptions aligned syllable-by-syllable with the Han
 * characters of the sentence). Used to pick the main reading of polyphonic HSK words (说 shuō not shuì, 打 dǎ not dá).
 */
export function tatoebaReadingCounts(words) {
  const f = join(RAW, 'transcriptions', 'transcriptions.csv');
  const out = new Map();
  if (!existsSync(f)) return out;
  const text = new Map();
  for (const l of readText(join(RAW, 'tatoeba', 'cmn_sentences.tsv')).split('\n')) { const a = l.split('\t'); if (a.length >= 3) text.set(a[0], a[2]); }
  const maxLen = 4;
  for (const l of readText(f).split('\n')) {
    const [id, lang, script, , tr] = l.split('\t');
    if (lang !== 'cmn' || script !== 'Latn' || !tr) continue;
    const t = text.get(id); if (!t) continue;
    const han = [...t].filter((c) => /[\u3400-\u9fff]/.test(c));
    const syl = tr.match(/[a-zA-Zü:]+?[1-5]/g) || [];
    if (han.length !== syl.length) continue;
    for (let i = 0; i < han.length; i++) for (let n = 1; n <= maxLen && i + n <= han.length; n++) {
      const w = han.slice(i, i + n).join('');
      if (!words.has(w)) continue;
      const r = normNum(syl.slice(i, i + n).join(''));
      let m = out.get(w); if (!m) out.set(w, (m = new Map()));
      m.set(r, (m.get(r) || 0) + 1);
    }
  }
  return out;
}
/** Main form of an HSK entry: the reading most used in Tatoeba; else the first non-proper-noun form. */
export function pickForm(e, counts) {
  const forms = e.forms || [];
  const proper = (f) => /^[A-Z]/.test(f.transcriptions?.pinyin || '');
  let best = forms.find((f) => !proper(f)) || forms[0];
  const c = counts?.get(e.simplified);
  if (c && forms.length > 1) {
    const n = (f) => c.get(normNum(f.transcriptions?.numeric || '')) || 0;
    const top = forms.filter((f) => !proper(f)).reduce((b, f) => (n(f) > n(b) ? f : b), best);
    if (n(top) >= 2 && n(top) > n(best)) best = top;
  }
  return best;
}

const CAPS = { HSK1: 500, HSK2: 450, HSK3: 450, HSK4: 450, HSK5: 400, HSK6: 400, HSK7: 350 };
export const POS = { n: 'noun', t: 'noun', s: 'noun', f: 'noun', v: 'verb', vn: 'verb', vd: 'verb', a: 'adjective', an: 'adjective', b: 'adjective', z: 'adjective', ad: 'adverb', d: 'adverb', r: 'pronoun', p: 'preposition', c: 'conjunction', m: 'numeral', q: 'classifier', u: 'particle', y: 'particle', e: 'interjection', l: 'other', i: 'other' };
const SKIP_POS = new Set(['nr', 'ns', 'nt', 'nz', 'nx', 'j', 'g', 'ng', 'vg', 'ag', 'dg', 'rg', 'mg', 'tg', 'h', 'k', 'o', 'w', 'x']);

export function buildZh() {
  const all = readJson(join(RAW, 'hsk', 'complete.json'));
  const rcounts = tatoebaReadingCounts(new Set(all.filter((e) => (e.forms || []).length > 1).map((e) => e.simplified)));
  const cands = [];
  for (const e of all) {
    const lv = (e.level || []).filter((l) => /^new-\d$/.test(l)).map((l) => +l.slice(4));
    if (!lv.length) continue;
    const level = 'HSK' + Math.min(...lv);
    const poss = e.pos || [];
    if (poss.length && poss.every((p) => SKIP_POS.has(p))) continue;
    // Selection (and therefore the stable id set) still uses the first listed form, as in the first release;
    // the displayed reading/glosses come from the main form chosen by pickForm (see below).
    const f = e.forms?.[0];
    if (!f) continue;
    const word = e.simplified;
    if (!/^[\u4e00-\u9fff]+$/.test(word)) continue; // skip punctuation / latin / mixed entries
    if (word.length > 4) continue;
    const main = poss.find((p) => POS[p]) || poss[0];
    const pos = POS[main] || 'other';
    if ((level !== 'HSK1' && level !== 'HSK2') && pos === 'particle') continue;
    const glosses = uniqLimit((f.meanings || []).flatMap((m) => m.split(/;\s*/)).map(cleanGloss).filter((g) => g && !isOffensiveGloss(g)), 6);
    if (!glosses.length) continue;
    const py = (f.transcriptions?.pinyin || '').split(/\s+/).join('').toLowerCase();
    if (!py) continue;
    const main2 = pickForm(e, rcounts);
    if (main2 && main2 !== f) {
      const g2 = uniqLimit((main2.meanings || []).flatMap((m) => m.split(/;\s*/)).map(cleanGloss).filter((g) => g && !isOffensiveGloss(g)), 6);
      const py2 = (main2.transcriptions?.pinyin || '').split(/\s+/).join('').toLowerCase();
      if (g2.length && py2) { cands.push({ e, f: main2, level, pos, glosses: g2, py: py2, freq: e.frequency || 1e9 }); continue; }
    }
    cands.push({ e, f, level, pos, glosses, py, freq: e.frequency || 1e9 });
  }
  cands.sort((a, b) => a.freq - b.freq);
  const counts = {};
  const ids = new Set();
  const out = [];
  for (const c of cands) {
    if ((counts[c.level] ||= 0) >= CAPS[c.level]) continue;
    counts[c.level]++;
    let id = `zh:${c.e.simplified}:${c.pos}`;
    for (let i = 2; ids.has(id); i++) id = `zh:${c.e.simplified}:${c.pos}:${i}`;
    ids.add(id);
    const trad = c.f.traditional && c.f.traditional !== c.e.simplified ? c.f.traditional : undefined;
    const entry = {
      id, lang: 'zh', lemma: c.e.simplified, reading: c.py,
      ...(trad ? { traditional: trad } : {}),
      pos: c.pos, level: c.level, levelSource: 'official',
      ...(c.e.frequency ? { freqRank: c.e.frequency } : {}),
      translations: { en: c.glosses },
      grammar: c.f.classifiers?.length ? { measureWords: c.f.classifiers } : {},
      forms: [...new Set([c.e.simplified, ...(trad ? [trad] : [])])],
      sources: ['hsk', 'cedict'],
    };
    out.push(entry);
  }
  out.sort((a, b) => a.level.localeCompare(b.level) || (a.freqRank ?? 1e9) - (b.freqRank ?? 1e9));
  return out;
}
if (process.argv[1]?.endsWith('build-zh.mjs')) {
  const o = buildZh();
  writeJson(join(OUT, 'zh.json'), o);
  console.log('zh', o.length);
}

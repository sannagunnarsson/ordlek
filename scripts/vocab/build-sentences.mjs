// Example sentences and the solo-practice sentence bank, from Tatoeba (CC BY 2.0 FR).
//
// For every vocab entry, Tatoeba sentences that contain the word as a real TOKEN are scored deterministically for a learner
// at the entry's level (see scoreCandidate) and the 3 best are stored as `examples` (+ the best one as legacy `example`).
// - zh: sentences are segmented by bidirectional maximum matching over the full CC-CEDICT word list (演唱会 is one token and
//   does not count for 会). Pinyin from Tatoeba transcriptions, CC-CEDICT per-token readings as fallback. Simplified only.
// - ja: segmentation over JMdict kanji/kana forms + our conjugated forms; furigana (ruby) from Tatoeba transcriptions.
// - fr/sv: word tokens matched against the entry's inflected forms.
// Swedish translations are only real Tatoeba links (direct sentence-to-sentence translations). Nothing is machine-made.
import { RAW, readText, SENT_OUT, writeJson, readJson, LEVELS } from './lib.mjs';
import { isBlocked, isPunct, wordTokens, segment, numberedToMarks, markSyllable, parseFurigana, normEn } from './text.mjs';

import { join } from 'node:path';

const CODE = { fr: 'fra', sv: 'swe', zh: 'cmn', ja: 'jpn', es: 'spa', it: 'ita' };
const BANK_MAX = 3000, BANK_MIN = 2500, EXAMPLES = 3;
const T = (f) => join(RAW, 'tatoeba', f);

// ---------------------------------------------------------------- raw loaders
function textMap(file, ids) {
  const m = new Map();
  for (const l of readText(file).split('\n')) {
    if (!l) continue;
    const a = l.indexOf('\t'), b = l.indexOf('\t', a + 1);
    const id = l.slice(0, a);
    if (!ids || ids.has(id)) m.set(id, l.slice(b + 1));
  }
  return m;
}
function links(file) {
  const m = new Map();
  for (const l of readText(file).split('\n')) {
    if (!l) continue;
    const [a, b] = l.split('\t');
    let x = m.get(a); if (!x) m.set(a, (x = []));
    x.push(b);
  }
  return m;
}
/** CC-CEDICT: simplified word -> [{py: 'hui4', glossCount}] (+ word set for segmentation). */
export function loadCedict() {
  const words = new Map();
  for (const l of readText(join(RAW, 'cedict', 'cedict.txt')).split('\n')) {
    if (!l || l[0] === '#') continue;
    const m = /^(\S+) (\S+) \[([^\]]+)\] \/(.*)\/\s*$/.exec(l);
    if (!m) continue;
    const gl = m[4].split('/').filter((g) => g && !/^(variant of|old variant|surname|see |used in)/i.test(g));
    let a = words.get(m[2]); if (!a) words.set(m[2], (a = []));
    a.push({ py: m[3], glossCount: gl.length, proper: /^[A-Z]/.test(m[3]) });
  }
  return words;
}
/** Tatoeba transcriptions: cmn Latn (numbered pinyin), jpn Hrkt (furigana); cmn ids with a Hans transcription are traditional. */
export function loadTranscriptions() {
  const zh = new Map(), ja = new Map(), tradIds = new Set();
  for (const l of readText(join(RAW, 'transcriptions', 'transcriptions.csv')).split('\n')) {
    const p = l.split('\t');
    if (p.length < 5) continue;
    const [id, lang, script, user, tr] = p;
    if (lang === 'cmn' && script === 'Latn') zh.set(id, { tr, reviewed: !!user });
    else if (lang === 'cmn' && script === 'Hans') tradIds.add(id);
    else if (lang === 'jpn' && script === 'Hrkt') ja.set(id, { tr, reviewed: !!user });
  }
  return { zh, ja, tradIds };
}
function tradOnlyChars() {
  const hsk = readJson(join(RAW, 'hsk', 'complete.json'));
  const trad = new Set(), simp = new Set();
  for (const e of hsk) for (const f of e.forms || []) {
    const s = e.simplified, t = f.traditional;
    if (!t || t.length !== s.length) continue;
    for (let i = 0; i < s.length; i++) if (s[i] !== t[i]) { trad.add(t[i]); simp.add(s[i]); }
  }
  for (const c of simp) trad.delete(c);
  return trad;
}

// ---------------------------------------------------------------- scoring
const CLAUSE = {
  zh: new Set(['因为', '所以', '但是', '可是', '如果', '虽然', '而且', '然后', '还是', '或者', '不过', '要是', '只要', '即使', '尽管']),
  ja: new Set(['けど', 'けれど', 'けれども', 'ので', 'のに', 'ながら', 'たら', 'れば', 'ても', 'でも', 'から', 'し']),
  fr: new Set(['que', 'qui', 'quand', 'parce', 'lorsque', 'si', 'mais', 'dont', 'où', 'puisque', 'quoique', 'pendant']),
  sv: new Set(['som', 'att', 'när', 'eftersom', 'om', 'men', 'medan', 'därför', 'fast', 'innan', 'trots', 'vilket']),
  es: new Set(['que', 'quien', 'cuando', 'porque', 'si', 'pero', 'donde', 'aunque', 'mientras', 'cuyo', 'pues', 'sino']),
  it: new Set(['che', 'chi', 'quando', 'perché', 'se', 'ma', 'dove', 'sebbene', 'mentre', 'cui', 'poiché', 'benché']),
};
const JA_PARTICLES = new Set(['は', 'が', 'を', 'に', 'で', 'と', 'も', 'へ', 'の', 'や', 'から', 'まで', 'より']);
const PERSONAL_I = /\b(I|I'm|I'll|I've|I'd)\b/;
const PERSONAL = /\b(me|my|you|you're|you'll|your|we|we're|we'll|our|us|let's)\b/i;
const PAST = /\b(was|were|had|did|yesterday|ago)\b/i;
const NAMES = /\b(Tom|Mary|John|Ken|Jim|Bob|Alice|Jack)\b/;

/** Target length (chars for zh/ja, words for fr/sv) for a learner at level index L. */
export const targetLength = (lang, L) => (lang === 'zh' ? 7 + 2 * L : lang === 'ja' ? 9 + 2.5 * L : 5 + 1.5 * L);

/** Regex for an English/Swedish gloss inside a translation, allowing short inflectional endings (eat -> eats/eating). */
export function glossRegex(g) {
  const n = normEn(g).replace(/^(be|vara|att|en|ett)\s+/, '');
  if (n.length < 2 || n.split(' ').length > 4) return null;
  const esc = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const tail = n.length >= 3 && !n.includes(' ') ? '\\p{L}{0,3}' : '';
  return new RegExp(`(^|[^\\p{L}])${esc}${tail}(?=$|[^\\p{L}])`, 'iu');
}

/**
 * Score one candidate sentence for one entry (higher is better). Pure function.
 * ctx:  { lang, L (level index of the entry), enRe: RegExp[], svRe: RegExp[], kanaOnly?: boolean }
 * cand: { len, toks: [{t, lv, target?, name?}], clauses, commas, particles, en: string[], sv: string[], endsOk, reviewed, hasReading }
 * Returns { score, en } where en is the English translation to show (the one that contains a gloss if any).
 */
export function scoreCandidate(ctx, cand) {
  const { lang, L } = ctx;
  let cost = 0;
  for (const tk of cand.toks) {
    if (tk.target || tk.lv === 'p') continue;
    if (tk.name) { cost += 0.3; continue; }
    if (tk.lv === 'u') cost += Math.max(1.2, 2.2 - 0.2 * L);
    else if (tk.lv > L) cost += Math.min(3, (tk.lv - L) * 0.9);
  }
  const tgt = targetLength(lang, L);
  const unit = lang === 'zh' || lang === 'ja' ? 0.25 : 0.45;
  const lenCost = cand.len > tgt ? (cand.len - tgt) * unit * 1.4 : (tgt - cand.len) * unit * 0.6;
  const low = L <= 1 ? 1 : 0.5;
  const complexity = (cand.commas * 0.9 + cand.clauses * 0.7 + Math.max(0, (cand.particles || 0) - 3) * 0.3) * low;
  // relevance: a translation containing one of the entry's glosses = the intended sense is (very likely) used
  let en = cand.en[0], rel = 0;
  const hit = cand.en.find((x) => ctx.enRe.some((r) => r.test(x)));
  if (hit) { en = hit; rel += 3; }
  if (cand.sv.length && ctx.svRe.length && cand.sv.some((x) => ctx.svRe.some((r) => r.test(x)))) rel += 2;
  let use = 0;
  if (PERSONAL_I.test(en) || PERSONAL.test(en)) use += 0.8;
  if (PAST.test(en)) use -= 0.4;
  if (NAMES.test(en)) use -= 0.3;
  if (!cand.endsOk) use -= 0.5;
  // Swedish translation: a direct Tatoeba link weighs more than Tatoeba's indirect one (via an English translation).
  if (cand.sv.length) use += ctx.svBonus ? (cand.svIndirect ? ctx.svBonus * 0.7 : ctx.svBonus) : 0.8;
  if (cand.reviewed) use += 0.4;
  if (cand.hasReading) use += 0.3;
  if (ctx.kanaOnly) use -= 1.5;
  const score = rel + use - cost - lenCost - complexity;
  return { score: Math.round(score * 1000) / 1000, en };
}

/**
 * Forms used to find an entry in a sentence. Swedish Wiktionary form lists are noisy (the pronoun table lists every pronoun
 * under "jag", nouns list articles), so for sv only the lemma + the curated inflection table are used - the same rule the app
 * applies at seed time (server/scripts/seed-lib.ts).
 */
export function matchForms(e) {
  if (e.lang !== 'sv') return e.forms;
  const SKIP = new Set(['enEtt', 'gender', 'verbType', 'comparison']);
  const fromTable = Object.entries(e.grammar || {}).filter(([k]) => !SKIP.has(k)).map(([, x]) => x).filter((x) => typeof x === 'string')
    .flatMap((x) => x.split(/[,/]/)).map((x) => x.trim().toLowerCase().replace(/^(en|ett) /, ''))
    .filter((x) => /^[\p{L} -]+$/u.test(x) && !['en', 'ett', 'att'].includes(x));
  return [...new Set([e.lemma.toLowerCase(), ...fromTable])];
}

// ---------------------------------------------------------------- pinyin fallback
function cedictPinyin(tokens, cedict, hskPy) {
  const out = [];
  for (const t of tokens) {
    if (/^[\u3400-\u9fff]+$/.test(t)) {
      let py = hskPy.get(t);
      if (!py) {
        const c = (cedict.get(t) || []).filter((x) => !x.proper).sort((a, b) => b.glossCount - a.glossCount)[0] || (cedict.get(t) || [])[0];
        py = c?.py;
      }
      if (!py && [...t].length > 1) { // unknown multi-char token: per character
        py = [...t].map((ch) => { const c = (cedict.get(ch) || []).filter((x) => !x.proper).sort((a, b) => b.glossCount - a.glossCount)[0]; return c?.py || ''; }).join(' ');
      }
      if (!py) return null; // give up rather than emit a partial reading
      out.push(py.split(/\s+/).map((s) => markSyllable(s.replace(/^r5$/, 'r'))).join('').toLowerCase());
    } else out.push(t);
  }
  return numberedToMarks(out.join(' '));
}

// ---------------------------------------------------------------- main
/**
 * opts.svIndirect: when a sentence has no direct Swedish translation, use Tatoeba's indirect one (a Swedish sentence linked to
 *   the English translation that is shown), as tatoeba.org itself lists under "indirect translations". Marked svIndirect.
 * opts.noWrite: don't write data/sentences (used by build-sv-examples.mjs, which only reads the picked examples).
 * opts.svBonus: scoring weight of a Swedish translation (default 0.8, the iteration-3 value).
 */
export async function buildSentences(all, opts = {}) {
  // CJK resources only when those languages are built (they are large)
  const cedict = all.zh ? loadCedict() : new Map();
  const trans = all.zh || all.ja ? loadTranscriptions() : { zh: new Map(), ja: new Map(), tradIds: new Set() };
  const tradSet = all.zh ? tradOnlyChars() : new Set();
  const hskPy = new Map();
  if (all.zh) for (const e of readJson(join(RAW, 'hsk', 'complete.json'))) { const n = e.forms?.[0]?.transcriptions?.numeric; if (n && !hskPy.has(e.simplified)) hskPy.set(e.simplified, n); }
  const jmWords = new Set();
  if (all.ja) for (const w of readJson(join(RAW, 'jmdict', 'jmdict-eng.json')).words) { for (const k of w.kanji) jmWords.add(k.text); for (const k of w.kana) jmWords.add(k.text); }
  const zhDict = new Set([...cedict.keys()].filter((w) => [...w].length <= 8));
  const engSwe = opts.svIndirect ? links(T('eng-swe_links.tsv')) : new Map();

  const engNeed = new Set(), sweNeed = new Set();
  const per = {};
  for (const lang of Object.keys(all)) {
    const code = CODE[lang];
    const entries = all[lang];
    const cjk = lang === 'zh' || lang === 'ja';
    const text = textMap(T(`${code}_sentences.tsv`));
    const toEng = links(T(`${code}-eng_links.tsv`));
    const toSwe = lang === 'sv' ? new Map() : links(T(`${code}-swe_links.tsv`));
    const lvIdx = Object.fromEntries(LEVELS[lang].map((l, i) => [l, i]));
    // form -> entry ids; form -> lowest level index
    const formIds = new Map(), formLv = new Map();
    const kanaCount = new Map();
    for (const e of entries) for (const f of matchForms(e)) {
      const k = cjk ? f : f.toLowerCase();
      if (!cjk && k.length < 2 && !/^[aày]$/.test(k)) continue;
      let a = formIds.get(k); if (!a) formIds.set(k, (a = new Set())); a.add(e.id);
      formLv.set(k, Math.min(formLv.get(k) ?? 99, lvIdx[e.level]));
      if (lang === 'ja' && /^[\u3040-\u30ffー]+$/.test(f)) kanaCount.set(f, (kanaCount.get(f) || 0) + 1);
    }
    const byId = new Map(entries.map((e) => [e.id, e]));
    const dict = lang === 'zh' ? new Set([...zhDict, ...formIds.keys()]) : lang === 'ja' ? new Set([...jmWords, ...formIds.keys()]) : null;
    const isKana = (s) => /^[\u3040-\u30ffー]+$/.test(s);
    const cands = [];
    for (const [id, t] of text) {
      const en = toEng.get(id); if (!en) continue;
      if (isBlocked(t, lang)) continue;
      let toks, len;
      if (cjk) {
        if (lang === 'zh' && (trans.tradIds.has(id) || [...t].some((c) => tradSet.has(c)))) continue;
        if (lang === 'ja' && !/[\u3040-\u30ff]/.test(t)) continue;
        if (/[A-Za-z]{2,}/.test(t)) continue; // mixed-script sentences
        const seg = segment(t, dict, lang === 'zh' ? 8 : 10);
        len = seg.filter((x) => !isPunct(x)).reduce((n, x) => n + [...x].length, 0);
        if (len < (lang === 'zh' ? 3 : 4) || len > 30) continue;
        toks = seg.map((x) => ({ t: x }));
      } else {
        const wt = wordTokens(t);
        len = wt.length;
        if (len < 3 || len > 18) continue;
        toks = wt.map((x, i) => ({ t: x.t, name: i > 0 && /^\p{Lu}\p{Ll}/u.test(x.t) && !formIds.has(x.t.toLowerCase()) }));
      }
      const matched = new Map(); // entry id -> kanaOnly flag
      for (const tk of toks) {
        const k = cjk ? tk.t : tk.t.toLowerCase();
        const ids = formIds.get(k);
        if (!ids) continue;
        for (const eid of ids) {
          let kanaOnly = false;
          if (lang === 'ja' && isKana(k) && !isKana(byId.get(eid).lemma)) {
            if ((kanaCount.get(k) || 0) > 1 || [...k].length < 2) continue; // ambiguous kana spelling of a kanji word
            kanaOnly = true;
          }
          if (!matched.has(eid) || matched.get(eid)) matched.set(eid, kanaOnly);
        }
      }
      if (!matched.size) continue;
      const enIds = en.slice(0, 3); enIds.forEach((x) => engNeed.add(x));
      let sw = (toSwe.get(id) || []).slice(0, 2), svIndirect = false;
      if (!sw.length && opts.svIndirect && lang !== 'sv') { sw = enIds.map((x) => (engSwe.get(x) || [])[0]).filter(Boolean).slice(0, 2); svIndirect = sw.length > 0; }
      sw.forEach((x) => sweNeed.add(x));
      cands.push({ id, text: t, toks, len, matched, enIds, sw, svIndirect });
    }
    per[lang] = { cands, formIds, formLv, byId };
  }
  const eng = textMap(T('eng_sentences.tsv'), engNeed);
  const swe = textMap(T('swe_sentences.tsv'), sweNeed);
  if (eng.size < engNeed.size * 0.9 || swe.size < sweNeed.size * 0.5) throw new Error(`translation texts missing (eng ${eng.size}/${engNeed.size}, swe ${swe.size}/${sweNeed.size}) - partial read? re-run`);

  const result = {};
  for (const lang of Object.keys(all)) {
    const { formIds, formLv, byId } = per[lang];
    const entries = all[lang];
    const cjk = lang === 'zh' || lang === 'ja';
    const lvIdx = Object.fromEntries(LEVELS[lang].map((l, i) => [l, i]));
    // translations; drop the whole sentence if any linked translation is blocked
    const cands = [];
    for (const c of per[lang].cands) {
      const en = [...new Set(c.enIds.map((i) => eng.get(i)).filter(Boolean))];
      const sv = [...new Set(c.sw.map((i) => swe.get(i)).filter(Boolean))];
      if (!en.length || en.some((x) => isBlocked(x, 'en')) || sv.some((x) => isBlocked(x, 'sv'))) continue;
      c.en = en; c.sv = sv; cands.push(c);
    }
    // corpus frequency for tokens outside the vocab (function words, particles, names)
    const freq = new Map();
    for (const c of cands) for (const tk of c.toks) { const k = cjk ? tk.t : tk.t.toLowerCase(); freq.set(k, (freq.get(k) || 0) + 1); }
    const rank = new Map([...freq.entries()].filter(([k]) => !isPunct(k)).sort((a, b) => b[1] - a[1]).map(([k], i) => [k, i]));
    for (const c of cands) {
      for (const tk of c.toks) {
        const k = cjk ? tk.t : tk.t.toLowerCase();
        if (isPunct(tk.t)) { tk.lv = 'p'; continue; }
        const v = formLv.get(k);
        if (v !== undefined) { tk.lv = v; continue; }
        const r = rank.get(k) ?? 1e9;
        tk.lv = r < 100 ? 0 : r < 600 ? 1 : r < 2000 ? 2 : 'u';
      }
      const words = c.toks.map((x) => (cjk ? x.t : x.t.toLowerCase()));
      c.clauses = words.filter((w) => CLAUSE[lang].has(w)).length;
      c.commas = (c.text.match(/[,，、;；:：]/g) || []).length;
      c.particles = lang === 'ja' ? words.filter((w) => JA_PARTICLES.has(w)).length : 0;
      c.endsOk = /[.!?。！？…」』"]$/.test(c.text.trim());
      const tr = lang === 'zh' ? trans.zh.get(c.id) : lang === 'ja' ? trans.ja.get(c.id) : null;
      c.tr = tr || null;
      c.reviewed = !!tr?.reviewed;
      c.hasReading = !!tr;
      c.maxLv = Math.max(0, ...c.toks.map((x) => (typeof x.lv === 'number' ? x.lv : 0)));
    }
    // readings, computed lazily for chosen sentences only
    const readingCache = new Map();
    const readings = (c) => {
      if (readingCache.has(c.id)) return readingCache.get(c.id);
      let r = {};
      if (lang === 'zh') {
        const han = [...c.text].filter((ch) => /[\u3400-\u9fff]/.test(ch)).length;
        const syl = c.tr ? (c.tr.tr.match(/[1-5]/g) || []).length : -1;
        const py = c.tr && syl === han ? numberedToMarks(c.tr.tr) : cedictPinyin(c.toks.map((x) => x.t), cedict, hskPy);
        if (py) r.pinyin = py;
      } else if (lang === 'ja' && c.tr) {
        const ruby = parseFurigana(c.tr.tr, c.text);
        if (ruby) r.ruby = ruby;
      }
      readingCache.set(c.id, r);
      return r;
    };
    // per-entry ranking
    const byEntry = new Map();
    for (const c of cands) for (const eid of c.matched.keys()) { let a = byEntry.get(eid); if (!a) byEntry.set(eid, (a = [])); a.push(c); }
    const gRe = (arr) => (arr || []).map(glossRegex).filter(Boolean);
    let withEx = 0, withSv = 0;
    const firstChoice = new Map();
    for (const e of entries) {
      delete e.example; delete e.examples;
      const list = byEntry.get(e.id);
      if (!list) continue;
      const L = lvIdx[e.level];
      const ctx = { lang, L, enRe: gRe(e.translations.en), svRe: lang === 'sv' ? [] : gRe(e.translations.sv), svBonus: opts.svBonus };
      const scored = list.map((c) => {
        const toks = c.toks.map((tk) => ({ ...tk, target: (formIds.get(cjk ? tk.t : tk.t.toLowerCase()) || new Set()).has(e.id) }));
        const r = scoreCandidate({ ...ctx, kanaOnly: c.matched.get(e.id) }, { ...c, toks });
        return { c, ...r };
      }).sort((a, b) => b.score - a.score || +a.c.id - +b.c.id);
      const picked = []; const seenText = new Set();
      for (const s of scored) {
        // skip near-duplicates: same text up to punctuation/case, or the same English translation
        const k = s.c.text.replace(/[\s\p{P}]/gu, '').toLowerCase();
        const k2 = 'en:' + s.en.replace(/[\s\p{P}]/gu, '').toLowerCase();
        if (seenText.has(k) || seenText.has(k2)) continue;
        seenText.add(k); seenText.add(k2); picked.push(s);
        if (picked.length >= EXAMPLES) break;
      }
      e.examples = picked.map((s) => ({
        text: s.c.text,
        translations: { en: s.en, ...(s.c.sv.length && lang !== 'sv' ? { sv: s.c.sv[0] } : {}) },
        ...(s.c.sv.length && s.c.svIndirect && lang !== 'sv' ? { svIndirect: true } : {}),
        ...readings(s.c),
        source: 'tatoeba:' + s.c.id,
      }));
      const b = e.examples[0];
      e.example = { text: b.text, translation: b.translations.en, source: b.source, translations: b.translations, ...(b.pinyin ? { pinyin: b.pinyin } : {}), ...(b.ruby ? { ruby: b.ruby } : {}) };
      firstChoice.set(picked[0].c.id, picked[0].c);
      withEx++; if (b.translations.sv) withSv++;
    }
    // ---- solo-practice bank: the entries' best examples first, then short everyday sentences
    const general = (c) => scoreCandidate({ lang, L: 0, enRe: [], svRe: [] }, c).score;
    const bank = new Map();
    for (const c of [...firstChoice.values()].sort((a, b) => general(b) - general(a) || +a.id - +b.id)) { if (bank.size >= BANK_MAX) break; bank.set(c.id, c); }
    if (bank.size < BANK_MIN) {
      const rest = cands.filter((c) => !bank.has(c.id)).map((c) => ({ c, g: general(c) })).sort((a, b) => b.g - a.g || +a.c.id - +b.c.id);
      for (const { c } of rest) { if (bank.size >= BANK_MIN) break; bank.set(c.id, c); }
    }
    const sents = [...bank.values()].sort((a, b) => a.maxLv - b.maxLv || a.len - b.len || +a.id - +b.id).map((c) => ({
      id: 'tatoeba:' + c.id, text: c.text,
      translations: { en: c.en.slice(0, 2), ...(c.sv.length && lang !== 'sv' ? { sv: c.sv } : {}) },
      ...readings(c),
      words: [...c.matched.keys()].filter((id) => byId.has(id)),
      length: c.len,
      level: LEVELS[lang][c.maxLv],
    }));
    if (!opts.noWrite) writeJson(join(SENT_OUT, `${lang}.json`), sents);
    result[lang] = { bank: sents.length, withExample: withEx, withSvExample: withSv, entries: entries.length };
    console.log(`sentences ${lang}: bank ${sents.length}, candidates ${cands.length}, entries with example ${withEx}/${entries.length}, with Swedish example translation ${withSv}`);
  }
  return result;
}

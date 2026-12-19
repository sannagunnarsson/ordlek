// Pure helpers for the dictionary: sense normalisation (with a fallback for words that have no curated senses)
// and word segmentation of example sentences. No database access here so both are easy to unit-test.
import type { LangCode } from '../../shared/languages.ts';

// ---- Senses -------------------------------------------------------------------------------------------------

export interface SenseNote { en?: string; sv?: string }
export interface SenseExample { text: string; reading?: string; translation?: Record<string, string> }
/** One meaning of a word, with its own word class, glosses, grammar note and examples. */
export interface Sense {
  pos: string; en: string[]; sv?: string[];
  /** indexes into the word's example list (legacy shape) */
  examples?: number[];
  /** examples given inline on the sense (contract shape) */
  exampleItems?: SenseExample[];
  /** pronunciation when it differs from the headword's (zh 得 děi) */
  reading?: string;
  note?: SenseNote;
}

const strs = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string' && s.trim().length > 0) : []);

/**
 * Accepts both stored shapes: `{pos, en, sv, examples: number[]}` and the contract shape
 * `{pos, gloss: {en, sv}, note, examples: [{text, translation}]}`. Entries that carry no gloss are dropped.
 */
export function normalizeSenses(raw: unknown, fallbackPos = ''): Sense[] {
  if (!Array.isArray(raw)) return [];
  const out: Sense[] = [];
  for (const r of raw as Record<string, unknown>[]) {
    if (!r || typeof r !== 'object') continue;
    const gloss = (r.gloss ?? {}) as Record<string, unknown>;
    const en = strs(r.en ?? gloss.en);
    const sv = strs(r.sv ?? gloss.sv);
    if (!en.length && !sv.length) continue;
    const s: Sense = { pos: typeof r.pos === 'string' && r.pos ? r.pos : fallbackPos, en: en.length ? en : sv };
    if (sv.length) s.sv = sv;
    if (typeof r.reading === 'string' && r.reading) s.reading = r.reading;
    const n = r.note as Record<string, unknown> | string | undefined;
    if (typeof n === 'string' && n) s.note = { en: n, sv: n };
    else if (n && typeof n === 'object') {
      const note: SenseNote = {};
      if (typeof n.en === 'string' && n.en) note.en = n.en;
      if (typeof n.sv === 'string' && n.sv) note.sv = n.sv;
      if (note.en || note.sv) s.note = note;
    }
    if (Array.isArray(r.examples)) {
      const idx = r.examples.filter((i): i is number => Number.isInteger(i) && (i as number) >= 0);
      if (idx.length) s.examples = idx;
      const items = (r.examples as unknown[]).filter((e): e is Record<string, unknown> => !!e && typeof e === 'object' && typeof (e as { text?: unknown }).text === 'string');
      if (items.length) s.exampleItems = items.map((e) => ({ text: String(e.text), ...(typeof e.reading === 'string' ? { reading: e.reading } : {}), ...(e.translation && typeof e.translation === 'object' ? { translation: e.translation as Record<string, string> } : {}) }));
    }
    out.push(s);
  }
  return out;
}

/** The sense of the entry's own word class comes first, so the headline meaning never contradicts the word-class label. */
export function primaryFirst(senses: Sense[], pos: string): Sense[] {
  const i = senses.findIndex((s) => s.pos === pos);
  if (i <= 0) return senses;
  return [senses[i], ...senses.slice(0, i), ...senses.slice(i + 1)];
}

/** Always at least one sense: a single one built from the word class and its translations when nothing is curated. */
export function displaySenses(raw: unknown, pos: string, translations: Record<string, string[]>): Sense[] {
  const curated = primaryFirst(normalizeSenses(raw, pos), pos);
  if (curated.length) return curated;
  const en = strs(translations.en);
  const sv = strs(translations.sv);
  if (!en.length && !sv.length) return [];
  return [{ pos, en: en.length ? en : sv, ...(sv.length ? { sv } : {}) }];
}

/** Gloss in the reader's translation language, English when that sense has none (flagged by `english`). */
export function senseGloss(s: Sense, tl: string): { gloss: string[]; english: boolean } {
  if (tl !== 'en' && s.sv?.length && tl === 'sv') return { gloss: s.sv, english: false };
  return { gloss: s.en, english: tl !== 'en' };
}

// ---- Segmentation -------------------------------------------------------------------------------------------

export interface Cand { id: string; via: 'lemma' | 'form'; freq: number; pos: string }
export interface WordIndex {
  lang: LangCode;
  exact: Map<string, Cand[]>;
  maxLen: number;
}
export interface IndexRow { id: string; lemma: string; traditional?: string | null; pos: string; freq_rank: number | null; forms?: string[] }

const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\u31f0-\u31ff\uff66-\uff9f々ー]/u;
const KANA_ONLY = /^[\u3040-\u309f\u30a0-\u30ffー]+$/u;
export const isCjkChar = (ch: string) => CJK_RE.test(ch);
export const fold = (s: string) => s.normalize('NFKC').toLowerCase();
const CJK_LANGS = new Set<string>(['zh', 'ja']);
export const isCjkLang = (l: string) => CJK_LANGS.has(l);

function put(map: Map<string, Cand[]>, key: string, c: Cand) {
  if (!key) return;
  const list = map.get(key);
  if (!list) map.set(key, [c]);
  else if (!list.some((x) => x.id === c.id)) list.push(c);
}

export function buildIndex(lang: LangCode, rows: IndexRow[], extraForms: { form: string; vocabId: string }[] = []): WordIndex {
  const idx: WordIndex = { lang, exact: new Map(), maxLen: 1 };
  const cjk = isCjkLang(lang);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const add = (key: string, r: IndexRow, via: Cand['via']) => {
    const k = fold(key).trim();
    if (!k) return;
    put(idx.exact, k, { id: r.id, via, freq: r.freq_rank ?? 1e9, pos: r.pos });
    if (cjk) idx.maxLen = Math.max(idx.maxLen, [...k].length);
  };
  for (const r of rows) {
    add(r.lemma, r, 'lemma');
    if (r.traditional) add(r.traditional, r, 'lemma');
    for (const f of r.forms ?? []) {
      if (f === r.lemma) continue;
      // Japanese `forms` also lists kana readings; only conjugations that start like the lemma are surface forms.
      if (lang === 'ja' && (KANA_ONLY.test(f) !== KANA_ONLY.test(r.lemma) || [...f].length < 2 || [...f][0] !== [...r.lemma][0])) continue;
      if (lang === 'zh') continue;
      add(f, r, 'form');
    }
  }
  for (const f of extraForms) {
    const r = byId.get(f.vocabId);
    if (r && !(lang === 'zh')) add(f.form, r, 'form');
  }
  return idx;
}

const ranked = (list: Cand[]) => [...list].sort((a, b) => Number(b.via === 'lemma') - Number(a.via === 'lemma') || a.freq - b.freq || a.id.localeCompare(b.id));

/** Best entry for a written form, or null. Lemma matches beat inflected forms; then the most frequent entry wins. */
export function resolve(index: WordIndex, form: string): { cand: Cand; all: Cand[] } | null {
  const k = fold(form);
  const hit = index.exact.get(k);
  if (!hit?.length) return null;
  const r = ranked(hit);
  return { cand: r[0], all: r };
}

export interface Token { t: string; id?: string; form?: string; alts?: string[] }

const WORD_RE = /[\p{L}\p{M}\p{N}]+(?:[-'’][\p{L}\p{M}\p{N}]+)*/gu;

function splitWord(index: WordIndex, word: string, out: Token[]) {
  const r = resolve(index, word);
  if (r) {
    out.push({ t: word, id: r.cand.id, ...(r.cand.via === 'form' ? { form: word } : {}), ...(r.all.length > 1 ? { alts: r.all.slice(1, 4).map((c) => c.id) } : {}) });
    return;
  }
  // l'homme, peut-être, c'est: try the parts when the joined form is unknown, keeping the separators as text
  const parts = word.split(/([-'’])/);
  if (parts.length === 1) return void out.push({ t: word });
  for (const p of parts) {
    if (!p) continue;
    if (/^[-'’]$/.test(p)) out.push({ t: p });
    else {
      const rp = resolve(index, p);
      out.push(rp ? { t: p, id: rp.cand.id, ...(rp.cand.via === 'form' ? { form: p } : {}) } : { t: p });
    }
  }
}

function segmentCjk(index: WordIndex, text: string, out: Token[]) {
  const chars = [...text];
  let plain = '';
  const flush = () => (plain && out.push({ t: plain }), (plain = ''));
  for (let i = 0; i < chars.length; ) {
    if (!isCjkChar(chars[i])) {
      plain += chars[i++];
      continue;
    }
    let hit: { len: number; r: NonNullable<ReturnType<typeof resolve>> } | null = null;
    for (let len = Math.min(index.maxLen, chars.length - i); len >= 1; len--) {
      const slice = chars.slice(i, i + len).join('');
      if (len > 1 && [...slice].some((c) => !isCjkChar(c))) continue;
      const r = resolve(index, slice);
      if (r) {
        hit = { len, r };
        break;
      }
    }
    if (!hit) {
      plain += chars[i++];
      continue;
    }
    flush();
    const t = chars.slice(i, i + hit.len).join('');
    out.push({ t, id: hit.r.cand.id, ...(hit.r.cand.via === 'form' ? { form: t } : {}), ...(hit.r.all.length > 1 ? { alts: hit.r.all.slice(1, 4).map((c) => c.id) } : {}) });
    i += hit.len;
  }
  flush();
}

/**
 * Split a sentence into tokens. Concatenating every `t` gives back the input exactly (punctuation, spaces and
 * layout are preserved as plain tokens). Chinese and Japanese use longest match against the vocabulary;
 * other languages split on words and resolve inflected forms through the index.
 */
export function segment(index: WordIndex, text: string): Token[] {
  const out: Token[] = [];
  if (isCjkLang(index.lang)) {
    segmentCjk(index, text, out);
    return mergePlain(out);
  }
  let last = 0;
  for (const m of text.matchAll(WORD_RE)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ t: text.slice(last, at) });
    splitWord(index, m[0], out);
    last = at + m[0].length;
  }
  if (last < text.length) out.push({ t: text.slice(last) });
  return mergePlain(out);
}

function mergePlain(tokens: Token[]): Token[] {
  const out: Token[] = [];
  for (const t of tokens) {
    const prev = out[out.length - 1];
    if (prev && !prev.id && !t.id) prev.t += t.t;
    else out.push(t);
  }
  return out;
}

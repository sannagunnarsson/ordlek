// Practice exercise generators: pure, seeded, no I/O. The server runs them, stores the full items (with answers) in
// practice_sessions.items and sends clients only `clientItem(item)`, so answers never leave the server before answering.
import type { LangCode, TranslationLang } from './languages.ts';
import { seededRng, shuffle } from './rng.ts';
import { findWordInSentence } from './text.ts';
import { splitPinyin, syllableTone, tonelessPinyin } from './answer-check.ts';
import type { Direction } from './srs.ts';

export type Kind = 'flashcard' | 'match' | 'translate' | 'gap' | 'build' | 'tones' | 'characters' | 'listen' | 'dictation';
export type Mode = 'flashcards' | 'review' | 'match' | 'translate' | 'gap' | 'build' | 'tones' | 'characters' | 'listening' | 'dictation' | 'timed' | 'mixed';
export const MODES: readonly Mode[] = ['flashcards', 'review', 'match', 'translate', 'gap', 'build', 'tones', 'characters', 'listening', 'dictation', 'timed', 'mixed'];
export type Source = 'today' | 'studied' | 'difficult' | 'favorites' | 'known' | 'level' | 'pos' | 'collection' | 'due' | 'words';
export const SOURCES: readonly Source[] = ['today', 'studied', 'difficult', 'favorites', 'known', 'level', 'pos', 'collection', 'due', 'words'];
export const SIZES = [5, 10, 20, 30] as const;

export interface PExample { text: string; translations?: Record<string, string>; translation?: string | null; pinyin?: string; ruby?: [string, string | null][] }
/** What the generators need to know about a word (built from vocabOut(row, true)). */
export interface PWord {
  id: string; lang: LangCode; lemma: string; reading: string | null; traditional: string | null; pos: string; level: string;
  forms: string[]; glosses: Partial<Record<TranslationLang, string[]>>; examples: PExample[];
}
export type PoolWord = Pick<PWord, 'id' | 'lemma' | 'reading' | 'pos' | 'level' | 'glosses'>;
export interface Cand { word: PWord; direction: Direction }

export interface ServerItem {
  n: number; kind: Kind; direction: Direction | null;
  vocabId: string;            // never sent to the client (the id contains the lemma)
  srs: Direction | null;      // which card a graded answer updates (only if that card already exists)
  view: Record<string, unknown>;
  key: Record<string, unknown>;
}
export const clientItem = (it: ServerItem) => ({ n: it.n, kind: it.kind, direction: it.direction, ...it.view });

export interface GenCtx { tl: TranslationLang; seed: string; pool: PoolWord[] }

// --- helpers -----------------------------------------------------------------------------------------------------------
const spaced = (lang: string) => lang !== 'zh' && lang !== 'ja';
export function glossList(w: Pick<PWord, 'glosses'>, tl: TranslationLang): string[] {
  const own = w.glosses[tl];
  return own?.length ? own : (w.glosses.en ?? []);
}
export const glossText = (w: Pick<PWord, 'glosses'>, tl: TranslationLang, n = 3) => glossList(w, tl).slice(0, n).join('; ');
const firstGloss = (w: Pick<PWord, 'glosses'>, tl: TranslationLang) => (glossList(w, tl)[0] ?? '').toLowerCase();
export function exampleText(e: PExample, tl: TranslationLang): string | null {
  return e.translations?.[tl] ?? e.translations?.en ?? e.translation ?? null;
}
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hasHan = (s: string) => /\p{Script=Han}/u.test(s);

export function pickDistractors<T extends { id: string }>(pool: T[], exclude: Set<string>, n: number, rng: () => number, prefer?: (x: T) => boolean): T[] {
  const ok = pool.filter((p) => !exclude.has(p.id));
  const first = prefer ? shuffle(ok.filter(prefer), rng) : [];
  const rest = shuffle(ok.filter((p) => !prefer || !prefer(p)), rng);
  return [...first, ...rest].slice(0, n);
}

// --- flashcards --------------------------------------------------------------------------------------------------------
function flashcard(c: Cand, ctx: GenCtx): ServerItem {
  const { word: w, direction: d } = c;
  const gloss = glossText(w, ctx.tl);
  const asian = w.lang === 'zh' || w.lang === 'ja';
  let front: Record<string, unknown>;
  let hint: string;
  switch (d) {
    case 'meaning_target':
      front = { gloss, pos: w.pos };
      hint = `${[...w.lemma].length} ${asian ? '字' : '·'} · ${asian ? '' : w.lemma.slice(0, 1) + '…'}`.trim();
      break;
    case 'hanzi_pinyin':
    case 'kanji_reading':
      front = { text: w.lemma, pos: w.pos };
      hint = glossList(w, ctx.tl)[0] ?? '';
      break;
    case 'pinyin_hanzi':
      front = { text: w.reading, pos: w.pos, asReading: true };
      hint = glossList(w, ctx.tl)[0] ?? '';
      break;
    default: // target_meaning
      front = { text: w.lemma, reading: asian ? w.reading : null, pos: w.pos };
      hint = (w.examples[0]?.text ?? '');
  }
  return { n: 0, kind: 'flashcard', direction: d, vocabId: w.id, srs: d, view: { front, hint, level: w.level }, key: {} };
}

// --- translate (typed) -------------------------------------------------------------------------------------------------
function translate(c: Cand, ctx: GenCtx): ServerItem {
  const { word: w, direction: d } = c;
  let view: Record<string, unknown>;
  switch (d) {
    case 'meaning_target': view = { prompt: glossText(w, ctx.tl), pos: w.pos, expect: 'target' }; break;
    case 'hanzi_pinyin': view = { prompt: w.lemma, pos: w.pos, expect: 'pinyin' }; break;
    case 'pinyin_hanzi': view = { prompt: w.reading, pos: w.pos, expect: 'target' }; break;
    case 'kanji_reading': view = { prompt: w.lemma, pos: w.pos, expect: 'kana' }; break;
    default: view = { prompt: w.lemma, reading: w.lang === 'zh' || w.lang === 'ja' ? w.reading : null, pos: w.pos, expect: 'meaning' };
  }
  return { n: 0, kind: 'translate', direction: d, vocabId: w.id, srs: d, view: { ...view, lang: w.lang }, key: {} };
}

// --- gap-fill ----------------------------------------------------------------------------------------------------------
function gap(c: Cand, ctx: GenCtx): ServerItem | null {
  const w = c.word;
  const rng = seededRng(`${ctx.seed}:gap:${w.id}`);
  const wf = { lemma: w.lemma, forms: w.forms, traditional: w.traditional ?? undefined, reading: w.reading ?? undefined, pos: w.pos };
  for (const ex of w.examples) {
    if (ex.text.length > 120) continue;
    const found = findWordInSentence(w.lang, ex.text, wf);
    if (!found.found || !found.form) continue;
    const asian = !spaced(w.lang);
    // in zh/ja the blank is picked from other lemmas, so only whole-lemma matches make a fair question
    if (asian && found.form !== w.lemma && found.form !== w.traditional) continue;
    const re = asian ? new RegExp(esc(found.form), 'u') : new RegExp(`(?<![\\p{L}\\p{N}])${esc(found.form)}(?![\\p{L}\\p{N}])`, 'iu');
    const m = re.exec(ex.text);
    if (!m) continue;
    const before = ex.text.slice(0, m.index);
    const after = ex.text.slice(m.index + m[0].length);
    const answer = m[0];
    let options: string[] | null = null;
    if (asian) {
      const dis = pickDistractors(ctx.pool, new Set([w.id]), 3, rng, (p) => p.pos === w.pos && p.lemma !== answer && !ex.text.includes(p.lemma));
      if (dis.length < 2) continue;
      options = shuffle([answer, ...dis.map((d) => d.lemma)], rng);
    }
    return {
      n: 0, kind: 'gap', direction: null, vocabId: w.id, srs: null,
      view: { before, after, translation: exampleText(ex, ctx.tl), options, hint: w.lemma, pos: w.pos, lang: w.lang },
      key: { answer, alts: asian ? [] : [] },
    };
  }
  return null;
}

// --- sentence building -------------------------------------------------------------------------------------------------
export function tokenizeSentence(lang: LangCode, text: string, lexicon: Set<string>): string[] {
  const clean = text.normalize('NFC').trim();
  if (spaced(lang)) return clean.split(/\s+/).filter(Boolean);
  // zh/ja: greedy longest match against known vocabulary; unknown Han characters and kana stay single; punctuation joins the previous tile
  const chars = [...clean];
  const out: string[] = [];
  const punct = /^[\p{P}\p{S}\s]$/u;
  for (let i = 0; i < chars.length;) {
    if (punct.test(chars[i])) {
      if (out.length && !/^\s$/u.test(chars[i])) out[out.length - 1] += chars[i];
      i++;
      continue;
    }
    let len = 0;
    for (let l = Math.min(4, chars.length - i); l >= 2; l--) {
      if (lexicon.has(chars.slice(i, i + l).join(''))) { len = l; break; }
    }
    len ||= 1;
    out.push(chars.slice(i, i + len).join(''));
    i += len;
  }
  return out;
}

function build(c: Cand, ctx: GenCtx, lexicon: Set<string>): ServerItem | null {
  const w = c.word;
  const rng = seededRng(`${ctx.seed}:build:${w.id}`);
  for (const ex of w.examples) {
    const tokens = tokenizeSentence(w.lang, ex.text, lexicon);
    if (tokens.length < 3 || tokens.length > 14) continue;
    const tiles = tokens.map((text, i) => ({ id: `t${i}`, text }));
    let order = shuffle(tiles, rng);
    for (let tries = 0; tries < 4 && order.every((t, i) => t.id === tiles[i].id); tries++) order = shuffle(tiles, rng);
    // opaque tile ids: positions in the shuffled array, so the id never reveals the correct place
    const view = order.map((t, i) => ({ id: `p${i}`, text: t.text }));
    const sol = order.map((t, i) => ({ id: `p${i}`, orig: t.id }));
    return {
      n: 0, kind: 'build', direction: null, vocabId: w.id, srs: null,
      view: { tiles: view, translation: exampleText(ex, ctx.tl), pinyin: null, spaced: spaced(w.lang), lang: w.lang },
      key: { tokens, tileText: Object.fromEntries(sol.map((s) => [s.id, order.find((o) => o.id === s.orig)!.text])) },
    };
  }
  return null;
}

// --- Mandarin: tones and characters --------------------------------------------------------------------------------------
function tones(c: Cand): ServerItem | null {
  const w = c.word;
  if (w.lang !== 'zh' || !w.reading || ![...w.lemma].every(hasHan)) return null;
  const syl = splitPinyin(w.reading);
  if (!syl || syl.length !== [...w.lemma].length || syl.length > 4) return null;
  return {
    n: 0, kind: 'tones', direction: null, vocabId: w.id, srs: null,
    view: { text: w.lemma, syllables: syl.map(tonelessPinyin), lang: 'zh' },
    key: { tones: syl.map(syllableTone) },
  };
}

function characters(c: Cand, ctx: GenCtx): ServerItem | null {
  const w = c.word;
  if (w.lang !== 'zh' || !w.reading || ![...w.lemma].every(hasHan)) return null;
  const rng = seededRng(`${ctx.seed}:chr:${w.id}`);
  const base = tonelessPinyin(w.reading);
  const dis = pickDistractors(ctx.pool.filter((p) => p.reading && tonelessPinyin(p.reading) === base && p.lemma !== w.lemma && hasHan(p.lemma)), new Set([w.id]), 3, rng,
    (p) => [...p.lemma].length === [...w.lemma].length);
  if (dis.length < 2) return null;
  return {
    n: 0, kind: 'characters', direction: 'pinyin_hanzi', vocabId: w.id, srs: 'pinyin_hanzi',
    view: { pinyin: w.reading, gloss: glossText(w, ctx.tl, 2), pos: w.pos, options: shuffle([w.lemma, ...dis.map((d) => d.lemma)], rng), lang: 'zh' },
    key: { answer: w.lemma, alt: w.traditional },
  };
}

// --- listening / dictation (speech synthesis happens in the browser) ---------------------------------------------------------
function listen(c: Cand, ctx: GenCtx): ServerItem | null {
  const w = c.word;
  const rng = seededRng(`${ctx.seed}:listen:${w.id}`);
  const mine = glossText(w, ctx.tl, 2);
  if (!mine) return null;
  const dis = pickDistractors(ctx.pool.filter((p) => glossText(p, ctx.tl, 2) && firstGloss(p, ctx.tl) !== firstGloss(w, ctx.tl)), new Set([w.id]), 3, rng, (p) => p.pos === w.pos);
  if (dis.length < 2) return null;
  return {
    n: 0, kind: 'listen', direction: 'target_meaning', vocabId: w.id, srs: 'target_meaning',
    view: { speak: w.lemma, options: shuffle([mine, ...dis.map((d) => glossText(d, ctx.tl, 2))], rng), lang: w.lang },
    key: { answer: mine },
  };
}
function dictation(c: Cand): ServerItem {
  const w = c.word;
  return { n: 0, kind: 'dictation', direction: 'meaning_target', vocabId: w.id, srs: null, view: { speak: w.lemma, lang: w.lang, pos: w.pos }, key: {} };
}

// --- match -----------------------------------------------------------------------------------------------------------------
function matchGroups(cands: Cand[], ctx: GenCtx): { items: ServerItem[]; skipped: number } {
  const seen = new Set<string>();
  const ok: Cand[] = [];
  let skipped = 0;
  for (const c of cands) {
    const g = firstGloss(c.word, ctx.tl);
    if (!g || seen.has(g)) { skipped++; continue; }
    seen.add(g);
    ok.push(c);
  }
  if (ok.length < 3) return { items: [], skipped: skipped + ok.length };
  const groups = Math.ceil(ok.length / 5);
  const per = Math.ceil(ok.length / groups);
  const items: ServerItem[] = [];
  for (let g = 0; g < groups; g++) {
    const part = ok.slice(g * per, (g + 1) * per);
    if (part.length < 3) { skipped += part.length; continue; }
    const rng = seededRng(`${ctx.seed}:match:${g}`);
    const right = shuffle(part.map((c, i) => ({ i, text: glossText(c.word, ctx.tl, 2) })), rng);
    items.push({
      n: 0, kind: 'match', direction: 'target_meaning', vocabId: part[0].word.id, srs: 'target_meaning',
      view: {
        left: part.map((c, i) => ({ id: `l${i}`, text: c.word.lemma, sub: c.word.lang === 'zh' || c.word.lang === 'ja' ? c.word.reading : null })),
        right: right.map((r, j) => ({ id: `r${j}`, text: r.text })),
      },
      key: { pairs: Object.fromEntries(part.map((_, i) => [`l${i}`, `r${right.findIndex((r) => r.i === i)}`])), vocab: Object.fromEntries(part.map((c, i) => [`l${i}`, c.word.id])) },
    });
  }
  return { items, skipped };
}

// --- orchestration ---------------------------------------------------------------------------------------------------------
const MIXED: Kind[] = ['translate', 'gap', 'build', 'characters', 'tones'];
const SINGLE: Partial<Record<Mode, Kind>> = {
  flashcards: 'flashcard', review: 'flashcard', translate: 'translate', gap: 'gap', build: 'build', tones: 'tones', characters: 'characters', listening: 'listen', dictation: 'dictation',
};

/** Words the mode can work with at all (so the UI can disable e.g. "Tonträning" for French). */
export function modeSupports(mode: Mode, lang: LangCode): boolean {
  if (mode === 'tones' || mode === 'characters') return lang === 'zh';
  return true;
}

export function buildItems(mode: Mode, cands: Cand[], size: number, ctx: GenCtx): { items: ServerItem[]; skipped: number } {
  let out: { items: ServerItem[]; skipped: number };
  if (mode === 'match') {
    out = matchGroups(cands.slice(0, size), ctx);
  } else {
    const lexicon = new Set(ctx.pool.map((p) => p.lemma));
    for (const c of cands) lexicon.add(c.word.lemma);
    const items: ServerItem[] = [];
    let skipped = 0;
    const single = SINGLE[mode];
    for (const c of cands) {
      if (items.length >= size) break;
      const order: Kind[] = single ? [single] : MIXED.slice(items.length % MIXED.length).concat(MIXED.slice(0, items.length % MIXED.length));
      let it: ServerItem | null = null;
      for (const k of order) {
        it = k === 'flashcard' ? flashcard(c, ctx) : k === 'translate' ? translate(c, ctx) : k === 'gap' ? gap(c, ctx) : k === 'build' ? build(c, ctx, lexicon)
          : k === 'tones' ? tones(c) : k === 'characters' ? characters(c, ctx) : k === 'listen' ? listen(c, ctx) : dictation(c);
        if (it) break;
      }
      if (it) items.push(it);
      else skipped++;
    }
    out = { items, skipped };
  }
  out.items.forEach((it, i) => (it.n = i));
  return out;
}

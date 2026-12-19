// Practice exercise generators: pure, seeded, no I/O. The server runs them, stores the full items (with answers) in
// practice_sessions.items and sends clients only `clientItem(item)`, so answers never leave the server before answering.
import type { LangCode, TranslationLang } from './languages.ts';
import { seededRng, shuffle } from './rng.ts';
import { findWordInSentence } from './text.ts';
import { splitPinyin, syllableTone, tonelessPinyin } from './answer-check.ts';
import type { Direction } from './srs.ts';
import type { GrammarInfo } from './grammar.ts';

export type Kind = 'flashcard' | 'match' | 'translate' | 'gap' | 'build' | 'tones' | 'characters' | 'listen' | 'dictation' | 'grammar';
/** The five generic grammar exercises (one implementation for every language; data comes from getGrammar()). */
export type GrammarTask = 'article' | 'gender' | 'conjugation' | 'plural' | 'agreement';
export const GRAMMAR_TASKS: readonly GrammarTask[] = ['article', 'gender', 'conjugation', 'plural', 'agreement'];
export type Mode = 'flashcards' | 'review' | 'match' | 'translate' | 'gap' | 'build' | 'tones' | 'characters' | 'listening' | 'dictation' | 'timed' | 'mixed' | GrammarTask;
export const MODES: readonly Mode[] = ['flashcards', 'review', 'match', 'translate', 'gap', 'build', 'tones', 'characters', 'listening', 'dictation', 'timed', 'mixed', ...GRAMMAR_TASKS];
export type Source = 'today' | 'studied' | 'difficult' | 'favorites' | 'known' | 'level' | 'pos' | 'collection' | 'due' | 'words' | 'recent' | 'mistakes';
export const SOURCES: readonly Source[] = ['today', 'studied', 'difficult', 'favorites', 'known', 'level', 'pos', 'collection', 'due', 'words', 'recent', 'mistakes'];
export const isGrammarMode = (m: Mode): m is GrammarTask => (GRAMMAR_TASKS as readonly string[]).includes(m);
export const SIZES = [5, 10, 20, 30] as const;

export interface PExample { text: string; translations?: Record<string, string>; translation?: string | null; pinyin?: string; ruby?: [string, string | null][] }
/** What the generators need to know about a word (built from vocabOut(row, true)). */
export interface PWord {
  id: string; lang: LangCode; lemma: string; reading: string | null; traditional: string | null; pos: string; level: string;
  forms: string[]; glosses: Partial<Record<TranslationLang, string[]>>; examples: PExample[];
  /** raw `vocabulary.grammar` JSON; only read through ctx.grammarOf */
  grammar?: unknown;
  /** curated senses (vocabulary.senses), for meaning evaluation */
  senses?: { pos: string; en: string[]; sv?: string[] }[] | null;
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

/** Values seen across the whole language, so multiple-choice options are real ones (never hardcoded per language). */
export interface GrammarFacts { genders: string[]; articles: string[] }
export interface GenCtx {
  tl: TranslationLang; seed: string; pool: PoolWord[];
  /** normalised grammar of a word (shared/grammar.ts getGrammar); injected so this file stays pure */
  grammarOf?: (w: PWord) => GrammarInfo;
  facts?: GrammarFacts;
}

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

const gapHint = (answer: string, lemma: string) => (answer.toLowerCase() === lemma.toLowerCase()
  ? { hint: `${[...answer][0]}…`, hintKind: 'first' as const }
  : { hint: lemma, hintKind: 'base' as const });
/** Distinct options by text, and none that is also a valid translation of the asked word (two right answers). */
const distinctBy = <T,>(xs: T[], key: (x: T) => string) => xs.filter((x, i) => xs.findIndex((y) => key(y) === key(x)) === i);
const glossSet = (w: Pick<PWord, 'glosses'>, tl: TranslationLang) => new Set(glossList(w, tl).flatMap((g) => g.toLowerCase().split(/[;,]/)).map((g) => g.trim().replace(/^(to|att) /, '')).filter(Boolean));
const overlaps = (a: Set<string>, b: Set<string>) => [...a].some((x) => b.has(x));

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
      const dis = distinctBy(pickDistractors(ctx.pool.filter((p) => p.lemma !== answer && p.lemma !== w.traditional), new Set([w.id]), 6, rng, (p) => p.pos === w.pos && !ex.text.includes(p.lemma)), (p) => p.lemma).slice(0, 3);
      if (dis.length < 2) continue;
      options = shuffle([answer, ...dis.map((d) => d.lemma)], rng);
    }
    return {
      n: 0, kind: 'gap', direction: null, vocabId: w.id, srs: null,
      // the hint must not give the answer away: the base form only when the blank holds another form, else the first letter
      view: { before, after, translation: exampleText(ex, ctx.tl), options, ...gapHint(answer, w.lemma), pos: w.pos, lang: w.lang },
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
  const dis = distinctBy(pickDistractors(ctx.pool.filter((p) => p.reading && tonelessPinyin(p.reading) === base && p.lemma !== w.lemma && p.lemma !== w.traditional && hasHan(p.lemma)), new Set([w.id]), 6, rng,
    (p) => [...p.lemma].length === [...w.lemma].length), (p) => p.lemma).slice(0, 3);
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
  const own = glossSet(w, ctx.tl);
  // no distractor that is also a meaning of the spoken word, and no two options with the same text
  const dis = distinctBy(pickDistractors(ctx.pool.filter((p) => p.lemma !== w.lemma && glossText(p, ctx.tl, 2) && glossText(p, ctx.tl, 2) !== mine && !overlaps(glossSet(p, ctx.tl), own)), new Set([w.id]), 6, rng, (p) => p.pos === w.pos), (p) => glossText(p, ctx.tl, 2)).slice(0, 3);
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
  const sets: Set<string>[] = [];
  for (const c of cands) {
    const g = firstGloss(c.word, ctx.tl);
    const gs = glossSet(c.word, ctx.tl);
    // two words sharing a meaning (big / large) would make two pairings right: keep only the first
    if (!g || seen.has(g) || sets.some((x) => overlaps(x, gs)) || ok.some((o) => o.word.lemma === c.word.lemma)) { skipped++; continue; }
    seen.add(g);
    sets.push(gs);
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


// --- generic grammar exercises ----------------------------------------------------------------------------------------------
type Person = { label: { en: string; sv: string } };
const PERSON_LABELS: Person[] = [
  { label: { en: '1st person singular', sv: '1:a person singular' } }, { label: { en: '2nd person singular', sv: '2:a person singular' } },
  { label: { en: '3rd person singular', sv: '3:e person singular' } }, { label: { en: '1st person plural', sv: '1:a person plural' } },
  { label: { en: '2nd person plural', sv: '2:a person plural' } }, { label: { en: '3rd person plural', sv: '3:e person plural' } },
];
const AGREEMENT_FORMS = ['ms', 'fs', 'mp', 'fp'] as const;
const elided = (a: string) => /['’]$/.test(a);

/** The article to ask for: indefinite when known (un/una/en/ett), else the definite one unless it is elided (l'). */
export function articleOf(g: GrammarInfo): string | null {
  const a = g.article?.indef || g.sv?.article || (g.article?.def && !elided(g.article.def) ? g.article.def : '');
  return a ? a : null;
}
const goodGender = (g: GrammarInfo) => (g.gender && g.gender !== 'mf' ? g.gender : null);
function pluralOf(g: GrammarInfo, lemma: string): string | null {
  const p = (g.plural ?? g.sv?.plural ?? '').trim();
  return p && p.toLowerCase() !== lemma.toLowerCase() ? p : null;
}
function conjugationOf(g: GrammarInfo): [string, string[]][] {
  return Object.entries(g.verb?.tenses ?? {}).filter(([, f]) => Array.isArray(f) && f.length === 6 && f.every((x) => typeof x === 'string' && x.trim() !== ''));
}
function agreementOf(g: GrammarInfo): Record<(typeof AGREEMENT_FORMS)[number], string> | null {
  const a = g.adj;
  if (!a || AGREEMENT_FORMS.some((k) => !a[k]?.trim())) return null;
  return new Set(AGREEMENT_FORMS.map((k) => a[k])).size >= 2 ? a : null;
}

/** Can this word make a question of this kind? Used for exposure (counts) and for candidate selection. */
export function grammarEligible(task: GrammarTask, w: Pick<PWord, 'pos' | 'lemma'>, g: GrammarInfo): boolean {
  switch (task) {
    case 'article': return w.pos === 'noun' && articleOf(g) !== null;
    case 'gender': return w.pos === 'noun' && goodGender(g) !== null;
    case 'plural': return w.pos === 'noun' && pluralOf(g, w.lemma) !== null;
    case 'conjugation': return w.pos === 'verb' && conjugationOf(g).length > 0;
    case 'agreement': return w.pos === 'adjective' && agreementOf(g) !== null;
  }
}
/** Minimum number of eligible words before the category is shown at all. */
export const GRAMMAR_MIN_WORDS = 8;

export function grammarFacts(words: { pos: string; lemma: string; grammar: GrammarInfo }[]): GrammarFacts {
  const genders = new Set<string>();
  const articles = new Set<string>();
  for (const w of words) {
    if (w.pos !== 'noun') continue;
    const gd = goodGender(w.grammar);
    if (gd) genders.add(gd);
    const a = articleOf(w.grammar);
    if (a) articles.add(a);
  }
  return { genders: [...genders].sort(), articles: [...articles].sort() };
}

function grammarItem(c: Cand, ctx: GenCtx, task: GrammarTask): ServerItem | null {
  const w = c.word;
  if (!ctx.grammarOf) return null;
  const g = ctx.grammarOf(w);
  if (!grammarEligible(task, w, g)) return null;
  const rng = seededRng(`${ctx.seed}:grammar:${task}:${w.id}`);
  const gloss = glossText(w, ctx.tl, 2);
  const base = { n: 0, kind: 'grammar' as const, direction: null, vocabId: w.id, srs: null };
  const view = { task, lang: w.lang, lemma: w.lemma, pos: w.pos, gloss };
  switch (task) {
    case 'article': {
      const answer = articleOf(g)!;
      const options = ctx.facts?.articles ?? [];
      if (options.length < 2 || !options.includes(answer)) return null;
      return { ...base, view: { ...view, options: shuffle(options, rng) }, key: { answer, choice: true } };
    }
    case 'gender': {
      const answer = goodGender(g)!;
      const options = ctx.facts?.genders ?? [];
      if (options.length < 2 || !options.includes(answer)) return null;
      return { ...base, view: { ...view, options: options.slice() }, key: { answer, choice: true } };
    }
    case 'plural': {
      const plural = pluralOf(g, w.lemma)!;
      const toPlural = rng() < 0.5;
      return { ...base, view: { ...view, from: toPlural ? 'sg' : 'pl', shown: toPlural ? w.lemma : plural, options: null }, key: { answer: toPlural ? plural : w.lemma, alts: [] } };
    }
    case 'conjugation': {
      const tenses = conjugationOf(g);
      const [tense, forms] = tenses[Math.floor(rng() * tenses.length)];
      const person = Math.floor(rng() * 6);
      const label = g.verb?.tenseLabels?.[tense] ?? { en: tense, sv: tense };
      const pronoun = g.verb?.pronouns?.[person] ?? null;
      return { ...base, view: { ...view, tense: label, person, personLabel: PERSON_LABELS[person].label, pronoun, options: null }, key: { answer: forms[person], alts: [] } };
    }
    case 'agreement': {
      const a = agreementOf(g)!;
      const target = AGREEMENT_FORMS.filter((k) => a[k] !== a.ms)[Math.floor(rng() * AGREEMENT_FORMS.filter((k) => a[k] !== a.ms).length)] ?? 'fs';
      return { ...base, view: { ...view, target, shown: a.ms, options: null }, key: { answer: a[target], alts: [] } };
    }
  }
}

// --- orchestration ---------------------------------------------------------------------------------------------------------
const MIXED: Kind[] = ['translate', 'gap', 'build', 'characters', 'tones'];
const SINGLE: Partial<Record<Mode, Kind>> = {
  flashcards: 'flashcard', review: 'flashcard', translate: 'translate', gap: 'gap', build: 'build', tones: 'tones', characters: 'characters', listening: 'listen', dictation: 'dictation',
  article: 'grammar', gender: 'grammar', conjugation: 'grammar', plural: 'grammar', agreement: 'grammar',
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
        it = k === 'grammar' ? grammarItem(c, ctx, mode as GrammarTask) : k === 'flashcard' ? flashcard(c, ctx) : k === 'translate' ? translate(c, ctx) : k === 'gap' ? gap(c, ctx) : k === 'build' ? build(c, ctx, lexicon)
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

// --- recommendation (practice home) ---------------------------------------------------------------------------------------
export interface RecInput {
  /** cards whose review is due now */ due: number;
  /** words answered wrong in the last week and not answered right since */ mistakes: number;
  /** words with lapses or repeated wrong answers */ difficult: number;
  /** words first met in the last few days */ recent: number;
  /** words the user has met in total */ studied: number;
  goal: { dailyCards: number; doneToday: number };
}
export type RecKind = 'due' | 'mistakes' | 'difficult' | 'recent' | 'goal' | 'start' | 'keep';
export interface Recommendation {
  kind: RecKind; mode: Mode; source: Source; size: number;
  /** how many words/cards the session is built from */ count: number;
  /** rough duration in minutes (about 20 seconds a card) */ minutes: number;
  /** mistake review: grades nothing in the spaced-repetition schedule and gives no XP */ replay: boolean;
}
const rec = (kind: RecKind, mode: Mode, source: Source, count: number, size: number, replay = false): Recommendation =>
  ({ kind, mode, source, size, count, minutes: Math.max(1, Math.round((size * 20) / 60)), replay });

/**
 * One concrete session from real data, in priority order: scheduled reviews, recent mistakes, difficult words, recently met
 * words, what is left of today's goal. Pure and deterministic: no clock, no randomness.
 */
export function recommend(i: RecInput): Recommendation {
  const left = Math.max(0, i.goal.dailyCards - i.goal.doneToday);
  if (i.due > 0) return rec('due', 'review', 'due', i.due, Math.min(20, i.due));
  if (i.mistakes > 0) return rec('mistakes', 'flashcards', 'mistakes', i.mistakes, Math.min(10, i.mistakes), true);
  if (i.difficult >= 3) return rec('difficult', 'flashcards', 'difficult', i.difficult, Math.min(10, i.difficult));
  if (i.recent >= 3) return rec('recent', 'flashcards', 'recent', i.recent, Math.min(10, i.recent));
  if (i.studied > 0 && left > 0) return rec('goal', 'flashcards', 'studied', i.studied, Math.min(10, Math.max(5, left), Math.max(1, i.studied)));
  if (i.studied > 0) return rec('keep', 'mixed', 'studied', i.studied, Math.min(10, i.studied));
  return rec('start', 'flashcards', 'level', 0, 5);
}

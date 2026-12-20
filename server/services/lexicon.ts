// Personal dictionary data for one word: senses, memory aids, the user's private note, favourite, scheduling,
// history, mistakes, related and similar words. See docs/ITERATION3_CONTRACTS.md (GET /api/lexicon/:id).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { all, get, run, db, json, now, type Q } from '../db.ts';
import { dayInTz } from '../../shared/dates.ts';
import { bad, notFound } from '../http.ts';
import { isLang, type LangCode } from '../../shared/languages.ts';
import { normalizePinyin, tonelessPinyin, toHiragana } from '../../shared/answer-check.ts';
import { vocabOut, type VocabRow } from './words.ts';
import { cachedVocab, resetVocabCache } from './vocab-cache.ts';
import { buildIndex, displaySenses, normalizeSenses, primaryFirst, segment, senseGloss, type Token, type WordIndex } from './lexicon-text.ts';

export type { Sense } from './lexicon-text.ts';

/** Today's not-yet-attempted daily words: their meanings must not leak (dictionary, lexicon, related lists). */
export async function openWordIds(user: { id: string; timezone: string }, q: Q = db()) {
  return new Set((await all<{ vocab_id: string }>(q, `SELECT dw.vocab_id FROM daily_words dw JOIN daily_assignments da ON da.id = dw.assignment_id
                                                       WHERE da.user_id = ? AND da.day = ? AND dw.status = 'new'`, [user.id, dayInTz(user.timezone)])).map((r) => r.vocab_id));
}

/** True when the meaning of `vocabId` must stay hidden from this user right now. */
export async function isPending(user: { id: string; timezone: string }, vocabId: string, q: Q = db()) {
  if (!(await openWordIds(user, q)).has(vocabId)) return false;
  const known = await get<{ known: number }>(q, 'SELECT known FROM user_vocab WHERE user_id = ? AND vocab_id = ?', [user.id, vocabId]);
  return !known?.known;
}

type AidRow = { id: string; kind: string; verified: number; content: string; source: string | null };
const aidOut = (r: AidRow, saved: Set<string>) => {
  const c = json<{ sv: string; en: string; parts?: unknown[]; example?: unknown }>(r.content, { sv: '', en: '' });
  return { id: r.id, kind: r.kind, verified: Boolean(r.verified), sv: c.sv, en: c.en, parts: c.parts ?? [], example: c.example ?? null, source: r.source, saved: saved.has(r.id) };
};

const CJK = /[\u3400-\u9fff\uf900-\ufaff]/u;
/** Comparable pronunciation key: marked pinyin without spaces (zh) or hiragana (ja). */
const soundKey = (lang: string, s: string | null) => (!s ? '' : lang === 'zh' ? normalizePinyin(s) : toHiragana(s));
const gloss = (translations: string, tl: string) => {
  const t = json<Record<string, string[]>>(translations, {});
  return (t[tl]?.length ? t[tl] : t.en ?? []).slice(0, 2);
};
function editDistance1(a: string, b: string) {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, diff = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) (i++, j++);
    else {
      if (++diff > 1) return false;
      if (a.length > b.length) i++;
      else if (b.length > a.length) j++;
      else (i++, j++);
    }
  }
  return diff + (a.length - i) + (b.length - j) <= 1;
}

export async function lexiconEntry(user: { id: string; timezone: string; translation_lang?: string | null }, vocabId: string) {
  const q = db();
  const v = await get<VocabRow & { senses: string | null }>(q, 'SELECT * FROM vocabulary WHERE id = ?', [vocabId]);
  if (!v) throw notFound();
  const tl = user.translation_lang ?? 'en';
  // Independent reads run concurrently: on a remote database each one is a network round trip.
  const [open, pending, noteRow, favRow] = await Promise.all([
    openWordIds(user, q),
    isPending(user, vocabId, q),
    get<{ note: string; mnemonic: string; updated_at: string }>(q, 'SELECT note, mnemonic, updated_at FROM word_notes WHERE user_id = ? AND vocab_id = ?', [user.id, vocabId]),
    get(q, 'SELECT 1 AS x FROM word_favorites WHERE user_id = ? AND vocab_id = ?', [user.id, vocabId]),
  ]);
  const favorite = Boolean(favRow);
  const base = { id: v.id, lang: v.lang, lemma: v.lemma, reading: v.reading, pos: v.pos, level: v.level, levelSource: v.level_source, pending, favorite, note: noteRow ? { note: noteRow.note, mnemonic: noteRow.mnemonic, updatedAt: noteRow.updated_at } : null };
  if (pending)
    // The user's own note and favourite are theirs; everything that teaches the meaning waits until they've tried the word.
    return { ...base, word: null, known: false, inDictionary: false, sources: [], senses: null, displaySenses: [], memoryAids: [], savedAids: [], srs: [], nextReview: null, history: [], mistakes: [], related: [], similar: [], groups: emptyGroups(), personalExamples: [] };

  const [savedRows, aidRows, srs, daily, practice, reviews, seenRows, poolRows] = await Promise.all([
    all<{ aid_id: string }>(q, 'SELECT aid_id FROM saved_memory_aids WHERE user_id = ?', [user.id]),
    all<AidRow>(q, 'SELECT id, kind, verified, content, source FROM memory_aids WHERE vocab_id = ? ORDER BY sort, id', [vocabId]),
    all<{ direction: string; due: string; state: number; reps: number; lapses: number; last_review: string | null; suspended: number }>(
      q, 'SELECT direction, due, state, reps, lapses, last_review, suspended FROM srs_cards WHERE user_id = ? AND vocab_id = ? ORDER BY due', [user.id, vocabId]),
    all<{ verdict: string; answer: string; created_at: string }>(q,
      'SELECT verdict, answer, created_at FROM word_attempts WHERE user_id = ? AND vocab_id = ? ORDER BY created_at DESC LIMIT 30', [user.id, vocabId]),
    all<{ exercise: string; answer: string; expected: string; correct: number; created_at: string }>(q,
      'SELECT exercise, answer, expected, correct, created_at FROM practice_answers WHERE user_id = ? AND vocab_id = ? ORDER BY created_at DESC LIMIT 30', [user.id, vocabId]),
    all<{ grade: number; direction: string; reviewed_at: string }>(q,
      'SELECT grade, direction, reviewed_at FROM srs_reviews WHERE user_id = ? AND vocab_id = ? ORDER BY reviewed_at DESC LIMIT 30', [user.id, vocabId]),
    all<{ vocab_id: string }>(q, 'SELECT vocab_id FROM user_vocab WHERE user_id = ? AND vocab_id LIKE ?', [user.id, `${v.lang}:%`]),
    cachedVocab(`lexicon-pool:${v.lang}`, () => all<{ id: string; lemma: string; reading: string | null; translations: string; freq_rank: number | null; pos: string }>(q,
      'SELECT id, lemma, reading, translations, freq_rank, pos FROM vocabulary WHERE lang = ? ORDER BY freq_rank IS NULL, freq_rank', [v.lang])),
  ]);
  const saved = new Set(savedRows.map((r) => r.aid_id));
  const aids = aidRows.map((r) => aidOut(r, saved));
  const history = [
    ...daily.map((d) => ({ at: d.created_at, source: 'daily' as const, kind: d.verdict, correct: d.verdict === 'revealed' ? null : d.verdict === 'correct' })),
    ...practice.map((p) => ({ at: p.created_at, source: 'practice' as const, kind: p.exercise, correct: Boolean(p.correct) })),
    ...reviews.map((r) => ({ at: r.reviewed_at, source: 'flashcard' as const, kind: r.direction, correct: r.grade > 1, grade: r.grade })),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 30);
  const mistakes = [
    ...daily.filter((d) => d.verdict === 'incorrect').map((d) => ({ at: d.created_at, source: 'daily' as const, answer: d.answer, expected: null as string | null, exercise: null as string | null })),
    ...practice.filter((p) => !p.correct).map((p) => ({ at: p.created_at, source: 'practice' as const, answer: p.answer, expected: p.expected, exercise: p.exercise })),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 10);

  // Related and similar words: same language, never today's open words (their meanings would leak through the gloss).
  const lemmaChars = [...new Set([...v.lemma].filter((ch) => CJK.test(ch)))];
  const seen = new Set(seenRows.map((r) => r.vocab_id));
  const pool = poolRows.filter((r) => r.id !== v.id);
  const card = (r: (typeof pool)[number], reason: string) => ({ id: r.id, lemma: r.lemma, reading: r.reading, pos: r.pos, gloss: gloss(r.translations, tl), seen: seen.has(r.id), reason });
  const usable = pool.filter((r) => !open.has(r.id) && r.lemma !== v.lemma);
  const related: ReturnType<typeof card>[] = [];
  if (lemmaChars.length) for (const r of usable) { if (related.length >= 8) break; if (lemmaChars.some((ch) => r.lemma.includes(ch))) related.push(card(r, 'character')); }
  const firstEn = (json<Record<string, string[]>>(v.translations, {}).en ?? [])[0]?.toLowerCase();
  if (firstEn) for (const r of usable) {
    if (related.length >= 10) break;
    if (!related.some((x) => x.id === r.id) && (json<Record<string, string[]>>(r.translations, {}).en ?? [])[0]?.toLowerCase() === firstEn) related.push(card(r, 'meaning'));
  }
  const similar: ReturnType<typeof card>[] = [];
  if (v.lang === 'zh' || v.lang === 'ja') {
    // Pronunciation: identical reading (same syllables AND same tones) is 'homophone'; same syllables with different tones
    // is 'tone' (Mandarin only). Numbered and accented pinyin are normalised first, so tā = ta1 and lǚ = lv3.
    const exact = soundKey(v.lang, v.reading);
    const loose = v.lang === 'zh' ? tonelessPinyin(v.reading ?? '') : exact;
    if (exact) {
      const same = usable.filter((r) => soundKey(v.lang, r.reading) === exact).slice(0, 5).map((r) => card(r, 'homophone'));
      const tone = v.lang === 'zh' ? usable.filter((r) => r.reading && soundKey('zh', r.reading) !== exact && tonelessPinyin(r.reading) === loose).slice(0, 4).map((r) => card(r, 'tone')) : [];
      similar.push(...same, ...tone);
    }
    // Shape: words whose character shares a written component listed in a memory aid (hand-checked decompositions).
    const parts = new Set(aids.flatMap((a) => (a.kind === 'components' ? (a.parts as { part: string }[]) : []).map((p) => p.part)).filter((p) => CJK.test(p) || /[\u2e80-\u2fdf]/u.test(p)));
    if (parts.size) {
      const others = await all<{ vocab_id: string; content: string }>(q, "SELECT vocab_id, content FROM memory_aids WHERE lang = ? AND kind = 'components' AND vocab_id <> ?", [v.lang, v.id]);
      const shapeIds = new Set(others.filter((o) => (json<{ parts?: { part: string }[] }>(o.content, {}).parts ?? []).some((p) => parts.has(p.part))).map((o) => o.vocab_id));
      for (const r of usable) { if (similar.length >= 10) break; if (shapeIds.has(r.id) && !similar.some((x) => x.id === r.id)) similar.push(card(r, 'shape')); }
    }
  } else {
    const l = v.lemma.toLowerCase();
    for (const r of usable) { if (similar.length >= 6) break; if (l.length >= 3 && editDistance1(l, r.lemma.toLowerCase())) similar.push(card(r, 'spelling')); }
  }

  const groups = await relationGroups(q, v, usable, card, similar, lemmaChars, related);

  const [personalExamples, uv, sources] = await Promise.all([
    all<{ id: string; text: string; intended_translation: string; day: string }>(q,
      'SELECT id, text, intended_translation, day FROM sentences WHERE author_id = ? AND vocab_id = ? ORDER BY day DESC', [user.id, vocabId]),
    get<{ known: number }>(q, 'SELECT known FROM user_vocab WHERE user_id = ? AND vocab_id = ?', [user.id, vocabId]),
    all<{ id: string; name: string; url: string; license: string }>(q, 'SELECT id, name, url, license FROM vocab_sources WHERE id IN (SELECT value FROM json_each(?))', [v.sources]),
  ]);
  const curated = v.senses ? primaryFirst(normalizeSenses(json<unknown>(v.senses, null), v.pos), v.pos) : [];
  const due = srs.filter((s) => !s.suspended).map((s) => s.due).sort()[0] ?? null;
  return {
    ...base,
    word: vocabOut(v, true), known: Boolean(uv?.known), inDictionary: Boolean(uv), sources,
    senses: curated.length ? curated : null,
    // always at least one sense (built from word class + translations when nothing is curated)
    displaySenses: displaySenses(v.senses ? json<unknown>(v.senses, null) : null, v.pos, json<Record<string, string[]>>(v.translations, {})),
    nextReview: due,
    memoryAids: aids,
    savedAids: aids.filter((a) => a.saved).map((a) => a.id),
    srs: srs.map((s) => ({ direction: s.direction, due: s.due, state: s.state, reps: s.reps, lapses: s.lapses, lastReview: s.last_review, suspended: Boolean(s.suspended) })),
    history, mistakes, related, similar, groups,
    personalExamples: personalExamples.map((s) => ({ id: s.id, text: s.text, translation: s.intended_translation, day: s.day })),
  };
}

export interface RelCard { id: string; lemma: string; reading: string | null; pos: string; gloss: string[]; seen: boolean; reason: string }
export interface RelationGroups {
  semantic: RelCard[]; synonyms: RelCard[]; antonyms: RelCard[]; confused: RelCard[];
  /** words that merely contain the same character(s): never presented as semantically related */
  sharedChars: { char: string; words: RelCard[] }[];
  sharedRoot: RelCard[];
}
const emptyGroups = (): RelationGroups => ({ semantic: [], synonyms: [], antonyms: [], confused: [], sharedChars: [], sharedRoot: [] });

// Hand-curated relations (data/memory/relations.json: { vocabId: { synonyms?, antonyms?, semantic?, confused? : vocabId[] } }).
// Pairs are written one way and applied both ways for synonyms/antonyms/confused.
let curatedRel: Record<string, Record<string, string[]>> | null = null;
function curated(): Record<string, Record<string, string[]>> {
  if (curatedRel) return curatedRel;
  const out: Record<string, Record<string, string[]>> = {};
  try {
    const file = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', 'data', 'memory', 'relations.json'), 'utf8')) as Record<string, Record<string, string[]>>;
    const sym = new Set(['synonyms', 'antonyms', 'confused']);
    for (const [id, rel] of Object.entries(file)) {
      if (id.startsWith('_')) continue;
      for (const [kind, ids] of Object.entries(rel)) {
        for (const other of ids) {
          ((out[id] ??= {})[kind] ??= []).push(other);
          if (sym.has(kind)) ((out[other] ??= {})[kind] ??= []).push(id);
        }
      }
    }
  } catch { /* optional file */ }
  return (curatedRel = out);
}
/** Test hook: forget the cached relation file. */
export const resetLexiconCaches = () => { curatedRel = null; indexes.clear(); resetVocabCache(); };

async function relationGroups(
  q: Q, v: VocabRow, usable: { id: string; lemma: string; reading: string | null; translations: string; freq_rank: number | null; pos: string }[],
  card: (r: { id: string; lemma: string; reading: string | null; translations: string; freq_rank: number | null; pos: string }, reason: string) => RelCard,
  similar: RelCard[], lemmaChars: string[], _related: RelCard[],
): Promise<RelationGroups> {
  const g = emptyGroups();
  const byId = new Map(usable.map((r) => [r.id, r]));
  const used = new Set<string>();
  const fromIds = (ids: string[] | undefined, reason: string, max = 8) => (ids ?? []).filter((i, n, a) => a.indexOf(i) === n && byId.has(i)).slice(0, max).map((i) => { used.add(i); return card(byId.get(i)!, reason); });
  const rel = curated()[v.id] ?? {};
  g.antonyms = fromIds(rel.antonyms, 'antonym');
  g.synonyms = fromIds(rel.synonyms, 'synonym');
  g.semantic = fromIds(rel.semantic, 'semantic');
  // same first English gloss AND same word class = same meaning, listed as synonyms (never as "shares a character").
  // The word class check keeps homographs apart: 会 "can" (verb) is not a synonym of 罐 "can" (noun, a tin).
  const firstEn = (json<Record<string, string[]>>(v.translations, {}).en ?? [])[0]?.toLowerCase();
  if (firstEn) for (const r of usable) {
    if (g.synonyms.length >= 8) break;
    if (!used.has(r.id) && r.pos === v.pos && (json<Record<string, string[]>>(r.translations, {}).en ?? [])[0]?.toLowerCase() === firstEn) { used.add(r.id); g.synonyms.push(card(r, 'meaning')); }
  }
  g.confused = [...fromIds(rel.confused?.filter((i) => !used.has(i)), 'confused'), ...similar.filter((s) => !used.has(s.id))].slice(0, 8);
  for (const c of g.confused) used.add(c.id);
  // "Andra ord med 会": shared characters, one group per character, most frequent first
  for (const ch of lemmaChars.slice(0, 3)) {
    const words = usable.filter((r) => r.lemma.includes(ch) && r.lemma !== v.lemma).slice(0, 8).map((r) => card(r, 'character'));
    if (words.length) g.sharedChars.push({ char: ch, words });
  }
  void q;
  return g;
}

async function requireVocab(vocabId: string) {
  if (!(await get(db(), 'SELECT 1 AS x FROM vocabulary WHERE id = ?', [vocabId]))) throw notFound();
}

/** Private note + own mnemonic. Both empty = delete. */
export async function saveNote(userId: string, vocabId: string, note: string, mnemonic: string) {
  await requireVocab(vocabId);
  if (!note.trim() && !mnemonic.trim()) {
    await run(db(), 'DELETE FROM word_notes WHERE user_id = ? AND vocab_id = ?', [userId, vocabId]);
    return null;
  }
  const at = now();
  await run(db(), `INSERT INTO word_notes (user_id, vocab_id, note, mnemonic, updated_at) VALUES (?, ?, ?, ?, ?)
                   ON CONFLICT(user_id, vocab_id) DO UPDATE SET note = excluded.note, mnemonic = excluded.mnemonic, updated_at = excluded.updated_at`,
    [userId, vocabId, note, mnemonic, at]);
  return { note, mnemonic, updatedAt: at };
}

export async function setFavorite(userId: string, vocabId: string, on: boolean) {
  await requireVocab(vocabId);
  if (on) await run(db(), 'INSERT OR IGNORE INTO word_favorites (user_id, vocab_id, created_at) VALUES (?, ?, ?)', [userId, vocabId, now()]);
  else await run(db(), 'DELETE FROM word_favorites WHERE user_id = ? AND vocab_id = ?', [userId, vocabId]);
}

export async function setAidSaved(userId: string, vocabId: string, aidId: string, on: boolean) {
  if (!(await get(db(), 'SELECT 1 AS x FROM memory_aids WHERE id = ? AND vocab_id = ?', [aidId, vocabId]))) throw notFound();
  if (on) await run(db(), 'INSERT OR IGNORE INTO saved_memory_aids (user_id, aid_id, created_at) VALUES (?, ?, ?)', [userId, aidId, now()]);
  else await run(db(), 'DELETE FROM saved_memory_aids WHERE user_id = ? AND aid_id = ?', [userId, aidId]);
}

// ---- Lookup and segmentation (clickable example sentences) --------------------------------------------------------

const indexes = new Map<LangCode, { at: number; count: number; index: WordIndex }>();
async function wordIndex(lang: LangCode): Promise<WordIndex> {
  const q = db();
  const cur = indexes.get(lang);
  if (cur && Date.now() - cur.at < 60_000) return cur.index;
  const count = Number((await get<{ n: number }>(q, 'SELECT COUNT(*) AS n FROM vocabulary WHERE lang = ?', [lang]))?.n ?? 0);
  if (cur && cur.count === count) return (cur.at = Date.now(), cur.index);
  const rows = (await all<{ id: string; lemma: string; traditional: string | null; pos: string; freq_rank: number | null; forms: string }>(q,
    'SELECT id, lemma, traditional, pos, freq_rank, forms FROM vocabulary WHERE lang = ?', [lang])).map((r) => ({ ...r, forms: json<string[]>(r.forms, []) }));
  // vocab_forms (migration 005) lists inflected forms for the languages that have them; absent on older databases
  const extra = await all<{ form: string; vocab_id: string }>(q, 'SELECT form, vocab_id FROM vocab_forms WHERE lang = ?', [lang]).catch(() => []);
  const index = buildIndex(lang, rows, extra.map((e) => ({ form: e.form, vocabId: e.vocab_id })));
  indexes.set(lang, { at: Date.now(), count, index });
  return index;
}

export interface WordCard {
  id: string; lang: string; lemma: string; reading: string | null; pos: string; pending: boolean; favorite: boolean; known: boolean;
  /** headline meaning in the reader's translation language (empty while today's word is still hidden) */
  gloss: string[]; glossEnglish: boolean;
  senses: { pos: string; gloss: string[]; reading?: string }[];
}
type User = { id: string; timezone: string; translation_lang?: string | null };

async function cards(user: User, ids: string[]): Promise<Map<string, WordCard & { senseExamples: (number[] | undefined)[]; exampleTexts: string[] }>> {
  const out = new Map<string, WordCard & { senseExamples: (number[] | undefined)[]; exampleTexts: string[] }>();
  if (!ids.length) return out;
  const q = db();
  const tl = user.translation_lang ?? 'en';
  const rows = await all<VocabRow & { senses: string | null }>(q, `SELECT * FROM vocabulary WHERE id IN (SELECT value FROM json_each(?))`, [JSON.stringify(ids)]);
  const open = await openWordIds(user, q);
  const known = new Map((await all<{ vocab_id: string; known: number }>(q, 'SELECT vocab_id, known FROM user_vocab WHERE user_id = ? AND vocab_id IN (SELECT value FROM json_each(?))', [user.id, JSON.stringify(ids)])).map((r) => [r.vocab_id, Boolean(r.known)]));
  const favs = new Set((await all<{ vocab_id: string }>(q, 'SELECT vocab_id FROM word_favorites WHERE user_id = ? AND vocab_id IN (SELECT value FROM json_each(?))', [user.id, JSON.stringify(ids)])).map((r) => r.vocab_id));
  for (const v of rows) {
    const pending = open.has(v.id) && !known.get(v.id);
    const ss = pending ? [] : displaySenses(v.senses ? json<unknown>(v.senses, null) : null, v.pos, json<Record<string, string[]>>(v.translations, {}));
    const head = ss[0] ? senseGloss(ss[0], tl) : { gloss: [], english: false };
    const ex = json<{ examples?: { text: string }[]; text?: string } | null>(v.example, null);
    out.set(v.id, {
      id: v.id, lang: v.lang, lemma: v.lemma, reading: v.reading, pos: v.pos, pending, favorite: favs.has(v.id), known: Boolean(known.get(v.id)),
      gloss: head.gloss.slice(0, 4), glossEnglish: head.english && tl !== 'en',
      senses: ss.length > 1 ? ss.map((s) => ({ pos: s.pos, gloss: senseGloss(s, tl).gloss.slice(0, 3), ...(s.reading ? { reading: s.reading } : {}) })) : [],
      senseExamples: ss.map((s) => s.examples), exampleTexts: (ex?.examples?.length ? ex.examples : ex?.text ? [{ text: ex.text }] : []).map((e) => e.text),
    });
  }
  return out;
}
const publicCard = ({ senseExamples: _a, exampleTexts: _b, ...c }: WordCard & { senseExamples: unknown; exampleTexts: unknown }): WordCard => c;

const parseLang = (lang: unknown): LangCode => {
  if (!isLang(lang)) throw bad('invalid_field', { field: 'lang' });
  return lang;
};

/** Entries for a written form (a lemma or an inflected form). Today's unanswered words never reveal their meaning. */
export async function lookupWords(user: User, langIn: unknown, qIn: unknown) {
  const lang = parseLang(langIn);
  const text = typeof qIn === 'string' ? qIn.trim().slice(0, 40) : '';
  if (!text) throw bad('invalid_field', { field: 'q' });
  const index = await wordIndex(lang);
  const hits = segment(index, text);
  // an exact word only: a single token that resolved
  const first = hits.length === 1 ? hits[0] : null;
  if (!first?.id) return { q: text, lang, results: [] as WordCard[] };
  const ids = [first.id, ...(first.alts ?? [])];
  const map = await cards(user, ids);
  return { q: text, lang, form: first.form ?? null, results: ids.map((i) => map.get(i)).filter((c): c is NonNullable<typeof c> => !!c).map(publicCard) };
}

/** Segment up to 30 sentences at once. A token also carries the sense that fits when the sentence is one of the word's own examples. */
export async function segmentTexts(user: User, langIn: unknown, texts: unknown) {
  const lang = parseLang(langIn);
  if (!Array.isArray(texts) || texts.length === 0 || texts.length > 30 || texts.some((t) => typeof t !== 'string' || t.length > 600)) throw bad('invalid_field', { field: 'texts' });
  const index = await wordIndex(lang);
  const segs: Token[][] = (texts as string[]).map((t) => segment(index, t));
  const ids = [...new Set(segs.flat().flatMap((t) => (t.id ? [t.id, ...(t.alts ?? [])] : [])))];
  const map = await cards(user, ids);
  return {
    texts: segs.map((tokens, n) => ({
      tokens: tokens.map((t) => {
        if (!t.id || !map.has(t.id)) return { t: t.t };
        const c = map.get(t.id)!;
        const ei = c.exampleTexts.indexOf((texts as string[])[n]);
        const sense = ei >= 0 && c.senses.length > 1 ? c.senseExamples.findIndex((x) => x?.includes(ei)) : -1;
        return { t: t.t, id: t.id, ...(t.form ? { form: t.form } : {}), ...(sense >= 0 ? { sense } : {}), ...(t.alts?.length ? { alts: t.alts } : {}) };
      }),
    })),
    words: Object.fromEntries([...map].map(([k, c]) => [k, publicCard(c)])),
  };
}

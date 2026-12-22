import { all, get, run, id, now, json, tx, db, batch, type Q } from '../db.ts';
import { dayInTz } from '../../shared/dates.ts';
import { pickDailyWords, type Candidate } from '../../shared/daily.ts';
import { isLang, levelIndex, levelsUpTo, type LangCode, type TranslationLang } from '../../shared/languages.ts';
import { fitsLevel } from '../../shared/difficulty.ts';
import { curatedExamplesFor, gradeOf } from './sentence-catalog.ts';
import { normalizeAnswer } from '../../shared/text.ts';
import { evaluateAnswer } from './accept.ts';
import type { MeaningResult } from '../../shared/evaluate.ts';
import { cachedVocab } from './vocab-cache.ts';
import { bad, conflict, notFound } from '../http.ts';
import type { AuthUser } from '../auth.ts';
import { takeAiQuota, xpStmt, completeDayStmts } from './progress.ts';
import { getProvider, judgeWord } from '../ai/index.ts';

export interface VocabRow {
  id: string; lang: string; lemma: string; reading: string | null; traditional: string | null; pos: string; level: string;
  level_source: string; freq_rank: number | null; translations: string; grammar: string; forms: string; example: string | null;
  illustration: string | null; sources: string; senses?: string | null;
}

type SenseRow = { pos: string; en: string[]; sv?: string[]; examples?: unknown[] };
/** Indexes into the entry's examples (a sense may also carry short examples written out on the sense itself). */
const exampleIndexes = (s: SenseRow) => (s.examples ?? []).filter((i): i is number => typeof i === 'number');
const STOP = new Set(['to', 'a', 'an', 'the', 'be', 'of', 'sb', 'sth', 'something', 'someone']);
const stem = (w: string) => { const a = w.length > 5 ? w.replace(/(ing|ed)$/, '') : w; return a.length > 3 ? a.replace(/(es|s)$/, '') : a; };
/** Words of the first glosses, for matching an example's English translation to the meaning being taught. */
const glossWords = (glosses: string[]) => glosses.slice(0, 3).flatMap((g) => g.toLowerCase().replace(/\([^)]*\)/g, ' ').split(/[^a-z]+/)).filter((w) => w.length > 1 && !STOP.has(w)).map(stem);

/** Tags examples of a sense other than the first (curated senses) with that sense, so a card can label them. */
export function tagExamples<E extends object>(examples: E[], sensesJson: string | null | undefined): (E & { sense?: number; otherSense?: { pos: string; gloss: Record<string, string> } })[] {
  const senses = json<SenseRow[] | null>(sensesJson ?? null, null);
  if (!senses?.length) return examples;
  const senseOf = new Map<number, number>();
  senses.forEach((s, si) => exampleIndexes(s).forEach((i) => { if (!senseOf.has(i)) senseOf.set(i, si); }));
  const senseWords = senses.map((s) => new Set(glossWords(s.en ?? [])));
  // An example no sense lists is placed by its English translation, but only when that is unambiguous: it shares a
  // word with another sense and none with the taught one (你说得对 "You're right" → 对 "right", not "towards").
  const inferred = (e: E): number | undefined => {
    const t = e as { translations?: Record<string, string>; translation?: string | null };
    const tr = (t.translations?.en ?? t.translation ?? '').toLowerCase().split(/[^a-z]+/).map(stem);
    if (!tr.length || tr.some((w) => senseWords[0]?.has(w))) return undefined;
    const hit = senseWords.findIndex((ws, si) => si > 0 && tr.some((w) => ws.has(w)));
    return hit > 0 ? hit : undefined;
  };
  return examples.map((e, i) => {
    const si = senseOf.get(i) ?? inferred(e);
    if (si === undefined) return e;
    if (si === 0) return { ...e, sense: 0 };
    const s = senses[si];
    return { ...e, sense: si, otherSense: { pos: s.pos, gloss: { en: s.en[0], ...(s.sv?.[0] ? { sv: s.sv[0] } : {}) } } };
  });
}

/**
 * Indexes of an entry's examples, best first for the meaning being taught (the first sense / first translations).
 *  - curated senses: the first sense's own examples, then unassigned ones, then examples of another sense (labelled,
 *    never presented as an example of the taught meaning: 你说得对 "you're right" is not 对 "towards").
 *  - no curated senses: examples whose English translation contains a word of the first glosses come first.
 * Within a group, shorter sentences first (fewer unfamiliar words for a beginner).
 */
export function orderExamples(examples: { text: string; translations?: Record<string, string>; translation?: string | null; sense?: number; otherSense?: unknown }[], sensesJson: string | null | undefined, translations: Record<string, string[]>): number[] {
  const senses = json<SenseRow[] | null>(sensesJson ?? null, null);
  const curated = Boolean(senses?.some((s) => exampleIndexes(s).length));
  const words = new Set(glossWords(senses?.[0]?.en ?? translations.en ?? []));
  const rank = (e: (typeof examples)[number]) => {
    if (curated) return e.sense === 0 ? 0 : e.otherSense ? 2 : 1;
    const tr = (e.translations?.en ?? e.translation ?? '').toLowerCase().split(/[^a-z]+/).map(stem);
    return words.size && tr.some((w) => words.has(w)) ? 0 : 1;
  };
  return examples.map((e, i) => ({ i, r: rank(e), l: [...e.text].length })).sort((a, b) => a.r - b.r || a.l - b.l || a.i - b.i).map((x) => x.i);
}

/**
 * Public shape. `reveal=false` hides everything that gives away the meaning (translations, illustration, example translation).
 *
 * `learnerLevel` (daily words, practice) makes examples level-aware: each example is checked against its stored grade
 * (shared/difficulty.ts) at the learner's level, or the word's own level when that is higher (an HSK4 word's example
 * necessarily contains an HSK4 word). Curated beginner examples (data/curated) are added after the stored ones, fitting
 * examples are ordered first, and an example that does not fit is marked `aboveLevel` so the card can label it as a
 * harder example. Without `learnerLevel` (dictionary) the examples are unchanged.
 */
export function vocabOut(v: VocabRow, reveal: boolean, learnerLevel?: string) {
  type Ex = { text: string; translation?: string | null; translations?: Record<string, string>; pinyin?: string; ruby?: [string, string | null][]; source: string; aboveLevel?: boolean };
  const stored = json<(Ex & { examples?: Ex[] }) | null>(v.example, null);
  // Reading aids (pinyin, furigana) don't reveal the meaning; translations do.
  const hide = (e: Ex): Ex => ({ text: e.text, pinyin: e.pinyin, ruby: e.ruby, source: e.source, ...(e.aboveLevel ? { aboveLevel: true } : {}) });
  const full = (e: Ex): Ex & { translation: string | null } => ({ ...e, translation: e.translation ?? e.translations?.en ?? null });
  const { examples: more = [], ...first } = stored ?? ({} as Ex & { examples?: Ex[] });
  const translations = json<Record<string, string[]>>(v.translations, {});
  const lang = v.lang as LangCode;
  const L = learnerLevel && isLang(lang) ? Math.max(levelIndex(lang, learnerLevel), levelIndex(lang, v.level)) : -1;
  // `examples` keeps the stored order (sense example indexes point into it; curated ones are appended after them);
  // `exampleOrder` lists the indexes best first and `example` is the best one for the meaning being taught.
  const own = (more.length ? more : stored ? [first as Ex] : []) as Ex[];
  const curated = L >= 0 ? (curatedExamplesFor(lang, v.id) as Ex[]).filter((c) => !own.some((e) => e.text === c.text)) : [];
  const examples = tagExamples([...own, ...curated].map(full), v.senses)
    .map((e) => (L >= 0 && !fitsLevel(lang, L, gradeOf(lang, e.text)) ? { ...e, aboveLevel: true } : e));
  const base = orderExamples(examples, v.senses, translations);
  // Level first, but an example of another sense never comes before one of the taught sense.
  const exampleOrder = L < 0 ? base : base.map((i, pos) => ({ i, pos, e: examples[i] }))
    .sort((a, b) => Number(Boolean(a.e.otherSense)) - Number(Boolean(b.e.otherSense)) || Number(Boolean(a.e.aboveLevel)) - Number(Boolean(b.e.aboveLevel)) || a.pos - b.pos)
    .map((x) => x.i);
  const example = examples[exampleOrder[0]] ?? null;
  return {
    id: v.id, lang: v.lang, lemma: v.lemma, reading: v.reading, traditional: v.traditional, pos: v.pos, level: v.level,
    levelSource: v.level_source, freqRank: v.freq_rank, grammar: json<Record<string, unknown>>(v.grammar, {}),
    sources: json<string[]>(v.sources, []),
    ...(reveal
      ? { translations, illustration: v.illustration, example, examples, exampleOrder }
      : { translations: null, illustration: null, example: example ? { ...hide(example), translation: null } : null, examples: [], exampleOrder: [] as number[] }),
  };
}

export async function userLevel(q: Q, userId: string, lang: string): Promise<string> {
  const row = await get<{ level: string }>(q, 'SELECT level FROM user_languages WHERE user_id = ? AND lang = ?', [userId, lang]);
  if (!row) throw bad('language_not_set');
  return row.level;
}

async function candidates(q: Q, lang: LangCode, level: string): Promise<Candidate[]> {
  // Reference data, the same for every learner at this level: cached in memory (shared/daily.ts never mutates it).
  // Uncached this read up to a few thousand rows per learner per day.
  return cachedVocab(`candidates:${lang}:${level}`, async () => {
    const levels = levelsUpTo(lang, level);
    const rows = await all<{ id: string; level: string; freq_rank: number | null; pos: string }>(
      q, `SELECT id, level, freq_rank, pos FROM vocabulary WHERE lang = ? AND level IN (${levels.map(() => '?').join(',')})`, [lang, ...levels],
    );
    return rows.map((r) => ({ id: r.id, level: r.level, freqRank: r.freq_rank, pos: r.pos }));
  });
}

/** Shared-words group that dictates this user's words for `lang`, if any (primary group preferred). */
async function sharedGroupFor(q: Q, user: AuthUser, lang: string) {
  return get<{ id: string; level: string }>(
    q,
    `SELECT g.id, g.level FROM groups g JOIN group_members m ON m.group_id = g.id
      WHERE m.user_id = ? AND g.word_mode = 'shared' AND g.lang = ? AND g.level IS NOT NULL
      ORDER BY (g.id = ?) DESC, m.joined_at ASC LIMIT 1`,
    [user.id, lang, user.primary_group_id ?? ''],
  );
}

async function groupWords(q: Q, groupId: string, lang: LangCode, level: string, day: string): Promise<string[]> {
  const existing = await get<{ vocab_ids: string }>(q, 'SELECT vocab_ids FROM group_daily_words WHERE group_id = ? AND lang = ? AND level = ? AND day = ?', [groupId, lang, level, day]);
  if (existing) return json<string[]>(existing.vocab_ids, []);
  const used = new Set<string>();
  for (const r of await all<{ vocab_ids: string }>(q, 'SELECT vocab_ids FROM group_daily_words WHERE group_id = ? AND lang = ?', [groupId, lang])) for (const v of json<string[]>(r.vocab_ids, [])) used.add(v);
  const ids = pickDailyWords(await candidates(q, lang, level), { level, lowerLevels: levelsUpTo(lang, level), exclude: used, seed: `group:${groupId}:${lang}:${day}` });
  await run(q, 'INSERT OR IGNORE INTO group_daily_words (group_id, lang, level, day, vocab_ids) VALUES (?, ?, ?, ?, ?)', [groupId, lang, level, day, JSON.stringify(ids)]);
  return json<string[]>((await get<{ vocab_ids: string }>(q, 'SELECT vocab_ids FROM group_daily_words WHERE group_id = ? AND lang = ? AND level = ? AND day = ?', [groupId, lang, level, day]))!.vocab_ids, []);
}

/** Get or create today's persistent assignment. Deterministic, so a refresh never reshuffles. */
export async function ensureAssignment(user: AuthUser, lang: LangCode) {
  const day = dayInTz(user.timezone);
  const q = db();
  let a = await get<{ id: string }>(q, 'SELECT id FROM daily_assignments WHERE user_id = ? AND lang = ? AND day = ?', [user.id, lang, day]);
  if (!a) {
    // Independent lookups in parallel (one round trip on a remote database instead of three).
    const [level, shared, seenRows] = await Promise.all([
      userLevel(q, user.id, lang),
      sharedGroupFor(q, user, lang),
      all<{ vocab_id: string }>(q, "SELECT vocab_id FROM user_vocab WHERE user_id = ? AND vocab_id LIKE ?", [user.id, `${lang}:%`]),
    ]);
    let ids: string[];
    if (shared) ids = await groupWords(q, shared.id, lang, shared.level, day);
    else {
      const seen = new Set(seenRows.map((r) => r.vocab_id));
      ids = pickDailyWords(await candidates(q, lang, level), { level, lowerLevels: levelsUpTo(lang, level), exclude: seen, seed: `user:${user.id}:${lang}:${day}` });
    }
    if (ids.length < 3) throw conflict('vocabulary_exhausted');
    // One atomic batch (one round trip; was BEGIN + 7 statements + COMMIT + a re-read). The words and "seen" marks are
    // only written when this request's assignment row was the one inserted: if a parallel request created the day's
    // assignment first, INSERT OR IGNORE skips ours, the EXISTS conditions skip the rest, and the final SELECT returns
    // the assignment that exists.
    const aid = id();
    const mine = 'EXISTS (SELECT 1 FROM daily_assignments WHERE id = ?)';
    const res = await batch(q, [
      { sql: 'INSERT OR IGNORE INTO daily_assignments (id, user_id, lang, day, level, source, group_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        args: [aid, user.id, lang, day, shared?.level ?? level, shared ? 'group' : 'individual', shared?.id ?? null, now()] },
      ...ids.slice(0, 3).flatMap((vocabId, slot) => [
        { sql: `INSERT INTO daily_words (assignment_id, slot, vocab_id) SELECT ?, ?, ? WHERE ${mine}`, args: [aid, slot, vocabId, aid] },
        { sql: `INSERT INTO user_vocab (user_id, vocab_id, first_seen_day, last_seen_day) SELECT ?, ?, ?, ? WHERE ${mine}
                  ON CONFLICT(user_id, vocab_id) DO UPDATE SET last_seen_day = excluded.last_seen_day,
                    times_seen = times_seen + (last_seen_day <> excluded.last_seen_day)`, args: [user.id, vocabId, day, day, aid] },
      ]),
      { sql: 'SELECT id FROM daily_assignments WHERE user_id = ? AND lang = ? AND day = ?', args: [user.id, lang, day] },
    ]);
    a = res[res.length - 1].rows[0] as unknown as { id: string };
  }
  return { assignmentId: a.id, day };
}

async function markSeen(q: Q, userId: string, vocabId: string, day: string) {
  await run(q, `INSERT INTO user_vocab (user_id, vocab_id, first_seen_day, last_seen_day) VALUES (?, ?, ?, ?)
                ON CONFLICT(user_id, vocab_id) DO UPDATE SET last_seen_day = excluded.last_seen_day,
                  times_seen = times_seen + (last_seen_day <> excluded.last_seen_day)`, [userId, vocabId, day, day]);
}

export async function todayWords(user: AuthUser, lang: LangCode) {
  const { assignmentId, day } = await ensureAssignment(user, lang);
  const q = db();
  const [assignment, rows] = await Promise.all([
    get<{ source: string; group_id: string | null; level: string }>(q, 'SELECT source, group_id, level FROM daily_assignments WHERE id = ?', [assignmentId]),
    all<VocabRow & { slot: number; status: string; last_answer: string | null; replaced_vocab_id: string | null }>(
      q, `SELECT dw.slot, dw.status, dw.last_answer, dw.replaced_vocab_id, v.* FROM daily_words dw JOIN vocabulary v ON v.id = dw.vocab_id
           WHERE dw.assignment_id = ? ORDER BY dw.slot`, [assignmentId],
    ),
  ]);
  // Words dictated by a group are labelled as the group's, distinct from the user's personal daily words.
  const groupName = assignment?.group_id ? (await get<{ name: string }>(q, 'SELECT name FROM groups WHERE id = ?', [assignment.group_id]))?.name ?? null : null;
  return {
    day, assignmentId, source: assignment?.source, groupId: assignment?.group_id, groupName, level: assignment?.level,
    words: rows.map((r) => ({ slot: r.slot, status: r.status, lastAnswer: r.last_answer, replaced: Boolean(r.replaced_vocab_id), word: vocabOut(r, r.status !== 'new', assignment?.level) })),
  };
}

async function slotRow(user: AuthUser, lang: LangCode, slot: number) {
  if (!Number.isInteger(slot) || slot < 0 || slot > 2) throw bad('invalid_slot');
  const { assignmentId, day } = await ensureAssignment(user, lang);
  const row = await get<VocabRow & { status: string; vocab_id: string; last_answer: string | null; assignment_level: string }>(
    db(), `SELECT dw.status, dw.vocab_id, dw.last_answer, da.level AS assignment_level, v.* FROM daily_words dw
             JOIN daily_assignments da ON da.id = dw.assignment_id JOIN vocabulary v ON v.id = dw.vocab_id
            WHERE dw.assignment_id = ? AND dw.slot = ?`, [assignmentId, slot],
  );
  if (!row) throw notFound();
  return { assignmentId, day, row };
}

export async function answerWord(user: AuthUser, lang: LangCode, slot: number, answer: string, clientKey?: string) {
  const { assignmentId, day, row } = await slotRow(user, lang, slot);
  const q = db();
  if (row.status !== 'new') return { verdict: row.status, method: 'already_answered', explanation: null, word: vocabOut(row, true, row.assignment_level) };
  // already answered and waiting for self-assessment: a second answer (after seeing the meaning) doesn't count
  if (row.last_answer) return { verdict: 'unsure' as const, method: 'needs_self', explanation: null, answer: row.last_answer, word: vocabOut(row, true, row.assignment_level) };

  const tl: TranslationLang = user.translation_lang;
  const glosses = json<Record<string, string[]>>(row.translations, {});
  const lists = [glosses[tl], tl !== 'en' ? glosses.en : undefined].filter((x): x is string[] => Array.isArray(x) && x.length > 0);
  // The daily word is shown on its own: isolated recall, every meaning the data supports counts (shared/evaluate.ts).
  const evaluation = await evaluateAnswer(answer, row.id, { lang: row.lang, lemma: row.lemma, reading: row.reading, pos: row.pos, glosses, senses: json<SenseRow[] | null>(row.senses ?? null, null) }, tl);
  let verdict: 'correct' | 'incorrect' = evaluation.correct ? 'correct' : 'incorrect';
  let method: 'dictionary' | 'dictionary_typo' | 'ai' = evaluation.reason === 'typo' ? 'dictionary_typo' : 'dictionary';
  let explanation: string | null = null;
  if (evaluation.verdict === 'incorrect' && getProvider() && normalizeAnswer(answer, tl).length > 0) {
    const key = `word:${row.id}:${tl}:${normalizeAnswer(answer, tl)}`;
    const cached = await get<{ result: string }>(q, 'SELECT result FROM ai_cache WHERE key = ?', [key]);
    let res = cached ? json<{ verdict: 'correct' | 'incorrect'; explanation: string } | null>(cached.result, null) : null;
    if (!res && (await takeAiQuota(q, user.id, 'word', day))) {
      try {
        res = await judgeWord({ word: row.lemma, lang, reading: row.reading ?? undefined, dictionaryGlosses: lists.flat(), answer, answerLang: tl, explainIn: user.ui_lang });
        await run(q, 'INSERT OR REPLACE INTO ai_cache (key, result, created_at) VALUES (?, ?, ?)', [key, JSON.stringify(res), now()]);
      } catch {
        res = null; // AI failure → dictionary result stands
      }
    }
    if (res) {
      verdict = res.verdict;
      method = 'ai';
      explanation = res.explanation;
    }
  }

  // No glosses in the learner's translation language and nothing (dictionary or AI) could confirm it: don't
  // mark it wrong. Show the meaning and let the learner self-assess via selfAssessWord().
  if (evaluation.verdict === 'incorrect' && verdict === 'incorrect' && method !== 'ai' && tl !== 'en' && !glosses[tl]?.length) {
    // Lock in the answer before the meaning is shown, so self-assessment judges what was typed *before* seeing it.
    await run(db(), "UPDATE daily_words SET last_answer = ? WHERE assignment_id = ? AND slot = ? AND status = 'new' AND last_answer IS NULL", [answer, assignmentId, slot]);
    return { verdict: 'unsure' as const, method: 'needs_self', explanation: null, answer, word: vocabOut(row, true, row.assignment_level) };
  }
  await recordWordAnswer(user, lang, assignmentId, day, row.id, slot, answer, verdict, method, clientKey);
  return { verdict, method, explanation, evaluation: method === 'ai' ? undefined : evaluationOut(evaluation), word: vocabOut(row, true, row.assignment_level) };
}

/** What the client needs to explain a verdict. */
export const evaluationOut = (e: MeaningResult) => ({ verdict: e.verdict, reason: e.reason, matched: e.matched, taught: e.taught, near: e.near, example: e.example });

/** Learner's own judgement, only allowed when automatic grading wasn't possible (see answerWord). */
export async function selfAssessWord(user: AuthUser, lang: LangCode, slot: number, correct: boolean) {
  const { assignmentId, day, row } = await slotRow(user, lang, slot);
  if (row.status !== 'new') return { verdict: row.status, word: vocabOut(row, true, row.assignment_level) };
  const glosses = json<Record<string, string[]>>(row.translations, {});
  if (user.translation_lang === 'en' || glosses[user.translation_lang]?.length) throw bad('self_assessment_not_allowed');
  // only the answer locked in by answerWord (typed before the meaning was shown) can be self-assessed
  if (!row.last_answer) throw bad('answer_first');
  const verdict = correct ? 'correct' : 'incorrect';
  await recordWordAnswer(user, lang, assignmentId, day, row.id, slot, row.last_answer, verdict, 'self');
  return { verdict, word: vocabOut(row, true, row.assignment_level) };
}

async function recordWordAnswer(user: AuthUser, lang: LangCode, assignmentId: string, day: string, vocabId: string, slot: number, answer: string,
  verdict: 'correct' | 'incorrect', method: string, clientKey?: string) {
  // One atomic batch: the answer is recorded only if the slot is still open (a second, concurrent answer changes
  // nothing), and everything after it only happens if this batch's attempt row exists.
  const attemptId = id();
  const gate = 'EXISTS (SELECT 1 FROM word_attempts WHERE id = ?)';
  await batch(db(), [
    { sql: "UPDATE daily_words SET status = ?, attempts = attempts + 1, last_answer = ? WHERE assignment_id = ? AND slot = ? AND status = 'new'", args: [verdict, answer, assignmentId, slot] },
    {
      sql: 'INSERT OR IGNORE INTO word_attempts (id, user_id, vocab_id, assignment_id, answer, verdict, method, client_key, created_at) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1',
      args: [attemptId, user.id, vocabId, assignmentId, answer, verdict, method, clientKey ?? null, now()],
    },
    ...(verdict === 'correct' ? [{ sql: `UPDATE user_vocab SET times_correct = times_correct + 1 WHERE user_id = ? AND vocab_id = ? AND ${gate}`, args: [user.id, vocabId, attemptId] }] : []),
    xpStmt(user.id, verdict === 'correct' ? 'word_correct' : 'word_attempt', `${assignmentId}:${slot}`, day, gate, [attemptId]),
    ...completeDayStmts(user.id, lang, day, gate, [attemptId]),
  ]);
}

export async function revealWord(user: AuthUser, lang: LangCode, slot: number) {
  const { assignmentId, day, row } = await slotRow(user, lang, slot);
  const attemptId = id();
  const gate = 'EXISTS (SELECT 1 FROM word_attempts WHERE id = ?)';
  await batch(db(), [
    { sql: "UPDATE daily_words SET status = 'revealed' WHERE assignment_id = ? AND slot = ? AND status = 'new'", args: [assignmentId, slot] },
    {
      sql: "INSERT INTO word_attempts (id, user_id, vocab_id, assignment_id, answer, verdict, method, created_at) SELECT ?, ?, ?, ?, '', 'revealed', 'reveal', ? WHERE changes() = 1",
      args: [attemptId, user.id, row.id, assignmentId, now()],
    },
    xpStmt(user.id, 'word_attempt', `${assignmentId}:${slot}`, day, gate, [attemptId]),
    ...completeDayStmts(user.id, lang, day, gate, [attemptId]),
  ]);
  return { word: vocabOut(row, true, row.assignment_level) };
}

/** Mark today's word as already known; an untouched slot gets a fresh replacement word. */
export async function markKnownAndReplace(user: AuthUser, lang: LangCode, slot: number) {
  const { assignmentId, day, row } = await slotRow(user, lang, slot);
  const q = db();
  await setKnown(q, user.id, row.id, true);
  if (row.status !== 'new') return { replaced: false };
  const level = await userLevel(q, user.id, lang);
  const exclude = new Set((await all<{ vocab_id: string }>(q, 'SELECT vocab_id FROM user_vocab WHERE user_id = ? AND vocab_id LIKE ?', [user.id, `${lang}:%`])).map((r) => r.vocab_id));
  for (const r of await all<{ vocab_id: string }>(q, 'SELECT vocab_id FROM daily_words WHERE assignment_id = ?', [assignmentId])) exclude.add(r.vocab_id);
  const [next] = pickDailyWords(await candidates(q, lang, level), { level, lowerLevels: levelsUpTo(lang, level), exclude, seed: `replace:${user.id}:${row.id}:${day}`, count: 1 });
  if (!next) throw conflict('vocabulary_exhausted');
  await tx(q, async (t) => {
    await run(t, "UPDATE daily_words SET vocab_id = ?, replaced_vocab_id = ?, last_answer = NULL WHERE assignment_id = ? AND slot = ? AND status = 'new'", [next, row.id, assignmentId, slot]);
    await markSeen(t, user.id, next, day);
  });
  return { replaced: true };
}

export async function setKnown(q: Q, userId: string, vocabId: string, known: boolean) {
  const exists = await get(q, 'SELECT 1 FROM vocabulary WHERE id = ?', [vocabId]);
  if (!exists) throw notFound();
  const today = new Date().toISOString().slice(0, 10);
  await run(q, `INSERT INTO user_vocab (user_id, vocab_id, first_seen_day, last_seen_day, known, known_at) VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(user_id, vocab_id) DO UPDATE SET known = excluded.known, known_at = excluded.known_at`,
    [userId, vocabId, today, today, known ? 1 : 0, known ? now() : null]);
}

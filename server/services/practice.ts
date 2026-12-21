// Practice centre: session generation, server-side grading, collections, goals and stats.
// Rules: practice never writes daily_words / daily_assignments / day_completions / score_events / matches / translations,
// and never exposes the meaning of today's still-unanswered daily words.
import { all, get, run, id, now as isoNow, json, db, deleteRows, batch } from '../db.ts';
import { dayInTz, addDays } from '../../shared/dates.ts';
import { isLang, levelsUpTo, LANGUAGES, type LangCode } from '../../shared/languages.ts';
import { seededRng, shuffle } from '../../shared/rng.ts';
import { bad, conflict, notFound } from '../http.ts';
import type { AuthUser } from '../auth.ts';
import { vocabOut, type VocabRow } from './words.ts';
import { awardXp } from './progress.ts';
import { cardsForWord, dueCounts, getCard, isDirection, reviewDirect } from './srs.ts';
import { PRACTICE_XP_MIN_ANSWERS, PRACTICE_XP_SESSIONS_PER_DAY } from '../../shared/progression.ts';
import {
  buildItems, clientItem, glossList, grammarEligible, grammarFacts, isGrammarMode, recommend, GRAMMAR_MIN_WORDS, GRAMMAR_TASKS,
  type Cand, type GrammarFacts, type GrammarTask, type Mode, type PWord, type PoolWord, type ServerItem, type Source,
} from '../../shared/practice.ts';
import { getGrammar } from '../../shared/grammar.ts';
import type { Client } from '@libsql/client';
import { directionsFor, newCard, previewIntervals, type Direction, type Grade } from '../../shared/srs.ts';
import { evaluateMeaning, type MeaningResult } from '../../shared/evaluate.ts';
import { acceptFor } from './accept.ts';
import { cachedVocab, resetVocabCache } from './vocab-cache.ts';
import { checkCharacters, checkReading, checkRecall, checkSequence, checkTones } from '../../shared/answer-check.ts';

const q = () => db();

const RECENT_DAYS = 3;
const MISTAKE_DAYS = 7;
const since = (at: Date, days: number) => new Date(at.getTime() - days * 86_400_000).toISOString();
/** Words answered wrong in the window and not answered right afterwards (?1 user, ?3 window start). */
const MISTAKE_IDS = `
  SELECT pa.vocab_id FROM practice_answers pa WHERE pa.user_id = ?1 AND pa.correct = 0 AND pa.vocab_id IS NOT NULL AND pa.created_at >= ?3
     AND NOT EXISTS (SELECT 1 FROM practice_answers p2 WHERE p2.user_id = ?1 AND p2.vocab_id = pa.vocab_id AND p2.correct = 1 AND p2.created_at > pa.created_at)
  UNION
  SELECT wa.vocab_id FROM word_attempts wa WHERE wa.user_id = ?1 AND wa.verdict IN ('incorrect', 'revealed') AND wa.created_at >= ?3
     AND NOT EXISTS (SELECT 1 FROM word_attempts w2 WHERE w2.user_id = ?1 AND w2.vocab_id = wa.vocab_id AND w2.verdict = 'correct' AND w2.created_at > wa.created_at)`;

/** Today's not-yet-attempted daily words (all languages): excluded from every practice source so their meanings can't leak. */
export async function openToday(user: AuthUser): Promise<Set<string>> {
  return new Set((await all<{ vocab_id: string }>(q(), `SELECT dw.vocab_id FROM daily_words dw JOIN daily_assignments da ON da.id = dw.assignment_id
                                                          WHERE da.user_id = ? AND da.day = ? AND dw.status = 'new'`, [user.id, dayInTz(user.timezone)])).map((r) => r.vocab_id));
}

async function requireLang(user: AuthUser, lang: unknown): Promise<LangCode> {
  return (await requireLangLevel(user, lang)).lang;
}
async function requireLangLevel(user: AuthUser, lang: unknown): Promise<{ lang: LangCode; level: string }> {
  if (!isLang(lang)) throw bad('invalid_field', { field: 'lang' });
  const row = await get<{ level: string }>(q(), 'SELECT level FROM user_languages WHERE user_id = ? AND lang = ?', [user.id, lang]);
  if (!row) throw bad('language_not_set');
  return { lang, level: row.level };
}

/** Examples best first for the taught meaning; examples of another sense only when nothing else exists (hints, gaps,
 *  sentence building never present another sense as the meaning being practised). With a learner level, only examples
 *  that fit it: a word with none gets no gap or sentence-building exercise (the session is shorter), never a harder one. */
function senseExamples(out: ReturnType<typeof vocabOut>) {
  const ordered = out.exampleOrder.map((i: number) => out.examples[i]).filter((e) => e && !('aboveLevel' in e && e.aboveLevel));
  const same = ordered.filter((e) => !('otherSense' in e && e.otherSense));
  return same.length ? same : ordered;
}

function toPWord(row: VocabRow, learnerLevel?: string): PWord {
  const out = vocabOut(row, true, learnerLevel);
  return {
    id: row.id, lang: row.lang as LangCode, lemma: row.lemma, reading: row.reading, traditional: row.traditional, pos: row.pos, level: row.level,
    forms: json<string[]>(row.forms, []), glosses: out.translations ?? {}, examples: senseExamples(out), grammar: json<unknown>(row.grammar, {}),
    senses: json<PWord['senses']>(row.senses ?? null, null),
  };
}

// --- candidates ---------------------------------------------------------------------------------------------------------------
export interface Filters { level?: string; pos?: string; collectionId?: string; vocabIds?: string[] }
const placeholders = (n: number) => Array.from({ length: n }, () => '?').join(',');

async function candidateRows(user: AuthUser, lang: LangCode, source: Source, f: Filters, size: number, seed: string, at: Date): Promise<{ row: VocabRow; direction?: Direction }[]> {
  const extra: string[] = [];
  const xa: (string | number)[] = [];
  if (f.pos && source !== 'level') (extra.push('v.pos = ?'), xa.push(f.pos));
  if (f.level && source !== 'level') (extra.push('v.level = ?'), xa.push(f.level));
  const more = extra.length ? ` AND ${extra.join(' AND ')}` : '';
  const rng = seededRng(seed);
  const cap = Math.min(size * 3, 90);
  let rows: { row: VocabRow; direction?: Direction }[] = [];
  const wrap = (rs: VocabRow[]) => rs.map((row) => ({ row }));
  switch (source) {
    case 'today': {
      const day = dayInTz(user.timezone);
      rows = wrap(await all<VocabRow>(q(), `SELECT v.* FROM daily_words dw JOIN daily_assignments da ON da.id = dw.assignment_id JOIN vocabulary v ON v.id = dw.vocab_id
                                              WHERE da.user_id = ? AND da.lang = ? AND da.day = ? AND dw.status <> 'new'${more} ORDER BY dw.slot`, [user.id, lang, day, ...xa]));
      break;
    }
    case 'studied':
    case 'pos':
    case 'known': {
      const known = source === 'known' ? ' AND uv.known = 1' : '';
      const pos = source === 'pos' ? (f.pos ? '' : ' AND 1 = 0') : '';
      rows = wrap(shuffle(await all<VocabRow>(q(), `SELECT v.* FROM user_vocab uv JOIN vocabulary v ON v.id = uv.vocab_id WHERE uv.user_id = ? AND v.lang = ?${known}${pos}${more} LIMIT 3000`, [user.id, lang, ...xa]), rng));
      break;
    }
    case 'favorites':
      rows = wrap(shuffle(await all<VocabRow>(q(), `SELECT v.* FROM word_favorites wf JOIN vocabulary v ON v.id = wf.vocab_id WHERE wf.user_id = ? AND v.lang = ?${more}`, [user.id, lang, ...xa]), rng));
      break;
    case 'difficult':
      rows = wrap(await all<VocabRow>(q(), `SELECT v.* FROM vocabulary v JOIN (
          SELECT vocab_id, SUM(w) AS s FROM (
            SELECT vocab_id, lapses * 2 AS w FROM srs_cards WHERE user_id = ?1 AND lapses > 0
            UNION ALL SELECT vocab_id, 1 FROM practice_answers WHERE user_id = ?1 AND correct = 0 AND vocab_id IS NOT NULL
            UNION ALL SELECT vocab_id, 1 FROM word_attempts WHERE user_id = ?1 AND verdict IN ('incorrect', 'revealed')
          ) GROUP BY vocab_id) d ON d.vocab_id = v.id WHERE v.lang = ?2${more} ORDER BY d.s DESC, v.id LIMIT 300`, [user.id, lang, ...xa]));
      break;
    case 'recent':
      rows = wrap(await all<VocabRow>(q(), `SELECT v.* FROM user_vocab uv JOIN vocabulary v ON v.id = uv.vocab_id WHERE uv.user_id = ? AND v.lang = ? AND uv.first_seen_day >= ?${more}
                                              ORDER BY uv.first_seen_day DESC, v.id LIMIT 300`, [user.id, lang, addDays(dayInTz(user.timezone), -RECENT_DAYS), ...xa]));
      break;
    case 'mistakes':
      rows = wrap(shuffle(await all<VocabRow>(q(), `SELECT v.* FROM vocabulary v WHERE v.lang = ?2 AND v.id IN (${MISTAKE_IDS})${more}`, [user.id, lang, since(at, MISTAKE_DAYS), ...xa]), rng));
      break;
    case 'collection': {
      if (!f.collectionId) throw bad('invalid_field', { field: 'collectionId' });
      const c = await get(q(), 'SELECT 1 FROM practice_collections WHERE id = ? AND user_id = ?', [f.collectionId, user.id]);
      if (!c) throw notFound();
      rows = wrap(shuffle(await all<VocabRow>(q(), `SELECT v.* FROM practice_collection_items ci JOIN vocabulary v ON v.id = ci.vocab_id WHERE ci.collection_id = ? AND v.lang = ?${more}`, [f.collectionId, lang, ...xa]), rng));
      break;
    }
    case 'level': {
      const lv = f.level && LANGUAGES[lang].levels.includes(f.level) ? [f.level] : levelsUpTo(lang, (await get<{ level: string }>(q(), 'SELECT level FROM user_languages WHERE user_id = ? AND lang = ?', [user.id, lang]))!.level);
      const posSql = f.pos ? ' AND pos = ?' : '';
      const ids = await cachedVocab(`level-ids:${lang}:${lv.join(',')}:${f.pos ?? ''}`, async () =>
        (await all<{ id: string }>(q(), `SELECT id FROM vocabulary WHERE lang = ? AND level IN (${placeholders(lv.length)})${posSql} ORDER BY id`, [lang, ...lv, ...(f.pos ? [f.pos] : [])])).map((r) => r.id));
      const pick = shuffle(ids, rng).slice(0, cap + 20);
      if (pick.length) rows = wrap(await all<VocabRow>(q(), `SELECT * FROM vocabulary WHERE id IN (${placeholders(pick.length)})`, pick));
      const order = new Map(pick.map((x, i) => [x, i]));
      rows.sort((a, b) => order.get(a.row.id)! - order.get(b.row.id)!);
      break;
    }
    case 'words': {
      const ids = (f.vocabIds ?? []).filter((x) => typeof x === 'string').slice(0, 100);
      if (!ids.length) throw bad('invalid_field', { field: 'vocabIds' });
      rows = wrap(await all<VocabRow>(q(), `SELECT * FROM vocabulary WHERE id IN (${placeholders(ids.length)}) AND lang = ?`, [...ids, lang]));
      break;
    }
    case 'due': {
      const dueRows = await all<VocabRow & { dir: Direction }>(q(), `SELECT v.*, sc.direction AS dir FROM srs_cards sc JOIN vocabulary v ON v.id = sc.vocab_id
                                                                    WHERE sc.user_id = ? AND sc.lang = ? AND sc.suspended = 0 AND sc.due <= ?${more} ORDER BY sc.due, v.id LIMIT 300`, [user.id, lang, at.toISOString(), ...xa]);
      rows = dueRows.map((r) => ({ row: r, direction: r.dir }));
      break;
    }
  }
  return rows;
}

async function poolFor(lang: LangCode, open: Set<string>): Promise<PoolWord[]> {
  const rows = await cachedVocab(`practice-pool:${lang}`, () => all<{ id: string; lemma: string; reading: string | null; pos: string; level: string; translations: string }>(q(), 'SELECT id, lemma, reading, pos, level, translations FROM vocabulary WHERE lang = ? LIMIT 6000', [lang]));
  return rows.filter((r) => !open.has(r.id)).map((r) => ({ id: r.id, lemma: r.lemma, reading: r.reading, pos: r.pos, level: r.level, glosses: json<Record<string, string[]>>(r.translations, {}) }));
}

// --- grammar exercises: what the data supports -----------------------------------------------------------------------------------
interface GRow { id: string; lemma: string; pos: string; level: string; grammar: ReturnType<typeof getGrammar> }
// Vocabulary is static between seeds, so the per-language scan is cached for a few minutes (and per database client).
const GRAMMAR_TTL_MS = 5 * 60_000;
let grammarCache = new WeakMap<Client, Map<string, { rows: GRow[]; facts: GrammarFacts; at: number }>>();
export const resetGrammarCache = () => { grammarCache = new WeakMap(); resetVocabCache(); };
async function grammarData(lang: LangCode) {
  const c = q() as Client;
  let m = grammarCache.get(c);
  if (!m) grammarCache.set(c, (m = new Map()));
  let d = m.get(lang);
  if (!d || Date.now() - d.at > GRAMMAR_TTL_MS) {
    const raw = await all<{ id: string; lemma: string; pos: string; level: string; grammar: string }>(q(), `SELECT id, lemma, pos, level, grammar FROM vocabulary WHERE lang = ? AND grammar IS NOT NULL AND grammar NOT IN ('', '{}', 'null')`, [lang]);
    const rows = raw.map((r) => ({ id: r.id, lemma: r.lemma, pos: r.pos, level: r.level, grammar: getGrammar(lang, r.pos, json<unknown>(r.grammar, {}), r.lemma) }));
    d = { rows, facts: grammarFacts(rows), at: Date.now() };
    m.set(lang, d);
  }
  return d;
}
/** Number of words at (or below) the level that can make each grammar exercise; the UI shows an exercise only from GRAMMAR_MIN_WORDS. */
export async function grammarSupport(lang: LangCode, level: string): Promise<Record<GrammarTask, number>> {
  const { rows, facts } = await grammarData(lang);
  const lv = new Set(levelsUpTo(lang, level));
  const out = {} as Record<GrammarTask, number>;
  for (const t of GRAMMAR_TASKS) {
    let n = 0;
    for (const r of rows) if (lv.has(r.level) && grammarEligible(t, r, r.grammar) && (t !== 'article' || facts.articles.length >= 2) && (t !== 'gender' || facts.genders.length >= 2)) n++;
    out[t] = n;
  }
  return out;
}
async function grammarCandidates(user: AuthUser, lang: LangCode, task: GrammarTask, f: Filters, size: number, seed: string): Promise<{ row: VocabRow; direction?: Direction }[]> {
  const { rows, facts } = await grammarData(lang);
  const own = (await get<{ level: string }>(q(), 'SELECT level FROM user_languages WHERE user_id = ? AND lang = ?', [user.id, lang]))!.level;
  const lv = new Set(f.level && LANGUAGES[lang].levels.includes(f.level) ? [f.level] : levelsUpTo(lang, own));
  const ok = rows.filter((r) => lv.has(r.level) && grammarEligible(task, r, r.grammar) && (task !== 'article' || facts.articles.length >= 2) && (task !== 'gender' || facts.genders.length >= 2));
  const pick = shuffle(ok, seededRng(seed)).slice(0, Math.min(size * 3, 90)).map((r) => r.id);
  if (!pick.length) return [];
  const full = await all<VocabRow>(q(), `SELECT * FROM vocabulary WHERE id IN (${placeholders(pick.length)})`, pick);
  const order = new Map(pick.map((x, i) => [x, i]));
  return full.sort((a, b) => order.get(a.id)! - order.get(b.id)!).map((row) => ({ row }));
}

export interface CreateInput { lang: unknown; mode: Mode; source: Source; size: number; direction?: string; filters?: Filters; /** mistake review: nothing is scheduled, no XP */ replay?: boolean }

export async function createSession(user: AuthUser, input: CreateInput) {
  const { lang, level } = await requireLangLevel(user, input.lang);
  const mode = input.mode;
  const grammarMode = isGrammarMode(mode);
  const source: Source = mode === 'review' ? 'due' : grammarMode ? 'level' : input.source;
  // Repeating mistakes is practice only: no spaced-repetition reviews, no XP (the same source from the practice home counts too).
  const replay = Boolean(input.replay) || source === 'mistakes';
  const size = Math.max(1, Math.min(50, Math.round(input.size)));
  const f = input.filters ?? {};
  const sid = id();
  const at = new Date();
  const open = await openToday(user);
  const rows = (grammarMode ? await grammarCandidates(user, lang, mode, f, size, `${user.id}:${sid}`) : await candidateRows(user, lang, source, f, size, `${user.id}:${sid}`, at))
    .filter((r) => !open.has(r.row.id))
    .filter((r, i, a) => a.findIndex((x) => x.row.id === r.row.id && x.direction === r.direction) === i)
    .filter((r) => glossList({ glosses: json<Record<string, string[]>>(r.row.translations, {}) }, user.translation_lang).length > 0);
  if (!rows.length) throw conflict('no_words', { source, available: 0 });

  const rng = seededRng(`${sid}:dir`);
  const choice = input.direction && (input.direction === 'mixed' || isDirection(input.direction)) ? input.direction : 'target_meaning';
  const cands: Cand[] = rows.slice(0, Math.min(size * 3, 90)).map(({ row, direction }) => {
    const w = toPWord(row, level);
    const ok = directionsFor(w.lang, w);
    let d: Direction = direction ?? 'target_meaning';
    if (!direction) d = choice === 'mixed' ? ok[Math.floor(rng() * ok.length)] : ok.includes(choice as Direction) ? (choice as Direction) : 'target_meaning';
    return { word: w, direction: d };
  });
  const needPool = !['flashcards', 'review', 'translate', 'match', 'dictation', ...GRAMMAR_TASKS].includes(mode);
  const pool = needPool ? await poolFor(lang, open) : [];
  const grammarCtx = grammarMode ? { grammarOf: (w: PWord) => getGrammar(w.lang, w.pos, w.grammar, w.lemma), facts: (await grammarData(lang)).facts } : {};
  const { items, skipped } = buildItems(mode, cands, size, { tl: user.translation_lang, seed: sid, pool, ...grammarCtx });
  if (!items.length) throw conflict('no_items', { source, available: rows.length, skipped });
  const wordCount = items.reduce((n, it) => n + (it.kind === 'match' ? Object.keys(it.key.pairs as object).length : 1), 0);
  const shrunk = wordCount < size;
  await run(q(), `INSERT INTO practice_sessions (id, user_id, lang, mode, source, filters, items, size, day, started_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [sid, user.id, lang, mode, source, JSON.stringify({ ...f, direction: choice, replay, learnerLevel: level }), JSON.stringify(items), wordCount, dayInTz(user.timezone), isoNow()]);
  return { id: sid, lang, mode, source, replay, requested: size, size: wordCount, shrunk, skipped, available: rows.length, items: items.map(clientItem) };
}

// --- answering ------------------------------------------------------------------------------------------------------------------
interface SessionRow { id: string; user_id: string; lang: LangCode; mode: string; source: string; filters: string; started_at: string; items: string; size: number; correct: number; answered: number; xp: number; day: string; finished_at: string | null }
async function loadSession(user: AuthUser, sid: string): Promise<{ s: SessionRow; items: ServerItem[] }> {
  const s = await get<SessionRow>(q(), 'SELECT * FROM practice_sessions WHERE id = ? AND user_id = ?', [sid, user.id]);
  if (!s) throw notFound();
  return { s, items: json<ServerItem[]>(s.items, []) };
}
const isReplay = (s: SessionRow) => Boolean(json<{ replay?: boolean }>(s.filters, {}).replay);
/** The learner's level when the session was made (older sessions: none, so examples are shown unfiltered). */
const sessionLevel = (s: SessionRow) => json<{ learnerLevel?: string }>(s.filters, {}).learnerLevel;
const rowFor = async (vid: string) => (await get<VocabRow>(q(), 'SELECT * FROM vocabulary WHERE id = ?', [vid]))!;

export interface AnswerInput { item: number; answer?: string; grade?: number; pairs?: [string, string][]; order?: string[]; tones?: number[]; durationMs?: number }

function gradeItem(it: ServerItem, row: VocabRow, user: AuthUser, a: AnswerInput): { correct: boolean; expected: string; note?: string; evaluation?: MeaningResult; weight: number; right: number; wrongIds?: string[]; grade?: Grade } {
  const w = toPWord(row);
  const k = it.key;
  const str = (a.answer ?? '').toString().slice(0, 300);
  switch (it.kind) {
    case 'flashcard': {
      const g = Number(a.grade);
      if (![1, 2, 3, 4].includes(g)) throw bad('invalid_field', { field: 'grade' });
      return { correct: g >= 2, expected: w.lemma, weight: 1, right: g >= 2 ? 1 : 0, grade: g as Grade };
    }
    case 'translate': {
      const d = it.direction!;
      let r;
      let expected: string;
      if (d === 'target_meaning') {
        const m = evaluateMeaning(str, { lang: w.lang, pos: w.pos, glosses: w.glosses, senses: w.senses, accept: acceptFor(w.id) }, user.translation_lang);
        expected = glossList(w, user.translation_lang).slice(0, 3).join(', ');
        return { correct: m.correct, expected, note: m.reason === 'typo' ? 'typo' : undefined, evaluation: m, weight: 1, right: m.correct ? 1 : 0 };
      }
      else if (d === 'hanzi_pinyin' || d === 'kanji_reading') { r = checkReading(str, w); expected = w.reading ?? ''; }
      else { r = checkRecall(str, { lang: w.lang, lemma: w.lemma, traditional: w.traditional, forms: w.forms }); expected = w.lemma; }
      return { correct: r.correct, expected, note: r.note, weight: 1, right: r.correct ? 1 : 0 };
    }
    case 'gap': {
      const ans = String(k.answer);
      const r = w.lang === 'zh' || w.lang === 'ja' ? { correct: str === ans } : checkRecall(str, { lang: w.lang, lemma: ans });
      return { correct: r.correct, expected: ans, weight: 1, right: r.correct ? 1 : 0 };
    }
    case 'build': {
      const order = Array.isArray(a.order) ? a.order.map(String) : [];
      const tileText = k.tileText as Record<string, string>;
      if (order.some((x) => !(x in tileText))) throw bad('invalid_field', { field: 'order' });
      const r = checkSequence(order.map((x) => tileText[x]), k.tokens as string[], !(w.lang === 'zh' || w.lang === 'ja'));
      const expected = (k.tokens as string[]).join(w.lang === 'zh' || w.lang === 'ja' ? '' : ' ');
      return { correct: r.correct, expected, weight: 1, right: r.correct ? 1 : 0 };
    }
    case 'tones': {
      const given = Array.isArray(a.tones) ? a.tones.map(Number) : [];
      const r = checkTones(given, k.tones as number[]);
      return { correct: r.correct, expected: (k.tones as number[]).join(' '), weight: 1, right: r.correct ? 1 : 0 };
    }
    case 'characters': {
      const r = checkCharacters(str, String(k.answer), k.alt as string | null);
      return { correct: r.correct, expected: String(k.answer), weight: 1, right: r.correct ? 1 : 0 };
    }
    case 'listen': {
      const ok = str === String(k.answer);
      return { correct: ok, expected: String(k.answer), weight: 1, right: ok ? 1 : 0 };
    }
    case 'dictation': {
      const r = checkRecall(str, { lang: w.lang, lemma: w.lemma, traditional: w.traditional, forms: w.forms });
      return { correct: r.correct, expected: w.lemma, note: r.note, weight: 1, right: r.correct ? 1 : 0 };
    }
    case 'grammar': {
      const answer = String(k.answer);
      if (k.choice) return { correct: str === answer, expected: answer, weight: 1, right: str === answer ? 1 : 0 };
      const r = checkRecall(str, { lang: w.lang, lemma: answer, forms: (k.alts as string[] | undefined) ?? [] });
      return { correct: r.correct, expected: answer, note: (r as { feedback?: string }).feedback ?? r.note, weight: 1, right: r.correct ? 1 : 0 };
    }
    case 'match': {
      const pairs = new Map((Array.isArray(a.pairs) ? a.pairs : []).map(([l, r]) => [String(l), String(r)]));
      const truth = k.pairs as Record<string, string>;
      const vocab = k.vocab as Record<string, string>;
      const wrong = Object.keys(truth).filter((l) => pairs.get(l) !== truth[l]).map((l) => vocab[l]);
      const total = Object.keys(truth).length;
      return { correct: wrong.length === 0, expected: Object.values(vocab).join(','), weight: total, right: total - wrong.length, wrongIds: wrong };
    }
  }
}

export async function answerItem(user: AuthUser, sid: string, a: AnswerInput) {
  const { s, items } = await loadSession(user, sid);
  const it = items[a.item];
  if (!it) throw notFound();
  if (s.finished_at) throw conflict('session_finished');
  const [row, done] = await Promise.all([
    rowFor(it.vocabId),
    get<{ correct: number; expected: string }>(q(), 'SELECT correct, expected FROM practice_answers WHERE session_id = ? AND item = ?', [sid, a.item]),
  ]);
  const word = vocabOut(row, true, sessionLevel(s));
  if (done) return { alreadyAnswered: true, correct: Boolean(done.correct), expected: done.expected, word };
  const g = gradeItem(it, row, user, a);
  // The answer and the session's counters are written in one atomic batch (one round trip): the counters only move
  // when this request's answer row is the one stored, so a double submit can never count twice.
  const aid = id();
  const res = await batch(q(), [
    { sql: `INSERT OR IGNORE INTO practice_answers (id, session_id, user_id, item, vocab_id, exercise, answer, expected, correct, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, args: [
      aid, sid, user.id, a.item, it.kind === 'match' ? null : it.vocabId, it.kind,
      it.kind === 'match' ? JSON.stringify({ wrong: g.wrongIds }) : it.kind === 'build' ? JSON.stringify(a.order ?? []) : it.kind === 'tones' ? JSON.stringify(a.tones ?? []) : (a.answer ?? String(a.grade ?? '')).toString().slice(0, 300),
      g.expected.slice(0, 300), g.correct ? 1 : 0, isoNow(),
    ] },
    { sql: 'UPDATE practice_sessions SET answered = answered + ?, correct = correct + ? WHERE id = ? AND EXISTS (SELECT 1 FROM practice_answers WHERE id = ?)', args: [g.weight, g.right, sid, aid] },
  ]);
  if (!res[0].rowsAffected) return { alreadyAnswered: true, correct: g.correct, expected: g.expected, word };

  // Spaced repetition: flashcards grade (and create) their card; auto-graded exercises only update cards that already exist.
  const at = new Date();
  let card: { due: string; state: number } | null = null;
  if (isReplay(s)) {
    // mistake review: answers are logged for the summary only; the schedule is untouched
  } else if (it.kind === 'flashcard' && it.direction) {
    const r = await reviewDirect(q(), user.id, it.vocabId, it.direction, g.grade!, { sessionId: sid, durationMs: a.durationMs ?? null, at, create: true });
    if (r) card = { due: r.card.due, state: r.card.state };
  } else if (it.kind === 'match') {
    const vocab = it.key.vocab as Record<string, string>;
    const wrong = new Set(g.wrongIds);
    for (const vid of Object.values(vocab)) await reviewDirect(q(), user.id, vid, 'target_meaning', wrong.has(vid) ? 1 : 3, { sessionId: sid, at });
  } else if (it.srs) {
    const r = await reviewDirect(q(), user.id, it.vocabId, it.srs, g.correct ? 3 : 1, { sessionId: sid, durationMs: a.durationMs ?? null, at });
    if (r) card = { due: r.card.due, state: r.card.state };
  }
  let words: unknown;
  if (it.kind === 'match') words = await Promise.all(g.wrongIds!.map(async (vid) => vocabOut(await rowFor(vid), true, sessionLevel(s))));
  return { exercise: it.kind, correct: g.correct, expected: g.expected, note: g.note, evaluation: g.evaluation ? { verdict: g.evaluation.verdict, reason: g.evaluation.reason, matched: g.evaluation.matched, taught: g.evaluation.taught } : undefined, right: g.right, total: g.weight, wrong: it.kind === 'match' ? words : undefined, word, card };
}

/** Flashcard back: fetched on flip so answers are never in the session payload. */
export async function revealItem(user: AuthUser, sid: string, n: number) {
  const { s, items } = await loadSession(user, sid);
  const it = items[n];
  if (!it || it.kind !== 'flashcard') throw notFound();
  const word = vocabOut(await rowFor(it.vocabId), true, sessionLevel(s));
  const note = await get<{ note: string; mnemonic: string }>(q(), 'SELECT note, mnemonic FROM word_notes WHERE user_id = ? AND vocab_id = ?', [user.id, it.vocabId]);
  // The real next due time for each grade, from the card's current state (a card that does not exist yet starts as a new card).
  // Mistake review schedules nothing, so it shows no intervals.
  const at = new Date();
  const found = it.direction ? await getCard(q(), user.id, it.vocabId, it.direction) : null;
  const intervals = isReplay(s) ? null : await previewIntervals(found?.card ?? newCard(at), at);
  return { vocabId: it.vocabId, word, note: note ?? null, cards: await cardsForWord(q(), user.id, it.vocabId), intervals, replay: isReplay(s) };
}

export async function finishSession(user: AuthUser, sid: string) {
  const { s } = await loadSession(user, sid);
  const replay = isReplay(s);
  const answers = await all<{ item: number; vocab_id: string | null; exercise: string; answer: string; correct: number; created_at: string }>(q(), 'SELECT item, vocab_id, exercise, answer, correct, created_at FROM practice_answers WHERE session_id = ? ORDER BY item', [sid]);
  let xp = Number(s.xp);
  if (!s.finished_at) {
    const day = dayInTz(user.timezone);
    if (!replay && Number(s.answered) >= PRACTICE_XP_MIN_ANSWERS) {
      const used = Number((await get<{ n: number }>(q(), "SELECT COUNT(*) AS n FROM xp_events WHERE user_id = ? AND kind = 'practice_session' AND day = ?", [user.id, day]))?.n ?? 0);
      if (used < PRACTICE_XP_SESSIONS_PER_DAY) xp = await awardXp(q(), user.id, 'practice_session', `${day}:${used + 1}`, day);
    }
    const closed = await run(q(), 'UPDATE practice_sessions SET finished_at = ?, xp = ? WHERE id = ? AND finished_at IS NULL', [isoNow(), xp, sid]);
    // A parallel finish closed it first: report the XP that one stored.
    if (!closed) xp = Number((await get<{ xp: number }>(q(), 'SELECT xp FROM practice_sessions WHERE id = ?', [sid]))?.xp ?? 0);
  }
  const wrongIds = new Set<string>();
  for (const a of answers) {
    if (a.correct) continue;
    if (a.exercise === 'match') for (const v of json<{ wrong?: string[] }>(a.answer, {}).wrong ?? []) wrongIds.add(v);
    else if (a.vocab_id) wrongIds.add(a.vocab_id);
  }
  const mistakes = [];
  for (const vid of wrongIds) mistakes.push(vocabOut(await rowFor(vid), true, sessionLevel(s)));
  const goal = await goalStatus(user);
  // Flashcards store the grade they were given (1-4); every other exercise is right or wrong.
  const result = { remembered: 0, difficult: 0, incorrect: 0 };
  for (const a of answers) {
    const g = a.exercise === 'flashcard' ? Number(a.answer) : a.correct ? 3 : 1;
    if (g >= 3) result.remembered++;
    else if (g === 2) result.difficult++;
    else result.incorrect++;
  }
  const last = answers.reduce((m, a) => (a.created_at > m ? a.created_at : m), s.started_at);
  const vids = [...new Set(answers.map((a) => a.vocab_id).filter((x): x is string => Boolean(x)))];
  const upcoming = { soon: 0, week: 0, later: 0, dueNow: (await dueCounts(q(), user.id))[s.lang] ?? 0 };
  if (vids.length && !replay) {
    const now = Date.now();
    for (const c of await all<{ due: string }>(q(), `SELECT due FROM srs_cards WHERE user_id = ? AND suspended = 0 AND vocab_id IN (${placeholders(vids.length)})`, [user.id, ...vids])) {
      const d = new Date(c.due).getTime() - now;
      if (d <= 86_400_000) upcoming.soon++;
      else if (d <= 7 * 86_400_000) upcoming.week++;
      else upcoming.later++;
    }
  }
  const fresh = Number((await get<{ n: number }>(q(), 'SELECT COUNT(*) AS n FROM srs_reviews WHERE session_id = ? AND state_before = 0', [sid]))?.n ?? 0);
  return {
    id: sid, lang: s.lang, mode: s.mode, replay, answered: Number(s.answered), correct: Number(s.correct), size: Number(s.size), xp, mistakes, mistakeIds: [...wrongIds], goal,
    ...result, durationMs: Math.max(0, new Date(last).getTime() - new Date(s.started_at).getTime()), upcoming, newCards: fresh,
  };
}

// --- collections, goal --------------------------------------------------------------------------------------------------------
export async function listCollections(user: AuthUser) {
  return (await all<{ id: string; name: string; lang: string; n: number }>(q(), `SELECT c.id, c.name, c.lang, COUNT(ci.vocab_id) AS n FROM practice_collections c
      LEFT JOIN practice_collection_items ci ON ci.collection_id = c.id WHERE c.user_id = ? GROUP BY c.id ORDER BY c.created_at`, [user.id])).map((c) => ({ ...c, n: Number(c.n) }));
}
export async function createCollection(user: AuthUser, name: string, lang: unknown, vocabIds: string[] = []) {
  const l = await requireLang(user, lang);
  const count = Number((await get<{ n: number }>(q(), 'SELECT COUNT(*) AS n FROM practice_collections WHERE user_id = ?', [user.id]))?.n ?? 0);
  if (count >= 50) throw conflict('too_many_collections');
  const cid = id();
  await run(q(), 'INSERT INTO practice_collections (id, user_id, name, lang, created_at) VALUES (?, ?, ?, ?, ?)', [cid, user.id, name, l, isoNow()]);
  if (vocabIds.length) await addToCollection(user, cid, vocabIds);
  return { id: cid, name, lang: l };
}
async function ownCollection(user: AuthUser, cid: string) {
  const c = await get<{ id: string; name: string; lang: string }>(q(), 'SELECT id, name, lang FROM practice_collections WHERE id = ? AND user_id = ?', [cid, user.id]);
  if (!c) throw notFound();
  return c;
}
export async function renameCollection(user: AuthUser, cid: string, name: string) {
  await ownCollection(user, cid);
  await run(q(), 'UPDATE practice_collections SET name = ? WHERE id = ? AND user_id = ?', [name, cid, user.id]);
}
export async function deleteCollection(user: AuthUser, cid: string) {
  await ownCollection(user, cid);
  await run(q(), 'DELETE FROM practice_collection_items WHERE collection_id = ?', [cid]);
  await deleteRows(q(), 'practice_collections', 'id = ? AND user_id = ?', [cid, user.id]);
}
export async function addToCollection(user: AuthUser, cid: string, vocabIds: string[]) {
  const c = await ownCollection(user, cid);
  let added = 0;
  for (const vid of vocabIds.slice(0, 200)) {
    const v = await get<{ lang: string }>(q(), 'SELECT lang FROM vocabulary WHERE id = ?', [vid]);
    if (!v || v.lang !== c.lang) throw bad('invalid_field', { field: 'vocabIds' });
    added += await run(q(), 'INSERT OR IGNORE INTO practice_collection_items (collection_id, vocab_id, added_at) VALUES (?, ?, ?)', [cid, vid, isoNow()]);
  }
  return { added };
}
export async function removeFromCollection(user: AuthUser, cid: string, vid: string) {
  await ownCollection(user, cid);
  await run(q(), 'DELETE FROM practice_collection_items WHERE collection_id = ? AND vocab_id = ?', [cid, vid]);
}
export async function collectionWords(user: AuthUser, cid: string) {
  await ownCollection(user, cid);
  const open = await openToday(user);
  return (await all<VocabRow>(q(), `SELECT v.* FROM practice_collection_items ci JOIN vocabulary v ON v.id = ci.vocab_id WHERE ci.collection_id = ? ORDER BY v.lemma`, [cid]))
    .map((r) => vocabOut(r, !open.has(r.id)));
}

export async function getGoal(user: AuthUser) {
  return Number((await get<{ daily_cards: number }>(q(), 'SELECT daily_cards FROM practice_goals WHERE user_id = ?', [user.id]))?.daily_cards ?? 20);
}
export async function setGoal(user: AuthUser, dailyCards: number) {
  if (!Number.isInteger(dailyCards) || dailyCards < 5 || dailyCards > 200) throw bad('invalid_field', { field: 'dailyCards' });
  await run(q(), `INSERT INTO practice_goals (user_id, daily_cards, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET daily_cards = excluded.daily_cards, updated_at = excluded.updated_at`, [user.id, dailyCards, isoNow()]);
}
/** Cards reviewed today in the user's own time zone. */
async function reviewedOn(user: AuthUser, day: string): Promise<number> {
  const rows = await all<{ reviewed_at: string }>(q(), 'SELECT reviewed_at FROM srs_reviews WHERE user_id = ? AND reviewed_at >= ?', [user.id, `${addDays(day, -1)}T00:00:00Z`]);
  return rows.filter((r) => dayInTz(user.timezone, new Date(r.reviewed_at)) === day).length;
}
async function goalStatus(user: AuthUser) {
  return { dailyCards: await getGoal(user), doneToday: await reviewedOn(user, dayInTz(user.timezone)) };
}

// --- overview + stats ---------------------------------------------------------------------------------------------------------
export async function overview(user: AuthUser, langIn?: string) {
  const lang = await requireLang(user, langIn ?? user.active_lang);
  const at = new Date();
  const day = dayInTz(user.timezone);
  const open = await openToday(user);
  const count = async (sql: string, args: (string | number)[]) => Number((await get<{ n: number }>(q(), sql, args))?.n ?? 0);
  // Independent reads run concurrently: on a remote database each one is a network round trip.
  const [answeredToday, studied, known, favorites, difficult, cards, dueByLang, level, mistakes, recent, goal, posList, collections] = await Promise.all([
    count(`SELECT COUNT(*) AS n FROM daily_words dw JOIN daily_assignments da ON da.id = dw.assignment_id WHERE da.user_id = ? AND da.lang = ? AND da.day = ? AND dw.status <> 'new'`, [user.id, lang, day]),
    count('SELECT COUNT(*) AS n FROM user_vocab uv JOIN vocabulary v ON v.id = uv.vocab_id WHERE uv.user_id = ? AND v.lang = ?', [user.id, lang]),
    count('SELECT COUNT(*) AS n FROM user_vocab uv JOIN vocabulary v ON v.id = uv.vocab_id WHERE uv.user_id = ? AND v.lang = ? AND uv.known = 1', [user.id, lang]),
    count('SELECT COUNT(*) AS n FROM word_favorites wf JOIN vocabulary v ON v.id = wf.vocab_id WHERE wf.user_id = ? AND v.lang = ?', [user.id, lang]),
    count(`SELECT COUNT(DISTINCT vocab_id) AS n FROM (
      SELECT vocab_id FROM srs_cards WHERE user_id = ?1 AND lapses > 0 AND lang = ?2
      UNION ALL SELECT vocab_id FROM practice_answers WHERE user_id = ?1 AND correct = 0 AND vocab_id LIKE ?2 || ':%'
      UNION ALL SELECT vocab_id FROM word_attempts WHERE user_id = ?1 AND verdict IN ('incorrect','revealed') AND vocab_id LIKE ?2 || ':%')`, [user.id, lang]),
    count('SELECT COUNT(*) AS n FROM srs_cards WHERE user_id = ? AND lang = ?', [user.id, lang]),
    dueCounts(q(), user.id, at),
    get<{ level: string }>(q(), 'SELECT level FROM user_languages WHERE user_id = ? AND lang = ?', [user.id, lang]).then((r) => r!.level),
    count(`SELECT COUNT(*) AS n FROM vocabulary v WHERE v.lang = ?2 AND v.id IN (${MISTAKE_IDS})`, [user.id, lang, since(at, MISTAKE_DAYS)]),
    count('SELECT COUNT(*) AS n FROM user_vocab uv JOIN vocabulary v ON v.id = uv.vocab_id WHERE uv.user_id = ? AND v.lang = ? AND uv.first_seen_day >= ?', [user.id, lang, addDays(day, -RECENT_DAYS)]),
    goalStatus(user),
    all<{ pos: string; n: number }>(q(), 'SELECT v.pos, COUNT(*) AS n FROM user_vocab uv JOIN vocabulary v ON v.id = uv.vocab_id WHERE uv.user_id = ? AND v.lang = ? GROUP BY v.pos ORDER BY n DESC', [user.id, lang]),
    listCollections(user),
  ]);
  // these two depend on the level
  const [levelWords, grammar] = await Promise.all([
    cachedVocab(`level-count:${lang}:${level}`, () => count(`SELECT COUNT(*) AS n FROM vocabulary WHERE lang = ? AND level IN (${placeholders(levelsUpTo(lang, level).length)})`, [lang, ...levelsUpTo(lang, level)])),
    grammarSupport(lang, level),
  ]);
  return {
    lang, level, levels: LANGUAGES[lang].levels, due: dueByLang[lang] ?? 0, dueByLang, cards, goal, collections: collections.filter((c) => c.lang === lang),
    counts: { today: answeredToday, studied, known, favorites, difficult, level: levelWords, due: dueByLang[lang] ?? 0, recent, mistakes },
    grammar: Object.fromEntries(GRAMMAR_TASKS.map((t) => [t, grammar[t] >= GRAMMAR_MIN_WORDS ? grammar[t] : 0])) as Record<GrammarTask, number>,
    recommendation: recommend({ due: dueByLang[lang] ?? 0, mistakes, difficult, recent, studied, goal }),
    pending: open.size, posList: posList.map((p) => ({ pos: p.pos, n: Number(p.n) })),
  };
}

export async function stats(user: AuthUser) {
  const at = new Date();
  const day = dayInTz(user.timezone);
  const since30 = new Date(at.getTime() - 30 * 86_400_000).toISOString();
  const lang = `substr(vocab_id, 1, instr(vocab_id, ':') - 1)`;
  const total = Number((await get<{ n: number }>(q(), 'SELECT COUNT(*) AS n FROM srs_reviews WHERE user_id = ?', [user.id]))?.n ?? 0);
  const acc = await get<{ ok: number; n: number }>(q(), 'SELECT SUM(grade >= 2) AS ok, COUNT(*) AS n FROM srs_reviews WHERE user_id = ? AND reviewed_at >= ?', [user.id, since30]);
  const ret = await all<{ lang: string; ok: number; n: number }>(q(), `SELECT ${lang} AS lang, SUM(grade >= 2) AS ok, COUNT(*) AS n FROM srs_reviews WHERE user_id = ? AND state_before = 2 AND reviewed_at >= ? GROUP BY lang`, [user.id, since30]);
  const cards = await all<{ lang: string; n: number; learned: number; mature: number; due: number }>(q(),
    'SELECT lang, COUNT(*) AS n, SUM(state = 2) AS learned, SUM(state = 2 AND stability >= 21) AS mature, SUM(due <= ?2 AND suspended = 0) AS due FROM srs_cards WHERE user_id = ?1 GROUP BY lang', [user.id, at.toISOString()]);
  // Starts from the learner's own lapses and wrong answers (index searches), not from the whole vocabulary table:
  // the earlier LEFT JOIN form scanned every vocabulary row (~25,000) on each call.
  const hard = await all<{ vocab_id: string; lemma: string; lang: string; lapses: number; wrong: number }>(q(), `
      SELECT v.id AS vocab_id, v.lemma, v.lang, x.lapses, x.wrong FROM (
        SELECT vocab_id, SUM(lapses) AS lapses, SUM(wrong) AS wrong FROM (
          SELECT vocab_id, lapses, 0 AS wrong FROM srs_cards WHERE user_id = ?1 AND lapses > 0
          UNION ALL
          SELECT vocab_id, 0, 1 FROM practice_answers WHERE user_id = ?1 AND correct = 0 AND vocab_id IS NOT NULL
        ) GROUP BY vocab_id
      ) x JOIN vocabulary v ON v.id = x.vocab_id
      ORDER BY x.lapses * 2 + x.wrong DESC, v.id LIMIT 8`, [user.id]);
  const recent = await all<{ id: string; lang: string; mode: string; answered: number; correct: number; xp: number; started_at: string }>(q(),
    'SELECT id, lang, mode, answered, correct, xp, started_at FROM practice_sessions WHERE user_id = ? AND finished_at IS NOT NULL AND answered > 0 ORDER BY started_at DESC LIMIT 8', [user.id]);
  const pct = (ok: unknown, n: unknown) => (Number(n) ? Number(ok) / Number(n) : null);
  return {
    reviewedTotal: total, reviewedToday: await reviewedOn(user, day), goal: await getGoal(user),
    accuracy: pct(acc?.ok, acc?.n), reviews30: Number(acc?.n ?? 0), correct30: Number(acc?.ok ?? 0),
    perLang: Object.fromEntries(cards.map((c) => [c.lang, {
      cards: Number(c.n), learned: Number(c.learned), mature: Number(c.mature), due: Number(c.due),
      retention: pct(ret.find((r) => r.lang === c.lang)?.ok, ret.find((r) => r.lang === c.lang)?.n), retentionSample: Number(ret.find((r) => r.lang === c.lang)?.n ?? 0), retentionOk: Number(ret.find((r) => r.lang === c.lang)?.ok ?? 0),
    }])),
    difficult: hard.map((h) => ({ vocabId: h.vocab_id, lemma: h.lemma, lang: h.lang, lapses: Number(h.lapses), wrong: Number(h.wrong) })),
    recent: recent.map((r) => ({ ...r, answered: Number(r.answered), correct: Number(r.correct), xp: Number(r.xp), startedAt: r.started_at })),
  };
}


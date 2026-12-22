import { all, get, id, now, json, db, batch } from '../db.ts';
import { dayInTz } from '../../shared/dates.ts';
import { seededRng, shuffle } from '../../shared/rng.ts';
import { normalizeSentence } from '../../shared/text.ts';
import { SOLO_CHALLENGES_PER_DAY, XP_RULES } from '../../shared/progression.ts';
import { levelIndex, type LangCode } from '../../shared/languages.ts';
import { bad, conflict, notFound } from '../http.ts';
import type { AuthUser } from '../auth.ts';
import { takeAiQuota } from './progress.ts';
import { getProvider, gradeTranslation } from '../ai/index.ts';
import { ensureAssignment, userLevel } from './words.ts';
import { bankFor, sentenceById, type CatalogSentence } from './sentence-catalog.ts';
import { fitsLevel } from '../../shared/difficulty.ts';

interface BankRow { id: string; text: string; translations: string; words: string; length: number; extra?: string | null }
/** A bank sentence as the solo flow uses it, from the shipped catalog or (an older answered sentence) the database. */
interface Sentence { id: string; text: string; translations: Record<string, string[]>; words: string[]; length: number; extra: { pinyin?: string; ruby?: unknown } }

const fromCatalog = (s: CatalogSentence): Sentence => ({
  id: s.id, text: s.text, translations: s.translations, words: s.words ?? [], length: s.length ?? [...s.text].length,
  extra: s.pinyin || s.ruby ? { pinyin: s.pinyin, ruby: s.ruby } : {},
});
const fromRow = (r: BankRow): Sentence => ({
  id: r.id, text: r.text, translations: json(r.translations, {}), words: json(r.words, []), length: Number(r.length), extra: json(r.extra ?? null, {}),
});

/** Sentences by id: the shipped catalog first, the database only for ids the catalog no longer has (retired content). */
async function sentencesById(lang: LangCode, ids: string[]): Promise<Map<string, Sentence>> {
  const out = new Map<string, Sentence>();
  const missing: string[] = [];
  for (const i of ids) {
    const s = sentenceById(lang, i);
    if (s) out.set(i, fromCatalog(s));
    else missing.push(i);
  }
  if (missing.length)
    for (const r of await all<BankRow>(db(), `SELECT id, text, translations, words, length, extra FROM sentence_bank WHERE id IN (${missing.map(() => '?').join(',')})`, missing))
      out.set(r.id, fromRow(r));
  return out;
}

const BEGINNER_LEVELS = 2;
const MAX_NEW_WORDS = 1;
const lemmaOf = (vocabId: string) => vocabId.split(':')[1] ?? vocabId;
/** How many words of a sentence are new to a learner who knows `known` (lemmas). */
export const newWords = (s: Pick<CatalogSentence, 'rare'>, known: ReadonlySet<string>): number =>
  (s.rare ?? []).filter((w) => !w.split('|').some((l) => known.has(l))).length;

/** From the third level up: today's words, then near the learner's level, then easier. */
function levelOrder(fitting: readonly CatalogSentence[], todays: ReadonlySet<string>, L: number, rng: () => number): CatalogSentence[] {
  const withWord = new Set(fitting.filter((s) => s.words?.some((w) => todays.has(w))));
  const others = fitting.filter((s) => !withWord.has(s));
  const near = shuffle(others.filter((s) => (s.grade?.lv ?? 0) >= L - 1).slice(0, 400), rng);
  const easier = shuffle(others.filter((s) => (s.grade?.lv ?? 0) < L - 1).slice(0, 200), rng);
  return [...shuffle([...withWord].slice(0, 80), rng), ...near, ...easier];
}

/** Lowest tier first; shuffled within a tier. Curated sentences are written for the first level, so they lead there. */
function beginnerOrder(fitting: readonly CatalogSentence[], todays: ReadonlySet<string>, known: ReadonlySet<string>, L: number, rng: () => number): CatalogSentence[] {
  const tier = (s: CatalogSentence) => {
    const n = newWords(s, known);
    if (n > MAX_NEW_WORDS) return 10 + n;
    const today = s.words?.some((w) => todays.has(w)) ?? false;
    const curated = L === 0 && s.source === 'ordlek';
    return today ? (curated ? 0 : n === 0 ? 1 : 3) : curated ? 2 : 4 + n;
  };
  const tiers = new Map<number, CatalogSentence[]>();
  for (const s of fitting) { const t = tier(s); (tiers.get(t) ?? tiers.set(t, []).get(t)!).push(s); }
  return [...tiers.keys()].sort((a, b) => a - b).flatMap((t) => shuffle(tiers.get(t)!, rng));
}

/**
 * Prewritten challenges from the shipped sentence bank (Tatoeba + curated drafts). Deterministic per user-day.
 * Only sentences graded as fitting the learner's level are offered (shared/difficulty.ts `fitsLevel`); when fewer fit
 * than the daily count, fewer are shown, and when none fit, `empty` says why. Never a harder sentence as a fallback.
 * Beginners (first two levels): at most one word the learner has not met and that is not a very common one, besides
 * today's words. Order at the first level: today's words with nothing else new, curated sentences, then the other
 * Tatoeba sentences. A sentence with more new words (still graded for the level) is only used when nothing better is left.
 * From the third level: sentences with today's words, then sentences near the learner's level.
 */
export async function soloChallenges(user: AuthUser, lang: LangCode) {
  const q = db();
  const { assignmentId, day } = await ensureAssignment(user, lang);
  const [todays, done, level, met] = await Promise.all([
    all<{ vocab_id: string }>(q, 'SELECT vocab_id FROM daily_words WHERE assignment_id = ?', [assignmentId]).then((r) => new Set(r.map((x) => x.vocab_id))),
    all<{ bank_id: string; day: string; answer: string; verdict: string; method: string; feedback: string | null }>(
      q, 'SELECT bank_id, day, answer, verdict, method, feedback FROM solo_attempts WHERE user_id = ?', [user.id]),
    userLevel(q, user.id, lang),
    // Words met before today (today's come from the assignment), so the day's choice does not shift while practising.
    all<{ vocab_id: string }>(q, 'SELECT vocab_id FROM user_vocab WHERE user_id = ? AND vocab_id LIKE ? AND first_seen_day < ?', [user.id, `${lang}:%`, day]),
  ]);
  const L = levelIndex(lang, level);
  const doneIds = new Set(done.map((d) => d.bank_id));
  const todayDone = done.filter((d) => d.day === day);
  const fitting = bankFor(lang).filter((s) => !doneIds.has(s.id) && fitsLevel(lang, L, s.grade));
  const rng = seededRng(`solo:${user.id}:${day}`);
  const need = Math.max(0, SOLO_CHALLENGES_PER_DAY - todayDone.length);
  const known = new Set([...met.map((r) => r.vocab_id), ...todays].map(lemmaOf));
  const order = L < BEGINNER_LEVELS ? beginnerOrder(fitting, todays, known, L, rng) : levelOrder(fitting, todays, L, rng);
  const fresh = order.slice(0, need).map(fromCatalog);
  const doneRows = await sentencesById(lang, todayDone.map((d) => d.bank_id));
  const challenges = [
    ...todayDone.flatMap((a) => {
      const r = doneRows.get(a.bank_id);
      if (!r) return [];
      return [{ id: r.id, text: r.text, ...r.extra, done: true, answer: a.answer, verdict: a.verdict, method: a.method, feedback: json(a.feedback, null), references: refs(r, user) }];
    }),
    ...fresh.map((r) => ({ id: r.id, text: r.text, ...r.extra, done: false })),
  ];
  // `empty`: nothing to offer today. 'none_at_level' = no sentence in the bank fits this level yet;
  // 'all_done' = every fitting sentence has been answered before.
  const empty = challenges.length ? null : bankFor(lang).some((s) => fitsLevel(lang, L, s.grade)) ? 'all_done' : 'none_at_level';
  return { day, level, challenges, empty };
}

function refs(r: Sentence, user: AuthUser) {
  const t = r.translations;
  return t[user.translation_lang]?.length ? t[user.translation_lang] : t.en ?? [];
}

export async function answerSolo(user: AuthUser, lang: LangCode, bankId: string, answer: string) {
  const q = db();
  const day = dayInTz(user.timezone);
  const row = (await sentencesById(lang, [bankId])).get(bankId);
  if (!row) throw notFound();
  const references = refs(row, user);
  // A retry of an answer the server already stored (lost response, double click) gets the stored result, not an error.
  const prior = await get<AttemptRow>(q, 'SELECT answer, verdict, method, feedback FROM solo_attempts WHERE user_id = ? AND bank_id = ?', [user.id, bankId]);
  if (prior) return attemptOut(prior, references);
  // Only today's offered challenges can be answered; otherwise any bank id would reveal its reference translations.
  const offered = await soloChallenges(user, lang);
  if (!offered.challenges.some((ch) => ch.id === bankId)) throw notFound();
  const today = await get<{ n: number }>(q, 'SELECT COUNT(*) AS n FROM solo_attempts WHERE user_id = ? AND day = ?', [user.id, day]);
  if (Number(today?.n ?? 0) >= SOLO_CHALLENGES_PER_DAY) throw conflict('solo_limit_reached');
  let verdict: string = 'pending';
  let method: 'exact_match' | 'ai' | 'self' = 'self';
  let feedback: unknown = null;
  if (references.some((r) => normalizeSentence(r) === normalizeSentence(answer))) {
    verdict = 'correct';
    method = 'exact_match';
  } else if (getProvider() && (await takeAiQuota(q, user.id, 'solo', day))) {
    try {
      const g = await gradeTranslation({ sentence: row.text, sentenceLang: lang, referenceTranslations: references, learnerTranslation: answer, learnerTranslationLang: user.translation_lang, explainIn: user.ui_lang });
      verdict = g.verdict;
      method = 'ai';
      feedback = g;
    } catch {
      /* falls back to self-assessment */
    }
  }
  // One atomic batch (one round trip): store the attempt, award XP for a decided verdict, read back what is stored.
  // A parallel request that stored first wins; this one returns that stored result.
  // The sentence's database row (the record the attempt references) is created on first answer; an existing row,
  // including production content, is never changed.
  const res = await batch(q, [
    { sql: 'INSERT OR IGNORE INTO sentence_bank (id, lang, text, translations, words, length, retired, extra) VALUES (?, ?, ?, ?, ?, ?, 0, ?)',
      args: [row.id, lang, row.text, JSON.stringify(row.translations), JSON.stringify(row.words), row.length, Object.keys(row.extra).length ? JSON.stringify(row.extra) : null] },
    { sql: 'INSERT OR IGNORE INTO solo_attempts (id, user_id, bank_id, day, answer, verdict, method, feedback, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      args: [id(), user.id, bankId, day, answer, verdict, method, feedback ? JSON.stringify(feedback) : null, now()] },
    xpForDecided(user.id, bankId),
    { sql: 'SELECT answer, verdict, method, feedback FROM solo_attempts WHERE user_id = ? AND bank_id = ?', args: [user.id, bankId] },
  ]);
  return attemptOut(res[3].rows[0] as unknown as AttemptRow, references);
}

/** INSERT OR IGNORE of the solo XP event, only once the attempt has a decided verdict. UNIQUE(user, kind, ref) keeps it single. */
const xpForDecided = (userId: string, bankId: string) => ({
  sql: `INSERT OR IGNORE INTO xp_events (id, user_id, kind, ref, amount, day, created_at)
          SELECT ?, user_id, 'solo_challenge', bank_id, ?, day, ? FROM solo_attempts WHERE user_id = ? AND bank_id = ? AND verdict <> 'pending'`,
  args: [id(), XP_RULES.solo_challenge, now(), userId, bankId],
});

interface AttemptRow { answer: string; verdict: string; method: string; feedback: string | null }
const attemptOut = (a: AttemptRow, references: string[]) => ({ verdict: a.verdict, method: a.method, feedback: json(a.feedback, null), references, answer: a.answer });

/**
 * Self-assessment after seeing the reference translations (used when no AI decided). Idempotent: repeating the same
 * choice returns the stored verdict, so a double click or a retry after a lost response never shows an error.
 * The verdict and the XP are written in one atomic batch.
 */
export async function selfAssessSolo(user: AuthUser, bankId: string, correct: boolean) {
  const wanted = correct ? 'self_correct' : 'self_incorrect';
  // Atomic batch: the conditional UPDATE only changes a pending attempt (an earlier decision stands), the XP insert is
  // idempotent (and also repairs an attempt that was decided without its XP), and the SELECT returns what is stored.
  const res = await batch(db(), [
    { sql: "UPDATE solo_attempts SET verdict = ? WHERE user_id = ? AND bank_id = ? AND verdict = 'pending'", args: [wanted, user.id, bankId] },
    xpForDecided(user.id, bankId),
    { sql: 'SELECT verdict, method FROM solo_attempts WHERE user_id = ? AND bank_id = ?', args: [user.id, bankId] },
  ]);
  const a = res[2].rows[0] as unknown as { verdict: string; method: string } | undefined;
  if (!a) throw bad('answer_first');
  return { verdict: String(a.verdict), method: String(a.method) };
}

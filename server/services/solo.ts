import { all, get, id, now, json, db, batch } from '../db.ts';
import { dayInTz } from '../../shared/dates.ts';
import { seededRng, shuffle } from '../../shared/rng.ts';
import { normalizeSentence } from '../../shared/text.ts';
import { SOLO_CHALLENGES_PER_DAY, XP_RULES } from '../../shared/progression.ts';
import type { LangCode } from '../../shared/languages.ts';
import { bad, conflict, notFound } from '../http.ts';
import type { AuthUser } from '../auth.ts';
import { takeAiQuota } from './progress.ts';
import { getProvider, gradeTranslation } from '../ai/index.ts';
import { ensureAssignment } from './words.ts';

interface BankRow { id: string; text: string; translations: string; words: string; length: number; extra?: string | null }

/**
 * Prewritten challenges from the sentence bank (Tatoeba). Deterministic per user-day; prefers sentences
 * containing today's words, then short sentences. No AI needed to choose them.
 */
export async function soloChallenges(user: AuthUser, lang: LangCode) {
  const q = db();
  const { assignmentId, day } = await ensureAssignment(user, lang);
  const todays = (await all<{ vocab_id: string }>(q, 'SELECT vocab_id FROM daily_words WHERE assignment_id = ?', [assignmentId])).map((r) => r.vocab_id);
  const done = await all<{ bank_id: string; day: string; answer: string; verdict: string; method: string; feedback: string | null }>(
    q, 'SELECT bank_id, day, answer, verdict, method, feedback FROM solo_attempts WHERE user_id = ? AND bank_id LIKE ?', [user.id, '%'],
  );
  const doneIds = new Set(done.map((d) => d.bank_id));
  const todayDone = done.filter((d) => d.day === day);
  const pool = await all<BankRow>(q, 'SELECT id, text, translations, words, length, extra FROM sentence_bank WHERE lang = ? AND retired = 0 ORDER BY length LIMIT 600', [lang]);
  const withWord = pool.filter((p) => !doneIds.has(p.id) && json<string[]>(p.words, []).some((w) => todays.includes(w)));
  const rest = shuffle(pool.filter((p) => !doneIds.has(p.id) && !withWord.includes(p)).slice(0, 80), seededRng(`solo:${user.id}:${day}`));
  const need = Math.max(0, SOLO_CHALLENGES_PER_DAY - todayDone.length);
  const fresh = [...withWord, ...rest].slice(0, need);
  const doneRows = todayDone.length ? await all<BankRow>(q, `SELECT id, text, translations, words, length, extra FROM sentence_bank WHERE id IN (${todayDone.map(() => '?').join(',')})`, todayDone.map((d) => d.bank_id)) : [];
  return {
    day,
    challenges: [
      ...doneRows.map((r) => {
        const a = todayDone.find((d) => d.bank_id === r.id)!;
        return { id: r.id, text: r.text, ...json<object>(r.extra ?? null, {}), done: true, answer: a.answer, verdict: a.verdict, method: a.method, feedback: json(a.feedback, null), references: refs(r, user) };
      }),
      ...fresh.map((r) => ({ id: r.id, text: r.text, ...json<object>(r.extra ?? null, {}), done: false })),
    ],
  };
}

function refs(r: BankRow, user: AuthUser) {
  const t = json<Record<string, string[]>>(r.translations, {});
  return t[user.translation_lang]?.length ? t[user.translation_lang] : t.en ?? [];
}

export async function answerSolo(user: AuthUser, lang: LangCode, bankId: string, answer: string) {
  const q = db();
  const day = dayInTz(user.timezone);
  const row = await get<BankRow>(q, 'SELECT id, text, translations, words, length FROM sentence_bank WHERE id = ? AND lang = ?', [bankId, lang]);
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
  const res = await batch(q, [
    { sql: 'INSERT OR IGNORE INTO solo_attempts (id, user_id, bank_id, day, answer, verdict, method, feedback, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      args: [id(), user.id, bankId, day, answer, verdict, method, feedback ? JSON.stringify(feedback) : null, now()] },
    xpForDecided(user.id, bankId),
    { sql: 'SELECT answer, verdict, method, feedback FROM solo_attempts WHERE user_id = ? AND bank_id = ?', args: [user.id, bankId] },
  ]);
  return attemptOut(res[2].rows[0] as unknown as AttemptRow, references);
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

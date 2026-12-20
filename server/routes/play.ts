import { Hono } from 'hono';
import { all, get, db, json } from '../db.ts';
import { requireAuth, rateLimit, type AppEnv, type AuthUser } from '../auth.ts';
import { bad, readJson, str, oneOf, bool } from '../http.ts';
import { dayInTz, addDays } from '../../shared/dates.ts';
import { isLang, type LangCode } from '../../shared/languages.ts';
import { fold, scoreEntry } from '../../shared/search.ts';
import { answerWord, selfAssessWord, revealWord, markKnownAndReplace, todayWords, setKnown, vocabOut, type VocabRow } from '../services/words.ts';
import { checkSentence, submitSentence, todaysSentence } from '../services/sentences.ts';
import { myMatchesToday, submitTranslation, authorReview, createAppeal, resolveAppeal } from '../services/matches.ts';
import { soloChallenges, answerSolo, selfAssessSolo } from '../services/solo.ts';
import { xpSummary } from '../services/progress.ts';
import { getProvider } from '../ai/index.ts';
import { openWordIds } from '../services/lexicon.ts';
import type { GrammarFeedback } from '../ai/index.ts';

export const play = new Hono<AppEnv>();
play.use('*', requireAuth);

async function activeLang(user: AuthUser, requested?: string): Promise<LangCode> {
  if (requested && isLang(requested)) return requested;
  if (user.active_lang && isLang(user.active_lang)) return user.active_lang;
  const first = await get<{ lang: string }>(db(), 'SELECT lang FROM user_languages WHERE user_id = ? LIMIT 1', [user.id]);
  if (!first || !isLang(first.lang)) throw bad('language_not_set');
  return first.lang;
}

play.get('/today', async (c) => {
  const user = c.get('user');
  const lang = await activeLang(user, c.req.query('lang'));
  const words = await todayWords(user, lang); // may create today's assignment, so it runs first
  // the rest only reads and runs concurrently (each query is a network round trip on a remote database)
  const [sentence, progress, streakToday] = await Promise.all([
    todaysSentence(user, lang),
    xpSummary(db(), user.id, words.day),
    get(db(), 'SELECT 1 FROM day_completions WHERE user_id = ? AND day = ?', [user.id, words.day]),
  ]);
  return c.json({
    lang, ...words,
    sentence,
    progress,
    // This language's personal tasks: all three words handled and a sentence sent. (A finished day in another
    // language must not mark this one done.) Matches are separate and never block completion.
    completed: words.words.every((w) => w.status !== 'new') && Boolean(sentence),
    // The streak counts one finished day in any language.
    streakToday: Boolean(streakToday),
    ai: Boolean(getProvider()),
  });
});

play.post('/today/words/:slot/answer', async (c) => {
  const user = c.get('user');
  const b = await readJson(c.req.raw);
  const lang = await activeLang(user, b.lang as string | undefined);
  const answer = str(b, 'answer', { max: 120 });
  const clientKey = str(b, 'clientKey', { max: 64, optional: true }) || undefined;
  return c.json(await answerWord(user, lang, Number(c.req.param('slot')), answer, clientKey));
});

play.post('/today/words/:slot/self', async (c) => {
  const user = c.get('user');
  const b = await readJson(c.req.raw);
  const lang = await activeLang(user, b.lang as string | undefined);
  return c.json(await selfAssessWord(user, lang, Number(c.req.param('slot')), bool(b, 'correct') ?? false));
});

play.post('/today/words/:slot/reveal', async (c) => {
  const user = c.get('user');
  const b = await readJson(c.req.raw);
  return c.json(await revealWord(user, await activeLang(user, b.lang as string | undefined), Number(c.req.param('slot'))));
});

play.post('/today/words/:slot/known', async (c) => {
  const user = c.get('user');
  const b = await readJson(c.req.raw);
  return c.json(await markKnownAndReplace(user, await activeLang(user, b.lang as string | undefined), Number(c.req.param('slot'))));
});

play.post('/sentences/check', async (c) => {
  const user = c.get('user');
  await rateLimit(`check:${user.id}`, 30, 3600);
  const b = await readJson(c.req.raw);
  const lang = await activeLang(user, b.lang as string | undefined);
  return c.json(await checkSentence(user, lang, str(b, 'vocabId', { max: 120 }), str(b, 'text', { min: 2, max: 400 }), str(b, 'intendedTranslation', { max: 600, optional: true }), bool(b, 'grammar') ?? true));
});

play.post('/sentences', async (c) => {
  const user = c.get('user');
  const b = await readJson(c.req.raw);
  const lang = await activeLang(user, b.lang as string | undefined);
  const fb = b.feedback && typeof b.feedback === 'object' ? (b.feedback as GrammarFeedback) : null;
  return c.json(await submitSentence(user, lang, {
    vocabId: str(b, 'vocabId', { max: 120 }),
    text: str(b, 'text', { min: 2, max: 400 }),
    originalText: str(b, 'originalText', { max: 400, optional: true }),
    intendedTranslation: str(b, 'intendedTranslation', { max: 600 }),
    feedback: fb ? { hasIssues: Boolean(fb.hasIssues), corrected: String(fb.corrected ?? '').slice(0, 400), summary: String(fb.summary ?? '').slice(0, 400), issues: [] } : null,
  }));
});

play.get('/matches/today', async (c) => c.json({ groups: await myMatchesToday(c.get('user')), ai: Boolean(getProvider()) }));

play.post('/matches/:id/translation', async (c) => {
  const user = c.get('user');
  await rateLimit(`translate:${user.id}`, 30, 3600);
  const b = await readJson(c.req.raw);
  return c.json(await submitTranslation(user, c.req.param('id'), str(b, 'text', { max: 600 })));
});

play.post('/translations/:id/review', async (c) => {
  const b = await readJson(c.req.raw);
  await authorReview(c.get('user'), c.req.param('id'), oneOf(b, 'verdict', ['correct', 'incorrect'] as const)!);
  return c.json({ ok: true });
});

play.post('/translations/:id/appeal', async (c) => {
  const b = await readJson(c.req.raw);
  return c.json(await createAppeal(c.get('user'), c.req.param('id'), str(b, 'reason', { min: 5, max: 600 })));
});

play.post('/appeals/:id/resolve', async (c) => {
  const b = await readJson(c.req.raw);
  await resolveAppeal(c.get('user'), c.req.param('id'), oneOf(b, 'verdict', ['correct', 'incorrect'] as const)!);
  return c.json({ ok: true });
});

// Solo ------------------------------------------------------------------------
play.get('/solo', async (c) => {
  const user = c.get('user');
  return c.json(await soloChallenges(user, await activeLang(user, c.req.query('lang'))));
});
play.post('/solo/:id', async (c) => {
  const user = c.get('user');
  const b = await readJson(c.req.raw);
  return c.json(await answerSolo(user, await activeLang(user, b.lang as string | undefined), c.req.param('id'), str(b, 'answer', { max: 600 })));
});
play.post('/solo/:id/self', async (c) => {
  const b = await readJson(c.req.raw);
  return c.json({ ok: true, ...(await selfAssessSolo(c.get('user'), c.req.param('id'), bool(b, 'correct') ?? false)) });
});

// Dictionary --------------------------------------------------------------------
play.get('/dictionary', async (c) => {
  const user = c.get('user');
  const lang = c.req.query('lang');
  const level = c.req.query('level');
  const pos = c.req.query('pos');
  const search = (c.req.query('q') ?? '').trim().slice(0, 60);
  const sort = c.req.query('sort') === 'frequency' ? 'v.freq_rank IS NULL, v.freq_rank' : c.req.query('sort') === 'alpha' ? 'v.lemma' : 'uv.first_seen_day DESC, v.lemma';
  const where = ['uv.user_id = ?'];
  const args: (string | number)[] = [user.id];
  if (lang && isLang(lang)) (where.push('v.lang = ?'), args.push(lang));
  if (level) (where.push('v.level = ?'), args.push(level));
  if (pos) (where.push('v.pos = ?'), args.push(pos));
  if (c.req.query('known') === '1') where.push('uv.known = 1');
  if (c.req.query('favorites') === '1') where.push('EXISTS (SELECT 1 FROM word_favorites f WHERE f.user_id = uv.user_id AND f.vocab_id = v.id)');
  const open = await openWordIds(user);
  const rows = await all<VocabRow & { first_seen_day: string; times_seen: number; times_correct: number; known: number; favorite: number }>(
    db(), `SELECT v.*, uv.first_seen_day, uv.times_seen, uv.times_correct, uv.known,
                  EXISTS (SELECT 1 FROM word_favorites f WHERE f.user_id = uv.user_id AND f.vocab_id = v.id) AS favorite FROM user_vocab uv JOIN vocabulary v ON v.id = uv.vocab_id
            WHERE ${where.join(' AND ')} ORDER BY ${sort} ${search ? '' : 'LIMIT 500'}`, args);
  let shown = rows;
  if (search) {
    // Language-aware matching (shared/search.ts). A Swedish inflected form expands to its lemma ("kan" → "kunna")
    // so Swedish glosses match. Today's unanswered words are only findable by the word itself, never by meaning.
    const expansions = (await all<{ lemma: string }>(db(), `SELECT DISTINCT v.lemma FROM vocabulary v, json_each(v.forms) f
                                                            WHERE v.lang = 'sv' AND f.value = ? LIMIT 5`, [fold(search)])).map((r) => r.lemma);
    shown = rows
      .map((r) => {
        const entry = { lang: r.lang as LangCode, lemma: r.lemma, reading: r.reading, traditional: r.traditional, forms: json<string[]>(r.forms, []), translations: json<Record<string, string[]>>(r.translations, {}) };
        return { r, score: scoreEntry(entry, { raw: search, expansions }, !open.has(r.id) || Boolean(r.known)) };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 200)
      .map((x) => x.r);
  }
  // Only reveal meanings of words the user has actually attempted, revealed or marked known (don't spoil today's open words).
  return c.json({
    entries: shown.map((r) => ({
      ...vocabOut(r, !open.has(r.id) || Boolean(r.known)), firstSeen: r.first_seen_day, timesSeen: r.times_seen, timesCorrect: r.times_correct,
      known: Boolean(r.known), pendingToday: open.has(r.id) && !r.known, favorite: Boolean(r.favorite),
    })),
  });
});

play.get('/dictionary/:id', async (c) => {
  const user = c.get('user');
  const vid = c.req.param('id');
  const v = await get<VocabRow & { known: number; first_seen_day: string }>(db(), 'SELECT v.*, uv.known, uv.first_seen_day FROM user_vocab uv JOIN vocabulary v ON v.id = uv.vocab_id WHERE uv.user_id = ? AND v.id = ?', [user.id, vid]);
  if (!v) return c.json({ error: 'not_found' }, 404);
  const sentences = await all<{ id: string; text: string; intended_translation: string; day: string }>(db(), 'SELECT id, text, intended_translation, day FROM sentences WHERE author_id = ? AND vocab_id = ? ORDER BY day DESC', [user.id, vid]);
  const sources = await all(db(), `SELECT id, name, url, license, attribution FROM vocab_sources WHERE id IN (SELECT value FROM json_each(?))`, [v.sources]);
  const pending = (await openWordIds(user)).has(v.id) && !v.known;
  return c.json({ entry: { ...vocabOut(v, !pending), known: Boolean(v.known), firstSeen: v.first_seen_day, pendingToday: pending }, sentences, sources });
});

play.post('/dictionary/:id/known', async (c) => {
  const b = await readJson(c.req.raw);
  const user = c.get('user');
  // today's open words are marked known via /today/words/:slot/known (which swaps in a new word), not here
  if ((await openWordIds(user)).has(c.req.param('id'))) return c.json({ error: 'word_pending_today' }, 409);
  await setKnown(db(), user.id, c.req.param('id'), bool(b, 'known') ?? true);
  return c.json({ ok: true });
});

// Stats ----------------------------------------------------------------------------
play.get('/stats', async (c) => {
  const user = c.get('user');
  return c.json(await statsFor(user.id, dayInTz(user.timezone)));
});

export async function statsFor(userId: string, today: string) {
  const q = db();
  const from = addDays(today, -182);
  // All independent reads, run concurrently: on a remote database each one is a network round trip.
  const [summary, completedRows, activeRows, startedRow, words, wordAcc, trAcc, matches, points, wins, recentWords, recentMatchRows, perLang] = await Promise.all([
    xpSummary(q, userId, today),
    all<{ day: string }>(q, 'SELECT day FROM day_completions WHERE user_id = ? AND day >= ?', [userId, from]),
    all<{ day: string }>(q, 'SELECT DISTINCT day FROM xp_events WHERE user_id = ? AND day >= ?', [userId, from]),
    get<{ d: string }>(q, 'SELECT MIN(day) AS d FROM daily_assignments WHERE user_id = ?', [userId]),
    get<{ n: number; known: number }>(q, 'SELECT COUNT(*) AS n, SUM(known) AS known FROM user_vocab WHERE user_id = ?', [userId]),
    get<{ ok: number; n: number }>(q, "SELECT SUM(verdict = 'correct') AS ok, COUNT(*) AS n FROM word_attempts WHERE user_id = ? AND verdict <> 'revealed'", [userId]),
    get<{ ok: number; n: number }>(q, `SELECT SUM(e.verdict = 'correct') AS ok, COUNT(*) AS n FROM translations t JOIN evaluations e ON e.translation_id = t.id AND e.is_current = 1
                                                         WHERE t.translator_id = ? AND e.verdict <> 'pending'`, [userId]),
    get<{ n: number }>(q, 'SELECT COUNT(*) AS n FROM translations WHERE translator_id = ?', [userId]),
    get<{ n: number }>(q, 'SELECT COALESCE(SUM(points),0) AS n FROM score_events WHERE user_id = ?', [userId]),
    get<{ n: number }>(q, 'SELECT COUNT(*) AS n FROM weekly_results WHERE user_id = ? AND winner = 1', [userId]),
    // Words first met per week (last 8 weeks, Monday-start), and the latest duel translations, all from stored rows.
    all<{ d: string }>(q, 'SELECT first_seen_day AS d FROM user_vocab WHERE user_id = ? AND first_seen_day >= ?', [userId, addDays(today, -62)]),
    all<{ day: string; lang: string; group_name: string; opponent: string; verdict: string; role: string }>(q,
    `SELECT * FROM (
       SELECT m.day, m.lang, g.name AS group_name, COALESCE(NULLIF(a.display_name, ''), a.username) AS opponent, e.verdict, 'translator' AS role, t.created_at AS at
         FROM translations t JOIN matches m ON m.id = t.match_id JOIN groups g ON g.id = m.group_id
         JOIN sentences s ON s.id = t.sentence_id JOIN users a ON a.id = s.author_id
         LEFT JOIN evaluations e ON e.translation_id = t.id AND e.is_current = 1
        WHERE t.translator_id = ?
       UNION ALL
       SELECT m.day, m.lang, g.name, COALESCE(NULLIF(u.display_name, ''), u.username), e.verdict, 'author', t.created_at
         FROM translations t JOIN matches m ON m.id = t.match_id JOIN groups g ON g.id = m.group_id
         JOIN sentences s ON s.id = t.sentence_id JOIN users u ON u.id = t.translator_id
         LEFT JOIN evaluations e ON e.translation_id = t.id AND e.is_current = 1
        WHERE s.author_id = ?
     ) ORDER BY at DESC LIMIT 10`, [userId, userId]),
    all<{ lang: string; n: number }>(q, "SELECT substr(vocab_id, 1, instr(vocab_id, ':') - 1) AS lang, COUNT(*) AS n FROM user_vocab WHERE user_id = ? GROUP BY lang", [userId]),
  ]);
  const completed = completedRows.map((r) => r.day);
  const active = activeRows.map((r) => r.day);
  const started = startedRow?.d ?? today;
  const monday = (d: string) => addDays(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));
  const thisMonday = monday(today);
  const weeklyWords = Array.from({ length: 8 }, (_, i) => {
    const start = addDays(thisMonday, (i - 7) * 7);
    return { start, words: recentWords.filter((r) => monday(r.d) === start).length };
  });
  const recentMatches = recentMatchRows
    .map((r) => ({ day: r.day, lang: r.lang, group: r.group_name, opponent: r.opponent, role: r.role,
      // a point goes to the translator when correct, to the author when incorrect
      result: !r.verdict || r.verdict === 'pending' ? 'pending' : (r.verdict === 'correct') === (r.role === 'translator') ? 'won' : 'lost' }));
  return {
    ...summary, today, calendar: { from, started, completed, active },
    wordsStudied: Number(words?.n ?? 0), wordsKnown: Number(words?.known ?? 0), wordsPerLang: Object.fromEntries(perLang.map((p) => [p.lang, Number(p.n)])),
    wordAccuracy: Number(wordAcc?.n) ? Number(wordAcc!.ok) / Number(wordAcc!.n) : null,
    translationAccuracy: Number(trAcc?.n) ? Number(trAcc!.ok) / Number(trAcc!.n) : null,
    // the counts behind both percentages, so the UI never shows a bare ratio
    wordAnswers: { ok: Number(wordAcc?.ok ?? 0), n: Number(wordAcc?.n ?? 0) },
    translationAnswers: { ok: Number(trAcc?.ok ?? 0), n: Number(trAcc?.n ?? 0) },
    weeklyWords, recentMatches,
    matchesPlayed: Number(matches?.n ?? 0), totalPoints: Number(points?.n ?? 0), weeklyWins: Number(wins?.n ?? 0),
  };
}

export { json };

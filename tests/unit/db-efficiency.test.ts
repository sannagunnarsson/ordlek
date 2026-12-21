// Database efficiency regressions (Phase 6 audit, scripts/perf/db-audit.ts).
import { describe, expect, it, beforeEach } from 'vitest';
import { freshApp, signup } from './helpers.ts';
import { all, get, setDb } from '../../server/db.ts';
import { instrument } from '../../scripts/perf/lib.ts';

let ctx: Awaited<ReturnType<typeof freshApp>>;
beforeEach(async () => {
  ctx = await freshApp();
});

const plan = async (sql: string, n: number) =>
  (await all<{ detail: string }>(ctx.client, `EXPLAIN QUERY PLAN ${sql}`, Array(n).fill(null))).map((r) => r.detail);

describe('database efficiency', () => {
  it('looks the session up once per request, not once per router', async () => {
    const a = await signup(ctx.app, 'anna');
    const ins = instrument(ctx.client);
    setDb(ins.client);
    for (const path of ['/api/me', '/api/stats', '/api/practice/overview?lang=fr', '/api/lexicon/fr%3Achat%3Anoun', '/api/groups']) {
      ins.take();
      expect((await a.get(path)).status).toBe(200);
      const sessionLookups = [...ins.take().queries.values()].filter((q) => q.sql.includes('FROM sessions s JOIN users u')).reduce((n, q) => n + q.calls, 0);
      expect(sessionLookups, path).toBe(1);
    }
    setDb(ctx.client);
  });

  it.each([
    ['SELECT l.author_id AS a FROM match_links l JOIN matches m ON m.id = l.match_id WHERE m.group_id <> ? AND m.day = ?', 2, 'matches'],
    ["SELECT COUNT(*) FROM translations t JOIN evaluations e ON e.translation_id = t.id AND e.is_current = 1 WHERE t.translator_id = ?", 1, 'evaluations'],
    ['SELECT COUNT(*) FROM weekly_results WHERE user_id = ? AND winner = 1', 1, 'weekly_results'],
    ['SELECT COUNT(*) FROM srs_reviews WHERE session_id = ? AND state_before = 0', 1, 'srs_reviews'],
    ["SELECT i.id FROM group_invites i WHERE i.invited_user_id = ? AND i.status = 'pending'", 1, 'i'],
  ])('uses an index: %s', async (sql, n, table) => {
    const p = await plan(sql, n);
    expect(p.some((d) => d === `SCAN ${table}` || d.startsWith(`SCAN ${table} `) && !d.includes('INDEX'))).toBe(false);
  });

  it('the hardest-words list starts from the learner\'s own rows and ranks a lapse double', async () => {
    const a = await signup(ctx.app, 'anna');
    const uid = (await all<{ id: string }>(ctx.client, "SELECT id FROM users WHERE username = 'anna'"))[0].id;
    await ctx.client.execute({ sql: `INSERT INTO srs_cards (user_id, vocab_id, lang, direction, state, due, stability, difficulty, elapsed_days, scheduled_days, learning_steps, reps, lapses, created_at)
      VALUES (?, 'fr:chat:noun', 'fr', 'target_meaning', 2, '2000-01-01', 1, 5, 0, 1, 0, 3, 2, '2000-01-01')`, args: [uid] });
    await ctx.client.execute({ sql: `INSERT INTO practice_sessions (id, user_id, lang, mode, source, filters, items, size, day, started_at) VALUES ('s1', ?, 'fr', 'flashcards', 'level', '{}', '[]', 3, '2000-01-01', '2000-01-01')`, args: [uid] });
    for (let i = 0; i < 3; i++)
      await ctx.client.execute({ sql: `INSERT INTO practice_answers (id, session_id, user_id, item, vocab_id, exercise, answer, expected, correct, created_at)
        VALUES (?, 's1', ?, ?, 'fr:eau:noun', 'flashcard', 'x', 'y', 0, '2000-01-01')`, args: [`pa${i}`, uid, i] });
    const { difficult } = (await a.get('/api/practice/stats')).data as { difficult: { vocabId: string; lapses: number; wrong: number }[] };
    // chat: 2 lapses -> score 4; eau: 3 wrong answers -> score 3
    expect(difficult.map((d) => [d.vocabId, d.lapses, d.wrong])).toEqual([['fr:chat:noun', 2, 0], ['fr:eau:noun', 0, 3]]);
    const p = await plan(`SELECT v.id FROM (SELECT vocab_id, SUM(lapses) AS lapses, SUM(wrong) AS wrong FROM (SELECT vocab_id, lapses, 0 AS wrong FROM srs_cards WHERE user_id = ?1 AND lapses > 0
      UNION ALL SELECT vocab_id, 0, 1 FROM practice_answers WHERE user_id = ?1 AND correct = 0 AND vocab_id IS NOT NULL) GROUP BY vocab_id) x JOIN vocabulary v ON v.id = x.vocab_id`, 1);
    expect(p.some((d) => /^SCAN v\b/.test(d))).toBe(false);
  });

  it('records a word answer in one round trip and completes the day when the last word is answered', async () => {
    const a = await signup(ctx.app, 'anna');
    const today = (await a.get('/api/today')).data;
    // sentence first, so the last word answer is what completes the day
    const w0 = today.words[0].word;
    expect((await a.post('/api/sentences', { vocabId: w0.id, text: `Le chat mange du pain. ${w0.lemma}`, intendedTranslation: 'The cat eats bread.' })).status).toBe(200);
    await a.post('/api/today/words/0/answer', { answer: 'xyz' });
    await a.post('/api/today/words/1/reveal');
    const before = (await a.get('/api/stats')).data;
    expect(before.streak.current).toBe(0);
    const ins = instrument(ctx.client);
    setDb(ins.client);
    ins.take();
    expect((await a.post('/api/today/words/2/answer', { answer: 'xyz' })).status).toBe(200);
    const b = ins.take();
    setDb(ctx.client);
    expect(b.transactions).toBe(0);
    expect(b.batches).toBe(1);
    const stats = (await a.get('/api/stats')).data;
    expect(stats.streak.current).toBe(1);
    const xp = await all<{ kind: string }>(ctx.client, "SELECT kind FROM xp_events WHERE kind IN ('word_attempt', 'word_correct', 'day_complete') ORDER BY kind");
    expect(xp.filter((x) => x.kind === 'day_complete')).toHaveLength(1);
    expect(xp.filter((x) => x.kind !== 'day_complete')).toHaveLength(3); // one per word: answer, reveal, answer
  });

  it('two simultaneous answers to the same word record one attempt and one XP award', async () => {
    const a = await signup(ctx.app, 'anna');
    const today = (await a.get('/api/today')).data;
    const rs = await Promise.all([a.post('/api/today/words/0/answer', { answer: 'xyz' }), a.post('/api/today/words/0/answer', { answer: 'abc' })]);
    expect(rs.map((r) => r.status)).toEqual([200, 200]);
    const id = today.words[0].word.id;
    expect((await get<{ n: number }>(ctx.client, 'SELECT COUNT(*) AS n FROM word_attempts WHERE vocab_id = ?', [id]))?.n).toBe(1);
    expect((await get<{ n: number }>(ctx.client, "SELECT COUNT(*) AS n FROM xp_events WHERE ref LIKE '%:0'"))?.n).toBe(1);
    // a reveal after the answer changes nothing
    await a.post('/api/today/words/0/reveal');
    expect((await get<{ n: number }>(ctx.client, 'SELECT COUNT(*) AS n FROM word_attempts WHERE vocab_id = ?', [id]))?.n).toBe(1);
  });

  it('concurrent first visits to a group pair everyone exactly once, in one batch per pass', async () => {
    const users = [await signup(ctx.app, 'anna')];
    for (const n of ['bertil', 'cecilia', 'david', 'erik', 'frida']) users.push(await signup(ctx.app, n));
    const g = (await users[0].post('/api/groups', { name: 'Vänner' })).data;
    for (const u of users.slice(1)) expect((await u.post('/api/groups/join', { code: g.inviteCode })).status).toBe(200);
    const ins = instrument(ctx.client);
    setDb(ins.client);
    ins.take();
    const rs = await Promise.all(users.map((u) => u.get('/api/matches/today')));
    const b = ins.take();
    setDb(ctx.client);
    expect(rs.every((r) => r.status === 200)).toBe(true);
    expect(b.transactions).toBe(0);
    const links = await all<{ author_id: string; translator_id: string }>(ctx.client, 'SELECT author_id, translator_id FROM match_links');
    expect(links).toHaveLength(6);
    expect(new Set(links.map((l) => l.author_id)).size).toBe(6);
    expect(new Set(links.map((l) => l.translator_id)).size).toBe(6);
  });

  it('reads the level\'s candidate words once, not once per learner per day', async () => {
    const a = await signup(ctx.app, 'anna');
    const b = await signup(ctx.app, 'bertil');
    const ins = instrument(ctx.client);
    setDb(ins.client);
    ins.take();
    await a.get('/api/today');
    await b.get('/api/today');
    const reads = [...ins.take().queries.values()].filter((q) => q.sql.startsWith('SELECT id, level, freq_rank, pos FROM vocabulary')).reduce((n, q) => n + q.calls, 0);
    setDb(ctx.client);
    expect(reads).toBe(1);
  });
});

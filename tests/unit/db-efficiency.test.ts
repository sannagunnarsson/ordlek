// Database efficiency regressions (Phase 6 audit, scripts/perf/db-audit.ts).
import { describe, expect, it, beforeEach } from 'vitest';
import { freshApp, signup } from './helpers.ts';
import { all, setDb } from '../../server/db.ts';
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
});

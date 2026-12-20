// Regression tests for Today → Results → Optional practice ("I got it" / "I missed it").
// The reported bug: the first self-assessment was saved, the card kept its buttons, and a second click got
// 400 nothing_to_assess, shown as "Something went wrong". These tests pin the server half of the fix.
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { freshApp, signup, type Agent } from './helpers.ts';
import { all, get, run } from '../../server/db.ts';
import { setProvider } from '../../server/ai/index.ts';

let ctx: Awaited<ReturnType<typeof freshApp>>;
beforeEach(async () => {
  setProvider(null);
  ctx = await freshApp();
});
afterEach(() => setProvider(null));

async function answered(a: Agent) {
  const s = (await a.get('/api/solo')).data;
  const id = s.challenges[0].id as string;
  const r = await a.post(`/api/solo/${encodeURIComponent(id)}`, { answer: 'something not in the references' });
  expect(r.status).toBe(200);
  expect(r.data.verdict).toBe('pending');
  return id;
}

const xp = async (username: string) =>
  Number((await get<{ n: number }>(ctx.client, "SELECT COALESCE(SUM(x.amount), 0) AS n FROM xp_events x JOIN users u ON u.id = x.user_id WHERE u.username = ? AND x.kind = 'solo_challenge'", [username]))?.n ?? 0);

describe('optional practice self-assessment', () => {
  it.each([[true, 'self_correct'], [false, 'self_incorrect']])('correct=%s is saved and returned as %s', async (correct, verdict) => {
    const a = await signup(ctx.app, 'anna');
    const id = await answered(a);
    const r = await a.post(`/api/solo/${encodeURIComponent(id)}/self`, { correct });
    expect(r.status).toBe(200);
    expect(r.data).toMatchObject({ ok: true, verdict, method: 'self' });
    const row = await get<{ verdict: string }>(ctx.client, 'SELECT verdict FROM solo_attempts WHERE bank_id = ?', [id]);
    expect(row?.verdict).toBe(verdict);
    expect(await xp('anna')).toBe(8);
    // Reloading the list shows the card as done with the saved verdict.
    const again = (await a.get('/api/solo')).data.challenges.find((c: { id: string }) => c.id === id);
    expect(again).toMatchObject({ done: true, verdict });
  });

  it('a second click (or a retry after a lost response) succeeds, keeps the first verdict and awards XP once', async () => {
    const a = await signup(ctx.app, 'anna');
    const id = await answered(a);
    expect((await a.post(`/api/solo/${encodeURIComponent(id)}/self`, { correct: false })).data.verdict).toBe('self_incorrect');
    const second = await a.post(`/api/solo/${encodeURIComponent(id)}/self`, { correct: false });
    expect(second.status).toBe(200);
    expect(second.data.verdict).toBe('self_incorrect');
    const switched = await a.post(`/api/solo/${encodeURIComponent(id)}/self`, { correct: true });
    expect(switched.status).toBe(200);
    expect(switched.data.verdict).toBe('self_incorrect'); // the first decision stands
    expect(await xp('anna')).toBe(8);
  });

  it('parallel clicks write one verdict and one XP event', async () => {
    const a = await signup(ctx.app, 'anna');
    const id = await answered(a);
    const rs = await Promise.all([true, true, false].map((correct) => a.post(`/api/solo/${encodeURIComponent(id)}/self`, { correct })));
    for (const r of rs) expect(r.status).toBe(200);
    expect(new Set(rs.map((r) => r.data.verdict)).size).toBe(1);
    expect(await xp('anna')).toBe(8);
    expect(await all(ctx.client, "SELECT 1 FROM xp_events WHERE kind = 'solo_challenge' AND ref = ?", [id])).toHaveLength(1);
  });

  it('self-assessing before answering gives a clear error, not a server error', async () => {
    const a = await signup(ctx.app, 'anna');
    const s = (await a.get('/api/solo')).data;
    const r = await a.post(`/api/solo/${encodeURIComponent(s.challenges[0].id)}/self`, { correct: true });
    expect(r.status).toBe(400);
    expect(r.data.error).toBe('answer_first');
  });

  it('a failure while awarding XP leaves the attempt pending, so the learner can retry', async () => {
    const a = await signup(ctx.app, 'anna');
    const id = await answered(a);
    await run(ctx.client, "CREATE TRIGGER fail_xp BEFORE INSERT ON xp_events BEGIN SELECT RAISE(ABORT, 'simulated failure'); END");
    const failed = await a.post(`/api/solo/${encodeURIComponent(id)}/self`, { correct: true });
    expect(failed.status).toBe(500);
    expect((await get<{ verdict: string }>(ctx.client, 'SELECT verdict FROM solo_attempts WHERE bank_id = ?', [id]))?.verdict).toBe('pending');
    await run(ctx.client, 'DROP TRIGGER fail_xp');
    const retry = await a.post(`/api/solo/${encodeURIComponent(id)}/self`, { correct: true });
    expect(retry.status).toBe(200);
    expect(retry.data.verdict).toBe('self_correct');
    expect(await xp('anna')).toBe(8);
  });
});

describe('optional practice answers', () => {
  it('re-sending the same answer returns the stored result instead of a conflict', async () => {
    const a = await signup(ctx.app, 'anna');
    const s = (await a.get('/api/solo')).data;
    const id = s.challenges[0].id as string;
    const first = await a.post(`/api/solo/${encodeURIComponent(id)}`, { answer: 'my answer' });
    const retry = await a.post(`/api/solo/${encodeURIComponent(id)}`, { answer: 'my answer' });
    expect(retry.status).toBe(200);
    expect(retry.data).toMatchObject({ verdict: first.data.verdict, method: first.data.method, answer: 'my answer' });
    expect(await all(ctx.client, 'SELECT 1 FROM solo_attempts WHERE bank_id = ?', [id])).toHaveLength(1);
  });

  it('an exact match awards XP exactly once even when re-sent', async () => {
    const a = await signup(ctx.app, 'anna');
    const s = (await a.get('/api/solo')).data;
    const third = s.challenges[0]; // answered with its own reference: an exact match
    const bank = await get<{ translations: string }>(ctx.client, 'SELECT translations FROM sentence_bank WHERE id = ?', [third.id]);
    const t = JSON.parse(bank!.translations) as Record<string, string[]>;
    const exact = (t.en ?? Object.values(t)[0])[0];
    const r1 = await a.post(`/api/solo/${encodeURIComponent(third.id)}`, { answer: exact });
    const r2 = await a.post(`/api/solo/${encodeURIComponent(third.id)}`, { answer: exact });
    expect(r1.data.verdict).toBe('correct');
    expect(r2.data.verdict).toBe('correct');
    expect(await all(ctx.client, "SELECT 1 FROM xp_events WHERE kind = 'solo_challenge' AND ref = ?", [third.id])).toHaveLength(1);
  });
});

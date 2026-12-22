// Reports about words, sentences and answer checks: who may do what, what is stored, and that nothing changes until an
// administrator decides, after which the decision also survives a new import of the vocabulary.
process.env.ORDLEK_MIGRATIONS_DRAFT = '1';
process.env.ORDLEK_ADMINS = 'siteadmin';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Agent, freshApp, signup as baseSignup } from './helpers.ts';
import { all, get, run } from '../../server/db.ts';
import { setProvider } from '../../server/ai/index.ts';
import { reloadAccepted } from '../../server/services/accept.ts';
import { seedLexicon } from '../../server/scripts/seed-lib.ts';

let ctx: Awaited<ReturnType<typeof freshApp>>;
const signup = async (name: string, lang = 'fr') => {
  await run(ctx.client, "DELETE FROM rate_limits WHERE key LIKE 'register:%'");
  return baseSignup(ctx.app, name, lang);
};
beforeEach(async () => { setProvider(null); ctx = await freshApp(); reloadAccepted(); });
afterEach(() => { setProvider(null); reloadAccepted(); });
const answerReport = { category: 'answer', vocabId: 'fr:chat:noun', exercise: 'daily_meaning', answer: 'Kitty', verdict: 'incorrect' };

describe('sending a report', () => {
  it('stores what the word is, taken from the server, not from the client', async () => {
    const a = await signup('anna');
    expect((await a.post('/api/content-reports', { ...answerReport, comment: 'a cat', lang: 'zh', level: 'C2', expected: 'made up' })).status).toBe(200);
    expect(await get(ctx.client, 'SELECT category, vocab_id, lang, translation_lang, level, exercise, answer, expected, verdict, comment, status FROM content_reports')).toEqual({
      category: 'answer', vocab_id: 'fr:chat:noun', lang: 'fr', translation_lang: 'en', level: 'A1', exercise: 'daily_meaning', answer: 'kitty', expected: 'cat', verdict: 'incorrect', comment: 'a cat', status: 'open',
    });
  });
  it('accepts every category, keeps one row per question, and refuses incomplete ones', async () => {
    const a = await signup('anna');
    for (const category of ['translation', 'missing', 'example', 'difficulty', 'other']) expect((await a.post('/api/content-reports', { category, vocabId: 'fr:chat:noun' })).status, category).toBe(200);
    for (let i = 0; i < 3; i++) await a.post('/api/content-reports', answerReport);
    expect((await get<{ n: number }>(ctx.client, 'SELECT COUNT(*) AS n FROM content_reports'))!.n).toBe(6);
    expect((await a.post('/api/content-reports', { ...answerReport, answer: ' ' })).status).toBe(400);
    expect((await a.post('/api/content-reports', { category: 'nope', vocabId: 'fr:chat:noun' })).status).toBe(400);
    expect((await a.post('/api/content-reports', { category: 'other' })).status).toBe(400);
    expect((await a.post('/api/content-reports', { category: 'other', vocabId: 'fr:nope:noun' })).status).toBe(400);
    expect((await a.post('/api/content-reports', { category: 'other', lang: 'fr', sentenceId: 'nope' })).status).toBe(400);
    expect((await new Agent(ctx.app).post('/api/content-reports', answerReport)).status).toBe(401);
  });
  it('is rate limited, and never gives points or changes the vocabulary', async () => {
    const a = await signup('anna');
    const before = await get(ctx.client, "SELECT translations FROM vocabulary WHERE id = 'fr:chat:noun'");
    let last = 200;
    for (let i = 0; i < 21; i++) last = (await a.post('/api/content-reports', { ...answerReport, answer: `kitty ${i}` })).status;
    expect(last).toBe(429);
    expect(await all(ctx.client, 'SELECT * FROM xp_events')).toHaveLength(0);
    expect(await get(ctx.client, "SELECT translations FROM vocabulary WHERE id = 'fr:chat:noun'")).toEqual(before);
    expect(await all(ctx.client, 'SELECT * FROM vocab_corrections')).toHaveLength(0);
  });
});

describe('reviewing reports', () => {
  async function setup() {
    const a = await signup('anna'), b = await signup('bertil'), admin = await signup('siteadmin');
    await a.post('/api/content-reports', answerReport);
    await b.post('/api/content-reports', { ...answerReport, answer: 'kitty' });
    await b.post('/api/content-reports', { category: 'difficulty', vocabId: 'sv:hus:noun' });
    return { a, b, admin };
  }
  it('is for site administrators only', async () => {
    const { a, admin } = await setup();
    const id = (await get<{ id: string }>(ctx.client, 'SELECT id FROM content_reports LIMIT 1'))!.id;
    expect((await a.get('/api/admin/content/reports')).status).toBe(403);
    expect((await a.post(`/api/admin/content/reports/${id}`, { action: 'accept', value: 'kitty' })).status).toBe(403);
    expect((await a.get('/api/admin/content/corrections')).status).toBe(403);
    expect((await new Agent(ctx.app).get('/api/admin/content/reports')).status).toBe(401);
    const list = await admin.get('/api/admin/content/reports');
    expect(list.data.reports).toHaveLength(3);
    expect(list.data.top).toEqual([{ vocabId: 'fr:chat:noun', lemma: 'chat', lang: 'fr', count: 2 }]);
    expect(JSON.stringify(list.data)).not.toContain('@example.test');
  });
  it('filters by language, category and status', async () => {
    const { admin } = await setup();
    const n = async (q: string) => (await admin.get(`/api/admin/content/reports?${q}`)).data.reports.length;
    expect([await n('lang=sv'), await n('lang=fr'), await n('category=difficulty'), await n('category=answer&lang=sv'), await n('status=rejected'), await n('status=all')]).toEqual([1, 2, 1, 0, 0, 3]);
    expect((await admin.get('/api/admin/content/reports?lang=xx')).status).toBe(400);
  });
  it('approving an answer makes it right from then on, and closes the same report from others', async () => {
    const { admin } = await setup();
    // The daily words are picked at random, so the first slot is set to the word in question.
    const ask = async (name: string) => {
      const u = await signup(name);
      await u.get('/api/today');
      const { id } = (await get<{ id: string }>(ctx.client, 'SELECT id FROM users WHERE username = ?', [name]))!;
      const mine = '(SELECT id FROM daily_assignments WHERE user_id = ?)';
      await run(ctx.client, `UPDATE daily_words SET vocab_id = 'fr:livre:noun' WHERE assignment_id IN ${mine} AND vocab_id = 'fr:chat:noun'`, [id]);
      await run(ctx.client, `UPDATE daily_words SET vocab_id = 'fr:chat:noun' WHERE assignment_id IN ${mine} AND slot = 0`, [id]);
      return (await u.post('/api/today/words/0/answer', { answer: 'kitty', clientKey: name })).data.verdict;
    };
    expect(await ask('before')).toBe('incorrect');
    const r = (await admin.get('/api/admin/content/reports?category=answer')).data.reports[0];
    expect((await admin.post(`/api/admin/content/reports/${r.id}`, { action: 'accept', value: 'kitty' })).status).toBe(200);
    expect(await ask('after')).toBe('correct');
    expect((await admin.get('/api/admin/content/reports?category=answer')).data.reports).toHaveLength(0);
    expect((await admin.post(`/api/admin/content/reports/${r.id}`, { action: 'reject' })).status).toBe(409);
    const c = (await admin.get('/api/admin/content/corrections')).data.corrections;
    expect(c).toMatchObject([{ lemma: 'chat', kind: 'accept', value: 'kitty', translationLang: 'en' }]);
    expect((await admin.req('DELETE', `/api/admin/content/corrections/${c[0].id}`)).status).toBe(200);
    expect(await ask('undone')).toBe('incorrect');
  });
  it('a corrected first translation is shown first and survives a new import', async () => {
    const { a, admin } = await setup();
    await a.post('/api/content-reports', { category: 'translation', vocabId: 'fr:chat:noun' });
    const r = (await admin.get('/api/admin/content/reports?category=translation')).data.reports[0];
    expect((await admin.post(`/api/admin/content/reports/${r.id}`, { action: 'primary', value: 'tomcat' })).status).toBe(200);
    const shown = async () => JSON.parse((await get<{ translations: string }>(ctx.client, "SELECT translations FROM vocabulary WHERE id = 'fr:chat:noun'"))!.translations).en;
    expect((await shown())[0]).toBe('tomcat');
    expect(await shown()).toContain('cat');
    await seedLexicon(ctx.client); // what a deployment with new vocabulary data does
    expect((await shown())[0]).toBe('tomcat');
  }, 60_000);
  it('reject and resolve only close the report', async () => {
    const { admin } = await setup();
    const [x, y] = (await admin.get('/api/admin/content/reports')).data.reports;
    await admin.post(`/api/admin/content/reports/${x.id}`, { action: 'reject' });
    await admin.post(`/api/admin/content/reports/${y.id}`, { action: 'resolve' });
    expect((await admin.get('/api/admin/content/reports?status=rejected')).data.reports).toHaveLength(1);
    expect((await admin.get('/api/admin/content/reports?status=resolved')).data.reports).toHaveLength(1);
    expect(await all(ctx.client, 'SELECT * FROM vocab_corrections')).toHaveLength(0);
  });
});

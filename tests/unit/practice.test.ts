import { describe, expect, it, beforeEach } from 'vitest';
import { freshApp, signup, type Agent } from './helpers.ts';
import { all, get, run } from '../../server/db.ts';

let ctx: Awaited<ReturnType<typeof freshApp>>;
const fr = ['maison', 'manger', 'chat', 'grand', 'eau', 'aller', 'pain', 'beau', 'voir', 'livre'];
const nounIds = ['fr:maison:noun', 'fr:manger:verb', 'fr:chat:noun', 'fr:grand:adjective', 'fr:eau:noun'];

const counts = async () => Object.fromEntries(await Promise.all(['daily_assignments', 'daily_words', 'day_completions', 'score_events', 'matches', 'translations', 'word_attempts', 'user_vocab'].map(async (t) => [t, Number((await get<{ n: number }>(ctx.client, `SELECT COUNT(*) AS n FROM ${t}`))!.n)])));

async function start(a: Agent, body: Record<string, unknown>) {
  const r = await a.post('/api/practice/sessions', { lang: 'fr', mode: 'flashcards', source: 'level', size: 5, ...body });
  return r;
}
async function itemsOf(sid: string) {
  const r = await get<{ items: string }>(ctx.client, 'SELECT items FROM practice_sessions WHERE id = ?', [sid]);
  return JSON.parse(r!.items) as { n: number; kind: string; vocabId: string; key: any; view: any }[];
}

beforeEach(async () => { ctx = await freshApp(); });

describe('practice sessions', () => {
  it('requires login and a language the user studies', async () => {
    const anon = await ctx.app.request('http://localhost/api/practice/overview');
    expect(anon.status).toBe(401);
    const a = await signup(ctx.app, 'pr_lang');
    expect((await start(a, { lang: 'zh' })).status).toBe(400);
  });

  it('never sends answers or word ids to the client, and grades flashcards server-side', async () => {
    const a = await signup(ctx.app, 'pr_flash');
    const s = await start(a, { mode: 'flashcards', source: 'level', size: 5 });
    expect(s.status).toBe(200);
    expect(s.data.items).toHaveLength(5);
    const raw = JSON.stringify(s.data);
    expect(raw).not.toContain('vocabId');
    expect(raw).not.toContain('"key"');
    for (const w of fr) if (s.data.items.every((i: any) => i.front.text !== w)) continue;
    // the back is fetched on flip
    const back = await a.post(`/api/practice/sessions/${s.data.id}/reveal`, { item: 0 });
    expect(back.status).toBe(200);
    expect(back.data.word.translations.en.length).toBeGreaterThan(0);
    const g = await a.post(`/api/practice/sessions/${s.data.id}/answer`, { item: 0, grade: 3 });
    expect(g.data.correct).toBe(true);
    expect(g.data.card.state).toBe(1);
    // answering again is idempotent
    const again = await a.post(`/api/practice/sessions/${s.data.id}/answer`, { item: 0, grade: 1 });
    expect(again.data.alreadyAnswered).toBe(true);
    expect(again.data.correct).toBe(true);
  });

  it('scheduling persists and grades move due dates as expected', async () => {
    const a = await signup(ctx.app, 'pr_sched');
    const add = await a.post('/api/practice/cards', { vocabIds: ['fr:chat:noun', 'fr:eau:noun'] });
    expect(add.data).toMatchObject({ added: 4, cards: 4 });
    expect((await a.post('/api/practice/cards', { vocabIds: ['fr:chat:noun'] })).data.added).toBe(0); // idempotent
    const s = await start(a, { mode: 'flashcards', source: 'words', size: 2, filters: { vocabIds: ['fr:chat:noun', 'fr:eau:noun'] } });
    expect(s.data.size).toBe(2);
    const items = await itemsOf(s.data.id);
    const [i0, i1] = items;
    const good = await a.post(`/api/practice/sessions/${s.data.id}/answer`, { item: 0, grade: 3 });
    const again = await a.post(`/api/practice/sessions/${s.data.id}/answer`, { item: 1, grade: 1 });
    expect(new Date(good.data.card.due).getTime()).toBeGreaterThan(Date.now());
    expect(again.data.correct).toBe(false);
    const rows = await all<{ vocab_id: string; direction: string; reps: number; lapses: number; state: number; due: string; last_review: string }>(ctx.client, 'SELECT * FROM srs_cards WHERE vocab_id IN (?, ?) ORDER BY vocab_id, direction', [i0.vocabId, i1.vocabId]);
    const done = rows.filter((r) => Number(r.reps) > 0);
    expect(done).toHaveLength(2);
    // the log is stored and a "get cards" call reads the persisted schedule back
    expect(Number((await get<{ n: number }>(ctx.client, 'SELECT COUNT(*) AS n FROM srs_reviews'))!.n)).toBe(2);
    const cards = await a.get(`/api/practice/cards/${i0.vocabId}`);
    expect(cards.data.cards.find((c: any) => c.reps > 0).lastReview).toBeTruthy();
  });

  it('review mode serves only due cards, and practised cards are not due again', async () => {
    const a = await signup(ctx.app, 'pr_due');
    await a.post('/api/practice/cards', { vocabIds: ['fr:chat:noun'] });
    const ov = await a.get('/api/practice/overview?lang=fr');
    expect(ov.data.due).toBe(2);
    const s = await start(a, { mode: 'review', size: 10 });
    expect(s.data.size).toBe(2);
    expect(s.data.shrunk).toBe(true);
    await a.post(`/api/practice/sessions/${s.data.id}/answer`, { item: 0, grade: 4 });
    await a.post(`/api/practice/sessions/${s.data.id}/answer`, { item: 1, grade: 4 });
    expect((await a.get('/api/practice/overview?lang=fr')).data.due).toBe(0);
    expect((await start(a, { mode: 'review' })).status).toBe(409); // nothing due
  });

  it('typed translation is graded on the server, without leaking the answer', async () => {
    const a = await signup(ctx.app, 'pr_translate');
    const s = await start(a, { mode: 'translate', source: 'words', size: 1, filters: { vocabIds: ['fr:chat:noun'] } });
    expect(s.data.items[0]).toMatchObject({ kind: 'translate', prompt: 'chat', expect: 'meaning' });
    const wrong = await a.post(`/api/practice/sessions/${s.data.id}/answer`, { item: 0, answer: 'dog' });
    expect(wrong.data.correct).toBe(false);
    expect(wrong.data.expected).toContain('cat');
    const s2 = await start(a, { mode: 'translate', source: 'words', size: 1, filters: { vocabIds: ['fr:chat:noun'] } });
    const right = await a.post(`/api/practice/sessions/${s2.data.id}/answer`, { item: 0, answer: 'the cat' });
    expect(right.data.correct).toBe(true);
  });

  it('match pairs are graded by pair and wrong pairs are reported', async () => {
    const a = await signup(ctx.app, 'pr_match');
    const s = await start(a, { mode: 'match', source: 'words', size: 5, filters: { vocabIds: nounIds } });
    expect(s.data.items).toHaveLength(1);
    const it = (await itemsOf(s.data.id))[0];
    const truth = it.key.pairs as Record<string, string>;
    const perfect = await a.post(`/api/practice/sessions/${s.data.id}/answer`, { item: 0, pairs: Object.entries(truth) });
    expect(perfect.data.correct).toBe(true);
    const s2 = await start(a, { mode: 'match', source: 'words', size: 5, filters: { vocabIds: nounIds } });
    const t2 = (await itemsOf(s2.data.id))[0].key.pairs as Record<string, string>;
    const ls = Object.keys(t2);
    const swapped = ls.map((l, i) => [l, t2[ls[(i + 1) % ls.length]]]);
    const bad = await a.post(`/api/practice/sessions/${s2.data.id}/answer`, { item: 0, pairs: swapped });
    expect(bad.data.correct).toBe(false);
    expect(bad.data.right).toBe(0);
    expect(bad.data.wrong).toHaveLength(ls.length);
  });

  it('small collections shrink gracefully and exercises that cannot be built say so', async () => {
    const a = await signup(ctx.app, 'pr_small');
    const col = await a.post('/api/practice/collections', { name: 'Två ord', lang: 'fr', vocabIds: ['fr:chat:noun', 'fr:eau:noun'] });
    expect(col.status).toBe(200);
    const s = await start(a, { mode: 'flashcards', source: 'collection', size: 20, filters: { collectionId: col.data.id } });
    expect(s.data).toMatchObject({ requested: 20, size: 2, shrunk: true });
    const m = await start(a, { mode: 'match', source: 'collection', size: 10, filters: { collectionId: col.data.id } });
    expect(m.status).toBe(409);
    expect(m.data.error).toBe('no_items');
    const one = await a.post('/api/practice/collections', { name: 'Ett', lang: 'fr', vocabIds: ['fr:pain:noun'] });
    expect((await start(a, { mode: 'flashcards', source: 'collection', size: 5, filters: { collectionId: one.data.id } })).data.size).toBe(1);
  });

  it('collections are private to their owner', async () => {
    const a = await signup(ctx.app, 'pr_own_a');
    const b = await signup(ctx.app, 'pr_own_b');
    const col = await a.post('/api/practice/collections', { name: 'Min', lang: 'fr', vocabIds: ['fr:chat:noun'] });
    expect((await b.get(`/api/practice/collections/${col.data.id}`)).status).toBe(404);
    expect((await b.del(`/api/practice/collections/${col.data.id}`)).status).toBe(404);
    expect((await start(b, { source: 'collection', filters: { collectionId: col.data.id } })).status).toBe(404);
    expect((await b.get('/api/practice/collections')).data.collections).toHaveLength(0);
    // sessions are private too
    const s = await start(a, { size: 5 });
    expect((await b.post(`/api/practice/sessions/${s.data.id}/answer`, { item: 0, grade: 3 })).status).toBe(404);
  });
});

describe('practice never touches the daily flow or leaks open words', () => {
  it("today's unanswered words are excluded from every source and from distractors", async () => {
    const a = await signup(ctx.app, 'pr_leak');
    const today = await a.get('/api/today');
    const open = today.data.words.map((w: any) => w.word) as { id: string; lemma: string }[];
    expect(open).toHaveLength(3);
    const ids = open.map((w) => w.id);
    // asking for them explicitly gives nothing
    expect((await start(a, { source: 'words', filters: { vocabIds: ids } })).status).toBe(409);
    expect((await a.post('/api/practice/cards', { vocabIds: ids })).status).toBe(400);
    expect((await a.post('/api/practice/review', { vocabId: ids[0], direction: 'target_meaning', grade: 3 })).status).toBe(400);
    for (const mode of ['flashcards', 'translate', 'match', 'mixed']) {
      const s = await start(a, { mode, source: 'level', size: 10 });
      expect(s.status).toBe(200);
      const dump = JSON.stringify(s.data);
      for (const w of open) {
        // whole-word match: a plain substring check flags e.g. open word 'eau' inside 'beau'
        expect(dump).not.toMatch(new RegExp(`(^|[^\\p{L}])${w.lemma.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\p{L}]|$)`, 'u'));
      }
      const items = await itemsOf(s.data.id);
      for (const it of items) expect(ids).not.toContain(it.vocabId);
    }
    expect(Number((await get<{ n: number }>(ctx.client, "SELECT COUNT(*) AS n FROM srs_cards"))!.n)).toBe(0);
  });

  it("an answered daily word becomes practisable ('today' source)", async () => {
    const a = await signup(ctx.app, 'pr_today');
    const today = await a.get('/api/today');
    expect((await start(a, { source: 'today' })).status).toBe(409); // nothing answered yet
    await a.post('/api/today/words/0/reveal', { lang: 'fr' });
    const s = await start(a, { source: 'today', size: 5 });
    expect(s.status).toBe(200);
    expect(s.data.size).toBe(1);
    expect(today.data.words[0].status).toBe('new');
  });

  it('practising changes no daily assignment, completion, score, match or translation', async () => {
    const a = await signup(ctx.app, 'pr_iso');
    await a.get('/api/today');
    await a.post('/api/today/words/0/reveal', { lang: 'fr' });
    const before = await counts();
    const dailyBefore = JSON.stringify(await all(ctx.client, 'SELECT * FROM daily_words ORDER BY assignment_id, slot'));
    for (const mode of ['flashcards', 'translate', 'match', 'mixed']) {
      const s = await start(a, { mode, source: 'level', size: 10 });
      for (const it of s.data.items) {
        await a.post(`/api/practice/sessions/${s.data.id}/answer`, { item: it.n, grade: 1, answer: 'x', pairs: [], order: [], tones: [] });
      }
      await a.post(`/api/practice/sessions/${s.data.id}/finish`);
    }
    await a.post('/api/practice/cards', { vocabIds: ['fr:livre:noun'] });
    expect(await counts()).toEqual(before);
    expect(JSON.stringify(await all(ctx.client, 'SELECT * FROM daily_words ORDER BY assignment_id, slot'))).toBe(dailyBefore);
    const stats = (await a.get('/api/stats')).data;
    expect(stats.totalPoints).toBe(0);
    expect(stats.streak.current).toBe(0);
  });
});

describe('practice XP', () => {
  async function finished(a: Agent, answers: number) {
    const s = await start(a, { mode: 'flashcards', source: 'level', size: 10 });
    for (let i = 0; i < answers; i++) await a.post(`/api/practice/sessions/${s.data.id}/answer`, { item: i, grade: 3 });
    return (await a.post(`/api/practice/sessions/${s.data.id}/finish`)).data;
  }

  it('awards a little XP for finished sessions with 5+ answers, at most three a day', async () => {
    const a = await signup(ctx.app, 'pr_xp');
    expect((await finished(a, 4)).xp).toBe(0); // too short
    const first = await finished(a, 5);
    expect(first.xp).toBe(5);
    expect((await finished(a, 6)).xp).toBe(5);
    expect((await finished(a, 7)).xp).toBe(5);
    expect((await finished(a, 8)).xp).toBe(0); // cap
    const events = await all<{ ref: string; amount: number }>(ctx.client, "SELECT ref, amount FROM xp_events WHERE kind = 'practice_session' ORDER BY ref");
    expect(events).toHaveLength(3);
    expect(events.map((e) => e.ref.split(':')[1])).toEqual(['1', '2', '3']);
    // finishing again is idempotent and cannot farm
    const s = await start(a, { mode: 'flashcards', source: 'level', size: 10 });
    for (let i = 0; i < 5; i++) await a.post(`/api/practice/sessions/${s.data.id}/answer`, { item: i, grade: 3 });
    await a.post(`/api/practice/sessions/${s.data.id}/finish`);
    await a.post(`/api/practice/sessions/${s.data.id}/finish`);
    expect(Number((await get<{ n: number }>(ctx.client, "SELECT COUNT(*) AS n FROM xp_events WHERE kind = 'practice_session'"))!.n)).toBe(3);
    expect(Number((await get<{ n: number }>(ctx.client, 'SELECT COUNT(*) AS n FROM score_events'))!.n)).toBe(0);
  });

  it('finish lists mistakes and goal progress; stats report real data', async () => {
    const a = await signup(ctx.app, 'pr_stats');
    const s = await start(a, { mode: 'flashcards', source: 'level', size: 5 });
    for (let i = 0; i < 5; i++) await a.post(`/api/practice/sessions/${s.data.id}/answer`, { item: i, grade: i < 2 ? 1 : 3 });
    const f = (await a.post(`/api/practice/sessions/${s.data.id}/finish`)).data;
    expect(f.mistakes).toHaveLength(2);
    expect(f.goal).toMatchObject({ dailyCards: 20, doneToday: 5 });
    const st = (await a.get('/api/practice/stats')).data;
    expect(st).toMatchObject({ reviewedTotal: 5, reviewedToday: 5 });
    expect(st.difficult.length).toBe(2);
    expect(st.recent).toHaveLength(1);
    expect(st.perLang.fr.cards).toBe(5);
    expect((await a.put('/api/practice/goal', { dailyCards: 30 })).data.dailyCards).toBe(30);
    expect((await a.put('/api/practice/goal', { dailyCards: 2 })).status).toBe(400);
  });
});

describe('Mandarin exercises', () => {
  it('tones and characters require exactly the right answer; homophones are not accepted', async () => {
    const a = await signup(ctx.app, 'pr_zh', 'zh', 'HSK1');
    const rows: [string, string, string][] = [['会', 'huì', 'can'], ['回', 'huí', 'return'], ['汇', 'huì', 'remit'], ['灰', 'huī', 'ash'], ['我们', 'wǒmen', 'we']];
    for (const [lemma, reading, en] of rows) {
      await run(ctx.client, `INSERT INTO vocabulary (id, lang, lemma, reading, pos, level, level_source, freq_rank, translations, forms) VALUES (?, 'zh', ?, ?, 'noun', 'HSK1', 'official', 5, ?, '[]')`,
        [`zh:${lemma}:noun`, lemma, reading, JSON.stringify({ en: [en] })]);
    }
    const t = await a.post('/api/practice/sessions', { lang: 'zh', mode: 'tones', source: 'words', size: 5, filters: { vocabIds: ['zh:我们:noun', 'zh:会:noun'] } });
    expect(t.status).toBe(200);
    const items = await itemsOf(t.data.id);
    const women = items.find((i) => i.vocabId === 'zh:我们:noun')!;
    expect(women.key.tones).toEqual([3, 5]);
    expect((await a.post(`/api/practice/sessions/${t.data.id}/answer`, { item: women.n, tones: [3, 4] })).data.correct).toBe(false);
    const hui = items.find((i) => i.vocabId === 'zh:会:noun')!;
    expect((await a.post(`/api/practice/sessions/${t.data.id}/answer`, { item: hui.n, tones: [4] })).data.correct).toBe(true);

    const c = await a.post('/api/practice/sessions', { lang: 'zh', mode: 'characters', source: 'words', size: 1, filters: { vocabIds: ['zh:会:noun'] } });
    expect(c.status).toBe(200);
    expect(c.data.items[0].options).toContain('会');
    expect(c.data.items[0].options).toContain('汇'); // same toneless reading
    const wrong = await a.post(`/api/practice/sessions/${c.data.id}/answer`, { item: 0, answer: '汇' }); // same pinyin, different word
    expect(wrong.data.correct).toBe(false);
  });
});

import { describe, expect, it, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { freshApp, signup } from './helpers.ts';
import { all, get, run } from '../../server/db.ts';
import { resetGrammarCache } from '../../server/services/practice.ts';
import { recommend, buildItems, grammarEligible, grammarFacts, type Cand, type GenCtx, type PWord, type RecInput } from '../../shared/practice.ts';
import { newCard, previewIntervals, reviewCard } from '../../shared/srs.ts';
import { getGrammar } from '../../shared/grammar.ts';
import { formatInterval, DAY, HOUR, MIN } from '../../src/components/practice/interval.ts';

const none: RecInput = { due: 0, mistakes: 0, difficult: 0, recent: 0, studied: 0, goal: { dailyCards: 20, doneToday: 0 } };

describe('recommendation (real counts, fixed priority)', () => {
  it('prefers scheduled reviews, then mistakes, difficult, recent, goal', () => {
    expect(recommend({ ...none, due: 7, mistakes: 3, difficult: 9, recent: 9, studied: 50 })).toMatchObject({ kind: 'due', mode: 'review', source: 'due', size: 7, replay: false });
    expect(recommend({ ...none, due: 40 }).size).toBe(20);
    expect(recommend({ ...none, mistakes: 4, difficult: 9, studied: 50 })).toMatchObject({ kind: 'mistakes', source: 'mistakes', size: 4, replay: true });
    expect(recommend({ ...none, difficult: 3, recent: 9, studied: 50 })).toMatchObject({ kind: 'difficult', source: 'difficult', replay: false });
    expect(recommend({ ...none, difficult: 2, recent: 3, studied: 50 })).toMatchObject({ kind: 'recent', source: 'recent' });
    expect(recommend({ ...none, studied: 50 })).toMatchObject({ kind: 'goal', source: 'studied', size: 10 });
  });
  it('is honest when nothing is pressing', () => {
    expect(recommend({ ...none, studied: 50, goal: { dailyCards: 20, doneToday: 20 } })).toMatchObject({ kind: 'keep', mode: 'mixed' });
    expect(recommend(none)).toMatchObject({ kind: 'start', source: 'level', size: 5 });
    expect(recommend({ ...none, studied: 3 }).size).toBeLessThanOrEqual(3);
  });
  it('is deterministic and estimates about 20 seconds a card', () => {
    const i = { ...none, due: 12 };
    expect(recommend(i)).toEqual(recommend(i));
    expect(recommend(i).minutes).toBe(4);
  });
});

describe('interval preview comes from the scheduler', () => {
  const t0 = new Date('2026-03-01T09:00:00.000Z');
  it('equals the due date reviewCard produces for each grade, for a new and a mature card', async () => {
    let mature = newCard(t0);
    let now = t0;
    for (let i = 0; i < 4; i++) { mature = await reviewCard(mature, 3, now); now = new Date(mature.due); }
    for (const [card, at] of [[newCard(t0), t0], [mature, now]] as const) {
      const p = await previewIntervals(card, at);
      for (const g of [1, 2, 3, 4] as const) expect(at.getTime() + p[g]).toBe(new Date((await reviewCard(card, g, at)).due).getTime());
    }
    const m = await previewIntervals(mature, now);
    expect(m[1]).toBeLessThan(m[3]);
    expect(m[3]).toBeLessThanOrEqual(m[4]);
    expect(m[4]).toBeGreaterThanOrEqual(DAY);
  });
  it('formats short labels in both UI languages', () => {
    expect(formatInterval(10 * MIN, 'sv')).toBe('10 min');
    expect(formatInterval(MIN / 4, 'en')).toBe('1 min');
    expect(formatInterval(5 * HOUR, 'sv')).toBe('5 tim');
    expect(formatInterval(DAY, 'sv')).toBe('1 dag');
    expect(formatInterval(3 * DAY, 'sv')).toBe('3 dagar');
    expect(formatInterval(3 * DAY, 'en')).toBe('3 days');
    expect(formatInterval(90 * DAY, 'sv')).toBe('3 mån');
  });
});

describe('generic grammar exercises', () => {
  const mk = (lemma: string, pos: string, grammar: unknown): PWord => ({
    id: `fr:${lemma}:${pos}`, lang: 'fr', lemma, reading: null, traditional: null, pos, level: 'A1', forms: [lemma], glosses: { en: [lemma] }, examples: [], grammar,
  });
  const words = [
    mk('maison', 'noun', { gender: 'f', article: 'la', plural: 'maisons' }), mk('chat', 'noun', { gender: 'm', article: 'le', plural: 'chats' }),
    mk('grand', 'adjective', { feminine: 'grande', plural: 'grands', femininePlural: 'grandes' }),
    mk('manger', 'verb', { conjugation: { 'présent': 'je mange, tu manges, il mange, nous mangeons, vous mangez, ils mangent' } }),
    mk('bleu', 'adjective', {}),
  ];
  const grammarOf = (w: PWord) => getGrammar('fr', w.pos, w.grammar, w.lemma);
  const facts = grammarFacts(words.map((w) => ({ pos: w.pos, lemma: w.lemma, grammar: grammarOf(w) })));
  const ctx: GenCtx = { tl: 'en', seed: 'seed', pool: [], grammarOf, facts };
  const cands = (): Cand[] => words.map((word) => ({ word, direction: 'target_meaning' }));

  it('only asks what the data supports (no per-language code)', () => {
    expect(words.map((w) => grammarEligible('gender', w, grammarOf(w)))).toEqual([true, true, false, false, false]);
    expect(buildItems('conjugation', cands(), 5, ctx).items.map((i) => i.vocabId)).toEqual(['fr:manger:verb']);
    expect(buildItems('agreement', cands(), 5, ctx).items.map((i) => i.vocabId)).toEqual(['fr:grand:adjective']);
    expect(buildItems('plural', cands(), 5, ctx).items.length).toBe(2);
    const g = buildItems('gender', cands(), 5, ctx);
    expect(g.items).toHaveLength(2);
    expect(g.skipped).toBe(3);
  });
  it('multiple-choice options are real values from the language and contain the answer; no answer in the client item', () => {
    const [a] = buildItems('article', cands(), 5, ctx).items;
    expect(a.view.options as string[]).toEqual(expect.arrayContaining([a.key.answer as string]));
    expect((a.view.options as string[]).length).toBeGreaterThanOrEqual(2);
    const conj = buildItems('conjugation', cands(), 5, ctx).items[0];
    expect(JSON.stringify(conj.view)).not.toMatch(/mange(ons|z|nt|s)?"/);
    expect(conj.key.answer).toMatch(/^mang/);
  });
  it('is deterministic for a seed and exposes nothing without grammar data', () => {
    expect(buildItems('plural', cands(), 5, ctx)).toEqual(buildItems('plural', cands(), 5, ctx));
    expect(buildItems('plural', cands(), 5, { ...ctx, grammarOf: undefined }).items).toHaveLength(0);
  });
});

describe('flashcard back renders the memory aid once (bug 3.1)', () => {
  // Root cause: the flashcard back rendered <WordDetails> (which already ends with <MemoryAids>) AND its own <MemoryAids>, so the
  // "Så kommer du ihåg ordet" block appeared twice whenever the word had aids (seen on 来). The back no longer uses WordDetails.
  it('does not compose WordDetails with a second MemoryAids', () => {
    const flash = readFileSync('src/components/practice/Flashcard.tsx', 'utf8');
    const more = readFileSync('src/components/practice/WordMore.tsx', 'utf8');
    expect((flash.match(/<MemoryAids\b/g) ?? []).length).toBe(1);
    expect(flash).not.toMatch(/<WordDetails\b/);
    expect(more).not.toMatch(/MemoryAids|WordDetails/);
  });
});

describe('mistake replay: no schedule, no XP', () => {
  let ctx: Awaited<ReturnType<typeof freshApp>>;
  beforeEach(async () => { ctx = await freshApp(); resetGrammarCache(); });
  const count = async (sql: string) => Number((await get<{ n: number }>(ctx.client, sql))!.n);

  async function answerAll(a: Awaited<ReturnType<typeof signup>>, sid: string, n: number, grade: number) {
    for (let i = 0; i < n; i++) await a.post(`/api/practice/sessions/${sid}/answer`, { item: i, grade });
  }

  it('a normal flashcard session writes reviews and XP; repeating its mistakes writes neither', async () => {
    const a = await signup(ctx.app, 'pr_replay');
    const s = await a.post('/api/practice/sessions', { lang: 'fr', mode: 'flashcards', source: 'level', size: 5 });
    expect(s.data.replay).toBe(false);
    const back = await a.post(`/api/practice/sessions/${s.data.id}/reveal`, { item: 0 });
    expect(back.data.replay).toBe(false);
    for (const g of [1, 2, 3, 4] as const) expect(back.data.intervals[g]).toBeGreaterThan(0);
    expect(back.data.intervals[1]).toBeLessThan(back.data.intervals[4]);
    await answerAll(a, s.data.id, 5, 1);
    const fin = await a.post(`/api/practice/sessions/${s.data.id}/finish`, {});
    expect(fin.data).toMatchObject({ replay: false, incorrect: 5, remembered: 0, difficult: 0, answered: 5 });
    expect(fin.data.xp).toBeGreaterThan(0);
    expect(fin.data.mistakeIds).toHaveLength(5);
    const reviews = await count('SELECT COUNT(*) AS n FROM srs_reviews');
    const xp = await count('SELECT COUNT(*) AS n FROM xp_events');
    const dueBefore = await all(ctx.client, 'SELECT vocab_id, direction, due, reps FROM srs_cards ORDER BY vocab_id, direction');
    expect(reviews).toBe(5);

    const r = await a.post('/api/practice/sessions', { lang: 'fr', mode: 'flashcards', source: 'words', size: 5, replay: true, filters: { vocabIds: fin.data.mistakeIds } });
    expect(r.data.replay).toBe(true);
    const rb = await a.post(`/api/practice/sessions/${r.data.id}/reveal`, { item: 0 });
    expect(rb.data.intervals).toBeNull();
    await answerAll(a, r.data.id, r.data.items.length, 3);
    const rf = await a.post(`/api/practice/sessions/${r.data.id}/finish`, {});
    expect(rf.data).toMatchObject({ replay: true, xp: 0, remembered: r.data.items.length });
    expect(await count('SELECT COUNT(*) AS n FROM srs_reviews')).toBe(reviews);
    expect(await count('SELECT COUNT(*) AS n FROM xp_events')).toBe(xp);
    expect(await count('SELECT COUNT(*) AS n FROM score_events')).toBe(0);
    expect(await all(ctx.client, 'SELECT vocab_id, direction, due, reps FROM srs_cards ORDER BY vocab_id, direction')).toEqual(dueBefore);
  });

  it('the "recent mistakes" source is a replay by itself and clears once answered right', async () => {
    const a = await signup(ctx.app, 'pr_mist');
    const s = await a.post('/api/practice/sessions', { lang: 'fr', mode: 'flashcards', source: 'level', size: 5 });
    await answerAll(a, s.data.id, 3, 1);
    await answerAll(a, s.data.id, 0, 1);
    const ov = await a.get('/api/practice/overview?lang=fr');
    expect(ov.data.counts.mistakes).toBe(3);
    expect(ov.data.recommendation).toMatchObject({ kind: 'mistakes', replay: true, source: 'mistakes' }); // answered Again: the cards are in a 1-minute step, not due yet
    const r = await a.post('/api/practice/sessions', { lang: 'fr', mode: 'flashcards', source: 'mistakes', size: 10 });
    expect(r.status).toBe(200);
    expect(r.data.replay).toBe(true);
    expect(r.data.items).toHaveLength(3);
    await answerAll(a, r.data.id, 3, 3);
    expect((await a.get('/api/practice/overview?lang=fr')).data.counts.mistakes).toBe(0);
  });

  it('serves grammar exercises only where data exists, with typed answers checked server-side', async () => {
    const a = await signup(ctx.app, 'pr_gram');
    const none = await a.post('/api/practice/sessions', { lang: 'fr', mode: 'gender', source: 'level', size: 5 });
    expect(none.status).toBe(409);
    resetGrammarCache();
    for (const [id, g] of [['fr:maison:noun', { gender: 'f', article: 'la', plural: 'maisons' }], ['fr:chat:noun', { gender: 'm', article: 'le', plural: 'chats' }], ['fr:pain:noun', { gender: 'm', article: 'le', plural: 'pains' }]] as const)
      await run(ctx.client, 'UPDATE vocabulary SET grammar = ? WHERE id = ?', [JSON.stringify(g), id]);
    const s = await a.post('/api/practice/sessions', { lang: 'fr', mode: 'plural', source: 'level', size: 3 });
    expect(s.status).toBe(200);
    expect(s.data.items.every((i: any) => i.kind === 'grammar' && i.task === 'plural')).toBe(true);
    const items = JSON.parse((await get<{ items: string }>(ctx.client, 'SELECT items FROM practice_sessions WHERE id = ?', [s.data.id]))!.items) as { key: { answer: string } }[];
    const r = await a.post(`/api/practice/sessions/${s.data.id}/answer`, { item: 0, answer: items[0].key.answer });
    expect(r.data.correct).toBe(true);
    const wrong = await a.post(`/api/practice/sessions/${s.data.id}/answer`, { item: 1, answer: 'zzz' });
    expect(wrong.data.correct).toBe(false);
    const g = await a.post('/api/practice/sessions', { lang: 'fr', mode: 'gender', source: 'level', size: 3 });
    expect(g.data.items[0].options.sort()).toEqual(['f', 'm']);
    const ov = await a.get('/api/practice/overview?lang=fr');
    expect(ov.data.grammar.gender).toBe(0); // fewer than 8 words: the category stays hidden
  });
});

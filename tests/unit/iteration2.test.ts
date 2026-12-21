import { describe, expect, it, beforeEach } from 'vitest';
import { freshApp, signup } from './helpers.ts';
import { run } from '../../server/db.ts';
import { setTestCatalog } from '../../server/services/sentence-catalog.ts';

let ctx: Awaited<ReturnType<typeof freshApp>>;
beforeEach(async () => {
  ctx = await freshApp();
  const zh: [string, string, string, string[], string[]][] = [
    ['会', '會', 'huì', ['can', 'to be able to'], ['kunna']],
    ['对', '對', 'duì', ['right', 'correct'], ['rätt', 'riktig']],
    ['她', '她', 'tā', ['she'], ['hon']],
  ];
  let rank = 900;
  for (const [lemma, trad, reading, en, sv] of zh) {
    await run(ctx.client, `INSERT INTO vocabulary (id, lang, lemma, traditional, reading, pos, level, level_source, freq_rank, translations, forms) VALUES (?, 'zh', ?, ?, ?, 'verb', 'HSK1', 'official', ?, ?, ?)`,
      [`zh:${lemma}:verb`, lemma, trad, reading, rank++, JSON.stringify({ en, sv }), JSON.stringify([lemma, trad])]);
  }
  await run(ctx.client, `INSERT INTO vocabulary (id, lang, lemma, pos, level, level_source, freq_rank, translations, forms) VALUES ('sv:kunna:verb', 'sv', 'kunna', 'verb', 'A1', 'dataset', 999, '{"en":["can"]}', '["kunna","kan","kunde","kunnat"]')`);
});

describe('dictionary search (reported: "hui" and "kan" found nothing)', () => {
  it('finds a Mandarin word by toneless/numbered pinyin and by an inflected Swedish meaning', async () => {
    const a = await signup(ctx.app, 'anna_test', 'zh', 'HSK1');
    await a.patch('/api/me', { activeLang: 'zh', translationLang: 'sv' });
    const words = (await a.get('/api/today?lang=zh')).data.words;
    for (const w of words) await a.post(`/api/today/words/${w.slot}/reveal`, { lang: 'zh' });
    const ids = (q: string) => a.get(`/api/dictionary?lang=zh&q=${encodeURIComponent(q)}`).then((r) => r.data.entries.map((e: { lemma: string }) => e.lemma));
    for (const q of ['会', 'huì', 'hui', 'HUI', 'hui4', 'kan', 'kunna', 'can']) expect(await ids(q), q).toContain('会');
    expect(await ids('hon')).toEqual(['她']);
    expect(await ids('hui3')).toEqual([]);
  });
});

describe('daily completion is per language', () => {
  it('a finished French day does not mark the Mandarin day as done', async () => {
    const a = await signup(ctx.app, 'tvasprak');
    await a.put('/api/me/languages/zh', { level: 'HSK1' });
    const fr = (await a.get('/api/today?lang=fr')).data;
    for (const w of fr.words) await a.post(`/api/today/words/${w.slot}/reveal`, { lang: 'fr' });
    const w = (await a.get('/api/today?lang=fr')).data.words[0].word;
    const s = await a.post('/api/sentences', { vocabId: w.id, text: `Le ${w.lemma} est là.`, intendedTranslation: 'It is there.', lang: 'fr' });
    expect(s.status).toBe(200);
    const frDone = (await a.get('/api/today?lang=fr')).data;
    expect(frDone.completed).toBe(true);
    expect(frDone.streakToday).toBe(true);
    const zhDay = (await a.get('/api/today?lang=zh')).data;
    expect(zhDay.completed).toBe(false);
    expect(zhDay.streakToday).toBe(true); // the streak itself is already safe for today
  });
});

describe('solo practice only answers offered challenges (review finding)', () => {
  it('rejects a bank sentence that was not offered today, so its reference translations stay hidden', async () => {
    // The bank is the shipped catalog (server/services/sentence-catalog.ts); eight easy graded sentences here.
    setTestCatalog('zh', Array.from({ length: 8 }, (_, i) => ({ id: `zh-bank-${i}`, text: `她${i}。`, translations: { en: ['ref'] }, words: [], length: 3 + i, grade: { lv: 0, unknown: 0, len: 2, clauses: 0 } })));
    const a = await signup(ctx.app, 'solo_test', 'zh', 'HSK1');
    const offered: string[] = (await a.get('/api/solo?lang=zh')).data.challenges.map((c: { id: string }) => c.id);
    const notOffered = Array.from({ length: 8 }, (_, i) => `zh-bank-${i}`).find((id) => !offered.includes(id))!;
    expect(offered.length).toBeGreaterThan(0);
    expect((await a.post(`/api/solo/${notOffered}`, { answer: 'x', lang: 'zh' })).status).toBe(404);
    const ok = await a.post(`/api/solo/${offered[0]}`, { answer: 'ref', lang: 'zh' });
    expect(ok.status).toBe(200);
    expect(ok.data.references).toEqual(['ref']);
  });
});

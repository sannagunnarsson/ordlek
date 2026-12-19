import { describe, expect, it, beforeEach } from 'vitest';
import { freshApp, signup } from './helpers.ts';
import { run } from '../../server/db.ts';

let ctx: Awaited<ReturnType<typeof freshApp>>;
beforeEach(async () => {
  ctx = await freshApp();
  const zh = [['我', 'wǒ', 'pronoun', 'jag'], ['会', 'huì', 'verb', 'kunna'], ['说', 'shuō', 'verb', 'säga'], ['中文', 'Zhōngwén', 'noun', 'kinesiska'],
    ['是', 'shì', 'verb', 'vara'], ['的', 'de', 'particle', 'av']] as const;
  let rank = 1;
  for (const [lemma, reading, pos, sv] of zh)
    await run(ctx.client, `INSERT INTO vocabulary (id, lang, lemma, reading, pos, level, level_source, freq_rank, translations, forms) VALUES (?, 'zh', ?, ?, ?, 'HSK1', 'official', ?, ?, ?)`,
      [`zh:${lemma}:${pos}`, lemma, reading, pos, rank++, JSON.stringify({ en: [sv], sv: [sv] }), JSON.stringify([lemma])]);
});

describe('Mandarin sentences must be written in characters', () => {
  it('rejects pinyin-only text on check and submit, accepts hanzi', async () => {
    const a = await signup(ctx.app, 'lin', 'zh', 'HSK1');
    const today = (await a.get('/api/today?lang=zh')).data;
    expect(today.words.length).toBe(3);
    const vocabId = today.words[0].word.id;
    const lemma = today.words[0].word.lemma;
    for (const text of ['wo hui shuo zhongwen', 'wǒ huì shuō zhōngwén', 'wo3 hui4 shuo1']) {
      const r = await a.post('/api/sentences', { vocabId, text, intendedTranslation: 'Jag kan kinesiska.', lang: 'zh' });
      expect(r.status).toBe(400);
      expect(r.data.error).toBe('zh_unconverted_pinyin');
    }
    const chk = await a.post('/api/sentences/check', { vocabId, text: 'hello there', intendedTranslation: 'x', grammar: false, lang: 'zh' });
    expect(chk.data.error).toBe('zh_needs_hanzi');
    const ok = await a.post('/api/sentences', { vocabId, text: `我会说中文${lemma}。`, intendedTranslation: 'Jag kan kinesiska.', lang: 'zh' });
    expect(ok.status).toBe(200);
  });
});

describe('word tiles', () => {
  it('returns groups and hides meanings of today’s unanswered words', async () => {
    const a = await signup(ctx.app, 'mei', 'zh', 'HSK1');
    const today = (await a.get('/api/today?lang=zh')).data;
    const r = await a.get('/api/input/tiles?lang=zh');
    expect(r.status).toBe(200);
    const g = Object.fromEntries(r.data.groups.map((x: { key: string; tiles: unknown[] }) => [x.key, x.tiles]));
    expect(g.today.map((t: { text: string }) => t.text)).toEqual(today.words.map((w: { word: { lemma: string } }) => w.word.lemma));
    expect(g.today.every((t: { meaning: string | null }) => t.meaning === null)).toBe(true);
    // The same words must not leak their meaning through the fixed sets either.
    const openIds = new Set(today.words.map((w: { word: { id: string } }) => w.word.id));
    for (const tiles of Object.values(g) as { id: string | null; meaning: string | null }[][])
      for (const t of tiles) if (t.id && openIds.has(t.id)) expect(t.meaning).toBeNull();
    expect(g.pronouns.map((t: { text: string }) => t.text)).toContain('我');

    await a.post(`/api/today/words/0/answer`, { answer: 'xyz' });
    const after = (await a.get('/api/input/tiles?lang=zh')).data.groups.find((x: { key: string }) => x.key === 'today');
    expect(after.tiles[0].meaning).not.toBeNull();
    expect(after.tiles[1].meaning).toBeNull();
  });
  it('requires a login and a valid language', async () => {
    const a = await signup(ctx.app, 'ning', 'zh', 'HSK1');
    expect((await a.get('/api/input/tiles?lang=xx')).status).toBe(400);
    a.cookie = '';
    expect((await a.get('/api/input/tiles?lang=zh')).status).toBe(401);
  });
});

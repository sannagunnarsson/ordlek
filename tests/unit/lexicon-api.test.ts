import { beforeEach, describe, expect, it } from 'vitest';
import { Agent, freshApp, signup } from './helpers.ts';
import { run } from '../../server/db.ts';
import { resetLexiconCaches } from '../../server/services/lexicon.ts';

let ctx: Awaited<ReturnType<typeof freshApp>>;
beforeEach(async () => {
  ctx = await freshApp();
  resetLexiconCaches();
});
const enc = encodeURIComponent;
async function addZh(id: string, lemma: string, reading: string, en: string[], extra: { senses?: unknown; example?: unknown } = {}) {
  await run(ctx.client, `INSERT INTO vocabulary (id, lang, lemma, reading, pos, level, level_source, freq_rank, translations, forms, senses, example) VALUES (?, 'zh', ?, ?, ?, 'HSK1', 'official', 1, ?, ?, ?, ?)`,
    [id, lemma, reading, id.split(':')[2], JSON.stringify({ en }), JSON.stringify([lemma]), extra.senses ? JSON.stringify(extra.senses) : null, extra.example ? JSON.stringify(extra.example) : null]);
}

describe('GET /api/lexicon/lookup', () => {
  it('resolves an inflected French form to its entry and needs a sign-in', async () => {
    const a = await signup(ctx.app, 'anna');
    const r = await a.get('/api/lexicon/lookup?lang=fr&q=chats');
    expect(r.status).toBe(200);
    expect(r.data.form).toBe('chats');
    expect(r.data.results[0]).toMatchObject({ id: 'fr:chat:noun', lemma: 'chat', pos: 'noun', gloss: ['cat'], favorite: false });
    expect((await a.get('/api/lexicon/lookup?lang=xx&q=chat')).status).toBe(400);
    expect((await a.get('/api/lexicon/lookup?lang=fr&q=')).status).toBe(400);
    expect((await a.get('/api/lexicon/lookup?lang=fr&q=zzzz')).data.results).toEqual([]);
    expect((await new Agent(ctx.app).get('/api/lexicon/lookup?lang=fr&q=chat')).status).toBe(401);
  });

  it('hides the meaning of today\'s unanswered words', async () => {
    const a = await signup(ctx.app, 'anna');
    const open = (await a.get('/api/today')).data.words[0].word;
    const r = (await a.get(`/api/lexicon/lookup?lang=fr&q=${enc(open.lemma)}`)).data;
    expect(r.results[0]).toMatchObject({ id: open.id, pending: true, gloss: [], senses: [] });
  });
});

describe('POST /api/lexicon/segment', () => {
  it('segments sentences, keeps punctuation and resolves forms', async () => {
    const a = await signup(ctx.app, 'anna');
    const r = await a.post('/api/lexicon/segment', { lang: 'fr', texts: ['Le chat mange.', 'Les chats mangent !'] });
    expect(r.status).toBe(200);
    expect(r.data.texts[0].tokens.map((t: { t: string }) => t.t).join('')).toBe('Le chat mange.');
    expect(r.data.texts[1].tokens.find((t: { t: string }) => t.t === 'chats')).toMatchObject({ id: 'fr:chat:noun', form: 'chats' });
    expect(r.data.words['fr:manger:verb'].gloss).toEqual(['eat']);
    expect((await a.post('/api/lexicon/segment', { lang: 'fr', texts: [] })).status).toBe(400);
    expect((await a.post('/api/lexicon/segment', { lang: 'fr', texts: ['x'.repeat(601)] })).status).toBe(400);
  });

  it('picks the sense matching a word\'s own example sentence', async () => {
    const a = await signup(ctx.app, 'anna');
    const senses = [{ pos: 'adjective', en: ['right'], examples: [0] }, { pos: 'preposition', en: ['towards'], examples: [1] }];
    const example = { text: '你说的对。', examples: [{ text: '你说的对。' }, { text: '水果对身体好。' }] };
    await addZh('zh:对:preposition', '对', 'duì', ['towards', 'right'], { senses, example });
    const r = (await a.post('/api/lexicon/segment', { lang: 'zh', texts: ['水果对身体好。', '对不起'] })).data;
    const t = r.texts[0].tokens.find((x: { t: string }) => x.t === '对');
    // preposition sorts first for a preposition entry, so the second example belongs to sense 0
    expect(t).toMatchObject({ id: 'zh:对:preposition', sense: 0 });
    expect(r.words['zh:对:preposition'].senses.map((s: { pos: string }) => s.pos)).toEqual(['preposition', 'adjective']);
    expect(r.texts[1].tokens.find((x: { t: string }) => x.t === '对').sense).toBeUndefined();
  });
});

describe('GET /api/lexicon/:id senses and groups', () => {
  it('always returns displaySenses, with a fallback single sense', async () => {
    const a = await signup(ctx.app, 'anna');
    const e = (await a.get(`/api/lexicon/${enc('fr:maison:noun')}`)).data;
    expect(e.senses).toBeNull();
    expect(e.displaySenses).toEqual([{ pos: 'noun', en: ['house', 'home'], sv: [] }].map((s) => ({ pos: s.pos, en: s.en })));
    expect(e.word.lemma).toBe('maison');
  });

  it('orders curated senses so the entry word class comes first', async () => {
    const a = await signup(ctx.app, 'anna');
    await addZh('zh:对:preposition', '对', 'duì', ['right', 'towards'], { senses: [{ pos: 'adjective', en: ['right'] }, { pos: 'preposition', en: ['towards'], note: { en: 'object + 对' } }] });
    const e = (await a.get(`/api/lexicon/${enc('zh:对:preposition')}`)).data;
    expect(e.displaySenses.map((s: { pos: string }) => s.pos)).toEqual(['preposition', 'adjective']);
    expect(e.displaySenses[0].note.en).toBe('object + 对');
  });

  it('keeps words that only share a character out of the semantic groups', async () => {
    const a = await signup(ctx.app, 'anna');
    await addZh('zh:会:verb', '会', 'huì', ['can']);
    await addZh('zh:会议:noun', '会议', 'huìyì', ['meeting']);
    await addZh('zh:能:verb', '能', 'néng', ['can']);
    const g = (await a.get(`/api/lexicon/${enc('zh:会:verb')}`)).data.groups;
    expect(g.sharedChars).toEqual([{ char: '会', words: [expect.objectContaining({ id: 'zh:会议:noun', reason: 'character' })] }]);
    for (const k of ['semantic', 'synonyms', 'antonyms', 'confused'] as const) expect(g[k].map((r: { id: string }) => r.id)).not.toContain('zh:会议:noun');
    expect(g.synonyms.map((r: { id: string }) => r.id)).toContain('zh:能:verb');
  });

  it('does not treat a homograph with another word class as a synonym (会 "can" vs 罐 "can", a tin)', async () => {
    const a = await signup(ctx.app, 'anna');
    await addZh('zh:会:verb', '会', 'huì', ['can']);
    await addZh('zh:罐:noun', '罐', 'guàn', ['can', 'jar']);
    await addZh('zh:能:verb', '能', 'néng', ['can']);
    const g = (await a.get(`/api/lexicon/${enc('zh:会:verb')}`)).data.groups;
    const ids = g.synonyms.map((r: { id: string }) => r.id);
    expect(ids).toContain('zh:能:verb');
    expect(ids).not.toContain('zh:罐:noun');
  });
});

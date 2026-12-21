import { describe, expect, it, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { freshApp, signup } from './helpers.ts';
import { all, get, run } from '../../server/db.ts';
import { seedLexicon, validateAid, validateSenses, type MemoryAidEntry, type Sense } from '../../server/scripts/seed-lib.ts';

let ctx: Awaited<ReturnType<typeof freshApp>>;
beforeEach(async () => {
  ctx = await freshApp();
});

const enc = encodeURIComponent;
async function addZh(id: string, lemma: string, reading: string, en: string[]) {
  await run(ctx.client, `INSERT INTO vocabulary (id, lang, lemma, reading, pos, level, level_source, freq_rank, translations, forms) VALUES (?, 'zh', ?, ?, ?, 'HSK1', 'official', 1, ?, ?)`,
    [id, lemma, reading, id.split(':')[2], JSON.stringify({ en }), JSON.stringify([lemma])]);
}

describe('lexicon: notes, favourites, saved aids', () => {
  it('keeps personal notes private to their owner', async () => {
    const a = await signup(ctx.app, 'anna');
    const b = await signup(ctx.app, 'bertil');
    const id = enc('fr:chat:noun');
    expect((await a.put(`/api/lexicon/${id}/note`, { note: 'min katt Misse', mnemonic: 'chat = katt som chattar' })).status).toBe(200);
    const mine = (await a.get(`/api/lexicon/${id}`)).data;
    expect(mine.note).toMatchObject({ note: 'min katt Misse', mnemonic: 'chat = katt som chattar' });
    const theirs = await b.get(`/api/lexicon/${id}`);
    expect(theirs.status).toBe(200);
    expect(theirs.data.note).toBeNull();
    expect(JSON.stringify(theirs.data)).not.toContain('Misse');
    // clearing both fields deletes the row
    await a.put(`/api/lexicon/${id}/note`, { note: '', mnemonic: '' });
    expect((await a.get(`/api/lexicon/${id}`)).data.note).toBeNull();
    expect(await get(ctx.client, 'SELECT COUNT(*) AS n FROM word_notes')).toMatchObject({ n: 0 });
  });

  it('rejects notes that are too long and words that do not exist', async () => {
    const a = await signup(ctx.app, 'anna');
    expect((await a.put(`/api/lexicon/${enc('fr:chat:noun')}/note`, { note: 'x'.repeat(2001) })).status).toBe(400);
    expect((await a.put(`/api/lexicon/${enc('fr:nope:noun')}/note`, { note: 'hej' })).status).toBe(404);
    expect((await a.get(`/api/lexicon/${enc('fr:nope:noun')}`)).status).toBe(404);
  });

  it('toggles favourites and shows them in the dictionary', async () => {
    const a = await signup(ctx.app, 'anna');
    const today = (await a.get('/api/today')).data;
    for (const w of today.words) await a.post(`/api/today/words/${w.slot}/answer`, { answer: 'xyz' });
    const wid = today.words[0].word.id;
    expect((await a.put(`/api/lexicon/${enc(wid)}/favorite`, {})).data.favorite).toBe(true);
    expect((await a.put(`/api/lexicon/${enc(wid)}/favorite`, {})).status).toBe(200); // idempotent
    expect((await a.get(`/api/lexicon/${enc(wid)}`)).data.favorite).toBe(true);
    const favs = (await a.get('/api/dictionary?favorites=1')).data.entries;
    expect(favs.map((e: { id: string }) => e.id)).toEqual([wid]);
    expect(favs[0].favorite).toBe(true);
    await a.del(`/api/lexicon/${enc(wid)}/favorite`);
    expect((await a.get(`/api/lexicon/${enc(wid)}`)).data.favorite).toBe(false);
    expect((await a.get('/api/dictionary?favorites=1')).data.entries).toHaveLength(0);
  });

  it('saves and unsaves a shared memory aid, only for its own word', async () => {
    const a = await signup(ctx.app, 'anna');
    await run(ctx.client, `INSERT INTO memory_aids (id, vocab_id, lang, kind, verified, content, source, sort) VALUES ('fr-chat-visual', 'fr:chat:noun', 'fr', 'visual', 0, ?, 'test', 0)`,
      [JSON.stringify({ sv: 'En katt som chattar', en: 'A cat that chats' })]);
    const id = enc('fr:chat:noun');
    expect((await a.put(`/api/lexicon/${id}/aids/fr-chat-visual`, {})).status).toBe(200);
    let e = (await a.get(`/api/lexicon/${id}`)).data;
    expect(e.savedAids).toEqual(['fr-chat-visual']);
    expect(e.memoryAids[0]).toMatchObject({ id: 'fr-chat-visual', kind: 'visual', verified: false, saved: true, sv: 'En katt som chattar' });
    expect((await a.put(`/api/lexicon/${enc('fr:maison:noun')}/aids/fr-chat-visual`, {})).status).toBe(404);
    await a.del(`/api/lexicon/${id}/aids/fr-chat-visual`);
    e = (await a.get(`/api/lexicon/${id}`)).data;
    expect(e.savedAids).toEqual([]);
  });

  it('never reveals meaning-bearing data for today\'s unanswered words', async () => {
    const a = await signup(ctx.app, 'anna');
    const today = (await a.get('/api/today')).data;
    const open = today.words[0].word;
    await run(ctx.client, `INSERT INTO memory_aids (id, vocab_id, lang, kind, verified, content, sort) VALUES ('leak', ?, 'fr', 'visual', 0, ?, 0)`,
      [open.id, JSON.stringify({ sv: 'HEMLIG', en: 'SECRET' })]);
    await run(ctx.client, 'UPDATE vocabulary SET senses = ? WHERE id = ?', [JSON.stringify([{ pos: 'noun', en: ['SECRETSENSE'] }]), open.id]);
    const e = (await a.get(`/api/lexicon/${enc(open.id)}`)).data;
    expect(e.pending).toBe(true);
    expect(e.senses).toBeNull();
    expect(e.memoryAids).toEqual([]);
    expect(JSON.stringify(e)).not.toMatch(/SECRET|HEMLIG/);
    // nor through another word's "related" list (same first gloss)
    const en = JSON.parse(((await get<{ translations: string }>(ctx.client, 'SELECT translations FROM vocabulary WHERE id = ?', [open.id]))!).translations).en;
    await run(ctx.client, `INSERT INTO vocabulary (id, lang, lemma, pos, level, level_source, translations, forms) VALUES ('fr:zzz:noun', 'fr', 'zzz', 'noun', 'A1', 'estimated', ?, '["zzz"]')`, [JSON.stringify({ en })]);
    const other = (await a.get(`/api/lexicon/${enc('fr:zzz:noun')}`)).data;
    expect(other.related.map((r: { id: string }) => r.id)).not.toContain(open.id);
    // once answered, it opens up
    await a.post(`/api/today/words/${today.words[0].slot}/answer`, { answer: 'xyz' });
    const after = (await a.get(`/api/lexicon/${enc(open.id)}`)).data;
    expect(after.pending).toBe(false);
    expect(after.memoryAids).toHaveLength(1);
    expect(after.senses[0].en).toEqual(['SECRETSENSE']);
    expect(after.history.length).toBeGreaterThan(0);
    expect(after.mistakes[0]).toMatchObject({ source: 'daily', answer: 'xyz' });
    const other2 = (await a.get(`/api/lexicon/${enc('fr:zzz:noun')}`)).data;
    expect(other2.related.map((r: { id: string; reason: string }) => [r.id, r.reason])).toContainEqual([open.id, 'meaning']);
  });

  it('finds related words by shared character and similar words by sound', async () => {
    const a = await signup(ctx.app, 'anna');
    await addZh('zh:她:pronoun', '她', 'tā', ['she']);
    await addZh('zh:他:pronoun', '他', 'tā', ['he']);
    await addZh('zh:它:pronoun', '它', 'ta1', ['it']);
    await addZh('zh:塔:noun', '塔', 'tǎ', ['tower']);
    await addZh('zh:她们:pronoun', '她们', 'tāmen', ['they (female)']);
    const e = (await a.get(`/api/lexicon/${enc('zh:她:pronoun')}`)).data;
    expect(e.related.map((r: { lemma: string; reason: string }) => [r.lemma, r.reason])).toContainEqual(['她们', 'character']);
    const sim = e.similar.map((r: { lemma: string; reason: string }) => [r.lemma, r.reason]);
    // identical pronunciation (numbered pinyin ta1 = tā) is a homophone; the same syllable with another tone is 'tone'
    expect(sim).toContainEqual(['他', 'homophone']);
    expect(sim).toContainEqual(['它', 'homophone']);
    expect(sim).toContainEqual(['塔', 'tone']);
    expect(sim).not.toContainEqual(['他', 'tone']);
    expect(sim.find((x: string[]) => x[0] === '她们')).toBeUndefined();
  });
});

describe('lexicon seed data', () => {
  it('seeds memory aids and senses idempotently', async () => {
    await addZh('zh:她:pronoun', '她', 'tā', ['she']);
    await addZh('zh:休息:verb', '休息', 'xiūxi', ['rest']);
    await addZh('zh:对:preposition', '对', 'duì', ['right']);
    await addZh('zh:着:particle', '着', 'zhāo', ['move', 'trick']);
    const first = await seedLexicon(ctx.client);
    const n1 = (await all(ctx.client, 'SELECT * FROM memory_aids ORDER BY id'));
    expect(first.aids).toBeGreaterThan(3);
    expect(first.meanings).toBeGreaterThanOrEqual(2); // 对 and 着 (and the fixture's fr/sv words) get the shipped meanings
    const second = await seedLexicon(ctx.client);
    expect(second.meanings).toBe(0); // unchanged rows are not written again (billed per row on Turso)
    const n2 = (await all(ctx.client, 'SELECT * FROM memory_aids ORDER BY id'));
    expect(n2).toEqual(n1);
    const senses = JSON.parse((await get<{ senses: string }>(ctx.client, "SELECT senses FROM vocabulary WHERE id = 'zh:对:preposition'"))!.senses);
    expect(senses.map((s: Sense) => s.pos)).toEqual(expect.arrayContaining(['adjective', 'preposition']));
    // 对 as "right, correct" is its own (adjective) sense, not glossed under the preposition
    expect(senses.find((s: Sense) => s.pos === 'preposition').en).not.toContain('correct');
    // reading/gloss corrections from CC-CEDICT: particle 着 is zhe, not zhāo ("a move in chess")
    const zhe = await get<{ reading: string; translations: string }>(ctx.client, "SELECT reading, translations FROM vocabulary WHERE id = 'zh:着:particle'");
    expect(zhe!.reading).toBe('zhe');
    expect(JSON.parse(zhe!.translations).en[0]).toMatch(/aspect particle/);
    const rest = n2.find((r) => r.id === 'zh-休息-etymology') as { verified: number; source: string } | undefined;
    expect(rest?.verified).toBe(1);
    expect(rest?.source).toMatch(/说文解字/);
  });

  it('all data files have a valid shape; only cited etymology is verified', () => {
    for (const lang of ['zh', 'ja', 'fr', 'sv']) {
      const aids = JSON.parse(readFileSync(`data/memory/${lang}.json`, 'utf8')) as MemoryAidEntry[];
      expect(new Set(aids.map((a) => a.id)).size).toBe(aids.length);
      for (const a of aids) {
        validateAid(a);
        if (a.verified) expect(a.kind).toBe('etymology');
        if (a.kind === 'etymology') expect(a.verified && a.source).toBeTruthy();
      }
    }
    const zh = JSON.parse(readFileSync('data/vocab/overrides/zh.json', 'utf8')) as Record<string, { senses?: Sense[] }>;
    const vocab = new Map((JSON.parse(readFileSync('data/vocab/zh.json', 'utf8')) as { id: string; examples?: unknown[] }[]).map((v) => [v.id, v]));
    for (const [id, o] of Object.entries(zh)) {
      if (id.startsWith('_')) continue;
      expect(vocab.has(id)).toBe(true);
      if (!o.senses) continue; // reading/gloss-only correction
      validateSenses(id, o.senses);
      const n = vocab.get(id)?.examples?.length ?? 0;
      for (const s of o.senses!) for (const i of s.examples ?? []) if (typeof i === 'number') expect(i).toBeLessThan(n);
    }
  });
});

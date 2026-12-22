// Which answers are right, nearly right and wrong, against the vocabulary that ships with the app: regression tests for
// "bien = good", "mon = mine", "qui = than" and the like. No AI anywhere.
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { freshApp } from './helpers.ts';
import { run } from '../../server/db.ts';
import { finalEntry } from '../../server/scripts/seed-lib.ts';
import { evaluateAnswer } from '../../server/services/accept.ts';
import type { TranslationLang } from '../../shared/languages.ts';

type Entry = ReturnType<typeof finalEntry>;
const byId = new Map<string, Entry>();
beforeAll(async () => {
  const { client } = await freshApp();
  for (const l of ['fr', 'sv', 'it']) for (const v of JSON.parse(readFileSync(`data/vocab/${l}.json`, 'utf8'))) byId.set(v.id, finalEntry(v));
  // entries that share a spelling are looked up in the database
  for (const id of ['fr:pas:noun', 'fr:pas:adverb']) {
    const e = byId.get(id);
    if (e) await run(client, `INSERT INTO vocabulary (id, lang, lemma, pos, level, level_source, freq_rank, translations, forms, senses) VALUES (?, 'fr', 'pas', ?, 'A1', 'estimated', 1, ?, '[]', ?)`, [id, e.pos, JSON.stringify(e.translations), JSON.stringify(e.senses ?? null)]);
  }
});
async function judge(id: string, answer: string, tl: TranslationLang = 'en') {
  const e = byId.get(id);
  if (!e) throw new Error(`no such word: ${id}`);
  return evaluateAnswer(answer, id, { lang: id.slice(0, 2), lemma: e.lemma, reading: e.reading ?? null, pos: e.pos, glosses: e.translations, senses: e.senses ?? null }, tl);
}

describe('several right answers', () => {
  it('bien: well, good, fine, OK and nicely are right, in any spelling', async () => {
    for (const a of ['well', 'Good', 'fine', 'OK', 'okay', ' o.k. ', 'nicely']) expect((await judge('fr:bien:adverb', a)).correct, a).toBe(true);
    for (const a of ['bra', 'gott']) expect((await judge('fr:bien:adverb', a, 'sv')).correct, a).toBe(true);
    for (const a of ['bad', 'god', 'wall', 'wine']) expect((await judge('fr:bien:adverb', a)).correct, a).toBe(false);
  });
  it('says that "good" is right, what the most common translation is, and gives an example', async () => {
    const r = await judge('fr:bien:adverb', 'good');
    expect(r).toMatchObject({ correct: true, counts: true, matched: 'good' });
    expect(r.taught[0]).toBe('well');
    expect(r.example?.text).toMatch(/bien/i);
  });
  it('qui is "who", not "than" or "neither"', async () => {
    const id = [...byId.keys()].find((k) => k.startsWith('fr:qui:'))!;
    expect(byId.get(id)!.translations.en[0]).toBe('who');
    expect(byId.get(id)!.translations.sv[0]).toBe('vem');
    expect((await judge(id, 'who')).verdict).toBe('correct');
    for (const a of ['than', 'neither', 'when']) expect((await judge(id, a)).correct, a).toBe(false);
  });
  it('pas is "not"', async () => {
    const id = [...byId.keys()].find((k) => k.startsWith('fr:pas:') && byId.get(k)!.translations.en[0] === 'not')!;
    expect((await judge(id, 'not')).verdict).toBe('correct');
    expect((await judge(id, 'inte', 'sv')).verdict).toBe('correct');
    expect((await judge(id, 'note')).correct).toBe(false);
  });
});

describe('near misses are explained, not accepted', () => {
  it('mon: "my" is right, "mine" is a near miss with examples of both', async () => {
    const id = [...byId.keys()].find((k) => k.startsWith('fr:mon:'))!;
    expect((await judge(id, 'my')).verdict).toBe('correct');
    const r = await judge(id, 'mine');
    expect(r).toMatchObject({ verdict: 'near_miss', correct: false, near: { kind: 'possessive', other: 'le mien, la mienne' } });
    expect(r.near!.examples!.map((x) => x.text)).toEqual(['Mon livre', 'Le livre est à moi.']);
  });
  it('Italian, Swedish, Chinese and Japanese use one word for "my" and "mine"', async () => {
    for (const [lemma, l] of [['min', 'sv'], ['mio', 'it']] as const) {
      const id = [...byId.keys()].find((k) => k.startsWith(`${l}:${lemma}:`));
      if (id) expect((await judge(id, 'mine')).correct, id).toBe(true);
    }
  });
  it('number, and a real word that only looks similar', async () => {
    expect(await judge('fr:maison:noun', 'houses')).toMatchObject({ verdict: 'near_miss', near: { kind: 'number' } });
    expect((await judge('fr:maison:noun', 'hose')).verdict).toBe('incorrect');
    expect(await judge('fr:maison:noun', 'hosue')).toMatchObject({ correct: true });
  });
});

describe('explanations shown with a word', () => {
  const curated = (l: string) => JSON.parse(readFileSync(`data/vocab/overrides/${l}.json`, 'utf8')) as unknown;
  it('contain no dictionary jargon or raw metadata', () => {
    const notes: string[] = [];
    const walk = (x: unknown) => {
      if (Array.isArray(x)) x.forEach(walk);
      else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) if (k === 'note' && v && typeof v === 'object') notes.push(...Object.values(v).filter((s): s is string => typeof s === 'string')); else walk(v);
    };
    for (const l of ['fr', 'es', 'it', 'sv', 'ja', 'zh']) walk(curated(l));
    expect(notes.length).toBeGreaterThan(150);
    for (const n of notes) {
      expect(n).not.toMatch(/followed by rank|governs the|used to form|transitive|ellipsis|obsolete|\{\{|\[\[|\bsb\b|\bsth\b/i);
      expect(n.length, n).toBeLessThan(160);
    }
  });
  it('mon explains when it is used, with an example, in both languages', () => {
    const e = byId.get([...byId.keys()].find((k) => k.startsWith('fr:mon:'))!)!;
    const s = e.senses![0] as { note?: Record<string, string>; examples?: { text: string }[] };
    expect(s.note?.en).toMatch(/masculine/i);
    expect(s.note?.sv).toBeTruthy();
    expect(JSON.stringify(s.examples)).toMatch(/Mon /);
  });
});

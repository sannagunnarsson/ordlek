import { beforeAll, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { LANG_CODES } from '../../shared/languages.ts';
import { glossIssue } from '../../shared/text.ts';
import { evaluateMeaning } from '../../shared/evaluate.ts';
import { finalEntry, validateSenses, type Sense } from '../../server/scripts/seed-lib.ts';
// @ts-expect-error plain .mjs helper module
import { goodWiktGloss } from '../../scripts/vocab/lib.mjs';

const read = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
type Entry = Parameters<typeof finalEntry>[0] & { examples?: { text: string }[] };
const words = new Map<string, ReturnType<typeof finalEntry>>();
beforeAll(() => { for (const l of LANG_CODES) for (const v of read(`data/vocab/${l}.json`) as Entry[]) words.set(v.id, finalEntry(v)); });
const en = (id: string) => words.get(id)!.translations.en;
const sv = (id: string) => words.get(id)!.translations.sv;

describe('importing glosses', () => {
  it('keeps function words that are complete translations ("when" was dropped as a grammar note)', () => {
    expect(goodWiktGloss('when')).toEqual(['when']);
    expect(goodWiktGloss('that, which, who')).toEqual(['that', 'which', 'who']);
    expect(goodWiktGloss('some')).toEqual(['some']);
  });
  it('drops a usage note as a whole instead of cutting it at its commas', () => {
    expect(goodWiktGloss('not (used with ne (or alone, mostly with voilà))')).toEqual(['not']);
    expect(goodWiktGloss("not; used with ne, don't, doesn't, etc")).toEqual(['not']);
  });
  it('still splits ordinary synonyms', () => {
    expect(goodWiktGloss('house, home')).toEqual(['house', 'home']);
    expect(goodWiktGloss('a dog; a hound')).toEqual(['dog', 'hound']);
  });
  it.each(['etc', 'mostly with voilà', 'Followed by rank', "to compound of di'", 'accusative or dative', 'number 50', '40 in Arabic numerals', 'proscribed spelling of ché', "or what's expected"])('"%s" is not a translation', (g) => expect(glossIssue(g, 'adverb')).not.toBe(''));
  it.each([['or else', 'conjunction'], ['masculine', 'adjective'], ['not', 'adverb'], ['only', 'adverb'], ['next to', 'preposition']])('"%s" is fine', (g, pos) => expect(glossIssue(g, pos)).toBe(''));
});

describe('meanings the learner sees', () => {
  it('qui: who, and the relative who/which/that, with a note and an example each', () => {
    const w = words.get('fr:qui:pronoun')!;
    expect(w.translations.en.slice(0, 2)).toEqual(['who', 'whom']);
    expect(sv('fr:qui:pronoun')).toEqual(['vem', 'vilka', 'som']);
    expect(w.senses).toHaveLength(2);
    for (const s of w.senses!) { expect(s.note?.en).toBeTruthy(); expect(s.note?.sv).toBeTruthy(); expect(typeof s.examples?.[0]).toBe('object'); }
  });
  it('pas: "not" as an adverb, "step" as a noun, and no example of the wrong one', () => {
    expect(en('fr:pas:adverb')).toEqual(['not']);
    expect(sv('fr:pas:adverb')).toEqual(['inte']);
    expect(en('fr:pas:noun')[0]).toBe('step');
    expect(words.get('fr:pas:noun')!.examples!.map((e) => (e as { text: string }).text)).toEqual(["J'ai entendu des pas."]);
  });
  it.each([
    ['fr:quand:conjunction', 'when', 'när'], ['fr:argent:noun', 'money', 'pengar'], ['fr:chef:noun', 'boss', 'chef'], ['fr:merci:noun', 'thank you', 'tack'], ['es:solo:adjective', 'alone', 'ensam'],
    ['es:esposa:noun', 'wife', 'fru'], ['it:dimmi:verb', 'tell me', 'säg mig'], ['it:ora:conjunction', 'now', 'nu'], ['it:cuore:noun', 'heart', 'hjärta'], ['zh:次:adjective', 'time (occurrence)', 'gång'], ['ja:どうして:adverb', 'why', 'varför'],
  ])('%s means "%s" / "%s"', (id, e, s) => { expect(en(id)[0]).toBe(e); expect(sv(id)[0]).toBe(s); });
  it('Swedish: mål is a goal, val a choice, när "when"', () => {
    expect([en('sv:mål:noun')[0], en('sv:val:noun')[0], en('sv:när:adverb')[0]]).toEqual(['goal', 'choice', 'when']);
  });
  it('the headline meaning (first sense) always agrees with the corrected translation', () => {
    for (const l of LANG_CODES) for (const [id, o] of Object.entries(read(`data/vocab/overrides/${l}.json`) as Record<string, { translations?: Record<string, string[]>; senses?: Sense[] }>)) {
      if (id.startsWith('_') || !o.translations || o.senses) continue;
      const w = words.get(id)!;
      if (w.senses?.length) expect(w.senses[0].en, id).toEqual(o.translations.en);
    }
  });
  it('no language shows a leftover of a dictionary note as the main meaning', () => {
    expect([...words.values()].filter((w) => ['note', 'unbalanced', 'modal', 'empty'].includes(glossIssue(w.translations.en[0], w.pos))).map((w) => `${w.id}: ${w.translations.en[0]}`)).toEqual([]);
  });
  it('every override names an existing word and has valid senses', () => {
    for (const l of LANG_CODES) {
      expect(existsSync(`data/vocab/overrides/${l}.json`)).toBe(true);
      for (const [id, o] of Object.entries(read(`data/vocab/overrides/${l}.json`) as Record<string, { translations?: Record<string, string[]>; senses?: Sense[] }>)) {
        if (id.startsWith('_')) continue;
        expect(words.has(id), id).toBe(true);
        if (o.senses) validateSenses(id, o.senses);
        for (const g of Object.values(o.translations ?? {})) expect(g.length > 0 && g.every((x) => x.trim() === x && x), id).toBe(true);
      }
    }
  });
  it('answers in either meaning are accepted', () => {
    const w = words.get('fr:si:adverb')!;
    for (const a of ['om', 'så', 'jo']) expect(evaluateMeaning(a, { lang: 'fr', pos: w.pos, glosses: w.translations, senses: w.senses as never }, 'sv').correct, a).toBe(true);
  });
});

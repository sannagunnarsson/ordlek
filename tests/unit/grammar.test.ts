import { describe, it, expect } from 'vitest';
import { getGrammar, withPronoun, TENSES, PRONOUNS } from '../../shared/grammar.ts';
import { LANG_CODES, LANGUAGES } from '../../shared/languages.ts';

describe('languages registry', () => {
  it('has es and it with CEFR, names, accent and special characters', () => {
    expect(LANG_CODES).toEqual(expect.arrayContaining(['fr', 'sv', 'zh', 'ja', 'es', 'it']));
    expect(LANGUAGES.es.nativeName).toBe('Español');
    expect(LANGUAGES.it.names.sv).toBe('Italienska');
    expect(LANGUAGES.es.specialChars).toEqual(['á', 'é', 'í', 'ó', 'ú', 'ü', 'ñ', '¿', '¡']);
    expect(LANGUAGES.it.specialChars).toEqual(['à', 'è', 'é', 'ì', 'ò', 'ù']);
    for (const l of LANG_CODES) expect(LANGUAGES[l].accent).toBeTruthy();
  });
});

describe('getGrammar', () => {
  it('normalises legacy French nouns', () => {
    expect(getGrammar('fr', 'noun', { gender: 'f', article: 'la', plural: 'maisons' })).toEqual({ gender: 'f', article: { def: 'la', indef: 'une', defPlural: 'les' }, plural: 'maisons' });
    expect(getGrammar('fr', 'noun', { gender: 'm/f', article: "l'" }).gender).toBe('mf');
  });
  it('normalises legacy French verbs (strips pronouns, keeps auxiliary)', () => {
    const g = getGrammar('fr', 'verb', { conjugation: { 'présent': 'je suis, tu es, il est, nous sommes, vous êtes, ils sont', 'participe passé': 'été', 'passé composé': "j'ai été, tu as été, il a été, nous avons été, vous avez été, ils ont été" }, auxiliary: 'avoir' });
    expect(g.verb?.tenses?.present).toEqual(['suis', 'es', 'est', 'sommes', 'êtes', 'sont']);
    expect(g.verb?.tenses?.perfect?.[0]).toBe('ai été');
    expect(g.verb?.participle).toBe('été');
    expect(g.verb?.auxiliary).toBe('avoir');
    expect(g.verb?.pronouns).toEqual(PRONOUNS.fr);
    expect(g.verb?.tenseLabels?.perfect).toEqual(TENSES.fr!.perfect);
  });
  it('completes legacy French adjectives with the lemma', () => {
    expect(getGrammar('fr', 'adjective', { feminine: 'grande', plural: 'grands', femininePlural: 'grandes' }, 'grand').adj).toEqual({ ms: 'grand', fs: 'grande', mp: 'grands', fp: 'grandes' });
    expect(getGrammar('fr', 'adjective', { feminine: 'grande', plural: 'grands', femininePlural: 'grandes' }).adj).toBeUndefined();
  });
  it('normalises Swedish nouns and verbs', () => {
    const n = getGrammar('sv', 'noun', { enEtt: 'ett', indefinite: 'ett hus', definite: 'huset', plural: 'hus', definitePlural: 'husen' });
    expect(n.gender).toBe('n');
    expect(n.article).toEqual({ indef: 'ett' });
    expect(n.sv).toEqual({ article: 'ett', definite: 'huset', plural: 'hus', definitePlural: 'husen' });
    expect(getGrammar('sv', 'verb', { infinitive: 'ha', present: 'har', past: 'hade', supine: 'haft' }).principal).toEqual({ infinitive: 'ha', present: 'har', past: 'hade', supine: 'haft' });
  });
  it('passes the normalised es/it shape through and adds labels', () => {
    const raw = { gender: 'f', article: { def: 'la', indef: 'una', defPlural: 'las' }, plural: 'casas' };
    expect(getGrammar('es', 'noun', JSON.stringify(raw))).toEqual(raw);
    const v = getGrammar('it', 'verb', { verb: { auxiliary: 'essere', irregular: true, reflexive: false, tenses: { present: ['vado', 'vai', 'va', 'andiamo', 'andate', 'vanno'], bad: ['x'] } } });
    expect(v.verb?.tenses).toEqual({ present: ['vado', 'vai', 'va', 'andiamo', 'andate', 'vanno'] });
    expect(v.verb?.tenseLabels?.present.sv).toBe('Presens');
    expect(v.verb?.pronouns?.[5]).toBe('loro');
  });
  it('never throws on junk', () => {
    expect(getGrammar('es', 'noun', null)).toEqual({});
    expect(getGrammar('es', 'noun', '{bad')).toEqual({});
    expect(getGrammar('zh', 'noun', { measureWords: ['个'] })).toEqual({});
  });
  it('withPronoun elides French je', () => {
    expect(withPronoun('fr', 'je', 'ai été')).toBe("j'ai été");
    expect(withPronoun('fr', 'je', 'suis')).toBe('je suis');
    expect(withPronoun('es', 'él/ella/usted', 'come')).toBe('él come');
  });
});

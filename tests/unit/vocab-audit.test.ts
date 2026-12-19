import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs helper module
import { isPinyinSyllable, isValidPinyin, isKana, glossProblem, svGlossProblem, nounHasGender, senseIssues } from '../../scripts/vocab/audit-lib.mjs';
// @ts-expect-error plain .mjs script
import { auditLang } from '../../scripts/vocab/audit.mjs';

describe('vocab audit helpers', () => {
  it('validates pinyin', () => {
    for (const p of ['wǒ', 'nǐ hǎo', 'píngguǒ', 'lǜ', 'nǚ', 'cèlu:è', 'yī', 'de', 'diǎnr', "xī'ān"]) expect(isValidPinyin(p), p).toBe(true);
    for (const p of ['', 'xqz', 'wǒx', 'hello']) expect(isValidPinyin(p), p).toBe(false);
    expect(isPinyinSyllable('zhāo')).toBe(true);
  });
  it('validates kana', () => {
    expect(isKana('あおい')).toBe(true);
    expect(isKana('アパート')).toBe(true);
    expect(isKana('頂く')).toBe(false);
    expect(isKana('')).toBe(false);
  });
  it('flags unusable glosses', () => {
    expect(glossProblem('nominative case', 'pronoun')).toBe('jargon');
    expect(glossProblem('we or us spoken to)', 'pronoun')).toBe('unbalanced');
    expect(glossProblem('to should', 'verb')).toBe('modal');
    expect(glossProblem('house', 'noun')).toBe('');
    expect(svGlossProblem('presens')).toBe('jargon');
    expect(svGlossProblem('hus')).toBe('');
  });
  it('checks noun gender info per language', () => {
    expect(nounHasGender('fr', { gender: 'f', article: 'la' })).toBe(true);
    expect(nounHasGender('it', {})).toBe(false);
    expect(nounHasGender('sv', { enEtt: 'en' })).toBe(true);
    expect(nounHasGender('zh', {})).toBe(true);
  });
  it('detects sense problems', () => {
    expect(senseIssues({ pos: 'noun', examples: [{}], senses: [{ pos: 'noun', examples: [0] }] })).toEqual([]);
    expect(senseIssues({ pos: 'noun', examples: [{}], senses: [{ pos: 'noun', examples: [3] }] })).toHaveLength(1);
    expect(senseIssues({ pos: 'noun', examples: [], senses: [{ pos: 'verb', examples: [] }] })[0]).toMatch(/pos/);
  });
  it('audits a tiny dataset', () => {
    const e = (id: string, extra = {}) => ({ id, lang: 'fr', lemma: id, pos: 'noun', level: 'A1', translations: { en: ['x'], sv: ['y'] }, grammar: { gender: 'm', article: 'le' }, ...extra });
    const r = auditLang('fr', [e('a'), e('a'), e('b', { level: 'Z9', translations: { en: [] }, grammar: {} })]);
    expect(r.total).toBe(3);
    expect(r.counts.duplicate_id).toBe(1);
    expect(r.counts.invalid_level).toBe(1);
    expect(r.counts.missing_en).toBe(1);
    expect(r.counts.noun_no_gender).toBe(1);
  });
});

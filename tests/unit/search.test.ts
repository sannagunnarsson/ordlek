import { describe, expect, it } from 'vitest';
import { kanaToRomaji, pinyinNumbered, pinyinToneless, scoreEntry, type SearchableEntry } from '../../shared/search.ts';

const hui: SearchableEntry = { lang: 'zh', lemma: '会', traditional: '會', reading: 'huì', forms: ['会', '會'], translations: { en: ['can', 'to be able to', 'meeting'], sv: ['kunna'] } };
const nihao: SearchableEntry = { lang: 'zh', lemma: '你好', reading: 'nǐ hǎo', translations: { en: ['hello'] } };
const nu: SearchableEntry = { lang: 'zh', lemma: '女', reading: 'nǚ', translations: { en: ['female', 'woman'] } };
const taberu: SearchableEntry = { lang: 'ja', lemma: '食べる', reading: 'たべる', forms: ['食べる', 'たべる', '食べます'], translations: { en: ['to eat'], sv: ['äta'] } };
const tokyo: SearchableEntry = { lang: 'ja', lemma: '東京', reading: 'とうきょう', translations: { en: ['Tokyo'] } };
const fete: SearchableEntry = { lang: 'fr', lemma: 'fête', forms: ['fête', 'fêtes'], translations: { en: ['party', 'name day'], sv: ['fest'] } };
const bar: SearchableEntry = { lang: 'sv', lemma: 'bar', forms: ['bar', 'bara'], translations: { en: ['bare', 'naked'] } };
const bar2: SearchableEntry = { lang: 'sv', lemma: 'bär', forms: ['bär', 'bäret'], translations: { en: ['berry'] } };
const q = (raw: string, expansions?: string[]) => ({ raw, expansions });

describe('pinyin helpers', () => {
  it('folds and numbers tones', () => {
    expect(pinyinToneless('Nǐ hǎo')).toBe('ni hao');
    expect(pinyinNumbered('nǐ hǎo')).toBe('ni3 hao3');
    expect(pinyinNumbered('huì')).toBe('hui4');
    expect(pinyinNumbered('nǚ')).toBe('nu3');
  });
});

describe('Mandarin search', () => {
  it('finds 会 by character, traditional, toned, toneless and numbered pinyin, case-insensitively', () => {
    for (const s of ['会', '會', 'huì', 'hui', 'HUI', 'hui4']) expect(scoreEntry(hui, q(s)), s).toBeGreaterThanOrEqual(80);
  });
  it('handles multi-syllable pinyin with or without spaces and ü/v', () => {
    for (const s of ['ni hao', 'nihao', 'ni3hao3', 'ni3 hao3', 'nǐhǎo']) expect(scoreEntry(nihao, q(s)), s).toBeGreaterThanOrEqual(80);
    for (const s of ['nü', 'nv', 'nu3', 'nv3']) expect(scoreEntry(nu, q(s)), s).toBeGreaterThanOrEqual(80);
  });
  it('wrong tone number does not match exactly', () => {
    expect(scoreEntry(hui, q('hui3'))).toBe(0);
  });
  it('finds by English and Swedish meaning, including Swedish inflection expansion', () => {
    expect(scoreEntry(hui, q('meeting'))).toBeGreaterThanOrEqual(60);
    expect(scoreEntry(hui, q('kunna'))).toBeGreaterThanOrEqual(60);
    expect(scoreEntry(hui, q('kan', ['kunna']))).toBeGreaterThanOrEqual(60);
    expect(scoreEntry(hui, q('kan'))).toBe(0);
  });
  it('can hide meanings (today\'s unanswered words)', () => {
    expect(scoreEntry(hui, q('meeting'), false)).toBe(0);
    expect(scoreEntry(hui, q('hui'), false)).toBe(100);
  });
});

describe('Japanese search', () => {
  it('kana → romaji', () => {
    expect(kanaToRomaji('たべる')).toBe('taberu');
    expect(kanaToRomaji('きょう')).toBe('kyou');
    expect(kanaToRomaji('しゃしん')).toBe('shashin');
    expect(kanaToRomaji('がっこう')).toBe('gakkou');
    expect(kanaToRomaji('コーヒー')).toBe('koohii');
    expect(kanaToRomaji('ちゃ')).toBe('cha');
  });
  it('finds by kanji, hiragana, katakana, romaji and loose long vowels', () => {
    for (const s of ['食べる', 'たべる', 'タベル', 'taberu', 'TABERU']) expect(scoreEntry(taberu, q(s)), s).toBeGreaterThanOrEqual(80);
    for (const s of ['toukyou', 'tokyo', 'tōkyō', 'とうきょう']) expect(scoreEntry(tokyo, q(s)), s).toBeGreaterThanOrEqual(80);
    expect(scoreEntry(taberu, q('eat'))).toBeGreaterThanOrEqual(60);
    expect(scoreEntry(taberu, q('eats'))).toBeGreaterThanOrEqual(60);
    expect(scoreEntry(taberu, q('äta'))).toBeGreaterThanOrEqual(60);
  });
});

describe('European languages', () => {
  it('French matches with or without accents', () => {
    for (const s of ['fête', 'fete', 'FÊTES', 'fest', 'party']) expect(scoreEntry(fete, q(s)), s).toBeGreaterThan(0);
  });
  it('Swedish keeps å/ä/ö distinct', () => {
    expect(scoreEntry(bar, q('bar'))).toBe(100);
    expect(scoreEntry(bar2, q('bar'))).toBe(0);
    expect(scoreEntry(bar2, q('bär'))).toBe(100);
    expect(scoreEntry(bar2, q('BÄR'))).toBe(100);
  });
});

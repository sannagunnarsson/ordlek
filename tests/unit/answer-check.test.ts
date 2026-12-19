import { describe, expect, it } from 'vitest';
import { checkMeaning, checkRecall, checkReading, checkTones, checkCharacters, checkSequence, normalizePinyin, tonelessPinyin, splitPinyin, syllableTone, toHiragana } from '../../shared/answer-check.ts';

describe('pinyin helpers', () => {
  it('converts numbered pinyin to tone marks', () => {
    expect(normalizePinyin('hui4')).toBe('huì');
    expect(normalizePinyin('ni3 hao3')).toBe('nǐhǎo');
    expect(normalizePinyin('lv3')).toBe('lǚ');
    expect(normalizePinyin('nü3')).toBe('nǚ');
    expect(normalizePinyin('liu2')).toBe('liú'); // last vowel
    expect(normalizePinyin('zhou1')).toBe('zhōu'); // o in ou
    expect(normalizePinyin('xue2')).toBe('xué'); // e
    expect(normalizePinyin('ma5')).toBe('ma');
  });
  it('strips tones', () => {
    expect(tonelessPinyin('huì')).toBe('hui');
    expect(tonelessPinyin('nǚ')).toBe('nü');
  });
  it('splits concatenated readings into syllables and reads tones', () => {
    expect(splitPinyin('wǒmen')).toEqual(['wǒ', 'men']);
    expect(splitPinyin('xiànzài')).toEqual(['xiàn', 'zài']);
    expect(splitPinyin('gōngzuò')).toEqual(['gōng', 'zuò']);
    expect(splitPinyin('shíhou')).toEqual(['shí', 'hou']);
    expect(splitPinyin('123')).toBeNull();
    expect(['wǒ', 'men'].map(syllableTone)).toEqual([3, 5]);
  });
});

describe('meaning', () => {
  const g = { en: ['house', 'home'], sv: ['hus', 'hem'] };
  it('accepts Swedish and English glosses', () => {
    expect(checkMeaning('hus', g, 'sv').correct).toBe(true);
    expect(checkMeaning('a house', g, 'en').correct).toBe(true);
    expect(checkMeaning('home', g, 'sv').correct).toBe(true); // English fallback
  });
  it('tolerates a typo but rejects other words', () => {
    expect(checkMeaning('hause', g, 'en')).toMatchObject({ correct: true, note: 'typo' });
    expect(checkMeaning('katt', g, 'sv').correct).toBe(false);
    expect(checkMeaning('', g, 'sv').correct).toBe(false);
  });
});

describe('recall', () => {
  const hui = { lang: 'zh', lemma: '会', traditional: '會', reading: 'huì' };
  it('requires the right character; a homophone with the same pinyin is wrong', () => {
    expect(checkRecall('会', hui).correct).toBe(true);
    expect(checkRecall('會', hui).correct).toBe(true);
    expect(checkRecall('回', hui).correct).toBe(false); // huí
    expect(checkRecall('汇', hui).correct).toBe(false); // huì, same reading, different word
    expect(checkRecall('hui4', hui).correct).toBe(false); // pinyin not allowed unless the exercise says so
  });
  it('accepts pinyin only when allowed, with tones unless the exercise is tone-insensitive', () => {
    expect(checkRecall('hui4', hui, { allowReading: true })).toMatchObject({ correct: true, note: 'reading_only' });
    expect(checkRecall('huì', hui, { allowReading: true }).correct).toBe(true);
    expect(checkRecall('hui2', hui, { allowReading: true }).correct).toBe(false);
    expect(checkRecall('hui', hui, { allowReading: true }).correct).toBe(false);
    expect(checkRecall('hui', hui, { allowReading: true, toneInsensitive: true }).correct).toBe(true);
  });
  it('Japanese: kanji exact, kana only when allowed', () => {
    const t = { lang: 'ja', lemma: '食べる', reading: 'たべる' };
    expect(checkRecall('食べる', t).correct).toBe(true);
    expect(checkRecall('たべる', t).correct).toBe(false);
    expect(checkRecall('タベル', t, { allowReading: true }).correct).toBe(true);
  });
  it('spaced languages: case-insensitive, accent-lenient with a note, inflected forms from the list', () => {
    const t = { lang: 'fr', lemma: 'être', forms: ['suis', 'est'] };
    expect(checkRecall('Être', t).correct).toBe(true);
    expect(checkRecall('est', t).correct).toBe(true);
    expect(checkRecall('etre', t)).toMatchObject({ correct: true, note: 'accent' });
    expect(checkRecall('avoir', t).correct).toBe(false);
  });
});

describe('reading, tones, characters, sequences', () => {
  it('reading needs the exact tones unless told otherwise', () => {
    expect(checkReading('wo3', { lang: 'zh', reading: 'wǒ' }).correct).toBe(true);
    expect(checkReading('wo', { lang: 'zh', reading: 'wǒ' }).correct).toBe(false);
    expect(checkReading('wo', { lang: 'zh', reading: 'wǒ' }, { toneInsensitive: true }).correct).toBe(true);
    expect(checkReading('たべる', { lang: 'ja', reading: 'タベル' }).correct).toBe(true);
    expect(toHiragana('カタカナ')).toBe('かたかな');
  });
  it('tones must all match', () => {
    expect(checkTones([3, 5], [3, 5]).correct).toBe(true);
    expect(checkTones([3, 4], [3, 5]).correct).toBe(false);
    expect(checkTones([3], [3, 5]).correct).toBe(false);
    expect(checkTones([], []).correct).toBe(false);
  });
  it('characters must be exactly right', () => {
    expect(checkCharacters('会', '会', '會').correct).toBe(true);
    expect(checkCharacters('會', '会', '會').correct).toBe(true);
    expect(checkCharacters('汇', '会', '會').correct).toBe(false);
    expect(checkCharacters('', '会').correct).toBe(false);
  });
  it('sequences compare joined text, spaced or not', () => {
    expect(checkSequence(['Je', 'mange'], ['Je', 'mange'], true).correct).toBe(true);
    expect(checkSequence(['mange', 'Je'], ['Je', 'mange'], true).correct).toBe(false);
    expect(checkSequence(['我', '是'], ['我', '是'], false).correct).toBe(true);
  });
});

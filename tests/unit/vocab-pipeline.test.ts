import { describe, expect, it } from 'vitest';
import { isBlocked, segment, numberedToMarks, markSyllable, parseFurigana, wordTokens } from '../../scripts/vocab/text.mjs';
import { rankSwedish, comparePinyin, cleanSv, glossKeys, type TransGroup } from '../../scripts/vocab/sv-gloss.mjs';
import { scoreCandidate, glossRegex, matchForms, type Cand, type Tok } from '../../scripts/vocab/build-sentences.mjs';

describe('content filter', () => {
  it('blocks violence, death and crime in every language', () => {
    expect(isBlocked('他对杀父凶手进行了报复。', 'zh')).toBe(true);
    expect(isBlocked('He avenged the murder of his father.', 'en')).toBe(true);
    expect(isBlocked('Il a tué le chat.', 'fr')).toBe(true);
    expect(isBlocked('Han dog i går.', 'sv')).toBe(true);
    expect(isBlocked('トムを殺したのか？', 'ja')).toBe(true);
  });
  it('does not block everyday words that merely contain a blocked string', () => {
    expect(isBlocked('I have a new skill and a warm coat.', 'en')).toBe(false);
    expect(isBlocked('I love my dog.', 'en')).toBe(false); // "dog" is only blocked in Swedish (= died)
    expect(isBlocked('そればかり食べている。', 'ja')).toBe(false);
    expect(isBlocked('Jag har en hund.', 'sv')).toBe(false);
  });
});

describe('segmentation', () => {
  const dict = new Set(['演唱会', '大概', '持续', '小时', '我', '会', '说', '中文', '三个']);
  it('keeps compounds as one token so 会 inside 演唱会 is not a match', () => {
    const toks = segment('演唱会大概持续三个小时。', dict);
    expect(toks).toContain('演唱会');
    expect(toks).not.toContain('会');
  });
  it('finds 会 as a standalone token', () => {
    expect(segment('我会说中文。', dict)).toEqual(['我', '会', '说', '中文', '。']);
  });
  it('tokenises French elision', () => {
    expect(wordTokens("J'aime l'école.").map((x) => x.t)).toEqual(['J', 'aime', 'l', 'école']);
  });
});

describe('pinyin', () => {
  it('places tone marks by the standard rules', () => {
    expect(markSyllable('hao3')).toBe('hǎo');
    expect(markSyllable('lv4')).toBe('lǜ');
    expect(markSyllable('nu:3')).toBe('nǚ');
    expect(markSyllable('dou1')).toBe('dōu');
    expect(markSyllable('gui4')).toBe('guì');
    expect(markSyllable('le5')).toBe('le');
    expect(markSyllable('Wo3')).toBe('Wǒ');
  });
  it('converts a Tatoeba transcription to readable pinyin', () => {
    expect(numberedToMarks('wo3 hui4 shuo1 zhong1wen2 .')).toBe('wǒ huì shuō zhōngwén.');
    expect(numberedToMarks('xi1an1 hen3 piao4liang5 ！')).toBe("xī'ān hěn piàoliang!");
  });
});

describe('furigana', () => {
  it('parses Tatoeba furigana into ruby segments', () => {
    expect(parseFurigana('[私|わたし]は[学生|がく|せい]です。', '私は学生です。')).toEqual([['私', 'わたし'], ['は', null], ['学生', 'がくせい'], ['です。', null]]);
  });
  it('rejects a transcription that does not match the sentence', () => {
    expect(parseFurigana('[私|わたし]は', '僕は')).toBeNull();
  });
});

describe('Swedish glosses from translation tables', () => {
  const groups: TransGroup[] = [
    { w: 'can', p: 'verb', s: 'to be able to; to know how to', sv: ['kunna'], zh: [['會', 'huì'], ['会', 'huì'], ['能', 'néng']] },
    { w: 'meeting', p: 'noun', s: 'gathering of persons', sv: ['möte'], zh: [['会', 'huì']] },
    { w: 'accounting', p: 'noun', s: 'bookkeeping', sv: ['bokföring'], zh: [['会', 'kuài']] },
    { w: 'cup', p: 'noun', s: 'drinking vessel', sv: ['kopp'], zh: [['会', 'huì']] },
  ];
  const hui = { lang: 'zh', lemma: '会', traditional: '會', reading: 'huì', pos: 'verb', translations: { en: ['can', 'to have the skill', 'to know how to', 'meeting'] } };
  const back = (w: string) => ({ kunna: ['can, to be able to'], möte: ['meeting'], kopp: ['cup'], bokföring: ['accounting'] } as Record<string, string[]>)[w] ?? null;
  it('accepts tables whose sense agrees with the entry glosses', () => {
    const r = rankSwedish(hui, groups, back).map((x) => x.sv);
    expect(r[0]).toBe('kunna');
    expect(r).not.toContain('kopp'); // "cup" is not one of the entry's glosses
  });
  it('rejects tables whose pinyin is another reading', () => {
    const r = rankSwedish({ ...hui, translations: { en: ['can', 'accounting'] } }, groups, back).map((x) => x.sv);
    expect(r).not.toContain('bokföring');
    expect(comparePinyin('kuài', 'huì')).toBe('differs');
    expect(comparePinyin('hǎo', 'hào')).toBe('tone');
  });
  it('drops candidates below the confidence threshold', () => {
    expect(rankSwedish(hui, groups.slice(3), back)).toEqual([]);
  });
  it('normalises glosses and Swedish words', () => {
    expect(glossKeys('to be able to')).toContain('able');
    expect(cleanSv('-het')).toBe('');
    expect(cleanSv('tycka om')).toBe('tycka om');
  });
});

describe('example scoring', () => {
  const tok = (t: string, lv: Tok['lv'], target = false): Tok => ({ t, lv, target });
  const base = { clauses: 0, commas: 0, sv: [], endsOk: true };
  const ctx = { lang: 'zh' as const, L: 0, enRe: ['right', 'correct'].map((g) => glossRegex(g)!).filter(Boolean), svRe: [] };
  const easy: Cand = { ...base, len: 4, toks: [tok('你', 0), tok('说', 0), tok('得', 0), tok('对', 0, true), tok('。', 'p')], en: ["You're right."] };
  const hard: Cand = { ...base, len: 10, commas: 0, toks: [tok('他', 0), tok('对', 0, true), tok('凶手', 'u'), tok('进行', 3), tok('了', 0), tok('报复', 'u'), tok('。', 'p')], en: ['He took revenge on the culprit.'] };
  it('prefers a short everyday sentence in the intended sense for an HSK1 learner', () => {
    expect(scoreCandidate(ctx, easy).score).toBeGreaterThan(scoreCandidate(ctx, hard).score);
  });
  it('rewards translations that contain one of the glosses', () => {
    const noGloss = { ...easy, en: ['Indeed you are.'] };
    expect(scoreCandidate(ctx, easy).score - scoreCandidate(ctx, noGloss).score).toBeGreaterThanOrEqual(2.5);
  });
  it('matches inflected English glosses', () => {
    expect(glossRegex('to eat')!.test('She eats rice.')).toBe(true);
    expect(glossRegex('to eat')!.test('Great weather.')).toBe(false);
  });
});

describe('Swedish match forms', () => {
  it('uses lemma + inflection table, not the noisy Wiktionary form list', () => {
    expect(matchForms({ lang: 'sv', lemma: 'jag', forms: ['jag', 'mig', 'du', 'den', 'en'], grammar: {} })).toEqual(['jag']);
    expect(matchForms({ lang: 'sv', lemma: 'hus', forms: ['hus', 'husar'], grammar: { enEtt: 'ett', indefinite: 'ett hus', definite: 'huset', plural: 'hus', definitePlural: 'husen' } })).toEqual(['hus', 'huset', 'husen']);
  });
});

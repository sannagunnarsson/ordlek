import { describe, expect, it } from 'vitest';
import { evaluateMeaning, type MeaningEntry } from '../../shared/evaluate.ts';
import { orderExamples, tagExamples } from '../../server/services/words.ts';

const ta: MeaningEntry = { lang: 'zh', pos: 'pronoun', glosses: { en: ['she'], sv: ['hon'] } };
const dui: MeaningEntry = {
  lang: 'zh', pos: 'preposition',
  glosses: { en: ['towards', 'for', 'regarding', 'right', 'correct'], sv: ['mot', 'för', 'när det gäller', 'rätt', 'riktig'] },
  senses: [
    { pos: 'preposition', en: ['towards', 'at', 'for', 'concerning', 'regarding'], sv: ['mot', 'för', 'när det gäller'] },
    { pos: 'adjective', en: ['right', 'correct'], sv: ['rätt', 'riktig', 'korrekt'] },
    { pos: 'verb', en: ['to treat (sb a certain way)', 'to face'], sv: ['behandla', 'vara vänd mot'] },
    { pos: 'classifier', en: ['couple', 'pair'], sv: ['par'] },
  ],
  accept: { en: ['yes', "that's right"], sv: ['ja', 'just det'] },
};

describe('evaluateMeaning: isolated recall', () => {
  it('accepts subject and object pronouns for a caseless language (她: she / her, hon / henne)', () => {
    expect(evaluateMeaning('she', ta, 'en')).toMatchObject({ verdict: 'correct', reason: 'exact' });
    expect(evaluateMeaning('her', ta, 'en')).toMatchObject({ verdict: 'correct', correct: true, reason: 'grammatical_variant', taught: ['she'] });
    expect(evaluateMeaning('Her', ta, 'en').correct).toBe(true);
    expect(evaluateMeaning('henne', ta, 'sv')).toMatchObject({ verdict: 'correct', reason: 'grammatical_variant' });
    expect(evaluateMeaning('hon', ta, 'sv').verdict).toBe('correct');
  });
  it('does not treat another pronoun as a typo (she → he)', () => {
    for (const [a, l] of [['he', 'en'], ['han', 'sv']] as const) expect(evaluateMeaning(a, ta, l)).toMatchObject({ verdict: 'near_miss', correct: false, near: { kind: 'gender' } });
    for (const a of ['him', 'they', 'hers']) expect(evaluateMeaning(a, ta, 'en').correct, a).toBe(false);
  });
  it('accepts curated and other-sense meanings of 对 as correct alternatives', () => {
    expect(evaluateMeaning('yes', dui, 'en')).toMatchObject({ verdict: 'correct_alternative', correct: true, counts: true, reason: 'alternative' });
    expect(evaluateMeaning('ja', dui, 'sv')).toMatchObject({ verdict: 'correct_alternative', reason: 'alternative' });
    expect(evaluateMeaning('pair', dui, 'en')).toMatchObject({ verdict: 'correct_alternative', reason: 'other_sense' });
    expect(evaluateMeaning('to face', dui, 'en').verdict).toBe('correct_alternative');
    expect(evaluateMeaning('towards', dui, 'en').verdict).toBe('correct');
    expect(evaluateMeaning('right', dui, 'en').verdict).toBe('correct');
    expect(evaluateMeaning('banana', dui, 'en').verdict).toBe('incorrect');
  });
  it('falls back to English answers for a Swedish learner', () => {
    expect(evaluateMeaning('her', ta, 'sv').correct).toBe(true);
    expect(evaluateMeaning('yes', dui, 'sv').correct).toBe(true);
  });
  it('handles articles, infinitive markers, case, spacing and punctuation', () => {
    const eat: MeaningEntry = { lang: 'fr', pos: 'verb', glosses: { en: ['to eat'], sv: ['äta'] } };
    for (const a of ['eat', 'to eat', '  To   Eat! ']) expect(evaluateMeaning(a, eat, 'en').verdict).toBe('correct');
    expect(evaluateMeaning('att äta', eat, 'sv').verdict).toBe('correct');
    const house: MeaningEntry = { lang: 'zh', pos: 'noun', glosses: { en: ['house'] } };
    expect(evaluateMeaning('a house', house, 'en').verdict).toBe('correct');
  });
  it('accepts plural for a numberless language, and explains it as a near miss where number exists', () => {
    expect(evaluateMeaning('houses', { lang: 'zh', pos: 'noun', glosses: { en: ['house'] } }, 'en')).toMatchObject({ verdict: 'correct', reason: 'grammatical_variant' });
    expect(evaluateMeaning('houses', { lang: 'fr', pos: 'noun', glosses: { en: ['house'] } }, 'en')).toMatchObject({ verdict: 'near_miss', correct: false, near: { kind: 'number', matched: 'house' } });
    expect(evaluateMeaning('cities', { lang: 'ja', pos: 'noun', glosses: { en: ['city'] } }, 'en').verdict).toBe('correct');
  });
  it('gives typos an almost verdict that still counts as correct', () => {
    expect(evaluateMeaning('towrds', dui, 'en')).toMatchObject({ verdict: 'almost', correct: true, reason: 'typo' });
  });
});

describe('evaluateMeaning: contextual recall', () => {
  it('only the taught sense is correct; another sense is review and does not count', () => {
    const prep = evaluateMeaning('towards', dui, 'en', { context: 'contextual', sense: 0 });
    expect(prep.verdict).toBe('correct');
    const adj = evaluateMeaning('right', dui, 'en', { context: 'contextual', sense: 0 });
    expect(adj).toMatchObject({ verdict: 'review', correct: false, counts: false, reason: 'other_context' });
    expect(evaluateMeaning('yes', dui, 'en', { context: 'contextual', sense: 0 }).counts).toBe(false);
    expect(evaluateMeaning('banana', dui, 'en', { context: 'contextual', sense: 0 })).toMatchObject({ verdict: 'incorrect', counts: true });
  });
});

describe('example selection', () => {
  const senses = JSON.stringify([
    { pos: 'preposition', en: ['towards'], sv: ['mot'], examples: [1] },
    { pos: 'adjective', en: ['right'], sv: ['rätt'], examples: [0, 2] },
  ]);
  const ex: { text: string; translations: Record<string, string> }[] = [
    { text: '你说的对。', translations: { en: "You're right." } },
    { text: '水果对身体非常好。', translations: { en: 'Fruit is very good for your body.' } },
    { text: '我知道那不是对的。', translations: { en: "I knew that wasn't correct." } },
    { text: '您说得对。这里的面汤比较贵。', translations: { en: "You're right.", sv: 'Ni har rätt.' } },
  ];
  it('puts the taught sense first and labels examples of another sense (对 towards ≠ 你说的对)', () => {
    const tagged = tagExamples(ex, senses);
    const order = orderExamples(tagged, senses, { en: ['towards'] });
    expect(order[0]).toBe(1);
    expect(tagged[0].otherSense).toMatchObject({ pos: 'adjective', gloss: { en: 'right', sv: 'rätt' } });
    expect(tagged[1].otherSense).toBeUndefined();
    expect(order.slice(-3).sort()).toEqual([0, 2, 3]);
    // not listed under any sense, but its translation only fits "right": labelled as the other meaning too
    expect(tagged[3].otherSense).toMatchObject({ pos: 'adjective' });
  });
  it('leaves an unlisted example unlabelled when its translation also fits the taught sense or nothing', () => {
    const tagged = tagExamples([...ex, { text: '对我来说', translations: { en: 'For me, that is right.' } }, { text: '对', translations: { en: 'Hello.' } }],
      JSON.stringify([{ pos: 'preposition', en: ['towards', 'for'], examples: [1] }, { pos: 'adjective', en: ['right'], examples: [0, 2] }]));
    expect(tagged[4].otherSense).toBeUndefined();
    expect(tagged[5].otherSense).toBeUndefined();
  });
  it('without curated senses, prefers examples whose translation uses the taught gloss, then shorter ones', () => {
    const order = orderExamples([
      { text: 'Il mange une pomme rouge et une poire.', translations: { en: 'He eats a red apple and a pear.' } },
      { text: 'Elle court vite.', translations: { en: 'She runs fast.' } },
      { text: 'Je mange.', translations: { en: 'I am eating.' } },
    ], null, { en: ['to eat'] });
    expect(order).toEqual([2, 0, 1]);
  });
});

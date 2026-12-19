import { describe, expect, it } from 'vitest';
import { buildIndex, displaySenses, normalizeSenses, primaryFirst, segment, senseGloss, type IndexRow } from '../../server/services/lexicon-text.ts';

const zh: IndexRow[] = [
  { id: 'zh:我:pronoun', lemma: '我', pos: 'pronoun', freq_rank: 1 },
  { id: 'zh:现在:noun', lemma: '现在', pos: 'noun', freq_rank: 2 },
  { id: 'zh:现:verb', lemma: '现', pos: 'verb', freq_rank: 900 },
  { id: 'zh:在:preposition', lemma: '在', pos: 'preposition', freq_rank: 3 },
  { id: 'zh:才:adverb', lemma: '才', pos: 'adverb', freq_rank: 4 },
  { id: 'zh:来:verb', lemma: '来', pos: 'verb', freq_rank: 5 },
  { id: 'zh:为什么:pronoun', lemma: '为什么', traditional: '為什麼', pos: 'pronoun', freq_rank: 6 },
];
const fr: IndexRow[] = [
  { id: 'fr:manger:verb', lemma: 'manger', pos: 'verb', freq_rank: 1, forms: ['manger', 'mange', 'mangent'] },
  { id: 'fr:chat:noun', lemma: 'chat', pos: 'noun', freq_rank: 2, forms: ['chat', 'chats'] },
  { id: 'fr:être:verb', lemma: 'être', pos: 'verb', freq_rank: 3, forms: ['être', 'est', 'sont'] },
  { id: 'fr:peut-être:adverb', lemma: 'peut-être', pos: 'adverb', freq_rank: 4 },
  { id: 'fr:homme:noun', lemma: 'homme', pos: 'noun', freq_rank: 5, forms: ['homme', 'hommes'] },
];

describe('segmentation', () => {
  it('uses the longest match for Chinese and keeps everything else as plain text', () => {
    const idx = buildIndex('zh', zh);
    const toks = segment(idx, '为什么现在才来？');
    expect(toks.map((t) => t.t)).toEqual(['为什么', '现在', '才', '来', '？']);
    expect(toks.filter((t) => t.id).map((t) => t.id)).toEqual(['zh:为什么:pronoun', 'zh:现在:noun', 'zh:才:adverb', 'zh:来:verb']);
    expect(toks.map((t) => t.t).join('')).toBe('为什么现在才来？');
  });
  it('matches traditional characters and falls back to single characters', () => {
    const idx = buildIndex('zh', zh);
    expect(segment(idx, '為什麼')[0]).toMatchObject({ t: '為什麼', id: 'zh:为什么:pronoun' });
    expect(segment(idx, '现在')[0].id).toBe('zh:现在:noun');
    expect(segment(idx, '现')[0].id).toBe('zh:现:verb');
  });
  it('keeps latin text and digits in Chinese sentences untouched', () => {
    const idx = buildIndex('zh', zh);
    const toks = segment(idx, 'iPhone 我 12');
    expect(toks.map((t) => t.t).join('')).toBe('iPhone 我 12');
    expect(toks.filter((t) => t.id)).toHaveLength(1);
  });
  it('resolves inflected forms and preserves punctuation for European languages', () => {
    const idx = buildIndex('fr', fr);
    const toks = segment(idx, 'Les chats mangent, non ?');
    expect(toks.map((t) => t.t).join('')).toBe('Les chats mangent, non ?');
    expect(toks.find((t) => t.t === 'chats')).toMatchObject({ id: 'fr:chat:noun', form: 'chats' });
    expect(toks.find((t) => t.t === 'mangent')).toMatchObject({ id: 'fr:manger:verb', form: 'mangent' });
    expect(toks.find((t) => t.t === 'Les')?.id).toBeUndefined();
  });
  it('handles elision, hyphenated words and capital letters', () => {
    const idx = buildIndex('fr', fr);
    expect(segment(idx, "L'homme est peut-être là.").filter((t) => t.id).map((t) => t.id)).toEqual(['fr:homme:noun', 'fr:être:verb', 'fr:peut-être:adverb']);
    expect(segment(idx, 'Manger')[0].id).toBe('fr:manger:verb');
  });
  it('does not guess across accents: "des" is not the noun "dé"', () => {
    const idx = buildIndex('fr', [{ id: 'fr:dé:noun', lemma: 'dé', pos: 'noun', freq_rank: 9, forms: ['dé', 'dés'] }]);
    expect(segment(idx, 'des')[0].id).toBeUndefined();
    expect(segment(idx, 'dés')[0].id).toBe('fr:dé:noun');
  });
  it('prefers the lemma, then the more frequent entry, when a form is ambiguous', () => {
    const idx = buildIndex('fr', [
      { id: 'fr:a:noun', lemma: 'rare', pos: 'noun', freq_rank: 50, forms: ['sont'] },
      { id: 'fr:être:verb', lemma: 'être', pos: 'verb', freq_rank: 3, forms: ['sont'] },
      { id: 'fr:sont:noun', lemma: 'sont', pos: 'noun', freq_rank: 900 },
    ]);
    const t = segment(idx, 'sont')[0];
    expect(t.id).toBe('fr:sont:noun');
    expect(t.alts).toEqual(['fr:être:verb', 'fr:a:noun']);
  });
});

describe('senses', () => {
  const tr = { en: ['right', 'correct', 'towards'], sv: ['rätt', 'mot'] };
  it('falls back to one sense built from word class and translations', () => {
    expect(displaySenses(null, 'preposition', tr)).toEqual([{ pos: 'preposition', en: ['right', 'correct', 'towards'], sv: ['rätt', 'mot'] }]);
    expect(displaySenses([], 'noun', { en: ['house'] })).toEqual([{ pos: 'noun', en: ['house'] }]);
    expect(displaySenses(null, 'noun', {})).toEqual([]);
  });
  it('puts the sense of the entry word class first (对 is a preposition, not "korrekt")', () => {
    const raw = [{ pos: 'adjective', en: ['right'], sv: ['rätt'] }, { pos: 'preposition', en: ['towards'], sv: ['mot'] }, { pos: 'verb', en: ['to face'] }];
    const out = displaySenses(raw, 'preposition', tr);
    expect(out.map((s) => s.pos)).toEqual(['preposition', 'adjective', 'verb']);
    expect(primaryFirst(out, 'preposition')).toBe(out);
  });
  it('reads the contract shape (gloss, note, inline examples) as well as the stored one', () => {
    const [s] = normalizeSenses([{ pos: 'verb', gloss: { en: ['can'], sv: ['kunna'] }, note: { en: 'Subject + 会 + verb' }, examples: [{ text: '我会游泳。', translation: { en: 'I can swim.' } }] }]);
    expect(s).toMatchObject({ pos: 'verb', en: ['can'], sv: ['kunna'], note: { en: 'Subject + 会 + verb' } });
    expect(s.exampleItems?.[0].text).toBe('我会游泳。');
    expect(normalizeSenses([{ pos: 'verb', en: ['x'], examples: [0, 2] }])[0].examples).toEqual([0, 2]);
  });
  it('drops senses without a gloss and ignores junk', () => {
    expect(normalizeSenses([{ pos: 'verb' }, null, 'x', { pos: 'noun', en: ['a'] }]).map((s) => s.pos)).toEqual(['noun']);
    expect(normalizeSenses('nope')).toEqual([]);
  });
  it('shows English glosses (flagged) when a sense has no Swedish', () => {
    expect(senseGloss({ pos: 'noun', en: ['heel'] }, 'sv')).toEqual({ gloss: ['heel'], english: true });
    expect(senseGloss({ pos: 'noun', en: ['heel'], sv: ['häl'] }, 'sv')).toEqual({ gloss: ['häl'], english: false });
    expect(senseGloss({ pos: 'noun', en: ['heel'], sv: ['häl'] }, 'en')).toEqual({ gloss: ['heel'], english: false });
  });
});

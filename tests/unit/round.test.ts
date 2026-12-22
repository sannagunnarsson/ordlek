// Whose turn it is in a duel: one rule for Today, the group's Duel tab and the texts.
import { describe, expect, it } from 'vitest';
import { roundOf } from '../../src/lib/round.ts';
import { fill } from '../../src/lib/fill.ts';
import type { Exchange } from '../../src/components/play';

const who = (id: string) => ({ id, username: id, displayName: id, avatar: 'sun', avatarColor: 'lime' });
type Verdict = 'correct' | 'incorrect' | 'pending';
/** One half of a round: author writes, translator answers. */
const half = (author: string, translator: string, o: { written?: boolean; answered?: boolean; verdict?: Verdict; appeal?: { by: string; status: string } } = {}): Exchange => ({
  matchId: 'm', author: who(author), translator: who(translator), role: author === 'me' ? 'author' : translator === 'me' ? 'translator' : 'spectator', sentenceReady: Boolean(o.written),
  sentence: o.written ? { id: 's', text: 'x', word: { id: 'w', lemma: 'x', reading: null }, wordFound: true, intendedTranslation: null } : null,
  translation: o.answered ? { id: 't', text: 'y', at: '' } : null,
  evaluation: o.verdict ? { id: 'e', method: 'author', verdict: o.verdict, explanation: null, suggested: null, mistakes: [], confidence: null } : null,
  appeals: o.appeal ? [{ id: 'a', reason: 'because', at: '', resolvedAt: null, ...o.appeal }] : [], reactions: [],
});
const state = (theirs: Parameters<typeof half>[2], mine: Parameters<typeof half>[2], other = 'anton') => {
  const r = roundOf([half('anton', 'me', theirs), half('me', other, mine)], 'me');
  return r && [r.kind, r.act, r.who.id];
};

describe('roundOf', () => {
  it('has nothing to say without a round of my own', () => {
    expect(roundOf([], 'me')).toBeNull();
    expect(roundOf([half('anton', 'max', { written: true })], 'me')).toBeNull();
  });
  it('puts what I can do now first, in the order that keeps the other player from waiting', () => {
    expect(state({ written: true }, {})).toEqual(['translate', true, 'anton']);
    expect(state({ written: true }, { written: true, answered: true, verdict: 'pending' })).toEqual(['translate', true, 'anton']);
    expect(state({ written: true, answered: true, verdict: 'pending' }, { written: true, answered: true, verdict: 'pending' })).toEqual(['review', true, 'anton']);
    expect(state({}, {})).toEqual(['write', true, 'anton']);
  });
  it('says who I am waiting for, and for what', () => {
    expect(state({ written: true, answered: true, verdict: 'pending' }, { written: true })).toEqual(['wait_review', false, 'anton']);
    expect(state({}, { written: true })).toEqual(['wait_sentence', false, 'anton']);
    expect(state({ written: true, answered: true, verdict: 'correct' }, { written: true }, 'max')).toEqual(['wait_translation', false, 'max']);
  });
  it('asks me about an appeal only when I am the one who can answer it', () => {
    const done = { written: true, answered: true, verdict: 'correct' as const };
    expect(state(done, { ...done, verdict: 'incorrect', appeal: { by: 'anton', status: 'needs_manual' } })).toEqual(['appeal', true, 'anton']);
    expect(state({ ...done, verdict: 'incorrect', appeal: { by: 'me', status: 'needs_manual' } }, done)).toEqual(['wait_appeal', false, 'anton']);
    expect(state(done, { ...done, appeal: { by: 'anton', status: 'open' } })).toEqual(['wait_appeal', false, 'anton']);
    expect(state(done, { ...done, appeal: { by: 'anton', status: 'resolved' } })).toEqual(['done', false, 'anton']);
  });
  it('knows both outcomes when the round is over', () => {
    const r = roundOf([half('anton', 'me', { written: true, answered: true, verdict: 'correct' }), half('me', 'anton', { written: true, answered: true, verdict: 'incorrect' })], 'me');
    expect(r).toMatchObject({ kind: 'done', iGotIt: true, theyGotIt: false });
  });
});

describe('fill', () => {
  it('leaves out the Swedish genitive s after s, x and z', () => {
    expect(fill('{name}s mening', { name: 'Anton' })).toBe('Antons mening');
    expect(fill('{name}s mening', { name: 'Max' })).toBe('Max mening');
    expect(fill('{name}s mening till {b}', { name: 'Lars', b: 'Ås' })).toBe('Lars mening till Ås');
  });
  it('does not touch the English form or missing values', () => {
    expect(fill('{name}’s sentence, {n} {x}', { name: 'Max', n: 0 })).toBe('Max’s sentence, 0 ');
  });
});

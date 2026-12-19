import { describe, expect, it } from 'vitest';
import { newCard, reviewCard, previewDue, retrievability, directionsFor, isDue, type SrsCard } from '../../shared/srs.ts';

const t0 = new Date('2026-03-01T09:00:00.000Z');
const minutes = (d: Date, m: number) => new Date(d.getTime() + m * 60_000);
const days = (iso: string, now: Date) => (new Date(iso).getTime() - now.getTime()) / 86_400_000;

describe('shared/srs (ts-fsrs wrapper)', () => {
  it('a new card is due immediately and unreviewed', () => {
    const c = newCard(t0);
    expect(c).toMatchObject({ state: 0, reps: 0, lapses: 0, lastReview: null });
    expect(isDue(c, t0)).toBe(true);
  });

  it('Good on a new card enters learning with a short step; a second Good graduates to days', async () => {
    const c1 = await reviewCard(newCard(t0), 3, t0);
    expect(c1.state).toBe(1);
    expect(days(c1.due, t0)).toBeLessThan(1);
    const t1 = new Date(c1.due);
    const c2 = await reviewCard(c1, 3, t1);
    expect(c2.state).toBe(2);
    expect(days(c2.due, t1)).toBeGreaterThanOrEqual(1);
    expect(c2.reps).toBe(2);
    expect(c2.successes).toBe(2);
    expect(c2.lastReview).toBe(t1.toISOString());
  });

  it('is deterministic and does not mutate its input', async () => {
    const c = newCard(t0);
    const copy = JSON.stringify(c);
    const a = await reviewCard(c, 3, t0);
    const b = await reviewCard(c, 3, t0);
    expect(a).toEqual(b);
    expect(JSON.stringify(c)).toBe(copy);
  });

  it('grades order the next interval: Again < Hard <= Good <= Easy for a mature card', async () => {
    let c = newCard(t0);
    let now = t0;
    for (let i = 0; i < 4; i++) { c = await reviewCard(c, 3, now); now = new Date(c.due); }
    expect(c.state).toBe(2);
    const due = await previewDue(c, now);
    const d = (g: 1 | 2 | 3 | 4) => new Date(due[g]).getTime();
    expect(d(1)).toBeLessThan(d(2));
    expect(d(2)).toBeLessThanOrEqual(d(3));
    expect(d(3)).toBeLessThan(d(4));
  });

  it('Again on a review card counts a lapse and lowers stability; it goes to relearning', async () => {
    let c = newCard(t0);
    let now = t0;
    for (let i = 0; i < 3; i++) { c = await reviewCard(c, 3, now); now = new Date(c.due); }
    const failed = await reviewCard(c, 1, now);
    expect(failed.lapses).toBe(c.lapses + 1);
    expect(failed.state).toBe(3);
    expect(failed.stability).toBeLessThan(c.stability);
    expect(failed.successes).toBe(c.successes);
  });

  it('interval never exceeds the configured maximum', async () => {
    let c: SrsCard = newCard(t0);
    let now = t0;
    for (let i = 0; i < 30; i++) { c = await reviewCard(c, 4, now); now = new Date(c.due); }
    expect(c.scheduledDays).toBeLessThanOrEqual(365);
  });

  it('retrievability is null before a review and falls over time afterwards', async () => {
    expect(await retrievability(newCard(t0), t0)).toBeNull();
    let c = await reviewCard(newCard(t0), 3, t0);
    c = await reviewCard(c, 3, new Date(c.due));
    const at = new Date(c.lastReview!);
    const soon = await retrievability(c, minutes(at, 5));
    const later = await retrievability(c, new Date(at.getTime() + 30 * 86_400_000));
    expect(soon!).toBeGreaterThan(later!);
    expect(soon!).toBeLessThanOrEqual(1);
  });

  it('rejects invalid grades', async () => {
    await expect(reviewCard(newCard(t0), 5 as never, t0)).rejects.toThrow();
  });

  it('offers directions per language', () => {
    expect(directionsFor('fr', { lemma: 'chat' })).toEqual(['target_meaning', 'meaning_target']);
    expect(directionsFor('zh', { lemma: '会', reading: 'huì' })).toContain('pinyin_hanzi');
    expect(directionsFor('ja', { lemma: '食べる', reading: 'たべる' })).toContain('kanji_reading');
    expect(directionsFor('ja', { lemma: 'これ', reading: 'これ' })).not.toContain('kanji_reading');
  });
});

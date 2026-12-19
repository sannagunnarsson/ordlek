// Spaced repetition: a thin, deterministic wrapper around ts-fsrs v6 (MIT, open-spaced-repetition).
// Pure functions of (card, grade, now) — no clock, no I/O, no randomness (fuzz is off) — so schedules are reproducible.
// Server-side only: the browser never imports this file (the scheduler is async and needs Node >= 24).
import { DefaultScheduler } from 'ts-fsrs';

export type Grade = 1 | 2 | 3 | 4; // Again, Hard, Good, Easy
export const GRADES: readonly Grade[] = [1, 2, 3, 4];
export type Direction = 'target_meaning' | 'meaning_target' | 'hanzi_pinyin' | 'pinyin_hanzi' | 'kanji_reading';
export const DIRECTIONS: readonly Direction[] = ['target_meaning', 'meaning_target', 'hanzi_pinyin', 'pinyin_hanzi', 'kanji_reading'];
export const STATE = { new: 0, learning: 1, review: 2, relearning: 3 } as const;

/** Tunable parameters, documented in docs/PRACTICE.md. */
export const SRS_PARAMS = {
  version: 'FSRS-6' as const, // keeps our columns (stability, difficulty, ...) complete; FSRS-7 adds a second stability value
  desiredRetention: 0.9,
  maximumInterval: 365, // days: a learner's vocabulary is revisited at least yearly
  learningSteps: ['1m', '10m'] as ['1m', '10m'],
  relearningSteps: ['10m'] as ['10m'],
};

/** The persisted card (one row of srs_cards, minus identity). Dates are ISO strings. */
export interface SrsCard {
  state: number; due: string; stability: number; difficulty: number; scheduledDays: number; learningSteps: number;
  reps: number; lapses: number; successes: number; lastReview: string | null;
}

let schedulerPromise: ReturnType<typeof DefaultScheduler> | null = null;
function scheduler() {
  schedulerPromise ??= DefaultScheduler({
    version: SRS_PARAMS.version, desiredRetention: SRS_PARAMS.desiredRetention, enableFuzz: false,
    maximumInterval: SRS_PARAMS.maximumInterval, learningSteps: SRS_PARAMS.learningSteps, relearningSteps: SRS_PARAMS.relearningSteps,
  });
  return schedulerPromise;
}

export function newCard(now: Date): SrsCard {
  return { state: 0, due: now.toISOString(), stability: 0, difficulty: 0, scheduledDays: 0, learningSteps: 0, reps: 0, lapses: 0, successes: 0, lastReview: null };
}

const STATUS = ['new', 'learning', 'review', 'learning'] as const;
function toLib(c: SrsCard) {
  return {
    stability: c.stability, difficulty: c.difficulty, state: c.state, scheduleStatus: STATUS[c.state] ?? 'new', cardId: 'c',
    dueAt: new Date(c.due), lastReviewAt: c.lastReview ? new Date(c.lastReview) : null,
    reps: c.reps, lapses: c.lapses, scheduledDays: c.scheduledDays, learningStep: c.learningSteps,
  };
}

/** Apply one review. Returns the new card plus the log values worth storing. Input is never mutated. */
export async function reviewCard(card: SrsCard, grade: Grade, now: Date): Promise<SrsCard> {
  if (!GRADES.includes(grade)) throw new RangeError('grade must be 1-4');
  const s = await scheduler();
  const r = s.review({ card: toLib(card) as never, grade, now }).card as ReturnType<typeof toLib>;
  return {
    state: r.state, due: new Date(r.dueAt).toISOString(), stability: r.stability, difficulty: r.difficulty, scheduledDays: r.scheduledDays,
    learningSteps: r.learningStep, reps: r.reps, lapses: r.lapses, successes: card.successes + (grade >= 2 ? 1 : 0),
    lastReview: now.toISOString(),
  };
}

/** Next due date for each grade, so the UI can show "Good → 3 days". */
export async function previewDue(card: SrsCard, now: Date): Promise<Record<Grade, string>> {
  const out = {} as Record<Grade, string>;
  for (const g of GRADES) out[g] = (await reviewCard(card, g, now)).due;
  return out;
}

/** Time until the card is next due for each grade, in milliseconds from `now` (what the grade buttons show: "10 min", "3 dagar"). */
export async function previewIntervals(card: SrsCard, now: Date): Promise<Record<Grade, number>> {
  const due = await previewDue(card, now);
  const out = {} as Record<Grade, number>;
  for (const g of GRADES) out[g] = Math.max(0, new Date(due[g]).getTime() - now.getTime());
  return out;
}

/** Estimated probability of recall at `now` (0..1); null for a card that has never been reviewed. */
export async function retrievability(card: SrsCard, now: Date): Promise<number | null> {
  if (!card.lastReview || card.stability <= 0) return null;
  const days = Math.max(0, (now.getTime() - new Date(card.lastReview).getTime()) / 86_400_000);
  const s = await scheduler();
  return s.model.forgettingCurve(toLib(card) as never, days) as number;
}

export const isDue = (card: Pick<SrsCard, 'due'>, now: Date) => new Date(card.due).getTime() <= now.getTime();

/** Which directions make sense for a word (the "mixed" choice picks among these). */
export function directionsFor(lang: string, word: { lemma: string; reading?: string | null }): Direction[] {
  const out: Direction[] = ['target_meaning', 'meaning_target'];
  if (lang === 'zh' && word.reading) out.push('hanzi_pinyin', 'pinyin_hanzi');
  if (lang === 'ja' && word.reading && /\p{Script=Han}/u.test(word.lemma)) out.push('kanji_reading');
  return out;
}

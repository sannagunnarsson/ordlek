// Persistence for spaced repetition: srs_cards (one per user, word, direction) and srs_reviews (the log).
import { all, get, run, id, now as isoNow, batch, db, type Q } from '../db.ts';
import { reviewCard, newCard, directionsFor, DIRECTIONS, type Direction, type Grade, type SrsCard } from '../../shared/srs.ts';
import { notFound } from '../http.ts';

interface CardRow {
  user_id: string; vocab_id: string; lang: string; direction: Direction; state: number; due: string; stability: number; difficulty: number;
  elapsed_days: number; scheduled_days: number; learning_steps: number; reps: number; lapses: number; successes: number; last_review: string | null;
  suspended: number; created_at: string;
}
const toCard = (r: CardRow): SrsCard => ({
  state: Number(r.state), due: r.due, stability: Number(r.stability), difficulty: Number(r.difficulty), scheduledDays: Number(r.scheduled_days),
  learningSteps: Number(r.learning_steps), reps: Number(r.reps), lapses: Number(r.lapses), successes: Number(r.successes), lastReview: r.last_review,
});
export const isDirection = (x: unknown): x is Direction => typeof x === 'string' && (DIRECTIONS as readonly string[]).includes(x);

export async function getCard(q: Q, userId: string, vocabId: string, direction: Direction) {
  const r = await get<CardRow>(q, 'SELECT * FROM srs_cards WHERE user_id = ? AND vocab_id = ? AND direction = ?', [userId, vocabId, direction]);
  return r ? { row: r, card: toCard(r) } : null;
}

/** Create missing cards (new cards are due immediately). Returns how many were created. */
export async function addCards(q: Q, userId: string, vocabIds: string[], directions?: Direction[], at: Date = new Date()): Promise<{ added: number; cards: number }> {
  let added = 0;
  let cards = 0;
  for (const vid of vocabIds) {
    const v = await get<{ lang: string; lemma: string; reading: string | null }>(q, 'SELECT lang, lemma, reading FROM vocabulary WHERE id = ?', [vid]);
    if (!v) throw notFound();
    const ok = directionsFor(v.lang, v);
    const dirs = (directions?.length ? directions.filter((d) => ok.includes(d)) : ok.slice(0, 2)); // default: the two meaning directions
    for (const d of dirs) {
      cards++;
      const c = newCard(at);
      added += await run(q, `INSERT OR IGNORE INTO srs_cards (user_id, vocab_id, lang, direction, state, due, stability, difficulty, elapsed_days, scheduled_days, learning_steps, reps, lapses, successes, last_review, created_at)
                              VALUES (?, ?, ?, ?, 0, ?, 0, 0, 0, 0, 0, 0, 0, 0, NULL, ?)`, [userId, vid, v.lang, d, c.due, isoNow()]);
    }
  }
  return { added, cards };
}

export interface ReviewOpts { sessionId?: string | null; durationMs?: number | null; at?: Date; create?: boolean }

/** Grade one card (1-4). Creates the card first when `create` (flashcard practice); otherwise returns null if there is none. */
export async function reviewDirect(q: Q, userId: string, vocabId: string, direction: Direction, grade: Grade, opts: ReviewOpts = {}) {
  const at = opts.at ?? new Date();
  let found = await getCard(q, userId, vocabId, direction);
  if (!found) {
    if (!opts.create) return null;
    await addCards(q, userId, [vocabId], [direction], at);
    found = await getCard(q, userId, vocabId, direction);
    if (!found) throw notFound();
  }
  const before = found.card;
  const next = await reviewCard(before, grade, at);
  // One atomic batch (one round trip; an interactive transaction was BEGIN + 2 statements + COMMIT).
  await batch(db(), [
    { sql: `UPDATE srs_cards SET state = ?, due = ?, stability = ?, difficulty = ?, scheduled_days = ?, learning_steps = ?, reps = ?, lapses = ?, successes = ?, last_review = ?
              WHERE user_id = ? AND vocab_id = ? AND direction = ?`,
      args: [next.state, next.due, next.stability, next.difficulty, next.scheduledDays, next.learningSteps, next.reps, next.lapses, next.successes, next.lastReview, userId, vocabId, direction] },
    { sql: `INSERT INTO srs_reviews (id, user_id, vocab_id, direction, grade, state_before, due_before, stability, difficulty, scheduled_days, session_id, duration_ms, reviewed_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [id(), userId, vocabId, direction, grade, before.state, before.due, next.stability, next.difficulty, next.scheduledDays, opts.sessionId ?? null, opts.durationMs ?? null, at.toISOString()] },
  ]);
  return { card: next, before };
}

export async function cardsForWord(q: Q, userId: string, vocabId: string) {
  return (await all<CardRow>(q, 'SELECT * FROM srs_cards WHERE user_id = ? AND vocab_id = ? ORDER BY direction', [userId, vocabId])).map((r) => ({
    direction: r.direction, due: r.due, state: Number(r.state), reps: Number(r.reps), lapses: Number(r.lapses), lastReview: r.last_review, suspended: Boolean(r.suspended),
  }));
}

export async function dueCounts(q: Q, userId: string, at: Date = new Date()): Promise<Record<string, number>> {
  const rows = await all<{ lang: string; n: number }>(q, 'SELECT lang, COUNT(*) AS n FROM srs_cards WHERE user_id = ? AND suspended = 0 AND due <= ? GROUP BY lang', [userId, at.toISOString()]);
  return Object.fromEntries(rows.map((r) => [r.lang, Number(r.n)]));
}

export const srsDb = () => db();

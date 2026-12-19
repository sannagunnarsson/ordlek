// Transparent, configurable progression. XP is separate from competitive points.
export const XP_RULES = {
  word_correct: 10, // first correct answer for a daily word
  word_attempt: 4, // attempted but incorrect / revealed
  sentence_submitted: 20,
  match_translation: 15,
  solo_challenge: 8, // per solo translation challenge, max SOLO_CHALLENGES_PER_DAY
  day_complete: 25,
  placement_test: 15,
  practice_session: 5, // a finished practice session (>= 5 answers), at most PRACTICE_XP_SESSIONS_PER_DAY a day
} as const;
export type XpKind = keyof typeof XP_RULES;
export const SOLO_CHALLENGES_PER_DAY = 3;

/** Cumulative XP needed to reach `level` (level 1 = 0 XP). Gentle quadratic curve. */
export function xpForLevel(level: number): number {
  return 50 * (level - 1) * level; // L2=100, L3=300, L4=600, L5=1000 …
}
export function levelFromXp(xp: number): { level: number; into: number; span: number } {
  let level = 1;
  while (xpForLevel(level + 1) <= xp) level++;
  const base = xpForLevel(level);
  return { level, into: xp - base, span: xpForLevel(level + 1) - base };
}

/** Current streak (consecutive completed days ending today or yesterday) and longest streak. */
export function computeStreaks(completedDays: string[], today: string): { current: number; longest: number } {
  const set = new Set(completedDays);
  const sorted = [...set].sort();
  let longest = 0;
  let run = 0;
  let prev: string | null = null;
  for (const d of sorted) {
    run = prev && dayDiff(d, prev) === 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = d;
  }
  let current = 0;
  let cursor = set.has(today) ? today : shift(today, -1);
  while (set.has(cursor)) {
    current++;
    cursor = shift(cursor, -1);
  }
  return { current, longest };
}

function shift(day: string, n: number) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function dayDiff(a: string, b: string) {
  return Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);
}

/** Standings with shared ranks for ties (1,1,3). All players tied for first are co-winners. */
export function rankStandings<T extends { points: number; userId: string }>(rows: T[]): (T & { rank: number; winner: boolean })[] {
  const sorted = [...rows].sort((a, b) => b.points - a.points || a.userId.localeCompare(b.userId));
  const top = sorted[0]?.points ?? 0;
  let rank = 0;
  return sorted.map((r, i) => {
    if (i === 0 || r.points !== sorted[i - 1].points) rank = i + 1;
    return { ...r, rank, winner: top > 0 && r.points === top };
  });
}

/** Who gets the point for one sentence translation. */
export function pointRecipient(verdict: 'correct' | 'incorrect', authorId: string, translatorId: string): string {
  return verdict === 'correct' ? translatorId : authorId;
}

/** Practice earns a little XP, never competitive points: at most this many finished sessions per day count. */
export const PRACTICE_XP_SESSIONS_PER_DAY = 3;
export const PRACTICE_XP_MIN_ANSWERS = 5;

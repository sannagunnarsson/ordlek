// Deterministic daily word selection (no AI). Same inputs → same words, so refreshing never reshuffles.
import { seededRng, shuffle } from './rng.ts';

export interface Candidate {
  id: string;
  level: string;
  freqRank: number | null;
  pos: string;
}

/**
 * Priority: unseen words at the learner's level ordered by frequency, then unseen words from
 * lower levels (gap filling). A small top-of-list window is shuffled with the seed so the order
 * isn't completely mechanical, while still favouring the most frequent words.
 */
export function pickDailyWords(
  candidates: Candidate[],
  opts: { level: string; lowerLevels: string[]; exclude: Set<string>; seed: string; count?: number; window?: number },
): string[] {
  const count = opts.count ?? 3;
  const window = opts.window ?? 24;
  const byFreq = (a: Candidate, b: Candidate) => (a.freqRank ?? 1e9) - (b.freqRank ?? 1e9) || a.id.localeCompare(b.id);
  const fresh = candidates.filter((c) => !opts.exclude.has(c.id));
  const atLevel = fresh.filter((c) => c.level === opts.level).sort(byFreq);
  const below = fresh.filter((c) => opts.lowerLevels.includes(c.level) && c.level !== opts.level).sort(byFreq);
  const ordered = [...atLevel, ...below];
  const rng = seededRng(opts.seed);
  const pool = shuffle(ordered.slice(0, window), rng);
  // prefer a mix of word classes when possible
  const picked: Candidate[] = [];
  for (const c of pool) {
    if (picked.length >= count) break;
    if (!picked.some((p) => p.pos === c.pos) || pool.length - pool.indexOf(c) <= count - picked.length) picked.push(c);
  }
  for (const c of pool) if (picked.length < count && !picked.includes(c)) picked.push(c);
  return picked.map((c) => c.id);
}

/** Pick one replacement for a known word, avoiding today's other words. */
export function pickReplacement(candidates: Candidate[], opts: { level: string; lowerLevels: string[]; exclude: Set<string>; seed: string }): string | null {
  return pickDailyWords(candidates, { ...opts, count: 1 })[0] ?? null;
}

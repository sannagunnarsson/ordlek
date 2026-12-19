// Display order for input candidates (iteration 4, spec section 8). Pure functions shared by the input component
// and the unit tests. The look-up functions in pinyin.ts / kana.ts stay unchanged; this only decides what the learner
// sees first:
//   1. phrase — a suggestion for the whole buffer ("wo lai" → 我来), still only applied when picked;
//   2. word   — multi-character words;
//   3. char   — single characters;
//   4. more   — less likely readings (other syllable splits), kept reachable behind "More".
import { zhCandidates, zhPhrase, type CandidateOptions, type ZhCandidate, type ZhDict } from './pinyin';
import type { JaCandidate } from './kana';

export type CandTier = 'phrase' | 'word' | 'char' | 'more';
const RANK: Record<CandTier, number> = { phrase: 0, word: 1, char: 2, more: 3 };

export interface ZhDisplayCandidate extends ZhCandidate {
  tier: CandTier;
  /** For a phrase: the words it is made of (their readings are remembered for the pinyin line). */
  picks?: ZhCandidate[];
}

const chars = (s: string) => Array.from(s).length;

/** Stable sort by tier; the order inside a tier is kept. */
export function byTier<T extends { tier: CandTier }>(list: T[]): T[] {
  return list.map((c, i) => ({ c, i })).sort((a, b) => RANK[a.c.tier] - RANK[b.c.tier] || a.i - b.i).map((x) => x.c);
}

/**
 * Pinyin candidates in display order. The whole-buffer phrase comes first when it is made of more than one word
 * (a single word covering the buffer is simply the first word). The first word of the best reading leads its own
 * tier, so picking word by word still spells the obvious sentence.
 */
export function zhDisplayCandidates(buffer: string, dict: ZhDict, opts: CandidateOptions = {}): ZhDisplayCandidate[] {
  const words = zhCandidates(buffer, dict, opts);
  const phrase = zhPhrase(buffer, dict, opts);
  const out: ZhDisplayCandidate[] = [];
  if (phrase && phrase.picks.length > 1) {
    out.push({
      text: phrase.text,
      traditional: phrase.traditional !== phrase.text ? phrase.traditional : undefined,
      pinyin: phrase.pinyin,
      consumed: phrase.picks[phrase.picks.length - 1].consumed,
      syllables: phrase.picks.reduce((n, p) => n + p.syllables, 0),
      score: Math.min(...phrase.picks.map((p) => p.score)),
      boosted: phrase.picks.some((p) => p.boosted),
      tier: 'phrase',
      picks: phrase.picks,
    });
  }
  const lead = phrase?.picks[0];
  const tiered = words.map((c): ZhDisplayCandidate => ({
    ...c,
    tier: c.alt ? 'more' : c.syllables > 1 || chars(c.text) > 1 ? 'word' : 'char',
  }));
  // A dictionary word that spells exactly the phrase (你好 for "nihao") takes the phrase's place: same text, and as a
  // word it keeps its own reading.
  const same = out.length ? tiered.findIndex((c) => c.text === out[0].text && c.consumed === out[0].consumed) : -1;
  if (same >= 0) {
    out.pop();
    tiered[same].tier = 'phrase';
  }
  if (lead) {
    const i = tiered.findIndex((c) => c.text === lead.text && c.consumed === lead.consumed);
    if (i > 0) {
      // Move the lead word to the front of its tier.
      const [c] = tiered.splice(i, 1);
      const at = tiered.findIndex((x) => x.tier === c.tier);
      tiered.splice(at < 0 ? tiered.length : at, 0, c);
    }
  }
  return [...out, ...byTier(tiered)];
}

export interface JaDisplayCandidate extends JaCandidate { tier: CandTier }

/**
 * Kana-to-kanji candidates in display order: everything that spells the whole buffer first (the "phrase" for
 * Japanese: 食べる, たべる, タベル for "taberu"), then words for a shorter beginning, then single kana or kanji that
 * cover only the first kana. Tiers follow how much of the buffer a candidate covers, not how many characters it has,
 * because one kanji often spells several kana (私 = わたし).
 */
export function jaDisplayCandidates(kana: string, list: JaCandidate[]): JaDisplayCandidate[] {
  const full = Math.max(0, ...list.map((c) => c.consumed));
  const usable = Array.from(kana.replace(/[a-z]+$/i, '')).length;
  return byTier(list.map((c): JaDisplayCandidate => ({
    ...c,
    tier: c.consumed === full && full === usable && usable > 1 ? 'phrase' : c.consumed > 1 ? 'word' : 'char',
  })));
}

/** How many candidates the compact (beginner) view shows before "More". */
export const FIRST_PAGE = 8;

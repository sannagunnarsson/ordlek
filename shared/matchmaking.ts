// Pure, deterministic daily matchmaking. Every matched player writes exactly one sentence
// and translates exactly one sentence, so everyone has the same scoring opportunity.
import type { LangCode } from './languages.ts';
import { seededRng, shuffle } from './rng.ts';

export interface MatchPlayer {
  userId: string;
  lang: LangCode;
}
export interface PlannedMatch {
  lang: LangCode;
  kind: 'pair' | 'trio';
  members: string[];
  /** author writes a sentence that translator must translate */
  links: { author: string; translator: string }[];
}
export interface MatchPlan {
  matches: PlannedMatch[];
  unmatched: { userId: string; reason: 'no_partner_same_language' }[];
}

export const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

function partitionCost(order: string[], history: Map<string, number>): number {
  let cost = 0;
  const groups = chunk(order);
  for (const g of groups) for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) cost += history.get(pairKey(g[i], g[j])) ?? 0;
  return cost;
}

/** Split into pairs; an odd count makes the final group a trio. */
function chunk(order: string[]): string[][] {
  const groups: string[][] = [];
  let i = 0;
  while (i < order.length) {
    const remaining = order.length - i;
    const size = remaining === 3 ? 3 : 2;
    groups.push(order.slice(i, i + size));
    i += size;
  }
  return groups;
}

/**
 * @param history recent pairing counts (pairKey → count). Higher = matched more recently/often.
 * @param seed e.g. `${groupId}:${day}` — same inputs always produce the same plan.
 */
export function planMatches(players: MatchPlayer[], history: Map<string, number>, seed: string, attempts = 60): MatchPlan {
  const byLang = new Map<LangCode, string[]>();
  for (const p of [...players].sort((a, b) => a.userId.localeCompare(b.userId))) {
    if (!byLang.has(p.lang)) byLang.set(p.lang, []);
    byLang.get(p.lang)!.push(p.userId);
  }
  const plan: MatchPlan = { matches: [], unmatched: [] };
  for (const lang of [...byLang.keys()].sort()) {
    const ids = byLang.get(lang)!;
    if (ids.length < 2) {
      plan.unmatched.push(...ids.map((userId) => ({ userId, reason: 'no_partner_same_language' as const })));
      continue;
    }
    const rng = seededRng(`${seed}:${lang}`);
    let best: string[] = shuffle(ids, rng);
    let bestCost = partitionCost(best, history);
    for (let k = 1; k < attempts && bestCost > 0; k++) {
      const cand = shuffle(ids, rng);
      const c = partitionCost(cand, history);
      if (c < bestCost) {
        best = cand;
        bestCost = c;
      }
    }
    for (const g of chunk(best)) {
      const links = g.map((author, i) => ({ author, translator: g[(i + 1) % g.length] }));
      plan.matches.push({ lang, kind: g.length === 3 ? 'trio' : 'pair', members: g, links });
    }
  }
  return plan;
}

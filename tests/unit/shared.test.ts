import { describe, expect, it } from 'vitest';
import { planMatches, pairKey } from '../../shared/matchmaking.ts';
import { matchGloss, findWordInSentence, normalizeAnswer } from '../../shared/text.ts';
import { pickDailyWords } from '../../shared/daily.ts';
import { computeStreaks, levelFromXp, rankStandings, pointRecipient } from '../../shared/progression.ts';
import { isoWeek, dayInTz, weekDays } from '../../shared/dates.ts';

describe('matchmaking', () => {
  const p = (ids: string[], lang: 'fr' | 'sv' = 'fr') => ids.map((userId) => ({ userId, lang }));

  it('pairs two players mutually', () => {
    const plan = planMatches(p(['a', 'b']), new Map(), 'g:2026-01-01');
    expect(plan.matches).toHaveLength(1);
    expect(plan.matches[0].kind).toBe('pair');
    expect(plan.matches[0].links).toHaveLength(2);
  });

  it('every player authors once and translates once, for any group size', () => {
    for (let n = 2; n <= 11; n++) {
      const ids = Array.from({ length: n }, (_, i) => `u${i}`);
      const plan = planMatches(p(ids), new Map(), `g:${n}`);
      const authors = plan.matches.flatMap((m) => m.links.map((l) => l.author)).sort();
      const translators = plan.matches.flatMap((m) => m.links.map((l) => l.translator)).sort();
      expect(authors).toEqual([...ids].sort());
      expect(translators).toEqual([...ids].sort());
      for (const m of plan.matches) for (const l of m.links) expect(l.author).not.toBe(l.translator);
      expect(plan.matches.filter((m) => m.kind === 'trio')).toHaveLength(n % 2);
    }
  });

  it('is deterministic for the same seed', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    expect(planMatches(p(ids), new Map(), 's')).toEqual(planMatches(p(ids), new Map(), 's'));
  });

  it('avoids repeating recent opponents when possible', () => {
    const history = new Map([[pairKey('a', 'b'), 3], [pairKey('c', 'd'), 3]]);
    const plan = planMatches(p(['a', 'b', 'c', 'd']), history, 'x');
    const pairs = plan.matches.map((m) => pairKey(m.members[0], m.members[1]));
    expect(pairs).not.toContain(pairKey('a', 'b'));
    expect(pairs).not.toContain(pairKey('c', 'd'));
  });

  it('only matches players learning the same language and reports the rest', () => {
    const plan = planMatches([...p(['a', 'b'], 'fr'), ...p(['c'], 'sv')], new Map(), 'y');
    expect(plan.matches.every((m) => m.lang === 'fr')).toBe(true);
    expect(plan.unmatched).toEqual([{ userId: 'c', reason: 'no_partner_same_language' }]);
  });
});

describe('answer matching', () => {
  it('accepts alternatives, articles and infinitive markers', () => {
    expect(matchGloss('to eat', ['eat; consume'], 'en').verdict).toBe('correct');
    expect(matchGloss('Consume', ['eat; consume'], 'en').verdict).toBe('correct');
    expect(matchGloss('the house', ['house, home'], 'en').verdict).toBe('correct');
    expect(matchGloss('att äta', ['äta'], 'sv').verdict).toBe('correct');
  });
  it('tolerates a minor typo but flags it', () => {
    const r = matchGloss('beutiful', ['beautiful'], 'en');
    expect(r).toMatchObject({ verdict: 'correct', typo: true });
  });
  it('rejects wrong answers and very short typos', () => {
    expect(matchGloss('dog', ['cat'], 'en').verdict).toBe('no_match');
    expect(matchGloss('', ['cat'], 'en').verdict).toBe('no_match');
  });
  it('normalizes accents and punctuation', () => {
    expect(normalizeAnswer('  Café!! ', 'en')).toBe('cafe');
  });
});

describe('word detection', () => {
  it('finds French inflected forms and elisions', () => {
    const w = { lemma: 'manger', forms: ['manger', 'mange', 'mangeons', 'mangé'] };
    expect(findWordInSentence('fr', "Nous mangeons à midi.", w).found).toBe(true);
    expect(findWordInSentence('fr', "Je dors.", w).found).toBe(false);
    expect(findWordInSentence('fr', "L'eau est froide", { lemma: 'eau', forms: ['eau'] }).found).toBe(true);
  });
  it('does not match substrings of other words in spaced languages', () => {
    expect(findWordInSentence('sv', 'Katten sover', { lemma: 'katt', forms: ['katt', 'katten'] }).found).toBe(true);
    expect(findWordInSentence('sv', 'Kattmat', { lemma: 'katt', forms: ['katt'] }).found).toBe(false);
  });
  it('finds Chinese words including traditional form', () => {
    expect(findWordInSentence('zh', '我在學習中文', { lemma: '学习', traditional: '學習', forms: [] }).found).toBe(true);
  });
  it('finds conjugated Japanese verbs via stem', () => {
    expect(findWordInSentence('ja', '昨日すしを食べました', { lemma: '食べる', forms: [], pos: 'verb' }).found).toBe(true);
  });
});

describe('daily selection', () => {
  const cands = Array.from({ length: 50 }, (_, i) => ({ id: `w${i}`, level: i < 30 ? 'A1' : 'A2', freqRank: i + 1, pos: i % 2 ? 'noun' : 'verb' }));
  it('is deterministic and excludes seen/known words', () => {
    const exclude = new Set(['w0', 'w1', 'w2']);
    const a = pickDailyWords(cands, { level: 'A1', lowerLevels: ['A1'], exclude, seed: 'u:2026-01-01' });
    const b = pickDailyWords(cands, { level: 'A1', lowerLevels: ['A1'], exclude, seed: 'u:2026-01-01' });
    expect(a).toEqual(b);
    expect(a).toHaveLength(3);
    expect(new Set(a).size).toBe(3);
    for (const id of a) expect(exclude.has(id)).toBe(false);
  });
  it('falls back to lower levels when the level is exhausted', () => {
    const exclude = new Set(cands.filter((c) => c.level === 'A2').map((c) => c.id));
    const r = pickDailyWords(cands, { level: 'A2', lowerLevels: ['A1', 'A2'], exclude, seed: 's' });
    expect(r).toHaveLength(3);
  });
});

describe('progression', () => {
  it('streaks do not require today to be complete yet', () => {
    expect(computeStreaks(['2026-01-01', '2026-01-02', '2026-01-03'], '2026-01-04')).toEqual({ current: 3, longest: 3 });
    expect(computeStreaks(['2026-01-01', '2026-01-03'], '2026-01-03')).toEqual({ current: 1, longest: 1 });
    expect(computeStreaks([], '2026-01-03')).toEqual({ current: 0, longest: 0 });
  });
  it('levels from xp', () => {
    expect(levelFromXp(0).level).toBe(1);
    expect(levelFromXp(100).level).toBe(2);
    expect(levelFromXp(299).level).toBe(2);
    expect(levelFromXp(300).level).toBe(3);
  });
  it('ties share rank and co-win', () => {
    const r = rankStandings([{ userId: 'a', points: 3 }, { userId: 'b', points: 3 }, { userId: 'c', points: 1 }]);
    expect(r.map((x) => [x.rank, x.winner])).toEqual([[1, true], [1, true], [3, false]]);
    expect(rankStandings([{ userId: 'a', points: 0 }])[0].winner).toBe(false);
  });
  it('scoring recipient', () => {
    expect(pointRecipient('correct', 'author', 'translator')).toBe('translator');
    expect(pointRecipient('incorrect', 'author', 'translator')).toBe('author');
  });
});

describe('dates', () => {
  it('iso weeks', () => {
    expect(isoWeek('2026-12-18')).toBe('2026-W51');
    expect(isoWeek('2027-01-01')).toBe('2026-W53');
    expect(weekDays('2026-W51')[0]).toBe('2026-12-14');
  });
  it('day in timezone', () => {
    const at = new Date('2026-12-18T23:30:00Z');
    expect(dayInTz('Europe/Stockholm', at)).toBe('2026-12-19');
    expect(dayInTz('America/New_York', at)).toBe('2026-12-18');
  });
});

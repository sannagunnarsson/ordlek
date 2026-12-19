import { describe, expect, it, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseZhDict, restAfter, type ZhDict } from '../../shared/ime/pinyin.ts';
import { parseJaDict, jaCandidates, romajiToKana, type JaDict } from '../../shared/ime/kana.ts';
import { zhDisplayCandidates, jaDisplayCandidates, byTier, type CandTier } from '../../shared/ime/order.ts';

let zh: ZhDict;
let ja: JaDict;
beforeAll(() => {
  zh = parseZhDict(readFileSync(new URL('../../public/ime/zh-pinyin.tsv', import.meta.url), 'utf8'));
  ja = parseJaDict(readFileSync(new URL('../../public/ime/ja-kanji.tsv', import.meta.url), 'utf8'));
});

const RANK: Record<CandTier, number> = { phrase: 0, word: 1, char: 2, more: 3 };
const tiersAreOrdered = (tiers: CandTier[]) => tiers.every((t, i) => i === 0 || RANK[tiers[i - 1]] <= RANK[t]);

describe('candidate display order (pinyin)', () => {
  it('puts the whole phrase first: "wo lai" → 我来 before any single character', () => {
    for (const buf of ['wo lai', 'wolai']) {
      const c = zhDisplayCandidates(buf, zh);
      expect(c[0].text).toBe('我来');
      expect(c[0].tier).toBe('phrase');
      expect(c[0].picks?.map((p) => p.text)).toEqual(['我', '来']);
      expect(c[1].text).toBe('我'); // the first word of the phrase leads the single characters
      expect(restAfter(buf, c[0].consumed)).toBe('');
    }
  });
  it('orders phrase → multi-character words → single characters → other readings', () => {
    for (const buf of ['shuozhongwen', 'wo xiang chi fan', 'zhongwen', 'shi', 'xian', 'nihao', 'wohuix']) {
      const tiers = zhDisplayCandidates(buf, zh).map((c) => c.tier);
      expect(tiersAreOrdered(tiers), `${buf}: ${tiers.join(' ')}`).toBe(true);
    }
    const sz = zhDisplayCandidates('shuozhongwen', zh);
    expect(sz[0].text).toBe('说中文');
    expect(sz.findIndex((c) => c.tier === 'word')).toBeLessThan(sz.findIndex((c) => c.text === '说'));
  });
  it('shows a single word that spells the whole buffer once, not as a phrase and a word', () => {
    const c = zhDisplayCandidates('nihao', zh);
    expect(c[0].text).toBe('你好');
    expect(c.filter((x) => x.text === '你好')).toHaveLength(1);
    expect(zhDisplayCandidates('zhongwen', zh)[0].text).toBe('中文');
  });
  it('offers no phrase for a single syllable or unparsable input, and keeps the natural reading first', () => {
    expect(zhDisplayCandidates('shi', zh).some((c) => c.tier === 'phrase')).toBe(false);
    expect(zhDisplayCandidates('wohuix', zh).some((c) => c.tier === 'phrase')).toBe(false);
    expect(zhDisplayCandidates('xian', zh)[0].consumed).toBe(4); // 先/现, not 西 from xi'an
  });
  it('keeps the phrase in traditional characters available', () => {
    const p = zhDisplayCandidates('wo shuo zhongwen', zh)[0];
    expect(p.tier).toBe('phrase');
    expect(p.text).toBe('我说中文');
    expect(p.traditional).toBe('我說中文');
  });
  it('lets boosted words lead their tier', () => {
    const c = zhDisplayCandidates('ta', zh, { boost: new Set(['它']) });
    expect(c[0].text).toBe('它');
  });
});

describe('candidate display order (Japanese)', () => {
  it('lists spellings of the whole buffer before words for a shorter beginning', () => {
    const k = romajiToKana('taberu');
    const c = jaDisplayCandidates(k, jaCandidates(k, ja));
    expect(c[0].text).toBe('食べる');
    expect(c.slice(0, 3).every((x) => x.tier === 'phrase')).toBe(true);
    expect(tiersAreOrdered(c.map((x) => x.tier))).toBe(true);
  });
  it('treats one kanji that spells several kana as a whole-buffer match (私 = わたし)', () => {
    const k = romajiToKana('watashi');
    const c = jaDisplayCandidates(k, jaCandidates(k, ja));
    expect(c[0].text).toBe('私');
    expect(c[0].tier).toBe('phrase');
  });
  it('puts single-kana candidates last', () => {
    const k = romajiToKana('hashi');
    const c = jaDisplayCandidates(k, jaCandidates(k, ja));
    const firstChar = c.findIndex((x) => x.tier === 'char');
    expect(firstChar).toBeGreaterThan(0);
    expect(c.slice(firstChar).every((x) => x.consumed === 1)).toBe(true);
  });
});

describe('byTier', () => {
  it('is a stable sort', () => {
    const list = [{ tier: 'char' as const, n: 1 }, { tier: 'word' as const, n: 2 }, { tier: 'char' as const, n: 3 }, { tier: 'phrase' as const, n: 4 }];
    expect(byTier(list).map((x) => x.n)).toEqual([4, 2, 1, 3]);
  });
});

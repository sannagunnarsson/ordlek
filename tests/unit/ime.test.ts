import { describe, expect, it, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { parsePinyin, prefixReadings, zhCandidates, zhPhrase, restAfter, parseZhDict, markTone, type ZhDict } from '../../shared/ime/pinyin.ts';
import { romajiToKana, jaCandidates, parseJaDict, pendingRomaji, type JaDict } from '../../shared/ime/kana.ts';
import { scriptProblem, looksLikePinyin } from '../../shared/ime/script.ts';

let zh: ZhDict;
let ja: JaDict;
beforeAll(() => {
  zh = parseZhDict(readFileSync(new URL('../../public/ime/zh-pinyin.tsv', import.meta.url), 'utf8'));
  ja = parseJaDict(readFileSync(new URL('../../public/ime/ja-kanji.tsv', import.meta.url), 'utf8'));
});
const syl = (s: string) => parsePinyin(s).syllables.map((x) => `${x.s}${x.tone ?? ''}`);
const texts = (buf: string) => zhCandidates(buf, zh).map((c) => c.text);

describe('pinyin parsing', () => {
  it('reads toneless, spaced and run-together input', () => {
    expect(syl('wo hui shuo zhongwen')).toEqual(['wo', 'hui', 'shuo', 'zhong', 'wen']);
    expect(syl('wohuishuozhongwen')).toEqual(['wo', 'hui', 'shuo', 'zhong', 'wen']);
  });
  it('reads tone numbers and tone marks', () => {
    expect(syl('wo3 hui4')).toEqual(['wo3', 'hui4']);
    expect(syl('wo3hui4')).toEqual(['wo3', 'hui4']);
    expect(syl('wǒ huì')).toEqual(['wo3', 'hui4']);
    expect(syl('zhōngwén')).toEqual(['zhong1', 'wen2']);
    expect(syl('ma5')).toEqual(['ma5']);
    expect(syl('ma0')).toEqual(['ma5']);
  });
  it('accepts ü as v, ü and u:', () => {
    expect(syl('lv4')).toEqual(['lv4']);
    expect(syl('lü4')).toEqual(['lv4']);
    expect(syl('lu:4')).toEqual(['lv4']);
    expect(syl('nǚ')).toEqual(['nv3']);
  });
  it('respects apostrophes as syllable breaks', () => {
    expect(syl("xi'an")).toEqual(['xi', 'an']);
    expect(syl('xian')).toEqual(['xian']);
    expect(syl("fang'an")).toEqual(['fang', 'an']);
  });
  it('stops at text that is not pinyin and reports where', () => {
    const p = parsePinyin('nihaox');
    expect(p.syllables.map((s) => s.s)).toEqual(['ni', 'hao']);
    expect(p.stopAt).toBe(5);
  });
  it('keeps alternative syllable splits for lookup', () => {
    const reads = prefixReadings('xian').map((r) => r.syl.map((s) => s.s).join(' '));
    expect(reads).toContain('xian');
    expect(reads).toContain('xi an');
    const c = zhCandidates('xian', zh);
    expect(c[0].consumed).toBe(4); // 先/现 before 西 (xi'an needs an apostrophe)
    expect(zhCandidates('fangan', zh)[0].text).toBe('方案');
  });
  it('marks tones correctly', () => {
    expect(markTone('zhong', 1)).toBe('zhōng');
    expect(markTone('lv', 4)).toBe('lǜ');
    expect(markTone('gou', 3)).toBe('gǒu');
    expect(markTone('gui', 4)).toBe('guì');
    expect(markTone('de', 5)).toBe('de');
  });
});

describe('pinyin candidates', () => {
  it('walks "wohuishuozhongwen" word by word to 我会说中文', () => {
    let buf = 'wohuishuozhongwen';
    const picked: string[] = [];
    for (const want of ['我', '会', '说', '中文']) {
      const cands = zhCandidates(buf, zh);
      const c = cands.find((x) => x.text === want);
      expect(c, `${want} among ${cands.slice(0, 12).map((x) => x.text)}`).toBeTruthy();
      picked.push(c!.text);
      buf = restAfter(buf, c!.consumed);
    }
    expect(picked.join('')).toBe('我会说中文');
    expect(buf).toBe('');
  });
  it('works the same with spaces between syllables', () => {
    let buf = 'wo hui shuo zhong wen';
    for (const want of ['我', '会', '说', '中文']) {
      const c = zhCandidates(buf, zh).find((x) => x.text === want)!;
      expect(c).toBeTruthy();
      buf = restAfter(buf, c.consumed);
    }
    expect(buf).toBe('');
  });
  it('puts the first word of the best reading first, so Space-Space-Space spells the obvious sentence', () => {
    for (const [buf, want] of [['wohuishuozhongwen', '我会说中文'], ['tashuozhongwen', '他说中文'], ['wo xiang chi fan', '我想吃饭']]) {
      let b = buf;
      let out = '';
      while (b) {
        const c = zhCandidates(b, zh)[0];
        out += c.text;
        b = restAfter(b, c.consumed);
      }
      expect(out).toBe(want);
    }
  });
  it('ranks the common character first and multi-character words before single ones', () => {
    expect(texts('wo')[0]).toBe('我');
    const zw = zhCandidates('zhongwen', zh);
    expect(zw[0].text).toBe('中文');
    expect(zw[0].syllables).toBe(2);
  });
  it('never resolves an ambiguous syllable on its own: "shi" offers several characters', () => {
    const c = texts('shi');
    expect(c.length).toBeGreaterThan(4);
    for (const ch of ['是', '十', '事', '时']) expect(c).toContain(ch);
  });
  it('uses typed tones to narrow the choice', () => {
    const c = texts('shi2');
    expect(c).toContain('十');
    expect(c).toContain('时');
    expect(c).not.toContain('是');
    expect(texts('wǒ')[0]).toBe('我');
  });
  it('boosts today’s and studied words', () => {
    const plain = texts('ta');
    const boosted = zhCandidates('ta', zh, { boost: new Set(['它']) }).map((c) => c.text);
    expect(plain.indexOf('它')).toBeGreaterThan(0);
    expect(boosted[0]).toBe('它');
  });
  it('offers traditional forms where the dictionary has them', () => {
    expect(zhCandidates('shuo', zh).find((c) => c.text === '说')?.traditional).toBe('說');
  });
  it('turns Latin punctuation into Chinese punctuation', () => {
    expect(zhCandidates('?', zh)[0].text).toBe('？');
  });
  it('suggests a whole phrase that the user still has to confirm', () => {
    const p = zhPhrase('wo hui shuo zhongwen', zh)!;
    expect(p.text).toBe('我会说中文');
    expect(p.picks.map((x) => x.text)).toEqual(['我', '会', '说', '中文']);
    expect(zhPhrase('wohuix', zh)).toBeNull();
  });
});

describe('Japanese input: romaji → kana → kanji', () => {
  it('converts romaji to kana as its own step', () => {
    expect(romajiToKana('taberu')).toBe('たべる');
    expect(romajiToKana('konnichiha')).toBe('こんにちは');
    expect(romajiToKana('gakkou')).toBe('がっこう');
    expect(romajiToKana('pa-thi-', true)).toBe('パーティー');
    expect(romajiToKana('たべr')).toBe('たべr');
    expect(pendingRomaji(romajiToKana('tabek'))).toBe('k');
  });
  it('offers 食べる for たべる, with the kana spellings as alternatives', () => {
    const c = jaCandidates(romajiToKana('taberu'), ja);
    const t = c.map((x) => x.text);
    expect(t).toContain('食べる');
    expect(t).toContain('たべる');
    expect(t).toContain('タベル');
    expect(c.find((x) => x.text === '食べる')!.consumed).toBe(3);
  });
  it('handles conjugated forms through the stem', () => {
    const c = jaCandidates('たべた', ja);
    const stem = c.find((x) => x.text === '食べ');
    expect(stem?.consumed).toBe(2);
  });
  it('shows several kanji for an ambiguous reading', () => {
    const t = jaCandidates('はし', ja).map((x) => x.text);
    expect(t).toContain('橋');
    expect(t).toContain('箸');
  });
});

describe('script validation (shared with the server)', () => {
  it('rejects pinyin-only Mandarin', () => {
    expect(scriptProblem('zh', 'wo hui shuo zhongwen')).toBe('zh_unconverted_pinyin');
    expect(scriptProblem('zh', 'wǒ huì shuō')).toBe('zh_unconverted_pinyin');
    expect(scriptProblem('zh', 'hello world')).toBe('zh_needs_hanzi');
    expect(scriptProblem('zh', '我会 shuo zhongwen')).toBe('zh_unconverted_pinyin');
  });
  it('accepts characters, with names in Latin script', () => {
    expect(scriptProblem('zh', '我会说中文。')).toBeNull();
    expect(scriptProblem('zh', '我是Anna。')).toBeNull();
    expect(scriptProblem('zh', '我有一个iPhone。')).toBeNull();
  });
  it('requires kana or kanji for Japanese and leaves fr/sv alone', () => {
    expect(scriptProblem('ja', 'watashi wa')).toBe('ja_needs_kana');
    expect(scriptProblem('ja', 'わたしは学生です')).toBeNull();
    expect(scriptProblem('ja', 'カメラ')).toBeNull();
    expect(scriptProblem('fr', 'wo hui')).toBeNull();
    expect(scriptProblem('sv', 'shi')).toBeNull();
  });
  it('detects pinyin', () => {
    expect(looksLikePinyin('wo3 hui4')).toBe(true);
    expect(looksLikePinyin('bonjour')).toBe(false);
  });
});

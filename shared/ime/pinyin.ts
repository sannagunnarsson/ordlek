// Built-in pinyin → hanzi assistance (no system keyboard needed). Pure functions, shared by the browser, the server's
// script validation and the build script. The dictionary itself is static data in public/ime/zh-pinyin.tsv built by
// scripts/ime/build-zh.ts from CC-CEDICT (CC BY-SA 4.0) with frequencies from HSK lists and Tatoeba.
//
// Model: the user types into a *buffer* (unconfirmed). Candidates are offered for the start of the buffer; picking one
// confirms its characters and removes the syllables it covered from the buffer. Nothing is ever confirmed without an
// explicit pick, so ambiguous input ("shi") always shows a choice.

/** Toneless syllables, "ü" written as "v". Interjection-only syllables (m, n, ng, hm, hng) are left out on purpose:
 * they would split ordinary input ("nin" → "n in") and are not needed for learners. */
const SYLLABLE_LIST = `a ai an ang ao ba bai ban bang bao bei ben beng bi bian biao bie bin bing bo bu ca cai can cang cao ce cen ceng
cha chai chan chang chao che chen cheng chi chong chou chu chua chuai chuan chuang chui chun chuo ci cong cou cu cuan cui cun cuo
da dai dan dang dao de dei den deng di dia dian diao die ding diu dong dou du duan dui dun duo e ei en eng er
fa fan fang fei fen feng fo fou fu ga gai gan gang gao ge gei gen geng gong gou gu gua guai guan guang gui gun guo
ha hai han hang hao he hei hen heng hong hou hu hua huai huan huang hui hun huo ji jia jian jiang jiao jie jin jing jiong jiu ju juan jue jun
ka kai kan kang kao ke kei ken keng kong kou ku kua kuai kuan kuang kui kun kuo
la lai lan lang lao le lei leng li lia lian liang liao lie lin ling liu lo long lou lu luan lun luo lv lve
ma mai man mang mao me mei men meng mi mian miao mie min ming miu mo mou mu
na nai nan nang nao ne nei nen neng ni nian niang niao nie nin ning niu nong nou nu nuan nuo nv nve o ou
pa pai pan pang pao pei pen peng pi pian piao pie pin ping po pou pu qi qia qian qiang qiao qie qin qing qiong qiu qu quan que qun
ran rang rao re ren reng ri rong rou ru rua ruan rui run ruo
sa sai san sang sao se sen seng sha shai shan shang shao she shei shen sheng shi shou shu shua shuai shuan shuang shui shun shuo
si song sou su suan sui sun suo ta tai tan tang tao te teng ti tian tiao tie ting tong tou tu tuan tui tun tuo
wa wai wan wang wei wen weng wo wu xi xia xian xiang xiao xie xin xing xiong xiu xu xuan xue xun
ya yan yang yao ye yi yin ying yo yong you yu yuan yue yun za zai zan zang zao ze zei zen zeng
zha zhai zhan zhang zhao zhe zhei zhen zheng zhi zhong zhou zhu zhua zhuai zhuan zhuang zhui zhun zhuo zi zong zou zu zuan zui zun zuo`;
export const SYLLABLES: ReadonlySet<string> = new Set(SYLLABLE_LIST.split(/\s+/));
const MAX_SYL_LEN = 6;
/** Longest dictionary word we look up, in syllables. */
export const MAX_WORD_SYLLABLES = 6;

const MARKS: Record<string, [string, number]> = {};
for (const [base, marked] of [['a', 'āáǎà'], ['e', 'ēéěè'], ['i', 'īíǐì'], ['o', 'ōóǒò'], ['u', 'ūúǔù'], ['v', 'ǖǘǚǜ']] as const)
  [...marked].forEach((ch, i) => (MARKS[ch] = [base, i + 1]));
MARKS['ü'] = ['v', 0];
// Combining marks (input that arrives decomposed, e.g. "a\u0304")
const COMBINING: Record<string, number> = { '\u0304': 1, '\u0301': 2, '\u030c': 3, '\u0300': 4 };

export interface Syllable {
  /** Toneless syllable, ü as v. */
  s: string;
  /** 1–4, 5 = neutral, null = not given. */
  tone: number | null;
  /** Offsets into the original buffer (end is exclusive and includes a trailing tone digit). */
  start: number;
  end: number;
}

interface Letter { ch: string; tone: number; pos: number }

/** Lower-cases, folds tone marks and ü/u:/v, and records where each letter came from. Non-letters become breaks. */
function letters(input: string): (Letter | { brk: string; pos: number; digit?: number })[] {
  const out: (Letter | { brk: string; pos: number; digit?: number })[] = [];
  for (let i = 0; i < input.length; i++) {
    const raw = input[i];
    const c = raw.toLowerCase();
    if (COMBINING[c] !== undefined) {
      const prev = out[out.length - 1];
      if (prev && 'ch' in prev) prev.tone = COMBINING[c];
      continue;
    }
    if (c === '\u0308') { // combining diaeresis: u + ¨ = ü
      const prev = out[out.length - 1];
      if (prev && 'ch' in prev && prev.ch === 'u') prev.ch = 'v';
      continue;
    }
    if (c === 'u' && input[i + 1] === ':') {
      out.push({ ch: 'v', tone: 0, pos: i });
      i++;
      continue;
    }
    if (MARKS[c]) {
      out.push({ ch: MARKS[c][0], tone: MARKS[c][1], pos: i });
      continue;
    }
    if (c >= 'a' && c <= 'z') {
      out.push({ ch: c, tone: 0, pos: i });
      continue;
    }
    if (c >= '0' && c <= '5') {
      out.push({ brk: c, pos: i, digit: c === '0' ? 5 : Number(c) });
      continue;
    }
    out.push({ brk: raw, pos: i });
  }
  return out;
}

interface Run { text: string; tones: number[]; pos: number[]; endPos: number; digit: number | null }

/** Splits the buffer into runs of letters. Spaces, apostrophes and tone digits are hard syllable boundaries. */
function runs(input: string): { runs: Run[]; stop: number | null } {
  const ls = letters(input);
  const out: Run[] = [];
  let cur: Run | null = null;
  for (const l of ls) {
    if ('ch' in l) {
      if (!cur) (cur = { text: '', tones: [], pos: [], endPos: 0, digit: null }), out.push(cur);
      cur.text += l.ch;
      cur.tones.push(l.tone);
      cur.pos.push(l.pos);
      cur.endPos = l.pos + 1;
      continue;
    }
    if (l.digit !== undefined && cur) {
      cur.digit = l.digit;
      cur.endPos = l.pos + 1;
      cur = null;
      continue;
    }
    if (l.brk === ' ' || l.brk === "'" || l.brk === '’' || l.brk === '\u3000' || l.brk === '\t' || l.brk === '-') {
      cur = null;
      continue;
    }
    // Anything else (punctuation, digits without a syllable, CJK) stops pinyin parsing here.
    return { runs: out, stop: l.pos };
  }
  return { runs: out, stop: null };
}

/** All ways to cut a letter run into valid syllables (shortest syllable count first, capped). */
export function splitRun(text: string, cap = 24): string[][] {
  const memo = new Map<number, string[][]>();
  const go = (i: number): string[][] => {
    if (i === text.length) return [[]];
    const hit = memo.get(i);
    if (hit) return hit;
    const res: string[][] = [];
    for (let len = Math.min(MAX_SYL_LEN, text.length - i); len >= 1; len--) {
      const s = text.slice(i, i + len);
      if (!SYLLABLES.has(s)) continue;
      // A syllable followed by a vowel-initial one is only allowed when the split is unambiguous for readers;
      // standard pinyin would write an apostrophe ("xi'an"), so prefer the longer reading but keep the alternative.
      for (const rest of go(i + len)) {
        res.push([s, ...rest]);
        if (res.length >= cap) break;
      }
      if (res.length >= cap) break;
    }
    res.sort((a, b) => a.length - b.length);
    memo.set(i, res);
    return res;
  };
  return go(0);
}

function sylsOfRun(r: Run, parts: string[]): Syllable[] {
  const out: Syllable[] = [];
  let i = 0;
  parts.forEach((s, k) => {
    const tones = r.tones.slice(i, i + s.length).filter((t) => t > 0);
    const last = k === parts.length - 1;
    out.push({
      s, tone: tones[0] ?? (last && r.digit ? r.digit : null),
      start: r.pos[i], end: last ? r.endPos : r.pos[i + s.length - 1] + 1,
    });
    i += s.length;
  });
  return out;
}

export interface ParsedPinyin {
  /** The most natural reading (fewest syllables per run). */
  syllables: Syllable[];
  /** Offset where parsing stopped (unparsable letters or a non-pinyin character); null when all of it parsed. */
  stopAt: number | null;
}

/** Parses free pinyin input: "wo hui shuo", "wohuishuo", "wo3 hui4", "wǒ huì", "lv4"/"lü4"/"lu:4", "xi'an". */
export function parsePinyin(input: string): ParsedPinyin {
  const { runs: rs, stop } = runs(input);
  const syllables: Syllable[] = [];
  for (const r of rs) {
    const best = splitRun(r.text, 1)[0];
    if (best) {
      syllables.push(...sylsOfRun(r, best));
      continue;
    }
    // Longest parsable prefix, then stop.
    for (let cut = r.text.length - 1; cut > 0; cut--) {
      const p = splitRun(r.text.slice(0, cut), 1)[0];
      if (p) {
        syllables.push(...sylsOfRun({ ...r, digit: null, endPos: r.pos[cut - 1] + 1 }, p));
        return { syllables, stopAt: r.pos[cut] };
      }
    }
    return { syllables, stopAt: r.pos[0] };
  }
  return { syllables, stopAt: stop };
}

export interface Reading { syl: Syllable[]; /** Uses a less natural split of a letter run (xi'an for "xian"). */ alt: boolean }

/** Every way the first up-to-`max` syllables of the buffer can be read (used for candidate lookup). */
export function prefixReadings(input: string, max = MAX_WORD_SYLLABLES): Reading[] {
  const { runs: rs } = runs(input);
  const out: Reading[] = [];
  const seen = new Set<string>();
  const go = (ri: number, acc: Syllable[], alt = false) => {
    if (acc.length) {
      const key = acc.map((s) => `${s.s}${s.tone ?? ''}@${s.end}`).join(' ');
      if (!seen.has(key)) (seen.add(key), out.push({ syl: acc, alt }));
    }
    if (acc.length >= max || ri >= rs.length || out.length > 400) return;
    const r = rs[ri];
    const splits = splitRun(r.text);
    if (!splits.length) {
      // Unfinished tail (e.g. "zhongw"): offer readings of its parsable prefix only.
      for (let cut = r.text.length - 1; cut > 0; cut--) {
        const p = splitRun(r.text.slice(0, cut));
        if (!p.length) continue;
        for (const parts of p) {
          const syl = sylsOfRun({ ...r, digit: null, endPos: r.pos[cut - 1] + 1 }, parts);
          for (let k = 1; k <= syl.length && acc.length + k <= max; k++) go(rs.length, [...acc, ...syl.slice(0, k)], alt);
        }
        break;
      }
      return;
    }
    splits.forEach((parts, i) => {
      const syl = sylsOfRun(r, parts);
      const a = alt || i > 0;
      for (let k = 1; k <= syl.length && acc.length + k <= max; k++) {
        if (k === syl.length) go(ri + 1, [...acc, ...syl], a);
        else go(rs.length, [...acc, ...syl.slice(0, k)], a); // a word can't continue past a partial run
      }
    });
  };
  go(0, []);
  return out;
}

// ---------------------------------------------------------------------------
// Dictionary

export interface ZhEntry {
  /** Simplified form. */
  w: string;
  /** Traditional form when it differs. */
  t?: string;
  /** Tone per syllable (5 = neutral). */
  tones: number[];
  /** Toneless syllables. */
  syl: string[];
  /** Higher = more common. */
  score: number;
}
export type ZhDict = Map<string, ZhEntry[]>;

/** Parses public/ime/zh-pinyin.tsv: `simplified<TAB>traditional-or-empty<TAB>pinyin with tone numbers<TAB>score`. */
export function parseZhDict(tsv: string): ZhDict {
  const dict: ZhDict = new Map();
  for (const line of tsv.split('\n')) {
    if (!line || line[0] === '#') continue;
    const [w, t, py, sc] = line.split('\t');
    if (!w || !py) continue;
    const parts = py.split(' ');
    const syl = parts.map((p) => p.replace(/\d$/, ''));
    const tones = parts.map((p) => Number(p.slice(-1)) || 5);
    const key = syl.join(' ');
    const e: ZhEntry = { w, tones, syl, score: Number(sc) || 0 };
    if (t) e.t = t;
    const list = dict.get(key);
    if (list) list.push(e);
    else dict.set(key, [e]);
  }
  return dict;
}

/** Numbered pinyin → tone-marked ("zhong1 wen2" style syllables → "zhōngwén"). */
export function markTone(s: string, tone: number): string {
  const base = s.replace(/v/g, 'ü');
  if (tone < 1 || tone > 4) return base;
  const marks: Record<string, string> = { a: 'āáǎà', e: 'ēéěè', i: 'īíǐì', o: 'ōóǒò', u: 'ūúǔù', ü: 'ǖǘǚǜ' };
  let idx = base.search(/[ae]/);
  if (idx < 0) idx = base.indexOf('ou');
  if (idx < 0) {
    // last vowel
    for (let i = base.length - 1; i >= 0; i--) if ('iouü'.includes(base[i])) { idx = i; break; }
  }
  if (idx < 0) return base;
  return base.slice(0, idx) + marks[base[idx]][tone - 1] + base.slice(idx + 1);
}
export const entryPinyin = (e: { syl: string[]; tones: number[] }) => e.syl.map((s, i) => markTone(s, e.tones[i])).join('');

export interface ZhCandidate {
  text: string;
  /** Traditional form when it differs. */
  traditional?: string;
  pinyin: string;
  /** Characters of the buffer consumed when picked. */
  consumed: number;
  syllables: number;
  score: number;
  /** Today's or a studied word. */
  boosted: boolean;
  /** Comes from a less natural syllable split; listed after the natural ones. */
  alt?: boolean;
}

export interface CandidateOptions {
  /** Words to rank higher (today's words, studied vocabulary). */
  boost?: ReadonlySet<string>;
  limit?: number;
}

/** 一 and 不 change tone in speech, so learners often type the spoken tone. */
const SANDHI: Record<string, number[]> = { 一: [1, 2, 4], 不: [2, 4] };

function toneFit(e: ZhEntry, read: Syllable[]): number | null {
  let penalty = 0;
  for (let i = 0; i < read.length; i++) {
    const want = read[i].tone;
    if (want == null) continue;
    const have = e.tones[i];
    if (have === want) continue;
    if (have === 5) { penalty += 30; continue; } // neutral tone typed with its citation tone
    if (want === 5 && e.syl.length > 1 && i > 0) { penalty += 30; continue; }
    if (SANDHI[[...e.w][i]]?.includes(want)) { penalty += 10; continue; }
    return null;
  }
  return penalty;
}

/** Punctuation typed on a Latin keyboard → its Chinese full-width form. */
export const ZH_PUNCT: Record<string, string> = { ',': '，', '.': '。', '?': '？', '!': '！', ':': '：', ';': '；', '(': '（', ')': '）' };

/**
 * Candidates for the start of the buffer. Multi-syllable words come first (longest first), each group ranked by
 * frequency with boosted words on top. Never resolves anything by itself.
 */
export function zhCandidates(buffer: string, dict: ZhDict, opts: CandidateOptions = {}): ZhCandidate[] {
  const lead = buffer.match(/^[\s'’]*/)![0].length;
  const first = buffer[lead];
  if (first && ZH_PUNCT[first]) return [{ text: ZH_PUNCT[first], pinyin: first, consumed: lead + 1, syllables: 0, score: 0, boosted: false }];
  const boost = opts.boost ?? new Set<string>();
  const best = new Map<string, ZhCandidate>();
  for (const { syl: read, alt } of prefixReadings(buffer)) {
    const list = dict.get(read.map((s) => s.s).join(' '));
    if (!list) continue;
    for (const e of list) {
      const pen = toneFit(e, read);
      if (pen == null) continue;
      const boosted = boost.has(e.w) || (e.t ? boost.has(e.t) : false);
      const score = e.score - pen + (boosted ? 400 : 0);
      const key = `${e.w}|${read[read.length - 1].end}`;
      const prev = best.get(key);
      if (prev && (prev.alt ? 1 : 0) <= (alt ? 1 : 0) && prev.score >= score) continue;
      best.set(key, { text: e.w, traditional: e.t, pinyin: entryPinyin(e), consumed: read[read.length - 1].end, syllables: read.length, score, boosted, alt });
    }
  }
  const sorted = [...best.values()]
    .sort((a, b) => Number(a.alt) - Number(b.alt) || b.syllables - a.syllables || Number(b.boosted) - Number(a.boosted) || b.score - a.score || a.text.localeCompare(b.text));
  // The first word of the best whole-buffer path goes first, so Space doesn't grab a rare long word that eats the
  // next word's syllable (说中 in "shuozhongwen" → 说 + 中文). It is still only offered, never applied.
  const lead0 = zhPhrase(buffer, dict, opts)?.picks[0];
  if (lead0) {
    const i = sorted.findIndex((c) => c.text === lead0.text && c.consumed === lead0.consumed);
    if (i > 0) sorted.unshift(...sorted.splice(i, 1));
  }
  const limit = opts.limit ?? 60;
  // Words from the other split (西安 for "xian") stay reachable even when the natural split fills the list.
  const altWords = sorted.slice(limit).filter((c) => c.alt && c.syllables > 1).slice(0, 5);
  return [...sorted.slice(0, limit), ...altWords];
}

/**
 * A suggestion for the whole buffer (best path through the dictionary). Offered to the user, never applied
 * automatically. Returns null when part of the buffer cannot be converted.
 */
export function zhPhrase(buffer: string, dict: ZhDict, opts: CandidateOptions = {}): { text: string; traditional: string; pinyin: string; picks: ZhCandidate[] } | null {
  const { syllables, stopAt } = parsePinyin(buffer);
  if (!syllables.length || stopAt != null) return null;
  const boost = opts.boost ?? new Set<string>();
  const n = syllables.length;
  const best: ({ cost: number; from: number; e: ZhEntry } | null)[] = Array(n + 1).fill(null);
  const cost = [0, ...Array(n).fill(Infinity)];
  for (let j = 0; j < n; j++) {
    if (!Number.isFinite(cost[j])) continue;
    for (let k = 1; k <= Math.min(MAX_WORD_SYLLABLES, n - j); k++) {
      const read = syllables.slice(j, j + k);
      const list = dict.get(read.map((s) => s.s).join(' '));
      if (!list) continue;
      for (const e of list) {
        const pen = toneFit(e, read);
        if (pen == null) continue;
        const boosted = boost.has(e.w) || (e.t ? boost.has(e.t) : false);
        // Every word costs a constant, so fewer, common words win; score is ~100·log10(frequency), and a
        // multi-syllable word gets a small bonus per extra syllable.
        const c = cost[j] + 600 - Math.min(e.score + (boosted ? 150 : 0), 590) - (k - 1) * 60 + pen;
        if (c < cost[j + k]) (cost[j + k] = c), (best[j + k] = { cost: c, from: j, e });
      }
    }
  }
  if (!best[n]) return null;
  const picks: ZhCandidate[] = [];
  for (let i = n; i > 0; ) {
    const b = best[i]!;
    picks.unshift({ text: b.e.w, traditional: b.e.t, pinyin: entryPinyin(b.e), consumed: syllables[i - 1].end, syllables: i - b.from, score: b.e.score, boosted: boost.has(b.e.w) });
    i = b.from;
  }
  return {
    text: picks.map((p) => p.text).join(''),
    traditional: picks.map((p) => p.traditional ?? p.text).join(''),
    pinyin: picks.map((p) => p.pinyin).join(' '),
    picks,
  };
}

/** The buffer left after a candidate consumed its part (leading separators dropped). */
export function restAfter(buffer: string, consumed: number): string {
  return buffer.slice(consumed).replace(/^[\s'’]+/, '');
}

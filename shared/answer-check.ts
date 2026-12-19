// Answer grading by objective. Pure and deterministic; the server calls it, never the client.
//   meaning    - a valid gloss in the learner's translation language (or English), via matchGloss
//   recall     - the target word itself (Hanzi / kanji / lemma); pinyin or kana only when the exercise allows it
//   reading    - pinyin / kana for a given word (tones required unless the exercise says otherwise)
//   tones      - the exact tone of every syllable
//   characters - exactly the right character(s)
// A homophone is never accepted: comparison is always against the expected string, never against its pronunciation.
import { matchGloss, stripDiacritics } from './text.ts';
import type { TranslationLang } from './languages.ts';

export interface CheckResult { correct: boolean; note?: 'typo' | 'accent' | 'tone_marks' | 'reading_only'; matched?: string }
const no: CheckResult = { correct: false };

// --- pinyin ----------------------------------------------------------------------------------------------------------
const MARKS: Record<string, string[]> = { a: ['ā', 'á', 'ǎ', 'à'], e: ['ē', 'é', 'ě', 'è'], i: ['ī', 'í', 'ǐ', 'ì'], o: ['ō', 'ó', 'ǒ', 'ò'], u: ['ū', 'ú', 'ǔ', 'ù'], ü: ['ǖ', 'ǘ', 'ǚ', 'ǜ'] };
const MARKED = new Map<string, [string, number]>();
for (const [base, list] of Object.entries(MARKS)) list.forEach((ch, i) => MARKED.set(ch, [base, i + 1]));

/** "hui4" / "lv3" / "nǐ hǎo" → marked, lower-case, no spaces: "huì" / "lǚ" / "nǐhǎo". */
export function normalizePinyin(raw: string): string {
  let s = raw.normalize('NFC').toLowerCase().replace(/[\s'’-]+/g, '').replace(/u:/g, 'ü').replace(/v/g, 'ü');
  s = s.replace(/([a-zü]+)([1-5])/g, (_m, syl: string, tone: string) => {
    const t = Number(tone);
    if (t === 5) return syl;
    // placement rule: a or e takes the mark; in "ou" the o; otherwise the last vowel
    let idx = syl.search(/[ae]/);
    if (idx < 0 && syl.includes('ou')) idx = syl.indexOf('o');
    if (idx < 0) for (let i = syl.length - 1; i >= 0; i--) if (/[aeiouü]/.test(syl[i])) { idx = i; break; }
    if (idx < 0) return syl;
    return syl.slice(0, idx) + MARKS[syl[idx]][t - 1] + syl.slice(idx + 1);
  });
  return s;
}
/** Pinyin without tone marks ("huì" → "hui"); ü stays ü. */
export function tonelessPinyin(raw: string): string {
  return [...normalizePinyin(raw)].map((ch) => MARKED.get(ch)?.[0] ?? ch).join('');
}
/** Split a concatenated reading ("wǒmen", "xiànzài") into syllables; null if it doesn't look like clean pinyin. */
export function splitPinyin(raw: string): string[] | null {
  const s = raw.normalize('NFC').toLowerCase().replace(/[\s'’-]+/g, ' ').trim();
  const re = /(?:zh|ch|sh|[bpmfdtnlgkhjqxzcsrwy])?[aeiouüāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]+(?:ng|n|r)?(?![aeiouüāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ])/g;
  const out: string[] = [];
  for (const part of s.split(' ')) {
    if (!part) continue;
    let pos = 0;
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(part)) && m.index === pos) { out.push(m[0]); pos = re.lastIndex; }
    if (pos !== part.length) return null;
  }
  return out.length ? out : null;
}
/** Tone (1-4, 5 = neutral) of one syllable. */
export function syllableTone(syl: string): number {
  for (const ch of syl.normalize('NFC')) { const m = MARKED.get(ch); if (m) return m[1]; }
  return 5;
}

// --- kana --------------------------------------------------------------------------------------------------------------
export function toHiragana(s: string): string {
  return s.normalize('NFKC').replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60)).replace(/\s+/g, '');
}

// --- objectives --------------------------------------------------------------------------------------------------------
/** Meaning: a gloss in the learner's translation language, falling back to English glosses (as the daily word does). */
export function checkMeaning(answer: string, glosses: Partial<Record<TranslationLang, string[]>>, tl: TranslationLang): CheckResult {
  const lists: [string[], TranslationLang][] = [];
  if (glosses[tl]?.length) lists.push([glosses[tl]!, tl]);
  if (tl !== 'en' && glosses.en?.length) lists.push([glosses.en, 'en']);
  for (const [list, lang] of lists) {
    const m = matchGloss(answer, list, lang);
    if (m.verdict === 'correct') return { correct: true, matched: m.matched, note: m.typo ? 'typo' : undefined };
  }
  return no;
}

export interface RecallTarget { lang: string; lemma: string; traditional?: string | null; forms?: string[]; reading?: string | null }
export interface RecallOptions { allowReading?: boolean; toneInsensitive?: boolean }

/** Recall of the target word. Hanzi/kanji must match exactly; pinyin/kana only count when `allowReading` is set. */
export function checkRecall(answer: string, t: RecallTarget, opts: RecallOptions = {}): CheckResult {
  const a = answer.normalize('NFC').trim();
  if (!a) return no;
  if (t.lang === 'zh' || t.lang === 'ja') {
    const flat = a.replace(/\s+/g, '');
    if (flat === t.lemma || (t.traditional && flat === t.traditional)) return { correct: true, matched: flat };
    if (opts.allowReading && t.reading && /[A-Za-z0-9üÜāáǎàēéěèīíǐìōóǒòūúǔù]/.test(flat) && t.lang === 'zh') {
      return checkReading(flat, t, { toneInsensitive: opts.toneInsensitive }).correct ? { correct: true, note: 'reading_only', matched: t.reading } : no;
    }
    if (opts.allowReading && t.reading && t.lang === 'ja' && toHiragana(flat) === toHiragana(t.reading)) return { correct: true, note: 'reading_only', matched: t.reading };
    return no;
  }
  const norm = (s: string) => s.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
  const cands = [t.lemma, ...(t.forms ?? [])].map(norm);
  if (cands.includes(norm(a))) return { correct: true, matched: norm(a) };
  const plain = stripDiacritics(norm(a));
  if (cands.some((c) => stripDiacritics(c) === plain)) return { correct: true, note: 'accent', matched: plain };
  return no;
}

/** Reading of a known word: pinyin (tones required by default) or kana. */
export function checkReading(answer: string, t: { lang: string; reading?: string | null }, opts: { toneInsensitive?: boolean } = {}): CheckResult {
  if (!t.reading || !answer.trim()) return no;
  if (t.lang === 'ja') return toHiragana(answer) === toHiragana(t.reading) ? { correct: true } : no;
  const a = normalizePinyin(answer);
  const e = normalizePinyin(t.reading);
  if (a === e) return { correct: true };
  if (opts.toneInsensitive && tonelessPinyin(a) === tonelessPinyin(e)) return { correct: true, note: 'tone_marks' };
  return no;
}

/** Tones: every syllable's tone must match exactly (5 = neutral). */
export function checkTones(given: readonly number[], expected: readonly number[]): CheckResult {
  return given.length === expected.length && expected.length > 0 && given.every((g, i) => g === expected[i]) ? { correct: true } : no;
}

/** Characters: exactly the expected character string (traditional accepted when given). */
export function checkCharacters(answer: string, expected: string, alt?: string | null): CheckResult {
  const a = answer.normalize('NFC').replace(/\s+/g, '');
  return a !== '' && (a === expected || (!!alt && a === alt)) ? { correct: true } : no;
}

/** Fraction of matched pairs etc. is graded by the server; this only compares ordered token ids' text. */
export function checkSequence(given: readonly string[], expected: readonly string[], spaced: boolean): CheckResult {
  const j = (x: readonly string[]) => x.join(spaced ? ' ' : '').normalize('NFC');
  return given.length === expected.length && j(given) === j(expected) ? { correct: true } : no;
}

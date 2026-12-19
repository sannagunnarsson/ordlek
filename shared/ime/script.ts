// Script checks for submitted target-language text. Used by the sentence form and by the server (sentences.ts).
import { SYLLABLES, splitRun } from './pinyin.ts';

const HAN = /\p{Script=Han}/u;
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;

export const hasHan = (s: string) => HAN.test(s);
export const hasKana = (s: string) => KANA.test(s);

/**
 * True when the text reads as romanised Chinese: Latin words that are all valid pinyin syllable runs
 * ("wo hui shuo zhongwen", "wǒ huì", "wo3 hui4"). Proper names in otherwise-Chinese text are fine.
 */
export function looksLikePinyin(s: string): boolean {
  const words = s
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/u:/g, 'v').replace(/ü/g, 'v')
    .split(/[^a-z0-9]+/).map((w) => w.replace(/[0-5]/g, ' ').trim()).flatMap((w) => w.split(' ')).filter(Boolean);
  if (!words.length) return false;
  return words.every((w) => SYLLABLES.has(w) || splitRun(w, 1).length > 0);
}

export type ScriptProblem = 'zh_needs_hanzi' | 'zh_unconverted_pinyin' | 'ja_needs_kana';

/**
 * What is wrong with the script of a sentence, if anything:
 * - zh: must contain Han characters and must not be (or end with) a run of untouched pinyin.
 * - ja: must contain kana or kanji.
 * French and Swedish are never checked here.
 */
export function scriptProblem(lang: string, text: string): ScriptProblem | null {
  const s = text.trim();
  if (!s) return null;
  if (lang === 'zh') {
    if (!hasHan(s)) return looksLikePinyin(s) ? 'zh_unconverted_pinyin' : 'zh_needs_hanzi';
    // Latin left over between characters: allowed for names/brands, but not when it is a pinyin stretch of 2+ syllables.
    const latin = s.match(/[A-Za-zÀ-ɏ0-9'’:]+(?:[ \t]+[A-Za-zÀ-ɏ0-9'’:]+)*/g) ?? [];
    for (const run of latin) {
      const syl = run.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/u:|ü/g, 'v').split(/[^a-z]+/).filter(Boolean);
      const count = syl.reduce((n, w) => n + (splitRun(w, 1)[0]?.length ?? 99), 0);
      if (count >= 2 && count < 99 && looksLikePinyin(run) && (/[0-5]/.test(run) || /[\u0300-\u036f]/.test(run.normalize('NFD')) || run.includes(' ') || count >= 3)) return 'zh_unconverted_pinyin';
    }
    return null;
  }
  if (lang === 'ja') return hasKana(s) || hasHan(s) ? null : 'ja_needs_kana';
  return null;
}

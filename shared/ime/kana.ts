// Built-in Japanese input, in two separate steps:
//   1. romaji → kana   (wanakana, MIT) — romajiToKana()
//   2. kana → kanji    (local JMdict data, CC BY-SA 4.0) — jaCandidates()
// The dictionary is public/ime/ja-kanji.tsv, built by scripts/ime/build-ja.ts.
import { toHiragana, toKatakana, isKana } from 'wanakana';

/** Step 1. Plain (non-IME) conversion, so "konnichiha" → こんにちは and a final "n" → ん. Kana already in the
 * buffer passes through unchanged. */
export function romajiToKana(buffer: string, katakana = false): string {
  const lower = buffer.toLowerCase();
  return katakana ? toKatakana(lower) : toHiragana(lower);
}

/** Romaji that could still be the start of a kana (e.g. "k", "sh", "ky") — shown as unfinished. */
export const pendingRomaji = (kana: string) => /[a-z]+$/i.exec(kana)?.[0] ?? '';

export interface JaEntry {
  /** Written form (kanji, possibly with okurigana). */
  k: string;
  /** Reading in hiragana. */
  r: string;
  /** Conjugation class from JMdict (v1, v5k, adj-i, …) or ''. */
  pos: string;
  score: number;
}
export interface JaDict {
  exact: Map<string, JaEntry[]>;
  /** Conjugating words by their unchanging stem: たべ → 食べ (for たべた, たべない …). */
  stems: Map<string, (JaEntry & { stemK: string })[]>;
}

/** Splits off the part of a verb/adjective that changes when it is conjugated. */
export function stemOf(e: JaEntry): { k: string; r: string } | null {
  const lastK = e.k.slice(-1);
  const lastR = e.r.slice(-1);
  if (lastK !== lastR || e.k.length < 2 || e.r.length < 2) return null;
  if (e.pos === 'v1' || e.pos.startsWith('v5') || e.pos === 'adj-i' || e.pos === 'vk') return { k: e.k.slice(0, -1), r: e.r.slice(0, -1) };
  return null;
}

export function parseJaDict(tsv: string): JaDict {
  const exact = new Map<string, JaEntry[]>();
  const stems = new Map<string, (JaEntry & { stemK: string })[]>();
  for (const line of tsv.split('\n')) {
    if (!line || line[0] === '#') continue;
    const [k, r, pos, sc] = line.split('\t');
    if (!k || !r) continue;
    const e: JaEntry = { k, r, pos: pos ?? '', score: Number(sc) || 0 };
    (exact.get(r) ?? exact.set(r, []).get(r)!).push(e);
    const st = stemOf(e);
    if (st) (stems.get(st.r) ?? stems.set(st.r, []).get(st.r)!).push({ ...e, stemK: st.k });
  }
  return { exact, stems };
}

export interface JaCandidate {
  text: string;
  /** Reading of the picked part, for furigana. */
  reading: string;
  /** Kana characters of the buffer this candidate replaces. */
  consumed: number;
  kind: 'kanji' | 'hiragana' | 'katakana' | 'stem';
  score: number;
  boosted: boolean;
}

/** Hiragana ↔ katakana for matching (dictionary readings are hiragana). */
const toHira = (s: string) => s.replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

/**
 * Step 2. Candidates for the start of a kana buffer: dictionary words that spell the whole buffer first, then the
 * buffer as hiragana and as katakana, then words covering a shorter beginning (incl. conjugated stems).
 * Nothing is chosen automatically.
 */
export function jaCandidates(kana: string, dict: JaDict, opts: { boost?: ReadonlySet<string>; limit?: number } = {}): JaCandidate[] {
  const pending = pendingRomaji(kana);
  const usable = kana.slice(0, kana.length - pending.length);
  if (!usable || !isKana(usable.replace(/[ー〜]/g, 'あ'))) {
    // Punctuation/other text at the start: offer it as is (1 char) so the user is never stuck.
    if (usable && !pending) return [{ text: usable[0] === '.' ? '。' : usable[0] === ',' ? '、' : usable[0], reading: '', consumed: 1, kind: 'hiragana', score: 0, boosted: false }];
    if (!usable) return [];
  }
  const boost = opts.boost ?? new Set<string>();
  const hira = toHira(usable);
  const out: JaCandidate[] = [];
  const seen = new Set<string>();
  const add = (c: JaCandidate) => {
    const key = `${c.text}|${c.consumed}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(c);
  };
  for (let len = hira.length; len >= 1; len--) {
    const pre = hira.slice(0, len);
    const list = [...(dict.exact.get(pre) ?? [])]
      .map((e) => ({ e, b: boost.has(e.k) }))
      .sort((a, b) => Number(b.b) - Number(a.b) || b.e.score - a.e.score);
    const group: JaCandidate[] = list.map(({ e, b }) => ({ text: e.k, reading: e.r, consumed: len, kind: 'kanji', score: e.score + (b ? 400 : 0), boosted: b }));
    // Conjugated form: stem + following kana (たべ|た). Only when something follows the stem.
    if (len < hira.length)
      for (const e of dict.stems.get(pre) ?? []) {
        const b = boost.has(e.k);
        group.push({ text: e.stemK, reading: pre, consumed: len, kind: 'stem', score: e.score - 30 + (b ? 400 : 0), boosted: b });
      }
    group.sort((a, b) => b.score - a.score).forEach(add);
    if (len === hira.length) {
      add({ text: usable, reading: '', consumed: len, kind: 'hiragana', score: 0, boosted: false });
      add({ text: toKatakana(usable), reading: '', consumed: len, kind: 'katakana', score: 0, boosted: false });
    }
  }
  return out.slice(0, opts.limit ?? 60);
}

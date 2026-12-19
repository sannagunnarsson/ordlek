// Language-aware dictionary search. Pure functions so they can be unit-tested and reused on client or server.
//
// Rules:
// - Case-insensitive everywhere (Unicode NFKC + lower case).
// - Swedish keeps å/ä/ö distinct (they are different letters: "bar" ≠ "bär"). French search also matches without accents
//   ("fete" finds "fête"), because French accents are often skipped when typing.
// - Mandarin: characters (simplified + traditional), pinyin with tone marks ("huì"), without ("hui"), numbered ("hui4"),
//   with or without spaces between syllables.
// - Japanese: kanji, kana (hiragana or katakana typed), and romaji (Hepburn, "taberu"; long vowels as "ou"/"oo" or plain "o").
// - Meanings: English and Swedish glosses, matched as whole words; a Swedish query can be expanded to dictionary lemmas
//   by the caller ("kan" → "kunna") and English gets light stemming ("eats" → "eat").

import type { LangCode } from './languages.ts';

export const fold = (s: string) => s.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ');

/** Remove combining marks but keep Swedish/Finnish letters å ä ö (and ü for pinyin handled separately). */
export function stripAccentsExceptNordic(s: string): string {
  return s
    .normalize('NFD')
    .replace(/a\u030a/g, '\u00e5').replace(/a\u0308/g, '\u00e4').replace(/o\u0308/g, '\u00f6')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC');
}

// --- Pinyin -----------------------------------------------------------------------------------------------
const TONE_MARKS: Record<string, [string, number]> = {};
for (const [base, marks] of Object.entries({ a: 'āáǎà', e: 'ēéěè', i: 'īíǐì', o: 'ōóǒò', u: 'ūúǔù', ü: 'ǖǘǚǜ' })) {
  [...marks].forEach((m, i) => (TONE_MARKS[m] = [base, i + 1]));
}

/** "Nǐ hǎo" → "ni hao" (ü → u, so "nü" and "nu"/"nv" all fold to the same key). */
export function pinyinToneless(s: string): string {
  return [...fold(s)].map((ch) => (TONE_MARKS[ch] ? TONE_MARKS[ch][0] : ch)).join('').replace(/ü|v/g, 'u').replace(/[^a-z0-9 ]/g, '');
}

/** "huì" → "hui4", "nǐ hǎo" → "ni3 hao3", neutral tone → 5 omitted ("de"). */
export function pinyinNumbered(s: string): string {
  return fold(s).split(/[\s'’]+/).filter(Boolean).map((syl) => {
    let tone = 0;
    const base = [...syl].map((ch) => {
      const m = TONE_MARKS[ch];
      if (m) tone = m[1];
      return m ? m[0] : ch;
    }).join('').replace(/ü|v/g, 'u').replace(/[^a-z]/g, '');
    return tone ? `${base}${tone}` : base;
  }).join(' ');
}

/** Query "hui4" / "ni3hao3" / "nü3" → "hui4" / "ni3hao3" / "nu3" (ü/v normalised; spaces removed by caller). */
const numberedQuery = (q: string) => q.replace(/ü|v/g, 'u').replace(/5/g, '');

// --- Kana / romaji ----------------------------------------------------------------------------------------
const KANA: Record<string, string> = {
  あ: 'a', い: 'i', う: 'u', え: 'e', お: 'o', か: 'ka', き: 'ki', く: 'ku', け: 'ke', こ: 'ko', さ: 'sa', し: 'shi', す: 'su', せ: 'se', そ: 'so',
  た: 'ta', ち: 'chi', つ: 'tsu', て: 'te', と: 'to', な: 'na', に: 'ni', ぬ: 'nu', ね: 'ne', の: 'no', は: 'ha', ひ: 'hi', ふ: 'fu', へ: 'he', ほ: 'ho',
  ま: 'ma', み: 'mi', む: 'mu', め: 'me', も: 'mo', や: 'ya', ゆ: 'yu', よ: 'yo', ら: 'ra', り: 'ri', る: 'ru', れ: 're', ろ: 'ro', わ: 'wa', ゐ: 'i', ゑ: 'e', を: 'o', ん: 'n',
  が: 'ga', ぎ: 'gi', ぐ: 'gu', げ: 'ge', ご: 'go', ざ: 'za', じ: 'ji', ず: 'zu', ぜ: 'ze', ぞ: 'zo', だ: 'da', ぢ: 'ji', づ: 'zu', で: 'de', ど: 'do',
  ば: 'ba', び: 'bi', ぶ: 'bu', べ: 'be', ぼ: 'bo', ぱ: 'pa', ぴ: 'pi', ぷ: 'pu', ぺ: 'pe', ぽ: 'po', ゔ: 'vu',
  ぁ: 'a', ぃ: 'i', ぅ: 'u', ぇ: 'e', ぉ: 'o',
};
const YOON: Record<string, string> = { ゃ: 'ya', ゅ: 'yu', ょ: 'yo' };

export const katakanaToHiragana = (s: string) => s.replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
export const hasKana = (s: string) => /[\u3041-\u3096\u30a1-\u30fa]/.test(s);

/** Hepburn romaji, long vowels written out ("とうきょう" → "toukyou", "コーヒー" → "koohii"). */
export function kanaToRomaji(input: string): string {
  const s = katakanaToHiragana(input);
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const next = s[i + 1];
    if (ch === 'っ') {
      const r = KANA[next] ?? '';
      out += r.startsWith('ch') ? 't' : r[0] ?? '';
      continue;
    }
    if (ch === 'ー') {
      out += out.at(-1) ?? '';
      continue;
    }
    const r = KANA[ch];
    if (r === undefined) {
      out += ch;
      continue;
    }
    if (next && YOON[next] && r.endsWith('i') && r !== 'i') {
      const stem = r.slice(0, -1); // き → k, し → sh, ち → ch, じ → j
      out += /(sh|ch|j)$/.test(stem) ? stem + YOON[next].slice(1) : stem + YOON[next];
      i++;
      continue;
    }
    out += r;
  }
  return out;
}

/** "toukyou"/"tookyoo" → "tokyo"; also maps Kunrei spellings to Hepburn so "si", "tu", "zi" find "shi", "tsu", "ji". */
export function romajiLoose(s: string): string {
  return s
    .replace(/si/g, 'shi').replace(/ti/g, 'chi').replace(/tu/g, 'tsu').replace(/zi/g, 'ji').replace(/(?<![sc])hu/g, 'fu')
    .replace(/shshi/g, 'sshi')
    .replace(/ou/g, 'o').replace(/oo/g, 'o').replace(/uu/g, 'u').replace(/aa/g, 'a').replace(/ii/g, 'i').replace(/ee/g, 'e').replace(/ei/g, 'e')
    .replace(/[^a-z]/g, '');
}

// --- Entry keys --------------------------------------------------------------------------------------------
export interface SearchableEntry {
  lang: LangCode;
  lemma: string;
  reading?: string | null;
  traditional?: string | null;
  forms?: string[];
  translations?: Partial<Record<'en' | 'sv', string[]>> | null;
}

/** Strings a query may match for the word itself (not its meaning). */
export function formKeys(e: SearchableEntry): string[] {
  const keys = new Set<string>();
  const add = (s?: string | null) => s && keys.add(fold(s));
  add(e.lemma);
  add(e.traditional);
  for (const f of e.forms ?? []) add(f);
  if (e.lang === 'fr') for (const k of [...keys]) keys.add(stripAccentsExceptNordic(k));
  if (e.lang === 'zh' && e.reading) {
    const r = fold(e.reading);
    keys.add(r);
    keys.add(r.replace(/\s+/g, ''));
    const tl = pinyinToneless(r);
    keys.add(tl);
    keys.add(tl.replace(/\s+/g, ''));
    const n = pinyinNumbered(r);
    keys.add(n);
    keys.add(n.replace(/\s+/g, ''));
  }
  if (e.lang === 'ja') {
    const kana = [e.reading, ...(e.forms ?? [])].filter((x): x is string => Boolean(x && hasKana(x) && !/[\u4e00-\u9fff]/.test(x)));
    for (const k of kana) {
      keys.add(katakanaToHiragana(k));
      const ro = kanaToRomaji(k);
      keys.add(ro);
      keys.add(romajiLoose(ro));
    }
  }
  return [...keys].filter(Boolean);
}

/** Meanings as folded strings, with English "to " removed from verbs and parenthetical notes dropped. */
export function meaningKeys(e: SearchableEntry, langs: ('en' | 'sv')[] = ['en', 'sv']): string[] {
  const out: string[] = [];
  for (const l of langs) for (const g of e.translations?.[l] ?? []) {
    const f = fold(g).replace(/\([^)]*\)/g, '').replace(/^(to|att) /, '').trim();
    if (f) out.push(f);
  }
  return out;
}

const englishStems = (w: string) => {
  const s = new Set([w]);
  if (w.endsWith('ies')) s.add(w.slice(0, -3) + 'y');
  if (w.endsWith('es')) s.add(w.slice(0, -2));
  if (w.endsWith('s') && !w.endsWith('ss')) s.add(w.slice(0, -1));
  if (w.endsWith('ing')) (s.add(w.slice(0, -3)), s.add(w.slice(0, -3) + 'e'));
  if (w.endsWith('ed')) (s.add(w.slice(0, -2)), s.add(w.slice(0, -1)));
  return [...s].filter((x) => x.length >= 2);
};

const wordsOf = (s: string) => s.split(/[^\p{L}\p{N}'’-]+/u).filter(Boolean);

export interface SearchQuery {
  raw: string;
  /** Extra meaning terms, e.g. Swedish lemmas whose inflected forms equal the query ("kan" → ["kunna"]). */
  expansions?: string[];
}

/**
 * Rank how well an entry matches. Higher is better; 0 = no match.
 * 100 exact word/reading, 80 word prefix, 70 exact meaning, 60 meaning word (incl. stems/expansions), 40 word substring.
 * `revealMeaning: false` restricts matching to the word itself (today's unanswered words must not be findable by meaning).
 */
export function scoreEntry(e: SearchableEntry, q: SearchQuery, revealMeaning = true): number {
  const query = fold(q.raw);
  if (!query) return 0;
  const variants = new Set([query, query.replace(/\s+/g, '')]);
  if (e.lang === 'fr') variants.add(stripAccentsExceptNordic(query));
  if (e.lang === 'zh') {
    variants.add(pinyinToneless(query).replace(/\s+/g, ''));
    if (/\d/.test(query)) variants.add(numberedQuery(query.replace(/\s+/g, '')));
  }
  if (e.lang === 'ja') {
    if (hasKana(query)) variants.add(katakanaToHiragana(query));
    else {
      const plain = stripAccentsExceptNordic(query); // macrons: "tōkyō" → "tokyo"
      if (/^[a-z' -]+$/.test(plain)) (variants.add(plain.replace(/[^a-z]/g, '')), variants.add(romajiLoose(plain)));
    }
  }
  const keys = formKeys(e);
  let best = 0;
  for (const v of variants) {
    if (!v) continue;
    for (const k of keys) {
      if (k === v) return 100;
      if (k.startsWith(v) && v.length >= 2) best = Math.max(best, 80);
      else if (v.length >= 2 && k.includes(v) && /[^\x00-\x7f]/.test(v)) best = Math.max(best, 40); // CJK substring: 会 in 会议
    }
  }
  if (!revealMeaning) return best;

  const meanings = meaningKeys(e);
  const terms = new Set([query, ...englishStems(query), ...(q.expansions ?? []).map(fold)]);
  for (const m of meanings) {
    if (terms.has(m)) return Math.max(best, 70);
    const ws = new Set(wordsOf(m));
    for (const t of terms) if (ws.has(t) || (t.includes(' ') && m.includes(t))) best = Math.max(best, 60);
  }
  return best;
}

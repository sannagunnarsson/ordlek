// Deterministic text matching. This is NOT AI evaluation and is labelled as "dictionary match" in the UI.
import type { LangCode, TranslationLang } from './languages.ts';

const LEADING_WORDS: Record<TranslationLang, string[]> = {
  en: ['to', 'a', 'an', 'the'],
  sv: ['att', 'en', 'ett', 'den', 'det'],
};

export function stripDiacritics(s: string): string {
  return s.normalize('NFKD').replace(/\p{M}+/gu, '');
}

// Contractions and spellings that mean the same, applied to the answer and the translations alike.
const EN_EQUIVALENTS: [RegExp, string][] = [
  [/\bcan(?:'t|not|t)\b/g, 'can not'], [/\bwon'?t\b/g, 'will not'], [/\b(do|does|did|is|are|was|were|has|have|had|would|could|should)(?:n't|nt)\b/g, '$1 not'],
  [/\bi'?m\b/g, 'i am'], [/\b(you|we|they)'re\b/g, '$1 are'], [/\b(it|he|she|that|what|who|there|here|where|how)'s\b/g, '$1 is'], [/\blet's\b/g, 'let us'],
  [/\b(i|you|he|she|it|we|they)'ll\b/g, '$1 will'], [/\b(i|you|we|they)'ve\b/g, '$1 have'], [/\b(i|you|he|she|we|they)'d\b/g, '$1 would'],
  [/\bo\.? ?k\b\.?/g, 'okay'], [/\balright\b/g, 'all right'], [/\balot\b/g, 'a lot'],
  // British and American spelling
  [/\b(col|fav|neighb|hon|flav|lab|harb)our/g, '$1or'], [/\bgrey\b/g, 'gray'], [/\b(cent|theat|met|lit)re(s?)\b/g, '$1er$2'], [/\bmum(my)?\b/g, 'mom$1'], [/\b(real|organ|recogn|apolog)is(e|es|ed|ing)\b/g, '$1iz$2'],
];
const SV_EQUIVALENTS: [RegExp, string][] = ([
  ['nån', 'någon'], ['nåt|nånting|någonting', 'något'], ['sån', 'sådan'], ['sånt', 'sådant'], ['mej', 'mig'], ['dej', 'dig'], ['sej', 'sig'], ['skall', 'ska'], ['ok|okay', 'okej'],
  ['imorgon', 'i morgon'], ['idag', 'i dag'], ['igår', 'i går'], ['ikväll', 'i kväll'], ['imorse', 'i morse'], ['inatt', 'i natt'], ['iår', 'i år'],
] as [string, string][]).map(([from, to]) => [new RegExp(`(?<!\\p{L})(?:${from})(?!\\p{L})`, 'gu'), to]);

/**
 * Case, spacing, punctuation, a leading article or infinitive marker, contractions and spelling variants do not matter.
 * Accents are dropped in English ("café"), but å, ä and ö are letters of their own in Swedish: "har" is not "här".
 */
export function normalizeAnswer(raw: string, lang: TranslationLang): string {
  let s = raw.normalize('NFC').toLowerCase().replace(/[’‘´`]/g, "'");
  s = lang === 'sv' ? s.replace(/[^åäö]+/gu, stripDiacritics) : stripDiacritics(s);
  s = s.replace(/\([^)]*\)/g, ' '); // parenthetical notes
  if (lang === 'en') for (const [re, to] of EN_EQUIVALENTS) s = s.replace(re, to);
  s = s
    .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
    .replace(/[-']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (lang === 'sv') for (const [re, to] of SV_EQUIVALENTS) s = s.replace(re, to);
  // strip one leading article / infinitive marker, e.g. "to eat" ≈ "eat"
  for (const w of LEADING_WORDS[lang]) {
    if (s.startsWith(w + ' ')) {
      s = s.slice(w.length + 1);
      break;
    }
  }
  return s;
}

/** Expand gloss strings like "house; home, dwelling" into individual normalized candidates. */
export function glossCandidates(glosses: string[], lang: TranslationLang): string[] {
  const out = new Set<string>();
  for (const g of glosses) {
    for (const part of g.split(/[;,/]/)) {
      const n = normalizeAnswer(part, lang);
      if (n) out.add(n);
    }
  }
  return [...out];
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

export type GlossVerdict =
  | { verdict: 'correct'; matched: string; typo: boolean }
  | { verdict: 'no_match' };

export function matchGloss(answer: string, glosses: string[], lang: TranslationLang): GlossVerdict {
  const a = normalizeAnswer(answer, lang);
  if (!a) return { verdict: 'no_match' };
  const cands = glossCandidates(glosses, lang);
  for (const c of cands) if (c === a) return { verdict: 'correct', matched: c, typo: false };
  for (const c of cands) {
    const tol = c.length >= 8 ? 2 : c.length >= 4 ? 1 : 0;
    if (tol > 0 && levenshtein(a, c) <= tol) return { verdict: 'correct', matched: c, typo: true };
  }
  return { verdict: 'no_match' };
}

/** Sentence-level comparison against the author's intended translation (used only for exact-match auto-accept). */
export function normalizeSentence(s: string): string {
  return stripDiacritics(s.toLowerCase()).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

// ---------------------------------------------------------------------------
// Detecting the chosen word (including inflected forms) in a sentence.

export function tokenize(sentence: string): string[] {
  return sentence
    .toLowerCase()
    .normalize('NFC')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

export interface WordForms {
  lemma: string;
  forms: string[];
  traditional?: string;
  reading?: string;
  pos?: string;
}

/** Japanese conjugation stems: 食べる → 食べ, 行く → 行, 高い → 高. Only used when the stem keeps a kanji. */
function japaneseStems(w: WordForms): string[] {
  const out: string[] = [];
  const lemma = w.lemma;
  if ((w.pos === 'verb' || w.pos === 'adjective') && lemma.length >= 2) {
    const stem = lemma.slice(0, -1);
    if (/\p{Script=Han}/u.test(stem) || stem.length >= 2) out.push(stem);
  }
  if (lemma.endsWith('する') && lemma.length > 2) out.push(lemma.slice(0, -2));
  return out;
}

export function findWordInSentence(lang: LangCode, sentence: string, w: WordForms): { found: boolean; form?: string } {
  const candidates = new Set<string>([w.lemma, ...w.forms].map((f) => f.toLowerCase().normalize('NFC')).filter(Boolean));
  if (w.traditional) candidates.add(w.traditional);
  if (lang === 'zh' || lang === 'ja') {
    if (lang === 'ja') {
      for (const s of japaneseStems(w)) candidates.add(s);
      if (w.reading) candidates.add(w.reading);
    }
    const text = sentence.normalize('NFC');
    // longest first so we report the most specific form
    for (const c of [...candidates].sort((a, b) => b.length - a.length)) if (text.includes(c)) return { found: true, form: c };
    return { found: false };
  }
  const tokens = tokenize(sentence);
  const joined = ` ${tokens.join(' ')} `;
  for (const c of candidates) {
    const ct = tokenize(c);
    if (ct.length === 0) continue;
    if (ct.length === 1 ? tokens.includes(ct[0]) : joined.includes(` ${ct.join(' ')} `)) return { found: true, form: c };
  }
  return { found: false };
}

// ---------- generic English gloss hygiene (iteration 4) ----------
// Wiktionary glosses split on commas/semicolons leave fragments such as "to or date", "to passive voice",
// "to of a file" or "house family)". The rules are generic: no per-word special cases.
const GLOSS_STOP_START = new Set(['especially', 'usually', 'often', 'typically', 'generally', 'mainly', 'chiefly', 'particularly', 'including', 'such', 'or', 'and', 'but', 'of', 'for', 'with', 'by', 'as', 'than', 'the', 'a', 'an', 'which', 'that', 'who', 'whom', 'whose', 'to', 'in', 'on', 'at', 'from', 'into', 'etc', 'either', 'neither']);
const GLOSS_PREP = new Set(['of', 'for', 'with', 'by', 'to', 'in', 'on', 'at', 'from', 'into', 'as']);
const GLOSS_JARGON = /\b(passive voice|active voice|reflexive voice|(definite|indefinite|partitive) article|(past|present|future|perfect|pluperfect) tense|perfect aspect|auxiliary|subjunctive|infinitive|participle|copula|copular|conjugat\w*|inflect\w*|clitic|enclitic|pronominal|grammatical|used to form|indicates?|synonym of|form of|nominative|accusative|dative|genitive|vocative|first[- ]person|second[- ]person|third[- ]person)\b/i;
const GLOSS_MODAL = /^to\s+(must|can|could|shall|should|will|would|may|might|ought)\b/i;
// Pieces of a usage note that was cut at its commas ("mostly with voilà", "accusative or dative", "number 50",
// "or what's expected", "sentence or common belief"). They read as translations but are not.
const GLOSS_NOTE = /^(mostly|usually|often|only|always) with\b|^followed by\b|^functions?\b.*\b(as|similarly)\b|^(to )?express(es)?\b.*\b(surprise|amazement|emotion|doubt|disgust)\b|^emphasi[sz]es?\b|\barabic numerals?\b|^number \d+$|\bspelling of\b|\bfiller\b|^or (?!else\b|so\b|more\b|less\b|fewer\b|\()|^sentence or\b|^to compound of\b|^pl [a-z]|^translation for\b|^clipping of\b|^female equivalent of\b/i;
const glossBalanced = (s: string) => (s.match(/\(/g) || []).length === (s.match(/\)/g) || []).length && (s.match(/\[/g) || []).length === (s.match(/\]/g) || []).length;
export type GlossIssue = '' | 'empty' | 'unbalanced' | 'jargon' | 'fragment' | 'note' | 'modal';
/** Why a single English gloss is unusable as a translation, or '' if it is fine. */
export function glossIssue(g: string, pos?: string | null): GlossIssue {
  const s = String(g ?? '').trim();
  if (!s) return 'empty';
  if (!glossBalanced(s)) return 'unbalanced';
  if (GLOSS_JARGON.test(s)) return 'jargon';
  if (/^(etc|e\.g|i\.e|cf)\.?$/i.test(s) || /^["“”']+|["“”]\s|\.["”]$/.test(s)) return 'fragment';
  if (GLOSS_NOTE.test(s) || (/^(masculine|feminine|neuter|singular|plural)$/i.test(s) && pos !== 'adjective' && pos !== 'noun')) return 'note';
  if (GLOSS_MODAL.test(s)) return 'modal';
  const body = s.replace(/^to\s+/i, '');
  const first = body.split(/\s+/)[0].toLowerCase();
  if (GLOSS_STOP_START.has(first) && /\s/.test(body) && (pos === 'verb' || pos === 'noun' || (pos === 'adjective' && !GLOSS_PREP.has(first)))) return 'fragment';
  return '';
}

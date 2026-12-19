// Unified, deterministic evaluation of a MEANING answer (the learner types a translation of a target-language word).
// No AI, no network: the same input always gives the same verdict.
//
// Exercise contexts
//   isolated   - the word is shown on its own, with no grammatical context (daily word, written translation, mixed).
//                Every meaning the vocabulary data supports is accepted: the displayed translations, the other senses
//                of the entry, curated alternatives (data/vocab/accept.json) and grammatical variants of them
//                (she/her, hon/henne, house/houses for a language without number).
//   contextual - one sense is being taught (a sentence or a sense-specific card). Only that sense counts; a meaning
//                from another sense is not marked wrong but returned as 'review' ("valid in a different context")
//                and does not change statistics.
// Recall of the target word itself, spelling, tones, characters and listening are graded in answer-check.ts.
import { glossCandidates, levenshtein, normalizeAnswer } from './text.ts';
import type { TranslationLang } from './languages.ts';

export type MeaningContext = 'isolated' | 'contextual';
/**
 * correct             - one of the taught translations (or a grammatical variant of one)
 * correct_alternative - a valid translation that is not the one taught (another sense, a curated alternative)
 * almost              - accepted, with a small slip (typo) or a grammatical-form difference worth pointing out
 * incorrect           - not a translation the data supports
 * review              - valid for another sense in a context-specific exercise: neither right nor wrong, not counted
 */
export type Verdict = 'correct' | 'correct_alternative' | 'almost' | 'incorrect' | 'review';
export type Reason = 'exact' | 'grammatical_variant' | 'form' | 'other_sense' | 'alternative' | 'typo' | 'other_context';

export interface SenseData { pos: string; en: string[]; sv?: string[] }
export interface MeaningEntry {
  /** target language of the word (zh, ja, fr, sv, es, it) */
  lang: string;
  pos?: string | null;
  glosses: Partial<Record<TranslationLang, string[]>>;
  senses?: SenseData[] | null;
  /** curated extra translations (data/vocab/accept.json) */
  accept?: Partial<Record<TranslationLang, string[]>> | null;
}
export interface MeaningOptions { context?: MeaningContext; /** contextual only: index into senses of the sense being taught */ sense?: number }
export interface MeaningResult {
  verdict: Verdict;
  /** true when the answer is accepted (correct, correct_alternative, almost) */
  correct: boolean;
  /** false for 'review': the answer must not change accuracy, streaks or scheduling */
  counts: boolean;
  reason?: Reason;
  /** the candidate the answer matched (normalised) */
  matched?: string;
  /** the taught translations, for "Another common translation is …" */
  taught: string[];
}

// Subject/object pronoun pairs. In isolated recall a Chinese or Japanese pronoun carries no case, and a Swedish,
// French, Spanish or Italian learner may reasonably give either form.
const PRONOUN_CASE: Record<TranslationLang, string[][]> = {
  en: [['i', 'me'], ['he', 'him'], ['she', 'her'], ['we', 'us'], ['they', 'them'], ['who', 'whom']],
  sv: [['jag', 'mig', 'mej'], ['du', 'dig', 'dej'], ['han', 'honom'], ['hon', 'henne'], ['hen', 'henom'], ['vi', 'oss'], ['ni', 'er'], ['de', 'dem', 'dom']],
};
/** Languages whose nouns and pronouns do not inflect for number or case: "house"/"houses" and "she"/"her" are equally
 *  good for 房子 / 她. Elsewhere (henne, maison) the other form is accepted as 'form': right meaning, other grammatical form. */
const UNINFLECTED = new Set(['zh', 'ja']);

function englishPlurals(w: string): string[] {
  if (!/^[a-z]+$/.test(w) || w.length < 3) return [];
  if (/(s|x|z|ch|sh)$/.test(w)) return [w + 'es'];
  if (/[^aeiou]y$/.test(w)) return [w.slice(0, -1) + 'ies'];
  return [w + 's'];
}
function pronounVariants(c: string, tl: TranslationLang): string[] {
  for (const set of PRONOUN_CASE[tl]) if (set.includes(c)) return set.filter((x) => x !== c);
  return [];
}

interface Cand { text: string; reason: Reason }
function candidates(list: string[] | undefined, tl: TranslationLang, pos: string | null | undefined, lang: string, base: Reason): Cand[] {
  const out: Cand[] = [];
  const norm = glossCandidates(list ?? [], tl);
  for (const c of norm) out.push({ text: c, reason: base });
  for (const c of norm) {
    const variant: Reason = base !== 'exact' ? base : UNINFLECTED.has(lang) ? 'grammatical_variant' : 'form';
    for (const v of pronounVariants(c, tl)) out.push({ text: v, reason: variant });
    if (pos === 'noun' && tl === 'en') for (const p of englishPlurals(c)) out.push({ text: p, reason: variant });
  }
  return out;
}

const verdictFor = (reason: Reason, context: MeaningContext): Verdict => {
  if (reason === 'exact' || reason === 'grammatical_variant') return 'correct';
  if (reason === 'form' || reason === 'typo') return 'almost';
  return context === 'contextual' ? 'review' : 'correct_alternative';
};

export function evaluateMeaning(answer: string, e: MeaningEntry, tl: TranslationLang, opts: MeaningOptions = {}): MeaningResult {
  const context = opts.context ?? 'isolated';
  const langs: TranslationLang[] = tl === 'en' ? ['en'] : [tl, 'en'];
  const sense = context === 'contextual' && e.senses && opts.sense != null ? e.senses[opts.sense] : undefined;
  const taughtList = (l: TranslationLang) => (sense ? (l === 'en' ? sense.en : sense.sv) : e.glosses[l]) ?? [];
  const taught = (taughtList(tl).length ? taughtList(tl) : taughtList('en')).slice(0, 4);

  for (const l of langs) {
    const a = normalizeAnswer(answer, l);
    if (!a) continue;
    const primary = candidates(taughtList(l), l, sense?.pos ?? e.pos, e.lang, 'exact');
    // other meanings: the displayed translations when a sense is taught, every sense, and curated alternatives
    const other = [
      ...(sense ? candidates(e.glosses[l], l, e.pos, e.lang, 'other_sense') : []),
      ...(e.senses ?? []).filter((s) => s !== sense).flatMap((s) => candidates(l === 'en' ? s.en : s.sv, l, s.pos, e.lang, 'other_sense')),
      ...candidates(e.accept?.[l], l, e.pos, e.lang, 'alternative'),
    ];
    // 1. exact match, taught meaning first
    const hit = primary.find((c) => c.text === a) ?? other.find((c) => c.text === a);
    if (hit) {
      const reason = hit.reason === 'other_sense' || hit.reason === 'alternative' ? (context === 'contextual' ? 'other_context' : hit.reason) : hit.reason;
      const verdict = verdictFor(reason, context);
      return { verdict, correct: verdict !== 'review', counts: verdict !== 'review', reason, matched: hit.text, taught };
    }
  }
  // 2. small typos, against the taught meaning (and, in isolated recall, the other accepted meanings)
  for (const l of langs) {
    const a = normalizeAnswer(answer, l);
    if (!a) continue;
    const pool = [...candidates(taughtList(l), l, e.pos, e.lang, 'exact'), ...(context === 'isolated'
      ? [...(e.senses ?? []).flatMap((s) => candidates(l === 'en' ? s.en : s.sv, l, s.pos, e.lang, 'other_sense')), ...candidates(e.accept?.[l], l, e.pos, e.lang, 'alternative')]
      : [])];
    for (const c of pool) {
      const tol = c.text.length >= 8 ? 2 : c.text.length >= 4 ? 1 : 0;
      // a typo must not turn the answer into another pronoun (she → he is a different word, not a slip)
      if (tol > 0 && levenshtein(a, c.text) <= tol && !PRONOUN_CASE[l].some((set) => set.includes(a))) return { verdict: 'almost', correct: true, counts: true, reason: 'typo', matched: c.text, taught };
    }
  }
  return { verdict: 'incorrect', correct: false, counts: true, taught };
}

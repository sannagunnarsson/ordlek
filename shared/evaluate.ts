// Unified, deterministic evaluation of a MEANING answer (the learner types a translation of a target-language word).
// No AI, no network: the same input always gives the same verdict.
//
// The displayed translation and the accepted answers are separate: bien shows "well" and accepts "good", "fine", "OK".
//
// Exercise contexts
//   isolated   - the word is shown on its own, with no grammatical context (daily word, written translation, mixed).
//                Every meaning the vocabulary data supports is accepted: the displayed translations, the other senses
//                of the entry, curated alternatives (data/vocab/accept.json, plus answers an administrator approved) and
//                forms the target language does not tell apart (她 = she/her, 房子 = house/houses, min = my/mine).
//   contextual - one sense is being taught (a sentence or a sense-specific card). Only that sense counts; a meaning
//                from another sense is not marked wrong but returned as 'review' ("valid in a different context")
//                and does not change statistics.
// Recall of the target word itself, spelling, tones, characters and listening are graded in answer-check.ts.
import { glossCandidates, levenshtein, normalizeAnswer, stripDiacritics } from './text.ts';
import { PRONOUN_CASE, formDifference, formIsAccepted, nearMiss, type NearMiss } from './near-miss.ts';
import type { TranslationLang } from './languages.ts';

export type MeaningContext = 'isolated' | 'contextual';
/**
 * correct             - one of the taught translations (or a form of one the target language does not distinguish)
 * correct_alternative - a valid translation that is not the one taught (another sense, a curated alternative)
 * almost              - accepted, with a small slip in the spelling
 * near_miss           - not accepted, but closely related: another grammatical form, or the other gender ("mine" for
 *                       "my"). `near` says what differs, so the learner gets an explanation instead of a plain "wrong"
 * incorrect           - not a translation the data supports
 * review              - valid for another sense in a context-specific exercise: neither right nor wrong, not counted
 */
export type Verdict = 'correct' | 'correct_alternative' | 'almost' | 'near_miss' | 'incorrect' | 'review';
export type Reason = 'exact' | 'grammatical_variant' | 'other_sense' | 'alternative' | 'typo' | 'other_context';

export interface MeaningExample { text: string; translation?: Record<string, string> }
export interface SenseData { pos: string; en: string[]; sv?: string[]; /** indexes into the entry's examples and/or examples written out on the sense */ examples?: unknown[] }
export interface MeaningEntry {
  /** target language of the word (zh, ja, fr, sv, es, it) */
  lang: string;
  lemma?: string;
  pos?: string | null;
  glosses: Partial<Record<TranslationLang, string[]>>;
  senses?: SenseData[] | null;
  /** extra accepted translations that are never displayed as the meaning */
  accept?: Partial<Record<TranslationLang, string[]>> | null;
}
export interface MeaningOptions {
  /** Is this a real word of the translation language? A slip never turns one word into another (hose is not house). */
  isWord?: (word: string, lang: TranslationLang) => boolean;
  context?: MeaningContext;
  /** contextual only: index into senses of the sense being taught */
  sense?: number;
}
export interface MeaningResult {
  verdict: Verdict;
  /** true when the answer is accepted (correct, correct_alternative, almost) */
  correct: boolean;
  /** false for 'review': the answer must not change accuracy, streaks or scheduling */
  counts: boolean;
  reason?: Reason;
  /** the candidate the answer matched (normalised) */
  matched?: string;
  /** the taught translations, for "Its most common translation is …" */
  taught: string[];
  /** near_miss: what differs */
  near?: NearMiss;
  /** a short example of the word, shown with an accepted alternative or a near miss */
  example?: MeaningExample;
}

interface Cand { text: string; reason: Reason }
const candidates = (list: string[] | undefined, tl: TranslationLang, base: Reason): Cand[] => glossCandidates(list ?? [], tl).map((text) => ({ text, reason: base }));

const verdictFor = (reason: Reason, context: MeaningContext): Verdict => {
  if (reason === 'exact' || reason === 'grammatical_variant') return 'correct';
  if (reason === 'typo') return 'almost';
  return context === 'contextual' ? 'review' : 'correct_alternative';
};
/** Edit distance where two neighbouring letters in the wrong order (hosue) are one slip. */
const slips = (a: string, b: string): number => {
  const i = [...a].findIndex((ch, k) => ch !== b[k]);
  return a.length === b.length && i >= 0 && a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2) ? 1 : levenshtein(a, b);
};
const inlineExample = (s: SenseData | undefined) => (s?.examples ?? []).find((e): e is MeaningExample => Boolean(e) && typeof e === 'object' && typeof (e as MeaningExample).text === 'string');

export function evaluateMeaning(answer: string, e: MeaningEntry, tl: TranslationLang, opts: MeaningOptions = {}): MeaningResult {
  const context = opts.context ?? 'isolated';
  const isolated = context === 'isolated';
  const langs: TranslationLang[] = tl === 'en' ? ['en'] : [tl, 'en'];
  const senses = e.senses ?? [];
  const sense = !isolated && opts.sense != null ? senses[opts.sense] : undefined;
  const pos = sense?.pos ?? e.pos;
  const taughtList = (l: TranslationLang) => (sense ? (l === 'en' ? sense.en : sense.sv) : e.glosses[l]) ?? [];
  const taught = (taughtList(tl).length ? taughtList(tl) : taughtList('en')).slice(0, 4);
  const example = inlineExample(sense) ?? senses.map(inlineExample).find(Boolean);

  const pools = langs.map((l) => ({
    l,
    a: normalizeAnswer(answer, l),
    primary: candidates(taughtList(l), l, 'exact'),
    // other meanings: the displayed translations when a sense is taught, every sense, and the extra accepted answers
    other: [
      ...(sense ? candidates(e.glosses[l], l, 'other_sense') : []),
      ...senses.filter((s) => s !== sense).flatMap((s) => candidates(l === 'en' ? s.en : s.sv, l, 'other_sense')),
      ...candidates(e.accept?.[l], l, 'alternative'),
    ],
  })).filter((p) => p.a);

  const accepted = (reason: Reason, matched: string, l: TranslationLang): MeaningResult => {
    const verdict = verdictFor(reason, context);
    const own = senses.find((s) => glossCandidates((l === 'en' ? s.en : s.sv) ?? [], l).includes(matched));
    const ex = inlineExample(own) ?? example;
    return { verdict, correct: verdict !== 'review', counts: verdict !== 'review', reason: verdict === 'review' ? 'other_context' : reason, matched, taught, ...(ex ? { example: ex } : {}) };
  };

  // 1. a translation the data supports, the taught meaning first
  for (const { l, a, primary, other } of pools) {
    const hit = primary.find((c) => c.text === a) ?? other.find((c) => c.text === a);
    if (hit) return accepted(hit.reason, hit.text, l);
  }
  // 2. another form of one: right when the target language does not make that distinction, otherwise a near miss
  let near: NearMiss | null = null;
  for (const { l, a, primary, other } of pools) {
    for (const c of isolated ? [...primary, ...other] : primary) {
      const kind = formDifference(a, c.text, pos, l);
      if (kind && formIsAccepted(kind, e.lang)) return accepted(c.reason === 'exact' ? 'grammatical_variant' : c.reason, c.text, l);
    }
    near ??= nearMiss(a, primary.map((c) => c.text), { lang: e.lang, lemma: e.lemma, pos }, l);
  }
  if (near) return { verdict: 'near_miss', correct: false, counts: true, matched: near.matched, taught, near, ...(example ? { example } : {}) };
  // 3. small slips, but never from one real word to another (he → she, hose → house, här → har)
  if (!pools.some(({ l, a }) => PRONOUN_CASE[l].some((set) => set.includes(a)) || opts.isWord?.(a, l))) {
    for (const { l, a, primary, other } of pools) for (const c of isolated ? [...primary, ...other] : primary) {
      const tol = c.text.length >= 8 ? 2 : c.text.length >= 4 ? 1 : 0;
      // missing dots over å, ä and ö are one slip, however many letters they are on
      if (stripDiacritics(a) === stripDiacritics(c.text) || (tol > 0 && slips(a, c.text) <= tol)) return accepted('typo', c.text, l);
    }
  }
  return { verdict: 'incorrect', correct: false, counts: true, taught };
}

// Answer grading by objective. Pure and deterministic; the server calls it, never the client.
//   meaning    - a valid gloss in the learner's translation language (or English), via matchGloss
//   recall     - the target word itself (Hanzi / kanji / lemma); pinyin or kana only when the exercise allows it
//   reading    - pinyin / kana for a given word (tones required unless the exercise says otherwise)
//   tones      - the exact tone of every syllable
//   characters - exactly the right character(s)
// A homophone is never accepted: comparison is always against the expected string, never against its pronunciation.
import { matchGloss, levenshtein } from './text.ts';
import type { TranslationLang } from './languages.ts';

/**
 * feedback (iteration 4): why an ACCEPTED answer was not an exact match, for the learner's information.
 *   accent   - right word, missing/wrong accent (only when the accent does not change the meaning)
 *   typo     - a minor spelling slip
 *   regional - a valid regional alternative (coche / carro / auto)
 *   form     - an inflected form or an answer with an article instead of the dictionary form
 * On a rejected answer `note` may still explain the near miss (e.g. 'accent' when the exercise requires accents).
 */
export type Feedback = 'accent' | 'typo' | 'regional' | 'form';
export interface CheckResult { correct: boolean; note?: 'typo' | 'accent' | 'tone_marks' | 'reading_only'; matched?: string; feedback?: Feedback; region?: string }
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
    if (m.verdict === 'correct') return { correct: true, matched: m.matched, note: m.typo ? 'typo' : undefined, ...(m.typo ? { feedback: 'typo' as const } : {}) };
  }
  return no;
}

export interface RecallTarget {
  lang: string; lemma: string; traditional?: string | null; forms?: string[]; reading?: string | null;
  /** accepted alternatives with an optional region label (e.g. from the entry's Wiktionary regional synonyms) */
  alternatives?: (string | { word: string; region?: string })[];
}
export interface RecallOptions {
  allowReading?: boolean; toneInsensitive?: boolean;
  /** spelling exercises: a missing/wrong accent is wrong (note 'accent'), and typos are not tolerated */
  accentMatters?: boolean;
  /** default true for Latin-script languages unless accentMatters */
  allowTypo?: boolean;
}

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
  return checkLatinRecall(a, t, opts);
}

// --- Latin-script recall (fr, sv, es, it) -------------------------------------------------------------------------------
const ARTICLES: Record<string, string[]> = {
  fr: ['le', 'la', 'les', "l'", 'un', 'une', 'des', 'du', 'de la'],
  es: ['el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas'],
  it: ['il', 'lo', 'la', 'i', 'gli', 'le', "l'", 'un', 'uno', 'una', "un'"],
  sv: ['en', 'ett', 'att'],
};
/**
 * Word pairs that differ only by an accent but mean different things: a missing accent here is a different word, not a
 * spelling slip (sí/si, él/el, té/te; è/e, là/la, dà/da; où/ou, à/a, sûr/sur).
 */
const ACCENT_PAIRS: Record<string, string[]> = {
  es: ['sí si', 'él el', 'tú tu', 'mí mi', 'té te', 'dé de', 'sé se', 'más mas', 'aún aun', 'qué que', 'cómo como', 'dónde donde', 'cuándo cuando', 'quién quien', 'cuál cual', 'cuánto cuanto', 'papá papa', 'mamá mama', 'está esta', 'esté este', 'éste este', 'ésta esta', 'sólo solo', 'inglés ingles', 'público publico', 'término termino', 'práctico practico', 'río rio', 'continúo continuo'],
  it: ['è e', 'là la', 'lì li', 'dà da', 'sì si', 'né ne', 'sé se', 'tè te', 'ché che', 'però pero', 'papà papa', 'perché perche', 'àncora ancora', 'principi principî'],
  fr: ['où ou', 'à a', 'là la', 'çà ca', 'dû du', 'sûr sur', 'mûr mur', 'dès des', 'tâche tache', 'pêcher pecher', 'côte cote', 'jeûne jeune', 'crû cru'],
  sv: [],
};
const pairSet = (lang: string) => new Set((ACCENT_PAIRS[lang] ?? []).flatMap((p) => { const [a, b] = p.split(' '); return [`${a}|${b}`, `${b}|${a}`]; }));
const PAIRS: Record<string, Set<string>> = {};
/**
 * Regional alternatives that are standard in part of the language area (Spain / Latin America; regional Italian).
 * Curated, well-documented pairs only; entries can add more through RecallTarget.alternatives (built from Wiktionary).
 */
export const REGIONAL: Record<string, { words: string[]; region: Record<string, string> }[]> = {
  es: [
    { words: ['coche', 'carro', 'auto'], region: { coche: 'España', carro: 'Latinoamérica', auto: 'Cono Sur' } },
    { words: ['ordenador', 'computadora', 'computador'], region: { ordenador: 'España', computadora: 'Latinoamérica', computador: 'Chile, Colombia' } },
    { words: ['móvil', 'celular'], region: { móvil: 'España', celular: 'Latinoamérica' } },
    { words: ['zumo', 'jugo'], region: { zumo: 'España', jugo: 'Latinoamérica' } },
    { words: ['patata', 'papa'], region: { patata: 'España', papa: 'Latinoamérica, Canarias' } },
    { words: ['gafas', 'anteojos', 'lentes'], region: { gafas: 'España', anteojos: 'Latinoamérica', lentes: 'Latinoamérica' } },
    { words: ['conducir', 'manejar'], region: { conducir: 'España', manejar: 'Latinoamérica' } },
    { words: ['piso', 'departamento', 'apartamento'], region: { piso: 'España', departamento: 'Latinoamérica', apartamento: 'general' } },
    { words: ['autobús', 'camión', 'colectivo', 'guagua'], region: { autobús: 'general', camión: 'México', colectivo: 'Argentina', guagua: 'Caribe, Canarias' } },
    { words: ['bolígrafo', 'lapicera', 'birome', 'pluma'], region: { bolígrafo: 'España', lapicera: 'Cono Sur', birome: 'Argentina', pluma: 'México' } },
    { words: ['melocotón', 'durazno'], region: { melocotón: 'España', durazno: 'Latinoamérica' } },
    { words: ['judía', 'frijol', 'poroto'], region: { judía: 'España', frijol: 'Latinoamérica', poroto: 'Cono Sur' } },
    { words: ['falda', 'pollera'], region: { falda: 'general', pollera: 'Cono Sur' } },
    { words: ['chaqueta', 'chamarra', 'campera'], region: { chaqueta: 'general', chamarra: 'México', campera: 'Cono Sur' } },
    { words: ['cacahuete', 'cacahuate', 'maní'], region: { cacahuete: 'España', cacahuate: 'México', maní: 'Sudamérica, Caribe' } },
    { words: ['aguacate', 'palta'], region: { aguacate: 'general', palta: 'Cono Sur, Perú' } },
    { words: ['billete', 'boleto'], region: { billete: 'España', boleto: 'Latinoamérica' } },
    { words: ['vale', 'okey'], region: { vale: 'España', okey: 'Latinoamérica' } },
    { words: ['enfadado', 'enojado'], region: { enfadado: 'España', enojado: 'Latinoamérica' } },
    { words: ['coger', 'tomar', 'agarrar'], region: { coger: 'España', tomar: 'general', agarrar: 'Latinoamérica' } },
    { words: ['nevera', 'refrigerador', 'heladera'], region: { nevera: 'España', refrigerador: 'Latinoamérica', heladera: 'Cono Sur' } },
    { words: ['camarero', 'mesero', 'mozo'], region: { camarero: 'España', mesero: 'México, Centroamérica', mozo: 'Cono Sur' } },
    { words: ['grifo', 'llave', 'canilla'], region: { grifo: 'España', llave: 'Latinoamérica', canilla: 'Cono Sur' } },
    { words: ['ascensor', 'elevador'], region: { ascensor: 'España, Cono Sur', elevador: 'México, Caribe' } },
    { words: ['niño', 'chico', 'pibe'], region: { niño: 'general', chico: 'general', pibe: 'Argentina' } },
  ],
  it: [
    { words: ['anguria', 'cocomero'], region: { anguria: 'Nord', cocomero: 'Centro' } },
    { words: ['ragazzo', 'giovanotto'], region: { ragazzo: 'generale', giovanotto: 'generale' } },
    { words: ['salvadanaio', 'porcellino'], region: { salvadanaio: 'generale', porcellino: 'generale' } },
    { words: ['grembiule', 'zinale'], region: { grembiule: 'generale', zinale: 'Nord' } },
    { words: ['stampella', 'gruccia', 'ometto'], region: { stampella: 'generale', gruccia: 'Toscana', ometto: 'Nord' } },
    { words: ['marinare', 'bigiare', 'salare'], region: { marinare: 'generale', bigiare: 'Lombardia', salare: 'Roma' } },
  ],
};
/** Language-aware normalisation: NFC, lower case, typographic apostrophes, inverted/regular punctuation, spaces. */
export function normalizeTarget(raw: string): string {
  return raw.normalize('NFC').toLowerCase().replace(/[’`´]/g, "'").replace(/[¿¡?!.,;:"«»“”()]/g, ' ').replace(/\s+/g, ' ').trim();
}
function stripArticle(lang: string, s: string, lemma: string): string {
  for (const a of ARTICLES[lang] ?? []) {
    if (lemma.startsWith(a.endsWith("'") ? a : a + ' ')) continue;
    if (a.endsWith("'") ? s.startsWith(a) && s.length > a.length : s.startsWith(a + ' ')) return s.slice(a.length).trim();
  }
  return s;
}
/** ñ is a letter of its own in Spanish (año ≠ ano), so it survives accent folding. */
const fold = (lang: string, s: string) => (lang === 'es' ? s.replace(/ñ/g, '\u0000') : s).normalize('NFKD').replace(/\p{M}+/gu, '').replace(/\u0000/g, 'ñ').normalize('NFC');
/** true when the two spellings are a known accent minimal pair, or differ only in an accent on the final vowel and the
 *  unaccented spelling is itself a known word (`known`, e.g. the entry's forms: habló/hablo, parlò/parlo, aimé/aime).
 *  café/cafe and città/citta are plain spelling slips. */
export function accentChangesMeaning(lang: string, given: string, expected: string, known?: ReadonlySet<string>): boolean {
  if (given === expected) return false;
  PAIRS[lang] ??= pairSet(lang);
  if (PAIRS[lang].has(`${given}|${expected}`)) return true;
  const last = (x: string) => x.slice(-1);
  if (known?.has(given) && ['es', 'it', 'fr'].includes(lang) && given.length > 2 && given.slice(0, -1) === expected.slice(0, -1) && fold(lang, last(given)) === fold(lang, last(expected)) && last(given) !== last(expected)) return true;
  return false;
}

function checkLatinRecall(a: string, t: RecallTarget, opts: RecallOptions): CheckResult {
  const lang = t.lang;
  const lemma = normalizeTarget(t.lemma);
  const forms = [...new Set((t.forms ?? []).map(normalizeTarget).filter(Boolean))].filter((f) => f !== lemma);
  const given0 = normalizeTarget(a);
  if (!given0) return no;
  const given = stripArticle(lang, given0, lemma);
  const article = given !== given0;
  // 1. exact
  if (given === lemma) return { correct: true, matched: lemma, ...(article ? {} : {}) };
  if (forms.includes(given)) return { correct: true, matched: given, feedback: 'form' };
  // 2. regional alternatives
  const alts = new Map<string, string | undefined>();
  for (const x of t.alternatives ?? []) { if (typeof x === 'string') alts.set(normalizeTarget(x), undefined); else alts.set(normalizeTarget(x.word), x.region); }
  for (const g of REGIONAL[lang] ?? []) if (g.words.includes(lemma)) for (const w of g.words) if (w !== lemma && !alts.has(w)) alts.set(w, g.region[w]);
  if (alts.has(given)) return { correct: true, matched: given, feedback: 'regional', ...(alts.get(given) ? { region: alts.get(given) } : {}) };
  // 3. accents
  const cands = [lemma, ...forms];
  const fg = fold(lang, given);
  const accentHit = cands.find((c) => fold(lang, c) === fg);
  if (accentHit) {
    if (opts.accentMatters || accentChangesMeaning(lang, given, accentHit, new Set(cands))) return { correct: false, note: 'accent', matched: accentHit };
    return { correct: true, note: 'accent', feedback: 'accent', matched: accentHit };
  }
  // 4. minor typos (never in spelling exercises, never into another known form or a meaning-changing accent pair)
  const allowTypo = opts.allowTypo ?? !opts.accentMatters;
  if (allowTypo) {
    for (const c of cands) {
      const fc = fold(lang, c);
      const tol = fc.length >= 8 ? 2 : fc.length >= 5 ? 1 : 0;
      if (tol > 0 && levenshtein(fg, fc) <= tol && !(lang === 'es' && fg.replace(/ñ/g, 'n') === fc.replace(/ñ/g, 'n') && fg !== fc && fc.length < 5)) return { correct: true, note: 'typo', feedback: 'typo', matched: c };
    }
  }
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

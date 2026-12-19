// Structured grammar for vocabulary entries (iteration 4 contract, docs/ITERATION4_CONTRACTS.md §2).
// `vocabulary.grammar` holds two JSON dialects:
//  - legacy (fr/sv, built before iteration 4): { gender: 'm'|'f'|'m/f', article: 'le', plural, feminine, femininePlural,
//    conjugation: { 'présent': 'je suis, tu es, …' }, auxiliary } and Swedish { enEtt, indefinite, definite, plural, … };
//  - normalised (es/it and later): already in the GrammarInfo shape below.
// getGrammar() turns either into GrammarInfo. Consumers must only rely on fields that are present.
import type { LangCode } from './languages.ts';

export type Gender = 'm' | 'f' | 'n' | 'c' | 'mf';
export interface TenseLabel { en: string; sv: string; native?: string }

export interface GrammarInfo {
  gender?: Gender;
  /** singular definite / indefinite article; defPlural where the language marks it (los/las, i/gli/le, les) */
  article?: { def?: string; indef?: string; defPlural?: string };
  plural?: string;
  adj?: { ms: string; fs: string; mp: string; fp: string };
  verb?: {
    reflexive?: boolean;
    auxiliary?: string;
    irregular?: boolean;
    /** tense id -> 6 forms: 1sg 2sg 3sg 1pl 2pl 3pl (without subject pronoun; compound tenses include the auxiliary) */
    tenses?: Record<string, string[]>;
    tenseLabels?: Record<string, TenseLabel>;
    pronouns?: string[];
    participle?: string;
    gerund?: string;
  };
  sv?: { article?: 'en' | 'ett'; definite?: string; plural?: string; definitePlural?: string };
  /** Swedish verb principal parts / adjective forms (no person agreement), e.g. { present: 'har', past: 'hade' } */
  principal?: Record<string, string>;
}

/** Subject pronouns in the order of the 6 forms. */
export const PRONOUNS: Partial<Record<LangCode, string[]>> = {
  fr: ['je', 'tu', 'il/elle', 'nous', 'vous', 'ils/elles'],
  es: ['yo', 'tú', 'él/ella/usted', 'nosotros', 'vosotros', 'ellos/ellas/ustedes'],
  it: ['io', 'tu', 'lui/lei', 'noi', 'voi', 'loro'],
};

const L = (en: string, sv: string, native?: string): TenseLabel => (native ? { en, sv, native } : { en, sv });
/** Tense ids per language, in teaching order, with labels. */
export const TENSES: Partial<Record<LangCode, Record<string, TenseLabel>>> = {
  fr: { present: L('Present', 'Presens', 'présent'), perfect: L('Passé composé', 'Passé composé', 'passé composé'), imperfect: L('Imperfect', 'Imperfekt', 'imparfait'), future: L('Future', 'Futurum', 'futur simple') },
  es: { present: L('Present', 'Presens', 'presente'), preterite: L('Preterite', 'Preteritum', 'pretérito indefinido'), imperfect: L('Imperfect', 'Imperfekt', 'pretérito imperfecto'), future: L('Future', 'Futurum', 'futuro simple') },
  it: { present: L('Present', 'Presens', 'presente'), perfect: L('Passato prossimo', 'Passato prossimo', 'passato prossimo'), imperfect: L('Imperfect', 'Imperfekt', 'imperfetto'), future: L('Future', 'Futurum', 'futuro semplice') },
};

const FR_LEGACY_TENSE: Record<string, string> = { 'présent': 'present', 'passé composé': 'perfect', 'imparfait': 'imperfect', 'futur': 'future' };
const FR_PRONOUN = /^(je |j'|j’|tu |il |elle |on |nous |vous |ils |elles )/i;
const INDEF: Partial<Record<LangCode, Partial<Record<Gender, string>>>> = {
  fr: { m: 'un', f: 'une', mf: 'un/une' },
};

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const str = (x: unknown): string | undefined => (typeof x === 'string' && x.trim() ? x.trim() : undefined);

function parseGender(x: unknown): Gender | undefined {
  const s = str(x);
  if (!s) return undefined;
  if (s === 'm' || s === 'f' || s === 'n' || s === 'c' || s === 'mf') return s;
  if (s === 'm/f' || s === 'f/m' || s === 'm-f' || s === 'mf') return 'mf';
  return undefined;
}

function sixForms(x: unknown, stripPronoun: RegExp | null): string[] | undefined {
  let arr: string[] | undefined;
  if (Array.isArray(x)) arr = x.map((v) => String(v ?? '').trim());
  else if (typeof x === 'string') arr = x.split(/\s*,\s*/);
  if (!arr || arr.length !== 6) return undefined;
  if (stripPronoun) arr = arr.map((f) => f.replace(stripPronoun, '').trim());
  return arr.every(Boolean) ? arr : undefined;
}

/**
 * Normalise any stored grammar JSON into GrammarInfo. Never throws; unknown input gives {}.
 * `lemma` (optional) completes legacy French adjective tables, which do not store the masculine singular.
 */
export function getGrammar(lang: LangCode, pos: string, grammar: unknown, lemma?: string): GrammarInfo {
  let g: unknown = grammar;
  if (typeof g === 'string') { try { g = JSON.parse(g); } catch { return {}; } }
  if (!isObj(g)) return {};
  const out: GrammarInfo = {};

  // --- gender + articles
  const gender = parseGender(g.gender) ?? (lang === 'sv' && (g.enEtt === 'en' || g.enEtt === 'ett') ? (g.enEtt === 'en' ? 'c' : 'n') : undefined);
  if (gender && (pos === 'noun' || lang !== 'sv')) out.gender = gender;
  if (isObj(g.article)) {
    const a = { def: str(g.article.def), indef: str(g.article.indef), defPlural: str(g.article.defPlural) };
    if (a.def || a.indef) out.article = Object.fromEntries(Object.entries(a).filter(([, v]) => v)) as GrammarInfo['article'];
  } else if (str(g.article)) {
    const def = str(g.article)!;
    const indef = gender ? INDEF[lang]?.[gender] : undefined;
    out.article = { def, ...(indef ? { indef } : {}), ...(lang === 'fr' && pos === 'noun' ? { defPlural: 'les' } : {}) };
  }
  if (lang === 'sv' && pos === 'noun' && (g.enEtt === 'en' || g.enEtt === 'ett')) out.article = { indef: g.enEtt };

  // --- plural (nouns)
  if (pos === 'noun' && str(g.plural)) out.plural = str(g.plural);

  // --- adjective agreement
  if (isObj(g.adj)) {
    const a = g.adj;
    if (str(a.ms) && str(a.fs) && str(a.mp) && str(a.fp)) out.adj = { ms: str(a.ms)!, fs: str(a.fs)!, mp: str(a.mp)!, fp: str(a.fp)! };
  } else if (pos === 'adjective' && lang !== 'sv' && isObj(g) && (str(g.plural) || str(g.feminine))) {
    // legacy fr: { feminine, plural, femininePlural }; lemma (ms) is not stored in grammar
    const ms = str(g.masculine) ?? str(lemma), fs = str(g.feminine) ?? ms, mp = str(g.plural), fp = str(g.femininePlural);
    if (ms && fs && mp && fp) out.adj = { ms, fs, mp, fp };
  }

  // --- verbs
  const labels = TENSES[lang];
  if (isObj(g.verb)) {
    const v = g.verb;
    const tenses: Record<string, string[]> = {};
    if (isObj(v.tenses)) for (const [k, f] of Object.entries(v.tenses)) { const s = sixForms(f, null); if (s) tenses[k] = s; }
    out.verb = {
      ...(typeof v.reflexive === 'boolean' ? { reflexive: v.reflexive } : {}),
      ...(str(v.auxiliary) ? { auxiliary: str(v.auxiliary) } : {}),
      ...(typeof v.irregular === 'boolean' ? { irregular: v.irregular } : {}),
      ...(Object.keys(tenses).length ? { tenses } : {}),
      ...(str(v.participle) ? { participle: str(v.participle) } : {}),
      ...(str(v.gerund) ? { gerund: str(v.gerund) } : {}),
    };
  } else if (pos === 'verb' && (isObj(g.conjugation) || str(g.auxiliary))) {
    const tenses: Record<string, string[]> = {};
    let participle: string | undefined;
    if (isObj(g.conjugation)) for (const [k, f] of Object.entries(g.conjugation)) {
      if (k === 'participe passé') { participle = str(f); continue; }
      const id = FR_LEGACY_TENSE[k];
      const s = id ? sixForms(f, FR_PRONOUN) : undefined;
      if (id && s) tenses[id] = s;
    }
    out.verb = {
      ...(str(g.auxiliary) ? { auxiliary: str(g.auxiliary) } : {}),
      ...(Object.keys(tenses).length ? { tenses } : {}),
      ...(participle ? { participle } : {}),
    };
  }
  if (out.verb) {
    if (out.verb.tenses && labels) {
      out.verb.tenseLabels = Object.fromEntries(Object.keys(out.verb.tenses).map((k) => [k, labels[k] ?? { en: k, sv: k }]));
      const pr = PRONOUNS[lang];
      if (pr) out.verb.pronouns = pr;
    }
    if (!Object.keys(out.verb).length) delete out.verb;
  }

  // --- Swedish
  if (lang === 'sv') {
    if (pos === 'noun') {
      const sv: NonNullable<GrammarInfo['sv']> = {};
      if (g.enEtt === 'en' || g.enEtt === 'ett') sv.article = g.enEtt;
      if (str(g.definite)) sv.definite = str(g.definite);
      if (str(g.plural)) sv.plural = str(g.plural);
      if (str(g.definitePlural)) sv.definitePlural = str(g.definitePlural);
      if (Object.keys(sv).length) out.sv = sv;
    } else if (isObj(g.sv)) out.sv = g.sv as GrammarInfo['sv'];
    const keys = pos === 'verb' ? ['infinitive', 'present', 'past', 'supine', 'imperative'] : pos === 'adjective' ? ['neuter', 'plural', 'comparative', 'superlative'] : [];
    const principal = Object.fromEntries(keys.map((k) => [k, str(g[k])]).filter(([, v]) => v)) as Record<string, string>;
    if (Object.keys(principal).length) out.principal = principal;
  }
  return out;
}

/** "je" + "ai" -> "j'ai"; other languages: pronoun + space + form. First pronoun alternative only ("il/elle" -> "il"). */
export function withPronoun(lang: LangCode, pronoun: string, form: string): string {
  const p = pronoun.split('/')[0];
  if (lang === 'fr' && p === 'je' && /^[aeiouyàâäéèêëîïôöùûüœh]/i.test(form) && !/^h(a|u|é)(is|it|ïr|rl|ros)/i.test(form)) return `j'${form}`;
  return `${p} ${form}`;
}

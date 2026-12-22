// Answers that are close but not right: "mine" for mon (my), "eats" for manger (to eat), "quick" for vite (quickly).
// They are not accepted; the learner gets a short explanation of the difference instead of a plain "wrong".
// Deterministic rules plus small closed lists. No AI, no I/O. Both sides are already normalised (shared/text.ts).
import type { TranslationLang } from './languages.ts';

export type NearMissKind = 'possessive' | 'pronoun_case' | 'number' | 'definite' | 'verb_form' | 'adverb' | 'agreement' | 'gender' | 'article';
export interface NearMissExample { text: string; translation: { en: string; sv: string } }
export interface NearMiss { kind: NearMissKind; /** the translation it is close to */ matched: string; /** how the target language says what was answered */ other?: string; examples?: NearMissExample[] }
export interface NearMissWord { lang: string; lemma?: string; pos?: string | null }

type Pairs = readonly (readonly string[])[];
const pairOf = (pairs: Pairs, a: string, c: string) => a !== c && pairs.some((p) => p.includes(a) && p.includes(c));

export const PRONOUN_CASE: Record<TranslationLang, string[][]> = {
  en: [['i', 'me'], ['he', 'him'], ['she', 'her'], ['we', 'us'], ['they', 'them'], ['who', 'whom']],
  sv: [['jag', 'mig'], ['du', 'dig'], ['han', 'honom'], ['hon', 'henne'], ['hen', 'henom'], ['vi', 'oss'], ['ni', 'er'], ['de', 'dem', 'dom']],
};
const POSSESSIVE_EN: Pairs = [['my', 'mine'], ['your', 'yours'], ['her', 'hers'], ['our', 'ours'], ['their', 'theirs']];
const GENDER: Record<TranslationLang, Pairs> = {
  en: [['he', 'she'], ['him', 'her'], ['his', 'her'], ['his', 'hers'], ['son', 'daughter'], ['brother', 'sister'], ['father', 'mother'], ['dad', 'mom'], ['uncle', 'aunt'], ['husband', 'wife'], ['boy', 'girl'], ['man', 'woman'],
    ['king', 'queen'], ['boyfriend', 'girlfriend'], ['grandfather', 'grandmother'], ['nephew', 'niece'], ['actor', 'actress'], ['waiter', 'waitress'], ['prince', 'princess'], ['male', 'female']],
  sv: [['han', 'hon'], ['honom', 'henne'], ['hans', 'hennes'], ['son', 'dotter'], ['bror', 'syster'], ['broder', 'syster'], ['pappa', 'mamma'], ['far', 'mor'], ['pojke', 'flicka'], ['kille', 'tjej'], ['man', 'kvinna'], ['make', 'maka'],
    ['kung', 'drottning'], ['pojkvän', 'flickvän'], ['farfar', 'farmor'], ['morfar', 'mormor'], ['manlig', 'kvinnlig'], ['prins', 'prinsessa']],
};
const NUMBER: Record<TranslationLang, Pairs> = {
  en: [['this', 'these'], ['that', 'those'], ['man', 'men'], ['woman', 'women'], ['child', 'children'], ['foot', 'feet'], ['tooth', 'teeth'], ['person', 'persons'], ['mouse', 'mice'], ['wife', 'wives'], ['life', 'lives'], ['knife', 'knives'], ['leaf', 'leaves'], ['half', 'halves']],
  sv: [['bok', 'böcker'], ['man', 'män'], ['hand', 'händer'], ['stad', 'städer'], ['natt', 'nätter'], ['fot', 'fötter'], ['tand', 'tänder'], ['son', 'söner'], ['dotter', 'döttrar'], ['bror', 'bröder'], ['mor', 'mödrar'], ['far', 'fäder'], ['land', 'länder'], ['öga', 'ögon'], ['öra', 'öron'], ['min', 'mina'], ['mitt', 'mina'], ['din', 'dina'], ['ditt', 'dina'], ['sin', 'sina'], ['vår', 'våra'], ['er', 'era'], ['all', 'alla'], ['annan', 'andra']],
};
const ARTICLES: Record<TranslationLang, string[]> = { en: ['a', 'an', 'the'], sv: ['en', 'ett', 'den', 'det', 'de'] };
const ADVERB_EN: Pairs = [['good', 'well']];
const VERB_IRR_EN = `be am is are was were been being|have has had having|do does did done doing|go goes went gone|see saw seen|say said|get got gotten|make made|know knew known|think thought|take took taken|come came|give gave given|find found|tell told|feel felt|leave left|bring brought|buy bought|begin began begun|keep kept|hold held|write wrote written|stand stood|hear heard|let lets|mean meant|meet met|run ran|pay paid|sit sat|speak spoke spoken|lie lay lied lain|lead led|read reads|grow grew grown|lose lost|fall fell fallen|send sent|build built|understand understood|draw drew drawn|break broke broken|spend spent|cut cuts|rise rose risen|drive drove driven|wear wore worn|choose chose chosen|eat ate eaten|drink drank drunk|sleep slept|sing sang sung|swim swam swum|teach taught|catch caught|fly flew flown|forget forgot forgotten|win won|sell sold|throw threw thrown|show shown|can could|die dies died dying`;
const VERB_IRR_SV = `vara är var varit|ha har hade haft|gå går gick gått|göra gör gjorde gjort|se ser såg sett|säga säger sa sade sagt|veta vet visste vetat|komma kommer kom kommit|få får fick fått|ta tar tog tagit|ge ger gav gett|kunna kan kunde kunnat|vilja vill ville velat|äta äter åt ätit|dricka dricker drack druckit|sova sover sov sovit|skriva skriver skrev skrivit|springa springer sprang sprungit|bli blir blev blivit|stå står stod stått|ligga ligger låg legat|sitta sitter satt suttit|förstå förstår förstod förstått|dö dör dog dött|finna finner fann funnit|finnas finns fanns funnits|hålla håller höll hållit|dra drar drog dragit|låta låter lät låtit|bära bär bar burit|falla faller föll fallit|vinna vinner vann vunnit|sjunga sjunger sjöng sjungit|flyga flyger flög flugit|gråta gråter grät gråtit|välja väljer valde valt|sätta sätter satte satt|lägga lägger lade lagt|sälja säljer sålde sålt|bo bor bodde bott|tro tror trodde trott|göra gör`;
const table = (s: string) => new Map(s.split('|').map((l) => { const [b, ...f] = l.split(' '); return [b, new Set(f)] as const; }));
const IRR: Record<TranslationLang, Map<string, Set<string>>> = { en: table(VERB_IRR_EN), sv: table(VERB_IRR_SV) };

const pluralEn = (w: string) => (/(s|x|z|ch|sh)$/.test(w) ? w + 'es' : /[^aeiou]y$/.test(w) ? w.slice(0, -1) + 'ies' : w + 's');

function isVerbForm(a: string, c: string, tl: TranslationLang): boolean {
  // "go out" / "goes out": the rest must match, the first word is the verb
  const [av, ...ar] = a.split(' '), [cv, ...cr] = c.split(' ');
  if (av === cv || ar.join(' ') !== cr.join(' ')) return false;
  if (IRR[tl].get(cv)?.has(av)) return true;
  if (tl === 'en') {
    const e = cv.replace(/e$/, ''), dbl = /[^aeiou][aeiou][bdgmnprt]$/.test(cv) ? cv + cv.at(-1) : cv;
    return [pluralEn(cv), cv + 'ed', cv + 'd', cv.replace(/y$/, 'ied'), cv + 'ing', e + 'ing', dbl + 'ing', dbl + 'ed'].includes(av);
  }
  const stem = cv.replace(/a$/, '');
  return stem.length >= 2 && stem !== cv && av.startsWith(stem) && ['r', 'ar', 'er', 'ade', 'de', 'te', 'at', 't', 'it', 'ande', 'ar', ''].includes(av.slice(stem.length));
}

/** Is `a` another grammatical form of the translation `c`? The kind of difference, or null. */
export function formDifference(a: string, c: string, pos: string | null | undefined, tl: TranslationLang): NearMissKind | null {
  if (!a || a === c) return null;
  if (tl === 'en' && pairOf(POSSESSIVE_EN, a, c)) return 'possessive';
  if (pairOf(PRONOUN_CASE[tl], a, c)) return 'pronoun_case';
  if (pairOf(NUMBER[tl], a, c)) return 'number';
  if (ARTICLES[tl].includes(a) && ARTICLES[tl].includes(c)) return 'article';
  if (pos === 'verb') return isVerbForm(a, c, tl) ? 'verb_form' : null;
  if (pos === 'noun') {
    if (tl === 'en') return c.length > 2 && a.length > 2 && (pluralEn(c) === a || pluralEn(a) === c) ? 'number' : null;
    const tail = a.startsWith(c) && c.length >= 2 ? a.slice(c.length) : /[ae]$/.test(c) && a.startsWith(c.slice(0, -1)) ? '-' + a.slice(c.length - 1) : null;
    if (tail && ['en', 'et', 'n', 't'].includes(tail)) return 'definite';
    if (tail && ['ar', 'er', 'or', 'arna', 'erna', 'orna', 'na', '-or', '-ar', '-orna', '-arna'].includes(tail)) return 'number';
    return null;
  }
  if (pos === 'adverb' || pos === 'adjective') {
    if (tl === 'en') return pairOf(ADVERB_EN, a, c) || [a + 'ly', a.replace(/y$/, 'ily'), a.replace(/le$/, 'ly')].includes(c) || [c + 'ly', c.replace(/y$/, 'ily'), c.replace(/le$/, 'ly')].includes(a) ? 'adverb' : null;
    if (pos === 'adverb') return c === a + 't' || c === a + 'a' ? 'adverb' : null;
    return c.length >= 3 && (a === c + 't' || a === c + 'a' || a === c + 'tt' || a === c.replace(/d$/, 'tt')) ? 'agreement' : null;
  }
  return null;
}

// The two kinds of possessive ("my book" / "it is mine") are different words in French and Spanish. Elsewhere one word
// covers both (Swedish min, Italian mio, 我的), so there both translations are simply right.
const possessive = (text: string, en: string, sv: string, text2: string, en2: string, sv2: string): NearMissExample[] => [{ text, translation: { en, sv } }, { text: text2, translation: { en: en2, sv: sv2 } }];
const POSSESSIVES: Record<string, Record<string, { other: string; examples: NearMissExample[] }>> = {
  fr: {
    mon: { other: 'le mien, la mienne', examples: possessive('Mon livre', 'My book', 'Min bok', 'Le livre est à moi.', 'The book is mine.', 'Boken är min.') },
    mes: { other: 'les miens, les miennes', examples: possessive('Mes livres', 'My books', 'Mina böcker', 'Les livres sont à moi.', 'The books are mine.', 'Böckerna är mina.') },
    ton: { other: 'le tien, la tienne', examples: possessive('Ton livre', 'Your book', 'Din bok', 'Le livre est à toi.', 'The book is yours.', 'Boken är din.') },
    son: { other: 'le sien, la sienne', examples: possessive('Son livre', 'His book / her book', 'Hans bok / hennes bok', 'Le livre est à elle.', 'The book is hers.', 'Boken är hennes.') },
    ses: { other: 'les siens, les siennes', examples: possessive('Ses livres', 'His books / her books', 'Hans böcker / hennes böcker', 'Les livres sont à elle.', 'The books are hers.', 'Böckerna är hennes.') },
    notre: { other: 'le nôtre, la nôtre', examples: possessive('Notre maison', 'Our house', 'Vårt hus', 'La maison est à nous.', 'The house is ours.', 'Huset är vårt.') },
    votre: { other: 'le vôtre, la vôtre', examples: possessive('Votre maison', 'Your house', 'Ert hus', 'La maison est à vous.', 'The house is yours.', 'Huset är ert.') },
    leur: { other: 'le leur, la leur', examples: possessive('Leur maison', 'Their house', 'Deras hus', 'La maison est à eux.', 'The house is theirs.', 'Huset är deras.') },
  },
  es: {
    mi: { other: 'mío, mía', examples: possessive('Mi libro', 'My book', 'Min bok', 'El libro es mío.', 'The book is mine.', 'Boken är min.') },
    tu: { other: 'tuyo, tuya', examples: possessive('Tu libro', 'Your book', 'Din bok', 'El libro es tuyo.', 'The book is yours.', 'Boken är din.') },
    su: { other: 'suyo, suya', examples: possessive('Su libro', 'His book / her book', 'Hans bok / hennes bok', 'El libro es suyo.', 'The book is hers.', 'Boken är hennes.') },
    sus: { other: 'suyos, suyas', examples: possessive('Sus libros', 'His books / her books', 'Hans böcker / hennes böcker', 'Los libros son suyos.', 'The books are hers.', 'Böckerna är hennes.') },
  },
};
/** Languages with separate words for "my" and "mine". */
export const splitsPossessives = (lang: string) => lang in POSSESSIVES;
/** Languages whose words do not change for number, case or tense: "houses" and "house" are equally good for 房子. */
export const UNINFLECTED = new Set(['zh', 'ja']);

/** Forms that are simply right for this language, because it does not make the distinction the translation language makes. */
export function formIsAccepted(kind: NearMissKind, lang: string): boolean {
  if (kind === 'possessive') return !splitsPossessives(lang);
  if (kind === 'verb_form') return lang === 'zh';
  if (kind === 'gender') return false;
  return UNINFLECTED.has(lang) && kind !== 'adverb';
}

export function nearMiss(a: string, translations: readonly string[], w: NearMissWord, tl: TranslationLang): NearMiss | null {
  for (const c of translations) {
    const kind = formDifference(a, c, w.pos, tl);
    if (kind) {
      const p = kind === 'possessive' ? POSSESSIVES[w.lang]?.[(w.lemma ?? '').toLowerCase()] : undefined;
      return { kind, matched: c, ...(p ? { other: p.other, examples: p.examples } : {}) };
    }
  }
  for (const c of translations) if (pairOf(GENDER[tl], a, c)) return { kind: 'gender', matched: c };
  return null;
}

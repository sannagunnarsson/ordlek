import { beforeAll, describe, expect, it } from 'vitest';
import { LANG_CODES, type LangCode } from '../../shared/languages.ts';
import { fitsLevel, gradeSentence, type LevelLexicon } from '../../shared/difficulty.ts';
import { isMarked } from '../../shared/sentence-grammar.ts';
import { loadLexicon } from '../../scripts/vocab/levels.ts';
import { bankFor, resetSentenceCatalog, type CatalogSentence } from '../../server/services/sentence-catalog.ts';
import { newWords } from '../../server/services/solo.ts';

const lex = {} as Record<LangCode, LevelLexicon>;
beforeAll(() => { resetSentenceCatalog(); for (const l of LANG_CODES) lex[l] = loadLexicon(l); });
const grade = (l: LangCode, text: string, en = '') => ({ ...gradeSentence(lex[l], text), marked: isMarked(l, text, [en]) ? 1 : 0 });

describe('the reported sentences', () => {
  it.each(['Je ne supporte pas une telle horrible sueur.', "J'ai un pote qui bosse là-bas.", 'Ceux qui savent lire ont un net avantage.'])('"%s" is not for A1 or A2', (text) => {
    const s = bankFor('fr').find((x) => x.text === text)!;
    expect(s).toBeTruthy();
    expect(fitsLevel('fr', 0, s.grade)).toBe(false);
    expect(fitsLevel('fr', 1, s.grade)).toBe(false);
  });
});

describe('grammar above the level, although every word is common', () => {
  it.each<[LangCode, string]>([
    ['fr', 'Je savais que tu viendrais.'], ['fr', "J'aurais pu dire non."], ['fr', "C'est ce que j'ai entendu."], ['fr', 'Vous pouvez en choisir un.'],
    ['es', 'Deberías haber tenido más cuidado.'], ['es', 'No me dejes solo.'], ['es', 'Lo compré la semana pasada.'],
    ['it', 'Cosa vuoi che io faccia?'], ['it', 'Io andrò per primo.'], ['it', 'Uno di noi potrebbe vincere.'],
    ['sv', 'Du skulle ha sett filmen.'], ['sv', 'Jag köpte en bok.'], ['zh', '我比你小四个月。'], ['zh', '你去看过医生了吗？'], ['ja', '早く家に帰りなさい。'], ['ja', '友達なら少しいるよ。'],
  ])('%s: "%s" does not fit the first level', (l, text) => expect(fitsLevel(l, 0, grade(l, text))).toBe(false));

  it.each<[LangCode, string]>([
    ['fr', "J'ai une question."], ['fr', 'Je parle avec qui ?'], ['fr', "Qu'est-ce que tu fais ?"], ['fr', 'Quelle heure est-il ?'], ['fr', 'Je voudrais un café.'], ['fr', 'Je suis fatigué.'],
    ['es', 'Tengo mucha sed.'], ['es', 'Tengo aquí una lista.'], ['es', '¿Dónde está el baño?'], ['it', 'Non voglio andare a scuola.'], ['it', 'Mangio con i miei amici.'], ['it', 'Vorrei un caffè.'],
    ['sv', 'Jag är trött.'], ['zh', '你叫什么名字？'], ['ja', 'コーヒーが飲みたいです。'], ['ja', '弟は病院で生まれました。'],
  ])('%s: "%s" fits the first level', (l, text) => { const g = grade(l, text); expect(fitsLevel(l, 0, g), JSON.stringify(g)).toBe(true); });
});

it('slang, idioms and heavy themes stay out of the beginner levels and return at B2', () => {
  expect(isMarked('fr', 'Mon pote est là.')).toBe(true);
  expect(isMarked('zh', '他是我的菜!')).toBe(true);
  expect(isMarked('it', 'Sami ha sparato per primo.', ['Sami shot first.'])).toBe(true);
  expect(isMarked('fr', "Je suis à court d'argent.")).toBe(true);
  expect(isMarked('sv', 'Jag dricker kaffe.', ['I drink coffee.'])).toBe(false);
  const g = { lv: 0, unknown: 0, len: 3, clauses: 0, gram: 0, marked: 1 };
  expect([0, 1, 2, 3].map((L) => fitsLevel('fr', L, g))).toEqual([false, false, false, true]);
});

describe('the shipped bank', () => {
  it.each(LANG_CODES)('%s: beginner sentences are short, unmarked, first-level grammar, and at least 30 are curated', (l) => {
    const fit = bankFor(l).filter((s) => fitsLevel(l, 0, s.grade));
    for (const s of fit) { expect(s.grade!.gram ?? 0).toBe(0); expect(s.grade!.marked ?? 0).toBe(0); expect(s.grade!.unknown).toBe(0); }
    expect(fit.filter((s) => s.source === 'ordlek').length).toBeGreaterThanOrEqual(30);
    expect(fit.filter((s) => newWords(s, new Set()) <= 1).length).toBeGreaterThanOrEqual(200); // two months of daily practice
  });
  it('counts new words once per written form, and known words not at all', () => {
    const s = { rare: ['lucha|luchar', 'puerta'] } as Pick<CatalogSentence, 'rare'>;
    expect(newWords(s, new Set())).toBe(2);
    expect(newWords(s, new Set(['luchar']))).toBe(1);
    expect(newWords(s, new Set(['luchar', 'puerta']))).toBe(0);
    expect(newWords({}, new Set())).toBe(0);
  });
});

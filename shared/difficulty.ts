// Sentence difficulty: a deterministic, explainable grade for a sentence against a level word list, and the rule that
// decides whether a sentence suits a learner's level. Pure functions, no I/O: sentences are graded at build time
// (scripts/vocab/grade-sentences.ts) and the grade is stored with each sentence; the server only applies `fitsLevel`.
//
// The grade is not a black-box score. It records what makes a sentence hard for a learner:
//   lv       the level of the hardest word in it (from the HSK / JLPT / CEFR-banded word lists the app already uses)
//   unknown  words that are in no level list (rare words, unsegmentable runs). Names and numbers are not counted.
//   len      length in characters (zh, ja) or words (other languages)
//   clauses  subordinate-clause markers and clause-separating punctuation: a rough grammar-complexity count
//   gram     the level of the hardest tense, mood or construction (shared/sentence-grammar.ts)
//   marked   1 for slang, idioms and heavy themes, which beginner levels never get
import type { LangCode } from './languages.ts';

import { grammarLevel } from './sentence-grammar.ts';

export interface Grade { lv: number; unknown: number; len: number; clauses: number; gram?: number; marked?: number }

/** Word list for grading: written form (lower-cased) → level index (0 = easiest level of the language). */
export interface LevelLexicon {
  lang: LangCode;
  forms: Map<string, number>;
  /** longest CJK form, for longest-match segmentation */
  maxLen: number;
  /** names that Tatoeba uses as placeholders (Tom, Mary, 汤姆): known, level 0 */
  names: Set<string>;
  /** written verb form → level of its tense or mood (verbFormLevels); optional */
  verbForms?: ReadonlyMap<string, number>;
}

// ---- grammar words ----------------------------------------------------------------------------------------------------
// Closed-class words a beginner meets from the first lesson. Frequency-ranked vocabulary lists leave most of them out,
// so without this list every French sentence would contain "unknown" words (de, la, je). Level 0 unless noted.
const GRAMMAR: Record<LangCode, string> = {
  fr: `le la les l un une des de d du au aux à et ou mais que qu qui ne n pas je j tu il elle on nous vous ils elles me m te t
       se s lui leur leurs y en ce c ça cet cette ces mon ma mes ton ta tes son sa ses notre nos votre vos moi toi eux
       par pour dans sur avec sans sous chez si comme quand où quoi est es suis sont sommes êtes a ai as ont avons avez
       très aussi bien non oui ici là voici voilà tout tous toute toutes quel quelle quels quelles deux trois quatre cinq
       six sept huit neuf dix cent
       | cela ceci chaque aucun aucune quelque quelques plusieurs jusqu jusque ni laquelle lequel lesquels plupart quelqu`,
  sv: `och i att det en ett som på är var för med till av inte om den de han hon jag du vi ni man sig sin sitt sina
       min mitt mina din ditt dina hans hennes vår vårt våra er ert era deras mig dig oss er dem honom henne vad vem
       hur när där här så men eller från än också mycket nu ja nej har hade ska skulle kan kunde vill ville blir
       vara varit bli alla någon något några ingen inget inga denna detta dessa vilken vilket vilka över under efter
       före utan mot hos vid ut upp in ner bort hem igen ta tar tog tagit ge ger gav gett gå går gick gått få får fick
       fått se ser såg sett gör gjorde gjort säger sa sade sagt kommer kom kommit sover sov äter åt dricker drack mår
       idag imorgon igår tillbaka klockan båda två tre fyra fem sex sju åtta nio tio hundra
       | ibland varken medan`,
  es: `el la los las lo un una unos unas de del al a en y o pero que qué quien quién no sí si yo tú tu tus él ella usted
       nosotros nosotras vosotros ellos ellas ustedes me te se nos os le les mi mis su sus nuestro nuestra nuestros
       nuestras mí ti por para con sin sobre entre hasta desde muy más menos también ya es soy eres son somos está estoy
       están hay como cuando cuándo donde dónde cuál cuáles cuánto cuánta cuántos cuántas este esta esto estos estas ese
       esa eso esos esas aquí allí buen buena bueno mío mía cada dos tres cuatro cinco seis siete ocho nueve diez cien
       | nadie alguien algún alguna alguno algunos algunas ningún ninguna ninguno cualquier hacia durante juntos ni tras ambos`,
  it: `il lo la i gli le l un uno una di del dello della dei degli delle a ad al allo alla ai agli alle da dal dallo
       dalla dai dagli dalle in nel nello nella nei negli nelle su sul sullo sulla sui sugli sulle con per tra fra e
       ed o ma che chi non sì io tu lui lei noi voi loro mi ti si ci vi ne me te se ce ve mio mia miei mie tuo tua
       tuoi tue suo sua suoi sue nostro nostra nostri nostre vostro vostra vostri vostre è sono sei siamo siete ho
       hai ha abbiamo avete hanno c qui lì molto più anche già come quando dove qual quale quel quello quella questo
       questa questi queste dov com cos buon grande troppo senza sotto dopo ogni due tre quattro cinque sei sette otto
       nove dieci cento dell all nell sull dall coll quell un' quest
       | nessuno qualche fuori stesso stessa quasi fino però tanto finché`,
  // Mandarin function words come from the HSK lists; Japanese particles and endings are handled below.
  zh: `的 了 吗 呢 吧 啊 个 们 和 也 都 很 不 没 是 在 有 这 那 这个 那个 里 上 下 过 着 得 地`,
  ja: `は が を に へ で と も の や か よ ね な から まで より って けど し だ です ます`,
};

/** The closed-class words of a language (every level). */
export const grammarWords = (lang: LangCode): string[] => GRAMMAR[lang].split(/[\s|]+/).filter(Boolean);

// Japanese inflection endings and particles that follow a word inside one written run (食べ|ました, 私|は). A kana run
// that splits completely into these is grammar, not an unknown word. Level index: 0 = N5, 1 = N4, 2 = N3.
const JA_ENDINGS: [string, number][] = [
  ...'ます ました ません ませんでした ましょう ましょうか ませんか です でした ですか ではありません じゃない じゃありません だ だった だろう でしょう ない なかった なくて た て で ている ています ていました ていません てください ください たい たいです たかった る れる う い く かった くない くて さ ん んだ んです の は が を に へ と も や か よ ね な から まで より って けど し ので のに'
    .split(' ').map((e) => [e, 0] as [string, number]),
  ...'ば れば たら たり ながら そう らしい よう ようだ みたい させる られる せる なければ なきゃ てしまう ちゃう ておく てみる てある'
    .split(' ').map((e) => [e, 1] as [string, number]),
];
const JA_END = new Map(JA_ENDINGS);
const JA_END_MAX = Math.max(...JA_ENDINGS.map(([e]) => [...e].length));

const CLAUSE: Record<LangCode, Set<string>> = {
  zh: new Set(['因为', '所以', '但是', '可是', '如果', '虽然', '而且', '然后', '还是', '或者', '不过', '要是', '只要', '即使', '尽管']),
  ja: new Set(['けど', 'けれど', 'けれども', 'ので', 'のに', 'ながら', 'たら', 'れば', 'ても', 'でも', 'から', 'し']),
  fr: new Set(['que', 'qui', 'quand', 'parce', 'lorsque', 'dont', 'puisque', 'quoique']),
  sv: new Set(['som', 'när', 'eftersom', 'medan', 'därför', 'fast', 'innan', 'trots', 'vilket']),
  es: new Set(['que', 'quien', 'cuando', 'porque', 'donde', 'aunque', 'mientras', 'cuyo', 'sino']),
  it: new Set(['che', 'chi', 'quando', 'perché', 'dove', 'sebbene', 'mentre', 'cui', 'poiché', 'benché']),
};
const CLAUSE_PUNCT = /[,，、;；:：]/gu;

export const DEFAULT_NAMES = ['tom', 'mary', 'john', 'ken', 'jim', 'bob', 'alice', 'jack', 'maria', 'marie', 'pierre', 'paul', 'anna', 'erik', 'lisa',
  'sami', 'ziri', 'fadil', 'layla', 'dan', 'linda', 'yanni', 'skura', 'toms', 'marys',
  '汤姆', '玛丽', '约翰', '杰克', '小明', '小红', '王', '李', '张', 'トム', 'メアリー', 'ジョン', 'ケン', '田中', '山田', '鈴木'];

const fold = (s: string) => s.normalize('NFKC').toLowerCase();
const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\u31f0-\u31ff々ー]/u;
const WORD = /[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*/gu;

/** Builds a lexicon from (form, level) pairs; the grammar words of the language are added at level 0. */
export function makeLexicon(lang: LangCode, entries: Iterable<[string, number]>, names: Iterable<string> = DEFAULT_NAMES): LevelLexicon {
  const forms = new Map<string, number>();
  const put = (f: string, lv: number) => {
    const k = fold(f).trim();
    if (!k) return;
    const cur = forms.get(k);
    if (cur === undefined || lv < cur) forms.set(k, lv);
  };
  for (const [f, lv] of entries) put(f, lv);
  GRAMMAR[lang].split('|').forEach((tier, lv) => { for (const g of tier.split(/\s+/)) put(g, lv); });
  let maxLen = 1;
  if (lang === 'zh' || lang === 'ja') for (const k of forms.keys()) maxLen = Math.max(maxLen, [...k].length);
  return { lang, forms, maxLen, names: new Set([...names].map(fold)) };
}

// Swedish word lists hold base forms (älska, hund); regular inflections are found by removing an ending. Longest first.
const SV_ENDINGS = ['arna', 'erna', 'orna', 'ande', 'ende', 'ade', 'are', 'ar', 'er', 'or', 'en', 'et', 'na', 'de', 'te', 'dde', 'tt', 'r', 't', 'n', 's'];
function svBase(lex: LevelLexicon, w: string): number | undefined {
  for (const e of SV_ENDINGS) {
    if (w.length - e.length < 2 || !w.endsWith(e)) continue;
    const b = w.slice(0, -e.length);
    const hit = lex.forms.get(b) ?? lex.forms.get(b + 'a') ?? lex.forms.get(b + 'e');
    if (hit !== undefined) return hit;
  }
  return undefined;
}

/** Grade one sentence. Deterministic: the same text and lexicon always give the same grade. */
/** `unknownOut`, when given, receives the unknown words (for audits). */
export function gradeSentence(lex: LevelLexicon, text: string, unknownOut?: string[]): Grade {
  const lang = lex.lang;
  const gram = grammarLevel(lang, text, lex.verbForms);
  let lv = 0, unknown = 0, len = 0, clauses = (text.match(CLAUSE_PUNCT) ?? []).length;
  if (lang === 'zh' || lang === 'ja') {
    // Minimum-cost segmentation (dynamic programming): fewest known words first (a known word or ending costs 1, plus
    // 0.05 per level as a tie-break toward easier readings), a character that starts no known word costs 4. So a
    // compound is read as the word it is (对手 "opponent", HSK3), not as easy characters (对 + 手, HSK1), and when two
    // readings have as many words, the easier one wins (何+です+か, not 何で+すか). Errors lean toward harder.
    const ch = [...fold(text)];
    const n = ch.length;
    const best = new Array<number>(n + 1).fill(Infinity);
    const step = new Array<{ from: number; lv: number; unknown: boolean; word: string } | null>(n + 1).fill(null);
    best[0] = 0;
    for (let i = 0; i < n; i++) {
      if (best[i] === Infinity) continue;
      const relax = (len: number, cost: number, lvl: number, unk: boolean) => {
        const c = best[i] + cost;
        if (c < best[i + len] - 1e-9) { best[i + len] = c; step[i + len] = { from: i, lv: lvl, unknown: unk, word: ch.slice(i, i + len).join('') }; }
      };
      if (!CJK.test(ch[i])) { relax(1, 0, 0, false); continue; }
      for (let l = 1; l <= Math.min(Math.max(lex.maxLen, JA_END_MAX), n - i); l++) {
        const s = ch.slice(i, i + l);
        if (s.some((c) => !CJK.test(c))) break;
        const w = s.join('');
        const known = lex.names.has(w) ? 0 : lex.forms.get(w);
        if (known !== undefined) relax(l, 1 + 0.05 * known, known, false);
        const end = lang === 'ja' ? JA_END.get(w) : undefined;
        if (end !== undefined) relax(l, 1 + 0.05 * end, end, false);
      }
      relax(1, 4, 0, true);
    }
    // walk back: collect tokens, merge adjacent unknown characters into one unknown word
    const toks: { lv: number; unknown: boolean; word: string }[] = [];
    for (let j = n; j > 0;) { const st = step[j]!; toks.push(st); j = st.from; }
    toks.reverse();
    let run = '';
    const flush = () => { if (run) { unknown++; unknownOut?.push(run); run = ''; } };
    for (const t of toks) {
      if (!CJK.test(t.word[0] ?? '')) { flush(); continue; }
      len += [...t.word].length;
      if (t.unknown) { run += t.word; continue; }
      flush();
      lv = Math.max(lv, t.lv);
      if (CLAUSE[lang].has(t.word)) clauses++;
    }
    flush();
    return { lv, unknown, len, clauses, gram };
  }
  // Latin-script languages: words, elisions split (l'homme → l + homme), names and numbers not counted
  let first = true;
  for (const m of text.matchAll(WORD)) {
    const raw = m[0];
    len++;
    const parts = [raw, ...raw.split(/['’]/)];
    const whole = fold(raw);
    if (CLAUSE[lang].has(whole)) clauses++;
    const known = lex.forms.get(whole);
    if (known !== undefined) { lv = Math.max(lv, known); first = false; continue; }
    const pieces = parts.slice(1).filter(Boolean).map(fold);
    if (pieces.length > 1 && pieces.every((p) => lex.forms.has(p))) {
      for (const p of pieces) lv = Math.max(lv, lex.forms.get(p)!);
      first = false;
      continue;
    }
    const stem = lang === 'sv' ? svBase(lex, whole) : undefined;
    if (stem !== undefined) { lv = Math.max(lv, stem); first = false; continue; }
    if (lex.names.has(whole) || (!first && /^\p{Lu}/u.test(raw))) { first = false; continue; }
    unknown++;
    unknownOut?.push(raw);
    first = false;
  }
  return { lv, unknown, len, clauses, gram };
}

// ---- the level rule -----------------------------------------------------------------------------------------------------

/** Longest sentence for a learner at level index L: characters for zh/ja, words otherwise. */
export function maxLength(lang: LangCode, L: number): number {
  if (lang === 'zh') return 8 + 3 * L;
  if (lang === 'ja') return 12 + 4 * L;
  return 6 + 2 * L;
}
/** Words in no level list a learner at level index L may meet in one sentence (they are glossed on tap). */
export const allowedUnknown = (L: number) => (L <= 1 ? 0 : L <= 3 ? 1 : 2);
/** Clause markers + clause punctuation allowed at level index L. */
export const allowedClauses = (L: number) => (L === 0 ? 1 : L <= 2 ? 2 : 4);

/** Slang, idioms and heavy themes start at the fourth level (B2, HSK4, N2). */
const MARKED_FROM = 3;

/**
 * Whether a graded sentence suits a learner at level index L: no word and no grammar above their level, few or no
 * unknown words, a sentence length and clause count that fit the level, and no slang below B2/HSK4/N2. An ungraded sentence never fits: it is not shown in its place.
 */
export function fitsLevel(lang: LangCode, L: number, g: Grade | null | undefined): boolean {
  if (!g || L < 0) return false;
  return g.lv <= L && g.unknown <= allowedUnknown(L) && g.len <= maxLength(lang, L) && g.clauses <= allowedClauses(L)
    && (g.gram ?? 0) <= L && (!g.marked || L >= MARKED_FROM);
}

/** Sort key: easier first (level, then unknown words, then length). */
export const easeKey = (g: Grade) => g.lv * 1000 + (g.gram ?? 0) * 300 + g.unknown * 100 + g.len;

// Grammar and register of a sentence, for the difficulty grade (shared/difficulty.ts). Word lists alone call
// "Cosa vuoi che io faccia?" or "Deberías haber tenido más cuidado" beginner sentences because every word is common;
// what makes them hard is the subjunctive and the perfect conditional. Pure, deterministic, no I/O, no AI.
//
//   gram    the level index at which the hardest tense, mood or construction is normally taught (0 = first level)
//   marked  slang, a fixed idiom, or a theme (violence, drugs, insults) that has no place in beginner practice
//
// The rules are heuristics chosen to err toward "harder": a wrongly raised sentence is only shown a level later.
import type { LangCode } from './languages.ts';

type Rule = [level: number, re: RegExp];
const L = '(?<![\\p{L}\\p{M}])', R = '(?![\\p{L}\\p{M}])';
const w = (level: number, src: string): Rule => [level, new RegExp(`${L}(?:${src})${R}`, 'iu')];
const x = (level: number, re: RegExp): Rule => [level, re];

const RULES: Record<LangCode, Rule[]> = {
  fr: [
    // relative and subordinate clauses. Questions (Qui… ? Que… ? est-ce que) are first-lesson material.
    x(1, /[\p{L}'’]\s+qui\s+(?!est-ce|\?)/iu), x(1, /(?<!est-ce )(?<!^)\bqu(?:e(?=\s)|['’](?=\p{L}))/iu),
    w(2, '(?<!est-)ce (?:que|qui|dont)|ce qu|dont|auquel|auxquels|duquel|lequel|laquelle|lesquel(?:le)?s'),
    w(2, "(?:avais|avait|avions|aviez|avaient|étais|était|étions|étiez|étaient) (?:pas |jamais |déjà |toujours )?\\p{L}+(?:é|ée|és|ées|i|is|u|us|ert)"),
    x(1, /(?<!heure est|comment t'appelles|comment t’appelles)(?<=\p{L})-(?:t-)?(?:je|tu|il|elle|on|nous|ils|elles)(?!\p{L})/iu), w(2, "ne (?:\\p{L}+ ){1,2}que|n['’]\\p{L}+ (?:\\p{L}+ )?que"),
    // the pronouns en and y (J'en veux, j'y vais); il y a is a first-lesson phrase
    w(1, "[jmtsn]['’]en|(?:tu|il|elle|on|ils|elles|nous|vous|peux|peut|pouvez|veux|veut|dois|faut) en(?= \\p{Ll})"), w(1, "[jmtsn]['’]y(?! a)|(?:tu|elle|on|ils|elles|nous|vous) y(?! a)"),
    w(2, 'en \\p{L}+ant'), w(1, 'si|telle?s?|aucune?|ceux|celles?|celui|leur (?:a|ai|ont|avons)'),
  ],
  es: [
    x(1, /(?<!\b(?:tengo|tienes|tiene|tenemos|tienen|hay|tener)\s)(?<!^)\bque\b/iu),
    w(2, 'lo que|cuy[oa]s?|el cual|la cual|los cuales|sino'), w(2, 'haber \\p{L}+(?:ado|ido|cho|to)|hab(?:ía|ías|íamos|ían) \\p{L}+(?:ado|ido|cho|to)'),
    w(1, 'si|se (?:me|te|le|lo|la|nos)|me l[oa]s?|te l[oa]s?|nos l[oa]s?'), w(2, 'se l[oa]s?'), w(1, 'aquel|aquella|aquellos|aquellas'),
  ],
  it: [
    x(1, /(?<!^)\bche\b(?!\s+(?:ora|ore|giorno|cosa|tempo)\b)/iu), w(2, 'quello che|quel che|ciò che|cui|colui|coloro|affinché|benché|sebbene'),
    w(2, '(?:avevo|avevi|aveva|avevamo|avevate|avevano|ero|eri|era|eravamo|eravate|erano) \\p{L}+(?:ato|ata|ati|ate|uto|uta|uti|ute|ito|ita|iti|ite)'),
    w(1, "se|glielo|gliela|me l[oa]|te l[oa]|ce l[oa]|ce l['’]\\p{L}+|ne"), w(2, 'aver(?:e)? \\p{L}+(?:ato|uto|ito|tto|sto)'),
  ],
  sv: [
    x(1, /(?<!^)\b(?:som|att)\b(?=.*\b(?:är|var|har|hade|kan|ska|skulle|vill|måste)\b)/iu), w(2, 'hade (?:inte |aldrig |redan )?\\p{L}+(?:at|it|tt|gt)'),
    w(2, 'skulle ha \\p{L}+|borde ha|kunde ha|måste ha'), w(1, 'skulle(?! (?:du |ni |jag )?vilja)|borde|om (?:jag|du|han|hon|vi|ni|de|det)|vars'), w(3, 'vore|månde|finge'),
    w(2, '\\p{L}{3,}(?:ades|ddes|ttes|kts|ats)'),
  ],
  zh: [
    x(2, /把(?!手)|被(?!子)/u), x(1, /让|比(?!赛)|[^睡沿]着(?!急)|(?<!不|经|通|超|度)过(?!来|去|年|得|程)|虽然|但是|因为|所以|如果|要是/u),
    x(1, /(?<![觉记获取懂值显])得(?!到|了|很多)/u), x(2, /除了|越来越|越.越|连.{1,4}[都也]|的话|不但|而且|只要|只有.*才|既/u), x(3, /即使|尽管|无论|不管|与其|宁可|不仅/u),
  ],
  ja: [
    x(1, /(?:れば|けば|せば|えば|めば|ねば|たら|だら|(?<!よう)なら)(?!い)|だろう|かもしれ|(?<!\p{Script=Han}が)そうだ|そうです|なさい|てくれ|てもら|ておい|ておき|てみ|つもり|はず|(?<!しか)し、|とき|時、|(?<!と)ても(?!いい)|でも、/u),
    x(1, /(?:[かがさたなばらわ]|(?<!生)ま|べ|え|け)(?:れる|れた|れて|れます|れました|れない)(?![\p{Script=Han}])/u), x(2, /させ|てしま|ちゃっ|ちゃう|じゃっ|ように|ようだ|ような|(?<!\p{Script=Han})みたい|らしい|べき|ことにな|ことにし|わけ|せいで|おかげ|ばかり|たがる|くせに/u),
    x(3, /っけ|ざるを|にもかかわらず|に違いない|どころか|ものの|つつ|まい[。？]?$/u),
  ],
};

const SLANG: Record<LangCode, RegExp> = {
  fr: new RegExp(`${L}(?:potes?|boss(?:e|es|er|ent|ez|é|ait)|mecs?|meufs?|flics?|fric|bagnoles?|boulots?|bouff\\p{L}*|merde|putain|con(?:ne|nard|nasse)?s?|gueule|fout\\p{L}*|fiche[rs]?|pig(?:e|es|er|é|ent)|nanas?|gosses?|clopes?|dingues?|à court d\\p{L}*|crev(?:é|er)e?s?|chiant\\p{L}*|marr(?:e|er|ant)s?|ça roule)${R}`, 'iu'),
  es: new RegExp(`${L}(?:guay|mola|molan|joder|coño|mierda|curr(?:o|a|as|ar|an)|chaval(?:es)?|culo|güey|wey|pibes?|carajo|puta|puto|cabr[oó]n|gilipollas|bajo control|en llamas|flipa\\p{L}*|pasta gansa|órale|chido)${R}`, 'iu'),
  it: new RegExp(`${L}(?:cazz\\p{L}*|merda|stronz\\p{L}*|fig[oa]|casino|sbirr[oi]|fregat?\\p{L}*|cavolo|palle|culo|schifo|tizio|incazz\\p{L}*|okay|roba da)${R}`, 'iu'),
  sv: new RegExp(`${L}(?:snut\\p{L}*|jävl\\p{L}*|fan|skit\\p{L}*|käk\\p{L}*|går för|dra åt|helvete|hora|rövhål|taskig\\p{L}*|grejen|allt de har|kul som)${R}`, 'iu'),
  zh: /我的菜|屁|他妈|妈的|牛逼|傻瓜|笨蛋|混蛋|滚|死定|废话|见鬼/u,
  ja: /俺|おれ|お前|おまえ|てめ|貴様|やば|くそ|クソ|馬鹿|バカ|ばか|まじ|マジ|だぜ|[だる]ぞ|やねん|ちゃうで|へんで|しろよ|ねえよ|じゃねえ/u,
};
// Checked on the English translation, so one list covers every language.
const THEME = /\b(kill\w*|murder\w*|shoot|shooting|shot|guns?|pistol|rifle|suicide|corpses?|dead body|raped?|rapist|drugs?|heroin|cocaine|hell|damn\w*|devil|slaughter\w*|terroris\w*|bomb\w*|tortur\w*|sex|sexy|naked|drunk|stupid|idiots?|moron|dumb|shut up|hate (?:you|him|her|them)|blood\w*|weapons?|crap|ass|asshole|shit\w*|whore|bastard|bitch|hostages?|prostitut\w*|stabbed|strangl\w*|execut(?:ed|ion)|poison\w*|burn in|in flames|coffin|funeral)\b/i;
const IDIOM_EN = /\b(piece of cake|raining cats|break a leg|speak of the devil|my type\b|running short|out of the blue|kick the bucket|beat around)\b/i;

/** Forms whose grammar is taught as a fixed phrase in the first lessons ("I would like"). */
const FIRST_LESSON: Partial<Record<LangCode, string[]>> = {
  fr: ['voudrais', 'voudrait', "s'il", 'plaît'], es: ['gustaría', 'haz', 'di', 'ven', 'pon', 'sal', 'ten', 've', 'sé', 'mira', 'oiga', 'perdone', 'disculpe'],
  it: ['vorrei', 'vorrebbe', 'scusi', 'senta', 'prego'], sv: ['var', 'hade', 'fick'],
};

const WORD = /[\p{L}\p{M}]+/gu;

/** Level index of the hardest grammar in the sentence. `verbForms`: written verb form → level index (see verbFormLevels). */
export function grammarLevel(lang: LangCode, text: string, verbForms?: ReadonlyMap<string, number>): number {
  const s = text.normalize('NFC');
  let level = 0;
  for (const [lv, re] of RULES[lang]) if (lv > level && re.test(s)) level = lv;
  if (verbForms) {
    const first = new Set(FIRST_LESSON[lang] ?? []);
    for (const m of s.toLowerCase().matchAll(WORD)) if (!first.has(m[0])) level = Math.max(level, verbForms.get(m[0]) ?? 0);
  }
  return level;
}

/** True for slang, idioms and themes that beginner practice leaves out. */
export const isMarked = (lang: LangCode, text: string, en: readonly string[] = []): boolean =>
  SLANG[lang].test(text) || en.some((t) => THEME.test(t) || IDIOM_EN.test(t));

const EARLY = new Set(['A1', 'A2', 'B1']);
const VERB_WINS: Partial<Record<LangCode, string[]>> = { fr: ['fut', 'fus', 'eut', 'eus', 'fit', 'avions'], es: ['era', 'eras', 'fue', 'sea', 'haya'], it: ['era', 'ero', 'sia', 'fu'], sv: ['fanns'] };

interface VerbEntry { lemma: string; pos: string; level?: string; forms?: string[]; grammar?: Record<string, unknown> }
const words = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []).flatMap((f) => String(f).toLowerCase().trim().split(/[\s'’]+/)).filter(Boolean);
// Pronouns inside the French tables ("je peux") are not verb forms.
const PRONOUN = new Set(['je', 'j', 'tu', 'il', 'elle', 'on', 'nous', 'vous', 'ils', 'elles', 'se', 's', 'me', 'te']);

/**
 * Written verb form → level index of its tense or mood, from the conjugation tables in the vocabulary (fr, es, it, sv).
 * `functionWords`: closed-class words that also occur inside the tables (it a, po', una).
 * A form shared by two tenses, or by a verb and another common word, gets the easier reading.
 */
export function verbFormLevels(lang: LangCode, vocab: readonly VerbEntry[], functionWords: Iterable<string> = []): Map<string, number> {
  const out = new Map<string, number>();
  if (lang === 'zh' || lang === 'ja') return out;
  const put = (f: string, lv: number) => { if (f && !PRONOUN.has(f)) out.set(f, Math.min(lv, out.get(f) ?? 9)); };
  for (const v of vocab) {
    if (v.pos !== 'verb') continue;
    const g = (v.grammar ?? {}) as { conjugation?: Record<string, string>; verb?: { tenses?: Record<string, string[]>; participle?: string; gerund?: string }; [k: string]: unknown };
    put(v.lemma.toLowerCase(), 0);
    const tables: [number, string[]][] = [];
    if (lang === 'fr') {
      const c = g.conjugation ?? {};
      if (!c['présent']) continue; // no table: its forms cannot be told apart
      const fut = words(c.futur);
      tables.push([0, words(c['présent'])], [0, words(c['participe passé'])], [1, words(c.imparfait)], [1, fut]);
      const stem = fut.find((f) => f.endsWith('rai'))?.slice(0, -2);
      if (stem) tables.push([2, ['ais', 'ait', 'ions', 'iez', 'aient'].map((e) => stem + e)]);
    } else if (lang === 'sv') tables.push([0, words(g.present)], [0, words(g.imperative)], [0, words(g.supine)], [1, words(g.past)]);
    else {
      const t = g.verb?.tenses ?? {};
      if (!t.present) continue;
      tables.push([0, t.present], [0, words(g.verb?.participle)], [0, words(g.verb?.gerund)], [1, t.preterite ?? []], [1, t.imperfect ?? []], [1, t.future ?? []]);
    }
    const known = new Map<string, number>();
    for (const [lv, fs] of tables) for (const f of fs) for (const p of words(f)) { put(p, lv); known.set(p, lv); }
    if (lang === 'sv') continue;
    const part = words(lang === 'fr' ? g.conjugation?.['participe passé'] : g.verb?.participle)[0] ?? '';
    for (const raw of v.forms ?? []) {
      const f = raw.toLowerCase();
      if (known.has(f) || /[\s'’]/.test(f)) continue;
      if (part && (lang === 'fr' ? new RegExp(`^${part}(e|s|es)$`).test(f) : f.slice(0, -1) === part.slice(0, -1) || f.slice(0, -2) === part.slice(0, -1))) put(f, 0);
      else if (lang === 'fr') put(f, f.endsWith('ant') ? 1 : 2); // what is left: subjunctive, passé simple
      else if (new RegExp(`^${v.lemma.toLowerCase().replace(/e$/, '')}(me|te|se|mi|ti|si|lo|la|li|le|ci|nos|los|las)$`).test(f)) put(f, 0); // infinitive + pronoun
      else if (/(me|te|se|lo|la|le|nos|los|las|les|mi|ti|ci|li)$/.test(f) && f.length > v.lemma.length) put(f, 1);
      else put(f, lang === 'it' ? (/(ss[ie]|ssimo|ssero|arono|erono|irono|ammo|emmo|immo|asti|esti|isti)$/.test(f) ? 3 : 2) : /(ra|ras|ramos|rais|ran|se|ses|semos|seis|sen|re|res)$/.test(f) ? 3 : 2);
    }
  }
  // A form that is also a noun, adjective or other word (es sed "thirst", it scuola/piani, fr sortes) counts as that word,
  // except where the verb form is by far the more common reading.
  const verbWins = new Set(VERB_WINS[lang] ?? []);
  for (const f of functionWords) if (out.has(f) && !verbWins.has(f)) out.set(f, 0);
  for (const v of vocab) if (v.pos !== 'verb') for (const raw of [v.lemma, ...(EARLY.has(v.level ?? '') ? v.forms ?? [] : [])]) {
    const f = raw.toLowerCase();
    if (out.has(f) && !verbWins.has(f)) out.set(f, 0);
  }
  return out;
}

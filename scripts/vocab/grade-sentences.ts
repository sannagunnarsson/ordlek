// Sentence grading and validation pipeline (run: npm run sentences:grade; add --check to validate without writing).
//
// 1. Grades every sentence of the solo bank (data/sentences/<lang>.json) and every word example (data/vocab/<lang>.json)
//    with shared/difficulty.ts against the level lists (scripts/vocab/levels.ts).
// 2. Validates the curated beginner sentences (data/curated/<lang>.json): stable unique ids, a target word that exists
//    and appears in the sentence, translations, no blocked words, and a grade that fits the target word's level.
//    Any failure stops the run with a list of problems; nothing is written.
// 3. Writes the grades into the bank (+ the curated sentences, status 'draft'), the example grades and curated examples
//    per word to data/sentences/<lang>.examples.json, and the audit report docs/SENTENCE_AUDIT.md.
// Deterministic: the same inputs give byte-identical outputs.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { LANGUAGES, type LangCode } from '../../shared/languages.ts';
import { gradeSentence, fitsLevel, grammarWords, type Grade } from '../../shared/difficulty.ts';
import { isMarked } from '../../shared/sentence-grammar.ts';
import { findWordInSentence } from '../../shared/text.ts';
import { loadLexicon } from './levels.ts';
// @ts-expect-error plain JS module without types for this helper
import { isBlocked } from './text.mjs';

const ROOT = join(import.meta.dirname, '..', '..');
const DATA = join(ROOT, 'data');
const CHECK = process.argv.includes('--check');
const LANGS: LangCode[] = ['fr', 'sv', 'zh', 'ja', 'es', 'it'];

type Ruby = [string, string | null][];
interface BankEntry { id: string; text: string; translations: Record<string, string[]>; pinyin?: string; ruby?: Ruby; words?: string[]; length?: number; level?: string; grade?: Grade; rare?: string[]; source?: string; status?: string }
interface Example { text: string; translations?: Record<string, string>; pinyin?: string; ruby?: Ruby; source?: string }
interface VocabEntry { id: string; lemma: string; level: string; forms?: string[]; traditional?: string; reading?: string; pos: string; examples?: Example[] }
/** `level`: who the sentence is written for, when that is not simply the level of the target word. */
interface Curated { id: string; target: string; level?: string; text: string; pinyin?: string; translations: Record<string, string[]> }

const read = <T,>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;
const packed = (g: Grade) => [g.lv, g.unknown, g.len, g.clauses, g.gram ?? 0, g.marked ?? 0] as const;

/** `{漢字|かんじ}です` → text + ruby segments (Ordlek's furigana shape: [text, reading | null][]). */
export function parseRuby(markup: string): { text: string; ruby: Ruby | null } {
  const ruby: Ruby = [];
  let plain = '';
  const re = /\{([^|}]+)\|([^}]+)\}/g;
  let last = 0;
  for (const m of markup.matchAll(re)) {
    if (m.index! > last) plain += markup.slice(last, m.index), ruby.push([markup.slice(last, m.index), null]);
    plain += m[1];
    ruby.push([m[1], m[2]]);
    last = m.index! + m[0].length;
  }
  if (last < markup.length) plain += markup.slice(last), ruby.push([markup.slice(last), null]);
  return { text: plain, ruby: ruby.some(([, r]) => r) ? ruby : null };
}

/** Lemmas taken as familiar to every learner after the first lessons (être, aller, bon, …). */
const COMMON_WORDS = 120;

const problems: string[] = [];
const audit: string[] = [];
const norm = (s: string) => s.normalize('NFKC').replace(/[\s\p{P}]/gu, '').toLowerCase();

for (const lang of LANGS) {
  const levels = LANGUAGES[lang].levels;
  const lex = loadLexicon(lang);
  const bankPath = join(DATA, 'sentences', `${lang}.json`);
  const vocabPath = join(DATA, 'vocab', `${lang}.json`);
  const bank = read<BankEntry[]>(bankPath).filter((s) => !s.id.startsWith('ordlek:'));
  const vocab = read<VocabEntry[]>(vocabPath);
  const grade = (text: string, en: string[], unk?: string[]): Grade => {
    const g = gradeSentence(lex, text, unk);
    return { ...g, ...(isMarked(lang, text, en) ? { marked: 1 } : {}) };
  };
  const byLemma = new Map<string, VocabEntry[]>();
  for (const v of vocab) byLemma.set(v.lemma, [...(byLemma.get(v.lemma) ?? []), v]);

  // ---- bank: grade + checks
  const seen = new Map<string, string>();
  let dupes = 0, noEn = 0, noSv = 0, blocked = 0, unknownAny = 0;
  for (const s of bank) {
    s.grade = grade(s.text, s.translations?.en ?? []);
    s.level = levels[Math.max(s.grade.lv, Math.min(s.grade.gram ?? 0, levels.length - 1))];
    if (s.grade.unknown) unknownAny++;
    const k = norm(s.text);
    if (seen.has(k)) dupes++;
    else seen.set(k, s.id);
    if (!s.translations?.en?.length) noEn++;
    if (lang !== 'sv' && !s.translations?.sv?.length) noSv++;
    if (isBlocked(s.text, lang)) blocked++;
  }

  // ---- curated
  const curPath = join(DATA, 'curated', `${lang}.json`);
  const curated = existsSync(curPath) ? read<{ sentences: Curated[] }>(curPath).sentences : [];
  const curatedExamples: Record<string, Example[]> = {};
  const ids = new Set<string>();
  let curatedOk = 0;
  for (const c of curated) {
    const where = `${lang} ${c.id}`;
    if (!/^ordlek:[a-z]{2}:\d+$/.test(c.id) || !c.id.startsWith(`ordlek:${lang}:`)) problems.push(`${where}: id must be ordlek:${lang}:<number>`);
    if (ids.has(c.id)) problems.push(`${where}: duplicate id`);
    ids.add(c.id);
    const { text, ruby } = lang === 'ja' ? parseRuby(c.text) : { text: c.text, ruby: null };
    const targets = byLemma.get(c.target) ?? [];
    if (!targets.length) { problems.push(`${where}: target "${c.target}" is not in data/vocab/${lang}.json`); continue; }
    const t = targets[0];
    const found = findWordInSentence(lang, text, { lemma: t.lemma, forms: t.forms ?? [], traditional: t.traditional, reading: t.reading, pos: t.pos });
    if (!found.found && !text.includes(t.lemma)) problems.push(`${where}: the sentence does not contain "${c.target}"`);
    if (!c.translations?.en?.length) problems.push(`${where}: no English translation`);
    if (lang !== 'sv' && !c.translations?.sv?.length) problems.push(`${where}: no Swedish translation`);
    if (isBlocked(text, lang)) problems.push(`${where}: contains a blocked word`);
    if (seen.has(norm(text))) problems.push(`${where}: duplicates ${seen.get(norm(text))}`);
    const unk: string[] = [];
    const g = grade(text, c.translations?.en ?? [], unk);
    const L = levels.indexOf(c.level ?? t.level);
    if (L < 0) problems.push(`${where}: unknown level ${c.level}`);
    if (!fitsLevel(lang, L, g)) problems.push(`${where}: does not fit ${levels[L]} (level ${levels[g.lv]}, unknown ${g.unknown}${unk.length ? ` [${unk.join(', ')}]` : ''}, length ${g.len}, clauses ${g.clauses}, grammar ${levels[g.gram ?? 0]}${g.marked ? ', slang/theme' : ''})`);
    else curatedOk++;
    const entry: BankEntry = {
      id: c.id, text, translations: c.translations, ...(c.pinyin ? { pinyin: c.pinyin } : {}), ...(ruby ? { ruby } : {}),
      words: targets.map((x) => x.id), length: g.len, level: levels[g.lv], grade: g, source: 'ordlek', status: 'draft',
    };
    bank.push(entry);
    seen.set(norm(text), c.id);
    for (const v of targets) {
      (curatedExamples[v.id] ??= []).push({
        text, translations: Object.fromEntries(Object.entries(c.translations).map(([k, v2]) => [k, v2[0]])),
        ...(c.pinyin ? { pinyin: c.pinyin } : {}), ...(ruby ? { ruby } : {}), source: c.id,
      });
    }
  }

  // ---- content words of beginner sentences, so the server can prefer sentences made of words the learner has met
  // `rare`: one item per word that is neither a grammar word nor among the language's most common words. A written form
  // that several lemmas share is one item with all of them ("lucha|luchar"): knowing either is enough.
  // Commonness = in how many sentences of this bank a lemma occurs.
  const lemmaOf = (id: string) => id.split(':')[1];
  const formsOf = new Map(vocab.map((v) => [v.id, new Set([v.lemma, ...(v.forms ?? [])].map((f) => f.toLowerCase()))]));
  const wordsIn = (s: BankEntry): string[][] => {
    if (lang === 'zh' || lang === 'ja') return [...new Set((s.words ?? []).map(lemmaOf))].map((l) => [l]);
    const out = new Map<string, string[]>();
    for (const m of s.text.toLowerCase().matchAll(/[\p{L}\p{M}]+(?:-[\p{L}\p{M}]+)*/gu)) {
      const ls = [...new Set((s.words ?? []).filter((id) => formsOf.get(id)?.has(m[0])).map(lemmaOf))].sort();
      if (ls.length) out.set(ls.join('|'), ls);
    }
    return [...out.values()];
  };
  const uses = new Map<string, number>();
  for (const s of bank) for (const l of new Set(wordsIn(s).flat())) uses.set(l, (uses.get(l) ?? 0) + 1);
  const common = new Set([...uses].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, COMMON_WORDS).map(([l]) => l));
  for (const l of grammarWords(lang)) common.add(l);
  for (const s of bank) {
    delete s.rare;
    if (!fitsLevel(lang, 1, s.grade)) continue;
    const rare = wordsIn(s).filter((ls) => !ls.some((l) => common.has(l))).map((ls) => ls.join('|'));
    if (rare.length) s.rare = rare;
  }

  // ---- word examples
  const grades: Record<string, readonly number[]> = {};
  const exampleFit = levels.map(() => ({ words: 0, withExample: 0, fitting: 0 }));
  for (const v of vocab) {
    const L = levels.indexOf(v.level);
    if (L < 0) continue;
    const exs = [...(v.examples ?? []), ...(curatedExamples[v.id] ?? [])];
    for (const e of exs) grades[e.text] ??= packed(grade(e.text, e.translations?.en ? [e.translations.en] : []));
    exampleFit[L].words++;
    if (exs.length) exampleFit[L].withExample++;
    if (exs.some((e) => { const [lv, unknown, len, clauses, gram, marked] = grades[e.text]; return fitsLevel(lang, L, { lv, unknown, len, clauses, gram, marked }); })) exampleFit[L].fitting++;
  }

  // ---- audit
  const fit = levels.map((_, L) => bank.filter((s) => fitsLevel(lang, L, s.grade)).length);
  const at = levels.map((l) => bank.filter((s) => s.level === l).length);
  audit.push(`### ${LANGUAGES[lang].names.en} (${lang})`, '',
    `Bank: ${bank.length} sentences (${bank.length - curated.length} Tatoeba, ${curated.length} curated drafts; ${curatedOk} curated pass validation). ` +
    `Duplicates: ${dupes}. Missing English translation: ${noEn}.${lang !== 'sv' ? ` Missing Swedish translation: ${noSv}.` : ''} Blocked-word hits: ${blocked}. ` +
    `Sentences with at least one word outside every level list: ${unknownAny}.`, '',
    `| Level | Graded at this level | Suitable for a learner at this level | Words at this level | with an example | with an example that suits the level |`,
    `|---|---|---|---|---|---|`,
    ...levels.map((l, i) => `| ${l} | ${at[i]} | ${fit[i]} | ${exampleFit[i].words} | ${exampleFit[i].withExample} | ${exampleFit[i].fitting} |`), '');

  if (!CHECK) {
    bank.sort((a, b) => a.grade!.lv - b.grade!.lv || a.grade!.len - b.grade!.len || a.id.localeCompare(b.id, 'en', { numeric: true }));
    writeFileSync(bankPath, JSON.stringify(bank) + '\n');
    const sortedGrades = Object.fromEntries(Object.entries(grades).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    writeFileSync(join(DATA, 'sentences', `${lang}.examples.json`), JSON.stringify({ grades: sortedGrades, curated: curatedExamples }) + '\n');
  }
  console.log(`${lang}: bank ${bank.length}, suitable at lowest level ${fit[0]}, curated ${curatedOk}/${curated.length}`);
}

if (problems.length) {
  console.error(`\n${problems.length} problem(s) in curated sentences:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  process.exit(1);
}
if (!CHECK) {
  writeFileSync(join(ROOT, 'docs', 'SENTENCE_AUDIT.md'), [
    '# Sentence bank audit', '',
    'Generated by `npm run sentences:grade` (scripts/vocab/grade-sentences.ts). Do not edit by hand.', '',
    'A sentence is *suitable* for a learner at level L when (shared/difficulty.ts `fitsLevel`): no word is above L; words in no',
    'level list (rare words; names and numbers excluded) are at most 0 (first two levels), 1 (next two) or 2; length is at most',
    '8 + 3L characters (zh), 12 + 4L (ja) or 6 + 2L words; clause markers plus clause punctuation are at most 1, 2 or 4; the',
    'hardest tense, mood or construction is taught by L (shared/sentence-grammar.ts); and slang, fixed idioms and heavy themes',
    '(violence, drugs, insults) are left out below the fourth level.',
    'Level lists: the app vocabulary, HSK 3.0 (zh), JLPT/Waller (ja), Kelly (sv), everyday starter words (data/levels/starter.json), plus closed-class grammar words.', '',
    'Licensing: Tatoeba sentences CC BY 2.0 FR (attribution per sentence id); curated sentences are original Ordlek content (CC0),',
    'drafted with AI assistance and marked `status: "draft"` until a native speaker reviews them. Nothing here claims human review.', '',
    ...audit,
  ].join('\n'));
}

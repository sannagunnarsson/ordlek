// Read-only sentence content, served from the versioned files the app ships with (data/sentences), not the database.
//
// Why: the sentence bank and the example grades are static content that changes only with a release. Reading them from
// the database cost up to 600 rows per optional-practice request (billed per row on Turso), and new content (grades,
// curated sentences) would need a manual production reseed. Files are loaded once per language, on first use, and kept
// in memory (about 1-3 MB per language).
//
// The database stays the record of what learners did: an answered sentence gets its `sentence_bank` row (INSERT OR
// IGNORE, same id) in the same batch as the attempt, so history and foreign keys work exactly as before.
// Rollback: revert this module's callers to the previous SQL; no data migration is involved.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Grade } from '../../shared/difficulty.ts';
import type { LangCode } from '../../shared/languages.ts';

const DIR = join(import.meta.dirname, '..', '..', 'data', 'sentences');

export interface CatalogSentence {
  id: string; text: string; translations: Record<string, string[]>; pinyin?: string; ruby?: [string, string | null][];
  words?: string[]; length?: number; grade?: Grade;
  /** words a beginner may not know yet, as lemmas; alternatives of one written form joined by | (first two levels only) */
  rare?: string[];
  source?: string; status?: string;
}
export interface CatalogExample { text: string; translations?: Record<string, string>; pinyin?: string; ruby?: [string, string | null][]; source: string }

interface LangData { bank: CatalogSentence[]; byId: Map<string, CatalogSentence>; grades: Map<string, Grade>; curated: Record<string, CatalogExample[]> }
const cache = new Map<string, LangData>();

function load(lang: string): LangData {
  let d = cache.get(lang);
  if (d) return d;
  const bankFile = join(DIR, `${lang}.json`);
  const exFile = join(DIR, `${lang}.examples.json`);
  const bank = existsSync(bankFile) ? (JSON.parse(readFileSync(bankFile, 'utf8')) as CatalogSentence[]) : [];
  const ex = existsSync(exFile) ? (JSON.parse(readFileSync(exFile, 'utf8')) as { grades: Record<string, number[]>; curated: Record<string, CatalogExample[]> }) : { grades: {}, curated: {} };
  const grades = new Map<string, Grade>();
  for (const [text, [lv, unknown, len, clauses, gram = 0, marked = 0]] of Object.entries(ex.grades)) grades.set(text, { lv, unknown, len, clauses, gram, marked });
  for (const s of bank) if (s.grade) grades.set(s.text, s.grade);
  d = { bank, byId: new Map(bank.map((s) => [s.id, s])), grades, curated: ex.curated };
  cache.set(lang, d);
  return d;
}

/** Every sentence of a language's practice bank, graded, easiest first. Do not mutate. */
export const bankFor = (lang: LangCode): readonly CatalogSentence[] => load(lang).bank;
export const sentenceById = (lang: LangCode, id: string): CatalogSentence | undefined => load(lang).byId.get(id);
/** The stored grade of a sentence text (bank sentence or word example), or null when it was never graded. */
export const gradeOf = (lang: string, text: string): Grade | null => load(lang).grades.get(text) ?? null;
/** Curated beginner examples for a word (data/curated), shown when its own examples are above its level. */
export const curatedExamplesFor = (lang: string, vocabId: string): readonly CatalogExample[] => load(lang).curated[vocabId] ?? [];
/** For tests: replace a language's bank (graded sentences) without touching the files; `resetSentenceCatalog` undoes it. */
export function setTestCatalog(lang: string, bank: CatalogSentence[], curated: Record<string, CatalogExample[]> = {}) {
  const grades = new Map<string, Grade>();
  for (const s of bank) if (s.grade) grades.set(s.text, s.grade);
  cache.set(lang, { bank, byId: new Map(bank.map((s) => [s.id, s])), grades, curated });
}
export const resetSentenceCatalog = () => cache.clear();

// Loads the grading lexicon of a language: the app's vocabulary (every written form at its entry's level) plus the
// external level list in data/levels (see build-levels.ts) plus the grammar words in shared/difficulty.ts.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { LANGUAGES, type LangCode } from '../../shared/languages.ts';
import { grammarWords, makeLexicon, type LevelLexicon } from '../../shared/difficulty.ts';
import { verbFormLevels } from '../../shared/sentence-grammar.ts';

const DATA = join(import.meta.dirname, '..', '..', 'data');

interface VocabEntry { pos: string; grammar?: Record<string, unknown>; lemma: string; traditional?: string; reading?: string; level: string; forms?: string[] }

export function loadLexicon(lang: LangCode): LevelLexicon {
  const levels = LANGUAGES[lang].levels;
  const pairs: [string, number][] = [];
  const vocab = JSON.parse(readFileSync(join(DATA, 'vocab', `${lang}.json`), 'utf8')) as VocabEntry[];
  for (const v of vocab) {
    const lv = levels.indexOf(v.level);
    if (lv < 0) continue;
    for (const f of [v.lemma, v.traditional, ...(v.forms ?? [])]) if (f) pairs.push([f, lv]);
    // Japanese: a word written in kana (two kana or more; one kana would match particles)
    if (lang === 'ja' && v.reading && [...v.reading].length >= 2) pairs.push([v.reading, lv]);
  }
  const ext = join(DATA, 'levels', `${lang}.json`);
  if (existsSync(ext)) for (const [f, lv] of (JSON.parse(readFileSync(ext, 'utf8')) as { forms: [string, number][] }).forms) pairs.push([f, lv]);
  // Everyday words that subtitle and news frequency rank too late (data/levels/starter.json explains it).
  const starter = JSON.parse(readFileSync(join(DATA, 'levels', 'starter.json'), 'utf8')) as Record<string, string[]>;
  for (const f of starter[lang] ?? []) pairs.push([f, 0]);
  return { ...makeLexicon(lang, pairs), verbForms: verbFormLevels(lang, vocab, grammarWords(lang)) };
}

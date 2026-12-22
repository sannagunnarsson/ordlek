// What counts as a right answer beyond the displayed translations: curated extras shipped with the app
// (data/vocab/accept.json) and answers an administrator approved (vocab_corrections, kept in the database and never
// touched by a vocabulary import).
import type { Client } from '@libsql/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TranslationLang } from '../../shared/languages.ts';
import { evaluateMeaning, type MeaningEntry, type MeaningOptions, type MeaningResult, type SenseData } from '../../shared/evaluate.ts';
import { all, db, json } from '../db.ts';

type Accept = Partial<Record<TranslationLang, string[]>>;
const file = <T,>(name: string, fallback: T): T => {
  try { return JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', 'data', 'vocab', name), 'utf8')) as T; } catch { return fallback; }
};
let shipped: Record<string, Accept> | null = null;
// Read once per database client and kept in memory: approving an answer reloads it, so grading costs no extra query.
let approved = new WeakMap<Client, Promise<Map<string, Accept>>>();

function loadApproved(): Promise<Map<string, Accept>> {
  const c = db();
  let p = approved.get(c);
  if (!p) {
    p = all<{ vocab_id: string; translation_lang: TranslationLang; value: string }>(c, "SELECT vocab_id, translation_lang, value FROM vocab_corrections WHERE kind = 'accept'").then((rows) => {
      const m = new Map<string, Accept>();
      for (const r of rows) { const a = m.get(r.vocab_id) ?? {}; (a[r.translation_lang] ??= []).push(r.value); m.set(r.vocab_id, a); }
      return m;
    });
    approved.set(c, p);
    p.catch(() => approved.delete(c));
  }
  return p;
}
/** After an administrator adds or removes a correction. */
export const reloadAccepted = () => { approved = new WeakMap(); };

export async function acceptFor(vocabId: string): Promise<Accept | null> {
  shipped ??= file<Record<string, Accept>>('accept.json', {});
  const a = vocabId.startsWith('_') ? undefined : shipped[vocabId];
  const b = (await loadApproved()).get(vocabId);
  return b ? { en: [...(a?.en ?? []), ...(b.en ?? [])], sv: [...(a?.sv ?? []), ...(b.sv ?? [])] } : a ?? null;
}

let known: Record<TranslationLang, Set<string>> | null = null;
/** Every single word used as a translation in the vocabulary (npm run vocab:answer-words). */
const isWord: MeaningOptions['isWord'] = (word, lang) => {
  if (!known) { const f = file<Record<TranslationLang, string[]>>('answer-words.json', { en: [], sv: [] }); known = { en: new Set(f.en), sv: new Set(f.sv) }; }
  return known[lang].has(word);
};
/**
 * evaluateMeaning with everything the server knows about the word. The word is shown on its own, so the learner cannot
 * tell which entry is meant when two share a spelling: "step" is right for pas although this is the entry for "not".
 * The other entries are only read when the answer is not right for this one.
 */
export async function evaluateAnswer(answer: string, vocabId: string, e: Omit<MeaningEntry, 'accept'> & { lemma: string; reading?: string | null }, tl: TranslationLang): Promise<MeaningResult> {
  const first = evaluateMeaning(answer, { ...e, accept: await acceptFor(vocabId) }, tl, { isWord });
  if (first.correct) return first;
  const twins = await all<{ id: string; pos: string; translations: string; senses: string | null }>(db(), 'SELECT id, pos, translations, senses FROM vocabulary WHERE lang = ? AND lemma = ? AND id <> ? AND reading IS ? LIMIT 5', [e.lang, e.lemma, vocabId, e.reading ?? null]);
  for (const t of twins) {
    const r = evaluateMeaning(answer, { lang: e.lang, lemma: e.lemma, pos: t.pos, glosses: json(t.translations, {}), senses: json<SenseData[] | null>(t.senses, null), accept: await acceptFor(t.id) }, tl, { isWord });
    if (r.verdict === 'correct' || r.verdict === 'correct_alternative') return { ...r, verdict: 'correct_alternative', reason: 'other_sense', taught: first.taught };
  }
  return first;
}

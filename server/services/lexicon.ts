// Personal dictionary data for one word: senses, memory aids, the user's private note, favourite, scheduling,
// history, mistakes, related and similar words. See docs/ITERATION3_CONTRACTS.md (GET /api/lexicon/:id).
import { all, get, run, db, json, now, type Q } from '../db.ts';
import { dayInTz } from '../../shared/dates.ts';
import { notFound } from '../http.ts';
import type { VocabRow } from './words.ts';

export interface Sense { pos: string; en: string[]; sv?: string[]; examples?: number[] }

/** Today's not-yet-attempted daily words: their meanings must not leak (dictionary, lexicon, related lists). */
export async function openWordIds(user: { id: string; timezone: string }, q: Q = db()) {
  return new Set((await all<{ vocab_id: string }>(q, `SELECT dw.vocab_id FROM daily_words dw JOIN daily_assignments da ON da.id = dw.assignment_id
                                                       WHERE da.user_id = ? AND da.day = ? AND dw.status = 'new'`, [user.id, dayInTz(user.timezone)])).map((r) => r.vocab_id));
}

/** True when the meaning of `vocabId` must stay hidden from this user right now. */
export async function isPending(user: { id: string; timezone: string }, vocabId: string, q: Q = db()) {
  if (!(await openWordIds(user, q)).has(vocabId)) return false;
  const known = await get<{ known: number }>(q, 'SELECT known FROM user_vocab WHERE user_id = ? AND vocab_id = ?', [user.id, vocabId]);
  return !known?.known;
}

type AidRow = { id: string; kind: string; verified: number; content: string; source: string | null };
const aidOut = (r: AidRow, saved: Set<string>) => {
  const c = json<{ sv: string; en: string; parts?: unknown[]; example?: unknown }>(r.content, { sv: '', en: '' });
  return { id: r.id, kind: r.kind, verified: Boolean(r.verified), sv: c.sv, en: c.en, parts: c.parts ?? [], example: c.example ?? null, source: r.source, saved: saved.has(r.id) };
};

const CJK = /[\u3400-\u9fff\uf900-\ufaff]/u;
const toneless = (s: string | null) => (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\s'’]/g, '').toLowerCase();
const gloss = (translations: string, tl: string) => {
  const t = json<Record<string, string[]>>(translations, {});
  return (t[tl]?.length ? t[tl] : t.en ?? []).slice(0, 2);
};
function editDistance1(a: string, b: string) {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, diff = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) (i++, j++);
    else {
      if (++diff > 1) return false;
      if (a.length > b.length) i++;
      else if (b.length > a.length) j++;
      else (i++, j++);
    }
  }
  return diff + (a.length - i) + (b.length - j) <= 1;
}

export async function lexiconEntry(user: { id: string; timezone: string; translation_lang?: string | null }, vocabId: string) {
  const q = db();
  const v = await get<VocabRow & { senses: string | null }>(q, 'SELECT * FROM vocabulary WHERE id = ?', [vocabId]);
  if (!v) throw notFound();
  const tl = user.translation_lang ?? 'en';
  const open = await openWordIds(user, q);
  const pending = await isPending(user, vocabId, q);

  const noteRow = await get<{ note: string; mnemonic: string; updated_at: string }>(q, 'SELECT note, mnemonic, updated_at FROM word_notes WHERE user_id = ? AND vocab_id = ?', [user.id, vocabId]);
  const favorite = Boolean(await get(q, 'SELECT 1 AS x FROM word_favorites WHERE user_id = ? AND vocab_id = ?', [user.id, vocabId]));
  const base = { id: v.id, lang: v.lang, pending, favorite, note: noteRow ? { note: noteRow.note, mnemonic: noteRow.mnemonic, updatedAt: noteRow.updated_at } : null };
  if (pending)
    // The user's own note and favourite are theirs; everything that teaches the meaning waits until they've tried the word.
    return { ...base, senses: null, memoryAids: [], savedAids: [], srs: [], history: [], mistakes: [], related: [], similar: [], personalExamples: [] };

  const saved = new Set((await all<{ aid_id: string }>(q, 'SELECT aid_id FROM saved_memory_aids WHERE user_id = ?', [user.id])).map((r) => r.aid_id));
  const aids = (await all<AidRow>(q, 'SELECT id, kind, verified, content, source FROM memory_aids WHERE vocab_id = ? ORDER BY sort, id', [vocabId])).map((r) => aidOut(r, saved));

  const srs = await all<{ direction: string; due: string; state: number; reps: number; lapses: number; last_review: string | null; suspended: number }>(
    q, 'SELECT direction, due, state, reps, lapses, last_review, suspended FROM srs_cards WHERE user_id = ? AND vocab_id = ? ORDER BY due', [user.id, vocabId]);

  const daily = await all<{ verdict: string; answer: string; created_at: string }>(q,
    'SELECT verdict, answer, created_at FROM word_attempts WHERE user_id = ? AND vocab_id = ? ORDER BY created_at DESC LIMIT 30', [user.id, vocabId]);
  const practice = await all<{ exercise: string; answer: string; expected: string; correct: number; created_at: string }>(q,
    'SELECT exercise, answer, expected, correct, created_at FROM practice_answers WHERE user_id = ? AND vocab_id = ? ORDER BY created_at DESC LIMIT 30', [user.id, vocabId]);
  const reviews = await all<{ grade: number; direction: string; reviewed_at: string }>(q,
    'SELECT grade, direction, reviewed_at FROM srs_reviews WHERE user_id = ? AND vocab_id = ? ORDER BY reviewed_at DESC LIMIT 30', [user.id, vocabId]);
  const history = [
    ...daily.map((d) => ({ at: d.created_at, source: 'daily' as const, kind: d.verdict, correct: d.verdict === 'revealed' ? null : d.verdict === 'correct' })),
    ...practice.map((p) => ({ at: p.created_at, source: 'practice' as const, kind: p.exercise, correct: Boolean(p.correct) })),
    ...reviews.map((r) => ({ at: r.reviewed_at, source: 'flashcard' as const, kind: r.direction, correct: r.grade > 1, grade: r.grade })),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 30);
  const mistakes = [
    ...daily.filter((d) => d.verdict === 'incorrect').map((d) => ({ at: d.created_at, source: 'daily' as const, answer: d.answer, expected: null as string | null, exercise: null as string | null })),
    ...practice.filter((p) => !p.correct).map((p) => ({ at: p.created_at, source: 'practice' as const, answer: p.answer, expected: p.expected, exercise: p.exercise })),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 10);

  // Related and similar words: same language, never today's open words (their meanings would leak through the gloss).
  const lemmaChars = [...new Set([...v.lemma].filter((ch) => CJK.test(ch)))];
  const seen = new Set((await all<{ vocab_id: string }>(q, 'SELECT vocab_id FROM user_vocab WHERE user_id = ? AND vocab_id LIKE ?', [user.id, `${v.lang}:%`])).map((r) => r.vocab_id));
  const pool = await all<{ id: string; lemma: string; reading: string | null; translations: string; freq_rank: number | null; pos: string }>(q,
    'SELECT id, lemma, reading, translations, freq_rank, pos FROM vocabulary WHERE lang = ? AND id <> ? ORDER BY freq_rank IS NULL, freq_rank', [v.lang, v.id]);
  const card = (r: (typeof pool)[number], reason: string) => ({ id: r.id, lemma: r.lemma, reading: r.reading, pos: r.pos, gloss: gloss(r.translations, tl), seen: seen.has(r.id), reason });
  const usable = pool.filter((r) => !open.has(r.id) && r.lemma !== v.lemma);
  const related: ReturnType<typeof card>[] = [];
  if (lemmaChars.length) for (const r of usable) { if (related.length >= 8) break; if (lemmaChars.some((ch) => r.lemma.includes(ch))) related.push(card(r, 'character')); }
  const firstEn = (json<Record<string, string[]>>(v.translations, {}).en ?? [])[0]?.toLowerCase();
  if (firstEn) for (const r of usable) {
    if (related.length >= 10) break;
    if (!related.some((x) => x.id === r.id) && (json<Record<string, string[]>>(r.translations, {}).en ?? [])[0]?.toLowerCase() === firstEn) related.push(card(r, 'meaning'));
  }
  const similar: ReturnType<typeof card>[] = [];
  if (v.lang === 'zh' || v.lang === 'ja') {
    const key = toneless(v.reading);
    if (key) for (const r of usable) { if (similar.length >= 6) break; if (toneless(r.reading) === key) similar.push(card(r, 'sound')); }
    // Shape: words whose character shares a written component listed in a memory aid (hand-checked decompositions).
    const parts = new Set(aids.flatMap((a) => (a.kind === 'components' ? (a.parts as { part: string }[]) : []).map((p) => p.part)).filter((p) => CJK.test(p) || /[\u2e80-\u2fdf]/u.test(p)));
    if (parts.size) {
      const others = await all<{ vocab_id: string; content: string }>(q, "SELECT vocab_id, content FROM memory_aids WHERE lang = ? AND kind = 'components' AND vocab_id <> ?", [v.lang, v.id]);
      const shapeIds = new Set(others.filter((o) => (json<{ parts?: { part: string }[] }>(o.content, {}).parts ?? []).some((p) => parts.has(p.part))).map((o) => o.vocab_id));
      for (const r of usable) { if (similar.length >= 10) break; if (shapeIds.has(r.id) && !similar.some((x) => x.id === r.id)) similar.push(card(r, 'shape')); }
    }
  } else {
    const l = v.lemma.toLowerCase();
    for (const r of usable) { if (similar.length >= 6) break; if (l.length >= 3 && editDistance1(l, r.lemma.toLowerCase())) similar.push(card(r, 'spelling')); }
  }

  const personalExamples = await all<{ id: string; text: string; intended_translation: string; day: string }>(q,
    'SELECT id, text, intended_translation, day FROM sentences WHERE author_id = ? AND vocab_id = ? ORDER BY day DESC', [user.id, vocabId]);

  return {
    ...base,
    senses: v.senses ? json<Sense[] | null>(v.senses, null) : null,
    memoryAids: aids,
    savedAids: aids.filter((a) => a.saved).map((a) => a.id),
    srs: srs.map((s) => ({ direction: s.direction, due: s.due, state: s.state, reps: s.reps, lapses: s.lapses, lastReview: s.last_review, suspended: Boolean(s.suspended) })),
    history, mistakes, related, similar,
    personalExamples: personalExamples.map((s) => ({ id: s.id, text: s.text, translation: s.intended_translation, day: s.day })),
  };
}

async function requireVocab(vocabId: string) {
  if (!(await get(db(), 'SELECT 1 AS x FROM vocabulary WHERE id = ?', [vocabId]))) throw notFound();
}

/** Private note + own mnemonic. Both empty = delete. */
export async function saveNote(userId: string, vocabId: string, note: string, mnemonic: string) {
  await requireVocab(vocabId);
  if (!note.trim() && !mnemonic.trim()) {
    await run(db(), 'DELETE FROM word_notes WHERE user_id = ? AND vocab_id = ?', [userId, vocabId]);
    return null;
  }
  const at = now();
  await run(db(), `INSERT INTO word_notes (user_id, vocab_id, note, mnemonic, updated_at) VALUES (?, ?, ?, ?, ?)
                   ON CONFLICT(user_id, vocab_id) DO UPDATE SET note = excluded.note, mnemonic = excluded.mnemonic, updated_at = excluded.updated_at`,
    [userId, vocabId, note, mnemonic, at]);
  return { note, mnemonic, updatedAt: at };
}

export async function setFavorite(userId: string, vocabId: string, on: boolean) {
  await requireVocab(vocabId);
  if (on) await run(db(), 'INSERT OR IGNORE INTO word_favorites (user_id, vocab_id, created_at) VALUES (?, ?, ?)', [userId, vocabId, now()]);
  else await run(db(), 'DELETE FROM word_favorites WHERE user_id = ? AND vocab_id = ?', [userId, vocabId]);
}

export async function setAidSaved(userId: string, vocabId: string, aidId: string, on: boolean) {
  if (!(await get(db(), 'SELECT 1 AS x FROM memory_aids WHERE id = ? AND vocab_id = ?', [aidId, vocabId]))) throw notFound();
  if (on) await run(db(), 'INSERT OR IGNORE INTO saved_memory_aids (user_id, aid_id, created_at) VALUES (?, ?, ?)', [userId, aidId, now()]);
  else await run(db(), 'DELETE FROM saved_memory_aids WHERE user_id = ? AND aid_id = ?', [userId, aidId]);
}

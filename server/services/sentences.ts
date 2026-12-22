import { all, get, run, id, now, json, tx, db } from '../db.ts';
import { dayInTz } from '../../shared/dates.ts';
import { findWordInSentence } from '../../shared/text.ts';
import type { LangCode } from '../../shared/languages.ts';
import { bad, conflict } from '../http.ts';
import type { AuthUser } from '../auth.ts';
import { awardXp, maybeCompleteDay, takeAiQuota } from './progress.ts';
import { notifyChallenges } from './notifications.ts';
import { ensureAssignment, type VocabRow } from './words.ts';
import { checkGrammar, getProvider, type GrammarFeedback } from '../ai/index.ts';
import { scriptProblem } from '../../shared/ime/script.ts';

/** Mandarin sentences must be written in characters (not pinyin), Japanese ones in kana/kanji (not romaji). */
export function assertScript(lang: LangCode, text: string) {
  const problem = scriptProblem(lang, text);
  if (problem) throw bad(problem);
}

async function todaysWord(user: AuthUser, lang: LangCode, vocabId: string) {
  const { assignmentId, day } = await ensureAssignment(user, lang);
  const row = await get<VocabRow>(db(), 'SELECT v.* FROM daily_words dw JOIN vocabulary v ON v.id = dw.vocab_id WHERE dw.assignment_id = ? AND dw.vocab_id = ?', [assignmentId, vocabId]);
  if (!row) throw bad('word_not_assigned_today');
  return { row, day };
}

export function detectWord(lang: LangCode, text: string, row: VocabRow) {
  return findWordInSentence(lang, text, { lemma: row.lemma, forms: json<string[]>(row.forms, []), traditional: row.traditional ?? undefined, reading: row.reading ?? undefined, pos: row.pos });
}

/** Pre-submission check: word presence (deterministic) + optional AI grammar feedback. Nothing is saved. */
export async function checkSentence(user: AuthUser, lang: LangCode, vocabId: string, text: string, intended: string, wantGrammar: boolean) {
  assertScript(lang, text);
  const { row, day } = await todaysWord(user, lang, vocabId);
  const word = detectWord(lang, text, row);
  let grammar: GrammarFeedback | null = null;
  let grammarStatus: 'ok' | 'unavailable' | 'quota' | 'error' | 'skipped' = 'skipped';
  if (wantGrammar) {
    if (!getProvider()) grammarStatus = 'unavailable';
    else if (!(await takeAiQuota(db(), user.id, 'grammar', day))) grammarStatus = 'quota';
    else {
      try {
        grammar = await checkGrammar({ sentence: text, lang, requiredWord: row.lemma, intendedMeaning: intended || undefined, explainIn: user.ui_lang });
        grammarStatus = 'ok';
      } catch {
        grammarStatus = 'error';
      }
    }
  }
  return { word, grammar, grammarStatus };
}

export async function submitSentence(
  user: AuthUser, lang: LangCode,
  input: { vocabId: string; text: string; originalText: string; intendedTranslation: string; feedback: GrammarFeedback | null },
) {
  assertScript(lang, input.text);
  const { row, day } = await todaysWord(user, lang, input.vocabId);
  const q = db();
  const existing = await get(q, 'SELECT id FROM sentences WHERE author_id = ? AND lang = ? AND day = ?', [user.id, lang, day]);
  if (existing) throw conflict('sentence_already_submitted');
  const word = detectWord(lang, input.text, row);
  const sid = id();
  let attached: Awaited<ReturnType<typeof attachToOpenMatches>> = [];
  await tx(q, async (t) => {
    const n = await run(
      t,
      `INSERT OR IGNORE INTO sentences (id, author_id, lang, day, vocab_id, text, original_text, intended_translation, translation_lang, word_found, feedback, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [sid, user.id, lang, day, row.id, input.text, input.originalText || input.text, input.intendedTranslation, user.translation_lang, word.found ? 1 : 0,
        input.feedback ? JSON.stringify(input.feedback) : null, now()],
    );
    if (!n) throw conflict('sentence_already_submitted');
    await awardXp(t, user.id, 'sentence_submitted', `${lang}:${day}`, day);
    await maybeCompleteDay(t, user.id, lang, day);
    attached = await attachToOpenMatches(t, user.id, lang, sid);
  });
  if (attached.length) notifyChallenges(async () => attached);
  return { id: sid, wordFound: word.found };
}

/** Attach the sentence to every match where this user is the author and the group's day is still today. Returns those links. */
async function attachToOpenMatches(t: Parameters<typeof run>[0], userId: string, lang: string, sentenceId: string) {
  const links = await all<{ match_id: string; group_id: string; author_id: string; translator_id: string; day: string; timezone: string }>(
    t, `SELECT l.match_id, m.group_id, l.author_id, l.translator_id, m.day, g.timezone FROM match_links l JOIN matches m ON m.id = l.match_id JOIN groups g ON g.id = m.group_id
         WHERE l.author_id = ? AND l.sentence_id IS NULL AND m.lang = ?`, [userId, lang],
  );
  const attached: typeof links = [];
  for (const l of links)
    if (dayInTz(l.timezone) === l.day && await run(t, 'UPDATE match_links SET sentence_id = ? WHERE match_id = ? AND author_id = ? AND sentence_id IS NULL', [sentenceId, l.match_id, userId])) attached.push(l);
  return attached;
}

export async function todaysSentence(user: AuthUser, lang: LangCode) {
  const day = dayInTz(user.timezone);
  const s = await get<{ id: string; text: string; original_text: string; intended_translation: string; vocab_id: string; word_found: number; feedback: string | null; created_at: string }>(
    db(), 'SELECT id, text, original_text, intended_translation, vocab_id, word_found, feedback, created_at FROM sentences WHERE author_id = ? AND lang = ? AND day = ?', [user.id, lang, day],
  );
  return s ? { id: s.id, text: s.text, originalText: s.original_text, intendedTranslation: s.intended_translation, vocabId: s.vocab_id, wordFound: !!s.word_found, feedback: json(s.feedback, null), createdAt: s.created_at } : null;
}

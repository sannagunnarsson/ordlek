// Reports about words, translations, examples and answer checks, and what an administrator decides about them.
// A report never changes anything by itself: no answer becomes right and no points are given until a person approves it,
// and approval only affects later answers.
import { all, batch, db, get, id, json, now, run } from '../db.ts';
import { bad, conflict, notFound } from '../http.ts';
import type { AuthUser } from '../auth.ts';
import { isLang, type TranslationLang } from '../../shared/languages.ts';
import { normalizeAnswer } from '../../shared/text.ts';
import type { ReportCategory, ReportStatus } from '../../shared/reports.ts';
import { withPrimary, type Sense } from '../scripts/seed-lib.ts';
import { acceptFor, reloadAccepted } from './accept.ts';
import { sentenceById } from './sentence-catalog.ts';
import { resetVocabCache } from './vocab-cache.ts';

export interface NewReport { category: ReportCategory; vocabId: string; sentenceId: string; lang: string; exercise: string; answer: string; verdict: string; comment: string | null }

interface WordRow { id: string; lang: string; lemma: string; pos: string; level: string; translations: string; senses: string | null }
const wordRow = (vocabId: string) => get<WordRow>(db(), 'SELECT id, lang, lemma, pos, level, translations, senses FROM vocabulary WHERE id = ?', [vocabId]);

/** Stores a report. What the word is, its level and its current translation are read here, not taken from the client. */
export async function createReport(user: AuthUser, r: NewReport) {
  let lang = r.lang, level = '', expected = '';
  if (r.vocabId) {
    const w = await wordRow(r.vocabId);
    if (!w) throw bad('invalid_field', { field: 'vocabId' });
    const t = json<Record<string, string[]>>(w.translations, {});
    lang = w.lang; level = w.level; expected = (t[user.translation_lang]?.length ? t[user.translation_lang] : t.en ?? []).slice(0, 3).join(', ');
  }
  if (r.sentenceId) {
    const s = isLang(lang) ? sentenceById(lang, r.sentenceId) : undefined;
    if (!s) throw bad('invalid_field', { field: 'sentenceId' });
    expected ||= (s.translations[user.translation_lang]?.[0] ?? s.translations.en?.[0] ?? '').slice(0, 300);
  }
  if (!r.vocabId && !r.sentenceId) throw bad('missing_field', { field: 'vocabId' });
  if (r.category === 'answer' && !r.answer.trim()) throw bad('missing_field', { field: 'answer' });
  // The same report again only adds a comment that was missing; a decided report is not reopened.
  await run(db(), `INSERT INTO content_reports (id, user_id, category, vocab_id, sentence_id, lang, translation_lang, level, exercise, answer, expected, verdict, comment, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                   ON CONFLICT(user_id, category, vocab_id, sentence_id, answer) DO UPDATE SET comment = COALESCE(excluded.comment, content_reports.comment) WHERE content_reports.status = 'open'`,
    [id(), user.id, r.category, r.vocabId, r.sentenceId, lang, user.translation_lang, level, r.exercise, r.answer.trim().toLowerCase(), expected, r.verdict, r.comment, now()]);
}

export async function listReports(f: { status: ReportStatus | 'all'; lang?: string; category?: ReportCategory }) {
  const where: string[] = [], args: string[] = [];
  if (f.status !== 'all') (where.push('r.status = ?'), args.push(f.status));
  if (f.lang) (where.push('r.lang = ?'), args.push(f.lang));
  if (f.category) (where.push('r.category = ?'), args.push(f.category));
  const cond = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [rows, top] = await Promise.all([
    all<Record<string, string | null> & { vocab_id: string; translations: string | null }>(db(),
      `SELECT r.id, r.category, r.vocab_id, r.sentence_id, r.lang, r.translation_lang, r.level, r.exercise, r.answer, r.expected, r.verdict, r.comment, r.status, r.created_at, v.lemma, v.pos, v.translations,
              COALESCE(NULLIF(u.display_name, ''), u.username) AS reporter
         FROM content_reports r JOIN users u ON u.id = r.user_id LEFT JOIN vocabulary v ON v.id = r.vocab_id ${cond} ORDER BY r.created_at DESC LIMIT 100`, args),
    all<{ vocab_id: string; lemma: string; lang: string; n: number }>(db(),
      `SELECT r.vocab_id, v.lemma, r.lang, COUNT(*) AS n FROM content_reports r JOIN vocabulary v ON v.id = r.vocab_id ${cond} GROUP BY r.vocab_id HAVING COUNT(*) > 1 ORDER BY n DESC, v.lemma LIMIT 10`, args),
  ]);
  return {
    top: top.map((t) => ({ vocabId: t.vocab_id, lemma: t.lemma, lang: t.lang, count: Number(t.n) })),
    reports: await Promise.all(rows.map(async (r) => {
      const tl = r.translation_lang as TranslationLang;
      return {
        id: r.id, category: r.category, vocabId: r.vocab_id || null, lemma: r.lemma, pos: r.pos, sentenceId: r.sentence_id || null, sentence: r.sentence_id && isLang(r.lang!) ? sentenceById(r.lang, r.sentence_id)?.text ?? null : null,
        lang: r.lang, translationLang: tl, level: r.level, exercise: r.exercise, answer: r.answer, expected: r.expected, verdict: r.verdict, comment: r.comment, status: r.status, at: r.created_at, reporter: r.reporter,
        shown: json<Record<string, string[]>>(r.translations, {})[tl] ?? [], alsoAccepted: r.vocab_id ? (await acceptFor(r.vocab_id))?.[tl] ?? [] : [],
      };
    })),
  };
}

export type Decision = { action: 'accept' | 'primary'; value: string } | { action: 'reject' | 'resolve' };

/** An administrator's decision. Approving also closes every open report that asked for the same thing. */
export async function decideReport(admin: AuthUser, reportId: string, d: Decision) {
  const r = await get<{ vocab_id: string; translation_lang: TranslationLang; answer: string; status: string }>(db(), 'SELECT vocab_id, translation_lang, answer, status FROM content_reports WHERE id = ?', [reportId]);
  if (!r) throw notFound();
  if (r.status !== 'open') throw conflict('report_already_decided');
  const at = now();
  const close = (status: ReportStatus) => ({ sql: "UPDATE content_reports SET status = ?, decided_by = ?, decided_at = ? WHERE id = ? AND status = 'open'", args: [status, admin.id, at, reportId] });
  if (!('value' in d)) {
    await batch(db(), [close(d.action === 'reject' ? 'rejected' : 'resolved')]);
    return;
  }
  const w = r.vocab_id ? await wordRow(r.vocab_id) : undefined;
  if (!w) throw conflict('report_has_no_word');
  const value = d.value.trim().replace(/\s+/g, ' ');
  if (!normalizeAnswer(value, r.translation_lang)) throw bad('invalid_field', { field: 'value' });
  const same = { sql: "UPDATE content_reports SET status = 'approved', decided_by = ?, decided_at = ? WHERE vocab_id = ? AND translation_lang = ? AND answer = ? AND category = 'answer' AND status = 'open'", args: [admin.id, at, r.vocab_id, r.translation_lang, value.toLowerCase()] };
  const add = { sql: 'INSERT OR IGNORE INTO vocab_corrections (id, vocab_id, translation_lang, kind, value, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', args: [id(), r.vocab_id, r.translation_lang, d.action, value, admin.id, at] };
  if (d.action === 'accept') await batch(db(), [add, close('approved'), same]);
  else {
    const next = withPrimary({ pos: w.pos, translations: json<Record<string, string[]>>(w.translations, {}), senses: json<Sense[] | undefined>(w.senses, undefined) }, r.translation_lang, value);
    await batch(db(), [
      // one translation is shown first: a newer choice replaces the older one
      { sql: "DELETE FROM vocab_corrections WHERE vocab_id = ? AND translation_lang = ? AND kind = 'primary'", args: [r.vocab_id, r.translation_lang] },
      add, close('approved'), same,
      { sql: 'UPDATE vocabulary SET translations = ?, senses = ? WHERE id = ?', args: [JSON.stringify(next.translations), next.senses ? JSON.stringify(next.senses) : null, r.vocab_id] },
    ]);
  }
  reloadAccepted();
  resetVocabCache();
}

/** Corrections in force, newest first, so a mistake can be found and undone. */
export async function listCorrections() {
  return (await all<{ id: string; vocab_id: string; lemma: string | null; translation_lang: string; kind: string; value: string; created_at: string }>(db(),
    'SELECT c.id, c.vocab_id, v.lemma, c.translation_lang, c.kind, c.value, c.created_at FROM vocab_corrections c LEFT JOIN vocabulary v ON v.id = c.vocab_id ORDER BY c.created_at DESC LIMIT 100'))
    .map((c) => ({ id: c.id, vocabId: c.vocab_id, lemma: c.lemma, translationLang: c.translation_lang, kind: c.kind, value: c.value, at: c.created_at }));
}
/** Undoes an extra accepted answer. (A translation shown first is changed by choosing another one.) */
export async function removeCorrection(correctionId: string) {
  if (!(await run(db(), "DELETE FROM vocab_corrections WHERE id = ? AND kind = 'accept'", [correctionId]))) throw notFound();
  reloadAccepted();
}

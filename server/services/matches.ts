import type { InStatement } from '@libsql/client';
import { all, get, run, id, now, json, tx, db, batch, type Q } from '../db.ts';
import { addDays, dayInTz, isoWeek, msUntilNextDay } from '../../shared/dates.ts';
import { planMatches, pairKey, type MatchPlayer } from '../../shared/matchmaking.ts';
import { pointRecipient, rankStandings } from '../../shared/progression.ts';
import { normalizeSentence } from '../../shared/text.ts';
import type { LangCode } from '../../shared/languages.ts';
import { bad, conflict, forbidden, notFound } from '../http.ts';
import type { AuthUser } from '../auth.ts';
import { awardXp, takeAiQuota } from './progress.ts';
import { getProvider, gradeTranslation } from '../ai/index.ts';
import { challengeKey, notifyChallenges, notifyResponse, notifyVerdict, resolveNotifications } from './notifications.ts';

interface GroupRow { id: string; name: string; timezone: string; allow_mixed_languages: number; lang: string | null }

export async function requireMember(q: Q, groupId: string, userId: string) {
  const m = await get<{ role: string }>(q, 'SELECT role FROM group_members WHERE group_id = ? AND user_id = ?', [groupId, userId]);
  if (!m) throw forbidden('not_a_member');
  return m.role as 'owner' | 'admin' | 'member';
}

/** The language a member plays in this group: the group language, or their active language. */
async function memberLangs(q: Q, g: GroupRow): Promise<(MatchPlayer & { active: string | null })[]> {
  const rows = await all<{ user_id: string; active_lang: string | null; langs: string | null; last_active_day: string | null }>(
    q, `SELECT m.user_id, u.active_lang, u.last_active_day, (SELECT group_concat(lang) FROM user_languages ul WHERE ul.user_id = m.user_id) AS langs
          FROM group_members m JOIN users u ON u.id = m.user_id WHERE m.group_id = ?`, [g.id],
  );
  const out: (MatchPlayer & { active: string | null })[] = [];
  for (const r of rows) {
    const langs = (r.langs ?? '').split(',').filter(Boolean);
    const lang = g.allow_mixed_languages ? (r.active_lang && langs.includes(r.active_lang) ? r.active_lang : langs[0]) : g.lang;
    if (lang && langs.includes(lang)) out.push({ userId: r.user_id, lang: lang as LangCode, active: r.last_active_day });
  }
  return out;
}

/**
 * Lazily create today's matches for a group (idempotent). Eligible: members who learn a compatible language
 * and were active in the last 7 days. Players who show up after matches were made are matched among themselves.
 * `viewerId`: the member whose visit triggers this (they see their own challenge at once, so it is not pushed to them).
 */
export async function ensureGroupDay(groupId: string, viewerId?: string) {
  const q = db();
  const g = await get<GroupRow>(q, 'SELECT id, name, timezone, allow_mixed_languages, lang FROM groups WHERE id = ?', [groupId]);
  if (!g) throw notFound();
  const day = dayInTz(g.timezone);
  const cutoff = addDays(day, -7);
  // These three only need the group's day, so they run concurrently (one network round trip instead of three).
  const [langs, alreadyRows, dayRow] = await Promise.all([
    memberLangs(q, g),
    all<{ uid: string }>(q, `SELECT l.author_id AS uid FROM match_links l JOIN matches m ON m.id = l.match_id WHERE m.group_id = ? AND m.day = ?`, [groupId, day]),
    get(q, 'SELECT 1 FROM group_days WHERE group_id = ? AND day = ?', [groupId, day]),
  ]);
  const players = langs.filter((p) => p.active && p.active >= cutoff);
  const already = new Set(alreadyRows.map((r) => r.uid));
  const pending = players.filter((p) => !already.has(p.userId));
  if (dayRow && pending.length < 2) return day;

  const history = new Map<string, number>();
  for (const r of await all<{ a: string; b: string }>(
    q, `SELECT l.author_id AS a, l.translator_id AS b FROM match_links l JOIN matches m ON m.id = l.match_id WHERE m.group_id = ? AND m.day >= ?`, [groupId, addDays(day, -14)],
  )) history.set(pairKey(r.a, r.b), (history.get(pairKey(r.a, r.b)) ?? 0) + 1);
  // The same two people in two of their groups on one day would share one sentence and its answer: avoid that when possible.
  const ids = pending.map((p) => p.userId);
  const inList = ids.map(() => '?').join(',');
  const blocked = new Set<string>();
  if (ids.length > 1) {
    for (const r of await all<{ a: string; b: string }>(q, `SELECT blocker_id AS a, blocked_id AS b FROM user_blocks WHERE blocker_id IN (${inList}) AND blocked_id IN (${inList})`, [...ids, ...ids])) blocked.add(pairKey(r.a, r.b));
    for (const r of await all<{ a: string; b: string }>(q, `SELECT l.author_id AS a, l.translator_id AS b FROM match_links l JOIN matches m ON m.id = l.match_id WHERE m.group_id <> ? AND m.day = ? AND l.author_id IN (${inList})`, [groupId, day, ...ids])) {
      if (ids.includes(r.b)) history.set(pairKey(r.a, r.b), (history.get(pairKey(r.a, r.b)) ?? 0) + 3);
    }
  }
  const plan = planMatches(pending, history, `${groupId}:${day}:${already.size}`, 60, blocked);

  // One atomic batch (a single round trip, so the database's write lock is not held across network round trips).
  // Concurrent passes are safe: each match is inserted only if none of its players already has an exchange in this
  // group today, and the author's sentence is looked up inside the batch, so one written meanwhile is attached.
  const authors = [...new Set(plan.matches.flatMap((m) => m.links.map((l) => l.author)))];
  const tz = new Map(authors.length
    ? (await all<{ id: string; timezone: string }>(q, `SELECT id, timezone FROM users WHERE id IN (${authors.map(() => '?').join(',')})`, authors)).map((r) => [r.id, r.timezone])
    : []);
  const stmts: InStatement[] = [];
  const made: string[] = [];
  if (!dayRow) stmts.push({ sql: 'INSERT OR IGNORE INTO group_days (group_id, day, created_at, notes) VALUES (?, ?, ?, ?)', args: [groupId, day, now(), '[]'] });
  for (const m of plan.matches) {
    const mid = id();
    made.push(mid);
    stmts.push({
      sql: `INSERT INTO matches (id, group_id, day, week, lang, kind, created_at) SELECT ?, ?, ?, ?, ?, ?, ?
             WHERE NOT EXISTS (SELECT 1 FROM match_links l JOIN matches m ON m.id = l.match_id
                                WHERE m.group_id = ? AND m.day = ? AND l.author_id IN (${m.members.map(() => '?').join(',')}))`,
      args: [mid, groupId, day, isoWeek(day), m.lang, m.kind, now(), groupId, day, ...m.members],
    });
    for (const l of m.links) {
      stmts.push({
        sql: `INSERT INTO match_links (match_id, author_id, translator_id, sentence_id)
              SELECT ?, ?, ?, (SELECT id FROM sentences WHERE author_id = ? AND lang = ? AND day = ?) WHERE EXISTS (SELECT 1 FROM matches WHERE id = ?)`,
        args: [mid, l.author, l.translator, l.author, m.lang, dayInTz(tz.get(l.author) ?? 'UTC'), mid],
      });
    }
  }
  stmts.push({ sql: 'UPDATE group_days SET notes = ? WHERE group_id = ? AND day = ?', args: [JSON.stringify(plan.unmatched), groupId, day] });
  if (plan.matches.length) stmts.push({ sql: 'UPDATE groups SET last_activity_at = ? WHERE id = ?', args: [now(), groupId] });
  await batch(q, stmts);
  // Sentences written before the match existed are challenges now. (A sentence written later: services/sentences.ts.)
  if (made.length) notifyChallenges(() => all(q, `SELECT l.match_id, m.group_id, m.day, l.author_id, l.translator_id FROM match_links l JOIN matches m ON m.id = l.match_id
      WHERE l.match_id IN (${made.map(() => '?').join(',')}) AND l.sentence_id IS NOT NULL`, made), viewerId);
  return day;
}

interface LinkRow {
  match_id: string; group_id: string; day: string; week: string; lang: string; kind: string;
  author_id: string; translator_id: string; sentence_id: string | null;
}

async function linkForTranslation(q: Q, translationId: string) {
  const r = await get<LinkRow & { translation_text: string; translation_lang: string }>(
    q, `SELECT t.text AS translation_text, t.translation_lang, m.id AS match_id, m.group_id, m.day, m.week, m.lang, m.kind, l.author_id, l.translator_id, l.sentence_id
          FROM translations t JOIN matches m ON m.id = t.match_id JOIN match_links l ON l.match_id = m.id AND l.translator_id = t.translator_id
         WHERE t.id = ?`, [translationId],
  );
  if (!r) throw notFound();
  return r;
}

async function currentEvaluation(q: Q, translationId: string) {
  return get<{ id: string; method: string; verdict: string; explanation: string | null; suggested: string | null; mistakes: string; confidence: number | null; created_at: string }>(
    q, 'SELECT * FROM evaluations WHERE translation_id = ? AND is_current = 1', [translationId],
  );
}

/** Insert a new current evaluation and move points to match it. Idempotent per evaluation id. */
async function recordEvaluation(
  t: Q, translationId: string,
  e: { method: string; verdict: 'correct' | 'incorrect' | 'pending'; explanation?: string | null; suggested?: string | null; mistakes?: unknown[]; confidence?: number | null; decidedBy?: string | null; model?: string | null },
) {
  const link = await linkForTranslation(t, translationId);
  await run(t, 'UPDATE evaluations SET is_current = 0 WHERE translation_id = ?', [translationId]);
  const evalId = id();
  await run(t, `INSERT INTO evaluations (id, translation_id, method, verdict, explanation, suggested, mistakes, confidence, decided_by, model, is_current, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    [evalId, translationId, e.method, e.verdict, e.explanation ?? null, e.suggested ?? null, JSON.stringify(e.mistakes ?? []), e.confidence ?? null, e.decidedBy ?? null, e.model ?? null, now()]);
  await applyScore(t, link, translationId, evalId, e.verdict);
  return evalId;
}

async function applyScore(t: Q, link: LinkRow, translationId: string, evalId: string, verdict: 'correct' | 'incorrect' | 'pending') {
  // The same translator translating the same sentence again in another group (author reused it) earns/costs nobody a point.
  const repeat = link.sentence_id
    ? await get(t, `SELECT 1 FROM translations x JOIN translations me ON me.id = ? WHERE x.sentence_id = me.sentence_id AND x.translator_id = me.translator_id AND x.id <> me.id AND (x.created_at < me.created_at OR (x.created_at = me.created_at AND x.id < me.id))`, [translationId])
    : undefined;
  const desired = verdict === 'pending' || repeat ? null : pointRecipient(verdict, link.author_id, link.translator_id);
  const nets = await all<{ user_id: string; net: number }>(t, 'SELECT user_id, SUM(points) AS net FROM score_events WHERE translation_id = ? GROUP BY user_id', [translationId]);
  const ins = (userId: string, points: 1 | -1, reason: string, ref: string) =>
    run(t, `INSERT OR IGNORE INTO score_events (id, ref, group_id, match_id, translation_id, user_id, points, reason, day, week, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id(), ref, link.group_id, link.match_id, translationId, userId, points, reason, link.day, link.week, now()]);
  for (const n of nets) if (Number(n.net) > 0 && n.user_id !== desired) await ins(n.user_id, -1, 'verdict_changed', `${evalId}:revoke:${n.user_id}`);
  if (desired && Number(nets.find((n) => n.user_id === desired)?.net ?? 0) <= 0) {
    await ins(desired, 1, desired === link.translator_id ? 'translated_correctly' : 'stumped_opponent', `${evalId}:award`);
  }
}

async function aiGrade(user: AuthUser, link: LinkRow, translation: string, kind: 'grade' | 'appeal', appeal?: { by: 'translator' | 'author'; reason: string; previousVerdict: string; previousExplanation: string }) {
  if (!getProvider()) return null;
  if (!(await takeAiQuota(db(), user.id, kind, dayInTz(user.timezone)))) return null;
  const s = await get<{ text: string; lang: string; intended_translation: string }>(db(), 'SELECT text, lang, intended_translation FROM sentences WHERE id = ?', [link.sentence_id]);
  if (!s) return null;
  const translator = await get<{ translation_lang: string; ui_lang: string }>(db(), 'SELECT translation_lang, ui_lang FROM users WHERE id = ?', [link.translator_id]);
  try {
    return await gradeTranslation({
      sentence: s.text, sentenceLang: s.lang, authorIntendedTranslation: s.intended_translation, learnerTranslation: translation,
      learnerTranslationLang: translator?.translation_lang ?? 'en', explainIn: translator?.ui_lang ?? 'en', appeal,
    });
  } catch {
    return null;
  }
}

export async function submitTranslation(user: AuthUser, matchId: string, text: string) {
  const q = db();
  const link = await get<LinkRow>(q, `SELECT m.id AS match_id, m.group_id, m.day, m.week, m.lang, m.kind, l.author_id, l.translator_id, l.sentence_id
                                         FROM match_links l JOIN matches m ON m.id = l.match_id WHERE l.match_id = ? AND l.translator_id = ?`, [matchId, user.id]);
  if (!link) throw notFound('no_translation_assigned');
  if (!link.sentence_id) throw conflict('sentence_not_ready');
  const tid = id();
  const s = await get<{ intended_translation: string }>(q, 'SELECT intended_translation FROM sentences WHERE id = ?', [link.sentence_id]);
  const exact = Boolean(s && normalizeSentence(s.intended_translation) === normalizeSentence(text));
  // Translation + its first evaluation are written atomically, so a crash during AI grading can never leave a
  // translation without an evaluation (it stays 'pending' and the author can still review it).
  let inserted = 0;
  await tx(q, async (t) => {
    inserted = await run(t, 'INSERT OR IGNORE INTO translations (id, sentence_id, match_id, translator_id, text, translation_lang, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [tid, link.sentence_id, matchId, user.id, text, user.translation_lang, now()]);
    if (!inserted) return;
    await recordEvaluation(t, tid, exact ? { method: 'exact_match', verdict: 'correct', explanation: null, confidence: 1 } : { method: 'pending', verdict: 'pending' });
    // One duel XP award per day, however many groups the user plays in (joining groups never multiplies XP).
    await awardXp(t, user.id, 'match_translation', `day:${dayInTz(user.timezone)}`, dayInTz(user.timezone));
  });
  if (!inserted) throw conflict('already_translated');
  let verdict: string = exact ? 'correct' : 'pending';
  if (!exact) {
    const g = await aiGrade(user, link, text, 'grade');
    if (g) {
      await tx(q, async (t) => {
        const cur = await currentEvaluation(t, tid);
        if (cur?.verdict !== 'pending') return; // the author reviewed it meanwhile
        await recordEvaluation(t, tid, { method: 'ai', verdict: g.verdict, explanation: g.explanation, suggested: g.suggested, mistakes: g.mistakes, confidence: g.confidence, model: getProvider()?.model });
        verdict = g.verdict;
      });
    }
  }
  resolveNotifications(user.id, challengeKey(matchId, link.author_id));
  notifyResponse(link, tid, verdict);
  return { translationId: tid };
}

/** Without AI, the author judges a pending translation. The translator can then appeal. */
export async function authorReview(user: AuthUser, translationId: string, verdict: 'correct' | 'incorrect') {
  const q = db();
  const link = await linkForTranslation(q, translationId);
  if (link.author_id !== user.id) throw forbidden();
  let evalId = '';
  await tx(q, async (t) => {
    const cur = await currentEvaluation(t, translationId);
    if (cur?.verdict !== 'pending') return;
    evalId = await recordEvaluation(t, translationId, { method: 'author', verdict, decidedBy: user.id });
  });
  if (!evalId) throw conflict('already_evaluated');
  resolveNotifications(user.id, `answer:${translationId}`);
  notifyVerdict(link, evalId, verdict, user.id);
}

export async function createAppeal(user: AuthUser, translationId: string, reason: string) {
  const q = db();
  const link = await linkForTranslation(q, translationId);
  const by = link.translator_id === user.id ? 'translator' : link.author_id === user.id ? 'author' : null;
  if (!by) throw forbidden();
  const cur = await currentEvaluation(q, translationId);
  if (!cur || cur.verdict === 'pending') throw conflict('nothing_to_appeal');
  // the appellant must be the one who lost the point
  const loser = cur.verdict === 'correct' ? link.author_id : link.translator_id;
  if (loser !== user.id) throw conflict('only_the_losing_side_can_appeal');
  const appealId = id();
  const n = await run(q, `INSERT OR IGNORE INTO appeals (id, translation_id, appellant_id, original_evaluation_id, reason, status, created_at) VALUES (?, ?, ?, ?, ?, 'needs_manual', ?)`,
    [appealId, translationId, user.id, cur.id, reason, now()]);
  if (!n) throw conflict('already_appealed');

  // One limited AI reassessment; otherwise (or if unsure) it goes to manual resolution.
  const g = await aiGrade(user, link, link.translation_text, 'appeal', { by, reason, previousVerdict: cur.verdict, previousExplanation: cur.explanation ?? '' });
  // The appeal is stored as 'needs_manual' up front, so an AI failure or crash leaves it resolvable by people.
  if (g && g.confidence >= 0.6) {
    let decided = '';
    await tx(q, async (t) => {
      const open = await get(t, `SELECT 1 FROM appeals WHERE id = ? AND status = 'needs_manual'`, [appealId]);
      if (!open) return; // resolved manually meanwhile
      const evalId = await recordEvaluation(t, translationId, { method: 'ai', verdict: g.verdict, explanation: g.explanation, suggested: g.suggested, mistakes: g.mistakes, confidence: g.confidence, model: getProvider()?.model });
      await run(t, `UPDATE appeals SET status = 'resolved', reassessment_evaluation_id = ?, final_evaluation_id = ?, resolved_by = 'ai', resolved_at = ? WHERE id = ? AND status = 'needs_manual'`, [evalId, evalId, now(), appealId]);
      decided = evalId;
    });
    if (decided && (g.verdict === 'correct' || g.verdict === 'incorrect')) notifyVerdict(link, decided, g.verdict, user.id);
  }
  return { appealId };
}

/**
 * Manual resolution: a group owner/admin who is not part of the exchange, any other member if there is no such admin,
 * or the opposing party conceding (they may only rule in the appellant's favour).
 */
export async function resolveAppeal(user: AuthUser, appealId: string, verdict: 'correct' | 'incorrect') {
  const q = db();
  const ap = await get<{ translation_id: string; appellant_id: string; status: string }>(q, 'SELECT translation_id, appellant_id, status FROM appeals WHERE id = ?', [appealId]);
  if (!ap) throw notFound();
  if (ap.status !== 'needs_manual') throw conflict('appeal_not_open');
  const link = await linkForTranslation(q, ap.translation_id);
  const parties = [link.author_id, link.translator_id];
  let method: 'admin' | 'concession';
  if (parties.includes(user.id)) {
    if (user.id === ap.appellant_id) throw forbidden('cannot_judge_own_appeal');
    const appellantWins = ap.appellant_id === link.translator_id ? 'correct' : 'incorrect';
    if (verdict !== appellantWins) throw forbidden('opponent_can_only_concede');
    method = 'concession';
  } else {
    const role = await requireMember(q, link.group_id, user.id);
    const neutralAdmins = await all<{ user_id: string }>(q, `SELECT user_id FROM group_members WHERE group_id = ? AND role IN ('owner','admin') AND user_id NOT IN (?, ?)`, [link.group_id, ...parties]);
    if (role === 'member' && neutralAdmins.length > 0) throw forbidden('admins_resolve_appeals');
    method = 'admin';
  }
  let done = '';
  await tx(q, async (t) => {
    // claim the appeal first; a concurrent resolver (or the AI pass) that got there first wins
    const claimed = await run(t, `UPDATE appeals SET status = 'resolved', resolved_by = ?, resolved_at = ? WHERE id = ? AND status = 'needs_manual'`, [user.id, now(), appealId]);
    if (!claimed) return;
    const evalId = await recordEvaluation(t, ap.translation_id, { method, verdict, decidedBy: user.id, explanation: null });
    await run(t, 'UPDATE appeals SET final_evaluation_id = ? WHERE id = ?', [evalId, appealId]);
    done = evalId;
  });
  if (!done) throw conflict('appeal_not_open');
  notifyVerdict(link, done, verdict, user.id);
}

// ---------------------------------------------------------------------------
// Read models (enforce hidden-answer rules here, server-side).

function evalOut(e: Awaited<ReturnType<typeof currentEvaluation>>) {
  return e ? { id: e.id, method: e.method, verdict: e.verdict, explanation: e.explanation, suggested: e.suggested, mistakes: json(e.mistakes, []), confidence: e.confidence, at: e.created_at } : null;
}

async function userCard(q: Q, uid: string) {
  return get<{ id: string; username: string; displayName: string; avatar: string; avatarColor: string }>(
    q, 'SELECT id, username, display_name AS displayName, avatar, avatar_color AS avatarColor FROM users WHERE id = ?', [uid]);
}

/** Everything the current user may see about one exchange (author → translator) in a match. */
export async function exchangeView(q: Q, viewerId: string, link: LinkRow, viewerHasFinished: boolean) {
  const isAuthor = link.author_id === viewerId;
  const isTranslator = link.translator_id === viewerId;
  // Independent reads run concurrently: on a remote database each one is a network round trip.
  const [s, tr] = await Promise.all([link.sentence_id
    ? get<{ id: string; text: string; intended_translation: string; vocab_id: string; word_found: number; lemma: string; reading: string | null }>(
      q, 'SELECT s.id, s.text, s.intended_translation, s.vocab_id, s.word_found, v.lemma, v.reading FROM sentences s JOIN vocabulary v ON v.id = s.vocab_id WHERE s.id = ?', [link.sentence_id])
    : undefined,
  get<{ id: string; text: string; created_at: string }>(q, 'SELECT id, text, created_at FROM translations WHERE match_id = ? AND translator_id = ?', [link.match_id, link.translator_id])]);
  const translated = Boolean(tr);
  // Visibility: author sees everything of their own; translator sees answer key only after submitting; others only after finishing their own.
  const canSeeSentence = isAuthor || isTranslator || viewerHasFinished;
  const canSeeResult = isAuthor ? translated : isTranslator ? translated : viewerHasFinished && translated;
  const [ev, appeals, reactions, author, translator] = await Promise.all([
    canSeeResult && tr ? currentEvaluation(q, tr.id) : undefined,
    canSeeResult && tr
    ? all<{ id: string; appellant_id: string; reason: string; status: string; created_at: string; resolved_at: string | null; original_evaluation_id: string; final_evaluation_id: string | null }>(
      q, 'SELECT id, appellant_id, reason, status, created_at, resolved_at, original_evaluation_id, final_evaluation_id FROM appeals WHERE translation_id = ? ORDER BY created_at', [tr.id])
    : [],
    s && canSeeResult ? all<{ emoji: string; n: number; mine: number }>(q, 'SELECT emoji, COUNT(*) AS n, SUM(user_id = ?) AS mine FROM sentence_reactions WHERE sentence_id = ? GROUP BY emoji', [viewerId, s.id]) : [],
    userCard(q, link.author_id),
    userCard(q, link.translator_id),
  ]);
  return {
    matchId: link.match_id,
    lang: link.lang,
    author,
    translator,
    role: isAuthor ? 'author' : isTranslator ? 'translator' : 'spectator',
    sentenceReady: Boolean(s),
    sentence: s && canSeeSentence ? { id: s.id, text: s.text, word: { id: s.vocab_id, lemma: s.lemma, reading: s.reading }, wordFound: !!s.word_found, intendedTranslation: canSeeResult || isAuthor ? s.intended_translation : null } : null,
    translation: tr && (isAuthor || isTranslator || canSeeResult) ? { id: tr.id, text: tr.text, at: tr.created_at } : translated ? { id: null, text: null, at: tr!.created_at } : null,
    evaluation: evalOut(ev),
    appeals: appeals.map((a) => ({ id: a.id, by: a.appellant_id, reason: a.reason, status: a.status, at: a.created_at, resolvedAt: a.resolved_at })),
    reactions: reactions.map((r) => ({ emoji: r.emoji, count: Number(r.n), mine: Number(r.mine) > 0 })),
  };
}

async function linksFor(q: Q, groupId: string, day: string) {
  return all<LinkRow>(q, `SELECT m.id AS match_id, m.group_id, m.day, m.week, m.lang, m.kind, l.author_id, l.translator_id, l.sentence_id
                            FROM matches m JOIN match_links l ON l.match_id = m.id WHERE m.group_id = ? AND m.day = ? ORDER BY m.created_at, l.author_id`, [groupId, day]);
}

/** Whether the viewer may see other players' answers for that group-day. */
async function viewerFinished(q: Q, viewerId: string, links: LinkRow[], groupDay: string, today: string) {
  if (groupDay < today) return true;
  const mine = links.filter((l) => l.translator_id === viewerId);
  if (mine.length === 0) return true; // not playing today: nothing to spoil
  const done = await Promise.all(mine.map((l) => get(q, 'SELECT 1 FROM translations WHERE match_id = ? AND translator_id = ?', [l.match_id, viewerId])));
  return done.every(Boolean);
}

export async function groupDayView(viewerId: string, groupId: string, day?: string) {
  const q = db();
  await requireMember(q, groupId, viewerId);
  const today = await ensureGroupDay(groupId, viewerId);
  const d = day ?? today;
  const cutoff = addDays(today, -7);
  const [[finished, exchanges], notes, eligible] = await Promise.all([
    (async () => {
      const links = await linksFor(q, groupId, d);
      const fin = await viewerFinished(q, viewerId, links, d, today);
      return [fin, await Promise.all(links.map((l) => exchangeView(q, viewerId, l, fin)))] as const;
    })(),
    get<{ notes: string }>(q, 'SELECT notes FROM group_days WHERE group_id = ? AND day = ?', [groupId, d]),
    (async () => {
      const g = await get<GroupRow>(q, 'SELECT id, name, timezone, allow_mixed_languages, lang FROM groups WHERE id = ?', [groupId]);
      return { tz: g!.timezone, n: (await memberLangs(q, g!)).filter((p) => p.active && p.active >= cutoff).length };
    })(),
  ]);
  return {
    day: d, today, viewerFinished: finished, exchanges, unmatched: json<{ userId: string; reason: string }[]>(notes?.notes, []),
    msLeft: msUntilNextDay(eligible.tz), eligiblePlayers: eligible.n,
  };
}

/** All of today's exchanges involving the user, across groups. */
export async function myMatchesToday(user: AuthUser) {
  const q = db();
  const groups = await all<{ id: string; name: string; timezone: string }>(q, 'SELECT g.id, g.name, g.timezone FROM groups g JOIN group_members m ON m.group_id = g.id WHERE m.user_id = ?', [user.id]);
  const out = [];
  for (const { timezone, ...g } of groups) {
    const day = await ensureGroupDay(g.id, user.id);
    const links = (await linksFor(q, g.id, day)).filter((l) => l.author_id === user.id || l.translator_id === user.id);
    // This week's points for everyone in the viewer's exchanges (shown on the duel card), plus round timing.
    const week = isoWeek(day);
    const people = [...new Set([user.id, ...links.flatMap((l) => [l.author_id, l.translator_id])])];
    const [[, exchanges], notesRow, points, memberRow] = await Promise.all([
      (async () => {
        const fin = await viewerFinished(q, user.id, links, day, day);
        return [fin, await Promise.all(links.map((l) => exchangeView(q, user.id, l, fin)))] as const;
      })(),
      get<{ notes: string }>(q, 'SELECT notes FROM group_days WHERE group_id = ? AND day = ?', [g.id, day]),
      Promise.all(people.map((uid) => get<{ p: number }>(q, 'SELECT COALESCE(SUM(points), 0) AS p FROM score_events WHERE group_id = ? AND user_id = ? AND week = ?', [g.id, uid, week]))),
      get<{ n: number }>(q, 'SELECT COUNT(*) AS n FROM group_members WHERE group_id = ?', [g.id]),
    ]);
    const notes = json<{ userId: string; reason: string }[]>(notesRow?.notes, []);
    const scores: Record<string, number> = {};
    people.forEach((uid, i) => { scores[uid] = Number(points[i]?.p ?? 0); });
    const members = Number(memberRow?.n ?? 0);
    out.push({
      group: { ...g, members }, day, week, scores, msLeft: msUntilNextDay(timezone),
      exchanges, unmatchedReason: notes.find((n) => n.userId === user.id)?.reason ?? (links.length ? null : 'not_matched_today'),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Standings

export async function weeklyStandings(groupId: string, week: string) {
  const q = db();
  const rows = await all<{ userId: string; points: number }>(
    q, `SELECT m.user_id AS userId, COALESCE((SELECT SUM(points) FROM score_events s WHERE s.group_id = m.group_id AND s.user_id = m.user_id AND s.week = ?), 0) AS points
          FROM group_members m WHERE m.group_id = ?`, [week, groupId]);
  const played = await all<{ uid: string; n: number }>(q, `SELECT t.translator_id AS uid, COUNT(*) AS n FROM translations t JOIN matches m ON m.id = t.match_id WHERE m.group_id = ? AND m.week = ? GROUP BY uid`, [groupId, week]);
  const ranked = rankStandings(rows.map((r) => ({ ...r, points: Number(r.points) })));
  const out = [];
  for (const r of ranked) out.push({ ...r, matches: Number(played.find((p) => p.uid === r.userId)?.n ?? 0), user: await userCard(q, r.userId) });
  return out;
}

/** Freeze finished weeks into weekly_results (idempotent) and return history. */
export async function weeklyHistory(groupId: string) {
  const q = db();
  const g = await get<{ timezone: string }>(q, 'SELECT timezone FROM groups WHERE id = ?', [groupId]);
  const current = isoWeek(dayInTz(g?.timezone ?? 'UTC'));
  const weeks = (await all<{ week: string }>(q, 'SELECT DISTINCT week FROM matches WHERE group_id = ? AND week < ? ORDER BY week DESC LIMIT 26', [groupId, current])).map((r) => r.week);
  for (const w of weeks) {
    const exists = await get(q, 'SELECT 1 FROM weekly_results WHERE group_id = ? AND week = ?', [groupId, w]);
    if (exists) continue;
    const standings = await weeklyStandings(groupId, w);
    for (const s of standings) await run(q, 'INSERT OR IGNORE INTO weekly_results (group_id, week, user_id, points, rank, winner) VALUES (?, ?, ?, ?, ?, ?)', [groupId, w, s.userId, s.points, s.rank, s.winner ? 1 : 0]);
  }
  const rows = await all<{ week: string; user_id: string; points: number; rank: number; winner: number; username: string; display_name: string }>(
    q, `SELECT r.week, r.user_id, r.points, r.rank, r.winner, u.username, u.display_name FROM weekly_results r JOIN users u ON u.id = r.user_id
         WHERE r.group_id = ? ORDER BY r.week DESC, r.rank ASC`, [groupId]);
  const byWeek = new Map<string, typeof rows>();
  for (const r of rows) byWeek.set(r.week, [...(byWeek.get(r.week) ?? []), r]);
  return [...byWeek.entries()].map(([week, rs]) => ({
    week,
    winners: rs.filter((r) => r.winner).map((r) => ({ userId: r.user_id, username: r.username, displayName: r.display_name, points: r.points })),
    standings: rs.map((r) => ({ userId: r.user_id, displayName: r.display_name, points: r.points, rank: r.rank })),
  }));
}

export { bad };

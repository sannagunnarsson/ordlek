import type { InStatement, InValue } from '@libsql/client';
import { all, get, run, id, now, type Q } from '../db.ts';
import { XP_RULES, type XpKind, computeStreaks, levelFromXp } from '../../shared/progression.ts';
import { HttpError } from '../http.ts';

/** Idempotent XP award: the UNIQUE(user, kind, ref) constraint makes repeats no-ops. */
export async function awardXp(q: Q, userId: string, kind: XpKind, ref: string, day: string): Promise<number> {
  const n = await run(q, 'INSERT OR IGNORE INTO xp_events (id, user_id, kind, ref, amount, day, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [
    id(), userId, kind, ref, XP_RULES[kind], day, now(),
  ]);
  return n ? XP_RULES[kind] : 0;
}

/** A day counts for the streak once all three words are attempted and a sentence is written. Opponents don't matter. */
export async function maybeCompleteDay(q: Q, userId: string, lang: string, day: string): Promise<boolean> {
  const words = await get<{ open: number; total: number }>(
    q,
    `SELECT SUM(dw.status = 'new') AS open, COUNT(*) AS total FROM daily_words dw
       JOIN daily_assignments da ON da.id = dw.assignment_id WHERE da.user_id = ? AND da.lang = ? AND da.day = ?`,
    [userId, lang, day],
  );
  if (!words || Number(words.total) < 3 || Number(words.open) > 0) return false;
  const sentence = await get(q, 'SELECT 1 FROM sentences WHERE author_id = ? AND lang = ? AND day = ?', [userId, lang, day]);
  if (!sentence) return false;
  const inserted = await run(q, 'INSERT OR IGNORE INTO day_completions (user_id, day, lang, completed_at) VALUES (?, ?, ?, ?)', [userId, day, lang, now()]);
  if (inserted) await awardXp(q, userId, 'day_complete', day, day);
  return true;
}

/**
 * The same rules as awardXp + maybeCompleteDay, as statements for one atomic batch (a single round trip, so the write
 * lock is not held across network round trips). Each statement only takes effect when `gate` (an SQL condition, e.g.
 * EXISTS on the row this batch just inserted) is true.
 */
export function xpStmt(userId: string, kind: XpKind, ref: string, day: string, gate: string, gateArgs: InValue[]): InStatement {
  return {
    sql: `INSERT OR IGNORE INTO xp_events (id, user_id, kind, ref, amount, day, created_at) SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${gate}`,
    args: [id(), userId, kind, ref, XP_RULES[kind], day, now(), ...gateArgs],
  };
}
export function completeDayStmts(userId: string, lang: string, day: string, gate: string, gateArgs: InValue[]): InStatement[] {
  return [
    {
      sql: `INSERT OR IGNORE INTO day_completions (user_id, day, lang, completed_at)
            SELECT ?, ?, ?, ? WHERE ${gate}
              AND (SELECT COUNT(*) FROM daily_words dw JOIN daily_assignments da ON da.id = dw.assignment_id
                    WHERE da.user_id = ? AND da.lang = ? AND da.day = ?) >= 3
              AND NOT EXISTS (SELECT 1 FROM daily_words dw JOIN daily_assignments da ON da.id = dw.assignment_id
                    WHERE da.user_id = ? AND da.lang = ? AND da.day = ? AND dw.status = 'new')
              AND EXISTS (SELECT 1 FROM sentences WHERE author_id = ? AND lang = ? AND day = ?)`,
      args: [userId, day, lang, now(), ...gateArgs, userId, lang, day, userId, lang, day, userId, lang, day],
    },
    // changes() is the row count of the statement just above: XP only when this batch completed the day.
    xpStmt(userId, 'day_complete', day, day, 'changes() = 1', []),
  ];
}

export async function xpSummary(q: Q, userId: string, today: string) {
  const [totalRow, todayRow, dayRows] = await Promise.all([
    get<{ s: number }>(q, 'SELECT COALESCE(SUM(amount),0) AS s FROM xp_events WHERE user_id = ?', [userId]),
    get<{ s: number }>(q, 'SELECT COALESCE(SUM(amount),0) AS s FROM xp_events WHERE user_id = ? AND day = ?', [userId, today]),
    all<{ day: string }>(q, 'SELECT day FROM day_completions WHERE user_id = ?', [userId]),
  ]);
  const total = Number(totalRow?.s ?? 0);
  const todayXp = Number(todayRow?.s ?? 0);
  const days = dayRows.map((r) => r.day);
  return { xp: total, todayXp, ...levelFromXp(total), streak: computeStreaks(days, today) };
}

/** Per-user daily quota for AI calls (cost control) + optional global cap. Returns false when exhausted. */
export const AI_LIMITS = { grammar: 15, grade: 12, word: 30, appeal: 3, solo: 6 } as const;
export async function takeAiQuota(q: Q, userId: string, kind: keyof typeof AI_LIMITS, day: string): Promise<boolean> {
  const globalCap = Number(process.env.AI_DAILY_GLOBAL_LIMIT ?? 400);
  const used = Number((await get<{ s: number }>(q, 'SELECT COALESCE(SUM(count),0) AS s FROM ai_usage WHERE day = ?', [day]))?.s ?? 0);
  if (used >= globalCap) return false;
  const row = await get<{ count: number }>(q, 'SELECT count FROM ai_usage WHERE user_id = ? AND day = ? AND kind = ?', [userId, day, kind]);
  if ((row?.count ?? 0) >= AI_LIMITS[kind]) return false;
  await run(q, `INSERT INTO ai_usage (user_id, day, kind, count) VALUES (?, ?, ?, 1)
                ON CONFLICT(user_id, day, kind) DO UPDATE SET count = count + 1`, [userId, day, kind]);
  return true;
}

export function assert(cond: unknown, status: number, code: string): asserts cond {
  if (!cond) throw new HttpError(status, code);
}

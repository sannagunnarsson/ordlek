// The daily reminder: a push at the time the learner chose, in their own time zone, unless today's words are done.
//
// Nothing here depends on a timer surviving: a run looks at the clock and the database and sends what is due. Runs are
// started by POST /api/cron/reminders (an outside scheduler, which also wakes a sleeping server) and, while the server
// happens to be awake, by a check every few minutes. Overlapping and repeated runs are safe: a row in reminder_log
// (one per user and local day) is claimed before anything is sent.
import { all, db, now, run } from '../db.ts';
import { log } from '../observe.ts';
import { dayInTz, minutesInTz } from '../../shared/dates.ts';
import { reminderText } from '../../shared/notifications.ts';
import { pushTo } from './notifications.ts';
import { vapid } from './webpush.ts';

/** How late a reminder may still be sent (a sleeping server, a delayed scheduler). Never on the next day. */
export const REMINDER_WINDOW_MIN = 180;
const BATCH = 20;

interface Due { id: string; timezone: string; ui_lang: string; reminder_time: string }

/** Is the reminder due at this moment? Compares wall-clock times, so daylight saving needs no special case. */
export function reminderDue(time: string, timezone: string, at: Date): boolean {
  const [h, m] = time.split(':').map(Number);
  const late = minutesInTz(timezone, at) - (h * 60 + m);
  return late >= 0 && late < REMINDER_WINDOW_MIN;
}

export interface ReminderRun { due: number; sent: number; done: number; failed: number }

/** Sends every reminder that is due. With `userId`, only that user's. */
export async function sendDueReminders(at = new Date(), userId?: string): Promise<ReminderRun> {
  const result: ReminderRun = { due: 0, sent: 0, done: 0, failed: 0 };
  if (!vapid()) return result;
  const q = db();
  const people = await all<Due>(q,
    `SELECT u.id, u.timezone, u.ui_lang, p.reminder_time FROM notification_prefs p JOIN users u ON u.id = p.user_id
      WHERE p.enabled = 1 AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = p.user_id)${userId ? ' AND p.user_id = ?' : ''}`, userId ? [userId] : []);
  const due = people.filter((p) => reminderDue(p.reminder_time, p.timezone, at));
  result.due = due.length;
  const one = async (p: Due) => {
    const day = dayInTz(p.timezone, at);
    // Claimed in one statement: not when today's words are done, and not when another run was first.
    const claimed = await run(q, `INSERT OR IGNORE INTO reminder_log (user_id, kind, day, sent_at)
                                  SELECT ?, 'daily', ?, ? WHERE NOT EXISTS (SELECT 1 FROM day_completions WHERE user_id = ? AND day = ?)`, [p.id, day, now(), p.id, day]);
    if (!claimed) { result.done++; return; }
    const r = await pushTo(q, p.id, { ...reminderText(p.ui_lang === 'sv' ? 'sv' : 'en'), url: '/today', tag: `daily:${day}` });
    if (r.sent) { result.sent++; return; }
    result.failed++;
    // Nothing reached a push service and it may work later: give the claim back so the next run tries again.
    if (r.busy) await run(q, "DELETE FROM reminder_log WHERE user_id = ? AND kind = 'daily' AND day = ?", [p.id, day]);
  };
  for (let i = 0; i < due.length; i += BATCH) {
    const out = await Promise.allSettled(due.slice(i, i + BATCH).map(one));
    result.failed += out.filter((o) => o.status === 'rejected').length;
  }
  if (result.sent || result.failed) log('reminders', { ...result });
  // The log only has to remember today; older rows go with a run that sent something.
  if (result.sent) await run(q, 'DELETE FROM reminder_log WHERE day < ?', [new Date(at.getTime() - 7 * 86_400_000).toISOString().slice(0, 10)]);
  return result;
}

/** While the server is awake it also checks by itself, so reminders are on time without waiting for the scheduler. */
export function startReminderCheck(minutes = 5): void {
  if (!vapid()) return;
  let busy = false;
  setInterval(() => {
    if (busy) return;
    busy = true;
    sendDueReminders().catch((e) => log('reminders_failed', { error: e instanceof Error ? e.name : 'Error' })).finally(() => { busy = false; });
  }, minutes * 60_000).unref();
}

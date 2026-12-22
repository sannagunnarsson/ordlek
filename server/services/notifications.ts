// Notifications: one row per recipient and event for the notification centre, then a push to the recipient's devices.
//
// Rules that hold for every caller:
//  - notify() is called after the event itself is saved, never inside its transaction, and never throws. A failure here
//    is logged and cannot undo or delay a challenge, an answer or a result.
//  - UNIQUE(user_id, dedupe_key) makes a repeated event (retry, double click, two parallel requests) one notification,
//    and only a newly inserted row is pushed.
//  - Nobody is notified about their own action.
//  - A kind the recipient turned off creates nothing: neither a row nor a push.
import type { InStatement } from '@libsql/client';
import { all, batch, db, get, id, json, now, redactSecrets, run, type Q } from '../db.ts';
import { log } from '../observe.ts';
import { DEFAULT_ENABLED, NOTIFICATION_KINDS, isNotificationKind, notificationText, notificationUrl, pushText, type NotificationData, type NotificationKind } from '../../shared/notifications.ts';
import { sendPush, vapid, type PushOutcome } from './webpush.ts';
import { dayInTz } from '../../shared/dates.ts';

const KEEP_DAYS = 60;
export const MAX_DEVICES = 10;

export interface NotifyEvent {
  userId: string;
  /** The first kind the recipient has turned on is used (a decided answer is a result, or else a response). */
  kinds: NotificationKind[];
  dedupeKey: string;
  actorId: string | null;
  data: NotificationData;
  /** The recipient is looking at this right now: list it, but do not push. */
  silent?: boolean;
}

const running = new Set<Promise<void>>();
/** Waits for background deliveries (tests, and a clean shutdown). */
export async function settleNotifications() { while (running.size) await Promise.allSettled([...running]); }

/** Fire and forget. The caller's request does not wait for push services. */
export function notify(events: NotifyEvent[] | (() => Promise<NotifyEvent[]>)): void {
  const p = (async () => deliver(typeof events === 'function' ? await events() : events))()
    .catch((e) => log('notification_failed', { error: e instanceof Error ? e.name : 'Error', message: redactSecrets(String(e instanceof Error ? e.message : e)).slice(0, 200) }))
    .finally(() => { running.delete(p); });
  running.add(p);
}

const marks = (n: number) => Array.from({ length: n }, () => '?').join(',');

async function deliver(events: NotifyEvent[]): Promise<void> {
  const wanted = events.filter((e) => e.userId !== e.actorId);
  if (!wanted.length) return;
  const q = db();
  const users = [...new Set(wanted.map((e) => e.userId))];
  const people = [...new Set([...users, ...wanted.flatMap((e) => (e.actorId ? [e.actorId] : []))])];
  const groups = [...new Set(wanted.flatMap((e) => (e.data.groupId ? [e.data.groupId] : [])))];
  const [names, off, groupRows] = await Promise.all([
    all<{ id: string; name: string; ui_lang: string }>(q, `SELECT id, COALESCE(NULLIF(display_name, ''), username) AS name, ui_lang FROM users WHERE id IN (${marks(people.length)})`, people),
    all<{ user_id: string; kind: string; enabled: number }>(q, `SELECT user_id, kind, enabled FROM notification_settings WHERE user_id IN (${marks(users.length)})`, users),
    groups.length ? all<{ id: string; name: string }>(q, `SELECT id, name FROM groups WHERE id IN (${marks(groups.length)})`, groups) : [],
  ]);
  const person = new Map(names.map((r) => [r.id, r]));
  const groupName = new Map(groupRows.map((g) => [g.id, g.name]));
  const setting = new Map(off.map((r) => [`${r.user_id} ${r.kind}`, Boolean(r.enabled)]));
  const enabled = (u: string, k: NotificationKind) => setting.get(`${u} ${k}`) ?? DEFAULT_ENABLED[k];

  const at = now();
  const rows = wanted.flatMap((e) => {
    const kind = e.kinds.find((k) => enabled(e.userId, k));
    if (!kind || !person.has(e.userId)) return [];
    const data: NotificationData = { ...e.data, actor: person.get(e.actorId ?? '')?.name, group: groupName.get(e.data.groupId ?? '') };
    return [{ ...e, kind, data, id: id() }];
  });
  if (!rows.length) return;
  const cutoff = new Date(Date.now() - KEEP_DAYS * 86_400_000).toISOString();
  const inserts: InStatement[] = rows.map((r) => ({
    sql: 'INSERT OR IGNORE INTO notifications (id, user_id, kind, dedupe_key, actor_id, group_id, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    args: [r.id, r.userId, r.kind, r.dedupeKey, r.actorId, r.data.groupId ?? null, JSON.stringify(r.data), at],
  }));
  const res = await batch(q, [
    ...inserts,
    // Old rows go when new ones arrive (index range per recipient), so the table does not grow without limit.
    { sql: `DELETE FROM notifications WHERE user_id IN (${marks(users.length)}) AND created_at < ?`, args: [...users, cutoff] },
  ]);
  const fresh = rows.filter((r, i) => res[i].rowsAffected > 0 && !r.silent);
  if (!fresh.length || !vapid()) return;
  await Promise.all(fresh.map((r) => pushTo(q, r.userId, {
    ...pushText(r.kind, r.data, person.get(r.userId)!.ui_lang === 'sv' ? 'sv' : 'en'),
    url: notificationUrl(r.kind, r.data), id: r.id, tag: r.dedupeKey,
  })));
}

export interface PushMessage { title: string; body: string; url: string; id?: string; tag: string }

export type PushCounts = Record<PushOutcome, number>;
/** Sends to one user's devices (or only the one with `endpoint`) and forgets devices whose subscription has ended. */
export async function pushTo(q: Q, userId: string, msg: PushMessage, endpoint?: string): Promise<PushCounts> {
  const subs = await all<{ id: string; endpoint: string; p256dh: string; auth: string }>(q, `SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?${endpoint ? ' AND endpoint = ?' : ''}`, endpoint ? [userId, endpoint] : [userId]);
  const payload = JSON.stringify(msg);
  const out = await Promise.all(subs.map(async (s) => ({ s, r: await sendPush(s, payload) })));
  const counts: PushCounts = { sent: 0, gone: 0, busy: 0, failed: 0 };
  for (const o of out) counts[o.r]++;
  const gone = out.filter((o) => o.r === 'gone').map((o) => o.s.id);
  if (gone.length) await run(q, `DELETE FROM push_subscriptions WHERE id IN (${marks(gone.length)})`, gone);
  if (counts.sent < out.length) log('push_result', { ...counts });
  return counts;
}

// ---- events ---------------------------------------------------------------------------------------------------------

interface ExchangeRow { match_id: string; group_id: string; day: string; author_id: string; translator_id: string }
export const challengeKey = (matchId: string, authorId: string) => `challenge:${matchId}:${authorId}`;

/** The authors' sentences are ready to translate. `viewerId`: whoever is looking at the page that made the match. */
export function notifyChallenges(find: () => Promise<ExchangeRow[]>, viewerId?: string) {
  notify(async () => (await find()).map((l) => ({
    userId: l.translator_id, kinds: ['challenge'], dedupeKey: challengeKey(l.match_id, l.author_id), actorId: l.author_id,
    data: { groupId: l.group_id, matchId: l.match_id, day: l.day }, silent: l.translator_id === viewerId,
  })));
}

/** A translation was handed in. Decided at once (exact match, AI): the author gets the result, otherwise a request to review. */
export function notifyResponse(link: ExchangeRow, translationId: string, verdict: string) {
  const decided = verdict === 'correct' || verdict === 'incorrect';
  notify([{
    userId: link.author_id, kinds: decided ? ['result', 'response'] : ['response'], dedupeKey: `answer:${translationId}`, actorId: link.translator_id,
    data: { groupId: link.group_id, matchId: link.match_id, day: link.day, ...(decided ? { won: verdict === 'incorrect' } : { review: true }) },
  }]);
}

/** A verdict was given or changed (review, appeal). Everyone in the exchange except whoever decided it. */
export function notifyVerdict(link: ExchangeRow, evaluationId: string, verdict: 'correct' | 'incorrect', deciderId: string | null) {
  const winner = verdict === 'correct' ? link.translator_id : link.author_id;
  notify([link.author_id, link.translator_id].filter((u) => u !== deciderId).map((u) => ({
    userId: u, kinds: ['result'], dedupeKey: `result:${evaluationId}`, actorId: u === link.author_id ? link.translator_id : link.author_id,
    data: { groupId: link.group_id, matchId: link.match_id, day: link.day, won: u === winner },
  })));
}

export function notifyInvite(inviteId: string, groupId: string, userId: string, invitedBy: string) {
  notify([{ userId, kinds: ['invite'], dedupeKey: `invite:${inviteId}:${now().slice(0, 10)}`, actorId: invitedBy, data: { groupId } }]);
}

/** The matching notification is dealt with once its subject is (answered challenge, answered invitation). */
export function resolveNotifications(userId: string, keyPrefix: string) {
  const p = run(db(), "UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL AND substr(dedupe_key, 1, ?) = ?", [now(), userId, keyPrefix.length, keyPrefix])
    .then(() => {}, () => {}).finally(() => { running.delete(p); });
  running.add(p);
}

// ---- reading --------------------------------------------------------------------------------------------------------

export async function unreadCount(q: Q, userId: string): Promise<number> {
  return Number((await get<{ n: number }>(q, 'SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', [userId]))?.n ?? 0);
}

export async function listNotifications(user: { id: string; ui_lang: 'en' | 'sv' }) {
  const q = db();
  const soon = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
  const [rows, unread, open] = await Promise.all([
    all<{ id: string; kind: string; data: string; created_at: string; read_at: string | null }>(q, 'SELECT id, kind, data, created_at, read_at FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id LIMIT 50', [user.id]),
    unreadCount(q, user.id),
    // Challenges waiting for this user today, straight from the matches: also shown when the kind is turned off.
    all<{ match_id: string; group_id: string; group_name: string; timezone: string; day: string; author: string }>(q,
      `SELECT l.match_id, m.group_id, g.name AS group_name, g.timezone, m.day, COALESCE(NULLIF(a.display_name, ''), a.username) AS author
         FROM match_links l JOIN matches m ON m.id = l.match_id JOIN groups g ON g.id = m.group_id JOIN users a ON a.id = l.author_id
         JOIN group_members gm ON gm.group_id = m.group_id AND gm.user_id = l.translator_id
        WHERE l.translator_id = ? AND l.sentence_id IS NOT NULL AND m.day >= ?
          AND NOT EXISTS (SELECT 1 FROM translations t WHERE t.match_id = l.match_id AND t.translator_id = l.translator_id)
        ORDER BY m.created_at DESC LIMIT 20`, [user.id, soon]),
  ]);
  return {
    unread,
    pending: open.filter((o) => dayInTz(o.timezone) === o.day)
      .map((o) => ({ matchId: o.match_id, author: o.author, group: o.group_name, url: notificationUrl('challenge', { groupId: o.group_id, day: o.day }) })),
    items: rows.filter((r) => isNotificationKind(r.kind)).map((r) => {
      const kind = r.kind as NotificationKind, data = json<NotificationData>(r.data, {});
      return { id: r.id, kind, ...notificationText(kind, data, user.ui_lang), url: notificationUrl(kind, data), at: r.created_at, read: Boolean(r.read_at) };
    }),
  };
}

/** Marks the user's own notifications read; ids of other users simply do not match. */
export async function markRead(userId: string, ids: string[] | 'all') {
  if (ids === 'all') await run(db(), 'UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL', [now(), userId]);
  else if (ids.length) await run(db(), `UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL AND id IN (${marks(ids.length)})`, [now(), userId, ...ids]);
}

export async function settingsFor(userId: string) {
  const [rows, devices] = await Promise.all([
    all<{ kind: string; enabled: number }>(db(), 'SELECT kind, enabled FROM notification_settings WHERE user_id = ?', [userId]),
    get<{ n: number }>(db(), 'SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?', [userId]),
  ]);
  const stored = new Map(rows.map((r) => [r.kind, Boolean(r.enabled)]));
  return {
    kinds: Object.fromEntries(NOTIFICATION_KINDS.map((k) => [k, stored.get(k) ?? DEFAULT_ENABLED[k]])) as Record<NotificationKind, boolean>,
    devices: Number(devices?.n ?? 0),
    publicKey: vapid()?.publicKey ?? null,
  };
}

// Notification kinds, their defaults and their texts. Shared by the server (what to create and push) and the app (the
// notification centre and the settings). Pure data and functions.

export const NOTIFICATION_KINDS = ['challenge', 'response', 'result', 'invite'] as const;
/**
 * Planned, not implemented: they need a scheduler. The settings table, the service worker and the notification centre
 * treat a kind as data, so turning one on means moving it to NOTIFICATION_KINDS, adding its text below and calling
 * notify() from the scheduled job. No migration is needed.
 */
export const PLANNED_KINDS = ['daily_reminder', 'streak_reminder'] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];
export const isNotificationKind = (k: unknown): k is NotificationKind => NOTIFICATION_KINDS.includes(k as NotificationKind);

export const DEFAULT_ENABLED: Record<NotificationKind, boolean> = { challenge: true, response: true, result: true, invite: true };

export interface NotificationData {
  /** who caused it and where, as shown at the time */
  actor?: string; group?: string; groupId?: string; matchId?: string; day?: string;
  /** result only: did the recipient get the point? */
  won?: boolean;
  /** response only: the recipient has to judge the translation */
  review?: boolean;
}

/** Where a notification leads. Always a path inside the app. */
export function notificationUrl(kind: NotificationKind, d: NotificationData): string {
  if (kind === 'invite' || !d.groupId) return '/groups';
  return `/groups/${encodeURIComponent(d.groupId)}?tab=duel${d.day ? `&day=${encodeURIComponent(d.day)}` : ''}`;
}

const cut = (s: string | undefined, fallback: string) => { const c = [...(s ?? '').trim()]; return c.length ? (c.length > 40 ? c.slice(0, 39).join('') + '…' : c.join('')) : fallback; };

export function notificationText(kind: NotificationKind, d: NotificationData, lang: 'en' | 'sv'): { title: string; body: string } {
  const sv = lang === 'sv';
  const who = cut(d.actor, sv ? 'Din motståndare' : 'Your opponent');
  const group = cut(d.group, sv ? 'din grupp' : 'your group');
  switch (kind) {
    case 'challenge': return sv
      ? { title: 'Ny utmaning', body: `${who} har skrivit en mening som du ska översätta (${group}).` }
      : { title: 'New challenge', body: `${who} wrote a sentence for you to translate (${group}).` };
    case 'response': return d.review
      ? (sv ? { title: `${who} har svarat`, body: `Bedöm översättningen av din mening (${group}).` } : { title: `${who} has answered`, body: `Review the translation of your sentence (${group}).` })
      : (sv ? { title: `${who} har svarat`, body: `Din mening är översatt (${group}).` } : { title: `${who} has answered`, body: `Your sentence has been translated (${group}).` });
    case 'result': return d.won
      ? (sv ? { title: 'Du fick poängen!', body: `Resultatet i duellen mot ${who} är klart (${group}).` } : { title: 'You got the point!', body: `The result of your duel with ${who} is in (${group}).` })
      : (sv ? { title: 'Duellen är avgjord', body: `${who} fick poängen den här gången (${group}).` } : { title: 'The duel is decided', body: `${who} got the point this time (${group}).` });
    case 'invite': return sv
      ? { title: 'Gruppinbjudan', body: `${cut(d.actor, 'Någon')} bjuder in dig till ${group}.` }
      : { title: 'Group invitation', body: `${cut(d.actor, 'Someone')} invited you to ${group}.` };
  }
}

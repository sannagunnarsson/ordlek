import { Hono } from 'hono';
import { randomBytes } from 'node:crypto';
import { all, get, run, id, now, db, tx, type Q } from '../db.ts';
import { requireAuth, rateLimit, type AppEnv, type AuthUser } from '../auth.ts';
import { bad, conflict, forbidden, notFound, readJson, str, oneOf, bool } from '../http.ts';
import { dayInTz, isoWeek, isValidTimeZone } from '../../shared/dates.ts';
import { LANG_CODES, isLevel, type LangCode } from '../../shared/languages.ts';
import { requireMember, ensureGroupDay, groupDayView, weeklyStandings, weeklyHistory } from '../services/matches.ts';
import { statsFor } from './play.ts';

export const social = new Hono<AppEnv>();
social.get('/invite/:code', async (c) => {
  // Public preview of an invite (name + member count only).
  const g = await get<{ name: string; n: number; lang: string | null; word_mode: string }>(db(),
    'SELECT g.name, g.lang, g.word_mode, (SELECT COUNT(*) FROM group_members m WHERE m.group_id = g.id) AS n FROM groups g WHERE invite_code = ?', [c.req.param('code').toUpperCase()]);
  if (!g) throw notFound('invalid_invite');
  return c.json({ name: g.name, members: Number(g.n), lang: g.lang, wordMode: g.word_mode });
});
social.use('*', requireAuth);

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const inviteCode = () => Array.from(randomBytes(8), (b) => ALPHABET[b % ALPHABET.length]).join('');
const REACTIONS = ['😂', '🤯', '👏', '❤️', '🔥', '🤔'];

interface GroupSettings { word_mode: string; allow_mixed_levels: number; allow_mixed_languages: number; lang: string | null; level: string | null }

function validateSettings(s: GroupSettings) {
  if (s.word_mode === 'shared' && s.allow_mixed_languages) throw bad('shared_words_require_single_language');
  if (!s.allow_mixed_languages && !s.lang) throw bad('group_language_required');
  if ((s.word_mode === 'shared' || !s.allow_mixed_levels) && (!s.lang || !s.level || !isLevel(s.lang as LangCode, s.level))) throw bad('group_level_required');
}

/** Why a user can't be in a group with these settings (null = compatible). */
async function incompatibility(q: Q, userId: string, s: GroupSettings): Promise<string | null> {
  if (!s.lang) return null;
  const ul = await get<{ level: string }>(q, 'SELECT level FROM user_languages WHERE user_id = ? AND lang = ?', [userId, s.lang]);
  if (!s.allow_mixed_languages && !ul) return 'language_mismatch';
  if (!s.allow_mixed_levels && ul && ul.level !== s.level) return 'level_mismatch';
  return null;
}

function readSettings(b: Record<string, unknown>, base?: GroupSettings): GroupSettings {
  const lang = b.lang === undefined ? base?.lang ?? null : b.lang === null ? null : oneOf(b, 'lang', LANG_CODES)!;
  return {
    word_mode: oneOf(b, 'wordMode', ['shared', 'individual'] as const, true) ?? base?.word_mode ?? 'individual',
    allow_mixed_levels: b.allowMixedLevels === undefined ? base?.allow_mixed_levels ?? 1 : bool(b, 'allowMixedLevels') ? 1 : 0,
    allow_mixed_languages: b.allowMixedLanguages === undefined ? base?.allow_mixed_languages ?? 1 : bool(b, 'allowMixedLanguages') ? 1 : 0,
    lang,
    level: b.level === undefined ? (lang === base?.lang ? base?.level ?? null : null) : b.level === null ? null : str(b, 'level', { max: 8 }),
  };
}

async function groupOut(q: Q, gid: string, viewer: AuthUser) {
  const g = await get<Record<string, unknown>>(q, 'SELECT * FROM groups WHERE id = ?', [gid]);
  if (!g) throw notFound();
  const role = await requireMember(q, gid, viewer.id);
  const members = await all<{ id: string; username: string; displayName: string; avatar: string; avatarColor: string; role: string; joinedAt: string; activeLang: string | null; langs: string | null }>(
    q, `SELECT u.id, u.username, u.display_name AS displayName, u.avatar, u.avatar_color AS avatarColor, m.role, m.joined_at AS joinedAt, u.active_lang AS activeLang,
               (SELECT group_concat(ul.lang || ':' || ul.level) FROM user_languages ul WHERE ul.user_id = u.id) AS langs
          FROM group_members m JOIN users u ON u.id = m.user_id WHERE m.group_id = ? ORDER BY m.joined_at`, [gid]);
  return {
    id: g.id, name: g.name, inviteCode: g.invite_code, wordMode: g.word_mode,
    allowMixedLevels: Boolean(g.allow_mixed_levels), allowMixedLanguages: Boolean(g.allow_mixed_languages), lang: g.lang, level: g.level, timezone: g.timezone,
    myRole: role, today: dayInTz(g.timezone as string), week: isoWeek(dayInTz(g.timezone as string)),
    members: members.map((m) => ({ ...m, languages: (m.langs ?? '').split(',').filter(Boolean).map((x) => ({ lang: x.split(':')[0], level: x.split(':')[1] })), langs: undefined })),
  };
}

social.get('/groups', async (c) => {
  const user = c.get('user');
  const groups = await all<{ id: string; name: string; role: string; members: number; lang: string | null; word_mode: string; unread: number }>(db(),
    `SELECT g.id, g.name, m.role, g.lang, g.word_mode, (SELECT COUNT(*) FROM group_members x WHERE x.group_id = g.id) AS members
       FROM groups g JOIN group_members m ON m.group_id = g.id WHERE m.user_id = ? ORDER BY m.joined_at`, [user.id]);
  const invites = await all(db(), `SELECT i.id, g.name AS groupName, u.display_name AS invitedBy FROM group_invites i JOIN groups g ON g.id = i.group_id JOIN users u ON u.id = i.invited_by
                                    WHERE i.invited_user_id = ? AND i.status = 'pending'`, [user.id]);
  return c.json({ groups: groups.map((g) => ({ ...g, members: Number(g.members) })), invites });
});

social.post('/groups', async (c) => {
  const user = c.get('user');
  await rateLimit(`groups:${user.id}`, 10, 86400);
  const b = await readJson(c.req.raw);
  const name = str(b, 'name', { max: 40 });
  const s = readSettings(b);
  validateSettings(s);
  const q = db();
  const why = await incompatibility(q, user.id, s);
  if (why) throw conflict(why);
  const tz = (b.timezone as string) && isValidTimeZone(b.timezone as string) ? (b.timezone as string) : user.timezone;
  const gid = id();
  await tx(q, async (t) => {
    await run(t, `INSERT INTO groups (id, name, created_by, invite_code, word_mode, allow_mixed_levels, allow_mixed_languages, lang, level, timezone, created_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [gid, name, user.id, inviteCode(), s.word_mode, s.allow_mixed_levels, s.allow_mixed_languages, s.lang, s.level, tz, now()]);
    await run(t, "INSERT INTO group_members (group_id, user_id, role, joined_at, joined_day) VALUES (?, ?, 'owner', ?, ?)", [gid, user.id, now(), dayInTz(tz)]);
  });
  return c.json(await groupOut(q, gid, user));
});

async function joinGroup(q: Q, user: AuthUser, gid: string) {
  const g = await get<GroupSettings & { timezone: string }>(q, 'SELECT * FROM groups WHERE id = ?', [gid]);
  if (!g) throw notFound('invalid_invite');
  if (await get(q, 'SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?', [gid, user.id])) return;
  const why = await incompatibility(q, user.id, g);
  if (why) throw conflict(why, { lang: g.lang, level: g.level });
  const count = await get<{ n: number }>(q, 'SELECT COUNT(*) AS n FROM group_members WHERE group_id = ?', [gid]);
  if (Number(count?.n) >= 50) throw conflict('group_full');
  await run(q, "INSERT OR IGNORE INTO group_members (group_id, user_id, role, joined_at, joined_day) VALUES (?, ?, 'member', ?, ?)", [gid, user.id, now(), dayInTz(g.timezone)]);
  await run(q, "UPDATE group_invites SET status = 'accepted' WHERE group_id = ? AND invited_user_id = ?", [gid, user.id]);
}

social.post('/groups/join', async (c) => {
  const user = c.get('user');
  await rateLimit(`join:${user.id}`, 20, 3600);
  const b = await readJson(c.req.raw);
  const code = str(b, 'code', { max: 16 }).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const g = await get<{ id: string }>(db(), 'SELECT id FROM groups WHERE invite_code = ?', [code]);
  if (!g) throw notFound('invalid_invite');
  await joinGroup(db(), user, g.id);
  return c.json({ id: g.id });
});

social.get('/groups/:id', async (c) => c.json(await groupOut(db(), c.req.param('id'), c.get('user'))));

social.patch('/groups/:id', async (c) => {
  const user = c.get('user');
  const gid = c.req.param('id');
  const q = db();
  const role = await requireMember(q, gid, user.id);
  if (role === 'member') throw forbidden();
  const g = await get<GroupSettings & { name: string; timezone: string }>(q, 'SELECT * FROM groups WHERE id = ?', [gid]);
  const b = await readJson(c.req.raw);
  const s = readSettings(b, g);
  validateSettings(s);
  // Refuse settings that would silently give existing members wrong-language content.
  const blocked = [];
  for (const m of await all<{ user_id: string; username: string }>(q, 'SELECT m.user_id, u.username FROM group_members m JOIN users u ON u.id = m.user_id WHERE group_id = ?', [gid])) {
    const why = await incompatibility(q, m.user_id, s);
    if (why) blocked.push({ username: m.username, reason: why });
  }
  if (blocked.length) throw conflict('members_incompatible', blocked);
  const name = b.name !== undefined ? str(b, 'name', { max: 40 }) : g!.name;
  const tz = typeof b.timezone === 'string' && isValidTimeZone(b.timezone) ? b.timezone : g!.timezone;
  await run(q, 'UPDATE groups SET name = ?, word_mode = ?, allow_mixed_levels = ?, allow_mixed_languages = ?, lang = ?, level = ?, timezone = ? WHERE id = ?',
    [name, s.word_mode, s.allow_mixed_levels, s.allow_mixed_languages, s.lang, s.level, tz, gid]);
  return c.json(await groupOut(q, gid, user));
});

social.post('/groups/:id/regenerate-code', async (c) => {
  const gid = c.req.param('id');
  const role = await requireMember(db(), gid, c.get('user').id);
  if (role === 'member') throw forbidden();
  await run(db(), 'UPDATE groups SET invite_code = ? WHERE id = ?', [inviteCode(), gid]);
  return c.json(await groupOut(db(), gid, c.get('user')));
});

social.post('/groups/:id/leave', async (c) => {
  const user = c.get('user');
  const gid = c.req.param('id');
  const q = db();
  const role = await requireMember(q, gid, user.id);
  await tx(q, async (t) => {
    if (role === 'owner') {
      const heir = await get<{ user_id: string }>(t, "SELECT user_id FROM group_members WHERE group_id = ? AND user_id <> ? ORDER BY role = 'admin' DESC, joined_at LIMIT 1", [gid, user.id]);
      if (heir) await run(t, "UPDATE group_members SET role = 'owner' WHERE group_id = ? AND user_id = ?", [gid, heir.user_id]);
      else return void (await run(t, 'DELETE FROM groups WHERE id = ?', [gid]));
    }
    await run(t, 'DELETE FROM group_members WHERE group_id = ? AND user_id = ?', [gid, user.id]);
    await run(t, 'UPDATE users SET primary_group_id = NULL WHERE id = ? AND primary_group_id = ?', [user.id, gid]);
  });
  return c.json({ ok: true });
});

social.post('/groups/:id/members/:uid', async (c) => {
  const user = c.get('user');
  const gid = c.req.param('id');
  const target = c.req.param('uid');
  const q = db();
  const role = await requireMember(q, gid, user.id);
  const targetRole = await requireMember(q, gid, target);
  if (role === 'member' || target === user.id || targetRole === 'owner' || (role === 'admin' && targetRole === 'admin')) throw forbidden();
  const b = await readJson(c.req.raw);
  const action = oneOf(b, 'action', ['promote', 'demote', 'remove', 'mute', 'unmute'] as const)!;
  if ((action === 'promote' || action === 'demote') && role !== 'owner') throw forbidden();
  if (action === 'promote') await run(q, "UPDATE group_members SET role = 'admin' WHERE group_id = ? AND user_id = ?", [gid, target]);
  if (action === 'demote') await run(q, "UPDATE group_members SET role = 'member' WHERE group_id = ? AND user_id = ?", [gid, target]);
  if (action === 'remove') await run(q, 'DELETE FROM group_members WHERE group_id = ? AND user_id = ?', [gid, target]);
  if (action === 'mute') await run(q, 'UPDATE group_members SET muted_until = ? WHERE group_id = ? AND user_id = ?', [new Date(Date.now() + 86_400_000).toISOString(), gid, target]);
  if (action === 'unmute') await run(q, 'UPDATE group_members SET muted_until = NULL WHERE group_id = ? AND user_id = ?', [gid, target]);
  return c.json(await groupOut(q, gid, user));
});

social.post('/groups/:id/invite', async (c) => {
  const user = c.get('user');
  const gid = c.req.param('id');
  await requireMember(db(), gid, user.id);
  await rateLimit(`invite:${user.id}`, 30, 86400);
  const b = await readJson(c.req.raw);
  const target = await get<{ id: string }>(db(), 'SELECT id FROM users WHERE username = ?', [str(b, 'username', { max: 24 })]);
  if (!target) throw notFound('user_not_found');
  if (await get(db(), 'SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?', [gid, target.id])) throw conflict('already_member');
  await run(db(), `INSERT INTO group_invites (id, group_id, invited_user_id, invited_by, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)
                   ON CONFLICT(group_id, invited_user_id) DO UPDATE SET status = 'pending', invited_by = excluded.invited_by`, [id(), gid, target.id, user.id, now()]);
  return c.json({ ok: true });
});

social.post('/invites/:id', async (c) => {
  const user = c.get('user');
  const b = await readJson(c.req.raw);
  const inv = await get<{ group_id: string }>(db(), "SELECT group_id FROM group_invites WHERE id = ? AND invited_user_id = ? AND status = 'pending'", [c.req.param('id'), user.id]);
  if (!inv) throw notFound();
  if (bool(b, 'accept')) await joinGroup(db(), user, inv.group_id);
  else await run(db(), "UPDATE group_invites SET status = 'declined' WHERE id = ?", [c.req.param('id')]);
  return c.json({ ok: true, groupId: inv.group_id });
});

// Matches, standings ------------------------------------------------------------
social.get('/groups/:id/day', async (c) => c.json(await groupDayView(c.get('user').id, c.req.param('id'), c.req.query('day') || undefined)));

social.get('/groups/:id/standings', async (c) => {
  const gid = c.req.param('id');
  await requireMember(db(), gid, c.get('user').id);
  const g = await get<{ timezone: string }>(db(), 'SELECT timezone FROM groups WHERE id = ?', [gid]);
  await ensureGroupDay(gid);
  const week = c.req.query('week') || isoWeek(dayInTz(g!.timezone));
  return c.json({ week, standings: await weeklyStandings(gid, week), history: await weeklyHistory(gid) });
});

social.post('/sentences/:id/reactions', async (c) => {
  const user = c.get('user');
  const b = await readJson(c.req.raw);
  const emoji = oneOf(b, 'emoji', REACTIONS)!;
  const sid = c.req.param('id');
  const q = db();
  // Must share a group with the author, and must be allowed to see the result (finished own attempt).
  const s = await get<{ author_id: string }>(q, 'SELECT author_id FROM sentences WHERE id = ?', [sid]);
  if (!s) throw notFound();
  const link = await get<{ group_id: string; day: string; match_id: string }>(q,
    `SELECT m.group_id, m.day, m.id AS match_id FROM match_links l JOIN matches m ON m.id = l.match_id JOIN group_members gm ON gm.group_id = m.group_id AND gm.user_id = ?
      WHERE l.sentence_id = ? LIMIT 1`, [user.id, sid]);
  if (!link) throw forbidden();
  const view = await groupDayView(user.id, link.group_id, link.day);
  if (!view.exchanges.some((e) => e.sentence?.id === sid && e.evaluation)) throw forbidden('finish_your_attempt_first');
  const had = await run(q, 'DELETE FROM sentence_reactions WHERE sentence_id = ? AND user_id = ? AND emoji = ?', [sid, user.id, emoji]);
  if (!had) await run(q, 'INSERT INTO sentence_reactions (sentence_id, user_id, emoji) VALUES (?, ?, ?)', [sid, user.id, emoji]);
  return c.json({ ok: true });
});

// Chat --------------------------------------------------------------------------
social.get('/groups/:id/messages', async (c) => {
  const user = c.get('user');
  const gid = c.req.param('id');
  await requireMember(db(), gid, user.id);
  const after = c.req.query('after') ?? '';
  const rows = await all<{ id: string; user_id: string | null; body: string; created_at: string; deleted_at: string | null; username: string | null; displayName: string | null; avatar: string | null; avatarColor: string | null }>(db(),
    `SELECT * FROM (SELECT c.id, c.user_id, c.body, c.created_at, c.deleted_at, u.username, u.display_name AS displayName, u.avatar, u.avatar_color AS avatarColor
       FROM chat_messages c LEFT JOIN users u ON u.id = c.user_id WHERE c.group_id = ? AND c.created_at > ? ORDER BY c.created_at DESC LIMIT 100) ORDER BY created_at`, [gid, after]);
  const ids = rows.map((r) => r.id);
  const reactions = ids.length ? await all<{ message_id: string; emoji: string; n: number; mine: number }>(db(),
    `SELECT message_id, emoji, COUNT(*) AS n, SUM(user_id = ?) AS mine FROM message_reactions WHERE message_id IN (${ids.map(() => '?').join(',')}) GROUP BY message_id, emoji`, [user.id, ...ids]) : [];
  return c.json({
    messages: rows.map((r) => ({
      id: r.id, userId: r.user_id, body: r.deleted_at ? null : r.body, deleted: Boolean(r.deleted_at), at: r.created_at,
      user: r.user_id ? { username: r.username, displayName: r.displayName, avatar: r.avatar, avatarColor: r.avatarColor } : null,
      reactions: reactions.filter((x) => x.message_id === r.id).map((x) => ({ emoji: x.emoji, count: Number(x.n), mine: Number(x.mine) > 0 })),
    })),
  });
});

social.post('/groups/:id/messages', async (c) => {
  const user = c.get('user');
  const gid = c.req.param('id');
  await requireMember(db(), gid, user.id);
  const muted = await get<{ muted_until: string | null }>(db(), 'SELECT muted_until FROM group_members WHERE group_id = ? AND user_id = ?', [gid, user.id]);
  if (muted?.muted_until && muted.muted_until > now()) throw forbidden('muted');
  await rateLimit(`chat:${user.id}`, 20, 60);
  const b = await readJson(c.req.raw);
  const mid = id();
  await run(db(), 'INSERT INTO chat_messages (id, group_id, user_id, body, created_at) VALUES (?, ?, ?, ?, ?)', [mid, gid, user.id, str(b, 'body', { max: 1000 }), now()]);
  return c.json({ id: mid });
});

social.delete('/messages/:id', async (c) => {
  const user = c.get('user');
  const m = await get<{ group_id: string; user_id: string | null }>(db(), 'SELECT group_id, user_id FROM chat_messages WHERE id = ?', [c.req.param('id')]);
  if (!m) throw notFound();
  const role = await requireMember(db(), m.group_id, user.id);
  if (m.user_id !== user.id && role === 'member') throw forbidden();
  await run(db(), "UPDATE chat_messages SET deleted_at = ?, deleted_by = ?, body = '[deleted]' WHERE id = ?", [now(), user.id, c.req.param('id')]);
  return c.json({ ok: true });
});

social.post('/messages/:id/reactions', async (c) => {
  const user = c.get('user');
  const b = await readJson(c.req.raw);
  const emoji = oneOf(b, 'emoji', REACTIONS)!;
  const m = await get<{ group_id: string }>(db(), 'SELECT group_id FROM chat_messages WHERE id = ? AND deleted_at IS NULL', [c.req.param('id')]);
  if (!m) throw notFound();
  await requireMember(db(), m.group_id, user.id);
  const had = await run(db(), 'DELETE FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?', [c.req.param('id'), user.id, emoji]);
  if (!had) await run(db(), 'INSERT INTO message_reactions (message_id, user_id, emoji) VALUES (?, ?, ?)', [c.req.param('id'), user.id, emoji]);
  return c.json({ ok: true });
});

social.post('/messages/:id/report', async (c) => {
  const user = c.get('user');
  const m = await get<{ group_id: string }>(db(), 'SELECT group_id FROM chat_messages WHERE id = ?', [c.req.param('id')]);
  if (!m) throw notFound();
  await requireMember(db(), m.group_id, user.id);
  const b = await readJson(c.req.raw);
  await run(db(), 'INSERT OR IGNORE INTO reports (id, group_id, message_id, reporter_id, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)', [id(), m.group_id, c.req.param('id'), user.id, str(b, 'reason', { max: 300, optional: true }), now()]);
  return c.json({ ok: true });
});

// Users ---------------------------------------------------------------------------
social.get('/users/search', async (c) => {
  const user = c.get('user');
  await rateLimit(`search:${user.id}`, 60, 60);
  const raw = (c.req.query('q') ?? '').trim().slice(0, 60);
  if (raw.length < 2) return c.json({ users: [] });
  const term = raw.replace(/[\\%_]/g, (ch) => '\\' + ch); // escape LIKE wildcards (usernames may contain _)
  // Only username/display name/avatar — never email. Private profiles are still findable by exact username for invites.
  const users = await all(db(), `SELECT username, display_name AS displayName, avatar, avatar_color AS avatarColor FROM users
                                  WHERE id <> ? AND (lower(username) = lower(?) OR (profile_visibility <> 'private' AND (username LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\'))) ORDER BY length(username) LIMIT 10`,
    [user.id, raw, `${term}%`, `${term}%`]);
  return c.json({ users });
});

social.get('/users/:username', async (c) => {
  const viewer = c.get('user');
  const q = db();
  const u = await get<{ id: string; username: string; display_name: string; avatar: string; avatar_color: string; profile_visibility: string; timezone: string; created_at: string }>(
    q, 'SELECT id, username, display_name, avatar, avatar_color, profile_visibility, timezone, created_at FROM users WHERE username = ?', [c.req.param('username')]);
  if (!u) throw notFound();
  const self = u.id === viewer.id;
  const sharesGroup = Boolean(await get(q, 'SELECT 1 FROM group_members a JOIN group_members b ON a.group_id = b.group_id WHERE a.user_id = ? AND b.user_id = ?', [viewer.id, u.id]));
  const visible = self || u.profile_visibility === 'public' || (u.profile_visibility === 'groups' && sharesGroup);
  const base = { username: u.username, displayName: u.display_name, avatar: u.avatar, avatarColor: u.avatar_color, self, visible };
  if (!visible) return c.json(base);
  for (const g of await all<{ group_id: string }>(q, 'SELECT group_id FROM group_members WHERE user_id = ?', [u.id])) await weeklyHistory(g.group_id);
  const languages = await all(q, 'SELECT lang, level, level_set_by AS setBy FROM user_languages WHERE user_id = ?', [u.id]);
  return c.json({ ...base, memberSince: u.created_at, languages, stats: await statsFor(u.id, dayInTz(u.timezone)) });
});

export { type LangCode };

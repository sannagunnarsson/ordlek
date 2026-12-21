import { Hono } from 'hono';
import { randomBytes } from 'node:crypto';
import { all, get, run, id, now, db, tx, deleteRows, type Q } from '../db.ts';
import { requireAuth, rateLimit, type AppEnv, type AuthUser } from '../auth.ts';
import { bad, conflict, forbidden, notFound, readJson, str, oneOf, bool } from '../http.ts';
import { addDays, dayInTz, isoWeek, isValidTimeZone } from '../../shared/dates.ts';
import { LANG_CODES, isLang, isLevel, type LangCode } from '../../shared/languages.ts';
import { requireMember, ensureGroupDay, groupDayView, weeklyStandings, weeklyHistory } from '../services/matches.ts';
import { statsFor } from './play.ts';
import { notifyInvite, resolveNotifications } from '../services/notifications.ts';
import {
  MAX_MEMBERS_DEFAULT, addMember, blockedEitherWay, cleanDescription, cleanLevelRange, cleanMaxMembers, cleanName, compatibility, discover, inRange, isBanned, isSiteAdmin, joinErrorFor, touchGroup,
} from '../services/groups.ts';

export const social = new Hono<AppEnv>();
social.get('/invite/:code', async (c) => {
  // Public preview of an invite (name + member count only).
  const g = await get<{ name: string; n: number; lang: string | null; word_mode: string; max_members: number }>(db(),
    'SELECT g.name, g.lang, g.word_mode, g.max_members, (SELECT COUNT(*) FROM group_members m WHERE m.group_id = g.id) AS n FROM groups g WHERE invite_code = ?', [c.req.param('code').toUpperCase()]);
  if (!g) throw notFound('invalid_invite');
  return c.json({ name: g.name, members: Number(g.n), maxMembers: Number(g.max_members), lang: g.lang, wordMode: g.word_mode });
});
social.use('*', requireAuth);

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const inviteCode = () => Array.from(randomBytes(8), (b) => ALPHABET[b % ALPHABET.length]).join('');
const REACTIONS = ['😂', '🤯', '👏', '❤️', '🔥', '🤔'];
const MAX_MEMBERSHIPS = 25;

interface GroupSettings {
  word_mode: string; allow_mixed_levels: number; allow_mixed_languages: number; lang: string | null; level: string | null;
  visibility: 'public' | 'private'; join_policy: 'open' | 'request'; max_members: number; level_min: string | null; level_max: string | null; description: string;
}

function validateSettings(s: GroupSettings) {
  if (s.visibility === 'public' && (!s.lang || s.allow_mixed_languages)) throw bad('public_requires_language');
  if (s.word_mode === 'shared' && s.allow_mixed_languages) throw bad('shared_words_require_single_language');
  if (!s.allow_mixed_languages && !s.lang) throw bad('group_language_required');
  if ((s.word_mode === 'shared' || !s.allow_mixed_levels) && (!s.lang || !s.level || !isLevel(s.lang as LangCode, s.level))) throw bad('group_level_required');
  if (s.lang && s.level_min && s.level_max && s.level && !inRange(s.lang, { min: s.level_min, max: s.level_max }, s.level)) throw bad('level_outside_range');
}

/** Why a user can't be in a group with these settings (null = compatible). */
async function incompatibility(q: Q, userId: string, s: GroupSettings, opts?: { ignoreRange?: boolean }) {
  return compatibility(q, userId, s, opts);
}

function readSettings(b: Record<string, unknown>, base?: GroupSettings): GroupSettings {
  const lang = b.lang === undefined ? base?.lang ?? null : b.lang === null ? null : oneOf(b, 'lang', LANG_CODES)!;
  const visibility = oneOf(b, 'visibility', ['public', 'private'] as const, true) ?? base?.visibility ?? 'private';
  const wordMode = oneOf(b, 'wordMode', ['shared', 'individual'] as const, true) ?? base?.word_mode ?? 'individual';
  const mixedLangs = b.allowMixedLanguages === undefined ? base?.allow_mixed_languages ?? (visibility === 'public' ? 0 : 1) : bool(b, 'allowMixedLanguages') ? 1 : 0;
  const rangeGiven = b.levelMin !== undefined || b.levelMax !== undefined;
  const range = rangeGiven ? cleanLevelRange(lang, b.levelMin, b.levelMax) : lang === base?.lang && base?.level_min && base?.level_max ? { min: base.level_min, max: base.level_max } : null;
  let level = b.level === undefined ? (lang === base?.lang ? base?.level ?? null : null) : b.level === null ? null : str(b, 'level', { max: 8 });
  // Shared words need one level inside the range; default to the easiest level of the range so nobody gets words that are too hard.
  if (wordMode === 'shared' && !level && range) level = range.min;
  return {
    word_mode: wordMode,
    allow_mixed_levels: b.allowMixedLevels === undefined ? base?.allow_mixed_levels ?? 1 : bool(b, 'allowMixedLevels') ? 1 : 0,
    allow_mixed_languages: visibility === 'public' ? 0 : mixedLangs,
    lang, level,
    visibility,
    join_policy: oneOf(b, 'joinPolicy', ['open', 'request'] as const, true) ?? base?.join_policy ?? 'open',
    max_members: b.maxMembers === undefined ? base?.max_members ?? MAX_MEMBERS_DEFAULT : cleanMaxMembers(b.maxMembers),
    level_min: range?.min ?? null, level_max: range?.max ?? null,
    description: b.description === undefined ? base?.description ?? '' : cleanDescription(b.description),
  };
}

type Role = 'owner' | 'admin' | 'member';
const isMod = (r: Role) => r !== 'member';

function activityBucket(lastActiveDay: string | null, today: string): 'today' | 'week' | 'inactive' {
  if (!lastActiveDay) return 'inactive';
  if (lastActiveDay >= today) return 'today';
  return lastActiveDay >= addDays(today, -7) ? 'week' : 'inactive';
}

async function groupOut(q: Q, gid: string, viewer: AuthUser) {
  const g = await get<Record<string, unknown>>(q, 'SELECT * FROM groups WHERE id = ?', [gid]);
  if (!g) throw notFound();
  const role = await requireMember(q, gid, viewer.id);
  const today = dayInTz(g.timezone as string);
  const members = await all<{ id: string; username: string; displayName: string; avatar: string; avatarColor: string; role: string; joinedAt: string; activeLang: string | null; langs: string | null; lastActiveDay: string | null; vis: string }>(
    q, `SELECT u.id, u.username, u.display_name AS displayName, u.avatar, u.avatar_color AS avatarColor, m.role, m.joined_at AS joinedAt, u.active_lang AS activeLang,
               u.last_active_day AS lastActiveDay, u.profile_visibility AS vis,
               (SELECT group_concat(ul.lang || ':' || ul.level) FROM user_languages ul WHERE ul.user_id = u.id) AS langs
          FROM group_members m JOIN users u ON u.id = m.user_id WHERE m.group_id = ? ORDER BY m.joined_at`, [gid]);
  const pub = g.visibility === 'public';
  const pendingRequests = isMod(role)
    ? Number((await get<{ n: number }>(q, "SELECT COUNT(*) AS n FROM group_join_requests WHERE group_id = ? AND status = 'pending'", [gid]))?.n ?? 0) : 0;
  const mine = await get<{ unread: number }>(q,
    `SELECT (SELECT COUNT(*) FROM chat_messages c WHERE c.group_id = m.group_id AND c.deleted_at IS NULL AND c.user_id IS NOT m.user_id AND c.created_at > COALESCE(m.last_read_at, m.joined_at)) AS unread
       FROM group_members m WHERE m.group_id = ? AND m.user_id = ?`, [gid, viewer.id]);
  const canSeeCode = isMod(role) || !pub || g.join_policy === 'open';
  return {
    id: g.id, name: g.name, description: g.description, inviteCode: canSeeCode ? g.invite_code : null, wordMode: g.word_mode,
    allowMixedLevels: Boolean(g.allow_mixed_levels), allowMixedLanguages: Boolean(g.allow_mixed_languages), lang: g.lang, level: g.level, timezone: g.timezone,
    visibility: g.visibility, joinPolicy: g.join_policy, maxMembers: Number(g.max_members), levelMin: g.level_min ?? null, levelMax: g.level_max ?? null,
    lastActivityAt: g.last_activity_at ?? null, pendingRequests, unread: Number(mine?.unread ?? 0),
    myRole: role, today, week: isoWeek(today),
    members: members.map((m) => {
      // Public groups show strangers only the level in the group's own language; private groups keep the full (existing) list.
      let languages = (m.langs ?? '').split(',').filter(Boolean).map((x) => ({ lang: x.split(':')[0], level: x.split(':')[1] }));
      if (pub && g.lang) languages = languages.filter((l) => l.lang === g.lang);
      const { langs: _l, lastActiveDay, vis, ...rest } = m;
      return { ...rest, languages, activity: vis === 'private' && m.id !== viewer.id ? null : activityBucket(lastActiveDay, today) };
    }),
  };
}

social.get('/groups', async (c) => {
  const user = c.get('user');
  const groups = await all<Record<string, unknown>>(db(),
    `SELECT g.id, g.name, m.role, g.lang, g.word_mode, g.visibility, g.max_members, g.level_min, g.level_max, g.last_activity_at,
            (SELECT COUNT(*) FROM group_members x WHERE x.group_id = g.id) AS members,
            (SELECT COUNT(*) FROM chat_messages c WHERE c.group_id = g.id AND c.deleted_at IS NULL AND c.user_id IS NOT m.user_id AND c.created_at > COALESCE(m.last_read_at, m.joined_at)) AS unread
       FROM groups g JOIN group_members m ON m.group_id = g.id WHERE m.user_id = ? ORDER BY m.joined_at`, [user.id]);
  const invites = await all(db(), `SELECT i.id, g.name AS groupName, u.display_name AS invitedBy FROM group_invites i JOIN groups g ON g.id = i.group_id JOIN users u ON u.id = i.invited_by
                                    WHERE i.invited_user_id = ? AND i.status = 'pending'`, [user.id]);
  const requests = await all(db(), `SELECT r.id, g.id AS groupId, g.name, g.lang FROM group_join_requests r JOIN groups g ON g.id = r.group_id WHERE r.user_id = ? AND r.status = 'pending' AND g.visibility = 'public'`, [user.id]);
  return c.json({
    groups: groups.map((g) => ({ id: g.id, name: g.name, role: g.role, lang: g.lang, word_mode: g.word_mode, visibility: g.visibility, members: Number(g.members), maxMembers: Number(g.max_members),
      levelMin: g.level_min ?? null, levelMax: g.level_max ?? null, lastActivityAt: g.last_activity_at ?? null, unread: Number(g.unread) })),
    invites, requests, siteAdmin: isSiteAdmin(user.username),
  });
});

// Discovery & joining ---------------------------------------------------------------
social.get('/groups/discover', async (c) => {
  const user = c.get('user');
  await rateLimit(`discover:${user.id}`, 120, 60);
  const qs = c.req.query();
  const res = await discover(db(), {
    userId: user.id, q: (qs.q ?? '').trim().slice(0, 60) || undefined, lang: qs.lang, level: qs.level, places: qs.places === '1', open: qs.open === '1',
    size: qs.size, sort: qs.sort, offset: Math.max(0, Number(qs.cursor) || 0), limit: Number(qs.limit) || 12,
  });
  return c.json(res);
});

social.post('/groups/random-join', async (c) => {
  const user = c.get('user');
  await rateLimit(`randomjoin:${user.id}`, 10, 3600);
  const b = await readJson(c.req.raw);
  const lang = typeof b.lang === 'string' && isLang(b.lang) ? b.lang : undefined;
  if (await memberships(db(), user.id) >= MAX_MEMBERSHIPS) throw conflict('too_many_groups');
  const pool = (await discover(db(), { userId: user.id, lang, randomPool: true, limit: 30, sort: 'activity' })).groups;
  // Pick uniformly among suitable groups; a lost race for the last seat just moves on to the next candidate.
  const order = [...pool].sort(() => randomBytes(1)[0] / 255 - 0.5);
  for (const cand of order.slice(0, 8)) {
    if (await addMember(db(), cand.id, user.id) === 'added') return c.json({ id: cand.id, name: cand.name });
  }
  throw notFound('no_suitable_group');
});

/**
 * Whether "Join a random group" can succeed right now, and if not, why. The same pool the join uses (public, open,
 * with room, compatible language and level, not banned, no blocked member); the join re-checks everything.
 */
social.get('/random-group/availability', async (c) => {
  const user = c.get('user');
  await rateLimit(`randomavail:${user.id}`, 120, 60);
  const lang = c.req.query('lang');
  const l = lang && isLang(lang) ? lang : undefined;
  const q = db();
  if (await memberships(q, user.id) >= MAX_MEMBERSHIPS) return c.json({ available: false, count: 0, reason: 'too_many_groups' });
  const pool = (await discover(q, { userId: user.id, lang: l, randomPool: true, limit: 30 })).groups;
  if (pool.length) return c.json({ available: true, count: pool.length, reason: null });
  const mine = (await all<{ lang: string; level: string }>(q, 'SELECT lang, level FROM user_languages WHERE user_id = ?', [user.id])).filter((m) => isLang(m.lang) && (!l || m.lang === l));
  const any = async (o: Partial<Parameters<typeof discover>[1]>) => (await discover(q, { userId: user.id, limit: 1, ...o })).groups.length > 0;
  let reason = 'no_public_groups';
  if (await any({ lang: l })) {
    reason = 'no_compatible_language';
    for (const m of mine) if (await any({ lang: m.lang })) { reason = 'no_compatible_level'; break; }
    for (const m of mine) if (await any({ lang: m.lang, level: m.level })) { reason = (await any({ lang: m.lang, level: m.level, places: true })) ? 'approval_required' : 'all_full'; break; }
  }
  return c.json({ available: false, count: 0, reason });
});

async function memberships(q: Q, userId: string) {
  return Number((await get<{ n: number }>(q, 'SELECT COUNT(*) AS n FROM group_members WHERE user_id = ?', [userId]))?.n ?? 0);
}

social.post('/groups', async (c) => {
  const user = c.get('user');
  const b = await readJson(c.req.raw);
  const name = cleanName(b.name);
  const s = readSettings(b);
  validateSettings(s);
  await rateLimit(`groups:${user.id}`, 10, 86400); // counted after validation so typos do not use up the daily allowance
  if (s.visibility === 'public') await rateLimit(`pubgroups:${user.id}`, 3, 86400);
  const q = db();
  if (await memberships(q, user.id) >= MAX_MEMBERSHIPS) throw conflict('too_many_groups');
  // The creator may host a range above or below their own level, so only the language rule applies to them.
  const why = await incompatibility(q, user.id, s, { ignoreRange: true });
  if (why) throw conflict(why.code, why.detail);
  const tz = (b.timezone as string) && isValidTimeZone(b.timezone as string) ? (b.timezone as string) : user.timezone;
  const gid = id();
  await tx(q, async (t) => {
    await run(t, `INSERT INTO groups (id, name, created_by, invite_code, word_mode, allow_mixed_levels, allow_mixed_languages, lang, level, timezone, created_at,
                                      description, visibility, max_members, level_min, level_max, join_policy, last_activity_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [gid, name, user.id, inviteCode(), s.word_mode, s.allow_mixed_levels, s.allow_mixed_languages, s.lang, s.level, tz, now(), s.description, s.visibility, s.max_members, s.level_min, s.level_max, s.join_policy, now()]);
    await run(t, "INSERT INTO group_members (group_id, user_id, role, joined_at, joined_day, last_read_at) VALUES (?, ?, 'owner', ?, ?, ?)", [gid, user.id, now(), dayInTz(tz), now()]);
  });
  return c.json(await groupOut(q, gid, user));
});

/** Join through an invite (code or accepted invitation). Bans and capacity are enforced (capacity atomically). */
async function joinGroup(q: Q, user: AuthUser, gid: string) {
  const g = await get<GroupSettings & { timezone: string }>(q, 'SELECT * FROM groups WHERE id = ?', [gid]);
  if (!g) throw notFound('invalid_invite');
  if (await get(q, 'SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?', [gid, user.id])) return;
  if (await isBanned(q, gid, user.id)) throw forbidden('banned_from_group');
  const why = await incompatibility(q, user.id, g);
  if (why) throw conflict(why.code, why.detail ?? { lang: g.lang, level: g.level });
  if (await memberships(q, user.id) >= MAX_MEMBERSHIPS) throw conflict('too_many_groups');
  const r = await addMember(q, gid, user.id);
  if (r === 'full' || r === 'banned') joinErrorFor(r);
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

/** Only public groups are reachable by id before joining; a private group answers exactly like a missing one. */
async function publicGroup(q: Q, gid: string) {
  const g = await get<GroupSettings & { id: string; timezone: string }>(q, "SELECT * FROM groups WHERE id = ? AND visibility = 'public'", [gid]);
  if (!g) throw notFound();
  return g;
}

social.post('/groups/:id/join', async (c) => {
  const user = c.get('user');
  await rateLimit(`join:${user.id}`, 20, 3600);
  const g = await publicGroup(db(), c.req.param('id'));
  if (g.join_policy === 'request') throw conflict('approval_required');
  await joinGroup(db(), user, g.id);
  return c.json({ id: g.id });
});

social.post('/groups/:id/request', async (c) => {
  const user = c.get('user');
  await rateLimit(`joinreq:${user.id}`, 10, 3600);
  const q = db();
  const g = await publicGroup(q, c.req.param('id'));
  if (g.join_policy !== 'request') throw conflict('open_membership');
  if (await get(q, 'SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?', [g.id, user.id])) throw conflict('already_member');
  if (await isBanned(q, g.id, user.id)) throw forbidden('banned_from_group');
  const why = await incompatibility(q, user.id, g);
  if (why) throw conflict(why.code, why.detail);
  const open = Number((await get<{ n: number }>(q, "SELECT COUNT(*) AS n FROM group_join_requests WHERE user_id = ? AND status = 'pending'", [user.id]))?.n ?? 0);
  if (open >= 10) throw conflict('too_many_requests');
  const b = await readJson(c.req.raw);
  const note = cleanDescription(b.note ?? '');
  const n = await run(q, "INSERT OR IGNORE INTO group_join_requests (id, group_id, user_id, note, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)", [id(), g.id, user.id, note, now()]);
  if (!n) throw conflict('request_pending');
  return c.json({ ok: true });
});

social.delete('/groups/:id/request', async (c) => {
  await run(db(), "UPDATE group_join_requests SET status = 'cancelled' WHERE group_id = ? AND user_id = ? AND status = 'pending'", [c.req.param('id'), c.get('user').id]);
  return c.json({ ok: true });
});

social.get('/groups/:id/requests', async (c) => {
  const gid = c.req.param('id');
  const role = await requireMember(db(), gid, c.get('user').id);
  if (!isMod(role)) throw forbidden();
  const rows = await all(db(), `SELECT r.id, r.note, r.created_at AS at, u.username, u.display_name AS displayName, u.avatar, u.avatar_color AS avatarColor,
                                       (SELECT group_concat(ul.lang || ':' || ul.level) FROM user_languages ul WHERE ul.user_id = u.id AND ul.lang = g.lang) AS level
                                  FROM group_join_requests r JOIN users u ON u.id = r.user_id JOIN groups g ON g.id = r.group_id
                                 WHERE r.group_id = ? AND r.status = 'pending' ORDER BY r.created_at`, [gid]);
  return c.json({ requests: rows });
});

social.post('/groups/:id/requests/:rid', async (c) => {
  const user = c.get('user');
  const gid = c.req.param('id');
  const q = db();
  const role = await requireMember(q, gid, user.id);
  if (!isMod(role)) throw forbidden();
  const b = await readJson(c.req.raw);
  const approve = bool(b, 'approve');
  if (approve === undefined) throw bad('missing_field', { field: 'approve' });
  const req = await get<{ user_id: string }>(q, "SELECT user_id FROM group_join_requests WHERE id = ? AND group_id = ? AND status = 'pending'", [c.req.param('rid'), gid]);
  if (!req) throw notFound();
  if (!approve) {
    await run(q, "UPDATE group_join_requests SET status = 'rejected', decided_by = ?, decided_at = ? WHERE id = ?", [user.id, now(), c.req.param('rid')]);
    return c.json({ ok: true });
  }
  const g = await get<GroupSettings>(q, 'SELECT * FROM groups WHERE id = ?', [gid]);
  const why = await incompatibility(q, req.user_id, g!);
  if (why) throw conflict(why.code, why.detail);
  const r = await addMember(q, gid, req.user_id); // capacity and ban are re-checked atomically here
  if (r === 'full' || r === 'banned') joinErrorFor(r);
  await run(q, "UPDATE group_join_requests SET status = 'approved', decided_by = ?, decided_at = ? WHERE id = ?", [user.id, now(), c.req.param('rid')]);
  return c.json({ ok: true });
});

social.get('/groups/:id', async (c) => c.json(await groupOut(db(), c.req.param('id'), c.get('user'))));

social.patch('/groups/:id', async (c) => {
  const user = c.get('user');
  const gid = c.req.param('id');
  const q = db();
  const role = await requireMember(q, gid, user.id);
  if (role !== 'owner') throw forbidden('owner_only');
  const g = await get<GroupSettings & { name: string; timezone: string }>(q, 'SELECT * FROM groups WHERE id = ?', [gid]);
  const b = await readJson(c.req.raw);
  const s = readSettings(b, g);
  validateSettings(s);
  const count = Number((await get<{ n: number }>(q, 'SELECT COUNT(*) AS n FROM group_members WHERE group_id = ?', [gid]))?.n ?? 0);
  if (s.max_members < count) throw conflict('max_below_members', { members: count });
  // Refuse settings that would silently give existing members wrong-language content.
  const blocked = [];
  for (const m of await all<{ user_id: string; username: string }>(q, 'SELECT m.user_id, u.username FROM group_members m JOIN users u ON u.id = m.user_id WHERE group_id = ?', [gid])) {
    const why = await incompatibility(q, m.user_id, s, { ignoreRange: m.user_id === user.id });
    if (why) blocked.push({ username: m.username, reason: why.code });
  }
  if (blocked.length) throw conflict('members_incompatible', blocked);
  const name = b.name !== undefined ? cleanName(b.name) : g!.name;
  const tz = typeof b.timezone === 'string' && isValidTimeZone(b.timezone) ? b.timezone : g!.timezone;
  await run(q, `UPDATE groups SET name = ?, word_mode = ?, allow_mixed_levels = ?, allow_mixed_languages = ?, lang = ?, level = ?, timezone = ?,
                  description = ?, visibility = ?, max_members = ?, level_min = ?, level_max = ?, join_policy = ? WHERE id = ?`,
    [name, s.word_mode, s.allow_mixed_levels, s.allow_mixed_languages, s.lang, s.level, tz, s.description, s.visibility, s.max_members, s.level_min, s.level_max, s.join_policy, gid]);
  return c.json(await groupOut(q, gid, user));
});

social.delete('/groups/:id', async (c) => {
  const gid = c.req.param('id');
  const role = await requireMember(db(), gid, c.get('user').id);
  if (role !== 'owner') throw forbidden('owner_only');
  const b = await readJson(c.req.raw);
  const g = await get<{ name: string }>(db(), 'SELECT name FROM groups WHERE id = ?', [gid]);
  // Deleting is irreversible: the owner must type the group's name.
  if (typeof b.confirmName !== 'string' || b.confirmName.trim() !== g!.name) throw bad('confirmation_required');
  await tx(db(), async (t) => {
    await run(t, 'UPDATE users SET primary_group_id = NULL WHERE primary_group_id = ?', [gid]);
    await deleteRows(t, 'groups', 'id = ?', [gid]);
  });
  return c.json({ ok: true });
});

social.post('/groups/:id/regenerate-code', async (c) => {
  const gid = c.req.param('id');
  const role = await requireMember(db(), gid, c.get('user').id);
  if (!isMod(role)) throw forbidden();
  await run(db(), 'UPDATE groups SET invite_code = ? WHERE id = ?', [inviteCode(), gid]);
  return c.json(await groupOut(db(), gid, c.get('user')));
});

social.post('/groups/:id/leave', async (c) => {
  const user = c.get('user');
  const gid = c.req.param('id');
  const q = db();
  const role = await requireMember(q, gid, user.id);
  const others = Number((await get<{ n: number }>(q, 'SELECT COUNT(*) AS n FROM group_members WHERE group_id = ? AND user_id <> ?', [gid, user.id]))?.n ?? 0);
  // A group is never left ownerless: transfer first, or (as the last member) leaving closes the group.
  if (role === 'owner' && others > 0) throw conflict('transfer_ownership_first');
  await tx(q, async (t) => {
    if (role === 'owner') await deleteRows(t, 'groups', 'id = ?', [gid]);
    else await run(t, 'DELETE FROM group_members WHERE group_id = ? AND user_id = ?', [gid, user.id]);
    await run(t, 'UPDATE users SET primary_group_id = NULL WHERE id = ? AND primary_group_id = ?', [user.id, gid]);
  });
  return c.json({ ok: true });
});

social.post('/groups/:id/transfer', async (c) => {
  const user = c.get('user');
  const gid = c.req.param('id');
  const q = db();
  if (await requireMember(q, gid, user.id) !== 'owner') throw forbidden('owner_only');
  const b = await readJson(c.req.raw);
  const target = str(b, 'userId', { max: 64 });
  if (target === user.id) throw bad('invalid_field', { field: 'userId' });
  await requireMember(q, gid, target);
  await tx(q, async (t) => {
    await run(t, "UPDATE group_members SET role = 'owner' WHERE group_id = ? AND user_id = ?", [gid, target]);
    await run(t, "UPDATE group_members SET role = 'admin' WHERE group_id = ? AND user_id = ?", [gid, user.id]);
  });
  return c.json(await groupOut(q, gid, user));
});

social.post('/groups/:id/read', async (c) => {
  const gid = c.req.param('id');
  await requireMember(db(), gid, c.get('user').id);
  await run(db(), 'UPDATE group_members SET last_read_at = ? WHERE group_id = ? AND user_id = ?', [now(), gid, c.get('user').id]);
  return c.json({ ok: true });
});

social.post('/groups/:id/members/:uid', async (c) => {
  const user = c.get('user');
  const gid = c.req.param('id');
  const target = c.req.param('uid');
  const q = db();
  const role = await requireMember(q, gid, user.id);
  const targetRole = await requireMember(q, gid, target);
  // Moderators manage ordinary members only; nobody manages themselves or the owner here.
  if (role === 'member' || target === user.id || targetRole === 'owner' || (role === 'admin' && targetRole === 'admin')) throw forbidden();
  const b = await readJson(c.req.raw);
  const action = oneOf(b, 'action', ['promote', 'demote', 'remove', 'mute', 'unmute'] as const)!;
  if ((action === 'promote' || action === 'demote') && role !== 'owner') throw forbidden();
  if (action === 'promote') await run(q, "UPDATE group_members SET role = 'admin' WHERE group_id = ? AND user_id = ?", [gid, target]);
  if (action === 'demote') await run(q, "UPDATE group_members SET role = 'member' WHERE group_id = ? AND user_id = ?", [gid, target]);
  if (action === 'remove') {
    await run(q, 'DELETE FROM group_members WHERE group_id = ? AND user_id = ?', [gid, target]);
    await run(q, 'UPDATE users SET primary_group_id = NULL WHERE id = ? AND primary_group_id = ?', [target, gid]);
  }
  if (action === 'mute') await run(q, 'UPDATE group_members SET muted_until = ? WHERE group_id = ? AND user_id = ?', [new Date(Date.now() + 86_400_000).toISOString(), gid, target]);
  if (action === 'unmute') await run(q, 'UPDATE group_members SET muted_until = NULL WHERE group_id = ? AND user_id = ?', [gid, target]);
  return c.json(await groupOut(q, gid, user));
});

// Bans: owner only. A ban removes the member and blocks every way back in (code, invite, request, discovery, random join).
social.get('/groups/:id/bans', async (c) => {
  const gid = c.req.param('id');
  if (!isMod(await requireMember(db(), gid, c.get('user').id))) throw forbidden();
  const bans = await all(db(), `SELECT b.user_id AS userId, b.reason, b.created_at AS at, u.username, u.display_name AS displayName FROM group_bans b JOIN users u ON u.id = b.user_id WHERE b.group_id = ? ORDER BY b.created_at DESC`, [gid]);
  return c.json({ bans });
});

social.post('/groups/:id/bans', async (c) => {
  const user = c.get('user');
  const gid = c.req.param('id');
  const q = db();
  if (await requireMember(q, gid, user.id) !== 'owner') throw forbidden('owner_only');
  const b = await readJson(c.req.raw);
  const target = str(b, 'userId', { max: 64 });
  if (target === user.id) throw forbidden();
  if (!(await get(q, 'SELECT 1 FROM users WHERE id = ?', [target]))) throw notFound('user_not_found');
  await tx(q, async (t) => {
    await run(t, 'DELETE FROM group_members WHERE group_id = ? AND user_id = ?', [gid, target]);
    await run(t, 'INSERT OR REPLACE INTO group_bans (group_id, user_id, banned_by, reason, created_at) VALUES (?, ?, ?, ?, ?)', [gid, target, user.id, str(b, 'reason', { max: 200, optional: true }), now()]);
    await run(t, "UPDATE group_invites SET status = 'declined' WHERE group_id = ? AND invited_user_id = ? AND status = 'pending'", [gid, target]);
    await run(t, "UPDATE group_join_requests SET status = 'rejected', decided_by = ?, decided_at = ? WHERE group_id = ? AND user_id = ? AND status = 'pending'", [user.id, now(), gid, target]);
    await run(t, 'UPDATE users SET primary_group_id = NULL WHERE id = ? AND primary_group_id = ?', [target, gid]);
  });
  return c.json({ ok: true });
});

social.delete('/groups/:id/bans/:uid', async (c) => {
  const gid = c.req.param('id');
  if (await requireMember(db(), gid, c.get('user').id) !== 'owner') throw forbidden('owner_only');
  await run(db(), 'DELETE FROM group_bans WHERE group_id = ? AND user_id = ?', [gid, c.req.param('uid')]);
  return c.json({ ok: true });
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
  if (await isBanned(db(), gid, target.id)) throw forbidden('banned_from_group');
  if (await blockedEitherWay(db(), user.id, target.id)) return c.json({ ok: true }); // silently: never reveal who blocked whom
  const prior = await get<{ id: string; status: string }>(db(), 'SELECT id, status FROM group_invites WHERE group_id = ? AND invited_user_id = ?', [gid, target.id]);
  const inviteId = prior?.id ?? id();
  await run(db(), `INSERT INTO group_invites (id, group_id, invited_user_id, invited_by, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)
                   ON CONFLICT(group_id, invited_user_id) DO UPDATE SET status = 'pending', invited_by = excluded.invited_by`, [inviteId, gid, target.id, user.id, now()]);
  if (prior?.status !== 'pending') notifyInvite(inviteId, gid, target.id, user.id); // inviting again while it is open is not a new event
  return c.json({ ok: true });
});

social.post('/invites/:id', async (c) => {
  const user = c.get('user');
  const b = await readJson(c.req.raw);
  const inv = await get<{ group_id: string }>(db(), "SELECT group_id FROM group_invites WHERE id = ? AND invited_user_id = ? AND status = 'pending'", [c.req.param('id'), user.id]);
  if (!inv) throw notFound();
  if (bool(b, 'accept')) await joinGroup(db(), user, inv.group_id);
  else await run(db(), "UPDATE group_invites SET status = 'declined' WHERE id = ?", [c.req.param('id')]);
  resolveNotifications(user.id, `invite:${c.req.param('id')}:`);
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
interface MsgRow { id: string; user_id: string | null; body: string; created_at: string; deleted_at: string | null; reply_to: string | null; username: string | null; displayName: string | null; avatar: string | null; avatarColor: string | null;
  r_body: string | null; r_deleted: string | null; r_name: string | null }

social.get('/groups/:id/messages', async (c) => {
  const user = c.get('user');
  const gid = c.req.param('id');
  await requireMember(db(), gid, user.id);
  const after = c.req.query('after') ?? '';
  const before = c.req.query('before') ?? '';
  const limit = before ? 50 : 100;
  // Messages from people the viewer blocked are hidden for the viewer only.
  const rows = await all<MsgRow>(db(),
    `SELECT * FROM (SELECT c.id, c.user_id, c.body, c.created_at, c.deleted_at, c.reply_to, u.username, u.display_name AS displayName, u.avatar, u.avatar_color AS avatarColor,
                           p.body AS r_body, p.deleted_at AS r_deleted, pu.display_name AS r_name
       FROM chat_messages c LEFT JOIN users u ON u.id = c.user_id
       LEFT JOIN chat_messages p ON p.id = c.reply_to LEFT JOIN users pu ON pu.id = p.user_id
      WHERE c.group_id = ? AND c.created_at > ? AND (? = '' OR c.created_at < ?)
        AND NOT EXISTS (SELECT 1 FROM user_blocks ub WHERE ub.blocker_id = ? AND ub.blocked_id = c.user_id)
      ORDER BY c.created_at DESC LIMIT ?) ORDER BY created_at`, [gid, after, before, before, user.id, limit + 1]);
  const hasMore = rows.length > limit;
  if (hasMore) rows.shift();
  const ids = rows.map((r) => r.id);
  const reactions = ids.length ? await all<{ message_id: string; emoji: string; n: number; mine: number }>(db(),
    `SELECT message_id, emoji, COUNT(*) AS n, SUM(user_id = ?) AS mine FROM message_reactions WHERE message_id IN (${ids.map(() => '?').join(',')}) GROUP BY message_id, emoji`, [user.id, ...ids]) : [];
  const readRow = await get<{ last: string | null; joined: string }>(db(), 'SELECT last_read_at AS last, joined_at AS joined FROM group_members WHERE group_id = ? AND user_id = ?', [gid, user.id]);
  return c.json({
    hasMore, lastReadAt: readRow?.last ?? readRow?.joined ?? null,
    messages: rows.map((r) => ({
      id: r.id, userId: r.user_id, body: r.deleted_at ? null : r.body, deleted: Boolean(r.deleted_at), at: r.created_at,
      replyTo: r.reply_to && r.r_body !== null ? { id: r.reply_to, body: r.r_deleted ? null : r.r_body.slice(0, 120), name: r.r_name } : null,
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
  let replyTo: string | null = null;
  if (typeof b.replyTo === 'string' && b.replyTo) {
    if (!(await get(db(), 'SELECT 1 FROM chat_messages WHERE id = ? AND group_id = ?', [b.replyTo, gid]))) throw bad('invalid_field', { field: 'replyTo' });
    replyTo = b.replyTo;
  }
  const mid = id();
  await run(db(), 'INSERT INTO chat_messages (id, group_id, user_id, body, created_at, reply_to) VALUES (?, ?, ?, ?, ?, ?)', [mid, gid, user.id, str(b, 'body', { max: 1000 }), now(), replyTo]);
  await touchGroup(db(), gid);
  await run(db(), 'UPDATE group_members SET last_read_at = ? WHERE group_id = ? AND user_id = ?', [now(), gid, user.id]);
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

// Reports -------------------------------------------------------------------------
social.post('/messages/:id/report', async (c) => {
  const user = c.get('user');
  await rateLimit(`report:${user.id}`, 30, 86400);
  const m = await get<{ group_id: string; user_id: string | null }>(db(), 'SELECT group_id, user_id FROM chat_messages WHERE id = ?', [c.req.param('id')]);
  if (!m) throw notFound();
  await requireMember(db(), m.group_id, user.id);
  const b = await readJson(c.req.raw);
  await run(db(), "INSERT OR IGNORE INTO reports (id, group_id, message_id, reporter_id, reason, created_at, target_type, target_user_id) VALUES (?, ?, ?, ?, ?, ?, 'message', ?)",
    [id(), m.group_id, c.req.param('id'), user.id, str(b, 'reason', { max: 300, optional: true }), now(), m.user_id]);
  return c.json({ ok: true });
});

/** Report a member ({type:'user', userId}) or the group itself ({type:'group'}). Group reports need no membership when the group is public. */
social.post('/groups/:id/reports', async (c) => {
  const user = c.get('user');
  const gid = c.req.param('id');
  await rateLimit(`report:${user.id}`, 30, 86400);
  const b = await readJson(c.req.raw);
  const type = oneOf(b, 'type', ['user', 'group'] as const)!;
  const reason = str(b, 'reason', { max: 300, optional: true });
  const q = db();
  if (type === 'group') {
    const g = await get<{ visibility: string }>(q, 'SELECT visibility FROM groups WHERE id = ?', [gid]);
    const member = await get(q, 'SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?', [gid, user.id]);
    if (!g || (g.visibility !== 'public' && !member)) throw notFound();
    await run(q, "INSERT OR IGNORE INTO reports (id, group_id, reporter_id, reason, created_at, target_type) VALUES (?, ?, ?, ?, ?, 'group')", [id(), gid, user.id, reason, now()]);
    return c.json({ ok: true });
  }
  await requireMember(q, gid, user.id);
  const target = str(b, 'userId', { max: 64 });
  if (target === user.id) throw bad('invalid_field', { field: 'userId' });
  await requireMember(q, gid, target);
  await run(q, "INSERT OR IGNORE INTO reports (id, group_id, reporter_id, reason, created_at, target_type, target_user_id) VALUES (?, ?, ?, ?, ?, 'user', ?)", [id(), gid, user.id, reason, now(), target]);
  return c.json({ ok: true });
});

const reportSelect = `SELECT r.id, r.group_id AS groupId, g.name AS groupName, r.target_type AS type, r.reason, r.status, r.created_at AS at, r.resolution_note AS note,
        ru.username AS reporter, tu.username AS target, tu.id AS targetId, r.message_id AS messageId,
        CASE WHEN cm.deleted_at IS NULL THEN cm.body ELSE NULL END AS messageBody
   FROM reports r JOIN groups g ON g.id = r.group_id JOIN users ru ON ru.id = r.reporter_id LEFT JOIN users tu ON tu.id = r.target_user_id LEFT JOIN chat_messages cm ON cm.id = r.message_id`;

async function resolveReport(q: Q, actor: AuthUser, reportId: string, groupScope: string | null, b: Record<string, unknown>) {
  const status = oneOf(b, 'status', ['resolved', 'dismissed'] as const)!;
  const r = await get<{ message_id: string | null; group_id: string }>(q, groupScope ? 'SELECT message_id, group_id FROM reports WHERE id = ? AND group_id = ? AND target_type <> ?' : 'SELECT message_id, group_id FROM reports WHERE id = ?', groupScope ? [reportId, groupScope, 'group'] : [reportId]);
  if (!r) throw notFound();
  if (bool(b, 'deleteMessage') && r.message_id) await run(q, "UPDATE chat_messages SET deleted_at = ?, deleted_by = ?, body = '[deleted]' WHERE id = ? AND deleted_at IS NULL", [now(), actor.id, r.message_id]);
  await run(q, 'UPDATE reports SET status = ?, resolved_by = ?, resolved_at = ?, resolution_note = ? WHERE id = ?', [status, actor.id, now(), str(b, 'note', { max: 300, optional: true }) || null, reportId]);
}

// Owner and moderators review message/user reports of their own group (reports about the group itself go to site admins).
social.get('/groups/:id/reports', async (c) => {
  const gid = c.req.param('id');
  if (!isMod(await requireMember(db(), gid, c.get('user').id))) throw forbidden();
  return c.json({ reports: await all(db(), `${reportSelect} WHERE r.group_id = ? AND r.target_type <> 'group' AND r.status = 'open' ORDER BY r.created_at DESC LIMIT 100`, [gid]) });
});
social.post('/groups/:id/reports/:rid', async (c) => {
  const gid = c.req.param('id');
  if (!isMod(await requireMember(db(), gid, c.get('user').id))) throw forbidden();
  await resolveReport(db(), c.get('user'), c.req.param('rid'), gid, await readJson(c.req.raw));
  return c.json({ ok: true });
});

// Site-wide review: usernames listed in the ORDLEK_ADMINS environment variable (comma separated).
const requireSiteAdmin = (user: AuthUser) => {
  if (!isSiteAdmin(user.username)) throw forbidden('not_site_admin');
};
social.get('/admin/reports', async (c) => {
  requireSiteAdmin(c.get('user'));
  const status = c.req.query('status') === 'all' ? null : 'open';
  const rows = await all(db(), `${reportSelect} ${status ? "WHERE r.status = 'open'" : ''} ORDER BY r.created_at DESC LIMIT 200`);
  return c.json({ reports: rows });
});
social.post('/admin/reports/:rid', async (c) => {
  requireSiteAdmin(c.get('user'));
  await resolveReport(db(), c.get('user'), c.req.param('rid'), null, await readJson(c.req.raw));
  return c.json({ ok: true });
});

// Blocks --------------------------------------------------------------------------
social.get('/blocks', async (c) => {
  const blocks = await all(db(), `SELECT u.username, u.display_name AS displayName, u.avatar, u.avatar_color AS avatarColor FROM user_blocks b JOIN users u ON u.id = b.blocked_id WHERE b.blocker_id = ? ORDER BY b.created_at DESC`, [c.get('user').id]);
  return c.json({ blocks });
});
social.post('/users/:username/block', async (c) => {
  const user = c.get('user');
  await rateLimit(`block:${user.id}`, 60, 3600);
  const t = await get<{ id: string }>(db(), 'SELECT id FROM users WHERE username = ?', [c.req.param('username')]);
  if (!t) throw notFound('user_not_found');
  if (t.id === user.id) throw bad('cannot_block_self');
  await run(db(), 'INSERT OR IGNORE INTO user_blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)', [user.id, t.id, now()]);
  return c.json({ ok: true });
});
social.delete('/users/:username/block', async (c) => {
  const t = await get<{ id: string }>(db(), 'SELECT id FROM users WHERE username = ?', [c.req.param('username')]);
  if (t) await run(db(), 'DELETE FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?', [c.get('user').id, t.id]);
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
  // Public groups put strangers together, so "people in your groups" only counts private groups (invite-only circles).
  const sharesGroup = Boolean(await get(q, "SELECT 1 FROM group_members a JOIN group_members b ON a.group_id = b.group_id JOIN groups g ON g.id = a.group_id WHERE a.user_id = ? AND b.user_id = ? AND g.visibility = 'private'", [viewer.id, u.id]));
  const visible = self || u.profile_visibility === 'public' || (u.profile_visibility === 'groups' && sharesGroup);
  const base = { username: u.username, displayName: u.display_name, avatar: u.avatar, avatarColor: u.avatar_color, self, visible };
  if (!visible) return c.json(base);
  for (const g of await all<{ group_id: string }>(q, 'SELECT group_id FROM group_members WHERE user_id = ?', [u.id])) await weeklyHistory(g.group_id);
  const languages = await all(q, 'SELECT lang, level, level_set_by AS setBy FROM user_languages WHERE user_id = ?', [u.id]);
  return c.json({ ...base, memberSince: u.created_at, languages, stats: await statsFor(u.id, dayInTz(u.timezone)) });
});

export { type LangCode };

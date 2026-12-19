// Community groups (iteration 4, section 17): validation, atomic membership, discovery, moderation helpers.
// SQLite has no row-level security, so every caller checks authorisation here or in the route before touching rows.
import { all, get, run, now, type Q } from '../db.ts';
import { bad, conflict, forbidden, notFound } from '../http.ts';
import { dayInTz } from '../../shared/dates.ts';
import { LANGUAGES, LANG_CODES, isLang, isLevel, levelIndex, type LangCode } from '../../shared/languages.ts';

export const NAME_MIN = 3;
export const NAME_MAX = 40;
export const DESC_MAX = 300;
export const MAX_MEMBERS_DEFAULT = 10;
export const MAX_MEMBERS_RANGE = [2, 30] as const;

/** Length in characters as users count them (code points), so names in any script obey the same limits. */
export const charLen = (s: string) => [...s].length;

export function cleanName(raw: unknown): string {
  if (typeof raw !== 'string') throw bad('missing_field', { field: 'name' });
  // Collapse whitespace; control and bidi-override characters have no place in a group name.
  const s = raw.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim();
  if (charLen(s) < NAME_MIN || charLen(s) > NAME_MAX) throw bad('invalid_length', { field: 'name', min: NAME_MIN, max: NAME_MAX });
  return s;
}
export function cleanDescription(raw: unknown): string {
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string') throw bad('invalid_field', { field: 'description' });
  const s = raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim();
  if (charLen(s) > DESC_MAX) throw bad('invalid_length', { field: 'description', min: 0, max: DESC_MAX });
  return s;
}
export function cleanMaxMembers(raw: unknown, fallback = MAX_MEMBERS_DEFAULT): number {
  if (raw === undefined || raw === null) return fallback;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < MAX_MEMBERS_RANGE[0] || raw > MAX_MEMBERS_RANGE[1]) throw bad('invalid_max_members', { min: MAX_MEMBERS_RANGE[0], max: MAX_MEMBERS_RANGE[1] });
  return raw;
}

/** [min, max] proficiency range in the language's own ordering (JLPT: N5 is the easiest), or null for "all levels". */
export function cleanLevelRange(lang: string | null, min: unknown, max: unknown): { min: string; max: string } | null {
  if ((min === undefined || min === null || min === '') && (max === undefined || max === null || max === '')) return null;
  if (!lang || !isLang(lang)) throw bad('group_language_required');
  const lo = min ?? max;
  const hi = max ?? min;
  if (!isLevel(lang, lo) || !isLevel(lang, hi)) throw bad('invalid_level');
  const range = levelIndex(lang, lo) <= levelIndex(lang, hi) ? { min: lo as string, max: hi as string } : null;
  if (!range) throw bad('invalid_level_range');
  const all = LANGUAGES[lang].levels;
  return range.min === all[0] && range.max === all[all.length - 1] ? null : range;
}
export function inRange(lang: string, range: { min: string | null; max: string | null }, level: string | null | undefined): boolean {
  if (!range.min || !range.max || !isLang(lang)) return true;
  if (!level || !isLevel(lang, level)) return false;
  const i = levelIndex(lang, level);
  return i >= levelIndex(lang, range.min) && i <= levelIndex(lang, range.max);
}

const adminNames = () => (process.env.ORDLEK_ADMINS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
/** Site administrators who review reports: usernames in the ORDLEK_ADMINS env list (comma separated). */
export const isSiteAdmin = (username: string) => adminNames().includes(username.toLowerCase());

export async function touchGroup(q: Q, groupId: string) {
  await run(q, 'UPDATE groups SET last_activity_at = ? WHERE id = ?', [now(), groupId]);
}

export async function isBanned(q: Q, groupId: string, userId: string) {
  return Boolean(await get(q, 'SELECT 1 FROM group_bans WHERE group_id = ? AND user_id = ?', [groupId, userId]));
}

/**
 * Add a member only if the group has room, the user is not banned and not already a member, in ONE statement:
 * simultaneous joins can never exceed max_members because SQLite serialises writes.
 */
export async function addMember(q: Q, groupId: string, userId: string, role: 'member' | 'admin' | 'owner' = 'member'): Promise<'added' | 'already' | 'full' | 'banned'> {
  const g = await get<{ timezone: string }>(q, 'SELECT timezone FROM groups WHERE id = ?', [groupId]);
  if (!g) throw notFound('invalid_invite');
  if (await isBanned(q, groupId, userId)) return 'banned';
  const n = await run(q,
    `INSERT INTO group_members (group_id, user_id, role, joined_at, joined_day, last_read_at)
     SELECT ?, ?, ?, ?, ?, ?
      WHERE (SELECT COUNT(*) FROM group_members WHERE group_id = ?) < (SELECT max_members FROM groups WHERE id = ?)
        AND NOT EXISTS (SELECT 1 FROM group_bans WHERE group_id = ? AND user_id = ?)
        AND NOT EXISTS (SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?)`,
    [groupId, userId, role, now(), dayInTz(g.timezone), now(), groupId, groupId, groupId, userId, groupId, userId]);
  if (n) {
    await run(q, "UPDATE group_invites SET status = 'accepted' WHERE group_id = ? AND invited_user_id = ?", [groupId, userId]);
    await run(q, "UPDATE group_join_requests SET status = 'approved' WHERE group_id = ? AND user_id = ? AND status = 'pending'", [groupId, userId]);
    await touchGroup(q, groupId);
    return 'added';
  }
  if (await get(q, 'SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?', [groupId, userId])) return 'already';
  if (await isBanned(q, groupId, userId)) return 'banned';
  return 'full';
}

export function joinErrorFor(result: 'full' | 'banned'): never {
  if (result === 'banned') throw forbidden('banned_from_group');
  throw conflict('group_full');
}

/** Whether either user has blocked the other. */
export async function blockedEitherWay(q: Q, a: string, b: string) {
  return Boolean(await get(q, 'SELECT 1 FROM user_blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)', [a, b, b, a]));
}

export interface PublicCard {
  id: string; name: string; description: string; lang: string; levelMin: string | null; levelMax: string | null;
  members: number; maxMembers: number; joinPolicy: 'open' | 'request'; lastActivityAt: string | null; createdAt: string;
  state: 'member' | 'requested' | 'none'; wordMode: 'shared' | 'individual';
}

interface DiscoverOpts {
  userId: string; q?: string; lang?: string; level?: string; places?: boolean; size?: string; open?: boolean;
  sort?: string; offset?: number; limit?: number; randomPool?: boolean;
}

const lit = (s: string) => `'${s.replace(/'/g, "''")}'`; // only ever called with values from the LANGUAGES constant
function levelSet(lang: LangCode, level: string) {
  const levels = LANGUAGES[lang].levels;
  const i = levels.indexOf(level);
  return { before: levels.slice(0, i + 1).map(lit).join(','), after: levels.slice(i).map(lit).join(',') };
}
/** SQL condition: the group's [min,max] range contains `level` (or the group takes all levels). */
function rangeContains(lang: LangCode, level: string) {
  const { before, after } = levelSet(lang, level);
  return `(g.level_min IS NULL OR (g.level_min IN (${before}) AND g.level_max IN (${after})))`;
}

/**
 * Public discovery. Reads only public groups and returns only safe card fields: never invite codes, messages,
 * member lists or learning records. Groups the viewer is banned from are hidden entirely.
 */
export async function discover(q: Q, o: DiscoverOpts): Promise<{ groups: PublicCard[]; nextCursor: string | null }> {
  const limit = Math.min(30, Math.max(1, o.limit ?? 12));
  const offset = Math.max(0, o.offset ?? 0);
  const where: string[] = ["g.visibility = 'public'", 'g.lang IS NOT NULL', 'NOT EXISTS (SELECT 1 FROM group_bans b WHERE b.group_id = g.id AND b.user_id = ?)'];
  const args: (string | number)[] = [o.userId];

  const mine = await all<{ lang: string; level: string }>(q, 'SELECT lang, level FROM user_languages WHERE user_id = ?', [o.userId]);
  if (o.q) {
    const term = `%${o.q.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
    where.push("(g.name LIKE ? ESCAPE '\\' OR g.description LIKE ? ESCAPE '\\')");
    args.push(term, term);
  }
  if (o.lang && isLang(o.lang)) {
    where.push('g.lang = ?');
    args.push(o.lang);
    if (o.level && isLevel(o.lang, o.level)) where.push(rangeContains(o.lang, o.level));
  }
  if (o.places) where.push('(SELECT COUNT(*) FROM group_members m WHERE m.group_id = g.id) < g.max_members');
  if (o.open) where.push("g.join_policy = 'open'");
  if (o.size === 'small') where.push('g.max_members <= 5');
  else if (o.size === 'medium') where.push('g.max_members BETWEEN 6 AND 15');
  else if (o.size === 'large') where.push('g.max_members >= 16');
  if (o.randomPool) {
    where.push("g.join_policy = 'open'", '(SELECT COUNT(*) FROM group_members m WHERE m.group_id = g.id) < g.max_members',
      'NOT EXISTS (SELECT 1 FROM group_members m WHERE m.group_id = g.id AND m.user_id = ?)');
    args.push(o.userId);
    const langs = mine.filter((m) => isLang(m.lang) && (!o.lang || m.lang === o.lang));
    if (!langs.length) return { groups: [], nextCursor: null };
    where.push('(' + langs.map((m) => `(g.lang = ${lit(m.lang)} AND ${rangeContains(m.lang as LangCode, m.level)})`).join(' OR ') + ')');
    where.push(`NOT EXISTS (SELECT 1 FROM group_members m JOIN user_blocks ub ON (ub.blocker_id = ? AND ub.blocked_id = m.user_id) OR (ub.blocked_id = ? AND ub.blocker_id = m.user_id) WHERE m.group_id = g.id)`);
    args.push(o.userId, o.userId);
  }

  // Recommended: the viewer's language + level first, active groups with room next, and new groups still get a boost.
  const t = Date.now();
  const iso = (d: number) => new Date(t - d * 86_400_000).toISOString();
  const fit = mine.filter((m) => isLang(m.lang)).map((m) => `CASE WHEN g.lang = ${lit(m.lang)} THEN (CASE WHEN ${rangeContains(m.lang as LangCode, m.level)} THEN 100 ELSE 40 END) ELSE 0 END`);
  const score = `${fit.length ? `MAX(${[...fit, '0'].join(',')})` : '0'}
    + CASE WHEN (SELECT COUNT(*) FROM group_members m WHERE m.group_id = g.id) < g.max_members THEN 20 ELSE -60 END
    + CASE WHEN g.last_activity_at > ${lit(iso(1))} THEN 30 WHEN g.last_activity_at > ${lit(iso(7))} THEN 20 WHEN g.last_activity_at > ${lit(iso(30))} THEN 8 ELSE 0 END
    + CASE WHEN g.created_at > ${lit(iso(7))} THEN 15 ELSE 0 END
    + CASE WHEN g.join_policy = 'open' THEN 5 ELSE 0 END`;
  const order = o.sort === 'activity' ? 'g.last_activity_at DESC, g.id' : o.sort === 'new' ? 'g.created_at DESC, g.id' : 'score DESC, g.last_activity_at DESC, g.id';

  const rows = await all<Record<string, unknown>>(q,
    `SELECT g.id, g.name, g.description, g.lang, g.level_min, g.level_max, g.join_policy, g.max_members, g.last_activity_at, g.created_at, g.word_mode,
            (SELECT COUNT(*) FROM group_members m WHERE m.group_id = g.id) AS members,
            EXISTS (SELECT 1 FROM group_members m WHERE m.group_id = g.id AND m.user_id = ?) AS is_member,
            EXISTS (SELECT 1 FROM group_join_requests r WHERE r.group_id = g.id AND r.user_id = ? AND r.status = 'pending') AS requested,
            ${score} AS score
       FROM groups g WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ? OFFSET ?`,
    [o.userId, o.userId, ...args, limit + 1, offset]);
  const page = rows.slice(0, limit).map((r) => ({
    id: r.id as string, name: r.name as string, description: r.description as string, lang: r.lang as string,
    levelMin: (r.level_min as string | null) ?? null, levelMax: (r.level_max as string | null) ?? null,
    members: Number(r.members), maxMembers: Number(r.max_members), joinPolicy: r.join_policy as 'open' | 'request',
    lastActivityAt: (r.last_activity_at as string | null) ?? null, createdAt: r.created_at as string, wordMode: r.word_mode as 'shared' | 'individual',
    state: Number(r.is_member) ? 'member' as const : Number(r.requested) ? 'requested' as const : 'none' as const,
  }));
  return { groups: page, nextCursor: rows.length > limit ? String(offset + limit) : null };
}

/** Why a user cannot be in a group with these settings (null = compatible). */
export async function compatibility(q: Q, userId: string, g: { lang: string | null; level: string | null; allow_mixed_levels: number; allow_mixed_languages: number; level_min?: string | null; level_max?: string | null }, opts: { ignoreRange?: boolean } = {}): Promise<{ code: string; detail?: unknown } | null> {
  if (!g.lang) return null;
  const ul = await get<{ level: string }>(q, 'SELECT level FROM user_languages WHERE user_id = ? AND lang = ?', [userId, g.lang]);
  if (!g.allow_mixed_languages && !ul) return { code: 'language_mismatch', detail: { lang: g.lang } };
  if (!g.allow_mixed_levels && ul && ul.level !== g.level) return { code: 'level_mismatch', detail: { lang: g.lang, level: g.level } };
  if (!opts.ignoreRange && g.level_min && g.level_max && ul && !inRange(g.lang, { min: g.level_min, max: g.level_max }, ul.level)) return { code: 'level_out_of_range', detail: { lang: g.lang, min: g.level_min, max: g.level_max } };
  return null;
}

export { LANG_CODES };

// Community groups (iteration 4, section 17.11). Run alone: npx vitest run tests/unit/groups.test.ts
process.env.ORDLEK_MIGRATIONS_DRAFT = '1'; // also applies 006_groups.sql.draft until it is renamed to .sql
process.env.ORDLEK_ADMINS = 'siteadmin';
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { freshApp, signup as baseSignup, Agent } from './helpers.ts';
import { all, get, run } from '../../server/db.ts';
import { setProvider } from '../../server/ai/index.ts';
import { LANG_CODES, LANGUAGES } from '../../shared/languages.ts';
import { planMatches, pairKey } from '../../shared/matchmaking.ts';

let ctx: Awaited<ReturnType<typeof freshApp>>;
/** Registration is rate limited per address; every test user here comes from the same one. */
async function signup(app: typeof ctx.app, name: string, lang = 'fr', level = 'A1') {
  await run(ctx.client, "DELETE FROM rate_limits WHERE key LIKE 'register:%'");
  return baseSignup(app, name, lang, level);
}
const liftLimits = (like: string) => run(ctx.client, 'DELETE FROM rate_limits WHERE key LIKE ?', [like]);
beforeEach(async () => {
  setProvider(null);
  ctx = await freshApp();
});
afterEach(() => setProvider(null));

const idOf = async (a: Agent) => (await a.get('/api/me')).data.id as string;
const pub = (extra: Record<string, unknown> = {}) => ({ name: 'Franska för alla', visibility: 'public', lang: 'fr', ...extra });
const discover = async (a: Agent, qs = '') => (await a.get(`/api/groups/discover${qs ? `?${qs}` : ''}`)).data as { groups: any[]; nextCursor: string | null };

async function personalDay(a: Agent, sentence: string, meaning: string) {
  const today = (await a.get('/api/today')).data;
  for (const w of today.words) await a.post(`/api/today/words/${w.slot}/answer`, { answer: 'xyz' });
  const vocabId = today.words[0].word.id;
  return a.post('/api/sentences', { vocabId, text: `${sentence} ${today.words[0].word.lemma}`, intendedTranslation: meaning });
}

describe('17.2 creation and validation', () => {
  it('1. creates a public group with all settings; 2. creates a private group', async () => {
    const a = await signup(ctx.app, 'anna');
    const r = await a.post('/api/groups', pub({ description: 'Vi övar varje dag', levelMin: 'A1', levelMax: 'A2', maxMembers: 12, joinPolicy: 'request' }));
    expect(r.status).toBe(200);
    expect(r.data).toMatchObject({ visibility: 'public', lang: 'fr', levelMin: 'A1', levelMax: 'A2', maxMembers: 12, joinPolicy: 'request', description: 'Vi övar varje dag', myRole: 'owner' });
    const p = await a.post('/api/groups', { name: 'Hemliga', visibility: 'private' });
    expect(p.data).toMatchObject({ visibility: 'private', maxMembers: 10 });
    expect(p.data.inviteCode).toBeTruthy();
  });

  it('validates names (3-40 chars, any script, no blank), description (<=300), capacity (2-30), level range ordering', async () => {
    const a = await signup(ctx.app, 'anna');
    expect((await a.post('/api/groups', { name: '   ' })).status).toBe(400);
    expect((await a.post('/api/groups', { name: 'ab' })).status).toBe(400);
    expect((await a.post('/api/groups', { name: 'x'.repeat(41) })).status).toBe(400);
    expect((await a.post('/api/groups', { name: '日本語の勉強会' })).status).toBe(200);
    expect((await a.post('/api/groups', { name: '中文' })).status).toBe(400); // 2 characters
    expect((await a.post('/api/groups', { name: '中文学习小组' })).status).toBe(200);
    expect((await a.post('/api/groups', { name: 'Lång beskrivning', description: 'x'.repeat(301) })).status).toBe(400);
    expect((await a.post('/api/groups', { name: 'För få', maxMembers: 1 })).status).toBe(400);
    expect((await a.post('/api/groups', { name: 'För många', maxMembers: 31 })).status).toBe(400);
    expect((await a.post('/api/groups', pub({ levelMin: 'B2', levelMax: 'A1' }))).data.error).toBe('invalid_level_range');
    expect((await a.post('/api/groups', pub({ levelMin: 'N5', levelMax: 'N3' }))).data.error).toBe('invalid_level');
    // public groups need one language
    expect((await a.post('/api/groups', { name: 'Utan språk', visibility: 'public' })).data.error).toBe('public_requires_language');
  });

  it('3. existing and legacy-style groups stay private and out of discovery', async () => {
    const a = await signup(ctx.app, 'anna');
    const g = (await a.post('/api/groups', { name: 'Vänner', wordMode: 'individual' })).data; // payload from before iteration 4
    expect(g.visibility).toBe('private');
    expect((await discover(a)).groups).toHaveLength(0);
    // a row that existed before the migration reads back as private with the preserved data
    const row = await get<{ visibility: string; max_members: number; last_activity_at: string }>(ctx.client, 'SELECT visibility, max_members, last_activity_at FROM groups WHERE id = ?', [g.id]);
    expect(row?.visibility).toBe('private');
  });

  it('shared words take a level inside the range', async () => {
    const a = await signup(ctx.app, 'anna');
    const g = (await a.post('/api/groups', pub({ wordMode: 'shared', levelMin: 'A2', levelMax: 'B1' }))).data;
    expect(g.level).toBe('A2');
    expect((await a.post('/api/groups', pub({ wordMode: 'shared', levelMin: 'A2', levelMax: 'B1', level: 'C1' }))).data.error).toBe('level_outside_range');
  });
});

describe('17.3 discovery', () => {
  it('4. public groups appear with safe card fields only; 5. private groups never do', async () => {
    const a = await signup(ctx.app, 'anna');
    const b = await signup(ctx.app, 'bertil');
    const pubG = (await a.post('/api/groups', pub({ description: 'Öppen grupp' }))).data;
    const priv = (await a.post('/api/groups', { name: 'Franska hemligheter', lang: 'fr', allowMixedLanguages: false })).data;
    await a.post(`/api/groups/${pubG.id}/messages`, { body: 'privat hälsning' });
    const found = await discover(b);
    expect(found.groups.map((g) => g.id)).toEqual([pubG.id]);
    expect(Object.keys(found.groups[0]).sort()).toEqual(['createdAt', 'description', 'id', 'joinPolicy', 'lang', 'lastActivityAt', 'levelMax', 'levelMin', 'maxMembers', 'members', 'name', 'state', 'wordMode']);
    const dump = JSON.stringify(found);
    for (const secret of [pubG.inviteCode, priv.inviteCode, 'privat hälsning', '@example', 'anna']) expect(dump).not.toContain(secret);
    // searching for the private group by name, description or code finds nothing
    expect((await discover(b, 'q=hemligheter')).groups).toHaveLength(0);
    expect((await discover(b, `q=${priv.inviteCode}`)).groups).toHaveLength(0);
    expect((await discover(b, 'q=Öppen')).groups).toHaveLength(1);
    // a private group answers by id exactly like a missing one
    expect((await b.post(`/api/groups/${priv.id}/join`)).status).toBe(404);
    expect((await b.post(`/api/groups/${priv.id}/request`, {})).status).toBe(404);
    expect((await b.post('/api/groups/nonexistent/join')).status).toBe(404);
    // turning a public group private removes it again
    await a.patch(`/api/groups/${pubG.id}`, { visibility: 'private' });
    expect((await discover(b)).groups).toHaveLength(0);
  });

  it('6. filters by language, level (JLPT reversed ordering), places, size, open membership; sorts and paginates', async () => {
    const a = await signup(ctx.app, 'anna', 'ja', 'N4');
    await a.put('/api/me/languages/zh', { level: 'HSK2' });
    await a.put('/api/me/languages/fr', { level: 'A1' });
    const mk = async (body: Record<string, unknown>) => (await liftLimits('pubgroups:%'), (await a.post('/api/groups', body)).data);
    const ja = await mk({ name: 'Japanska nybörjare', visibility: 'public', lang: 'ja', levelMin: 'N5', levelMax: 'N3' });
    const jaHard = await mk({ name: 'Japanska avancerad', visibility: 'public', lang: 'ja', levelMin: 'N2', levelMax: 'N1' });
    const zh = await mk({ name: 'Mandarin 1-3', visibility: 'public', lang: 'zh', levelMin: 'HSK1', levelMax: 'HSK3', maxMembers: 3, joinPolicy: 'request' });
    const fr = await mk({ name: 'Franska alla nivåer', visibility: 'public', lang: 'fr', maxMembers: 20 });
    const b = await signup(ctx.app, 'bertil');
    const ids = (r: { groups: any[] }) => r.groups.map((g) => g.id).sort();
    expect(ids(await discover(b, 'lang=ja'))).toEqual([ja.id, jaHard.id].sort());
    expect(ids(await discover(b, 'lang=ja&level=N4'))).toEqual([ja.id]); // N5 easiest: N5-N3 contains N4
    expect(ids(await discover(b, 'lang=ja&level=N5'))).toEqual([ja.id]);
    expect(ids(await discover(b, 'lang=ja&level=N1'))).toEqual([jaHard.id]);
    expect(ids(await discover(b, 'lang=zh&level=HSK4'))).toEqual([]);
    expect(ids(await discover(b, 'lang=zh&level=HSK2'))).toEqual([zh.id]);
    expect(ids(await discover(b, 'lang=fr&level=A2'))).toEqual([fr.id]); // all levels
    expect(ids(await discover(b, 'open=1'))).toEqual([ja.id, jaHard.id, fr.id].sort());
    expect(ids(await discover(b, 'size=small'))).toEqual([zh.id]);
    expect(ids(await discover(b, 'size=large'))).toEqual([fr.id]);
    // fill the 3-seat group (owner + 2) and it drops out of "places available"
    for (const n of ['carl', 'dora']) {
      const u = await signup(ctx.app, n, 'zh', 'HSK2');
      await u.post(`/api/groups/${zh.id}/request`, {});
      const reqs = (await a.get(`/api/groups/${zh.id}/requests`)).data.requests;
      await a.post(`/api/groups/${zh.id}/requests/${reqs[0].id}`, { approve: true });
    }
    expect(ids(await discover(b, 'places=1'))).not.toContain(zh.id);
    expect(ids(await discover(b))).toContain(zh.id); // still listed, just full
    // pagination
    const p1 = await discover(b, 'limit=2&sort=activity');
    expect(p1.groups).toHaveLength(2);
    expect(p1.nextCursor).toBe('2');
    const p2 = await discover(b, `limit=2&sort=activity&cursor=${p1.nextCursor}`);
    expect(p2.groups).toHaveLength(2);
    expect(p2.nextCursor).toBeNull();
    expect(new Set([...p1.groups, ...p2.groups].map((g) => g.id)).size).toBe(4);
  });

  it('recommended ordering puts the viewer language and level first, but new groups stay visible', async () => {
    const a = await signup(ctx.app, 'anna', 'ja', 'N4');
    await a.put('/api/me/languages/fr', { level: 'A1' });
    const hard = await signup(ctx.app, 'hanna', 'fr', 'C1');
    const fr = (await a.post('/api/groups', pub({ name: 'Franska A1', levelMin: 'A1', levelMax: 'A1' }))).data;
    const frHard = (await hard.post('/api/groups', pub({ name: 'Franska C1', levelMin: 'C1', levelMax: 'C2' }))).data;
    const ja = (await a.post('/api/groups', { name: 'Japanska N4', visibility: 'public', lang: 'ja', levelMin: 'N4', levelMax: 'N4' })).data;
    const viewer = await signup(ctx.app, 'viktor', 'fr', 'A1');
    const order = (await discover(viewer)).groups.map((g) => g.id);
    expect(order[0]).toBe(fr.id);
    expect(order).toHaveLength(3); // nothing hidden
    expect(order.indexOf(frHard.id)).toBeLessThan(order.indexOf(ja.id)); // same language beats other languages
  });
});

describe('17.2 / 17.4 joining', () => {
  it('7. users join open groups; level range and language are enforced', async () => {
    const a = await signup(ctx.app, 'anna');
    const g = (await a.post('/api/groups', pub({ levelMin: 'A1', levelMax: 'A2' }))).data;
    const b = await signup(ctx.app, 'bertil');
    expect((await b.post(`/api/groups/${g.id}/join`)).status).toBe(200);
    expect((await b.get(`/api/groups/${g.id}`)).data.members).toHaveLength(2);
    const sv = await signup(ctx.app, 'sven', 'sv', 'B2');
    expect((await sv.post(`/api/groups/${g.id}/join`)).data.error).toBe('language_mismatch');
    const adv = await signup(ctx.app, 'adam', 'fr', 'C1');
    expect((await adv.post(`/api/groups/${g.id}/join`)).data.error).toBe('level_out_of_range');
  });

  it('8. request-to-join: one pending request, cancel, reject; 9. owner and moderator approve', async () => {
    const a = await signup(ctx.app, 'anna');
    const g = (await a.post('/api/groups', pub({ joinPolicy: 'request' }))).data;
    const b = await signup(ctx.app, 'bertil');
    expect((await b.post(`/api/groups/${g.id}/join`)).data.error).toBe('approval_required');
    expect((await b.post(`/api/groups/${g.id}/request`, { note: 'Hej!' })).status).toBe(200);
    expect((await b.post(`/api/groups/${g.id}/request`, {})).data.error).toBe('request_pending'); // no duplicates
    expect(await all(ctx.client, "SELECT id FROM group_join_requests WHERE status = 'pending'")).toHaveLength(1);
    expect((await b.get('/api/groups')).data.requests).toHaveLength(0 + 1);
    expect((await b.get(`/api/groups/${g.id}/requests`)).status).toBe(403); // not a member
    expect((await a.get(`/api/groups/${g.id}`)).data.pendingRequests).toBe(1);
    // cancel then ask again
    await b.del(`/api/groups/${g.id}/request`);
    expect((await b.post(`/api/groups/${g.id}/request`, {})).status).toBe(200);
    const reqs = (await a.get(`/api/groups/${g.id}/requests`)).data.requests;
    expect(reqs).toHaveLength(1);
    expect(reqs[0].username).toBe('bertil');
    expect((await a.post(`/api/groups/${g.id}/requests/${reqs[0].id}`, { approve: true })).status).toBe(200);
    expect((await b.get(`/api/groups/${g.id}`)).status).toBe(200);
    // moderator approves another one; plain members cannot
    await a.post(`/api/groups/${g.id}/members/${await idOf(b)}`, { action: 'promote' });
    const c = await signup(ctx.app, 'carl');
    const d = await signup(ctx.app, 'dora');
    await c.post(`/api/groups/${g.id}/request`, {});
    await d.post(`/api/groups/${g.id}/request`, {});
    const open = (await b.get(`/api/groups/${g.id}/requests`)).data.requests;
    expect((await b.post(`/api/groups/${g.id}/requests/${open[0].id}`, { approve: true })).status).toBe(200);
    expect((await b.post(`/api/groups/${g.id}/requests/${open[1].id}`, { approve: false })).status).toBe(200);
    expect((await d.get(`/api/groups/${g.id}`)).status).toBe(403);
    expect((await c.get(`/api/groups/${g.id}/requests`)).status).toBe(403);
  });

  it('10. simultaneous joins can never exceed the maximum capacity', async () => {
    const owner = await signup(ctx.app, 'anna');
    const g = (await owner.post('/api/groups', pub({ maxMembers: 3 }))).data;
    const joiners: Agent[] = [];
    for (let i = 0; i < 8; i++) joiners.push(await signup(ctx.app, `joiner${i}`));
    const results = await Promise.all(joiners.map((j) => j.post(`/api/groups/${g.id}/join`)));
    expect(results.filter((r) => r.status === 200)).toHaveLength(2);
    expect(results.filter((r) => r.status === 409 && r.data.error === 'group_full')).toHaveLength(6);
    expect(Number((await get<{ n: number }>(ctx.client, 'SELECT COUNT(*) AS n FROM group_members WHERE group_id = ?', [g.id]))?.n)).toBe(3);
    // the invite code path shares the same limit
    const late = await signup(ctx.app, 'late');
    expect((await late.post('/api/groups/join', { code: g.inviteCode })).data.error).toBe('group_full');
    // approving a request into a full group is also refused and leaves the request pending
    const g2 = (await owner.post('/api/groups', pub({ name: 'Liten grupp', maxMembers: 2, joinPolicy: 'request' }))).data;
    const [x, y] = [await signup(ctx.app, 'xx1'), await signup(ctx.app, 'yy1')];
    await x.post(`/api/groups/${g2.id}/request`, {});
    await y.post(`/api/groups/${g2.id}/request`, {});
    const reqs = (await owner.get(`/api/groups/${g2.id}/requests`)).data.requests;
    const approvals = await Promise.all(reqs.map((r: any) => owner.post(`/api/groups/${g2.id}/requests/${r.id}`, { approve: true })));
    expect(approvals.filter((r) => r.status === 200)).toHaveLength(1);
    expect(approvals.filter((r) => r.data?.error === 'group_full')).toHaveLength(1);
  });

  it('capacity can be changed by the owner but never below the member count', async () => {
    const a = await signup(ctx.app, 'anna');
    const g = (await a.post('/api/groups', pub({ maxMembers: 5 }))).data;
    for (const n of ['b1x', 'b2x', 'b3x']) await (await signup(ctx.app, n)).post(`/api/groups/${g.id}/join`);
    expect((await a.patch(`/api/groups/${g.id}`, { maxMembers: 3 })).data.error).toBe('max_below_members');
    expect((await a.patch(`/api/groups/${g.id}`, { maxMembers: 4 })).data.maxMembers).toBe(4);
  });

  it('11. random join picks a compatible open public group, never creates one', async () => {
    const a = await signup(ctx.app, 'anna');
    const open = (await a.post('/api/groups', pub({ levelMin: 'A1', levelMax: 'A2' }))).data;
    await a.post('/api/groups', pub({ name: 'Kräver ansökan', joinPolicy: 'request' }));
    await a.post('/api/groups', { name: 'Privat franska', lang: 'fr', allowMixedLanguages: false });
    await a.post('/api/groups', pub({ name: 'För svåra', levelMin: 'C1', levelMax: 'C2' }));
    const full = (await a.post('/api/groups', pub({ name: 'Fullsatt', maxMembers: 2 }))).data;
    await (await signup(ctx.app, 'filler')).post(`/api/groups/${full.id}/join`);
    const before = Number((await get<{ n: number }>(ctx.client, 'SELECT COUNT(*) AS n FROM groups'))?.n);
    const b = await signup(ctx.app, 'bertil');
    const r = await b.post('/api/groups/random-join', {});
    expect(r.status).toBe(200);
    expect(r.data.id).toBe(open.id);
    expect(Number((await get<{ n: number }>(ctx.client, 'SELECT COUNT(*) AS n FROM groups'))?.n)).toBe(before);
    // already a member of the only suitable group: empty result, still no new group
    const again = await b.post('/api/groups/random-join', {});
    expect(again.status).toBe(404);
    expect(again.data.error).toBe('no_suitable_group');
    expect(Number((await get<{ n: number }>(ctx.client, 'SELECT COUNT(*) AS n FROM groups'))?.n)).toBe(before);
    // different language: nothing for a Swedish learner
    const sv = await signup(ctx.app, 'sven', 'sv', 'A1');
    expect((await sv.post('/api/groups/random-join', {})).status).toBe(404);
  });

  it('12. bans block every way back in: code, invite, public join, request, random join', async () => {
    const a = await signup(ctx.app, 'anna');
    const g = (await a.post('/api/groups', pub())).data;
    const b = await signup(ctx.app, 'bertil');
    await b.post(`/api/groups/${g.id}/join`);
    const bid = await idOf(b);
    const m = await a.post(`/api/groups/${g.id}/bans`, { userId: bid, reason: 'spam' });
    expect(m.status).toBe(200);
    expect((await b.get(`/api/groups/${g.id}`)).status).toBe(403);
    expect((await b.post('/api/groups/join', { code: g.inviteCode })).data.error).toBe('banned_from_group');
    expect((await b.post(`/api/groups/${g.id}/join`)).data.error).toBe('banned_from_group');
    expect((await b.post('/api/groups/random-join', {})).status).toBe(404);
    expect((await discover(b)).groups).toHaveLength(0); // hidden from the banned user
    expect((await a.post(`/api/groups/${g.id}/invite`, { username: 'bertil' })).status).toBe(403);
    // an invitation sent before the ban cannot be accepted afterwards
    const c = await signup(ctx.app, 'carl');
    await a.post(`/api/groups/${g.id}/invite`, { username: 'carl' });
    const inv = (await c.get('/api/groups')).data.invites[0];
    await a.post(`/api/groups/${g.id}/bans`, { userId: await idOf(c) });
    expect((await c.post(`/api/invites/${inv.id}`, { accept: true })).status).toBe(404);
    // request-to-join group
    const r = (await a.post('/api/groups', pub({ name: 'Ansökan', joinPolicy: 'request' }))).data;
    await b.post(`/api/groups/${r.id}/request`, {});
    await a.post(`/api/groups/${r.id}/bans`, { userId: bid });
    expect((await a.get(`/api/groups/${r.id}/requests`)).data.requests).toHaveLength(0);
    expect((await b.post(`/api/groups/${r.id}/request`, {})).data.error).toBe('banned_from_group');
    // unban restores access
    await a.del(`/api/groups/${g.id}/bans/${bid}`);
    expect((await b.post(`/api/groups/${g.id}/join`)).status).toBe(200);
    // only the owner bans
    const mod = await signup(ctx.app, 'mona');
    await mod.post(`/api/groups/${g.id}/join`);
    await a.post(`/api/groups/${g.id}/members/${await idOf(mod)}`, { action: 'promote' });
    expect((await mod.post(`/api/groups/${g.id}/bans`, { userId: bid })).status).toBe(403);
  });
});

describe('17.5 / 17.8 chat privacy, safety', () => {
  it('13. non-members cannot read or write chat, in public or private groups', async () => {
    const a = await signup(ctx.app, 'anna');
    const priv = (await a.post('/api/groups', { name: 'Hemlig' })).data;
    const open = (await a.post('/api/groups', pub())).data;
    await a.post(`/api/groups/${priv.id}/messages`, { body: 'hemligt' });
    await a.post(`/api/groups/${open.id}/messages`, { body: 'offentlig grupp, privat chatt' });
    const x = await signup(ctx.app, 'xavier');
    for (const g of [priv, open]) {
      expect((await x.get(`/api/groups/${g.id}/messages`)).status).toBe(403);
      expect((await x.post(`/api/groups/${g.id}/messages`, { body: 'hej' })).status).toBe(403);
      expect((await x.get(`/api/groups/${g.id}`)).status).toBe(403);
      expect((await x.get(`/api/groups/${g.id}/standings`)).status).toBe(403);
      expect((await x.post(`/api/groups/${g.id}/read`)).status).toBe(403);
    }
    const mid = (await a.get(`/api/groups/${open.id}/messages`)).data.messages[0].id;
    expect((await x.post(`/api/messages/${mid}/reactions`, { emoji: '🔥' })).status).toBe(403);
    expect((await x.del(`/api/messages/${mid}`)).status).toBe(403);
    expect((await x.post(`/api/messages/${mid}/report`, {})).status).toBe(403);
  });

  it('chat: replies, reactions, unread counter, hidden messages from blocked users, text stays text', async () => {
    const a = await signup(ctx.app, 'anna');
    const g = (await a.post('/api/groups', { name: 'Pratgrupp' })).data;
    const b = await signup(ctx.app, 'bertil');
    await b.post('/api/groups/join', { code: g.inviteCode });
    const first = (await a.post(`/api/groups/${g.id}/messages`, { body: '<img src=x onerror=alert(1)>' })).data.id;
    expect((await b.get('/api/groups')).data.groups[0].unread).toBe(1);
    expect((await a.get('/api/groups')).data.groups[0].unread).toBe(0); // your own messages are never unread
    await b.post(`/api/groups/${g.id}/messages`, { body: 'svar', replyTo: first });
    const msgs = (await a.get(`/api/groups/${g.id}/messages`)).data.messages;
    expect(msgs[0].body).toBe('<img src=x onerror=alert(1)>'); // stored verbatim; the UI renders it as text
    expect(msgs[1].replyTo).toMatchObject({ id: first, name: 'anna' });
    expect((await b.post(`/api/groups/${g.id}/messages`, { body: 'x', replyTo: 'nope' })).status).toBe(400);
    expect((await b.post(`/api/groups/${g.id}/messages`, { body: '   ' })).status).toBe(400);
    await b.post(`/api/messages/${first}/reactions`, { emoji: '🔥' });
    expect((await a.get(`/api/groups/${g.id}/messages`)).data.messages[0].reactions).toEqual([{ emoji: '🔥', count: 1, mine: false }]);
    expect((await a.get('/api/groups')).data.groups[0].unread).toBe(1);
    await a.post(`/api/groups/${g.id}/read`);
    expect((await a.get('/api/groups')).data.groups[0].unread).toBe(0);
    // blocking hides the blocked person's messages for the blocker only
    await a.post('/api/users/bertil/block');
    expect((await a.get(`/api/groups/${g.id}/messages`)).data.messages.map((m: any) => m.body)).toEqual(['<img src=x onerror=alert(1)>']);
    expect((await b.get(`/api/groups/${g.id}/messages`)).data.messages).toHaveLength(2);
    expect((await a.get('/api/blocks')).data.blocks.map((u: any) => u.username)).toEqual(['bertil']);
    await a.del('/api/users/bertil/block');
    expect((await a.get(`/api/groups/${g.id}/messages`)).data.messages).toHaveLength(2);
  });

  it('rate limits messages, public group creation and join requests', async () => {
    const a = await signup(ctx.app, 'anna');
    const g = (await a.post('/api/groups', { name: 'Spam' })).data;
    const codes: number[] = [];
    for (let i = 0; i < 22; i++) codes.push((await a.post(`/api/groups/${g.id}/messages`, { body: `m${i}` })).status);
    expect(codes.filter((c) => c === 429)).toHaveLength(2);
    const b = await signup(ctx.app, 'bertil');
    const made = [];
    for (let i = 0; i < 4; i++) made.push((await b.post('/api/groups', pub({ name: `Publik ${i}` }))).status);
    expect(made).toEqual([200, 200, 200, 429]);
    const c = await signup(ctx.app, 'carl');
    const owners = await signup(ctx.app, 'ownerx');
    const statuses = [];
    for (let i = 0; i < 12; i++) {
      await liftLimits('pubgroups:%');
      const rg = (await owners.post('/api/groups', pub({ name: `Ansök ${i}`, joinPolicy: 'request' }))).data;
      statuses.push((await c.post(`/api/groups/${rg.id}/request`, {})).status);
    }
    expect(statuses.filter((s) => s === 200)).toHaveLength(10); // at most 10 pending requests / hour
  });

  it('reports: messages, users and groups reach moderators and site admins only', async () => {
    const a = await signup(ctx.app, 'anna');
    const g = (await a.post('/api/groups', pub())).data;
    const b = await signup(ctx.app, 'bertil');
    const c = await signup(ctx.app, 'carl');
    await b.post(`/api/groups/${g.id}/join`);
    await c.post(`/api/groups/${g.id}/join`);
    const mid = (await b.post(`/api/groups/${g.id}/messages`, { body: 'olämpligt' })).data.id;
    expect((await c.post(`/api/messages/${mid}/report`, { reason: 'trakasserier' })).status).toBe(200);
    expect((await c.post(`/api/groups/${g.id}/reports`, { type: 'user', userId: await idOf(b), reason: 'otrevlig' })).status).toBe(200);
    const outsider = await signup(ctx.app, 'olof');
    expect((await outsider.post(`/api/groups/${g.id}/reports`, { type: 'group', reason: 'spam' })).status).toBe(200); // public group: anyone may report
    const priv = (await a.post('/api/groups', { name: 'Privat grupp' })).data;
    expect((await outsider.post(`/api/groups/${priv.id}/reports`, { type: 'group' })).status).toBe(404);
    expect((await c.post(`/api/groups/${g.id}/reports`, { type: 'user', userId: await idOf(c) })).status).toBe(400);
    // plain members cannot read reports; the owner sees message + user reports
    expect((await c.get(`/api/groups/${g.id}/reports`)).status).toBe(403);
    const mine = (await a.get(`/api/groups/${g.id}/reports`)).data.reports;
    expect(mine.map((r: any) => r.type).sort()).toEqual(['message', 'user']);
    expect(mine.find((r: any) => r.type === 'message').messageBody).toBe('olämpligt');
    // site admin (ORDLEK_ADMINS) sees all three and can remove the message
    expect((await a.get('/api/admin/reports')).status).toBe(403);
    const admin = await signup(ctx.app, 'siteadmin');
    const all3 = (await admin.get('/api/admin/reports')).data.reports;
    expect(all3).toHaveLength(3);
    const msgReport = all3.find((r: any) => r.type === 'message');
    expect((await admin.post(`/api/admin/reports/${msgReport.id}`, { status: 'resolved', deleteMessage: true, note: 'borttaget' })).status).toBe(200);
    expect((await admin.get('/api/admin/reports')).data.reports).toHaveLength(2);
    expect((await a.get(`/api/groups/${g.id}/messages`)).data.messages[0].deleted).toBe(true);
    expect((await admin.get('/api/groups')).data.siteAdmin).toBe(true);
  });
});

describe('17.7 administration', () => {
  it('15. moderators cannot exceed their permissions; owners keep theirs', async () => {
    const a = await signup(ctx.app, 'anna');
    const g = (await a.post('/api/groups', pub({ maxMembers: 10 }))).data;
    const [m, x, y] = [await signup(ctx.app, 'mona'), await signup(ctx.app, 'xerxes'), await signup(ctx.app, 'ylva')];
    for (const u of [m, x, y]) await u.post(`/api/groups/${g.id}/join`);
    const [aid, mid, xid, yid] = [await idOf(a), await idOf(m), await idOf(x), await idOf(y)];
    await a.post(`/api/groups/${g.id}/members/${mid}`, { action: 'promote' });
    await a.post(`/api/groups/${g.id}/members/${yid}`, { action: 'promote' });
    expect((await m.get(`/api/groups/${g.id}`)).data.members.find((u: any) => u.id === mid).role).toBe('admin');
    const forbidden = async (r: Promise<{ status: number }>) => expect((await r).status).toBe(403);
    await forbidden(m.post(`/api/groups/${g.id}/members/${aid}`, { action: 'remove' })); // not the owner
    await forbidden(m.post(`/api/groups/${g.id}/members/${yid}`, { action: 'remove' })); // not another moderator
    await forbidden(m.post(`/api/groups/${g.id}/members/${xid}`, { action: 'promote' })); // no promotion
    await forbidden(m.post(`/api/groups/${g.id}/transfer`, { userId: mid }));
    await forbidden(m.post(`/api/groups/${g.id}/bans`, { userId: xid }));
    await forbidden(m.patch(`/api/groups/${g.id}`, { name: 'Kapad' }));
    await forbidden(m.del(`/api/groups/${g.id}`, { confirmName: 'Franska för alla' }));
    await forbidden(x.post(`/api/groups/${g.id}/members/${yid}`, { action: 'remove' })); // plain member
    // what moderators may do: remove an ordinary member, remove a message, mute
    const msg = (await a.post(`/api/groups/${g.id}/messages`, { body: 'ägarens' })).data.id;
    expect((await m.del(`/api/messages/${msg}`)).status).toBe(200);
    expect((await m.post(`/api/groups/${g.id}/members/${xid}`, { action: 'mute' })).status).toBe(200);
    expect((await m.post(`/api/groups/${g.id}/members/${xid}`, { action: 'remove' })).status).toBe(200);
    expect((await x.get(`/api/groups/${g.id}`)).status).toBe(403);
    expect((await a.get(`/api/groups/${g.id}`)).data.members.find((u: any) => u.id === aid).role).toBe('owner');
  });

  it('owner: no ownerless groups, transfer, explicit delete confirmation', async () => {
    const a = await signup(ctx.app, 'anna');
    const g = (await a.post('/api/groups', pub())).data;
    const b = await signup(ctx.app, 'bertil');
    await b.post(`/api/groups/${g.id}/join`);
    expect((await a.post(`/api/groups/${g.id}/leave`)).data.error).toBe('transfer_ownership_first');
    expect((await a.post(`/api/groups/${g.id}/transfer`, { userId: 'nobody' })).status).toBe(403);
    expect((await a.post(`/api/groups/${g.id}/transfer`, { userId: await idOf(b) })).status).toBe(200);
    const after = (await b.get(`/api/groups/${g.id}`)).data;
    expect(after.myRole).toBe('owner');
    expect(after.members.find((u: any) => u.username === 'anna').role).toBe('admin');
    expect((await a.post(`/api/groups/${g.id}/leave`)).status).toBe(200);
    expect((await b.del(`/api/groups/${g.id}`, {})).data.error).toBe('confirmation_required');
    expect((await b.del(`/api/groups/${g.id}`, { confirmName: 'fel namn' })).data.error).toBe('confirmation_required');
    expect((await b.del(`/api/groups/${g.id}`, { confirmName: 'Franska för alla' })).status).toBe(200);
    expect(await all(ctx.client, 'SELECT id FROM groups')).toHaveLength(0);
  });

  it('members list exposes only username, avatar, role, level in the group language and a coarse activity bucket', async () => {
    const a = await signup(ctx.app, 'anna');
    await a.put('/api/me/languages/sv', { level: 'B2' });
    const g = (await a.post('/api/groups', pub())).data;
    const b = await signup(ctx.app, 'bertil');
    await b.post(`/api/groups/${g.id}/join`);
    const members = (await b.get(`/api/groups/${g.id}`)).data.members;
    const anna = members.find((m: any) => m.username === 'anna');
    expect(anna.languages).toEqual([{ lang: 'fr', level: 'A1' }]); // her Swedish study stays private
    expect(['today', 'week', 'inactive']).toContain(anna.activity);
    expect(JSON.stringify(members)).not.toContain('@example');
    // strangers in a public group do not get profile stats through "people in your groups"
    expect((await b.get('/api/users/anna')).data.visible).toBe(false);
  });
});

describe('17.5 / 17.6 duels', () => {
  it('14. blocked users are never matched together', async () => {
    const users = [];
    for (const n of ['ada', 'bob', 'cia', 'dan']) users.push(await signup(ctx.app, n));
    const g = (await users[0].post('/api/groups', { name: 'Blockrum' })).data;
    for (const u of users.slice(1)) await u.post('/api/groups/join', { code: g.inviteCode });
    await users[0].post('/api/users/bob/block'); // ada blocks bob
    const day = (await users[2].get(`/api/groups/${g.id}/day`)).data;
    expect(day.exchanges).toHaveLength(4);
    const [ada, bo] = [await idOf(users[0]), await idOf(users[1])];
    for (const e of day.exchanges) expect(new Set([e.author.id, e.translator.id]).size === 2 && [e.author.id, e.translator.id].sort().join() === [ada, bo].sort().join()).toBe(false);
    // when avoiding is impossible (only the two of them), nobody is matched and the reason is explicit
    const g2 = (await users[0].post('/api/groups', { name: 'Bara vi två' })).data;
    await users[1].post('/api/groups/join', { code: g2.inviteCode });
    const d2 = (await users[0].get(`/api/groups/${g2.id}/day`)).data;
    expect(d2.exchanges).toHaveLength(0);
    expect(d2.unmatched.map((u: any) => u.reason)).toEqual(['blocked', 'blocked']);
    // either direction counts
    expect(planMatches([{ userId: 'a', lang: 'fr' }, { userId: 'b', lang: 'fr' }], new Map(), 's', 60, new Set([pairKey('b', 'a')])).matches).toHaveLength(0);
  });

  it('matchmaking avoids recent repeats and odd groups rotate in a trio where everyone writes once and translates once', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    const players = ids.map((userId) => ({ userId, lang: 'fr' as const }));
    const history = new Map<string, number>([[pairKey('a', 'b'), 1], [pairKey('c', 'd'), 1], [pairKey('e', 'f'), 1]]);
    for (let i = 0; i < 20; i++) {
      const plan = planMatches(players, history, `g:${i}`);
      for (const m of plan.matches) for (const l of m.links) expect(history.has(pairKey(l.author, l.translator))).toBe(false);
    }
    const trio = planMatches(players.slice(0, 3), new Map(), 'seed');
    expect(trio.matches).toHaveLength(1);
    expect(trio.matches[0].kind).toBe('trio');
    expect(new Set(trio.matches[0].links.map((l) => l.author)).size).toBe(3);
    expect(new Set(trio.matches[0].links.map((l) => l.translator)).size).toBe(3);
    expect(trio.matches[0].links.every((l) => l.author !== l.translator)).toBe(true);
    // one player alone is not paired with a stranger or credited
    expect(planMatches(players.slice(0, 1), new Map(), 's').unmatched).toEqual([{ userId: 'a', reason: 'no_partner_same_language' }]);
  });

  it('no points just because the other player is inactive', async () => {
    const a = await signup(ctx.app, 'anna');
    const b = await signup(ctx.app, 'bertil');
    const g = (await a.post('/api/groups', { name: 'Tyst par' })).data;
    await b.post('/api/groups/join', { code: g.inviteCode });
    const ex = (await b.get(`/api/groups/${g.id}/day`)).data.exchanges.find((e: any) => e.role === 'translator');
    expect(ex.sentenceReady).toBe(false);
    expect((await b.post(`/api/matches/${ex.matchId}/translation`, { text: 'x' })).status).toBe(409); // nothing to translate yet
    expect(await all(ctx.client, 'SELECT * FROM score_events')).toHaveLength(0);
    // a member inactive for over a week is not matched at all
    await run(ctx.client, "UPDATE users SET last_active_day = '2000-01-01' WHERE username = 'bertil'");
    await run(ctx.client, 'DELETE FROM group_days');
    await run(ctx.client, 'DELETE FROM matches');
    const day = (await a.get(`/api/groups/${g.id}/day`)).data;
    expect(day.exchanges).toHaveLength(0);
    expect(day.eligiblePlayers).toBe(1);
    expect(typeof day.msLeft).toBe('number');
  });

  it('scoring is unchanged: a correct translation scores for the translator, a wrong one for the author', async () => {
    const a = await signup(ctx.app, 'anna');
    const b = await signup(ctx.app, 'bertil');
    const g = (await a.post('/api/groups', { name: 'Poäng' })).data;
    await b.post('/api/groups/join', { code: g.inviteCode });
    await personalDay(a, 'Le chat mange.', 'The cat eats.');
    const ex = (await b.get(`/api/groups/${g.id}/day`)).data.exchanges.find((e: any) => e.role === 'translator');
    await b.post(`/api/matches/${ex.matchId}/translation`, { text: 'the cat eats' });
    const st = (await a.get(`/api/groups/${g.id}/standings`)).data.standings;
    expect(st.find((s: any) => s.user.username === 'bertil').points).toBe(1);
    expect(st.find((s: any) => s.user.username === 'anna').points).toBe(0);
  });

  it('16. multiple memberships: three personal words, no XP or points multiplication, reused sentences never pay twice', async () => {
    const a = await signup(ctx.app, 'anna');
    const b = await signup(ctx.app, 'bertil');
    const groups = [];
    for (const n of ['Grupp ett', 'Grupp två', 'Grupp tre']) {
      const g = (await a.post('/api/groups', { name: n })).data;
      await b.post('/api/groups/join', { code: g.inviteCode });
      groups.push(g);
    }
    expect((await a.get('/api/today')).data.words).toHaveLength(3);
    expect(await all(ctx.client, "SELECT * FROM daily_assignments WHERE user_id = (SELECT id FROM users WHERE username = 'anna')")).toHaveLength(1);
    await personalDay(a, 'Le chat mange.', 'The cat eats.');
    await personalDay(b, 'Le pain est bon.', 'The bread is good.');
    // one sentence is reused by all three matches
    const sentences = await all(ctx.client, "SELECT id FROM sentences WHERE author_id = (SELECT id FROM users WHERE username = 'anna')");
    expect(sentences).toHaveLength(1);
    const mine = (await b.get('/api/matches/today')).data.groups;
    expect(mine).toHaveLength(3);
    for (const grp of mine) {
      const ex = grp.exchanges.find((e: any) => e.role === 'translator');
      expect((await b.post(`/api/matches/${ex.matchId}/translation`, { text: 'the cat eats' })).status).toBe(200);
    }
    const xp = await all<{ n: number }>(ctx.client, "SELECT COUNT(*) AS n FROM xp_events WHERE kind = 'match_translation' AND user_id = (SELECT id FROM users WHERE username = 'bertil')");
    expect(Number(xp[0].n)).toBe(1); // one duel award per day, not per group
    const pts = await all<{ n: number }>(ctx.client, "SELECT COALESCE(SUM(points),0) AS n FROM score_events WHERE user_id = (SELECT id FROM users WHERE username = 'bertil')");
    expect(Number(pts[0].n)).toBe(1); // the same translation of the same sentence scores once
    // a different sentence in a group scores independently: other groups' leaderboards stay separate
    const perGroup = [];
    for (const g of groups) perGroup.push((await a.get(`/api/groups/${g.id}/standings`)).data.standings.find((s: any) => s.user.username === 'bertil').points);
    expect(perGroup.reduce((x, y) => x + y, 0)).toBe(1);
  });

  it('17. group leaderboards are independent', async () => {
    const [a, b, c, d] = [await signup(ctx.app, 'anna'), await signup(ctx.app, 'bertil'), await signup(ctx.app, 'carl'), await signup(ctx.app, 'dora')];
    const g1 = (await a.post('/api/groups', { name: 'Grupp A' })).data;
    const g2 = (await c.post('/api/groups', { name: 'Grupp B' })).data;
    await b.post('/api/groups/join', { code: g1.inviteCode });
    await d.post('/api/groups/join', { code: g2.inviteCode });
    await personalDay(a, 'Le chat mange.', 'The cat eats.');
    const ex = (await b.get(`/api/groups/${g1.id}/day`)).data.exchanges.find((e: any) => e.role === 'translator');
    await b.post(`/api/matches/${ex.matchId}/translation`, { text: 'the cat eats' });
    const s1 = (await a.get(`/api/groups/${g1.id}/standings`)).data.standings;
    const s2 = (await c.get(`/api/groups/${g2.id}/standings`)).data.standings;
    expect(s1.reduce((n: number, s: any) => n + s.points, 0)).toBe(1);
    expect(s2.reduce((n: number, s: any) => n + s.points, 0)).toBe(0);
  });

  it('Today labels words that come from a shared-word group', async () => {
    const a = await signup(ctx.app, 'anna');
    await a.post('/api/groups', { name: 'Gemensamma', wordMode: 'shared', allowMixedLanguages: false, lang: 'fr', level: 'A1' });
    const t = (await a.get('/api/today')).data;
    expect(t.source).toBe('group');
    expect(t.groupName).toBe('Gemensamma');
    const solo = await signup(ctx.app, 'solo');
    expect((await solo.get('/api/today')).data.source).toBe('individual');
  });
});

describe('17.11 item 18: every supported language works for group creation', () => {
  it('18. creates a public group per language with the right proficiency framework', async () => {
    for (const lang of LANG_CODES) {
      const levels = LANGUAGES[lang].levels;
      const u = await signup(ctx.app, `owner_${lang}`, lang, levels[0]);
      const range = await u.post('/api/groups', { name: `Grupp ${lang}`, visibility: 'public', lang, levelMin: levels[0], levelMax: levels[1] });
      expect(range.status, `${lang}: ${JSON.stringify(range.data)}`).toBe(200);
      expect(range.data).toMatchObject({ lang, levelMin: levels[0], levelMax: levels[1] });
      // reversed order is rejected in this language's own ordering
      expect((await u.post('/api/groups', { name: `Omvänd ${lang}`, visibility: 'public', lang, levelMin: levels[2], levelMax: levels[0] })).data.error).toBe('invalid_level_range');
      const viewer = await signup(ctx.app, `viewer_${lang}`, lang, levels[1]);
      expect((await discover(viewer, `lang=${lang}&level=${levels[1]}`)).groups.map((g) => g.id)).toContain(range.data.id);
      expect((await discover(viewer, `lang=${lang}&level=${levels[levels.length - 1]}`)).groups.map((g) => g.id)).not.toContain(range.data.id);
      expect((await viewer.post('/api/groups/random-join', { lang })).data.id).toBe(range.data.id);
    }
  });
});

describe('migration 006', () => {
  it('keeps pre-existing rows and defaults them to private', async () => {
    // A group inserted the way the old schema did it (no new columns) must read back private and intact.
    await run(ctx.client, "INSERT INTO users (id, username, email, password_hash, display_name, created_at) VALUES ('u1', 'gammal', 'g@example.test', 'x', 'Gammal', '2026-01-01')");
    await run(ctx.client, "INSERT INTO groups (id, name, invite_code, created_at) VALUES ('old', 'Gammal grupp', 'OLDCODE1', '2026-01-01')");
    await run(ctx.client, "INSERT INTO group_members (group_id, user_id, role, joined_at, joined_day) VALUES ('old', 'u1', 'owner', '2026-01-01', '2026-01-01')");
    const g = await get<Record<string, unknown>>(ctx.client, 'SELECT visibility, max_members, join_policy, description, level_min FROM groups WHERE id = ?', ['old']);
    expect(g).toMatchObject({ visibility: 'private', max_members: 30, join_policy: 'open', description: '' });
    const idx = await all<{ name: string }>(ctx.client, "SELECT name FROM sqlite_master WHERE type = 'index' AND name IN ('group_join_requests_pending','groups_discovery','reports_user_once')");
    expect(idx).toHaveLength(3);
  });
});

// Iteration 5: answer evaluation through the API, evaluation reports, random-join availability, solo duel days,
// matchmaking across group sizes and day boundaries around DST. Every test runs on a fresh temporary database.
process.env.ORDLEK_MIGRATIONS_DRAFT = '1';
process.env.ORDLEK_ADMINS = 'siteadmin';
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { freshApp, signup as baseSignup, Agent } from './helpers.ts';
import { all, get, run } from '../../server/db.ts';
import { setProvider } from '../../server/ai/index.ts';
import { planMatches } from '../../shared/matchmaking.ts';
import { dayInTz, msUntilNextDay } from '../../shared/dates.ts';

let ctx: Awaited<ReturnType<typeof freshApp>>;
async function signup(name: string, lang = 'fr', level = 'A1') {
  await run(ctx.client, "DELETE FROM rate_limits WHERE key LIKE 'register:%'");
  return baseSignup(ctx.app, name, lang, level);
}
beforeEach(async () => {
  setProvider(null); // no AI: everything below is the deterministic evaluator
  ctx = await freshApp();
});
afterEach(() => setProvider(null));

async function addZh() {
  const rows: [string, string, string, string[], unknown][] = [
    ['她', 'tā', 'pronoun', ['she'], null],
    ['对', 'duì', 'preposition', ['correct', 'right'], [{ pos: 'adjective', en: ['correct', 'right'] }, { pos: 'preposition', en: ['towards', 'to'] }, { pos: 'measure word', en: ['pair'] }]],
    ['大', 'dà', 'adjective', ['big', 'large'], null],
  ];
  let rank = 500;
  for (const [lemma, reading, pos, en, senses] of rows) {
    await run(ctx.client, `INSERT INTO vocabulary (id, lang, lemma, reading, pos, level, level_source, freq_rank, translations, forms, senses) VALUES (?, 'zh', ?, ?, ?, 'HSK1', 'dataset', ?, ?, ?, ?)`,
      [`zh:${lemma}:${pos}`, lemma, reading, pos, rank++, JSON.stringify({ en, sv: [] }), JSON.stringify([lemma]), senses ? JSON.stringify(senses) : null]);
  }
}

describe('daily answers use the language-aware evaluator', () => {
  it('她 → "her" and 对 → "yes" are accepted, "he" for 她 is not', async () => {
    await addZh();
    const a = await signup('anna', 'zh', 'HSK1');
    const b = await signup('bertil', 'zh', 'HSK1');
    const slotOf = async (ag: Agent, lemma: string) => (await ag.get('/api/today')).data.words.find((w: any) => w.word.lemma === lemma)?.slot as number;
    const her = await a.post(`/api/today/words/${await slotOf(a, '她')}/answer`, { answer: 'her' });
    expect(her.data.verdict).toBe('correct');
    expect(her.data.evaluation).toMatchObject({ verdict: 'correct', reason: 'grammatical_variant' });
    const yes = await a.post(`/api/today/words/${await slotOf(a, '对')}/answer`, { answer: 'yes' });
    expect(yes.data.verdict).toBe('correct');
    expect(yes.data.evaluation.verdict).toBe('correct_alternative');
    const he = await b.post(`/api/today/words/${await slotOf(b, '她')}/answer`, { answer: 'he' });
    expect(he.data.verdict).not.toBe('correct');
  });
});

describe('evaluation reports', () => {
  it('are stored once per answer, validated, and readable by site admins only', async () => {
    const a = await signup('anna');
    const body = { vocabId: 'fr:chat:noun', source: 'daily', exercise: 'daily_word', answer: 'kitty', expected: 'cat', verdict: 'incorrect' };
    expect((await new Agent(ctx.app).post('/api/evaluation-reports', body)).status).toBe(401);
    expect((await a.post('/api/evaluation-reports', { ...body, vocabId: 'fr:nope:noun' })).status).toBe(400);
    expect((await a.post('/api/evaluation-reports', { ...body, source: 'duel' })).status).toBe(400);
    expect((await a.post('/api/evaluation-reports', body)).status).toBe(200);
    expect((await a.post('/api/evaluation-reports', { ...body, comment: 'kitty is a cat' })).status).toBe(200);
    const rows = await all<{ comment: string; status: string }>(ctx.client, 'SELECT comment, status FROM evaluation_reports');
    expect(rows).toEqual([{ comment: 'kitty is a cat', status: 'open' }]);
    expect((await a.get('/api/admin/evaluation-reports')).status).toBe(403);
    const admin = await signup('siteadmin');
    const list = await admin.get('/api/admin/evaluation-reports');
    expect(list.status).toBe(200);
    expect(list.data.reports[0]).toMatchObject({ lemma: 'chat', answer: 'kitty' });
    expect(JSON.stringify(list.data)).not.toContain('@example.test');
    // a report never touches statistics or XP
    expect(await all(ctx.client, "SELECT * FROM xp_events WHERE kind LIKE 'report%'")).toHaveLength(0);
  });
});

describe('random join availability explains why it is unavailable', () => {
  const avail = async (a: Agent, lang = '') => (await a.get(`/api/random-group/availability${lang ? `?lang=${lang}` : ''}`)).data;
  it('covers no groups, language, full, approval and available', async () => {
    const owner = await signup('olga');
    const b = await signup('bertil');
    expect(await avail(b)).toEqual({ available: false, count: 0, reason: 'no_public_groups' });
    await owner.post('/api/groups', { name: 'Privat franska', lang: 'fr' }); // private by default: still nothing
    expect((await avail(b)).reason).toBe('no_public_groups');
    const req = (await owner.post('/api/groups', { name: 'Med ansökan', visibility: 'public', lang: 'fr', joinPolicy: 'request' })).data;
    expect((await avail(b)).reason).toBe('approval_required');
    const sv = await signup('sven', 'sv');
    expect((await avail(sv)).reason).toBe('no_compatible_language');
    const full = (await owner.post('/api/groups', { name: 'Fullsatt', visibility: 'public', lang: 'fr', maxMembers: 2 })).data;
    await (await signup('filler')).post(`/api/groups/${full.id}/join`);
    expect((await avail(b)).reason).toMatch(/all_full|approval_required/);
    await owner.post('/api/groups', { name: 'Öppen franska', visibility: 'public', lang: 'fr' });
    expect(await avail(b)).toEqual({ available: true, count: 1, reason: null });
    // the server re-checks: random join still works only when available
    expect((await b.post('/api/groups/random-join', {})).status).toBe(200);
    expect(req.id).toBeTruthy();
  });
});

describe('a group with one member', () => {
  it('creates no duel, awards no points, and the personal day still keeps the streak', async () => {
    const a = await signup('anna');
    const g = (await a.post('/api/groups', { name: 'Bara jag' })).data;
    const day = (await a.get(`/api/groups/${g.id}/day`)).data;
    expect(day.exchanges).toHaveLength(0);
    const today = (await a.get('/api/today')).data;
    for (const w of today.words) await a.post(`/api/today/words/${w.slot}/answer`, { answer: 'xyz' });
    const s = await a.post('/api/sentences', { vocabId: today.words[0].word.id, text: `Le ${today.words[0].word.lemma} est ici.`, intendedTranslation: 'It is here.' });
    expect(s.status).toBe(200);
    const after = (await a.get('/api/today')).data;
    expect(after.completed ?? after.progress?.completed).toBeTruthy();
    expect(await get(ctx.client, 'SELECT 1 AS x FROM day_completions')).toBeTruthy();
    expect(await all(ctx.client, 'SELECT * FROM score_events')).toHaveLength(0);
    expect(await all(ctx.client, 'SELECT * FROM matches')).toHaveLength(0);
  });
});

describe('matchmaking across group sizes (pure, deterministic)', () => {
  for (const size of [1, 2, 3, 5, 10, 30]) {
    it(`${size} members: everyone writes once and translates once, nobody plays themself`, () => {
      const players = Array.from({ length: size }, (_, i) => ({ userId: `u${i}`, lang: 'fr' as const }));
      const plan = planMatches(players, new Map(), `seed-${size}`);
      if (size === 1) {
        expect(plan.matches).toHaveLength(0);
        expect(plan.unmatched).toEqual([{ userId: 'u0', reason: 'no_partner_same_language' }]);
        return;
      }
      const links = plan.matches.flatMap((m) => m.links);
      const authors = links.map((l) => l.author).sort();
      const translators = links.map((l) => l.translator).sort();
      const everyone = players.map((p) => p.userId).sort();
      expect(authors).toEqual(everyone);
      expect(translators).toEqual(everyone);
      expect(links.every((l) => l.author !== l.translator)).toBe(true);
      expect(plan.unmatched).toHaveLength(0);
      expect(plan.matches.every((m) => m.members.length === 2 || m.members.length === 3)).toBe(true);
      expect(planMatches(players, new Map(), `seed-${size}`)).toEqual(plan);
    });
  }
});

describe('day boundaries around daylight saving time', () => {
  it('Stockholm spring-forward and fall-back days have 23 and 25 hours; the day key flips at local midnight', () => {
    const tz = 'Europe/Stockholm';
    expect(dayInTz(tz, new Date('2026-03-28T22:59:59Z'))).toBe('2026-03-28');
    expect(dayInTz(tz, new Date('2026-03-28T23:00:00Z'))).toBe('2026-03-29');
    expect(msUntilNextDay(tz, new Date('2026-03-28T23:00:00Z'))).toBe(23 * 3600_000);
    expect(dayInTz(tz, new Date('2026-10-24T22:00:00Z'))).toBe('2026-10-25');
    expect(msUntilNextDay(tz, new Date('2026-10-24T22:00:00Z'))).toBe(25 * 3600_000);
    expect(dayInTz('America/New_York', new Date('2026-03-08T04:59:00Z'))).toBe('2026-03-07');
    expect(dayInTz('Asia/Tokyo', new Date('2026-03-08T15:00:00Z'))).toBe('2026-03-09');
  });
});

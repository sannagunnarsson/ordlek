// Word tiles for the sentence input (Ordbrickor). GET /api/input/tiles?lang=zh
// Groups: today's words, words the user has studied, and fixed sets of particles, pronouns, verbs and connectors.
// Meanings of today's not-yet-answered words are never included (same rule as the dictionary).
import { Hono } from 'hono';
import { all, db, json } from '../db.ts';
import { requireAuth, type AppEnv } from '../auth.ts';
import { bad } from '../http.ts';
import { dayInTz } from '../../shared/dates.ts';
import { isLang } from '../../shared/languages.ts';
import { TILE_SETS, type TileGroupKey } from '../../shared/ime/tiles.ts';

export const input = new Hono<AppEnv>();
input.use('/input/*', requireAuth);

export interface Tile { id: string | null; text: string; reading: string | null; traditional: string | null; meaning: string | null }

interface Row { id: string; lemma: string; reading: string | null; traditional: string | null; translations: string; freq_rank: number | null }

input.get('/input/tiles', async (c) => {
  const user = c.get('user');
  const lang = c.req.query('lang') ?? '';
  if (!isLang(lang)) throw bad('invalid_lang');
  const q = db();
  const day = dayInTz(user.timezone);
  const tl = user.translation_lang;
  const meaningOf = (r: Row) => {
    const t = json<Record<string, string[]>>(r.translations, {});
    return (t[tl]?.[0] ?? t.en?.[0] ?? null) || null;
  };

  const today = await all<Row & { status: string }>(q,
    `SELECT v.id, v.lemma, v.reading, v.traditional, v.translations, v.freq_rank, dw.status FROM daily_words dw
       JOIN daily_assignments da ON da.id = dw.assignment_id JOIN vocabulary v ON v.id = dw.vocab_id
      WHERE da.user_id = ? AND da.day = ? AND da.lang = ? ORDER BY dw.slot`, [user.id, day, lang]);
  // Today's words the user hasn't answered yet (in any language): their meanings stay hidden everywhere.
  const open = new Set((await all<{ vocab_id: string }>(q,
    `SELECT dw.vocab_id FROM daily_words dw JOIN daily_assignments da ON da.id = dw.assignment_id
      WHERE da.user_id = ? AND da.day = ? AND dw.status = 'new'`, [user.id, day])).map((r) => r.vocab_id));
  const known = new Set((await all<{ vocab_id: string }>(q, 'SELECT vocab_id FROM user_vocab WHERE user_id = ? AND known = 1', [user.id])).map((r) => r.vocab_id));
  const hidden = (id: string) => open.has(id) && !known.has(id);
  const tile = (r: Row): Tile => ({ id: r.id, text: r.lemma, reading: r.reading, traditional: r.traditional, meaning: hidden(r.id) ? null : meaningOf(r) });

  const studied = await all<Row>(q,
    `SELECT v.id, v.lemma, v.reading, v.traditional, v.translations, v.freq_rank FROM user_vocab uv JOIN vocabulary v ON v.id = uv.vocab_id
      WHERE uv.user_id = ? AND v.lang = ? ORDER BY uv.last_seen_day DESC, v.freq_rank LIMIT 400`, [user.id, lang]);

  const sets = TILE_SETS[lang] ?? {};
  const lemmas = [...new Set(Object.values(sets).flat())];
  const byLemma = new Map<string, Row>();
  if (lemmas.length) {
    const rows = await all<Row>(q,
      `SELECT id, lemma, reading, traditional, translations, freq_rank FROM vocabulary WHERE lang = ? AND lemma IN (SELECT value FROM json_each(?))
        ORDER BY freq_rank IS NULL, freq_rank`, [lang, JSON.stringify(lemmas)]);
    for (const r of rows) if (!byLemma.has(r.lemma)) byLemma.set(r.lemma, r);
  }
  const fixed = (k: keyof typeof sets): Tile[] =>
    (sets[k] ?? []).map((text) => {
      const r = byLemma.get(text);
      return r ? tile(r) : { id: null, text, reading: null, traditional: null, meaning: null };
    });

  const todayIds = new Set(today.map((r) => r.id));
  const groups: { key: TileGroupKey; tiles: Tile[] }[] = [
    { key: 'today', tiles: today.map(tile) },
    { key: 'pronouns', tiles: fixed('pronouns') },
    { key: 'particles', tiles: fixed('particles') },
    { key: 'verbs', tiles: fixed('verbs') },
    { key: 'connectors', tiles: fixed('connectors') },
    { key: 'studied', tiles: studied.filter((r) => !todayIds.has(r.id)).map(tile) },
  ];
  return c.json({ lang, groups: groups.filter((g) => g.tiles.length) });
});

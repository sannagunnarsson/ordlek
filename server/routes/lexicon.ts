import { Hono } from 'hono';
import { requireAuth, type AppEnv } from '../auth.ts';
import { readJson, str } from '../http.ts';
import { lexiconEntry, lookupWords, segmentTexts, saveNote, setAidSaved, setFavorite } from '../services/lexicon.ts';

// Iteration 3 — see docs/ITERATION3_CONTRACTS.md for the endpoints this file owns.
// Notes, favourites and saved aids are always scoped to the signed-in user; nothing here reads another user's rows.
export const lexicon = new Hono<AppEnv>();
lexicon.use('/lexicon/*', requireAuth);

// Clickable example sentences: no external calls, answered from the vocabulary table. Declared before /lexicon/:id.
lexicon.get('/lexicon/lookup', async (c) => c.json(await lookupWords(c.get('user'), c.req.query('lang'), c.req.query('q'))));
lexicon.post('/lexicon/segment', async (c) => {
  const b = await readJson(c.req.raw);
  return c.json(await segmentTexts(c.get('user'), b.lang, b.texts));
});

lexicon.get('/lexicon/:id', async (c) => c.json(await lexiconEntry(c.get('user'), c.req.param('id'))));

lexicon.put('/lexicon/:id/note', async (c) => {
  const b = await readJson(c.req.raw);
  const note = str(b, 'note', { max: 2000, optional: true });
  const mnemonic = str(b, 'mnemonic', { max: 1000, optional: true });
  return c.json({ note: await saveNote(c.get('user').id, c.req.param('id'), note, mnemonic) });
});

lexicon.put('/lexicon/:id/favorite', async (c) => {
  await setFavorite(c.get('user').id, c.req.param('id'), true);
  return c.json({ favorite: true });
});
lexicon.delete('/lexicon/:id/favorite', async (c) => {
  await setFavorite(c.get('user').id, c.req.param('id'), false);
  return c.json({ favorite: false });
});

lexicon.put('/lexicon/:id/aids/:aidId', async (c) => {
  await setAidSaved(c.get('user').id, c.req.param('id'), c.req.param('aidId'), true);
  return c.json({ saved: true });
});
lexicon.delete('/lexicon/:id/aids/:aidId', async (c) => {
  await setAidSaved(c.get('user').id, c.req.param('id'), c.req.param('aidId'), false);
  return c.json({ saved: false });
});

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeClient, migrate, setDb, run } from '../../server/db.ts';
import { buildApp } from '../../server/app.ts';
import { resetSentenceCatalog } from '../../server/services/sentence-catalog.ts';

export async function freshApp() {
  const dir = mkdtempSync(join(tmpdir(), 'ordlek-test-'));
  const client = makeClient(`file:${join(dir, 'test.db')}`);
  setDb(client);
  resetSentenceCatalog(); // a test may have replaced a language's sentence bank
  await migrate(client);
  // small fixture vocabulary (real data is seeded from data/vocab in dev)
  const fr = [
    ['maison', 'noun', ['house', 'home'], ['maison', 'maisons']],
    ['manger', 'verb', ['eat'], ['manger', 'mange', 'manges', 'mangeons', 'mangez', 'mangent', 'mangé']],
    ['chat', 'noun', ['cat'], ['chat', 'chats']],
    ['grand', 'adjective', ['big', 'tall', 'large'], ['grand', 'grande', 'grands', 'grandes']],
    ['eau', 'noun', ['water'], ['eau', 'eaux']],
    ['aller', 'verb', ['go'], ['aller', 'vais', 'va', 'allons', 'allez', 'vont', 'allé']],
    ['pain', 'noun', ['bread'], ['pain', 'pains']],
    ['beau', 'adjective', ['beautiful', 'handsome'], ['beau', 'belle', 'beaux', 'belles']],
    ['voir', 'verb', ['see'], ['voir', 'vois', 'voit', 'voyons', 'vu']],
    ['livre', 'noun', ['book'], ['livre', 'livres']],
  ] as const;
  let rank = 1;
  for (const [lemma, pos, en, forms] of fr) {
    await run(client, `INSERT INTO vocabulary (id, lang, lemma, pos, level, level_source, freq_rank, translations, forms) VALUES (?, 'fr', ?, ?, 'A1', 'estimated', ?, ?, ?)`,
      [`fr:${lemma}:${pos}`, lemma, pos, rank++, JSON.stringify({ en, sv: [] }), JSON.stringify(forms)]);
  }
  for (const [lemma, en] of [['hus', 'house'], ['katt', 'cat'], ['äta', 'eat'], ['bok', 'book'], ['vatten', 'water'], ['stor', 'big']]) {
    await run(client, `INSERT INTO vocabulary (id, lang, lemma, pos, level, level_source, freq_rank, translations, forms) VALUES (?, 'sv', ?, 'noun', 'A1', 'dataset', ?, ?, ?)`,
      [`sv:${lemma}:noun`, lemma, rank++, JSON.stringify({ en: [en] }), JSON.stringify([lemma])]);
  }
  await run(client, `INSERT INTO sentence_bank (id, lang, text, translations, words, length) VALUES ('tatoeba:1', 'fr', 'Le chat mange.', ?, '["fr:chat:noun"]', 3)`, [JSON.stringify({ en: ['The cat is eating.', 'The cat eats.'] })]);
  return { app: buildApp(), client };
}

export class Agent {
  cookie = '';
  private app: ReturnType<typeof buildApp>;
  constructor(app: ReturnType<typeof buildApp>) {
    this.app = app;
  }
  async req(method: string, path: string, body?: unknown) {
    const res = await this.app.request(`http://localhost${path}`, {
      method,
      headers: { 'content-type': 'application/json', cookie: this.cookie, origin: 'http://localhost', host: 'localhost' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const data = await res.json().catch(() => null);
    return { status: res.status, data: data as any };
  }
  get = (p: string) => this.req('GET', p);
  post = (p: string, b: unknown = {}) => this.req('POST', p, b);
  patch = (p: string, b: unknown) => this.req('PATCH', p, b);
  put = (p: string, b: unknown) => this.req('PUT', p, b);
  del = (p: string, b: unknown = {}) => this.req('DELETE', p, b);
}

export async function signup(app: ReturnType<typeof buildApp>, username: string, lang = 'fr', level = 'A1') {
  const a = new Agent(app);
  const r = await a.post('/api/auth/register', { username, email: `${username}@example.test`, password: 'correct horse battery', timezone: 'Europe/Stockholm' });
  if (r.status !== 200) throw new Error(`signup failed ${JSON.stringify(r.data)}`);
  await a.put(`/api/me/languages/${lang}`, { level });
  return a;
}

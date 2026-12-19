import { describe, expect, it, beforeEach } from 'vitest';
import { freshApp, signup } from './helpers.ts';

let ctx: Awaited<ReturnType<typeof freshApp>>;
beforeEach(async () => {
  ctx = await freshApp();
});

describe("today's open words never leak through the dictionary", () => {
  it('hides meanings in the detail view, excludes them from meaning search, and refuses marking them known', async () => {
    const a = await signup(ctx.app, 'lena');
    const w = (await a.get('/api/today')).data.words[0].word;
    const detail = await a.get(`/api/dictionary/${encodeURIComponent(w.id)}`);
    expect(detail.status).toBe(200);
    expect(detail.data.entry.translations ?? null).toBeNull();
    expect(detail.data.entry.pendingToday).toBe(true);

    const full = await ctx.client.execute({ sql: 'SELECT translations FROM vocabulary WHERE id = ?', args: [w.id] });
    const meaning = JSON.parse(String(full.rows[0].translations)).en[0];
    const search = await a.get(`/api/dictionary?q=${encodeURIComponent(meaning)}`);
    expect(search.data.entries.map((e: { id: string }) => e.id)).not.toContain(w.id);
    // searching by the (visible) lemma still finds it, without the meaning
    const byLemma = await a.get(`/api/dictionary?q=${encodeURIComponent(w.lemma)}`);
    const hit = byLemma.data.entries.find((e: { id: string }) => e.id === w.id);
    expect(hit?.pendingToday).toBe(true);
    expect(hit?.translations ?? null).toBeNull();

    const known = await a.post(`/api/dictionary/${encodeURIComponent(w.id)}/known`, { known: true });
    expect(known.status).toBe(409);

    // after revealing, everything is visible
    await a.post('/api/today/words/0/reveal');
    const after = await a.get(`/api/dictionary/${encodeURIComponent(w.id)}`);
    expect(after.data.entry.translations.en[0]).toBe(meaning);
  });
});

describe('self-assessment judges the answer typed before the meaning was shown', () => {
  it('locks the first answer; a second answer after seeing the meaning is ignored', async () => {
    const a = await signup(ctx.app, 'olle');
    await a.patch('/api/me', { translationLang: 'sv' });
    const first = await a.post('/api/today/words/0/answer', { answer: 'gissning' });
    expect(first.data.verdict).toBe('unsure');
    const second = await a.post('/api/today/words/0/answer', { answer: 'rätt svar nu' });
    expect(second.data.verdict).toBe('unsure');
    expect(second.data.answer).toBe('gissning');
    await a.post('/api/today/words/0/self', { correct: false });
    const slot = (await a.get('/api/today')).data.words[0];
    expect(slot.status).toBe('incorrect');
    expect(slot.lastAnswer).toBe('gissning');
  });

  it('refuses self-assessment before any answer', async () => {
    const a = await signup(ctx.app, 'pia');
    await a.patch('/api/me', { translationLang: 'sv' });
    const r = await a.post('/api/today/words/1/self', { correct: true });
    // either no glosses (answer_first) or glosses exist (not allowed): never accepted
    expect(r.status).toBe(400);
  });
});

describe('request hardening', () => {
  it('rejects oversized bodies even without Content-Length', async () => {
    const big = 'x'.repeat(40_000);
    const stream = new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode(JSON.stringify({ login: big, password: 'x' })));
        c.close();
      },
    });
    const res = await ctx.app.request('http://localhost/api/auth/login', {
      method: 'POST', body: stream, duplex: 'half',
      headers: { 'content-type': 'application/json', origin: 'http://localhost', host: 'localhost' },
    } as RequestInit);
    expect(res.status).toBe(413);
  });

  it('treats a malformed Origin as cross-origin instead of crashing', async () => {
    const res = await ctx.app.request('http://localhost/api/auth/login', {
      method: 'POST', body: '{}', headers: { 'content-type': 'application/json', origin: 'null', host: 'localhost' },
    });
    expect(res.status).toBe(403);
  });

  it('sends a Content-Security-Policy', async () => {
    const res = await ctx.app.request('http://localhost/api/meta');
    expect(res.headers.get('content-security-policy')).toContain("default-src 'self'");
  });

  it('only finds private profiles by exact username', async () => {
    const a = await signup(ctx.app, 'hemlig_hanna');
    await a.patch('/api/me', { profileVisibility: 'private' });
    const b = await signup(ctx.app, 'sokaren');
    expect((await b.get('/api/users/search?q=hemlig')).data.users).toHaveLength(0);
    expect((await b.get('/api/users/search?q=hemlig_hanna')).data.users).toHaveLength(1);
  });
});

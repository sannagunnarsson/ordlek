import { describe, expect, it, beforeEach } from 'vitest';
import { freshApp, signup } from './helpers.ts';

let ctx: Awaited<ReturnType<typeof freshApp>>;
beforeEach(async () => {
  ctx = await freshApp();
});

describe('word answers without glosses in the learner language', () => {
  it('does not mark an ungradeable Swedish answer wrong; the learner self-assesses once', async () => {
    const a = await signup(ctx.app, 'sara');
    await a.patch('/api/me', { translationLang: 'sv' });
    const today = (await a.get('/api/today')).data;
    const slot = today.words[0].slot;
    const r = await a.post(`/api/today/words/${slot}/answer`, { answer: 'något på svenska' });
    expect(r.data.verdict).toBe('unsure');
    expect(r.data.word.translations.en.length).toBeGreaterThan(0); // meaning shown for comparison
    // still open: nothing recorded yet
    expect((await a.get('/api/today')).data.words[0].status).toBe('new');
    const s = await a.post(`/api/today/words/${slot}/self`, { answer: 'något på svenska', correct: true });
    expect(s.data.verdict).toBe('correct');
    // can't self-assess twice or flip it
    const again = await a.post(`/api/today/words/${slot}/self`, { answer: 'x', correct: false });
    expect(again.data.verdict).toBe('correct');
  });

  it('still accepts an English answer that matches the dictionary, and refuses self-assessment when glosses exist', async () => {
    const a = await signup(ctx.app, 'sune');
    await a.patch('/api/me', { translationLang: 'sv' });
    const today = (await a.get('/api/today')).data;
    const w = today.words[1];
    await a.post(`/api/today/words/${w.slot}/reveal`);
    const en = (await a.get('/api/today')).data.words[1].word.translations.en[0];
    expect(en).toBeTruthy();
    const b = await signup(ctx.app, 'berit');
    const tb = (await b.get('/api/today')).data;
    const ok = await b.post(`/api/today/words/${tb.words[0].slot}/answer`, { answer: tb.words[0].word.lemma === 'chat' ? 'cat' : 'zzz' });
    expect(['correct', 'incorrect']).toContain(ok.data.verdict); // English learner: always auto-graded, never "unsure"
    const refused = await b.post(`/api/today/words/${tb.words[1].slot}/self`, { answer: 'x', correct: true });
    expect(refused.status).toBe(400);
  });
});

describe('CSRF guard behind a proxy', () => {
  it('accepts a same-origin request whose original host arrives as X-Forwarded-Host, and still rejects other origins', async () => {
    const send = (origin: string) => ctx.app.request('http://localhost/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin, host: 'localhost:8787', 'x-forwarded-host': 'localhost:5173' },
      body: JSON.stringify({ login: 'nobody', password: 'whatever-123' }),
    });
    expect((await send('http://localhost:5173')).status).toBe(401); // reached the handler
    expect((await send('https://evil.example')).status).toBe(403);
  });
});

describe('seed cleanup', () => {
  it('never turns Swedish articles into word forms (would make every sentence "contain" the word)', async () => {
    const { cleanEntry } = await import('../../server/scripts/seed-lib.ts');
    const e = cleanEntry({ id: 'sv:brunch:noun', lang: 'sv', lemma: 'brunch', pos: 'noun', translations: { en: ['brunch'] }, grammar: { enEtt: 'en', indefinite: 'en brunch', definite: 'brunchen', plural: 'bruncher' }, sources: ['kelly'] } as never);
    expect(e.forms).toEqual(['brunch', 'brunchen', 'bruncher']);
  });
});

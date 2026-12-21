// Structured, privacy-conscious request logging (server/observe.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { freshApp, signup } from './helpers.ts';
import { summarize } from '../../server/observe.ts';

let ctx: Awaited<ReturnType<typeof freshApp>>;
let lines: string[];
beforeEach(async () => {
  ctx = await freshApp();
  summarize(); // start from an empty interval
  lines = [];
  vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => { lines.push(a.join(' ')); });
  vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => { lines.push(a.join(' ')); });
});
afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.LOG_SLOW_MS;
});

describe('request monitoring', () => {
  it('groups requests by route pattern, so usernames and ids in URLs never reach the logs', async () => {
    const a = await signup(ctx.app, 'anna');
    await signup(ctx.app, 'bertil');
    expect((await a.get('/api/users/bertil')).status).toBe(200);
    await a.get('/api/lexicon/fr%3Achat%3Anoun');
    await a.get('/api/does-not-exist/secret-value');
    const s = summarize();
    const routes = s.routes.map((r) => r.route);
    expect(routes).toContain('GET /api/users/:username');
    expect(routes).toContain('GET /api/lexicon/:id');
    expect(routes).toContain('GET /api/(unmatched)');
    const text = JSON.stringify(s);
    for (const secret of ['bertil', 'anna', 'chat', 'secret-value', 'example.test']) expect(text).not.toContain(secret);
    expect(s.requests).toBeGreaterThanOrEqual(5);
  });

  it('logs a server error as one JSON line with a request id, the route pattern and a redacted message', async () => {
    const a = await signup(ctx.app, 'anna');
    process.env.TURSO_AUTH_TOKEN = 'super-secret-token-value';
    // break the database for one request: the error message carries the token, which must be redacted
    const { setDb } = await import('../../server/db.ts');
    setDb({ execute: () => Promise.reject(new Error('connect failed token=super-secret-token-value')) } as never);
    const r = await a.get('/api/users/anna');
    setDb(ctx.client);
    delete process.env.TURSO_AUTH_TOKEN;
    expect(r.status).toBe(500);
    expect(r.data.requestId).toMatch(/^[0-9a-f]{8}$/);
    const line = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((l) => l?.event === 'server_error');
    expect(line).toMatchObject({ requestId: r.data.requestId, route: 'GET /api/users/:username' });
    expect(JSON.stringify(lines)).not.toContain('super-secret-token-value');
    expect(JSON.stringify(lines)).not.toMatch(/anna/);
  });

  it('logs slow requests on their own line, without user data', async () => {
    process.env.LOG_SLOW_MS = '1';
    const { buildApp } = await import('../../server/app.ts');
    const app = buildApp(); // the threshold is read when the middleware is built
    const a = await signup(app, 'anna');
    await a.get('/api/users/anna');
    const slow = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((l) => l?.event === 'slow_request');
    expect(slow.length).toBeGreaterThan(0);
    expect(Object.keys(slow[0]).sort()).toEqual(['event', 'ms', 'requestId', 'route', 'status', 't']);
    expect(JSON.stringify(slow)).not.toContain('anna');
  });
});

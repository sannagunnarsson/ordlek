import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

/** Runs public/sw.js with stand-ins for the browser and returns its event handlers. */
function load(clients: { url: string; visibilityState: string; focus: () => Promise<void>; navigate: (u: string) => Promise<void>; postMessage: (m: unknown) => void }[] = []) {
  const on: Record<string, (e: any) => void> = {};
  const showNotification = vi.fn(async () => {});
  const openWindow = vi.fn(async () => {});
  const fetch = vi.fn(async () => new Response('{}'));
  const self = { addEventListener: (n: string, f: (e: any) => void) => { on[n] = f; }, registration: { showNotification, pushManager: { subscribe: vi.fn() } }, clients: { matchAll: async () => clients, openWindow, claim: vi.fn() }, skipWaiting: vi.fn() };
  vm.runInNewContext(readFileSync('public/sw.js', 'utf8'), { self, caches: {}, fetch, location: { origin: 'https://ordlek.test' }, URL, Response, Promise, JSON, console });
  const fire = async (name: string, e: object) => { let p: Promise<unknown> = Promise.resolve(); on[name]({ ...e, waitUntil: (x: Promise<unknown>) => { p = x; } }); await p; };
  return { fire, showNotification, openWindow, fetch };
}
const client = () => ({ url: 'https://ordlek.test/today', visibilityState: 'visible', focus: vi.fn(async () => {}), navigate: vi.fn(async () => {}), postMessage: vi.fn() });
const push = (d: unknown) => ({ data: { json: () => d } });

describe('service worker: push', () => {
  it('shows the notification with the event as tag, and tells open windows', async () => {
    const c = client();
    const sw = load([c]);
    await sw.fire('push', push({ title: 'Ny utmaning', body: 'Bo …', url: '/groups/g1?tab=duel', id: 'n1', tag: 'challenge:m1:u1' }));
    expect(sw.showNotification).toHaveBeenCalledWith('Ny utmaning', expect.objectContaining({ body: 'Bo …', tag: 'challenge:m1:u1', data: { url: '/groups/g1?tab=duel', id: 'n1' } }));
    expect(c.postMessage).toHaveBeenCalledWith({ type: 'notification' });
  });
  it('still shows something for an unreadable push (browsers require it)', async () => {
    const sw = load();
    await sw.fire('push', { data: { json: () => { throw new Error('bad'); } } });
    expect(sw.showNotification).toHaveBeenCalledTimes(1);
  });
  it('a click opens the content, marks it read, and reuses an open window', async () => {
    const n = { close: vi.fn(), data: { url: '/groups/g1?tab=duel', id: 'n1' } };
    const closed = load();
    await closed.fire('notificationclick', { notification: n });
    expect(closed.openWindow).toHaveBeenCalledWith('/groups/g1?tab=duel');
    expect(closed.fetch).toHaveBeenCalledWith('/api/notifications/read', expect.objectContaining({ method: 'POST', body: '{"ids":["n1"]}' }));
    const c = client();
    const open = load([c]);
    await open.fire('notificationclick', { notification: n });
    expect(c.focus).toHaveBeenCalled();
    expect(c.navigate).toHaveBeenCalledWith('/groups/g1?tab=duel');
    expect(open.openWindow).not.toHaveBeenCalled();
  });
  it('never leads outside the app', async () => {
    const sw = load();
    await sw.fire('push', push({ title: 'x', url: 'https://evil.test/login' }));
    expect(sw.showNotification).toHaveBeenCalledWith('x', expect.objectContaining({ data: { url: '/notifications', id: undefined } }));
  });
});

describe('service worker: what is kept', () => {
  function withCaches(response: () => Response) {
    const on: Record<string, (e: any) => void> = {};
    const stores = new Map<string, Map<string, Response>>([['ordlek-shell-v1', new Map([['/', new Response('old')]])], ['ordlek-data-v1', new Map()], ['someone-elses', new Map()]]);
    const open = async (n: string) => {
      const m = stores.get(n) ?? stores.set(n, new Map()).get(n)!;
      const key = (r: any) => (typeof r === 'string' ? r : r.url);
      return { put: async (r: any, v: Response) => { m.set(key(r), v); }, match: async (r: any) => m.get(key(r)), keys: async () => [...m.keys()], delete: async (r: any) => m.delete(key(r)), addAll: async () => {} };
    };
    const caches = { open, keys: async () => [...stores.keys()], delete: async (n: string) => stores.delete(n), match: async (r: any) => { for (const m of stores.values()) { const h = m.get(typeof r === 'string' ? r : r.url); if (h) return h; } } };
    const self = { addEventListener: (n: string, f: (e: any) => void) => { on[n] = f; }, registration: {}, clients: { claim: vi.fn() }, skipWaiting: vi.fn() };
    vm.runInNewContext(readFileSync('public/sw.js', 'utf8'), { self, caches, fetch: async () => response(), location: { origin: 'https://ordlek.test' }, URL, Response, Promise, JSON, console, Math });
    const get = async (path: string, mode = 'cors') => { let r: Promise<Response> | undefined; on.fetch({ request: { method: 'GET', url: `https://ordlek.test${path}`, mode }, respondWith: (x: Promise<Response>) => { r = x; } }); const res = await r; await new Promise((ok) => setTimeout(ok, 5)); return res; };
    const fire = async (n: string, e = {}) => { let p: Promise<unknown> = Promise.resolve(); on[n]({ ...e, waitUntil: (x: Promise<unknown>) => { p = x; } }); await p; };
    return { stores, get, fire };
  }
  it('a new version drops the old shell, and leaves caches that are not its own', async () => {
    const sw = withCaches(() => new Response('x'));
    await sw.fire('activate');
    expect([...sw.stores.keys()].sort()).toEqual(['ordlek-data-v1', 'someone-elses']);
  });
  it('keeps the app page, but not an error page or the host’s own waiting page', async () => {
    let r = () => new Response('app', { headers: { 'x-frame-options': 'SAMEORIGIN' } });
    const sw = withCaches(() => r());
    await sw.get('/today', 'navigate');
    expect(await sw.stores.get('ordlek-shell-v2')!.get('/')!.text()).toBe('app');
    sw.stores.get('ordlek-shell-v2')!.clear();
    r = () => new Response('Service waking up');
    await sw.get('/today', 'navigate');
    r = () => new Response('bad gateway', { status: 502, headers: { 'x-frame-options': 'SAMEORIGIN' } });
    await sw.get('/today', 'navigate');
    expect(sw.stores.get('ordlek-shell-v2')!.size).toBe(0);
  });
  it('never touches other people’s content, and forgets the account’s data at log out', async () => {
    const sw = withCaches(() => Response.json({ secret: 1 }));
    for (const p of ['/api/groups/g1', '/api/notifications', '/api/notifications/settings', '/api/matches/today', '/api/admin/content/reports']) expect(await sw.get(p), p).toBeUndefined();
    await sw.get('/api/me');
    expect(sw.stores.get('ordlek-data-v1')!.size).toBe(1);
    await sw.fire('message', { data: { type: 'logout' } });
    expect(sw.stores.has('ordlek-data-v1')).toBe(false);
  });
  it('does not collect the files of old versions for ever', async () => {
    const sw = withCaches(() => new Response('js'));
    for (let i = 0; i < 160; i++) await sw.get(`/assets/f${i}.js`);
    expect(sw.stores.get('ordlek-assets-v1')!.size).toBe(150);
  }, 20_000);
});

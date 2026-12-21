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

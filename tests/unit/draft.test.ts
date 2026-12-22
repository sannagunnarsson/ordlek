// Unsent text survives leaving the page, and is gone after logging out or three days.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearDraft, clearDrafts, readDraft, writeDraft } from '../../src/lib/draft.ts';

const DAY = 86_400_000;
beforeEach(() => {
  const m = new Map<string, string>();
  const store = new Proxy({ getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }, {
    ownKeys: () => [...m.keys()], getOwnPropertyDescriptor: (_, k) => (m.has(String(k)) ? { enumerable: true, configurable: true, value: m.get(String(k)) } : undefined),
  });
  vi.stubGlobal('window', { localStorage: store });
});

describe('drafts', () => {
  it('returns what was written, per key, and nothing after sending', () => {
    writeDraft('a', { text: 'Mon chat' });
    writeDraft('b', { text: 'Je' });
    expect(readDraft('a')).toEqual({ text: 'Mon chat' });
    clearDraft('a');
    expect(readDraft('a')).toBeNull();
    expect(readDraft('b')).toEqual({ text: 'Je' });
  });
  it('forgets old ones, and all of them when logging out, without touching other settings', () => {
    window.localStorage.setItem('ordlek:me', '{}');
    writeDraft('old', { text: 'x' }, Date.now() - 4 * DAY);
    writeDraft('new', { text: 'y' });
    expect(readDraft('old')).toBeNull();
    clearDrafts(true);
    expect(Object.keys(window.localStorage)).toEqual(['ordlek:me', 'ordlek:draft:new']);
    clearDrafts();
    expect(Object.keys(window.localStorage)).toEqual(['ordlek:me']);
  });
  it('works without storage (private mode)', () => {
    vi.stubGlobal('window', { get localStorage(): Storage { throw new Error('blocked'); } });
    expect(() => { writeDraft('a', 1); clearDraft('a'); clearDrafts(); }).not.toThrow();
    expect(readDraft('a')).toBeNull();
  });
});

describe('texts', () => {
  it('has every redesign text in both languages, with the same placeholders', async () => {
    const { en, sv } = await import('../../src/lib/i18n/design.ts');
    const names = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).filter((x) => x !== 'k' || !s.includes('streak')).sort();
    for (const k of Object.keys(en) as (keyof typeof en)[]) {
      expect(sv[k], k).toBeTruthy();
      if (k !== 'hbStreak') expect(names(sv[k]), k).toEqual(names(en[k]));
    }
  });
});

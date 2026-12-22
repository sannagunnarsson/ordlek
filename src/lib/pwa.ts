import { useEffect, useState } from 'react';
import { isInstalled, platform } from './platform';

interface BIPEvent extends Event { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }
let deferred: BIPEvent | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

// Storage can be blocked (private mode); then a dismissal lasts until the page is closed.
const memory = new Map<string, string>();
const read = (k: string) => { try { return localStorage.getItem(k) ?? memory.get(k) ?? null; } catch { return memory.get(k) ?? null; } };
const write = (k: string, v: string) => { memory.set(k, v); try { localStorage.setItem(k, v); } catch { /* kept in memory */ } };
const forget = (k: string) => { memory.delete(k); try { localStorage.removeItem(k); } catch { /* nothing stored */ } };

const INSTALLED = 'ordlek:installed', DISMISSED = 'ordlek:install-later', LEARNED = 'ordlek:learned', PUSH_LATER = 'ordlek:push-later';
export const DISMISS_DAYS = 14;

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // Ordlek asks when it suits the learner, not when the page loads
    deferred = e as BIPEvent;
    forget(INSTALLED); // the browser only offers this when the app is not installed
    changed();
  });
  window.addEventListener('appinstalled', () => { deferred = null; write(INSTALLED, '1'); changed(); });
}

/** Chrome, Edge and Samsung Internet on Android can show their own install question. Elsewhere there are instructions. */
export function useInstallPrompt() {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  return {
    available: Boolean(deferred),
    /** Call from a click. Returns whether the person accepted. */
    prompt: async (): Promise<boolean> => {
      if (!deferred) return false;
      const e = deferred;
      deferred = null; // a prompt can only be used once
      await e.prompt();
      const ok = (await e.userChoice.catch(() => null))?.outcome === 'accepted';
      changed();
      return ok;
    },
  };
}

/** The learner has finished something (a day or a practice session). Nothing is suggested before that. */
export const markLearned = () => { if (!read(LEARNED)) write(LEARNED, '1'); };
export const hasLearned = () => Boolean(read(LEARNED));

export const dismissInstall = () => { write(DISMISSED, String(Date.now())); changed(); };
export function shouldOfferInstall(now = Date.now()): boolean {
  if (platform().os === 'desktop' || isInstalled() || read(INSTALLED)) return false;
  const at = Number(read(DISMISSED) ?? 0);
  return !at || now - at >= DISMISS_DAYS * 86_400_000;
}

export const dismissPushInvite = () => write(PUSH_LATER, '1');
export const pushInviteDismissed = () => Boolean(read(PUSH_LATER));

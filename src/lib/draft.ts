// What someone has typed but not sent, kept on this device until it is sent: leaving the page, answering a message or
// switching language must not cost them a sentence. Cleared when they log out and after three days.
import { useCallback, useState } from 'react';

const PREFIX = 'ordlek:draft:';
const MAX_AGE = 3 * 86_400_000;

function store(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}
export function readDraft<T>(key: string, now = Date.now()): T | null {
  try {
    const d = JSON.parse(store()?.getItem(PREFIX + key) ?? 'null') as { at: number; v: T } | null;
    return d && now - d.at < MAX_AGE ? d.v : null;
  } catch { return null; }
}
export function writeDraft(key: string, v: unknown, now = Date.now()) {
  try { store()?.setItem(PREFIX + key, JSON.stringify({ at: now, v })); } catch { /* storage full or blocked */ }
}
export function clearDraft(key: string) {
  try { store()?.removeItem(PREFIX + key); } catch { /* nothing stored */ }
}
/** All drafts (logging out), or only the ones that are too old. */
export function clearDrafts(onlyOld = false, now = Date.now()) {
  const s = store();
  if (!s) return;
  for (const k of Object.keys(s)) if (k.startsWith(PREFIX) && (!onlyOld || readDraft(k.slice(PREFIX.length), now) === null)) s.removeItem(k);
}

/** Like useState for a small object of fields, but remembered under `key` until `clear()`. */
export function useDraft<T extends object>(key: string, initial: T): [T, (patch: Partial<T>) => void, () => void] {
  const [v, setV] = useState<T>(() => ({ ...initial, ...readDraft<Partial<T>>(key) }));
  const patch = useCallback((p: Partial<T>) => setV((cur) => { const next = { ...cur, ...p }; writeDraft(key, next); return next; }), [key]);
  const clear = useCallback(() => clearDraft(key), [key]);
  return [v, patch, clear];
}

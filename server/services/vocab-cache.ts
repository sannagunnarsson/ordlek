import type { Client } from '@libsql/client';
import { db } from '../db.ts';

/**
 * Vocabulary only changes when the server seeds it at startup, so large per-language reads can be kept in memory for a few
 * minutes. On Turso every row read is billed, and these scans read thousands of rows per request. Cached per database client
 * (tests that open a fresh client get a fresh cache) and per key; results are returned as-is, so callers must not mutate them.
 */
const TTL_MS = 5 * 60_000;
let caches = new WeakMap<Client, Map<string, { at: number; value: Promise<unknown> }>>();
export const resetVocabCache = () => { caches = new WeakMap(); };

export async function cachedVocab<T>(key: string, load: () => Promise<T>): Promise<T> {
  const c = db() as Client;
  let m = caches.get(c);
  if (!m) caches.set(c, (m = new Map()));
  const hit = m.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as Promise<T>;
  const value = load();
  m.set(key, { at: Date.now(), value });
  value.catch(() => { if (m!.get(key)?.value === value) m!.delete(key); });
  return value;
}

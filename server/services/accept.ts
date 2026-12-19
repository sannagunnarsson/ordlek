// Curated extra translations (data/vocab/accept.json), read once. Reference data only: no database, no seeding.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TranslationLang } from '../../shared/languages.ts';

type Accept = Partial<Record<TranslationLang, string[]>>;
let cache: Record<string, Accept> | null = null;
export function acceptFor(vocabId: string): Accept | null {
  if (!cache) {
    try { cache = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', 'data', 'vocab', 'accept.json'), 'utf8')) as Record<string, Accept>; }
    catch { cache = {}; }
  }
  return vocabId.startsWith('_') ? null : cache[vocabId] ?? null;
}

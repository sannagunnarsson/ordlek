// Type declarations for text.mjs (used by the Vitest suites under tests/unit/vocab-*.test.ts).
export function isBlocked(text: string, lang: 'en' | 'fr' | 'sv' | 'zh' | 'ja'): boolean;
export function isPunct(t: string): boolean;
export function wordTokens(text: string): { t: string; i: number }[];
export function segment(text: string, dict: Set<string>, maxLen?: number): string[];
export function markSyllable(syl: string): string;
export function numberedToMarks(text: string): string;
export function parseFurigana(trans: string, text?: string): [string, string | null][] | null;
export function normEn(g: string): string;
export function contentWords(s: string): string[];
export function containsPhrase(sentence: string, phrase: string): boolean;

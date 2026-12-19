// Type declarations for the pure scoring helpers of build-sentences.mjs.
export interface Tok { t: string; lv: number | 'u' | 'p'; target?: boolean; name?: boolean }
export interface Cand { len: number; toks: Tok[]; clauses: number; commas: number; particles?: number; en: string[]; sv: string[]; endsOk: boolean; reviewed?: boolean; hasReading?: boolean }
export interface Ctx { lang: 'fr' | 'sv' | 'zh' | 'ja'; L: number; enRe: RegExp[]; svRe: RegExp[]; kanaOnly?: boolean }
export function scoreCandidate(ctx: Ctx, cand: Cand): { score: number; en: string };
export function glossRegex(g: string): RegExp | null;
export function targetLength(lang: string, L: number): number;
export function buildSentences(all: Record<string, unknown[]>): Promise<unknown>;
export function matchForms(e: { lang: string; lemma: string; forms: string[]; grammar?: Record<string, unknown> }): string[];

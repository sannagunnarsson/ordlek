// Type declarations for sv-gloss.mjs.
export interface TransGroup { w: string; p: string; s: string; sv: string[]; zh?: [string, string | null][]; fr?: string[]; ja?: [string, string | null][] }
export interface GlossEntry { lang: string; lemma: string; reading?: string; traditional?: string; pos: string; translations: { en: string[]; sv?: string[] } }
export function glossKeys(g: string): string[];
export function rankSwedish(entry: GlossEntry, groups: TransGroup[], svEnglish?: (w: string) => string[] | null, opts?: { minScore?: number; altPos?: Set<string> }): { sv: string; score: number }[];
export function comparePinyin(roman: string | null, reading: string | undefined): 'same' | 'tone' | 'differs' | 'unknown';
export function cleanSv(raw: string): string;
export function groupsFor(entry: GlossEntry, idx: Record<string, Map<string, TransGroup[]>>): TransGroup[];

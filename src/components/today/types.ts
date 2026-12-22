import type { Exchange, Word } from '../play';

export interface Slot { slot: number; status: 'new' | 'correct' | 'incorrect' | 'revealed'; lastAnswer: string | null; replaced: boolean; word: Word }
export interface TodayData {
  lang: string; day: string; level: string; source: string; groupId: string | null; groupName?: string | null; words: Slot[]; completed: boolean; streakToday: boolean; ai: boolean;
  sentence: { id: string; text: string; intendedTranslation: string; vocabId: string; wordFound: boolean } | null;
  progress: { xp: number; todayXp: number; level: number; into: number; span: number; streak: { current: number; longest: number } };
}
export interface MatchGroup {
  group: { id: string; name: string; members: number }; day: string; week: string; scores: Record<string, number>; msLeft: number;
  exchanges: Exchange[]; unmatchedReason: string | null;
}
export const sentenceDraftKey = (userId: string | undefined, d: { lang: string; day: string }) => `${userId}:sentence:${d.lang}:${d.day}`;
export const duelUrl = (g: MatchGroup) => `/groups/${encodeURIComponent(g.group.id)}?tab=duel`;

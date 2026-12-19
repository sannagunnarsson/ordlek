import type { Word } from '../play';

export type Mode = 'flashcards' | 'review' | 'match' | 'translate' | 'gap' | 'build' | 'tones' | 'characters' | 'listening' | 'dictation' | 'timed' | 'mixed';
export type Source = 'today' | 'studied' | 'difficult' | 'favorites' | 'known' | 'level' | 'pos' | 'collection' | 'due' | 'words';
export type Direction = 'target_meaning' | 'meaning_target' | 'hanzi_pinyin' | 'pinyin_hanzi' | 'kanji_reading';

/** One exercise as the server sends it: never contains the answer. */
export interface Item {
  n: number; kind: 'flashcard' | 'match' | 'translate' | 'gap' | 'build' | 'tones' | 'characters' | 'listen' | 'dictation'; direction: Direction | null;
  [k: string]: any;
}
export interface SessionData { id: string; lang: string; mode: Mode; source: Source; requested: number; size: number; shrunk: boolean; skipped: number; available: number; items: Item[] }

export interface AnswerResult {
  alreadyAnswered?: boolean; correct: boolean; expected: string; note?: string; word: Word; card?: { due: string; state: number } | null;
  right?: number; total?: number; wrong?: Word[];
}
export interface FinishData { id: string; mode: Mode; answered: number; correct: number; size: number; xp: number; mistakes: Word[]; mistakeIds: string[]; goal: { dailyCards: number; doneToday: number } }

export interface Overview {
  lang: string; level: string; levels: string[]; due: number; dueByLang: Record<string, number>; cards: number; goal: { dailyCards: number; doneToday: number };
  collections: { id: string; name: string; lang: string; n: number }[];
  counts: { today: number; studied: number; known: number; favorites: number; difficult: number; level: number; due: number };
  pending: number; posList: { pos: string; n: number }[];
}

export interface Options { lang: string; mode: Mode; source: Source; size: number; direction: Direction | 'mixed'; level?: string; pos?: string; collectionId?: string; vocabIds?: string[] }

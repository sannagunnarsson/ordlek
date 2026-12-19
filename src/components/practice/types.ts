import type { Word } from '../play';

import type { GrammarTask, Mode as M, Recommendation, Source as S } from '../../../shared/practice';

export type Mode = M;
export type Source = S;
export type { GrammarTask, Recommendation };
export type Direction = 'target_meaning' | 'meaning_target' | 'hanzi_pinyin' | 'pinyin_hanzi' | 'kanji_reading';

/** One exercise as the server sends it: never contains the answer. */
export interface Item {
  n: number; kind: 'flashcard' | 'match' | 'translate' | 'gap' | 'build' | 'tones' | 'characters' | 'listen' | 'dictation' | 'grammar'; direction: Direction | null;
  [k: string]: any;
}
export interface SessionData { id: string; lang: string; mode: Mode; source: Source; replay: boolean; requested: number; size: number; shrunk: boolean; skipped: number; available: number; items: Item[] }

export interface AnswerResult {
  alreadyAnswered?: boolean; correct: boolean; expected: string; note?: string; feedback?: string; word: Word; card?: { due: string; state: number } | null;
  right?: number; total?: number; wrong?: Word[];
  /** iteration 5: how a meaning answer was evaluated, the exercise kind, and the answer the learner sent */
  evaluation?: import('../EvaluationNote').Evaluation; exercise?: string; submitted?: string;
}
export interface FinishData {
  id: string; lang: string; mode: Mode; replay: boolean; answered: number; correct: number; size: number; xp: number; mistakes: Word[]; mistakeIds: string[];
  goal: { dailyCards: number; doneToday: number };
  remembered: number; difficult: number; incorrect: number; durationMs: number; newCards: number;
  upcoming: { soon: number; week: number; later: number; dueNow: number };
}

export interface Overview {
  lang: string; level: string; levels: string[]; due: number; dueByLang: Record<string, number>; cards: number; goal: { dailyCards: number; doneToday: number };
  collections: { id: string; name: string; lang: string; n: number }[];
  counts: { today: number; studied: number; known: number; favorites: number; difficult: number; level: number; due: number; recent: number; mistakes: number };
  grammar: Record<GrammarTask, number>;
  recommendation: Recommendation;
  pending: number; posList: { pos: string; n: number }[];
}

export interface Options { lang: string; mode: Mode; source: Source; size: number; direction: Direction | 'mixed'; level?: string; pos?: string; collectionId?: string; vocabIds?: string[]; replay?: boolean }

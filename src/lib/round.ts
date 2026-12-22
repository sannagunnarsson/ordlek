// Where a duel round stands, seen by one player. One place decides, so Today, the group's Duel tab and the texts always
// agree on whose turn it is. Pure: no React, no network (tests/unit/round.test.ts).
import type { Exchange, UserCard } from '../components/play';

/** `act` = the player has something to do now. Ordered by what to do first. */
export type RoundKind =
  | 'translate'        // act: their sentence is here and not translated
  | 'review'           // act: they translated my sentence and I decide whether it is right
  | 'appeal'           // act: they appealed and I can answer
  | 'write'            // act: they wait for my sentence
  | 'wait_review'      // they decide about my translation
  | 'wait_appeal'      // an appeal waits for someone else
  | 'wait_sentence'    // they have not written yet
  | 'wait_translation' // they have not translated mine yet
  | 'done';
export interface Round {
  kind: RoundKind; act: boolean; /** the person the state is about */ who: UserCard;
  /** the player's own two halves of the round, when they exist */ mine?: Exchange; theirs?: Exchange;
  /** done only: did I get theirs right, did they get mine right */ iGotIt?: boolean; theyGotIt?: boolean;
}

const openAppeal = (e: Exchange | undefined) => e?.appeals.find((a) => a.status !== 'resolved');
const canAnswerAppeal = (e: Exchange | undefined, me: string) => { const a = openAppeal(e); return Boolean(a && a.status === 'needs_manual' && a.by !== me); };

export function roundOf(exchanges: Exchange[], me: string): Round | null {
  const mine = exchanges.find((e) => e.role === 'translator');
  const theirs = exchanges.find((e) => e.role === 'author');
  if (!mine && !theirs) return null;
  const r = (kind: RoundKind, who: UserCard, act = false): Round => ({ kind, act, who, mine, theirs });
  if (mine?.sentence && !mine.translation) return r('translate', mine.author, true);
  if (theirs?.translation && theirs.evaluation?.verdict === 'pending') return r('review', theirs.translator, true);
  if (canAnswerAppeal(theirs, me)) return r('appeal', theirs!.translator, true);
  if (canAnswerAppeal(mine, me)) return r('appeal', mine!.author, true);
  if (theirs && !theirs.sentenceReady) return r('write', theirs.translator, true);
  if (mine?.translation && mine.evaluation?.verdict === 'pending') return r('wait_review', mine.author);
  if (openAppeal(mine) || openAppeal(theirs)) return r('wait_appeal', (openAppeal(mine) ? mine!.author : theirs!.translator));
  if (mine && !mine.sentenceReady) return r('wait_sentence', mine.author);
  if (theirs && !theirs.translation) return r('wait_translation', theirs.translator);
  return { ...r('done', mine?.author ?? theirs!.translator), iGotIt: mine?.evaluation ? mine.evaluation.verdict === 'correct' : undefined, theyGotIt: theirs?.evaluation ? theirs.evaluation.verdict === 'correct' : undefined };
}

export const nameOf = (u: { displayName: string; username: string }) => u.displayName || u.username;

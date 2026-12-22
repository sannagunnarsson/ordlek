import { useEffect, useRef } from 'react';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';
import { WordArt } from './art';
import { MemoryAids, Senses, invalidateLexicon, useLexicon } from './memory';
import { ReadingText, ReadingToggle } from './reading';
import { LevelBadge, PosLabel } from './ui';

export interface Example {
  text: string; translation: string | null; translations?: Record<string, string>; pinyin?: string; ruby?: [string, string | null][]; source: string;
  /** set when the example shows another sense than the one taught (curated senses) */
  otherSense?: { pos: string; gloss: Record<string, string> };
  /** set (daily words, practice) when the sentence is graded above the learner's level */
  aboveLevel?: boolean;
}
export interface Word {
  id: string; lang: string; lemma: string; reading: string | null; traditional: string | null; pos: string; level: string; levelSource: string;
  freqRank: number | null; grammar: Record<string, unknown>; sources: string[];
  translations: Record<string, string[]> | null; illustration: string | null;
  example: Example | null;
  examples?: Example[];
  /** indexes into examples, best first for the taught meaning */
  exampleOrder?: number[];
}

/** Examples best first for the meaning being taught; within the taught sense, ones translated into the learner's language first. */
export function orderedExamples(w: Word, tl: string): Example[] {
  const all = w.examples?.length ? w.examples : w.example ? [w.example] : [];
  const base = w.exampleOrder?.length === all.length ? w.exampleOrder.map((i) => all[i]) : all;
  const has = (e: Example) => (tl !== 'en' && e.translations?.[tl] ? 0 : 1);
  return base.map((e, i) => ({ e, i }))
    .sort((a, b) => Number(Boolean(a.e.otherSense)) - Number(Boolean(b.e.otherSense)) || Number(Boolean(a.e.aboveLevel)) - Number(Boolean(b.e.aboveLevel)) || has(a.e) - has(b.e) || a.i - b.i)
    .map((x) => x.e);
}

/** "Harder example, above your level": shown above an example graded above the learner's level. */
export function AboveLevelLabel({ ex, className = '' }: { ex: Example; className?: string }) {
  const { t } = useT();
  if (!ex.aboveLevel || ex.otherSense) return null;
  return <p className={`text-xs font-semibold text-ink-soft ${className}`}>{t('exAboveLevel')}</p>;
}

/** Credit lines for the examples shown: Tatoeba (CC BY 2.0 FR) and/or Ordlek's curated drafts (CC0). */
export function ExampleCredits({ examples, className = '' }: { examples: Example[]; className?: string }) {
  const { t } = useT();
  const curated = examples.some((e) => e.source?.startsWith('ordlek:'));
  const tatoeba = examples.some((e) => !e.source?.startsWith('ordlek:'));
  return (
    <>
      {tatoeba && <p className={`text-xs text-ink-soft ${className}`}>Tatoeba · CC BY 2.0 FR</p>}
      {curated && <p className={`text-xs text-ink-soft ${className}`}>{t('exCreditOrdlek')}</p>}
    </>
  );
}

/** "Example of another meaning: “right”" — shown above an example that does not illustrate the taught sense. */
export function OtherSenseLabel({ ex, tl, className = '' }: { ex: Example; tl: string; className?: string }) {
  const { t } = useT();
  if (!ex.otherSense) return null;
  const g = ex.otherSense.gloss[tl] ?? ex.otherSense.gloss.en;
  return <p className={`text-xs font-semibold text-ink-soft ${className}`}>{t('exOtherSense').replace('{gloss}', g)}</p>;
}

const GRAMMAR_LABEL: Record<string, { en: string; sv: string }> = {
  gender: { en: 'Gender', sv: 'Genus' }, article: { en: 'Article', sv: 'Artikel' }, plural: { en: 'Plural', sv: 'Plural' },
  auxiliary: { en: 'Auxiliary', sv: 'Hjälpverb' }, enEtt: { en: 'en/ett', sv: 'en/ett' }, indefinite: { en: 'Indefinite', sv: 'Obestämd' },
  definite: { en: 'Definite', sv: 'Bestämd' }, definitePlural: { en: 'Definite plural', sv: 'Bestämd plural' },
  infinitive: { en: 'Infinitive', sv: 'Infinitiv' }, present: { en: 'Present', sv: 'Presens' }, past: { en: 'Past', sv: 'Preteritum' },
  supine: { en: 'Supine', sv: 'Supinum' }, imperative: { en: 'Imperative', sv: 'Imperativ' }, comparative: { en: 'Comparative', sv: 'Komparativ' },
  superlative: { en: 'Superlative', sv: 'Superlativ' }, neuter: { en: 'Neuter', sv: 'Neutrum' }, verbType: { en: 'Verb type', sv: 'Verbtyp' },
  masu: { en: 'Polite (-masu)', sv: 'Artig (-masu)' }, te: { en: 'Te-form', sv: 'Te-form' }, ta: { en: 'Past (-ta)', sv: 'Dåtid (-ta)' },
  nai: { en: 'Negative (-nai)', sv: 'Nekande (-nai)' }, transitivity: { en: 'Transitivity', sv: 'Transitivitet' },
  adjType: { en: 'Adjective type', sv: 'Adjektivtyp' }, femininePlural: { en: 'Feminine plural', sv: 'Femininum plural' },
  feminine: { en: 'Feminine', sv: 'Femininum' }, masculinePlural: { en: 'Masculine plural', sv: 'Maskulinum plural' },
};
const GENDER: Record<string, { en: string; sv: string }> = { m: { en: 'masculine', sv: 'maskulinum' }, f: { en: 'feminine', sv: 'femininum' } };

export function meanings(w: Word, translationLang: string) {
  const t = w.translations ?? {};
  return t[translationLang]?.length ? t[translationLang] : t.en ?? [];
}

/** Full word card body: meaning, grammar, measure words, conjugations, example, level source. Only rendered after an attempt. */
export function WordDetails({ word, compact = false, memoryAids = true, meaning = true }: { word: Word; compact?: boolean; memoryAids?: boolean; /** false where the page already says what the word means */ meaning?: boolean }) {
  const { t, lang } = useT();
  const { me } = useSession();
  const tl = me?.translationLang ?? 'en';
  const g = word.grammar ?? {};
  const means = meanings(word, tl);
  const conj = g.conjugation as Record<string, string> | undefined;
  const measure = g.measureWords as string[] | undefined;
  const simple = Object.entries(g).filter(([k, v]) => typeof v === 'string' && k !== 'conjugation');
  const lex = useLexicon(word.id);
  // a cached "pending" answer (looked up before the word was attempted) is stale once details are shown
  const refreshed = useRef(false);
  useEffect(() => {
    if (lex.data?.pending && !refreshed.current) (refreshed.current = true, invalidateLexicon(word.id));
  }, [lex.data?.pending, word.id]);
  const senses = lex.data && !lex.data.pending ? lex.data.senses : null;
  const allExamples = word.examples?.length ? word.examples : word.example ? [word.example] : [];
  // Best example for the taught meaning first; Swedish readers see Swedish-translated ones first within that (indexes in
  // `senses` refer to allExamples, which keeps the stored order).
  const shown = orderedExamples(word, tl);
  return (
    <div className="space-y-4">
      {meaning && <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-sm text-ink-soft">{t('meaning')}</p>
          <p className="text-2xl font-bold leading-tight">{(senses?.[0] ? (tl === 'sv' && senses[0].sv?.length ? senses[0].sv : senses[0].en).join(', ') : means[0]) ?? '—'}</p>
          {!senses && means.length > 1 && <p className="mt-1 text-ink-soft">{means.slice(1).join(' · ')}</p>}
          {tl !== 'en' && !word.translations?.[tl]?.length && <p className="mt-1 text-xs text-ink-soft">{t('glossesInEnglish')}</p>}
        </div>
      </div>}
      {senses && (senses.length > 1 || senses[0]?.note || senses[0]?.exampleItems?.length) && <Senses senses={senses} examples={allExamples} lang={word.lang} translationLang={tl} />}
      <WordArt vocabId={word.id} compact={compact} />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {senses?.length ? [...new Set(senses.map((x) => x.pos))].map((p) => <span key={p} className="chip"><PosLabel pos={p} /></span>) : <span className="chip"><PosLabel pos={word.pos} /></span>}
        <LevelBadge level={word.level} source={word.levelSource} />
        {word.freqRank && <span className="chip">#{word.freqRank} <span className="opacity-70">{t('freqRank')}</span></span>}
      </div>
      {(simple.length > 0 || measure) && (
        <div>
          <p className="mb-2 text-sm text-ink-soft">{t('grammar')}</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            {measure && measure.length > 0 && (
              <>
                <dt className="text-ink-soft">{t('measureWords')}</dt>
                <dd lang={word.lang} className="cjk font-semibold">{measure.join('、')}</dd>
              </>
            )}
            {simple.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-ink-soft">{GRAMMAR_LABEL[k]?.[lang] ?? k}</dt>
                <dd lang={word.lang} className="font-semibold">{k === 'gender' ? GENDER[v as string]?.[lang] ?? String(v) : String(v)}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      {conj && !compact && (
        <details className="well px-4">
          <summary className="flex min-h-11 items-center font-semibold">{t('conjugation')}</summary>
          <dl className="mt-2 space-y-2">
            {Object.entries(conj).map(([tense, forms]) => (
              <div key={tense}>
                <dt className="text-sm text-ink-soft">{tense}</dt>
                <dd lang={word.lang}>{forms}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
      {word.example && (
        <div className="well p-4">
          <div className="flex flex-wrap items-center justify-between gap-x-3">
            <p className="text-sm text-ink-soft">{t('example')}</p>
            <ReadingToggle lang={word.lang} />
          </div>
          {shown.slice(0, compact ? 1 : 3).map((ex, i) => {
            const tr = ex.translations?.[tl] ?? ex.translation;
            const fallback = tl !== 'en' && !ex.translations?.[tl] && tr;
            return (
              <div key={ex.source + i} className={i > 0 ? 'mt-3 border-t border-ink/10 pt-3' : ''}>
                <OtherSenseLabel ex={ex} tl={tl} className="mb-1" />
                <AboveLevelLabel ex={ex} className="mb-1" />
                <ReadingText text={ex.text} lang={word.lang} pinyin={ex.pinyin} ruby={ex.ruby} className="text-lg" />
                {tr && <p className="text-ink-soft">{tr}</p>}
                {fallback && i === 0 && <p className="text-xs text-ink-soft">{t('exampleInEnglish')}</p>}
              </div>
            );
          })}
          <ExampleCredits examples={shown.slice(0, compact ? 1 : 3)} className="mt-2" />
        </div>
      )}
      {memoryAids && <MemoryAids vocabId={word.id} lang={word.lang} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Match exchanges

export interface UserCard { id: string; username: string; displayName: string; avatar: string; avatarColor: string }
export interface Exchange {
  matchId: string; /** the language this duel is played in */ lang?: string; author: UserCard; translator: UserCard; role: 'author' | 'translator' | 'spectator'; sentenceReady: boolean;
  sentence: { id: string; text: string; word: { id: string; lemma: string; reading: string | null }; wordFound: boolean; intendedTranslation: string | null } | null;
  translation: { id: string | null; text: string | null; at: string } | null;
  evaluation: { id: string; method: string; verdict: 'correct' | 'incorrect' | 'pending'; explanation: string | null; suggested: string | null; mistakes: { kind: string; detail: string }[]; confidence: number | null } | null;
  appeals: { id: string; by: string; reason: string; status: string; at: string; resolvedAt: string | null }[];
  reactions: { emoji: string; count: number; mine: boolean }[];
}

export const REACTIONS = ['😂', '🤯', '👏', '❤️', '🔥', '🤔'];

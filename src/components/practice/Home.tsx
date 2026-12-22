import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useT } from '../../lib/i18n';
import { useSession } from '../../lib/session';
import { api } from '../../lib/api';
import { Fold, Row } from '../kit';
import { LANG_NAME } from '../ui';
import { fill, useVoice } from './common';
import { Setup, type Preset } from './Setup';
import { loadPrefs, savePrefs } from './prefs';
import type { Direction, Mode, Options, Overview, Recommendation, Source } from './types';

// --- inline icons (24x24, 2px strokes like the rest of the app) -------------------------------------------------------------
const Icon = ({ children }: { children: ReactNode }) => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">{children}</svg>
);
const ICONS: Record<string, ReactNode> = {
  flashcards: <Icon><rect x="3" y="6" width="14" height="12" rx="2" /><path d="M7 3h13a1 1 0 0 1 1 1v11M7 12h6" /></Icon>,
  match: <Icon><circle cx="6" cy="7" r="2.5" /><circle cx="18" cy="17" r="2.5" /><path d="M8.5 7H13a3 3 0 0 1 3 3v4.5" /></Icon>,
  translate: <Icon><path d="M4 6h9M8.5 4v2M6 6c0 4 3 7 6 8M12 6c-1 4-3 6-7 8M14 20l4-9 4 9M15.5 17h5" /></Icon>,
  gap: <Icon><path d="M4 8h5M15 8h5M4 16h16" /><path d="M10.5 9v-2h3v2" /></Icon>,
  build: <Icon><rect x="3" y="4" width="8" height="6" rx="1.5" /><rect x="13" y="4" width="8" height="6" rx="1.5" /><rect x="8" y="14" width="8" height="6" rx="1.5" /></Icon>,
  listening: <Icon><path d="M4 14v-2a8 8 0 0 1 16 0v2M4 14h3v5H4zM17 14h3v5h-3z" /></Icon>,
  dictation: <Icon><path d="M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5 11a7 7 0 0 0 14 0M12 18v3" /></Icon>,
  grammar: <Icon><path d="M5 20 11 4h2l6 16M7.5 14h9" /></Icon>,
  article: <Icon><path d="M4 18V7a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3v11M4 18h16M9 14l3-7 3 7M10 12.5h4" /></Icon>,
  gender: <Icon><circle cx="9" cy="14" r="4" /><path d="M12 11l7-7M14 4h5v5M9 18v3M7 20h4" /></Icon>,
  conjugation: <Icon><path d="M20 12a8 8 0 0 0-14-5M4 4v4h4M4 12a8 8 0 0 0 14 5M20 20v-4h-4" /></Icon>,
  plural: <Icon><circle cx="5" cy="12" r="2" /><path d="M9 12h3M11 9l3 3-3 3" /><circle cx="18" cy="8" r="2" /><circle cx="18" cy="16" r="2" /><circle cx="21" cy="12" r="0.5" /></Icon>,
  agreement: <Icon><rect x="3" y="8" width="8" height="8" rx="4" /><rect x="13" y="8" width="8" height="8" rx="4" /><path d="M9 12h6" /></Icon>,
  tones: <Icon><path d="M3 15c3 0 3-6 6-6s3 8 6 8 3-6 6-6" /></Icon>,
  characters: <Icon><path d="M4 7h16M12 4v3M7 11h10M9 11c0 5-2 7-4 8M15 11c0 5 2 7 4 8" /></Icon>,
  timed: <Icon><circle cx="12" cy="13" r="7" /><path d="M12 9v4l2.5 2M9 3h6" /></Icon>,
  mixed: <Icon><path d="M3 7h4c4 0 6 10 10 10h4M3 17h3M14 8c1-.9 2-1 3-1h4M18 4l3 3-3 3M18 14l3 3-3 3" /></Icon>,
};

interface Tile { id: string; mode: Mode; icon: string; title: string; desc: string; direction?: Direction | 'mixed' }
interface Category { id: string; title: string; tiles: Tile[]; sentences?: boolean; note?: string }

export function Home({ preset, starting, error, onStart, onClearPreset }: {
  preset: Preset; starting: boolean; error: string | null; onStart: (o: Options) => void; onClearPreset: () => void;
}) {
  const { t, n, lang: ui } = useT();
  const { me } = useSession();
  // The active language, like every other page. Only words chosen elsewhere (/practice?words=…) can be in another one; that
  // is a visit, said on the page, and never changes the active language. (Until iteration 7 this page followed the language
  // of the last session on this device, so it could open in Mandarin while Today was in French.)
  const lang = preset.lang ?? me?.activeLang ?? me?.languages[0]?.lang ?? 'fr';
  const last = useMemo(() => loadPrefs().last?.[lang], [lang]);
  const [ov, setOv] = useState<Overview | null>(null);
  const voice = useVoice(lang);
  const selected = Boolean(preset.vocabIds?.length);
  const customized = selected || Boolean(preset.source || preset.mode);

  const reload = useCallback(async () => setOv(await api<Overview>(`/practice/overview?lang=${lang}`)), [lang]);
  useEffect(() => { setOv(null); void reload(); }, [lang, reload]);

  const inText = (l: string) => { const x = LANG_NAME[l]?.[ui] ?? l; return ui === 'sv' ? x.toLowerCase() : x; };
  const langInText = inText(lang);
  const base = (mode: Mode, source: Source, size: number, extra: Partial<Options> = {}): Options => ({ lang, mode, source, size, direction: 'target_meaning', ...extra });
  const go = (o: Options) => onStart(o);
  const ownSource: Source = ov && ov.counts.studied > 0 ? 'studied' : 'level';
  const rec: Recommendation | null = ov?.recommendation ?? null;
  const nothing = ov !== null && ov.counts.studied === 0 && ov.counts.level === 0;

  // --- recommendation text from real counts ---------------------------------------------------------------------------------
  const rtext = (r: Recommendation) => {
    const words = n(r.count, 'word');
    const cards = n(r.count, 'card');
    switch (r.kind) {
      case 'due': return { head: r.count > r.size ? fill(t('pcRecDue'), { k: r.size, n: cards }) : fill(t('prRecDue'), { n: cards }), why: t('prRecWhyDue') };
      case 'mistakes': return { head: fill(t('prRecMistakes'), { n: words }), why: t('prRecWhyMistakes') };
      case 'difficult': return { head: fill(t('prRecDifficult'), { n: words }), why: t('prRecWhyDifficult') };
      case 'recent': return { head: fill(t('prRecRecent'), { n: words }), why: t('prRecWhyRecent') };
      case 'goal': return { head: t('prRecGoal'), why: fill(t('prRecWhyGoal'), { n: Math.max(0, (ov?.goal.dailyCards ?? 0) - (ov?.goal.doneToday ?? 0)) }) };
      case 'keep': return { head: t('prRecKeep'), why: t('prRecWhyKeep') };
      default: return { head: t('prRecStart'), why: t('prRecWhyStart') };
    }
  };

  // --- quick shortcuts: only what is available now ------------------------------------------------------------------------
  // Labels give the real number of cards the session will have (never "five" when only three exist).
  const quick: { id: string; label: string; n?: number; run: () => void }[] = [];
  if (ov) {
    const c = ov.counts;
    const own = ownSource === 'studied' ? c.studied : c.level;
    const k = Math.min(5, own);
    if (k > 0) quick.push({ id: 'five', label: fill(t('prQuickN'), { n: n(k, 'card') }), run: () => go(base('flashcards', ownSource, k)) });
    if (c.mistakes > 0) quick.push({ id: 'mistakes', label: t('prQuickMistakes'), n: Math.min(10, c.mistakes), run: () => go(base('flashcards', 'mistakes', Math.min(10, c.mistakes), { replay: true })) });
    if (c.difficult > 0) quick.push({ id: 'difficult', label: t('prQuickDifficult'), n: Math.min(10, c.difficult), run: () => go(base('flashcards', 'difficult', Math.min(10, c.difficult))) });
    if (c.today > 0) quick.push({ id: 'today', label: t('prQuickToday'), n: Math.min(10, c.today), run: () => go(base('flashcards', 'today', Math.min(10, c.today))) });
    if (c.studied >= 5) quick.push({ id: 'mixed', label: t('prQuickMixed'), run: () => go(base('mixed', 'studied', 10)) });
  }

  // --- categories ---------------------------------------------------------------------------------------------------------------
  const tile = (mode: Mode, titleKey: Parameters<typeof t>[0], descKey: Parameters<typeof t>[0], extra: Partial<Tile> = {}): Tile => ({ id: extra.id ?? mode, mode, icon: extra.icon ?? mode, title: t(titleKey), desc: t(descKey), ...extra });
  const g = ov?.grammar;
  const specific: Tile[] = [];
  if (ov) {
    if (lang === 'zh') specific.push(tile('tones', 'prLsTones', 'prLsTonesD', { id: 'zh-tones' }), tile('characters', 'prLsChars', 'prLsCharsD', { id: 'zh-chars' }));
    if (lang === 'ja') specific.push(tile('translate', 'prLsKana', 'prLsKanaD', { id: 'ja-kana', icon: 'characters', direction: 'kanji_reading' }), tile('translate', 'prLsKanji', 'prLsKanjiD', { id: 'ja-kanji', icon: 'translate', direction: 'meaning_target' }));
    if (g && g.conjugation > 0) specific.push({ ...tile('conjugation', 'prLsConj', 'prLsConjD', { id: 'conj', icon: 'conjugation' }), title: fill(t('prLsConj'), { lang: langInText }) });
    if (lang === 'sv' && g && g.plural > 0) specific.push({ ...tile('plural', 'prLsNouns', 'prLsNounsD', { id: 'sv-nouns', icon: 'plural' }), title: fill(t('prLsNouns'), { lang: langInText }) });
  }
  const usedSpecific = new Set(specific.map((s) => s.mode));
  const grammarTiles: Tile[] = g
    ? ([['article', 'mArticle', 'mArticleD'], ['gender', 'mGender', 'mGenderD'], ['conjugation', 'mConjugation', 'mConjugationD'], ['plural', 'mPlural', 'mPluralD'], ['agreement', 'mAgreement', 'mAgreementD']] as const)
      .filter(([m]) => g[m] > 0 && !usedSpecific.has(m))
      .map(([m, a, b]) => tile(m, a, b, { icon: m }))
    : [];
  const vocab = [tile('flashcards', 'mFlashcards', 'mFlashcardsD'), tile('match', 'mMatch', 'mMatchD'), tile('translate', 'mTranslate', 'mTranslateD', { id: 'translate-word', direction: 'meaning_target' })];
  const sentences = [tile('gap', 'mGap', 'mGapD'), tile('build', 'mBuild', 'mBuildD')];
  const listening = voice.has ? [tile('listening', 'mListening', 'mListeningD'), tile('dictation', 'mDictation', 'mDictationD')] : [];
  const challenges = [tile('timed', 'mTimed', 'mTimedD'), tile('mixed', 'mMixed', 'mMixedD')];
  const categories: Category[] = [
    { id: 'vocab', title: t('prCatVocab'), tiles: vocab },
    { id: 'sentences', title: t('prCatSentences'), tiles: sentences, sentences: !preset.lang || preset.lang === me?.activeLang },
    { id: 'listening', title: t('prCatListening'), tiles: listening, note: voice.has ? undefined : fill(t('pcNoVoice'), { lang: langInText }) },
    { id: 'lang', title: fill(t('prCatLang'), { lang: langInText }), tiles: [...specific, ...grammarTiles] },
    { id: 'challenges', title: t('prCatChallenges'), tiles: challenges },
  ].filter((c) => c.tiles.length > 0 || c.note);
  const lastTile = last ? categories.flatMap((c) => c.tiles).find((x) => x.id === last) : undefined;

  const run = (x: Tile) => {
    savePrefs({ last: { ...loadPrefs().last, [lang]: x.id } });
    go(base(x.mode, ownSource, 10, { direction: x.direction ?? 'target_meaning', ...(x.mode === 'timed' ? { size: 30 } : {}) }));
  };
  const disabled = starting || !ov;
  const wideScreen = useMemo(() => window.matchMedia?.('(min-width: 1280px)').matches === true, []);
  const tileRow = (x: Tile, title = x.title, desc = x.desc) => (
    <li key={x.id}><Row disabled={disabled} onClick={() => run(x)} title={title} sub={desc} lead={<span className="grid size-10 shrink-0 place-items-center rounded-full bg-paper">{ICONS[x.icon]}</span>} /></li>
  );

  return (
    <div className="gap-8 xl:grid xl:grid-cols-2 xl:items-start">
      <div className="space-y-4">
        {preset.lang && preset.lang !== me?.activeLang && <p role="note" className="surface p-4">{fill(t('pcOtherLang'), { lang: langInText, active: inText(me?.activeLang ?? '') })}</p>}
        {!selected && (
          <section aria-labelledby="pr-rec" className="ticket on-ink [--notch-y:50%] px-6 py-6 sm:px-8">
            {!ov ? <p className="grid min-h-[13.75rem] place-items-center text-white/75" role="status">{t('loading')}</p> : nothing ? (
              <>
                <h2 id="pr-rec" className="text-2xl font-extrabold leading-tight">{fill(t('prNoneYet'), { lang: langInText })}</h2>
                <button type="button" className="btn-accent mt-5 min-h-14 w-full text-lg" disabled={starting} onClick={() => go(base('flashcards', 'level', 5))}>{t('prStartLevel')}</button>
              </>
            ) : rec && (
              <>
                <p className="text-white/75">{t('prRecommended')}</p>
                <h2 id="pr-rec" className="mt-1 text-[1.75rem] font-extrabold leading-[1.1] tracking-tight text-accent [overflow-wrap:anywhere] [text-wrap:balance]">{rtext(rec).head}</h2>
                <p className="mt-2 text-white/85">{rtext(rec).why}</p>
                <button type="button" className="btn-accent mt-5 min-h-14 w-full text-lg" disabled={starting} onClick={() => go(base(rec.mode, rec.source, rec.size, { replay: rec.replay }))}>
                  {starting ? t('prStarting') : `${t('prStart')} · ${n(rec.minutes, 'minute')}`}
                </button>
                <p className="mt-4 text-center text-sm text-white/75">{ov.goal.doneToday >= ov.goal.dailyCards ? t('prGoalReached') : fill(t('pcToday'), { done: ov.goal.doneToday, goal: ov.goal.dailyCards })}</p>
              </>
            )}
          </section>
        )}
        {error && <p role="alert" className="surface p-4 font-semibold text-bad">{error === 'no_words' ? t('prNoWords') : error === 'no_items' ? t('prNoItems') : error}</p>}

        {!selected && quick.length > 0 && (
          <section aria-label={t('prQuick')}>
            <ul className="flex flex-wrap gap-2">
              {quick.map((q) => (
                <li key={q.id}><button type="button" disabled={disabled} onClick={q.run} className="pick disabled:opacity-50">{q.label}{q.n ? <span className="font-medium text-ink-soft">{q.n}</span> : null}</button></li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <div className="mt-8 space-y-4 xl:mt-0">
        {!selected && ov && (
          <section aria-labelledby="pr-own">
            <h2 id="pr-own" className="h2">{t('pcOwn')}</h2>
            <p className="meta mb-3">{t('pcOwnHelp')}</p>
            {lastTile && <ul className="surface mb-3 overflow-hidden">{tileRow(lastTile, lastTile.title, t('pcLast'))}</ul>}
            <div className="surface divide-y divide-line px-4">
              {categories.map((c, i) => (
                <Fold key={c.id} title={c.title} open={wideScreen || (i === 0 && !lastTile)} sub={[...c.tiles.map((x) => x.title), ...(c.sentences ? [t('pcSentence')] : [])].join(', ') || c.note}>
                  <ul className="-mx-4">
                    {c.tiles.map((x) => tileRow(x))}
                    {c.sentences && <li><Row to="/practice?view=sentences" title={t('pcSentence')} sub={t('pcSentenceD')} lead={<span className="grid size-10 shrink-0 place-items-center rounded-full bg-paper">{ICONS.translate}</span>} /></li>}
                    {c.note && <li className="px-4 py-2 text-ink-soft">{c.note}</li>}
                  </ul>
                </Fold>
              ))}
            </div>
          </section>
        )}
        {ov && <div className="surface px-4">
          <Fold title={t('pcCustom')} sub={t('pcCustomHelp')} open={customized}>
            <Setup lang={lang} ov={ov} preset={preset} starting={starting} error={error} onStart={go} onClearPreset={onClearPreset} reload={() => void reload()} />
          </Fold>
        </div>}
      </div>
    </div>
  );
}

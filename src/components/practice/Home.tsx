import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useT } from '../../lib/i18n';
import { useSession } from '../../lib/session';
import { api } from '../../lib/api';
import { LANG_NAME } from '../ui';
import { LANGUAGES } from '../../../shared/languages';
import { fill, useVoice } from './common';
import { Setup, type Preset } from './Setup';
import { loadPrefs, savePrefs } from './prefs';
import type { Direction, Mode, Options, Overview, Recommendation, Source } from './types';

// --- inline icons (24x24, 2px strokes like the rest of the app) -------------------------------------------------------------
const Icon = ({ children }: { children: ReactNode }) => (
  <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">{children}</svg>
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

interface Tile { id: string; mode: Mode; icon: string; title: string; desc: string; direction?: Direction | 'mixed'; glyph?: string }

export function Home({ preset, starting, error, onStart, onClearPreset }: {
  preset: Preset; starting: boolean; error: string | null; onStart: (o: Options) => void; onClearPreset: () => void;
}) {
  const { t, n, lang: ui } = useT();
  const { me } = useSession();
  const langs = me?.languages.map((l) => l.lang) ?? [];
  const prefs = useMemo(() => loadPrefs(), []);
  const [lang, setLang] = useState(preset.lang ?? (prefs.lang && langs.includes(prefs.lang) ? prefs.lang : me?.activeLang) ?? langs[0] ?? 'fr');
  const [ov, setOv] = useState<Overview | null>(null);
  const voice = useVoice(lang);
  const selected = Boolean(preset.vocabIds?.length);
  const customized = selected || Boolean(preset.source || preset.mode);

  const reload = useCallback(async () => setOv(await api<Overview>(`/practice/overview?lang=${lang}`)), [lang]);
  useEffect(() => { setOv(null); void reload(); }, [lang, reload]);

  const langName = LANG_NAME[lang]?.[ui] ?? lang;
  const langInText = ui === 'sv' ? langName.toLowerCase() : langName;
  const base = (mode: Mode, source: Source, size: number, extra: Partial<Options> = {}): Options => ({ lang, mode, source, size, direction: 'target_meaning', ...extra });
  const go = (o: Options) => { savePrefs({ lang }); onStart(o); };
  const ownSource: Source = ov && ov.counts.studied > 0 ? 'studied' : 'level';
  const rec: Recommendation | null = ov?.recommendation ?? null;
  const nothing = ov !== null && ov.counts.studied === 0 && ov.counts.level === 0;

  // --- recommendation text from real counts ---------------------------------------------------------------------------------
  const rtext = (r: Recommendation) => {
    const words = n(r.count, 'word');
    const cards = n(r.count, 'card');
    switch (r.kind) {
      case 'due': return { head: fill(t('prRecDue'), { n: cards }), why: t('prRecWhyDue') };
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
  const quick: { id: string; label: string; detail: string; run: () => void }[] = [];
  if (ov) {
    const c = ov.counts;
    const own = ownSource === 'studied' ? c.studied : c.level;
    const k = Math.min(5, own);
    if (k > 0) quick.push({ id: 'five', label: fill(t('prQuickN'), { n: n(k, 'card') }), detail: t('prQuickSchedules'), run: () => go(base('flashcards', ownSource, k)) });
    if (c.mistakes > 0) quick.push({ id: 'mistakes', label: t('prQuickMistakes'), detail: fill(t('prQuickReplay'), { n: n(Math.min(10, c.mistakes), 'word') }), run: () => go(base('flashcards', 'mistakes', Math.min(10, c.mistakes), { replay: true })) });
    if (c.difficult > 0) quick.push({ id: 'difficult', label: t('prQuickDifficult'), detail: n(Math.min(10, c.difficult), 'card'), run: () => go(base('flashcards', 'difficult', Math.min(10, c.difficult))) });
    if (c.today > 0) quick.push({ id: 'today', label: t('prQuickToday'), detail: n(Math.min(10, c.today), 'card'), run: () => go(base('flashcards', 'today', Math.min(10, c.today))) });
    if (c.studied >= 5) quick.push({ id: 'mixed', label: t('prQuickMixed'), detail: fill(t('prQuickUpTo'), { n: Math.min(10, c.studied) }), run: () => go(base('mixed', 'studied', 10)) });
  }

  // --- categories ---------------------------------------------------------------------------------------------------------------
  const tile = (mode: Mode, titleKey: Parameters<typeof t>[0], descKey: Parameters<typeof t>[0], extra: Partial<Tile> = {}): Tile => ({ id: extra.id ?? mode, mode, icon: extra.icon ?? mode, title: t(titleKey), desc: t(descKey), ...extra });
  const g = ov?.grammar;
  const specific: Tile[] = [];
  if (ov) {
    if (lang === 'zh') specific.push(tile('tones', 'prLsTones', 'prLsTonesD', { id: 'zh-tones', glyph: '声' }), tile('characters', 'prLsChars', 'prLsCharsD', { id: 'zh-chars', glyph: '字' }));
    if (lang === 'ja') specific.push(tile('translate', 'prLsKana', 'prLsKanaD', { id: 'ja-kana', icon: 'characters', direction: 'kanji_reading', glyph: 'か' }), tile('translate', 'prLsKanji', 'prLsKanjiD', { id: 'ja-kanji', icon: 'translate', direction: 'meaning_target', glyph: '漢' }));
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

  const run = (x: Tile) => go(base(x.mode, ownSource, 10, { direction: x.direction ?? 'target_meaning', ...(x.mode === 'timed' ? { size: 30 } : {}) }));
  const Cat = ({ id, title, children }: { id: string; title: string; children: ReactNode }) => (
    <section aria-labelledby={`cat-${id}`}>
      <h2 id={`cat-${id}`} className="mb-3 text-2xl font-extrabold tracking-tight">{title}</h2>
      {children}
    </section>
  );
  const disabled = starting || !ov;

  const T = ({ x, cls, wide = false, plain = false, children }: { x: Tile; cls: string; wide?: boolean; plain?: boolean; children?: ReactNode }) => (
    <button type="button" disabled={disabled} onClick={() => run(x)} className={`${wide ? 'col-span-2' : ''} group relative flex min-h-24 w-full min-w-0 flex-col items-start justify-between gap-2 overflow-hidden px-3 py-3 text-left transition-transform min-[360px]:px-4 active:scale-[0.98] disabled:opacity-50 ${cls}`}>
      {x.glyph && <span aria-hidden="true" lang={lang} className="cjk pointer-events-none absolute -bottom-3 -right-1 text-[5.5rem] font-extrabold leading-none opacity-15">{x.glyph}</span>}
      {ICONS[x.icon]}
      <span className={`min-w-0 ${plain ? 'rounded-2xl bg-paper/90 px-2 py-1 text-ink' : ''}`}><span className="block text-base font-extrabold leading-tight [overflow-wrap:anywhere] min-[360px]:text-lg">{x.title}</span><span className={`block text-sm leading-snug ${plain ? 'opacity-90' : 'opacity-80'}`}>{x.desc}</span></span>
      {children}
    </button>
  );

  return (
    <div className="space-y-8">
      {langs.length > 1 && (
        <div role="group" aria-label={t('prLanguage')} className="flex flex-wrap gap-2">
          {langs.map((l) => (
            <button key={l} type="button" aria-pressed={lang === l} onClick={() => setLang(l)} className={`chip min-h-11 px-4 text-base font-semibold ${lang === l ? 'bg-ink text-paper ring-ink' : 'bg-white/70'}`}>
              {LANG_NAME[l]?.[ui] ?? LANGUAGES[l as keyof typeof LANGUAGES]?.names[ui] ?? l}
            </button>
          ))}
        </div>
      )}

      {!selected && (
        <section aria-labelledby="pr-rec" className="ticket px-5 pb-9 pt-5">
          <p className="inline-block rounded-full bg-accent px-3 py-0.5 text-xs font-bold uppercase tracking-wide text-accent-ink">{t('prRecommended')}</p>
          {!ov ? (
            <p className="mt-4 h-24 text-white/70" role="status">{t('loading')}</p>
          ) : nothing ? (
            <>
              <h2 id="pr-rec" className="mt-3 text-2xl font-extrabold leading-tight">{fill(t('prNoneYet'), { lang: langInText })}</h2>
            </>
          ) : rec && (
            <>
              <h2 id="pr-rec" className="mt-3 text-3xl font-extrabold leading-[1.05] [overflow-wrap:anywhere]">{rtext(rec).head}</h2>
              <p className="mt-2 text-white/80">{rtext(rec).why}</p>
              <p className="mt-1 text-sm text-white/60">{rec.kind === 'start' ? fill(t('prRecLength'), { n: n(5, 'word'), m: n(rec.minutes, 'minute') }) : fill(t('prRecLength'), { n: rec.source === 'due' ? n(rec.size, 'card') : n(rec.size, 'word'), m: n(rec.minutes, 'minute') })}</p>
              <button type="button" className="btn-accent mt-4 min-h-14 w-full text-lg" disabled={starting} onClick={() => go(base(rec.mode, rec.source, rec.size, { replay: rec.replay }))}>
                {starting ? t('prStarting') : t('prStart')}
              </button>
              {ov && (
                <div className="mt-4">
                  <p className="text-sm text-white/80">{ov.goal.doneToday >= ov.goal.dailyCards ? t('prGoalReached') : fill(t('prGoalToday'), { done: ov.goal.doneToday, goal: ov.goal.dailyCards })}</p>
                  <div className="mt-1 h-2 overflow-hidden rounded-full bg-white/20" role="progressbar" aria-valuemin={0} aria-valuemax={ov.goal.dailyCards} aria-valuenow={Math.min(ov.goal.doneToday, ov.goal.dailyCards)} aria-label={t('prGoalLabel')}>
                    <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, (ov.goal.doneToday / ov.goal.dailyCards) * 100)}%` }} />
                  </div>
                </div>
              )}
            </>
          )}
          {nothing && (
            <button type="button" className="btn-accent mt-4 min-h-12 w-full" disabled={starting} onClick={() => go(base('flashcards', 'level', 5))}>{t('prStartLevel')}</button>
          )}
        </section>
      )}
      {error && (
        <p role="alert" className="rounded-2xl bg-bad/10 p-3 ring-2 ring-bad/50">
          {error === 'no_words' ? t('prNoWords') : error === 'no_items' ? t('prNoItems') : error}
        </p>
      )}

      {!selected && quick.length > 0 && (
        <section aria-labelledby="pr-quick">
          <h2 id="pr-quick" className="mb-2 text-sm font-bold uppercase tracking-wide text-ink-soft">{t('prQuick')}</h2>
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {quick.map((q, i) => (
              <li key={q.id} className={quick.length % 2 === 1 && i === quick.length - 1 ? 'col-span-2 sm:col-span-1' : ''}>
                <button type="button" disabled={disabled} onClick={q.run} className="flex min-h-14 w-full flex-col items-start justify-center rounded-2xl bg-white/70 px-4 py-2 text-left ring-1 ring-line transition-colors hover:bg-white hover:ring-ink disabled:opacity-50">
                  <span className="font-semibold leading-tight">{q.label}</span>
                  <span className="text-xs text-ink-soft">{q.detail}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!selected && ov && (
        <div className="space-y-8">
          <Cat id="vocab" title={t('prCatVocab')}>
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2"><T x={vocab[0]} cls="ticket min-h-28 !rounded-[var(--radius-chunk)] !px-8 text-paper [&_svg]:text-accent" /></div>
              <T x={vocab[1]} cls="rounded-[28px] bg-accent text-accent-ink ring-2 ring-ink" />
              <T x={vocab[2]} cls="rounded-[28px] bg-white/80 text-ink ring-2 ring-ink shadow-[0_5px_0_0_var(--color-ink)]" />
            </div>
          </Cat>
          <Cat id="sentences" title={t('prCatSentences')}>
            <div className="grid grid-cols-2 gap-3">
              {sentences.map((x, i) => <T key={x.id} x={x} wide={sentences.length % 2 === 1 && i === sentences.length - 1} cls="rounded-[28px_28px_28px_6px] bg-white/80 text-ink ring-2 ring-ink shadow-[4px_4px_0_0_var(--color-ink)]" />)}
            </div>
          </Cat>
          {listening.length > 0 && (
            <Cat id="listening" title={t('prCatListening')}>
              <div className="grid grid-cols-2 gap-3">
                {listening.map((x, i) => <T key={x.id} x={x} wide={listening.length % 2 === 1 && i === listening.length - 1} cls="rounded-[40px] bg-second text-ink ring-2 ring-ink" />)}
              </div>
            </Cat>
          )}
          {grammarTiles.length > 0 && (
            <Cat id="grammar" title={t('prCatGrammar')}>
              <div className="grid grid-cols-2 gap-3">
                {grammarTiles.map((x, i) => <T key={x.id} x={x} wide={grammarTiles.length % 2 === 1 && i === grammarTiles.length - 1} cls="rounded-[20px] border-[3px] border-dashed border-ink bg-accent/40 text-ink" />)}
              </div>
            </Cat>
          )}
          {specific.length > 0 && (
            <Cat id="lang" title={fill(t('prCatLang'), { lang: langInText })}>
              <div className="grid grid-cols-2 gap-3">
                {specific.map((x, i) => <T key={x.id} x={x} wide={specific.length % 2 === 1 && i === specific.length - 1} cls="rounded-[28px] bg-deep text-white ring-2 ring-ink [&_svg]:text-accent" />)}
              </div>
            </Cat>
          )}
          <Cat id="challenges" title={t('prCatChallenges')}>
            <div className="grid grid-cols-2 gap-3">
              {challenges.map((x) => <T key={x.id} x={x} plain cls="rounded-[28px] bg-[repeating-linear-gradient(135deg,var(--accent)_0_12px,var(--paper)_12px_24px)] text-ink ring-2 ring-ink" />)}
            </div>
          </Cat>
        </div>
      )}

      <details className="group rounded-[28px] bg-white/60 px-4 ring-1 ring-line open:ring-2 open:ring-ink" open={customized}>
        <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3">
          <span><span className="block text-lg font-extrabold">{t('prCustom')}</span><span className="block text-sm text-ink-soft">{t('prCustomHelp')}</span></span>
          <svg viewBox="0 0 12 8" width="14" height="10" aria-hidden="true" className="shrink-0 transition-transform group-open:rotate-180"><path d="M1 1l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
        </summary>
        <div className="pb-5 pt-3">
          <Setup lang={lang} ov={ov} preset={preset} starting={starting} error={error} onStart={go} onClearPreset={onClearPreset} reload={() => void reload()} />
        </div>
      </details>
    </div>
  );
}

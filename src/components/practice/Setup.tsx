import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useT, POS_LABEL, type Key } from '../../lib/i18n';
import { Collections } from './Collections';
import { fill, useVoice } from './common';
import { loadPrefs, savePrefs } from './prefs';
import type { Direction, Mode, Options, Overview, Source } from './types';

function Choice({ name, value, checked, disabled, onChange, children, sub }: { name: string; value: string; checked: boolean; disabled?: boolean; onChange: (v: string) => void; children: ReactNode; sub?: ReactNode }) {
  return (
    <label className={`relative block ${disabled ? 'opacity-40' : 'cursor-pointer'}`}>
      <input type="radio" name={name} value={value} checked={checked} disabled={disabled} onChange={() => onChange(value)} className="peer sr-only" />
      <span className="flex min-h-12 flex-col justify-center rounded-2xl bg-white/70 px-3 py-2 ring-2 ring-ink/30 peer-checked:bg-ink peer-checked:text-paper peer-checked:ring-ink peer-focus-visible:outline peer-focus-visible:outline-[3px] peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ink">
        <span className="font-semibold leading-tight">{children}</span>
        {sub && <span className="text-xs opacity-75">{sub}</span>}
      </span>
    </label>
  );
}
const Group = ({ legend, children, cols = 'grid-cols-2' }: { legend: string; children: ReactNode; cols?: string }) => (
  <fieldset className="min-w-0"><legend className="label">{legend}</legend><div className={`grid gap-2 ${cols}`}>{children}</div></fieldset>
);

const SRC_KEYS: Record<Exclude<Source, 'words'>, Key> = {
  today: 'srcToday', studied: 'srcStudied', difficult: 'srcDifficult', favorites: 'srcFavorites', known: 'srcKnown', level: 'srcLevel', pos: 'srcPos', collection: 'srcCollection', due: 'srcDue',
  recent: 'srcRecent', mistakes: 'srcMistakes',
};
export const MODE_KEYS: [Mode, Key, Key][] = [
  ['flashcards', 'mFlashcards', 'mFlashcardsD'], ['match', 'mMatch', 'mMatchD'], ['translate', 'mTranslate', 'mTranslateD'], ['gap', 'mGap', 'mGapD'], ['build', 'mBuild', 'mBuildD'],
  ['article', 'mArticle', 'mArticleD'], ['gender', 'mGender', 'mGenderD'], ['conjugation', 'mConjugation', 'mConjugationD'], ['plural', 'mPlural', 'mPluralD'], ['agreement', 'mAgreement', 'mAgreementD'],
  ['tones', 'mTones', 'mTonesD'], ['characters', 'mCharacters', 'mCharactersD'], ['listening', 'mListening', 'mListeningD'], ['dictation', 'mDictation', 'mDictationD'],
  ['mixed', 'mMixed', 'mMixedD'], ['timed', 'mTimed', 'mTimedD'],
];
const DIR_KEYS: Record<Direction | 'mixed', Key> = {
  target_meaning: 'dirTargetMeaning', meaning_target: 'dirMeaningTarget', hanzi_pinyin: 'dirHanziPinyin', pinyin_hanzi: 'dirPinyinHanzi', kanji_reading: 'dirKanjiReading', mixed: 'dirMixed',
};
/** Directions a language offers: every language has the two meaning directions; Mandarin and Japanese add reading directions. */
export const dirsFor = (lang: string): (Direction | 'mixed')[] =>
  lang === 'zh' ? ['target_meaning', 'meaning_target', 'hanzi_pinyin', 'pinyin_hanzi', 'mixed']
  : lang === 'ja' ? ['target_meaning', 'meaning_target', 'kanji_reading', 'mixed'] : ['target_meaning', 'meaning_target'];

export interface Preset { source?: Source; mode?: Mode; vocabIds?: string[]; lang?: string }

/** "Anpassa träningspass": the full set of options, kept from before the redesign. Previous choices are remembered on this device. */
export function Setup({ lang, ov, preset, starting, error, onStart, onClearPreset, reload }: {
  lang: string; ov: Overview | null; preset: Preset; starting: boolean; error: string | null; onStart: (o: Options) => void; onClearPreset: () => void; reload: () => void;
}) {
  const { t, n, lang: ui } = useT();
  const saved = useMemo(() => loadPrefs(), []);
  const [mode, setMode] = useState<Mode>(preset.mode ?? saved.mode ?? 'flashcards');
  const [source, setSource] = useState<Source>(preset.source ?? saved.source ?? 'studied');
  const [size, setSize] = useState(saved.size ?? 10);
  const [direction, setDirection] = useState<Direction | 'mixed'>(saved.direction ?? 'target_meaning');
  const [level, setLevel] = useState('');
  const [pos, setPos] = useState('');
  const [collectionId, setCollectionId] = useState('');
  const voice = useVoice(lang);
  const selected = preset.vocabIds?.length ? preset.vocabIds : undefined;

  useEffect(() => {
    if (!ov) return;
    setLevel((l) => (ov.levels.includes(l) ? l : ov.levels.includes(saved.level ?? '') ? saved.level! : ov.level));
    setPos((p) => (ov.posList.some((x) => x.pos === p) ? p : ov.posList.some((x) => x.pos === saved.pos) ? saved.pos! : ov.posList[0]?.pos ?? ''));
    setCollectionId((c) => (ov.collections.some((x) => x.id === c) ? c : ov.collections[0]?.id ?? ''));
  }, [ov, saved]);
  // sensible default source once the numbers are known
  useEffect(() => {
    if (!ov || preset.source || selected || saved.source) return;
    setSource((s) => (s === 'studied' && ov.counts.studied === 0 ? 'level' : s));
  }, [ov, preset.source, selected, saved.source]);
  const dirs = dirsFor(lang);
  useEffect(() => { if (!dirs.includes(direction)) setDirection('target_meaning'); }, [lang, direction, dirs]);

  const src: Source = selected ? 'words' : source;
  const count = !ov ? 0 : src === 'words' ? selected!.length : src === 'collection' ? ov.collections.find((c) => c.id === collectionId)?.n ?? 0 : src === 'pos' ? ov.posList.find((p) => p.pos === pos)?.n ?? 0 : ov.counts[src === 'recent' || src === 'mistakes' ? src : src];
  const grammarMode = (m: Mode) => ['article', 'gender', 'conjugation', 'plural', 'agreement'].includes(m);
  const modes = useMemo(() => MODE_KEYS.filter(([m]) => (lang === 'zh' || (m !== 'tones' && m !== 'characters'))
    && (voice.has || (m !== 'listening' && m !== 'dictation'))
    && (!grammarMode(m) || (ov?.grammar?.[m as keyof Overview['grammar']] ?? 0) > 0)), [lang, voice.has, ov]);
  useEffect(() => { if (!modes.some(([m]) => m === mode) && mode !== 'review') setMode('flashcards'); }, [modes, mode]);
  const sources = (Object.keys(SRC_KEYS) as Exclude<Source, 'words'>[]);
  const wantsDirection = mode === 'flashcards' || mode === 'translate';
  const grammar = grammarMode(mode);
  const ready = !starting && (grammar || count > 0) && (src !== 'collection' || Boolean(collectionId));

  const start = (m: Mode, s: Source, sz: number) => {
    const o: Options = {
      lang, mode: m, source: s, size: sz, direction: wantsDirection || m === 'review' ? direction : 'target_meaning',
      level: s === 'level' || grammarMode(m) ? level : undefined, pos: s === 'pos' ? pos : undefined, collectionId: s === 'collection' ? collectionId : undefined, vocabIds: selected,
    };
    if (!selected) savePrefs({ mode: m, source: s, size: sz, direction, level, pos });
    onStart(o);
  };

  return (
    <div className="space-y-6">
      {selected ? (
        <div className="panel flex flex-wrap items-center justify-between gap-3 p-4">
          <p className="font-semibold">{fill(t('prSelected'), { n: n(selected.length, 'word') })}</p>
          <button type="button" className="btn-quiet" onClick={onClearPreset}>{t('prClearSelection')}</button>
        </div>
      ) : !grammar && (
        <div className="space-y-4">
          <Group legend={t('prSource')} cols="grid-cols-2">
            {sources.map((s) => {
              const c = !ov ? 0 : s === 'collection' ? ov.collections.length : s === 'pos' ? ov.posList.length : ov.counts[s];
              return <Choice key={s} name="source" value={s} checked={source === s} disabled={ov ? c === 0 : false} onChange={(v) => setSource(v as Source)} sub={ov && s !== 'collection' && s !== 'pos' ? n(c, 'word') : undefined}>{t(SRC_KEYS[s])}</Choice>;
            })}
          </Group>
          {ov && ov.pending > 0 && <p className="text-sm text-ink-soft">{t('prPendingNote')}</p>}
        </div>
      )}
      {(src === 'level' || grammar) && ov && (
        <div className="flex flex-wrap items-end gap-3">
          <div><label className="label" htmlFor="pr-level">{t('prLevel')}</label>
            <select id="pr-level" className="field !py-2" value={level} onChange={(e) => setLevel(e.target.value)}>{ov.levels.map((l) => <option key={l}>{l}</option>)}</select></div>
          {!grammar && <p className="max-w-xs text-sm text-ink-soft">{t('prUnseenNote')}</p>}
        </div>
      )}
      {src === 'pos' && ov && (
        <div><label className="label" htmlFor="pr-pos">{t('prPos')}</label>
          <select id="pr-pos" className="field !py-2" value={pos} onChange={(e) => setPos(e.target.value)}>{ov.posList.map((p) => <option key={p.pos} value={p.pos}>{POS_LABEL[p.pos]?.[ui] ?? p.pos} ({p.n})</option>)}</select></div>
      )}
      {src === 'collection' && ov && ov.collections.length > 0 && (
        <div><label className="label" htmlFor="pr-col">{t('prCollection')}</label>
          <select id="pr-col" className="field !py-2" value={collectionId} onChange={(e) => setCollectionId(e.target.value)}>{ov.collections.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.n})</option>)}</select></div>
      )}

      <Group legend={t('prMode')} cols="grid-cols-1 sm:grid-cols-2">
        {modes.map(([m, k, d]) => <Choice key={m} name="mode" value={m} checked={mode === m} onChange={(v) => setMode(v as Mode)} sub={t(d)}>{t(k)}</Choice>)}
      </Group>

      {wantsDirection ? (
        <Group legend={t('prDirection')} cols="grid-cols-2">
          {dirs.map((d) => <Choice key={d} name="dir" value={d} checked={direction === d} onChange={(v) => setDirection(v as Direction | 'mixed')}>{t(DIR_KEYS[d])}</Choice>)}
        </Group>
      ) : null}

      <Group legend={t('prSize')} cols="grid-cols-4">
        {[5, 10, 20, 30].map((s) => <Choice key={s} name="size" value={String(s)} checked={size === s} onChange={(v) => setSize(Number(v))}>{s}</Choice>)}
      </Group>
      {ov && !grammar && count > 0 && count < size && src !== 'level' && <p className="text-sm text-ink-soft">{fill(t('prShrunk'), { n: n(count, 'word') })}</p>}
      {error && (
        <p role="alert" className="rounded-2xl bg-bad/10 p-3 ring-2 ring-bad/50">
          {error === 'no_words' ? t('prNoWords') : error === 'no_items' ? t('prNoItems') : error}
        </p>
      )}
      <button type="button" className="btn-ink w-full min-h-14 text-lg" disabled={!ready} onClick={() => start(mode, src, size)}>{starting ? t('prStarting') : t('prStart')}</button>
      {ov && !grammar && count === 0 && !starting && <p className="text-sm text-ink-soft">{t('prNoWords')}</p>}

      {ov && <Collections lang={lang} collections={ov.collections} reload={reload} />}
    </div>
  );
}

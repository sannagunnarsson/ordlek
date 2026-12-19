import { useEffect, useState } from 'react';
import { useT } from '../lib/i18n';

const KEY = 'ordlek:reading-aids';
const listeners = new Set<(v: boolean) => void>();

/** Pinyin/furigana on or off, remembered on this device and shared by every sentence on screen. */
export function useReadingAids(): [boolean, (v: boolean) => void] {
  const [on, setOn] = useState(() => localStorage.getItem(KEY) !== 'off');
  useEffect(() => {
    listeners.add(setOn);
    return () => void listeners.delete(setOn);
  }, []);
  const set = (v: boolean) => {
    localStorage.setItem(KEY, v ? 'on' : 'off');
    listeners.forEach((l) => l(v));
  };
  return [on, set];
}

/** A switch shown only where there is something to switch (zh pinyin, ja furigana). */
export function ReadingToggle({ lang }: { lang: string }) {
  const { t } = useT();
  const [on, set] = useReadingAids();
  if (lang !== 'zh' && lang !== 'ja') return null;
  return (
    <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold">
      <input type="checkbox" role="switch" checked={on} onChange={(e) => set(e.target.checked)} className="h-5 w-5 accent-[var(--color-ink)]" />
      {lang === 'zh' ? t('showPinyin') : t('showFurigana')}
    </label>
  );
}

/** Sentence with its reading aid: pinyin underneath for Mandarin, furigana as ruby for Japanese. */
export function ReadingText({ text, lang, pinyin, ruby, className = '' }: { text: string; lang: string; pinyin?: string; ruby?: [string, string | null][]; className?: string }) {
  const [on] = useReadingAids();
  const cjk = lang === 'zh' || lang === 'ja' ? 'cjk' : '';
  if (on && lang === 'ja' && ruby?.length && ruby.map((r) => r[0]).join('') === text)
    return (
      <p lang="ja" className={`${cjk} leading-[2.1] ${className}`}>
        {ruby.map(([base, reading], i) => (reading ? <ruby key={i}>{base}<rt className="text-[0.55em] font-normal opacity-75">{reading}</rt></ruby> : <span key={i}>{base}</span>))}
      </p>
    );
  return (
    <div className={className}>
      <p lang={lang} className={cjk}>{text}</p>
      {on && lang === 'zh' && pinyin && <p lang="zh-Latn-pinyin" className="mt-0.5 text-[0.8em] font-normal opacity-75">{pinyin}</p>}
    </div>
  );
}

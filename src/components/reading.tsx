import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router';
import { useT, POS_LABEL } from '../lib/i18n';
import { api } from '../lib/api';
import { AddToCollection } from './collections';
import { invalidateLexicon } from './memory';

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
export function ReadingText({ text, lang, pinyin, ruby, className = '', clickable = false }: { text: string; lang: string; pinyin?: string; ruby?: [string, string | null][]; className?: string; /** words open a small dictionary popover */ clickable?: boolean }) {
  const [on] = useReadingAids();
  const cjk = lang === 'zh' || lang === 'ja' ? 'cjk' : '';
  if (clickable) return <ClickableSentence lang={lang} text={text} reading={pinyin} ruby={ruby} className={className} />;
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

// ---------------------------------------------------------------------------------------------------------------
// Clickable sentences: every word of an example opens a compact dictionary popover.
// Segmentation and lookup run on our own server (POST /api/lexicon/segment), never on an external service.

export interface WordCard {
  id: string; lang: string; lemma: string; reading: string | null; pos: string; pending: boolean; favorite: boolean; known: boolean;
  gloss: string[]; glossEnglish: boolean; senses: { pos: string; gloss: string[]; reading?: string }[];
}
export interface SegToken { t: string; id?: string; form?: string; sense?: number; alts?: string[] }
interface SegResult { tokens: SegToken[] }

const segCache = new Map<string, Promise<SegResult | null>>();
const cards = new Map<string, WordCard>();
const cardListeners = new Set<() => void>();
let queue: { lang: string; text: string; resolve: (r: SegResult | null) => void }[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

async function flush() {
  timer = null;
  const batch = queue;
  queue = [];
  const byLang = new Map<string, typeof batch>();
  for (const b of batch) byLang.set(b.lang, [...(byLang.get(b.lang) ?? []), b]);
  for (const [lang, items] of byLang) {
    for (let i = 0; i < items.length; i += 30) {
      const chunk = items.slice(i, i + 30);
      try {
        const r = await api<{ texts: SegResult[]; words: Record<string, WordCard> }>('/lexicon/segment', { body: { lang, texts: chunk.map((c) => c.text) } });
        for (const [k, v] of Object.entries(r.words)) cards.set(k, v);
        chunk.forEach((c, n) => c.resolve(r.texts[n] ?? null));
        cardListeners.forEach((l) => l());
      } catch {
        chunk.forEach((c) => c.resolve(null));
      }
    }
  }
}
/** Segmentation of one sentence; requests made in the same tick are sent as one batch. Failures are not cached. */
export function segmentSentence(lang: string, text: string): Promise<SegResult | null> {
  const key = `${lang}|${text}`;
  const hit = segCache.get(key);
  if (hit) return hit;
  const p = new Promise<SegResult | null>((resolve) => {
    queue.push({ lang, text, resolve });
    timer ??= setTimeout(flush, 0);
  });
  segCache.set(key, p);
  void p.then((r) => { if (!r) segCache.delete(key); });
  return p;
}
const setCard = (c: WordCard) => (cards.set(c.id, c), cardListeners.forEach((l) => l()));

interface Unit { key: number; token?: SegToken; ruby?: [string, string | null][]; text: string }

/** Group tokens (and Japanese furigana segments) into render units; a furigana segment belongs to the token that owns its first character. */
export function buildUnits(tokens: SegToken[], ruby?: [string, string | null][]): Unit[] {
  const text = tokens.map((t) => t.t).join('');
  if (!ruby?.length || ruby.map((r) => r[0]).join('') !== text) return tokens.map((token, key) => ({ key, token: token.id ? token : undefined, text: token.t }));
  const owner: number[] = [];
  tokens.forEach((t, i) => [...t.t].forEach(() => owner.push(i)));
  const units: Unit[] = [];
  let at = 0;
  for (const seg of ruby) {
    const o = owner[at];
    const last = units[units.length - 1];
    if (last && last.key === o) (last.ruby!.push(seg), (last.text += seg[0]));
    else units.push({ key: o, token: tokens[o].id ? tokens[o] : undefined, ruby: [seg], text: seg[0] });
    at += [...seg[0]].length;
  }
  return units;
}

function RubyRun({ ruby }: { ruby: [string, string | null][] }) {
  return <>{ruby.map(([base, r], i) => (r ? <ruby key={i}>{base}<rt className="text-[0.55em] font-normal opacity-75">{r}</rt></ruby> : <span key={i}>{base}</span>))}</>;
}

/**
 * A sentence whose words can be tapped. Plain text is shown immediately (and stays if the lookup fails);
 * once segmented, known words become buttons. Punctuation, spacing and furigana/pinyin are kept as they were.
 */
export function ClickableSentence({ lang, text, reading, ruby, className = '' }: { lang: string; text: string; reading?: string; ruby?: [string, string | null][]; className?: string }) {
  const [aids] = useReadingAids();
  const [seg, setSeg] = useState<SegResult | null>(null);
  const [active, setActive] = useState<{ unit: number; el: HTMLElement } | null>(null);
  const [, bump] = useState(0);
  const cjk = lang === 'zh' || lang === 'ja' ? 'cjk' : '';
  useEffect(() => {
    let live = true;
    setSeg(null);
    segmentSentence(lang, text).then((r) => live && setSeg(r));
    const l = () => bump((n) => n + 1);
    cardListeners.add(l);
    return () => { live = false; cardListeners.delete(l); };
  }, [lang, text]);
  const showRuby = aids && lang === 'ja' ? ruby : undefined;
  const units = useMemo(() => (seg ? buildUnits(seg.tokens, showRuby) : null), [seg, showRuby]);
  const close = useCallback((refocus = true) => {
    setActive((a) => { if (a && refocus) a.el.focus(); return null; });
  }, []);
  const body = !units ? (
    showRuby && showRuby.map((r) => r[0]).join('') === text ? <RubyRun ruby={showRuby} /> : text
  ) : units.map((u, i) => {
    const content = u.ruby ? <RubyRun ruby={u.ruby} /> : u.text;
    if (!u.token || !cards.has(u.token.id!)) return <span key={i}>{content}</span>;
    const card = cards.get(u.token.id!)!;
    return (
      <button
        key={i} type="button" lang={lang} aria-haspopup="dialog" aria-expanded={active?.unit === i}
        className="m-0 inline cursor-pointer rounded-md border-0 bg-transparent p-0 text-inherit [font:inherit] underline decoration-ink/30 decoration-dotted decoration-2 underline-offset-[0.22em] hover:bg-accent/40 focus-visible:bg-accent/40 aria-expanded:bg-accent/60"
        onClick={(e) => setActive(active?.unit === i ? null : { unit: i, el: e.currentTarget })}
        aria-label={`${u.text}${card.pending ? '' : `, ${card.gloss[0] ?? card.lemma}`}`}
      >
        {content}
      </button>
    );
  });
  const unit = active && units ? units[active.unit] : null;
  return (
    <div className={className}>
      <p lang={lang} className={`${cjk} ${showRuby ? 'leading-[2.1]' : ''}`}>{body}</p>
      {aids && lang === 'zh' && reading && <p lang="zh-Latn-pinyin" className="mt-0.5 text-[0.8em] font-normal opacity-75">{reading}</p>}
      {active && unit?.token && cards.get(unit.token.id!) && (
        <WordPopover token={unit.token} anchor={active.el} lang={lang} onClose={close} />
      )}
    </div>
  );
}

const POPOVER_W = 336;

function WordPopover({ token, anchor, lang, onClose }: { token: SegToken; anchor: HTMLElement; lang: string; onClose: (refocus?: boolean) => void }) {
  const { t, lang: ui } = useT();
  const ref = useRef<HTMLDivElement>(null);
  const uid = useId();
  const card = cards.get(token.id!)!;
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const cjk = lang === 'zh' || lang === 'ja' ? 'cjk' : '';

  const place = useCallback(() => {
    const r = anchor.getBoundingClientRect();
    const width = Math.min(POPOVER_W, window.innerWidth - 16);
    const left = Math.max(8, Math.min(r.left + r.width / 2 - width / 2, window.innerWidth - width - 8));
    const h = ref.current?.offsetHeight ?? 200;
    const below = r.bottom + 8;
    const top = below + h > window.innerHeight - 8 && r.top - h - 8 > 8 ? r.top - h - 8 : Math.max(8, Math.min(below, window.innerHeight - h - 8));
    setPos({ top, left, width });
  }, [anchor]);
  useLayoutEffect(place, [place, card.id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), onClose());
    const onDown = (e: PointerEvent) => {
      const n = e.target as Node;
      if (!ref.current?.contains(n) && !anchor.contains(n)) onClose(false);
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    ref.current?.querySelector<HTMLElement>('button, a')?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [anchor, onClose, place]);

  const sense = token.sense !== undefined ? card.senses[token.sense] : undefined;
  const gloss = sense ? sense.gloss : card.gloss;
  const posId = sense?.pos ?? card.pos;
  const inflected = token.form && token.form.toLowerCase() !== card.lemma.toLowerCase();
  const others = (token.alts ?? []).map((id) => cards.get(id)).filter((c): c is WordCard => !!c);
  const toggleFav = async () => {
    setBusy(true);
    try {
      await api(`/lexicon/${encodeURIComponent(card.id)}/favorite`, { method: card.favorite ? 'DELETE' : 'PUT', body: {} });
      setCard({ ...card, favorite: !card.favorite });
      invalidateLexicon(card.id);
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      ref={ref} role="dialog" aria-labelledby={`${uid}-w`} lang={ui}
      style={{ position: 'fixed', top: pos?.top ?? 0, left: pos?.left ?? 0, width: pos?.width ?? POPOVER_W, visibility: pos ? 'visible' : 'hidden', zIndex: 60 }}
      className="max-h-[min(70vh,28rem)] overflow-auto rounded-[24px] bg-white p-4 text-ink shadow-xl ring-2 ring-ink"
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p id={`${uid}-w`} className="text-2xl font-bold leading-tight [overflow-wrap:anywhere]">
            <span lang={lang} className={cjk}>{card.lemma}</span>
            {card.reading && card.reading !== card.lemma && <span className="ml-2 text-base font-semibold text-ink-soft">{card.reading}</span>}
          </p>
          <p className="mt-1 flex flex-wrap items-center gap-1.5 text-sm">
            <span className="rounded-full bg-paper-deep px-2 py-0.5 text-xs font-semibold text-ink-soft">{POS_LABEL[posId]?.[ui] ?? posId}</span>
            {inflected && <span className="text-ink-soft">{t('popInflected')} <span lang={lang} className="font-semibold">{card.lemma}</span></span>}
          </p>
        </div>
        <button type="button" onClick={() => onClose()} className="-mr-1 -mt-1 grid size-11 shrink-0 place-items-center rounded-full hover:bg-paper-deep" aria-label={t('popClose')}>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>
      {card.pending ? <p className="mt-2 text-sm text-ink-soft">{t('popHidden')}</p> : (
        <div className="mt-2">
          {sense && <p className="text-xs font-semibold text-ink-soft">{t('popMeaningHere')}</p>}
          <p className="text-lg font-semibold leading-snug">{gloss.join(', ') || '–'}</p>
          {card.glossEnglish && !sense && <p className="text-xs text-ink-soft">{t('popGlossEnglish')}</p>}
          {!sense && card.senses.length > 1 && (
            <ul className="mt-1 space-y-0.5 text-sm text-ink-soft">
              {card.senses.slice(1, 3).map((s, i) => <li key={i}><span className="text-xs">{POS_LABEL[s.pos]?.[ui] ?? s.pos}</span> {s.gloss.join(', ')}</li>)}
            </ul>
          )}
        </div>
      )}
      {others.length > 0 && (
        <div className="mt-2 border-t border-line pt-2 text-sm">
          <p className="text-xs font-semibold text-ink-soft">{t('popOtherEntries')}</p>
          <ul>{others.map((o) => <li key={o.id}><span lang={lang} className={`font-semibold ${cjk}`}>{o.lemma}</span> <span className="text-xs text-ink-soft">{POS_LABEL[o.pos]?.[ui] ?? o.pos}</span> {o.pending ? '' : o.gloss.slice(0, 2).join(', ')}</li>)}</ul>
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy} aria-pressed={card.favorite} onClick={toggleFav} className="btn-ghost min-h-11">
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.8z" fill={card.favorite ? 'var(--accent)' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /></svg>
          {card.favorite ? t('favoriteRemove') : t('favoriteAdd')}
        </button>
        {!card.pending && <AddToCollection vocabId={card.id} lang={card.lang} buttonClass="btn-ghost min-h-11" />}
      </div>
      <Link to={`/words?open=${encodeURIComponent(card.id)}`} onClick={() => onClose(false)} className="mt-3 inline-flex min-h-11 items-center font-semibold underline underline-offset-4">{t('popOpenEntry')} →</Link>
    </div>,
    document.body,
  );
}

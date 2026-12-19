// IME-safe target-language input with built-in writing help for learners without a Chinese/Japanese keyboard.
//   zh: Pinyin (built-in pinyin → hanzi) · Hanzi (own keyboard / native IME) · Ordbrickor (word tiles)
//   ja: Romaji (romaji → kana → kanji, two visible steps) · Kana (own keyboard / native IME) · Ordbrickor
//   es, it, fr, sv: a plain field with an optional accent toolbar (LANGUAGES[lang].specialChars).
// Candidates are shown whole phrase first, then multi-character words, then single characters (shared/ime/order.ts),
// with sv/en meanings from the learner's own word tiles where known. Technical help, licences and settings sit in a
// "Tips and settings" disclosure so the default view stays simple.
// `value`/`onChange` only ever carry confirmed text. Unconverted pinyin/romaji lives in a separate buffer that is
// shown as unconfirmed, and native IME composition is never reported as a change until it ends.
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type CompositionEvent, type KeyboardEvent, type ReactNode, type SyntheticEvent } from 'react';
import { useT, type Key } from '../../lib/i18n';
import { api } from '../../lib/api';
import { ReadingText, ReadingToggle, useReadingAids } from '../reading';
import { isImeComposing } from './composition';
import { useImeDict } from './dicts';
import { AccentBar, specialCharsFor } from './AccentBar';
import { restAfter, parsePinyin, entryPinyin, MAX_WORD_SYLLABLES, type ZhDict, type ZhEntry } from '../../../shared/ime/pinyin';
import { romajiToKana, jaCandidates, pendingRomaji, type JaDict } from '../../../shared/ime/kana';
import { zhDisplayCandidates, jaDisplayCandidates, FIRST_PAGE, type CandTier, type ZhDisplayCandidate, type JaDisplayCandidate } from '../../../shared/ime/order';
import { joinTiles, joinsWithoutSpaces, type TileGroupKey } from '../../../shared/ime/tiles';

export type InputMode = 'pinyin' | 'hanzi' | 'romaji' | 'kana' | 'tiles' | 'plain';
export interface Tile { id: string | null; text: string; reading: string | null; traditional: string | null; meaning: string | null }
export interface TileGroup { key: TileGroupKey; tiles: Tile[] }
export interface TargetWord { lemma: string; traditional?: string | null; forms?: string[]; /** Pinyin/kana, shown when reading aids are on. */ reading?: string | null }

export interface TargetTextInputProps {
  /** Target language: zh, ja, fr, sv. */
  lang: string;
  /** Confirmed text only. */
  value: string;
  onChange: (value: string) => void;
  /** Enter in a single-line field (never while composing or with unconverted text). */
  onSubmit?: () => void;
  /** True while there is unconverted pinyin/romaji or an open native IME composition. Block submission meanwhile. */
  onPendingChange?: (pending: boolean) => void;
  /** Word tiles: true = load from /api/input/tiles, or pass groups. Omit to hide the tiles mode. */
  tiles?: boolean | TileGroup[];
  /** Words ranked first among candidates (today's words, studied words). */
  boost?: string[];
  /** Shows which of these words the sentence uses (today's words). */
  targetWords?: TargetWord[];
  id?: string;
  /** Visible label for the confirmed field. */
  label?: ReactNode;
  placeholder?: string;
  multiline?: boolean;
  maxLength?: number;
  required?: boolean;
  disabled?: boolean;
  describedBy?: string;
  /** Pinyin/furigana for the confirmed text where the word list knows it. Default true. */
  showReading?: boolean;
  /** sv/en meanings on candidates, from the word tiles. Default: on when tiles are offered (never in recall
   *  exercises, where a meaning would give the answer away). */
  meanings?: boolean;
}

const MODES: Record<string, InputMode[]> = { zh: ['pinyin', 'hanzi', 'tiles'], ja: ['romaji', 'kana', 'tiles'] };
const MODE_LABEL: Record<InputMode, Key> = { pinyin: 'modePinyin', hanzi: 'modeHanzi', romaji: 'modeRomaji', kana: 'modeKana', tiles: 'modeTiles', plain: 'modeTiles' };
const MODE_HELP: Record<InputMode, Key | null> = { pinyin: 'modeHelpPinyin', hanzi: 'modeHelpHanzi', romaji: 'modeHelpRomaji', kana: 'modeHelpKana', tiles: 'modeHelpTiles', plain: null };
const HAN = /\p{Script=Han}/u;
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const fill = (s: string, vars: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');

function storedMode(lang: string, allowed: InputMode[]): InputMode {
  try {
    const m = localStorage.getItem(`ordlek:input-mode:${lang}`) as InputMode | null;
    if (m && allowed.includes(m)) return m;
  } catch { /* private mode */ }
  return allowed[0];
}
function storedFlag(key: string) {
  try { return localStorage.getItem(key) === '1'; } catch { return false; }
}
function saveFlag(key: string, v: boolean | string) {
  try { localStorage.setItem(key, typeof v === 'string' ? v : v ? '1' : '0'); } catch { /* ignore */ }
}

/** Height of the on-screen keyboard (visual viewport shrinks, layout viewport doesn't). */
function useKeyboardInset() {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => setInset(Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)));
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, []);
  return inset;
}

type Cand = { text: string; sub: string; meaning: string | null; label: string; key: string; tier: CandTier; pick: () => void };
type TilesState = { status: 'idle' | 'loading' | 'error'; groups: null } | { status: 'ready'; groups: TileGroup[] };
interface ZhRev { py: string; score: number; key: string; tones: number[] }

export function TargetTextInput(props: TargetTextInputProps) {
  const { lang, value, onChange, onSubmit, onPendingChange, tiles, boost, targetWords, label, placeholder, multiline = true, maxLength, required, disabled, describedBy, showReading = true } = props;
  const { t } = useT();
  const [aidsOn] = useReadingAids();
  const baseId = props.id ?? `tti-${lang}`;
  const allowed = useMemo(() => (MODES[lang] ?? ['plain']).filter((m) => m !== 'tiles' || tiles), [lang, tiles]);
  const [mode, setModeState] = useState<InputMode>(() => storedMode(lang, allowed));
  useEffect(() => {
    if (!allowed.includes(mode)) setModeState(storedMode(lang, allowed));
  }, [allowed, lang, mode]);
  const assisted = mode === 'pinyin' || mode === 'romaji';
  const cjkLang = lang === 'zh' || lang === 'ja';

  // Confirmed field, native IME handling
  const fieldRef = useRef<HTMLTextAreaElement & HTMLInputElement>(null);
  const bufRef = useRef<HTMLInputElement>(null);
  const candsRef = useRef<HTMLUListElement>(null);
  const valueRef = useRef(value);
  valueRef.current = value;
  const composingRef = useRef(false);
  const [composing, setComposing] = useState(false);
  const [draft, setDraft] = useState(value);
  const sel = useRef<{ start: number; end: number } | null>(null);
  const [selRange, setSelRange] = useState<{ start: number; end: number } | null>(null);
  const caretAfter = useRef<number | null>(null);

  // Built-in conversion
  const [buffer, setBuffer] = useState('');
  const [trad, setTrad] = useState(() => storedFlag('ordlek:input-trad'));
  const [kata, setKata] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const readings = useRef(new Map<string, string>()); // picked word → pinyin / kana reading
  const [zhState, retryZh] = useImeDict<ZhDict>('zh', lang === 'zh' && (mode === 'pinyin' || buffer !== ''));
  const [jaState, retryJa] = useImeDict<JaDict>('ja', lang === 'ja' && (mode === 'romaji' || buffer !== ''));
  const dictState = lang === 'zh' ? zhState : jaState;
  const boostSet = useMemo(() => new Set(boost ?? []), [boost]);
  const inset = useKeyboardInset();
  const [bufFocused, setBufFocused] = useState(false);

  const pending = composing || buffer.trim() !== '';
  useEffect(() => onPendingChange?.(pending), [pending, onPendingChange]);

  useEffect(() => {
    if (caretAfter.current == null) return;
    const el = fieldRef.current;
    const pos = caretAfter.current;
    caretAfter.current = null;
    if (el) try { el.setSelectionRange(pos, pos); } catch { /* not focusable yet */ }
  }, [value]);

  // Word tiles: today's and studied words with their readings and (when allowed) meanings. Loaded once, shared by
  // the tiles mode, the meanings on candidates and the readings of today's words.
  const meaningsOn = props.meanings ?? Boolean(tiles);
  const wantTiles = Boolean(tiles) && cjkLang && (mode === 'tiles' || assisted || (targetWords?.length ?? 0) > 0);
  const [tileState, setTileState] = useState<TilesState>(() => (Array.isArray(tiles) ? { status: 'ready', groups: tiles } : { status: 'idle', groups: null }));
  const [tileAttempt, setTileAttempt] = useState(0);
  useEffect(() => {
    if (Array.isArray(tiles)) return setTileState({ status: 'ready', groups: tiles });
    if (!wantTiles || tileState.status === 'ready') return;
    let live = true;
    setTileState({ status: 'loading', groups: null });
    api<{ groups: TileGroup[] }>(`/input/tiles?lang=${encodeURIComponent(lang)}`).then(
      (r) => live && setTileState({ status: 'ready', groups: r.groups }),
      () => live && setTileState({ status: 'error', groups: null }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tiles, lang, wantTiles, tileAttempt]);
  const tileInfo = useMemo(() => {
    const m = new Map<string, { meaning: string | null; reading: string | null }>();
    for (const g of tileState.groups ?? []) for (const x of g.tiles) for (const k of x.traditional ? [x.text, x.traditional] : [x.text]) {
      const prev = m.get(k);
      if (!prev || (!prev.meaning && x.meaning)) m.set(k, { meaning: x.meaning, reading: x.reading });
    }
    return m;
  }, [tileState]);
  const meaningOf = (text: string) => (meaningsOn ? tileInfo.get(text)?.meaning ?? null : null);

  function setMode(m: InputMode, focus = true) {
    setModeState(m);
    saveFlag(`ordlek:input-mode:${lang}`, m);
    setShowAll(false);
    if (focus) requestAnimationFrame(() => (m === 'pinyin' || m === 'romaji' ? bufRef.current : m === 'tiles' ? null : fieldRef.current)?.focus());
  }

  /** Inserts confirmed text at the remembered cursor position of the confirmed field (replacing a selection). */
  function insert(text: string) {
    const cur = valueRef.current;
    const s = sel.current ?? { start: cur.length, end: cur.length };
    const start = Math.min(s.start, cur.length);
    const end = Math.min(Math.max(s.end, start), cur.length);
    const next = cur.slice(0, start) + text + cur.slice(end);
    if (maxLength && next.length > maxLength) return false;
    sel.current = { start: start + text.length, end: start + text.length };
    setSelRange(null);
    caretAfter.current = start + text.length;
    valueRef.current = next;
    onChange(next);
    return true;
  }
  function deleteBeforeCursor() {
    const cur = valueRef.current;
    const s = sel.current ?? { start: cur.length, end: cur.length };
    setSelRange(null);
    if (s.end > s.start) {
      sel.current = { start: s.start, end: s.start };
      caretAfter.current = s.start;
      onChange(cur.slice(0, s.start) + cur.slice(s.end));
      return;
    }
    const before = Array.from(cur.slice(0, s.start));
    if (!before.length) return;
    const removed = before.pop()!;
    const pos = s.start - removed.length;
    sel.current = { start: pos, end: pos };
    caretAfter.current = pos;
    onChange(before.join('') + cur.slice(s.start));
  }
  const rememberSel = (el: HTMLTextAreaElement | HTMLInputElement) => {
    const r = { start: el.selectionStart ?? el.value.length, end: el.selectionEnd ?? el.value.length };
    sel.current = r;
    const next = r.start === r.end ? null : r;
    setSelRange((p) => (p?.start === next?.start && p?.end === next?.end ? p : next));
  };

  // Candidates -------------------------------------------------------------------------------------------------
  const kana = lang === 'ja' ? romajiToKana(buffer, kata) : '';
  const zhList: ZhDisplayCandidate[] = useMemo(
    () => (lang === 'zh' && zhState.status === 'ready' && buffer.trim() ? zhDisplayCandidates(buffer, zhState.dict, { boost: boostSet }) : []),
    [lang, zhState, buffer, boostSet],
  );
  const jaList: JaDisplayCandidate[] = useMemo(
    () => (lang === 'ja' && jaState.status === 'ready' && kana ? jaDisplayCandidates(kana, jaCandidates(kana, jaState.dict, { boost: boostSet })) : []),
    [lang, jaState, kana, boostSet],
  );

  const cands: Cand[] = lang === 'zh'
    ? zhList.map((c, i) => {
        const text = trad && c.traditional ? c.traditional : c.text;
        const meaning = c.picks ? null : meaningOf(c.text);
        return {
          text, sub: c.pinyin, meaning, tier: c.tier, key: `${c.text}|${c.consumed}|${c.tier}|${i}`,
          label: meaning ? fill(t('candidateWithMeaning'), { text, reading: c.pinyin, meaning }) : `${text} ${c.pinyin}`,
          pick: () => {
            if (!insert(text)) return;
            if (c.picks) for (const p of c.picks) readings.current.set(trad ? p.traditional ?? p.text : p.text, p.pinyin);
            else readings.current.set(text, c.pinyin);
            setBuffer((b) => restAfter(b, c.consumed));
            setShowAll(false);
          },
        };
      })
    : jaList.map((c, i) => {
        const sub = c.kind === 'kanji' || c.kind === 'stem' ? c.reading : '';
        const meaning = c.kind === 'kanji' ? meaningOf(c.text) : null;
        return {
          text: c.text, sub, meaning, tier: c.tier, key: `${c.text}|${c.consumed}|${i}`,
          label: meaning ? fill(t('candidateWithMeaning'), { text: c.text, reading: c.reading || c.text, meaning }) : c.reading && c.reading !== c.text ? `${c.text} ${c.reading}` : c.text,
          pick: () => {
            if (!insert(c.text)) return;
            if (c.reading && c.reading !== c.text) readings.current.set(c.text, c.reading);
            setBuffer(romajiToKana(buffer, kata).slice(c.consumed));
            setShowAll(false);
          },
        };
      });
  const visible = showAll ? cands : cands.slice(0, FIRST_PAGE);

  function onBufferChange(v: string, isComposing: boolean) {
    if (!isComposing && lang === 'zh' && HAN.test(v) && !/[a-z]/i.test(v)) {
      // Characters from a native IME typed into the pinyin box: they are already confirmed text.
      insert(v.trim());
      setBuffer('');
      return;
    }
    setBuffer(v);
  }

  function focusCand(i: number) {
    const list = candsRef.current?.querySelectorAll<HTMLButtonElement>('[data-cand]');
    if (!list?.length) return;
    if (i < 0) return bufRef.current?.focus();
    list[Math.min(i, list.length - 1)]?.focus();
  }

  function onBufferKey(e: KeyboardEvent<HTMLInputElement>) {
    if (isImeComposing(e)) return;
    const hasBuf = buffer.trim() !== '';
    if (e.key === 'Enter') {
      e.preventDefault(); // never submits the surrounding form
      if (hasBuf && cands.length) cands[0].pick();
      else if (!hasBuf && !multiline) onSubmit?.();
      return;
    }
    if (e.key === 'Escape' && hasBuf) {
      e.preventDefault();
      setBuffer('');
      return;
    }
    if (e.key === 'Backspace' && !buffer) {
      e.preventDefault();
      deleteBeforeCursor();
      return;
    }
    if (e.key === 'ArrowDown' && hasBuf && cands.length) {
      e.preventDefault();
      focusCand(0);
      return;
    }
    if (e.key === ' ' && hasBuf && cands.length && !e.shiftKey) {
      e.preventDefault();
      cands[0].pick();
      return;
    }
    if (/^[1-9]$/.test(e.key) && hasBuf && !e.altKey && !e.ctrlKey && !e.metaKey) {
      const d = Number(e.key);
      // In pinyin, 1–5 straight after a complete syllable is a tone number.
      const tone = lang === 'zh' && d <= 5 && /[a-zü]$/i.test(buffer) && parsePinyin(buffer).stopAt == null;
      if (!tone) {
        e.preventDefault();
        visible[d - 1]?.pick();
      }
    }
  }

  /** Arrow keys move between suggestions; ↑ from the first (or Escape) returns to the pinyin/romaji box. */
  function onCandKey(e: KeyboardEvent<HTMLButtonElement>, i: number) {
    const next = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: visible.length - 1 }[e.key];
    if (next !== undefined) {
      e.preventDefault();
      focusCand(next);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      bufRef.current?.focus();
    } else if (/^[1-9]$/.test(e.key)) {
      e.preventDefault();
      visible[Number(e.key) - 1]?.pick();
      bufRef.current?.focus();
    }
  }

  // Native field ------------------------------------------------------------------------------------------------
  useEffect(() => {
    if (!composingRef.current) setDraft(value);
  }, [value]);
  const fieldProps = {
    id: baseId,
    ref: fieldRef,
    lang,
    value: composing ? draft : value,
    placeholder,
    maxLength,
    required,
    disabled,
    'aria-describedby': describedBy,
    className: `field ${multiline ? 'min-h-24' : ''} text-xl ${cjkLang ? 'cjk' : ''}`,
    onCompositionStart: (e: CompositionEvent<HTMLTextAreaElement & HTMLInputElement>) => {
      composingRef.current = true;
      setDraft(e.currentTarget.value);
      setComposing(true);
    },
    onCompositionEnd: (e: CompositionEvent<HTMLTextAreaElement & HTMLInputElement>) => {
      composingRef.current = false;
      setComposing(false);
      rememberSel(e.currentTarget);
      onChange(e.currentTarget.value);
    },
    onChange: (e: ChangeEvent<HTMLTextAreaElement & HTMLInputElement>) => {
      const v = e.target.value;
      if (composingRef.current || (e.nativeEvent as InputEvent).isComposing) {
        setDraft(v);
        return;
      }
      rememberSel(e.target);
      onChange(v);
    },
    onSelect: (e: SyntheticEvent<HTMLTextAreaElement & HTMLInputElement>) => rememberSel(e.currentTarget),
    onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement & HTMLInputElement>) => {
      if (isImeComposing(e)) return; // Enter picks an IME candidate, it never submits
      if (e.key === 'Enter' && !multiline) {
        e.preventDefault();
        if (!pending) onSubmit?.();
      }
    },
  };

  // Reading aid for the confirmed text --------------------------------------------------------------------------
  const zhDict = zhState.status === 'ready' ? zhState.dict : null;
  const jaDict = jaState.status === 'ready' ? jaState.dict : null;
  const zhReverse = useMemo(() => {
    if (!zhDict) return null;
    const m = new Map<string, ZhRev>();
    for (const [key, list] of zhDict) for (const e of list) for (const w of e.t ? [e.w, e.t] : [e.w]) {
      const prev = m.get(w);
      if (!prev || prev.score < e.score) m.set(w, { py: entryPinyin(e), score: e.score, key, tones: e.tones });
    }
    return m;
  }, [zhDict]);
  const jaReverse = useMemo(() => {
    if (!jaDict) return null;
    const m = new Map<string, Set<string>>();
    for (const list of jaDict.exact.values()) for (const e of list) (m.get(e.k) ?? m.set(e.k, new Set()).get(e.k)!).add(e.r);
    return m;
  }, [jaDict]);
  const pinyinLine = useMemo(() => (lang === 'zh' && zhReverse && HAN.test(value) ? zhPinyin(value, zhReverse, readings.current) : undefined), [lang, value, zhReverse]);
  const ruby = useMemo(() => (lang === 'ja' && jaReverse && HAN.test(value) ? jaRuby(value, jaReverse, readings.current) : undefined), [lang, value, jaReverse]);

  // Replacing a character that is already confirmed: select it, pick another with the same sound.
  const selText = selRange && !composing ? value.slice(selRange.start, selRange.end) : '';
  const swaps = useMemo(() => {
    if (!selText || Array.from(selText).length > MAX_WORD_SYLLABLES || !HAN.test(selText)) return null;
    if (lang === 'zh' && zhDict && zhReverse && Array.from(selText).every((c) => HAN.test(c))) {
      const picked = readings.current.get(selText);
      const syl = picked ? parsePinyin(picked).syllables : null;
      const key = syl?.length ? syl.map((s) => s.s).join(' ') : zhReverse.get(selText)?.key;
      if (!key) return null;
      const tones = syl?.length ? syl.map((s) => s.tone ?? 5) : zhReverse.get(selText)!.tones;
      const fit = (e: ZhEntry) => e.tones.filter((x, i) => x === tones[i]).length;
      const list = (zhDict.get(key) ?? []).filter((e) => e.w !== selText && e.t !== selText)
        .sort((a, b) => fit(b) - fit(a) || b.score - a.score).slice(0, 12);
      return list.map((e) => ({ text: trad && e.t ? e.t : e.w, sub: entryPinyin(e), meaning: meaningOf(e.w) }));
    }
    if (lang === 'ja' && jaDict && jaReverse) {
      const rs = readings.current.get(selText) ? [readings.current.get(selText)!] : [...(jaReverse.get(selText) ?? [])];
      if (!rs.length) return null;
      const out: { text: string; sub: string; meaning: string | null }[] = [];
      for (const r of rs) {
        for (const e of [...(jaDict.exact.get(r) ?? [])].sort((a, b) => b.score - a.score))
          if (e.k !== selText && !out.some((o) => o.text === e.k)) out.push({ text: e.k, sub: r, meaning: meaningOf(e.k) });
        if (!out.some((o) => o.text === r)) out.push({ text: r, sub: '', meaning: null });
      }
      return out.slice(0, 12);
    }
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selText, lang, zhDict, zhReverse, jaDict, jaReverse, trad, tileInfo]);
  function swap(text: string, sub: string) {
    if (!insert(text)) return;
    if (sub) readings.current.set(text, sub);
    fieldRef.current?.focus();
  }

  const used = (targetWords ?? []).map((w) => ({
    w,
    on: [w.lemma, w.traditional, ...(w.forms ?? [])].some((f) => f && value.includes(f)),
    reading: w.reading ?? tileInfo.get(w.lemma)?.reading ?? (lang === 'zh' ? zhReverse?.get(w.lemma)?.py : null) ?? null,
  }));
  const modeName = (m: InputMode) => t(MODE_LABEL[m]);
  const help = MODE_HELP[mode];
  const stickyStyle = assisted && bufFocused && inset > 0 ? { position: 'sticky' as const, bottom: inset + 8, zIndex: 50 } : undefined;
  const accents = mode === 'plain' ? specialCharsFor(lang) : [];
  const keepFocus = (e: { preventDefault: () => void }) => e.preventDefault(); // keep the phone keyboard open

  return (
    <div className="space-y-3">
      {allowed.length > 1 && (
        <fieldset>
          <legend className="sr-only">{t('inputMode')}</legend>
          <div className="flex flex-wrap gap-2">
            {allowed.map((m) => (
              <label key={m} className={`inline-flex min-h-11 cursor-pointer items-center rounded-full px-4 text-sm font-bold ring-2 transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-3 ${mode === m ? 'bg-ink text-paper ring-ink' : 'bg-white/70 ring-line hover:ring-ink'}`}>
                <input type="radio" className="sr-only" name={`${baseId}-mode`} value={m} checked={mode === m} onChange={() => setMode(m)} disabled={disabled} />
                {modeName(m)}
              </label>
            ))}
          </div>
          {help && <p className="mt-1.5 text-sm text-ink-soft">{t(help)}</p>}
        </fieldset>
      )}

      <div>
        {label && <label className="label" htmlFor={baseId}>{label}</label>}
        {multiline ? <textarea {...fieldProps} /> : <input {...fieldProps} type="text" />}
        {accents.length > 0 && <AccentBar lang={lang} disabled={disabled} className="mt-2" onInsert={(ch) => { const el = fieldRef.current; if (el && document.activeElement === el) rememberSel(el); insert(ch); el?.focus(); }} />}
        {swaps && (
          <div className="mt-2 rounded-2xl bg-white/70 p-2.5 ring-1 ring-line" role="group" aria-labelledby={`${baseId}-swap`}>
            <p id={`${baseId}-swap`} className="mb-1.5 text-sm font-semibold">{fill(t('replaceLabel'), { text: selText })}</p>
            {swaps.length === 0 ? <p className="text-sm text-ink-soft">{t('replaceNone')}</p> : (
              <ul className="flex flex-wrap gap-1.5">
                {swaps.map((c) => (
                  <li key={c.text}>
                    <button type="button" lang={lang} onPointerDown={keepFocus} onClick={() => swap(c.text, c.sub)}
                      aria-label={c.meaning ? fill(t('candidateWithMeaning'), { text: c.text, reading: c.sub, meaning: c.meaning }) : `${c.text} ${c.sub}`}
                      className="flex min-h-11 min-w-11 flex-col items-center justify-center rounded-xl bg-white px-2.5 py-1 ring-1 ring-line hover:ring-ink">
                      <span className="cjk text-xl font-semibold leading-tight">{c.text}</span>
                      {c.sub && <span aria-hidden className="text-[0.7rem] leading-tight text-ink-soft">{c.sub}</span>}
                      {c.meaning && <span aria-hidden className="max-w-[7rem] truncate text-[0.7rem] leading-tight text-ink-soft">{c.meaning}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {showReading && cjkLang && (pinyinLine || ruby) && (
          <div className="mt-2 flex flex-wrap items-start justify-between gap-x-4 gap-y-1 rounded-2xl bg-white/50 px-4 py-2">
            <ReadingText text={value} lang={lang} pinyin={pinyinLine} ruby={ruby} className="min-w-0 text-lg [overflow-wrap:anywhere]" />
            <ReadingToggle lang={lang} />
          </div>
        )}
      </div>

      {assisted && (
        <div className="rounded-2xl bg-paper-deep/70 p-3 ring-1 ring-line" style={stickyStyle}>
          <label className="label text-sm" htmlFor={`${baseId}-buf`}>{t(lang === 'zh' ? 'bufferLabelZh' : 'bufferLabelJa')}</label>
          <div className="flex gap-2">
            <input
              id={`${baseId}-buf`} ref={bufRef} type="text" lang={lang === 'zh' ? 'zh-Latn-pinyin' : 'ja-Latn'}
              className="field min-w-0 flex-1 border-dashed font-mono text-lg"
              value={buffer} placeholder={t(lang === 'zh' ? 'bufferPlaceholderZh' : 'bufferPlaceholderJa')}
              autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} enterKeyHint="done" disabled={disabled}
              aria-describedby={`${baseId}-hint`} aria-controls={`${baseId}-cands`}
              onChange={(e) => onBufferChange(e.target.value, (e.nativeEvent as InputEvent).isComposing)}
              onCompositionEnd={(e) => onBufferChange(e.currentTarget.value, false)}
              onKeyDown={onBufferKey}
              onFocus={() => setBufFocused(true)}
              onBlur={() => setBufFocused(false)}
            />
            {buffer && <button type="button" className="btn-ghost min-h-11 shrink-0 px-3 text-sm" onClick={() => (setBuffer(''), bufRef.current?.focus())}>{t('clearBuffer')}</button>}
          </div>

          {lang === 'ja' && buffer && (
            <p className="mt-2 text-sm">
              <span className="font-semibold">{t('kanaStep')}: </span>
              <span lang="ja" className="cjk text-lg">{kana.slice(0, kana.length - pendingRomaji(kana).length)}</span>
              <span className="font-mono text-ink-soft underline decoration-dotted">{pendingRomaji(kana)}</span>
              <span className="ml-2 text-ink-soft">({t('unconfirmed')})</span>
            </p>
          )}
          {lang === 'zh' && buffer && <p className="mt-1 text-sm text-ink-soft">{t('unconfirmed')}</p>}

          <div id={`${baseId}-cands`} aria-live="polite" className="mt-2">
            {dictState.status === 'loading' && <p className="text-sm">{t('loadingDict')}</p>}
            {dictState.status === 'error' && (
              <p className="text-sm text-bad">{t('dictFailed')} <button type="button" className="btn-quiet min-h-11" onClick={lang === 'zh' ? retryZh : retryJa}>{t('retry')}</button></p>
            )}
            {dictState.status === 'ready' && buffer.trim() !== '' && (
              cands.length === 0 ? <p className="text-sm">{t('noCandidates')}</p> : (
                <>
                  <p className="sr-only">{t('candidatesLabel')}</p>
                  <ul ref={candsRef} className={`flex flex-wrap gap-1.5 ${showAll ? 'max-h-72 overflow-y-auto p-0.5' : ''}`}>
                    {visible.map((c, i) => {
                      const phrase = c.tier === 'phrase' && lang === 'zh';
                      return (
                        <li key={c.key} className={phrase ? 'w-full' : 'min-w-0'}>
                          <button
                            type="button" lang={lang} data-cand
                            className={phrase
                              ? 'flex min-h-12 w-full flex-wrap items-center gap-x-3 gap-y-0.5 rounded-xl bg-accent px-3 py-1.5 text-left text-accent-ink ring-2 ring-ink hover:brightness-105'
                              : 'flex min-h-11 min-w-11 max-w-full flex-col items-center justify-center rounded-xl bg-white px-2.5 py-1 ring-1 ring-line hover:ring-ink focus-visible:ring-2 focus-visible:ring-ink'}
                            aria-label={`${i < 9 ? `${i + 1}. ` : ''}${phrase ? `${t('phraseSuggestion')}: ` : ''}${c.label}`}
                            onPointerDown={keepFocus}
                            onClick={() => (c.pick(), bufRef.current?.focus())}
                            onKeyDown={(e) => onCandKey(e, i)}
                          >
                            {phrase ? (
                              <>
                                <span aria-hidden className="text-xs font-bold uppercase tracking-wide">{i < 9 && `${i + 1} · `}{t('phraseSuggestion')}</span>
                                <span className="cjk text-2xl font-bold leading-tight">{c.text}</span>
                                <span aria-hidden className="text-sm">{c.sub}</span>
                              </>
                            ) : (
                              <>
                                <span className="flex items-baseline gap-1">
                                  {i < 9 && <span aria-hidden className="text-[0.7rem] font-semibold text-ink-soft">{i + 1}</span>}
                                  <span className="cjk text-xl font-semibold leading-tight">{c.text}</span>
                                </span>
                                {c.sub && <span aria-hidden className="text-[0.7rem] leading-tight text-ink-soft">{c.sub}</span>}
                                {c.meaning && <span aria-hidden className="max-w-[7rem] truncate text-[0.7rem] leading-tight text-ink-soft">{c.meaning}</span>}
                              </>
                            )}
                          </button>
                        </li>
                      );
                    })}
                    {cands.length > FIRST_PAGE && (
                      <li><button type="button" className="btn-quiet min-h-11 text-sm" onPointerDown={keepFocus} onClick={() => setShowAll(!showAll)} aria-expanded={showAll}>{showAll ? t('fewerCandidates') : `${t('moreCandidates')} (${cands.length - FIRST_PAGE})`}</button></li>
                    )}
                  </ul>
                </>
              )
            )}
          </div>

          <details className="group mt-2 text-sm">
            <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-full font-semibold text-ink-soft hover:text-ink [&::-webkit-details-marker]:hidden">
              <span aria-hidden className="inline-block transition-transform group-open:rotate-90">›</span>
              {t('tipsAndSettings')}
            </summary>
            <div className="mt-1 space-y-2 rounded-xl bg-white/60 p-3">
              <p id={`${baseId}-hint`}>{t(lang === 'zh' ? 'candidatesHintZh' : 'candidatesHintJa')}</p>
              <p>{t(lang === 'zh' ? 'toneTipZh' : 'kanaTipJa')}</p>
              {lang === 'zh' && <p>{t('phraseHelp')}</p>}
              <p>{t('replaceTip')}</p>
              {lang === 'zh' ? (
                <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 font-semibold">
                  <input type="checkbox" checked={trad} onChange={(e) => (setTrad(e.target.checked), saveFlag('ordlek:input-trad', e.target.checked))} className="h-5 w-5 accent-[var(--color-ink)]" />
                  {t('traditionalChars')}
                </label>
              ) : (
                <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 font-semibold">
                  <input type="checkbox" checked={kata} onChange={(e) => setKata(e.target.checked)} className="h-5 w-5 accent-[var(--color-ink)]" />
                  {t('katakanaToggle')}
                </label>
              )}
              {showReading && !(pinyinLine || ruby) && <div><ReadingToggle lang={lang} /></div>}
              <p className="text-xs text-ink-soft">{t('inputSources')}</p>
            </div>
          </details>
        </div>
      )}

      {!assisted && buffer.trim() !== '' && (
        <p role="status" className="rounded-2xl bg-bad/10 p-3 text-sm">
          {fill(t('pendingElsewhere'), { text: buffer, mode: modeName(lang === 'zh' ? 'pinyin' : 'romaji') })}{' '}
          <button type="button" className="btn-quiet min-h-11" onClick={() => setBuffer('')}>{t('clearBuffer')}</button>
        </p>
      )}

      {mode === 'tiles' && tiles && (
        <TilesPanel lang={lang} value={value} onChange={onChange} state={tileState} onRetry={() => setTileAttempt((n) => n + 1)} known={zhReverse} aidsOn={aidsOn} />
      )}

      {used.length > 0 && (
        <div className="text-sm">
          <p className="font-semibold">{t('usedWords')}</p>
          <ul className="mt-1 flex flex-wrap gap-2">
            {used.map(({ w, on, reading }) => (
              <li key={w.lemma}>
                <button type="button" disabled={disabled} onPointerDown={keepFocus} onClick={() => { insert(w.lemma); if (mode !== 'tiles') fieldRef.current?.focus(); }}
                  aria-label={`${fill(t('useTodayWord'), { text: w.lemma })}${reading && aidsOn ? ` (${reading})` : ''}, ${on ? t('wordUsed') : t('wordNotUsed')}`}
                  className={`chip min-h-11 gap-2 text-left hover:ring-ink ${on ? 'bg-good/15 ring-good' : 'bg-white/70'}`}>
                  <span className="flex flex-col leading-tight">
                    <span lang={lang} className="cjk font-semibold">{w.lemma}</span>
                    {aidsOn && reading && reading !== w.lemma && <span lang={lang === 'zh' ? 'zh-Latn-pinyin' : 'ja'} className="text-[0.7rem] text-ink-soft">{reading}</span>}
                  </span>
                  <span className="text-ink-soft">{on ? t('wordUsed') : t('wordNotUsed')}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Pinyin for Chinese text: words the user picked keep the reading they picked, the rest is the most common one. */
function zhPinyin(text: string, rev: Map<string, { py: string }>, picked: Map<string, string>): string {
  const ch = Array.from(text);
  const out: string[] = [];
  for (let i = 0; i < ch.length; ) {
    let hit: { len: number; py: string } | null = null;
    for (let len = Math.min(MAX_WORD_SYLLABLES, ch.length - i); len >= 1; len--) {
      const w = ch.slice(i, i + len).join('');
      const py = picked.get(w) ?? rev.get(w)?.py;
      if (py && HAN.test(w)) { hit = { len, py }; break; }
    }
    if (hit) {
      out.push(hit.py.replace(/ /g, ''));
      i += hit.len;
    } else {
      const c = ch[i++];
      if (/\s/.test(c)) continue;
      if (out.length && !HAN.test(c) && !CJK.test(c)) out[out.length - 1] += c.replace(/[，。？！：；]/g, (p) => ({ '，': ',', '。': '.', '？': '?', '！': '!', '：': ':', '；': ';' })[p]!);
      else out.push(c);
    }
  }
  return out.join(' ');
}

/** Furigana for Japanese text. Only readings that are certain: picked by the user, or the word's only reading. */
function jaRuby(text: string, rev: Map<string, Set<string>>, picked: Map<string, string>): [string, string | null][] {
  const ch = Array.from(text);
  const out: [string, string | null][] = [];
  for (let i = 0; i < ch.length; ) {
    let hit: { len: number; r: string } | null = null;
    for (let len = Math.min(8, ch.length - i); len >= 1; len--) {
      const w = ch.slice(i, i + len).join('');
      if (!HAN.test(w)) continue;
      const set = rev.get(w);
      const r = picked.get(w) ?? (set && set.size === 1 ? [...set][0] : undefined);
      if (r) { hit = { len, r }; break; }
    }
    if (hit) {
      out.push([ch.slice(i, i + hit.len).join(''), hit.r]);
      i += hit.len;
    } else {
      const last = out[out.length - 1];
      if (last && last[1] === null) last[0] += ch[i];
      else out.push([ch[i], null]);
      i++;
    }
  }
  return out;
}

// Word tiles --------------------------------------------------------------------------------------------------------

function segment(lang: string, text: string, known: (w: string) => boolean): string[] {
  if (!text) return [];
  if (!joinsWithoutSpaces(lang)) return text.match(/[^\s.,?!;:]+|[.,?!;:]/g) ?? [];
  const ch = Array.from(text.replace(/\s+/g, ''));
  const out: string[] = [];
  for (let i = 0; i < ch.length; ) {
    let len = Math.min(6, ch.length - i);
    for (; len > 1; len--) if (known(ch.slice(i, i + len).join(''))) break;
    out.push(ch.slice(i, i + len).join(''));
    i += len;
  }
  return out;
}

function TilesPanel({ lang, value, onChange, state, onRetry, known, aidsOn }: {
  lang: string; value: string; onChange: (v: string) => void; state: TilesState; onRetry: () => void; known: Map<string, unknown> | null;
  /** Pronunciation help on: pinyin/kana beside each tile. */
  aidsOn: boolean;
}) {
  const { t } = useT();
  const groups = state.groups;
  const failed = state.status === 'error';
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const tileTexts = useMemo(() => new Set((groups ?? []).flatMap((g) => g.tiles.map((x) => x.text))), [groups]);
  const pieces = useMemo(() => segment(lang, value, (w) => tileTexts.has(w) || Boolean(known?.has(w))), [lang, value, tileTexts, known]);
  const commit = (next: string[]) => onChange(joinTiles(lang, next));

  function add(text: string) {
    const at = selected == null ? pieces.length : selected + 1;
    commit([...pieces.slice(0, at), text, ...pieces.slice(at)]);
    if (selected != null) setSelected(at);
  }
  function move(dir: -1 | 1) {
    if (selected == null) return;
    const to = selected + dir;
    if (to < 0 || to >= pieces.length) return;
    const next = [...pieces];
    [next[selected], next[to]] = [next[to], next[selected]];
    commit(next);
    setSelected(to);
  }
  function remove() {
    if (selected == null) return;
    commit(pieces.filter((_, i) => i !== selected));
    setSelected(pieces.length > 1 ? Math.max(0, selected - 1) : null);
  }

  const needle = q.trim().toLowerCase();
  const match = (x: Tile) => !needle || [x.text, x.reading, x.traditional, x.meaning].some((f) => f?.toLowerCase().includes(needle));
  const sel = selected != null && selected < pieces.length ? pieces[selected] : null;
  const cjk = lang === 'zh' || lang === 'ja' ? 'cjk' : '';

  return (
    <div className="space-y-3 rounded-2xl bg-white/50 p-3 ring-1 ring-line">
      <div>
        <p className="label text-sm" id={`tiles-strip-${lang}`}>{t('sentenceTiles')}</p>
        {pieces.length === 0 ? <p className="text-sm text-ink-soft">{t('sentenceTilesEmpty')}</p> : (
          <ol aria-labelledby={`tiles-strip-${lang}`} className="flex flex-wrap gap-1.5">
            {pieces.map((p, i) => (
              <li key={`${i}-${p}`}>
                <button type="button" lang={lang} aria-pressed={selected === i} onClick={() => setSelected(selected === i ? null : i)}
                  className={`min-h-11 min-w-11 rounded-xl px-3 text-lg font-semibold ring-2 ${cjk} ${selected === i ? 'bg-ink text-accent ring-ink' : 'bg-accent/40 ring-ink/30 hover:ring-ink'}`}>
                  {p}
                </button>
              </li>
            ))}
          </ol>
        )}
        {sel != null && (
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="btn-ghost min-h-11 px-3 py-1 text-sm" disabled={selected === 0} onClick={() => move(-1)}>← {fill(t('tileMoveLeft'), { text: sel })}</button>
            <button type="button" className="btn-ghost min-h-11 px-3 py-1 text-sm" disabled={selected === pieces.length - 1} onClick={() => move(1)}>{fill(t('tileMoveRight'), { text: sel })} →</button>
            <button type="button" className="btn-ghost min-h-11 px-3 py-1 text-sm" onClick={remove}>{fill(t('tileRemove'), { text: sel })}</button>
          </div>
        )}
      </div>

      <div>
        <label className="label text-sm" htmlFor={`tiles-search-${lang}`}>{t('tilesSearch')}</label>
        <input id={`tiles-search-${lang}`} type="search" className="field py-2 text-base" value={q} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (!isImeComposing(e) && e.key === 'Enter') e.preventDefault(); }} autoComplete="off" />
      </div>

      {failed && <p className="text-sm text-bad">{t('tilesLoadFailed')} <button type="button" className="btn-quiet min-h-11" onClick={onRetry}>{t('retry')}</button></p>}
      {!groups && !failed && <p className="text-sm">{t('loading')}</p>}
      {groups && (() => {
        const shown = groups.map((g) => ({ g, list: g.tiles.filter(match) })).filter((x) => x.list.length);
        if (!shown.length) return <p className="text-sm">{t('tilesEmpty')}</p>;
        return shown.map(({ g, list }) => {
          const open = expanded.has(g.key) || needle !== '';
          const cut = open ? list : list.slice(0, 18);
          return (
            <section key={g.key} aria-labelledby={`tg-${lang}-${g.key}`}>
              <h3 id={`tg-${lang}-${g.key}`} className="mb-1 text-sm font-bold">{t(`tileGroup_${g.key}` as Key)}</h3>
              <ul className="flex flex-wrap gap-1.5">
                {cut.map((x, i) => (
                  <li key={`${x.id ?? x.text}-${i}`}>
                    {(() => {
                      const reading = aidsOn && x.reading && x.reading !== x.text ? x.reading : null;
                      return (
                        <button type="button" onClick={() => add(x.text)} aria-label={fill(t('tileAdd'), { text: x.text }) + (reading ? ` (${reading})` : '') + (x.meaning ? `: ${x.meaning}` : '')}
                          className="flex min-h-11 min-w-11 flex-col items-start justify-center rounded-xl bg-white px-3 py-1 text-left ring-1 ring-line hover:ring-ink">
                          <span className="flex items-baseline gap-1.5">
                            <span lang={lang} className={`text-lg font-semibold leading-tight ${cjk}`}>{x.text}</span>
                            {reading && <span lang={lang === 'zh' ? 'zh-Latn-pinyin' : 'ja'} className="text-xs leading-tight text-ink-soft">{reading}</span>}
                          </span>
                          {x.meaning && <span className="max-w-[11rem] truncate text-[0.7rem] leading-tight text-ink-soft">{x.meaning}</span>}
                        </button>
                      );
                    })()}
                  </li>
                ))}
                {list.length > cut.length && (
                  <li><button type="button" className="btn-quiet min-h-11 text-sm" onClick={() => setExpanded(new Set([...expanded, g.key]))}>{t('moreCandidates')} ({list.length - cut.length})</button></li>
                )}
              </ul>
            </section>
          );
        });
      })()}
    </div>
  );
}

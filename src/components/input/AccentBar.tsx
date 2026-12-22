// Compact, optional row of accented letters for Latin-script languages (es, it, fr, sv), taken from
// LANGUAGES[lang].specialChars. A tap inserts at the cursor of the field and keeps the field focused (and the
// phone keyboard open). Reusable outside TargetTextInput: pair it with useInsertAtCursor for any input/textarea.
import { useState, type RefObject } from 'react';
import { useT } from '../../lib/i18n';
import { LANGUAGES, isLang } from '../../../shared/languages';

export function specialCharsFor(lang: string): string[] {
  return (isLang(lang) && LANGUAGES[lang].specialChars) || [];
}

const OPEN_KEY = 'ordlek:accent-bar';
function storedOpen() {
  try { return localStorage.getItem(OPEN_KEY) !== '0'; } catch { return true; }
}
const fill = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? '');

/** Inserts text at the field's cursor (replacing a selection) and puts the caret after it. */
export function useInsertAtCursor(ref: RefObject<HTMLInputElement | HTMLTextAreaElement | null>, value: string, onChange: (v: string) => void, maxLength?: number) {
  return (text: string) => {
    const el = ref.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? start;
    const next = value.slice(0, start) + text + value.slice(end);
    if (maxLength && next.length > maxLength) return;
    onChange(next);
    const pos = start + text.length;
    requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      try { el.setSelectionRange(pos, pos); } catch { /* not a text field */ }
    });
  };
}

export function AccentBar({ lang, onInsert, disabled, className = '' }: { lang: string; onInsert: (ch: string) => void; disabled?: boolean; className?: string }) {
  const { t } = useT();
  const chars = specialCharsFor(lang);
  const [open, setOpen] = useState(storedOpen);
  const [caps, setCaps] = useState(false);
  if (!chars.length) return null;
  const id = `accents-${lang}`;
  const toggle = () => {
    setOpen(!open);
    try { localStorage.setItem(OPEN_KEY, open ? '0' : '1'); } catch { /* private mode */ }
  };
  const shown = chars.map((c) => (caps ? c.toLocaleUpperCase(lang) : c));
  // Keep focus (and the on-screen keyboard) in the text field. Capitals work like Shift: one letter, then off.
  const keep = (e: { preventDefault: () => void }) => e.preventDefault();
  return (
    <div className={`flex items-center gap-1.5 ${className}`}>
      <button type="button" className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full px-3 text-sm font-semibold text-ink-soft ring-1 ring-line hover:ring-ink"
        aria-expanded={open} aria-controls={id} onPointerDown={keep} onClick={toggle}>
        <span aria-hidden lang={lang}>{chars.slice(0, 2).join('')}</span>
        {open ? t('accentHide') : t('accentShow')}
      </button>
      {open && (
        <div id={id} role="group" aria-label={t('accentBar')} className="scroll-fade -my-1 flex min-w-0 flex-1 gap-1.5 overflow-x-auto px-3 py-1">
          {shown.map((c) => (
            <button key={c} type="button" lang={lang} disabled={disabled}
              className="min-h-11 min-w-11 shrink-0 rounded-xl bg-white text-lg font-semibold ring-1 ring-line hover:ring-ink disabled:opacity-40"
              aria-label={fill(t('accentInsert'), { char: c })} onPointerDown={keep} onClick={() => (onInsert(c), setCaps(false))}>
              {c}
            </button>
          ))}
          <button type="button" aria-pressed={caps} disabled={disabled}
            className={`min-h-11 shrink-0 rounded-xl px-2.5 text-sm font-bold ring-1 ${caps ? 'bg-ink text-paper ring-ink' : 'bg-white ring-line hover:ring-ink'}`}
            onPointerDown={keep} onClick={() => setCaps(!caps)}>
            <span aria-hidden>⇧ </span>{t('accentCaps')}
          </button>
        </div>
      )}
    </div>
  );
}

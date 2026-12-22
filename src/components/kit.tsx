// The small shared parts of the interface: icons, sheets, list rows, disclosures, the word-class tag, switches.
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useT } from '../lib/i18n';

const PATHS = {
  close: 'M6 6l12 12M18 6 6 18', back: 'M15 5l-7 7 7 7', next: 'M9 5l7 7-7 7', down: 'M5 9l7 7 7-7', check: 'M5 13l4 4L19 7', plus: 'M12 5v14M5 12h14',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM16 16l4.500 4.500', dots: 'M5 12h.01M12 12h.01M19 12h.01',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3.500 2', pen: 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3', chat: 'M4 5h16v11H9l-5 4z', sun: 'M12 3v2M12 19v2M3 12h2M19 12h2M6 6l1.500 1.500M16.500 16.500 18 18M6 18l1.500-1.500M16.500 7.500 18 6M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  cards: 'M3 8h13a3 3 0 0 1 3 3v8H6a3 3 0 0 1-3-3zM7 8V5h13v3M8 13h7M8 16h4', people: 'M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm8 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM2 20c0-3 3-5 6-5s6 2 6 5M14 15.500c.600-.300 1.300-.500 2-.500 3 0 6 2 6 5',
  book: 'M4 5c3-1 5-1 8 1 3-2 5-2 8-1v14c-3-1-5-1-8 1-3-2-5-2-8-1zM12 6v14', bars: 'M4 20V10M10 20V4M16 20v-7M22 20H2', bell: 'M6 17V11a6 6 0 0 1 12 0v6l1.500 1.500h-15zM10 21h4M12 3v2',
  globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3.500 9h17M3.500 15h17M12 3c-5 5-5 13 0 18 5-5 5-13 0-18z', lock: 'M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3', phone: 'M7 2.500h10v19H7zM11 18.500h2', info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01',
  key: 'M8 15a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 11h9v4M17 11v3', sliders: 'M4 8h10M18 8h2M4 16h2M10 16h10M16 6v4M8 14v4', flag: 'M6 21V4h11l-2 4 2 4H6', folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  out: 'M10 4H5v16h5M14 8l4 4-4 4M18 12H9', eye: 'M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', smile: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8.500 14.500q3.500 3 7 0M9 10h.01M15 10h.01',
} as const;
export type IconName = keyof typeof PATHS;
export function Icon({ name, size = 22, className = '', weight = 2 }: { name: IconName; size?: number; className?: string; weight?: number }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={name === 'dots' ? 3 : weight} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`shrink-0 ${className}`}><path d={PATHS[name]} /></svg>;
}

/** A native modal <dialog>: focus moves in and back, Escape and the backdrop close it, the page behind is inert. */
export function Sheet({ open, onClose, title, children, full = false, footer }: { open: boolean; onClose: () => void; title?: ReactNode; children: ReactNode; full?: boolean; footer?: ReactNode }) {
  const { t } = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const prev = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    return () => { document.documentElement.style.overflow = prev; };
  }, [open]);
  if (!open) return null;
  return (
    <dialog ref={ref} className={`sheet ${full ? 'sheet-full' : ''}`} aria-labelledby={title ? id : undefined} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`flex flex-col ${full ? 'min-h-full' : ''}`}>
        <div className={`sticky top-0 z-10 flex items-center gap-2 px-4 pb-2 pt-[max(0.75rem,env(safe-area-inset-top))] ${full ? 'bg-white' : 'bg-paper'}`}>
          {full && <button type="button" className="btn-icon -ml-2" onClick={onClose} aria-label={t('back')}><Icon name="back" /></button>}
          <h2 id={id} className="h2 min-w-0 flex-1 truncate py-2">{title}</h2>
          {!full && <button type="button" className="btn-icon -mr-2" onClick={onClose} aria-label={t('close')}><Icon name="close" /></button>}
        </div>
        <div className="flex-1 px-4 pb-6">{children}</div>
        {footer && <div className="sticky bottom-0 bg-paper px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">{footer}</div>}
      </div>
    </dialog>
  );
}

/** Optional detail that stays closed until someone asks for it. */
export function Fold({ title, sub, children, open, className = '', id }: { title: ReactNode; sub?: ReactNode; children: ReactNode; open?: boolean; className?: string; id?: string }) {
  return (
    <details className={`group ${className}`} open={open} id={id}>
      <summary className="flex min-h-14 items-center justify-between gap-3 rounded-xl py-2">
        <span className="min-w-0"><span className="block font-semibold">{title}</span>{sub && <span className="meta block">{sub}</span>}</span>
        <Icon name="down" size={18} className="chev" />
      </summary>
      <div className="pb-4">{children}</div>
    </details>
  );
}

interface RowProps { icon?: IconName; lead?: ReactNode; title: ReactNode; sub?: ReactNode; end?: ReactNode; to?: string; onClick?: () => void; disabled?: boolean; danger?: boolean; className?: string; label?: string }
/** One line of a list: what it is, what is true about it now, and a chevron when it leads somewhere. */
export function Row({ icon, lead, title, sub, end, to, onClick, disabled, danger, className = '', label }: RowProps) {
  const body = (
    <>
      {lead ?? (icon && <span className="grid size-10 shrink-0 place-items-center rounded-full bg-paper"><Icon name={icon} size={20} /></span>)}
      <span className="min-w-0 flex-1">
        <span className={`block font-semibold leading-snug [overflow-wrap:anywhere] ${danger ? 'text-bad' : ''}`}>{title}</span>
        {sub && <span className="meta block [overflow-wrap:anywhere]">{sub}</span>}
      </span>
      {end}
      {(to || onClick) && !danger && <Icon name="next" size={18} className="text-ink-soft" />}
    </>
  );
  const cls = `flex min-h-16 w-full items-center gap-3 px-4 py-2.5 text-left transition-colors ${to || onClick ? 'hover:bg-ink/[0.035] active:bg-ink/[0.06]' : ''} disabled:opacity-50 ${className}`;
  return to ? <Link to={to} className={cls} aria-label={label}>{body}</Link> : onClick ? <button type="button" onClick={onClick} disabled={disabled} className={cls} aria-label={label}>{body}</button> : <div className={cls}>{body}</div>;
}
/** Rows on one white surface, split by hairlines. */
export function Rows({ children, className = '', label }: { children: ReactNode; className?: string; label?: string }) {
  return <ul aria-label={label} className={`surface divide-y divide-line overflow-hidden ${className}`}>{Array.isArray(children) ? children.flat().filter(Boolean).map((c, i) => <li key={i}>{c}</li>) : <li>{children}</li>}</ul>;
}

export function Switch({ on, label, help, onChange }: { on: boolean; label: string; help?: string; onChange: (v: boolean) => void }) {
  const id = useId();
  return (
    <div className="flex items-center gap-4 py-3">
      <div className="min-w-0 flex-1">
        <p id={id} className="font-semibold">{label}</p>
        {help && <p id={`${id}h`} className="meta">{help}</p>}
      </div>
      <button type="button" role="switch" aria-checked={on} aria-labelledby={id} aria-describedby={help ? `${id}h` : undefined} onClick={() => onChange(!on)}
        className="grid h-11 w-14 shrink-0 place-items-center">
        <span className={`relative block h-7 w-12 rounded-full transition-colors ${on ? 'bg-ink' : 'bg-ink/50'}`}>
          <span aria-hidden="true" className={`absolute top-1 size-5 rounded-full transition-[left] ${on ? 'left-6 bg-accent' : 'left-1 bg-white'}`} />
        </span>
      </button>
    </div>
  );
}

export function Meter({ value, max, label, className = '', tone = 'bg-ink' }: { value: number; max: number; label: string; className?: string; tone?: string }) {
  return (
    <div className={`h-2 overflow-hidden rounded-full bg-paper-deep ${className}`} role="progressbar" aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.min(value, max)} aria-label={label}>
      <div className={`h-full rounded-full transition-[width] duration-300 ${tone}`} style={{ width: `${Math.min(100, (value / Math.max(1, max)) * 100)}%` }} />
    </div>
  );
}

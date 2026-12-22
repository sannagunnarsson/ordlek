// "Så kommer du ihåg ordet": shared memory aids, the user's own mnemonic and private note, senses and favourite.
// Self-contained: fetches GET /api/lexicon/:id itself (shared per word through a small cache), so it can sit on a
// flashcard back, in word details and in the dictionary.
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { useT, POS_LABEL } from '../lib/i18n';
import { api, ApiError } from '../lib/api';

export interface MemoryAid {
  id: string; kind: 'visual' | 'components' | 'association' | 'grammar' | 'compare' | 'etymology'; verified: boolean;
  sv: string; en: string; parts: { part: string; sv: string; en: string }[];
  example: { text: string; reading?: string; sv?: string; en?: string } | null; source: string | null; saved: boolean;
}
export interface Sense {
  pos: string; en: string[]; sv?: string[]; examples?: number[]; reading?: string;
  exampleItems?: { text: string; reading?: string; translation?: Record<string, string> }[];
  note?: { en?: string; sv?: string };
}
export interface WordRef { id: string; lemma: string; reading: string | null; pos: string; gloss: string[]; seen: boolean; reason: string }
export interface RelationGroups {
  semantic: WordRef[]; synonyms: WordRef[]; antonyms: WordRef[]; confused: WordRef[];
  sharedChars: { char: string; words: WordRef[] }[]; sharedRoot: WordRef[];
}
export interface Lexicon {
  id: string; lang: string; lemma: string; reading: string | null; pos: string; level: string; levelSource: string; pending: boolean; favorite: boolean;
  /** the full word (lemma, reading, translations, examples, grammar); null while today's meaning is hidden */
  word: import('./play').Word | null; known: boolean; inDictionary: boolean;
  sources: { id: string; name: string; url: string; license: string }[];
  note: { note: string; mnemonic: string; updatedAt: string } | null;
  senses: Sense[] | null;
  /** always at least one sense (a single one built from word class + translations when nothing is curated) */
  displaySenses: Sense[]; nextReview: string | null; groups: RelationGroups;
  memoryAids: MemoryAid[]; savedAids: string[];
  srs: { direction: string; due: string; state: number; reps: number; lapses: number; lastReview: string | null; suspended: boolean }[];
  history: { at: string; source: 'daily' | 'practice' | 'flashcard'; kind: string; correct: boolean | null; grade?: number }[];
  mistakes: { at: string; source: 'daily' | 'practice'; answer: string; expected: string | null; exercise: string | null }[];
  related: WordRef[]; similar: WordRef[];
  personalExamples: { id: string; text: string; translation: string; day: string }[];
}

// ---- tiny per-word cache so several components on one page share a single request
const cache = new Map<string, { data: Lexicon | null; error: string | null; promise?: Promise<void> }>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
function load(id: string, force = false) {
  const cur = cache.get(id);
  if (cur?.promise || (cur && !force)) return;
  const entry = { data: cur?.data ?? null, error: null as string | null, promise: undefined as Promise<void> | undefined };
  entry.promise = api<Lexicon>(`/lexicon/${encodeURIComponent(id)}`)
    .then((d) => void (entry.data = d))
    .catch((e) => void (entry.error = (e as ApiError).code ?? 'server_error'))
    .finally(() => {
      entry.promise = undefined;
      cache.set(id, { ...entry });
      emit();
    });
  cache.set(id, entry);
}
/** Re-fetch a word's lexicon data everywhere it is shown (after saving a note, favourite, …). */
export function invalidateLexicon(id: string) {
  load(id, true);
}
export function useLexicon(id: string | null) {
  const snap = useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => (id ? cache.get(id) : undefined),
  );
  useEffect(() => {
    if (id) load(id);
  }, [id]);
  const patch = useCallback((p: Partial<Lexicon>) => {
    const cur = id ? cache.get(id) : undefined;
    if (id && cur?.data) (cache.set(id, { ...cur, data: { ...cur.data, ...p } }), emit());
  }, [id]);
  return { data: snap?.data ?? null, error: snap?.error ?? null, patch };
}

// ---------------------------------------------------------------------------------------------------------

const INVENTED = new Set(['visual', 'association']);

function AidItem({ aid, vocabId, onToggle }: { aid: MemoryAid; vocabId: string; onToggle: (saved: boolean) => void }) {
  const { t, lang } = useT();
  const [busy, setBusy] = useState(false);
  const toggle = async () => {
    setBusy(true);
    try {
      await api(`/lexicon/${encodeURIComponent(vocabId)}/aids/${encodeURIComponent(aid.id)}`, { method: aid.saved ? 'DELETE' : 'PUT', body: {} });
      onToggle(!aid.saved);
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="rounded-2xl bg-paper/70 p-3 ring-1 ring-line">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          {aid.kind === 'visual' && <p className="text-xs font-semibold text-ink-soft">{t('memoryKind_visual')}</p>}
          {aid.parts.length > 0 && (
            <ul className="my-1.5 flex flex-wrap gap-1.5" aria-label={t('memoryKind_components')}>
              {aid.parts.map((p, i) => (
                <li key={i} className="inline-flex items-baseline gap-1.5 rounded-full bg-white px-2.5 py-0.5 ring-1 ring-line">
                  <span className="cjk text-lg font-bold">{p.part}</span>
                  <span className="text-sm text-ink-soft">{lang === 'sv' ? p.sv : p.en}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="leading-snug">{lang === 'sv' ? aid.sv : aid.en}</p>
          {aid.example && (
            <p className="mt-1.5 text-sm">
              <span className="cjk font-semibold" lang="zh">{aid.example.text}</span>
              {aid.example.reading && <span className="ml-2 text-ink-soft">{aid.example.reading}</span>}
              {(lang === 'sv' ? aid.example.sv ?? aid.example.en : aid.example.en) && (
                <span className="block text-ink-soft">{lang === 'sv' ? aid.example.sv ?? aid.example.en : aid.example.en}</span>
              )}
            </p>
          )}
          {INVENTED.has(aid.kind) && <p className="mt-1.5 text-xs italic text-ink-soft">{t('memInventedLabel')}</p>}
          {aid.kind === 'components' && <p className="mt-1.5 text-xs text-ink-soft">{t('memPartsLabel')}</p>}
          {aid.kind === 'etymology' && aid.verified && (
            <p className="mt-1.5 text-xs text-ink-soft"><span className="font-semibold text-good">{t('memVerifiedLabel')}</span>{aid.source && <> <span className="cjk">{aid.source}</span></>}</p>
          )}
        </div>
        <button type="button" className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-sm font-semibold ring-1 ring-line hover:ring-ink aria-pressed:bg-accent aria-pressed:ring-ink disabled:opacity-60" aria-pressed={aid.saved} disabled={busy} onClick={toggle}>
          <svg viewBox="0 0 16 20" width="12" height="15" aria-hidden="true"><path d="M2 2h12v16l-6-4-6 4z" fill={aid.saved ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /></svg>
          {aid.saved ? t('memorySaved') : t('memorySave')}
        </button>
      </div>
    </li>
  );
}

/** The user's own mnemonic and private note, edited inline. */
export function PersonalNote({ vocabId, showMnemonic = true, startEditing = 0 }: { vocabId: string; showMnemonic?: boolean; /** bump to open the editor from outside (the dictionary's "Lägg till anteckning") */ startEditing?: number }) {
  const { t, err } = useT();
  const { data, patch } = useLexicon(vocabId);
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState('');
  const [mnemonic, setMnemonic] = useState('');
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [error, setError] = useState<string | null>(null);
  const uid = useId();
  const openedFor = useRef(0);
  useEffect(() => {
    if (startEditing && startEditing !== openedFor.current && data) {
      openedFor.current = startEditing;
      setNote(data.note?.note ?? '');
      setMnemonic(data.note?.mnemonic ?? '');
      setEditing(true);
    }
  }, [startEditing, data]);
  if (!data) return null;
  const start = () => (setNote(data.note?.note ?? ''), setMnemonic(data.note?.mnemonic ?? ''), setEditing(true), setStatus('idle'));
  const save = async () => {
    setStatus('saving');
    setError(null);
    try {
      const r = await api<{ note: Lexicon['note'] }>(`/lexicon/${encodeURIComponent(vocabId)}/note`, { method: 'PUT', body: { note, mnemonic } });
      patch({ note: r.note });
      setEditing(false);
      setStatus('saved');
    } catch (e) {
      setError((e as ApiError).code);
      setStatus('idle');
    }
  };
  const has = data.note && (data.note.note || data.note.mnemonic);
  const remove = async () => {
    setStatus('saving');
    try {
      await api(`/lexicon/${encodeURIComponent(vocabId)}/note`, { method: 'PUT', body: { note: '', mnemonic: '' } });
      patch({ note: null });
      setEditing(false);
      setStatus('idle');
    } catch (e) {
      setError((e as ApiError).code);
      setStatus('idle');
    }
  };
  return (
    <div className="rounded-2xl bg-white/70 p-3 ring-1 ring-line">
      {!editing ? (
        <>
          {has ? (
            <dl className="space-y-2">
              {showMnemonic && data.note!.mnemonic && (<div><dt className="text-xs font-semibold text-ink-soft">{t('memoryYours')}</dt><dd className="whitespace-pre-wrap">{data.note!.mnemonic}</dd></div>)}
              {data.note!.note && (<div><dt className="text-xs font-semibold text-ink-soft">{t('noteTitle')}</dt><dd className="whitespace-pre-wrap">{data.note!.note}</dd></div>)}
            </dl>
          ) : null}
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
            <button type="button" className="btn-quiet !px-0" onClick={start}>{has ? t('noteEdit') : t('noteAdd')}</button>
            {has && <button type="button" className="btn-quiet !px-0 text-bad" disabled={status === 'saving'} onClick={remove}>{t('memoryRemove')}</button>}
            <span className="text-xs text-ink-soft">{t('notePrivate')}</span>
            {status === 'saved' && <span role="status" className="text-xs font-semibold text-good">{t('noteSaved')}</span>}
          </div>
        </>
      ) : (
        <div className="space-y-3">
          {showMnemonic && (
            <div>
              <label className="label" htmlFor={`${uid}-m`}>{t('memoryYours')}</label>
              <textarea id={`${uid}-m`} className="field min-h-16" maxLength={1000} value={mnemonic} onChange={(e) => setMnemonic(e.target.value)} />
            </div>
          )}
          <div>
            <label className="label" htmlFor={`${uid}-n`}>{t('noteTitle')}</label>
            <textarea id={`${uid}-n`} className="field min-h-16" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
            <p className="mt-1 text-xs text-ink-soft">{t('notePrivate')}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-ink" disabled={status === 'saving'} onClick={save}>{t('noteSave')}</button>
            <button type="button" className="btn-ghost" onClick={() => setEditing(false)}>{t('noteCancel')}</button>
            {has && <button type="button" className="btn-quiet text-bad" disabled={status === 'saving'} onClick={remove}>{t('memoryRemove')}</button>}
          </div>
          {error && <p role="alert" className="text-sm text-bad">{err(error)}</p>}
        </div>
      )}
    </div>
  );
}

const CATEGORIES: { key: 'association' | 'components' | 'grammar' | 'compare' | 'etymology'; kinds: MemoryAid['kind'][] }[] = [
  { key: 'association', kinds: ['association', 'visual'] },
  { key: 'components', kinds: ['components'] },
  { key: 'grammar', kinds: ['grammar'] },
  { key: 'compare', kinds: ['compare'] },
  { key: 'etymology', kinds: ['etymology'] },
];

/**
 * The memory aids of one word, grouped by category: association (invented, labelled as such), character parts,
 * grammar, common confusion, sourced origin, then the user's own private aid. Meant for the dictionary tab.
 */
export function MemoryAidsPanel({ vocabId, startEditing = 0 }: { vocabId: string; startEditing?: number }) {
  const { t } = useT();
  const { data, patch } = useLexicon(vocabId);
  if (!data || data.pending) return null;
  const toggle = (a: MemoryAid) => (saved: boolean) => patch({
    memoryAids: data.memoryAids.map((x) => (x.id === a.id ? { ...x, saved } : x)),
    savedAids: saved ? [...data.savedAids, a.id] : data.savedAids.filter((x) => x !== a.id),
  });
  const groups = CATEGORIES.map((c) => ({ ...c, aids: data.memoryAids.filter((a) => c.kinds.includes(a.kind)) })).filter((g) => g.aids.length);
  return (
    <div className="space-y-5">
      {groups.length === 0 && <p className="text-sm text-ink-soft">{t('memoryNoneShort')}</p>}
      {groups.map((g) => (
        <section key={g.key} aria-labelledby={`${vocabId}-${g.key}`}>
          <h3 id={`${vocabId}-${g.key}`} className="mb-2 text-sm font-bold uppercase tracking-wide text-ink-soft">{t(`memCat_${g.key}` as never)}</h3>
          <ul className="space-y-2">{g.aids.map((a) => <AidItem key={a.id} aid={a} vocabId={vocabId} onToggle={toggle(a)} />)}</ul>
        </section>
      ))}
      <section aria-labelledby={`${vocabId}-personal`}>
        <h3 id={`${vocabId}-personal`} className="mb-2 text-sm font-bold uppercase tracking-wide text-ink-soft">{t('memCat_personal')}</h3>
        <PersonalNote vocabId={vocabId} startEditing={startEditing} />
      </section>
    </div>
  );
}

/** Collapsed by default (flashcard back, word card). Renders nothing while the word's meaning is still hidden. */
export function MemoryAids({ vocabId, initiallyOpen = false }: { vocabId: string; lang?: string; initiallyOpen?: boolean }) {
  const { t } = useT();
  const { data } = useLexicon(vocabId);
  if (!data || data.pending) return null;
  const n = data.memoryAids.length;
  return (
    <details className="group rounded-[24px] bg-white/60 p-4 ring-1 ring-line open:ring-ink/40" open={initiallyOpen}>
      <summary className="flex cursor-pointer list-none items-center gap-2 font-semibold">
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" className="shrink-0">
          <path d="M12 3c-4 0-7 3-7 6.6 0 2.4 1.3 4 2.8 5.2.6.5.9 1.1.9 1.8V18h6.6v-1.4c0-.7.3-1.3.9-1.8C17.7 13.6 19 12 19 9.6 19 6 16 3 12 3z" fill="var(--accent)" stroke="currentColor" strokeWidth="1.6" />
          <path d="M9.5 21h5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
        <span className="flex-1">{t('memoryTitle')}</span>
        {n > 0 && <span className="chip !py-0 text-xs">{n}</span>}
        <svg viewBox="0 0 12 8" width="12" height="8" aria-hidden="true" className="transition-transform group-open:rotate-180"><path d="M1 1l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
      </summary>
      <div className="mt-3"><MemoryAidsPanel vocabId={vocabId} /></div>
    </details>
  );
}

/**
 * Meanings of a word, each with its own word class, gloss, usage note and examples. With a single sense the list
 * collapses to one line (no numbering). `examples` are the word's own example sentences that senses index into.
 */
export function Senses({ senses, examples, lang, translationLang, showTitle = true, startAt = 1 }: { senses: Sense[]; examples: { text: string }[]; lang: string; translationLang: string; showTitle?: boolean; /** number shown on the first sense (2 when the first sense is the dictionary header) */ startAt?: number }) {
  const { t, lang: ui } = useT();
  const cjk = lang === 'zh' || lang === 'ja' ? 'cjk' : '';
  return (
    <div>
      {showTitle && <p className="mb-1.5 text-sm text-ink-soft">{t('sensesTitle')}</p>}
      <ol className="space-y-3">
        {senses.map((s, i) => {
          const gl = translationLang === 'sv' && s.sv?.length ? s.sv : s.en;
          const englishOnly = translationLang === 'sv' && !s.sv?.length;
          const note = s.note?.[ui] ?? s.note?.en;
          return (
            <li key={i} className="flex gap-3">
              {(senses.length > 1 || startAt > 1) && <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-ink text-xs font-bold text-paper" aria-hidden="true">{i + startAt}</span>}
              <div className="min-w-0">
                <p>
                  <span className="mr-2 inline-block rounded-full bg-paper-deep px-2 py-0.5 text-xs font-semibold text-ink-soft">{POS_LABEL[s.pos]?.[ui] ?? s.pos}</span>
                  <span className="font-semibold">{gl.join(', ')}</span>
                  {s.reading && <span className="ml-2 text-sm text-ink-soft">{t('senseReadAs')} <span lang={lang}>{s.reading}</span></span>}
                </p>
                {englishOnly && <p className="text-xs text-ink-soft">{t('senseEnglishOnlyShort')}</p>}
                {note && <p className="mt-0.5 text-sm text-ink-soft"><span lang={lang} className={cjk}>{note}</span></p>}
                {(s.examples ?? []).filter((x) => examples[x]).map((x) => (
                  <p key={x} lang={lang} className={`${cjk} text-sm text-ink-soft`}>{examples[x].text}</p>
                ))}
                {(s.exampleItems ?? []).map((x, k) => {
                  const tr = x.translation?.[translationLang] ?? x.translation?.en;
                  return <p key={`i${k}`} className="mt-1 text-sm"><span lang={lang} className={`${cjk} font-semibold`}>{x.text}</span>{tr && tr !== x.text && <span className="text-ink-soft"> {tr}</span>}</p>;
                })}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Star toggle for favourites. */
export function FavoriteButton({ vocabId, onChange, className = '' }: { vocabId: string; onChange?: (on: boolean) => void; className?: string }) {
  const { t } = useT();
  const { data, patch } = useLexicon(vocabId);
  const [busy, setBusy] = useState(false);
  if (!data) return null;
  const on = data.favorite;
  const toggle = async () => {
    setBusy(true);
    try {
      await api(`/lexicon/${encodeURIComponent(vocabId)}/favorite`, { method: on ? 'DELETE' : 'PUT', body: {} });
      patch({ favorite: !on });
      onChange?.(!on);
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" className={`btn-ghost ${className}`} aria-pressed={on} disabled={busy} onClick={toggle}>
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.8z" fill={on ? 'var(--accent)' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /></svg>
      {on ? t('favoriteRemove') : t('favoriteAdd')}
    </button>
  );
}

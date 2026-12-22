import { useCallback, useEffect, useState } from 'react';
import { useT } from '../../lib/i18n';
import { api, ApiError } from '../../lib/api';
import { LANG_CODES } from '../../../shared/languages';
import { EmptyState, GroupCard, langName, levelsOf, useGerr, type PublicGroup } from './shared';
import { Spinner } from '../ui';
import { Fold, Icon } from '../kit';
import { useSession } from '../../lib/session';

interface Filters { q: string; lang: string; level: string; size: string; sort: string; places: boolean; open: boolean }
/** The learner's own language to begin with; “Any language” is one choice away. */
const NONE: Filters = { q: '', lang: '', level: '', size: '', sort: 'recommended', places: false, open: false };


export function Discover({ onJoined, onCreate, onRequested }: { onJoined: (id: string) => void; onCreate: () => void; onRequested: () => void }) {
  const { t, lang: ui } = useT();
  const gerr = useGerr();
  const { me } = useSession();
  const [f, setF] = useState<Filters>(() => ({ ...NONE, lang: me?.activeLang ?? '' }));
  const [q, setQ] = useState('');
  const [groups, setGroups] = useState<PublicGroup[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [randomMiss, setRandomMiss] = useState(false);
  // Whether a random join can succeed (server-side check of the same pool); re-checked when the language filter changes.
  const [avail, setAvail] = useState<{ available: boolean; count: number; reason: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const start: Filters = { ...NONE, lang: me?.activeLang ?? '' };
  const filtered = JSON.stringify(f) !== JSON.stringify(start);

  useEffect(() => {
    const tm = setTimeout(() => setF((p) => (p.q === q ? p : { ...p, q })), 300);
    return () => clearTimeout(tm);
  }, [q]);

  const url = useCallback((cursor?: string) => {
    const p = new URLSearchParams();
    if (f.q.trim()) p.set('q', f.q.trim());
    if (f.lang) p.set('lang', f.lang);
    if (f.lang && f.level) p.set('level', f.level);
    if (f.size) p.set('size', f.size);
    if (f.sort !== 'recommended') p.set('sort', f.sort);
    if (f.places) p.set('places', '1');
    if (f.open) p.set('open', '1');
    if (cursor) p.set('cursor', cursor);
    return `/groups/discover?${p}`;
  }, [f]);

  useEffect(() => {
    let live = true;
    setGroups(null);
    setFail(null);
    api<{ groups: PublicGroup[]; nextCursor: string | null }>(url())
      .then((r) => live && (setGroups(r.groups), setNext(r.nextCursor)))
      .catch((e: ApiError) => live && setFail(e.code));
    return () => { live = false; };
  }, [url]);

  useEffect(() => {
    let live = true;
    setAvail(null);
    api<{ available: boolean; count: number; reason: string | null }>(`/random-group/availability${f.lang ? `?lang=${f.lang}` : ''}`)
      .then((r) => live && setAvail(r))
      .catch(() => live && setAvail({ available: true, count: 0, reason: null })); // unknown: leave the button on; the join itself re-checks
    return () => { live = false; };
  }, [f.lang]);

  async function loadMore() {
    if (!next) return;
    setMore(true);
    try {
      const r = await api<{ groups: PublicGroup[]; nextCursor: string | null }>(url(next));
      setGroups((g) => [...(g ?? []), ...r.groups.filter((x) => !(g ?? []).some((y) => y.id === x.id))]);
      setNext(r.nextCursor);
    } catch (e) {
      setFail((e as ApiError).code);
    } finally {
      setMore(false);
    }
  }
  async function random() {
    setBusy(true);
    setRandomMiss(false);
    setFail(null);
    try {
      const r = await api<{ id: string }>('/groups/random-join', { body: f.lang ? { lang: f.lang } : {} });
      onJoined(r.id);
    } catch (e) {
      if ((e as ApiError).status === 404) setRandomMiss(true);
      else setFail((e as ApiError).code);
    } finally {
      setBusy(false);
    }
  }
  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => setF((p) => ({ ...p, [k]: v, ...(k === 'lang' ? { level: '' } : {}) }));
  const empty = groups && groups.length === 0;
  return (
    <div className="space-y-5">
      <section className="surface flex flex-wrap items-center gap-x-4 gap-y-3 p-5">
        <div className="min-w-[min(14rem,100%)] flex-1">
          <h2 className="h2">{t('gRandomJoin')}</h2>
          <p id="g-random-status" className="text-ink-soft" aria-live="polite">{!avail ? t('gRandomChecking') : avail.available ? t('gRandomHelp') : t(`gRandomWhy_${avail.reason ?? 'no_public_groups'}` as never)}</p>
        </div>
        <button className="btn-ink w-full sm:w-auto" onClick={random} disabled={busy || !avail || !avail.available} aria-describedby="g-random-status">{t('gvPickForMe')}</button>
      </section>
      {randomMiss && (
        <EmptyState title={t('gRandomNoneTitle')} actions={<>
          <button className="btn-ink" onClick={() => setRandomMiss(false)}>{t('gBrowseAll')}</button>
          <button className="btn-ghost" onClick={() => (setRandomMiss(false), onCreate())}>{t('gCreateOwn')}</button>
        </>}>{t('gRandomNoneBody')}</EmptyState>
      )}
      <div>
        <div className="relative">
          <label className="sr-only" htmlFor="gsearch">{t('gSearchLabel')}</label>
          <Icon name="search" size={20} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-ink-soft" />
          <input id="gsearch" type="search" className="field !py-2.5 !pl-11 !text-base" placeholder={t('gSearchPh')} value={q} onChange={(e) => setQ(e.target.value)} maxLength={60} enterKeyHint="search" />
        </div>
        <Fold title={t('gFilters')} sub={[f.lang ? langName(f.lang, ui) : t('gAnyLang'), f.level].filter(Boolean).join(', ')}>
          <div className="grid grid-cols-2 gap-3" role="group" aria-label={t('gFilters')}>
            <Sel label={t('gLangLabel')} value={f.lang} onChange={(v) => set('lang', v)} options={[['', t('gAnyLang')], ...LANG_CODES.map((l) => [l, langName(l, ui)] as [string, string])]} />
            {f.lang && <Sel label={t('gLevelLabel')} value={f.level} onChange={(v) => set('level', v)} options={[['', t('gAnyLevel')], ...levelsOf(f.lang).map((l) => [l, l] as [string, string])]} />}
            <Sel label={t('gSizeLabel')} value={f.size} onChange={(v) => set('size', v)} options={[['', t('gSizeAny')], ['small', t('gSizeSmall')], ['medium', t('gSizeMedium')], ['large', t('gSizeLarge')]]} />
            <Sel label={t('gSortLabel')} value={f.sort} onChange={(v) => set('sort', v)} options={[['recommended', t('gSortRec')], ['activity', t('gSortActive')], ['new', t('gSortNew')]]} />
          </div>
          <div className="mt-2">
            <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5 accent-ink" checked={f.places} onChange={(e) => set('places', e.target.checked)} />{t('gPlacesOnly')}</label>
            <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5 accent-ink" checked={f.open} onChange={(e) => set('open', e.target.checked)} />{t('gOpenOnly')}</label>
          </div>
        </Fold>
        {filtered && <button className="btn-quiet -ml-3 text-sm" onClick={() => (setF(start), setQ(''))}>{t('gClearFilters')}</button>}
      </div>
      {fail && <p role="alert" className="text-bad">{gerr(fail)}</p>}
      {!groups && !fail && <Spinner />}
      {empty && (filtered
        ? <EmptyState title={t('gDiscEmptyTitle')} actions={<><button className="btn-ink" onClick={onCreate}>{t('gCreateOwn')}</button><button className="btn-ghost" onClick={() => (setF(start), setQ(''))}>{t('gClearFilters')}</button></>}>{t('gDiscEmptyBody')}</EmptyState>
        : <EmptyState title={t('gDiscNoneTitle')} actions={<button className="btn-ink" onClick={onCreate}>{t('gCreateOwn')}</button>}>{t('gDiscNoneBody')}</EmptyState>)}
      {groups && groups.length > 0 && (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-live="polite">
          {groups.map((g) => <GroupCard key={g.id} g={g} onJoined={onJoined} onRequested={() => { onRequested(); setGroups((all) => all?.map((x) => (x.id === g.id ? { ...x, state: 'requested' } : x)) ?? null); }} />)}
        </ul>
      )}
      {next && <div className="text-center"><button className="btn-ghost" onClick={loadMore} disabled={more}>{t('gLoadMore')}</button></div>}
    </div>
  );
}

function Sel({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <label className="block min-w-0">
      <span className="label">{label}</span>
      <select className="field !py-2 !text-base" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { useT } from '../../lib/i18n';
import { api, ApiError } from '../../lib/api';
import { LANG_CODES } from '../../../shared/languages';
import { EmptyState, GroupCard, langName, levelsOf, useGerr, type PublicGroup } from './shared';
import { Spinner } from '../ui';

interface Filters { q: string; lang: string; level: string; size: string; sort: string; places: boolean; open: boolean }
const NONE: Filters = { q: '', lang: '', level: '', size: '', sort: 'recommended', places: false, open: false };

const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));

export function Discover({ onJoined, onCreate, onRequested }: { onJoined: (id: string) => void; onCreate: () => void; onRequested: () => void }) {
  const { t, lang: ui } = useT();
  const gerr = useGerr();
  const [f, setF] = useState<Filters>(NONE);
  const [q, setQ] = useState('');
  const [groups, setGroups] = useState<PublicGroup[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [randomMiss, setRandomMiss] = useState(false);
  // Whether a random join can succeed (server-side check of the same pool); re-checked when the language filter changes.
  const [avail, setAvail] = useState<{ available: boolean; count: number; reason: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const filtered = JSON.stringify({ ...f, q: '' }) !== JSON.stringify(NONE) || f.q !== '';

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
    <div className="space-y-6">
      <section className="flex flex-col gap-4 rounded-[28px] bg-ink p-5 text-white sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-extrabold">{t('gRandomJoin')}</h2>
          <p className="mt-1 max-w-[46ch] text-white/75">{t('gRandomHelp')}</p>
        </div>
        <div className="min-w-0 sm:max-w-[18rem] sm:shrink-0 sm:text-right">
          <button className="btn-accent px-6 py-3 text-lg" onClick={random} disabled={busy || !avail || !avail.available} aria-describedby="g-random-status">{t('gRandomJoin')}</button>
          <p id="g-random-status" className="mt-2 text-sm text-white/75" aria-live="polite">
            {!avail ? t('gRandomChecking') : avail.available ? (avail.count > 0 ? fill(t('gRandomAvailable'), { n: avail.count }) : '') : t(`gRandomWhy_${avail.reason ?? 'no_public_groups'}` as never)}
          </p>
        </div>
      </section>
      {randomMiss && (
        <EmptyState title={t('gRandomNoneTitle')} actions={<>
          <button className="btn-ink" onClick={() => setRandomMiss(false)}>{t('gBrowseAll')}</button>
          <button className="btn-ghost" onClick={() => (setRandomMiss(false), onCreate())}>{t('gCreateOwn')}</button>
        </>}>{t('gRandomNoneBody')}</EmptyState>
      )}
      <div className="space-y-3">
        <label className="sr-only" htmlFor="gsearch">{t('gSearchLabel')}</label>
        <input id="gsearch" type="search" className="field" placeholder={t('gSearchPh')} value={q} onChange={(e) => setQ(e.target.value)} maxLength={60} />
        <div className="flex flex-wrap items-end gap-3" role="group" aria-label={t('gFilters')}>
          <Sel label={t('gLangLabel')} value={f.lang} onChange={(v) => set('lang', v)} options={[['', t('gAnyLang')], ...LANG_CODES.map((l) => [l, langName(l, ui)] as [string, string])]} />
          {f.lang && <Sel label={t('gLevelLabel')} value={f.level} onChange={(v) => set('level', v)} options={[['', t('gAnyLevel')], ...levelsOf(f.lang).map((l) => [l, l] as [string, string])]} />}
          <Sel label={t('gSizeLabel')} value={f.size} onChange={(v) => set('size', v)} options={[['', t('gSizeAny')], ['small', t('gSizeSmall')], ['medium', t('gSizeMedium')], ['large', t('gSizeLarge')]]} />
          <Sel label={t('gSortLabel')} value={f.sort} onChange={(v) => set('sort', v)} options={[['recommended', t('gSortRec')], ['activity', t('gSortActive')], ['new', t('gSortNew')]]} />
        </div>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <label className="flex items-center gap-2"><input type="checkbox" className="h-5 w-5 accent-ink" checked={f.places} onChange={(e) => set('places', e.target.checked)} />{t('gPlacesOnly')}</label>
          <label className="flex items-center gap-2"><input type="checkbox" className="h-5 w-5 accent-ink" checked={f.open} onChange={(e) => set('open', e.target.checked)} />{t('gOpenOnly')}</label>
          {filtered && <button className="btn-quiet text-sm" onClick={() => (setF(NONE), setQ(''))}>{t('gClearFilters')}</button>}
        </div>
      </div>
      {fail && <p role="alert" className="text-bad">{gerr(fail)}</p>}
      {!groups && !fail && <Spinner />}
      {empty && (filtered
        ? <EmptyState title={t('gDiscEmptyTitle')} actions={<><button className="btn-ink" onClick={onCreate}>{t('gCreateOwn')}</button><button className="btn-ghost" onClick={() => (setF(NONE), setQ(''))}>{t('gClearFilters')}</button></>}>{t('gDiscEmptyBody')}</EmptyState>
        : <EmptyState title={t('gDiscNoneTitle')} actions={<button className="btn-ink" onClick={onCreate}>{t('gCreateOwn')}</button>}>{t('gDiscNoneBody')}</EmptyState>)}
      {groups && groups.length > 0 && (
        <ul className="grid gap-4 md:grid-cols-2" aria-live="polite">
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
      <select className="field w-auto max-w-full py-2" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
}

import { ReportProblem, WORD_PROBLEMS } from '../components/EvaluationNote';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { fill } from '../lib/fill';
import { Fold, Icon, Row, Sheet } from '../components/kit';
import { useT, POS_LABEL } from '../lib/i18n';
import { api, ApiError } from '../lib/api';
import { useApi, useSession } from '../lib/session';
import { Mascot } from '../components/art';
import { ErrorNote, Headword, LANG_NAME, LEVELS, LevelBadge, PosLabel, Segmented, Shell, Spinner, isCjk } from '../components/ui';
import { meanings, type Word } from '../components/play';
import { FavoriteButton, MemoryAidsPanel, Senses, invalidateLexicon, useLexicon, type Lexicon, type WordRef } from '../components/memory';
import { AddToCollection } from '../components/collections';
import { ReadingText, ReadingToggle, type WordCard } from '../components/reading';
import { SpeakIcon } from '../components/practice/common';
import { getGrammar } from '../../shared/grammar';
import type { LangCode } from '../../shared/languages';

type Entry = Word & { firstSeen: string; timesSeen: number; timesCorrect: number; known: boolean; pendingToday: boolean; favorite?: boolean };

type Show = 'all' | 'favorites' | 'weak' | 'known';
type Sort = 'recent' | 'frequency' | 'alpha';
/** Met and not yet right once: worth another look. */
const weak = (e: Entry) => !e.known && !e.pendingToday && e.timesCorrect === 0;

/** Every word the learner has met. Search and three quick views on the page; the rest of the filters in a sheet. */
export default function Words() {
  const { t, n, lang: ui } = useT();
  const { me } = useSession();
  const nav = useNavigate();
  const tl = me?.translationLang ?? 'en';
  const active = me?.activeLang ?? '';
  // The page follows the active language. Showing another one (or all) is a filter here and changes nothing else.
  const [other, setOther] = useState<string | null>(null);
  useEffect(() => setOther(null), [active]);
  const lang = other ?? active;
  const [level, setLevel] = useState('');
  const [pos, setPos] = useState('');
  const [sort, setSort] = useState<Sort>('recent');
  const [show, setShow] = useState<Show>('all');
  const [q, setQ] = useState('');
  const [dq, setDq] = useState('');
  const [filtering, setFiltering] = useState(false);
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [cardMsg, setCardMsg] = useState('');
  const [sp] = useSearchParams();
  const openId = sp.get('open');
  const desktop = useMedia('(min-width: 1024px)');
  useEffect(() => {
    const tm = setTimeout(() => setDq(q), 250);
    return () => clearTimeout(tm);
  }, [q]);
  const params = new URLSearchParams({ sort, ...(lang && { lang }), ...(level && { level }), ...(pos && { pos }), ...(dq && { q: dq }) });
  const { data, error, reload } = useApi<{ entries: Entry[] }>(`/dictionary?${params}`);
  const entries = data?.entries.filter((e) => show === 'all' || (show === 'favorites' ? e.favorite : show === 'known' ? e.known : weak(e))) ?? null;
  const filters = Number(Boolean(other !== null)) + Number(Boolean(level)) + Number(Boolean(pos)) + Number(sort !== 'recent');
  const reset = () => { setOther(null); setLevel(''); setPos(''); setSort('recent'); };
  const name = (l: string) => LANG_NAME[l]?.[ui] ?? l;
  const inText = (l: string) => (ui === 'sv' ? name(l).toLowerCase() : name(l));
  const open = (id: string) => nav(`/words?open=${encodeURIComponent(id)}`, { replace: desktop && Boolean(openId), state: { list: true } });
  const { state } = useLocation() as { state: { list?: boolean } | null };
  const close = () => (state?.list && !desktop ? nav(-1) : nav('/words', { replace: true }));
  const pick = (id: string) => { setCardMsg(''); setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id])); };
  const stopPicking = () => { setPicking(false); setPicked([]); setCardMsg(''); };
  async function addCards() {
    try {
      await api('/practice/cards', { body: { vocabIds: picked } });
      picked.forEach(invalidateLexicon);
      setCardMsg(t('addedToFlashcards'));
    } catch (e) {
      setCardMsg(e instanceof ApiError && e.code === 'word_pending_today' ? t('wordPendingToday') : t('flashcardsUnavailable'));
    }
  }
  const none = data && data.entries.length === 0 && !dq && !filters;

  return (
    <Shell title={t('wdTitle')} lang width="wide">
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:items-start lg:gap-8">
        <div className="min-w-0">
          {none ? <EmptyWords /> : (
            <>
              <div className="flex gap-2">
                <div className="relative min-w-0 flex-1">
                  <label htmlFor="dq" className="sr-only">{t('search')}</label>
                  <Icon name="search" size={20} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-ink-soft" />
                  <input id="dq" type="search" className="field !py-2.5 !pl-11 !text-base" placeholder={other === '' ? t('search') : t('wdSearch')} value={q} onChange={(e) => setQ(e.target.value)} enterKeyHint="search" />
                </div>
                <button type="button" className={`btn-ghost relative size-12 shrink-0 !p-0 ${filters ? '!bg-ink !text-white' : ''}`} aria-label={filters ? fill(t('wdFilterN'), { n: filters }) : t('wdFilter')} onClick={() => setFiltering(true)}><Icon name="sliders" /></button>
              </div>
              <div className="scroll-fade -mx-4 mt-3 flex gap-2 overflow-x-auto px-4 py-0.5 lg:mx-0 lg:flex-wrap lg:px-0 lg:[mask-image:none]!" role="group" aria-label={t('wdFilter')}>
                {([['all', t('wdAll')], ['favorites', t('wdFav')], ['weak', t('wdWeak')], ['known', t('wdKnown')]] as [Show, string][]).map(([k, l]) => (
                  <button key={k} type="button" aria-pressed={show === k} onClick={() => setShow(k)} className={`pick shrink-0 text-sm ${show === k ? 'pick-on' : ''}`}>{l}</button>
                ))}
              </div>
              <div className="mt-2 flex min-h-11 items-center justify-between gap-3">
                <p className="meta" role="status">{entries ? (show === 'all' && !dq && !filters ? fill(t('wdScope'), { n: n(entries.length, 'word') }) : n(entries.length, 'word')) : '\u00a0'}{other ? `, ${inText(other)}` : other === '' ? `, ${t('allLanguages').toLowerCase()}` : ''}</p>
                {Boolean(entries?.length) && <button type="button" className="btn-quiet -mr-3 text-sm" aria-pressed={picking} onClick={() => (picking ? stopPicking() : setPicking(true))}>{t(picking ? 'wdStop' : 'wdSelect')}</button>}
              </div>
              {error && !data && <ErrorNote code={error.code} onRetry={reload} />}
              {!data && !error && <Spinner />}
              {entries && entries.length === 0 && (dq ? <NoHit q={dq} lang={lang || active} onOpen={open} /> : <p className="surface p-5">{t('wdNoFilter')} {filters > 0 && <button type="button" className="btn-quiet" onClick={reset}>{t('wdReset')}</button>}</p>)}
              {entries && entries.length > 0 && (
                <ul className="surface divide-y divide-line overflow-hidden">
                  {entries.map((e) => <li key={e.id}><WordRow e={e} tl={tl} showLang={other === ''} current={openId === e.id} picking={picking} picked={picked.includes(e.id)} onOpen={() => open(e.id)} onPick={() => pick(e.id)} /></li>)}
                </ul>
              )}
            </>
          )}
        </div>

        {desktop && !none && (
          <div className="sticky top-6 max-h-[calc(100dvh-3rem)] overflow-y-auto">
            {openId ? <div className="surface p-6"><EntryPanel key={openId} id={openId} onChange={reload} onClose={close} /></div>
              : <div className="grid min-h-80 place-items-center rounded-[1.375rem] border-2 border-dashed border-ink/20 p-8 text-center text-ink-soft"><div><Mascot mood="idle" size={72} className="mx-auto mb-3" />{t('wdPick')}</div></div>}
          </div>
        )}
      </div>
      {!desktop && <Sheet open={Boolean(openId)} onClose={close} full title={t('wdTitle')}>{openId && <EntryPanel key={openId} id={openId} onChange={reload} onClose={close} />}</Sheet>}

      <Sheet open={filtering} onClose={() => setFiltering(false)} title={t('wdFilter')}
        footer={<div className="flex gap-2"><button type="button" className="btn-ghost" disabled={!filters} onClick={reset}>{t('wdReset')}</button><button type="button" className="btn-ink flex-1" onClick={() => setFiltering(false)}>{fill(t('wdApply'), { n: n(entries?.length ?? 0, 'word') })}</button></div>}>
        <div className="space-y-5">
          <div>
            <p className="label">{t('wdSort')}</p>
            <Segmented label={t('wdSort')} value={sort} onChange={setSort} options={[{ value: 'recent', label: t('sortRecent') }, { value: 'frequency', label: t('sortFrequency') }, { value: 'alpha', label: t('sortAlpha') }]} />
          </div>
          {(me?.languages.length ?? 0) > 1 && (
            <div>
              <label className="label" htmlFor="w-lang">{t('wdShow')}</label>
              <select id="w-lang" className="field" value={lang} onChange={(e) => { setOther(e.target.value === active ? null : e.target.value); setLevel(''); }}>
                {me?.languages.map((l) => <option key={l.lang} value={l.lang}>{name(l.lang)}</option>)}
                <option value="">{t('allLanguages')}</option>
              </select>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="w-level">{t('wdLevel')}</label>
              <select id="w-level" className="field" value={level} onChange={(e) => setLevel(e.target.value)} disabled={!lang}>
                <option value="">{t('allLevels')}</option>
                {(LEVELS[lang] ?? []).map((l) => <option key={l}>{l}</option>)}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="w-pos">{t('wdClass')}</label>
              <select id="w-pos" className="field" value={pos} onChange={(e) => setPos(e.target.value)}>
                <option value="">{t('allClasses')}</option>
                {Object.keys(POS_LABEL).map((p) => <option key={p} value={p}>{POS_LABEL[p][ui]}</option>)}
              </select>
            </div>
          </div>
        </div>
      </Sheet>

      {picking && (
        <div className="on-ink sticky bottom-[calc(env(safe-area-inset-bottom)+5rem)] z-10 mt-4 flex flex-wrap items-center gap-2 rounded-[1.375rem] bg-ink p-3 text-white lg:bottom-4 lg:max-w-[calc(50%-1rem)]" role="region" aria-label={t('selectedCount')}>
          <span className="px-2 font-semibold" role="status">{picked.length} {t('selectedCount')}</span>
          <Link to={`/practice?words=${picked.map(encodeURIComponent).join(',')}`} aria-disabled={!picked.length} className={`btn-accent ${picked.length ? '' : 'pointer-events-none opacity-45'}`}>{t('practiceSelected')}</Link>
          <button type="button" className="btn text-white ring-1 ring-white/50" disabled={!picked.length} onClick={addCards}>{t('addToFlashcards')}</button>
          {cardMsg && <p role="status" className="w-full px-2 text-sm">{cardMsg}</p>}
        </div>
      )}
    </Shell>
  );
}

function useMedia(q: string) {
  const [on, setOn] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const f = () => setOn(m.matches);
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, [q]);
  return on;
}

/** The word, what it means, and at most one thing worth knowing about where it stands. */
function WordRow({ e, tl, showLang, current, picking, picked, onOpen, onPick }: { e: Entry; tl: string; showLang: boolean; current: boolean; picking: boolean; picked: boolean; onOpen: () => void; onPick: () => void }) {
  const { t, lang: ui } = useT();
  const status = e.pendingToday ? t('wdNew') : e.known ? t('wdKnown') : weak(e) ? t('wdMissed') : null;
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className={`block text-xl font-bold leading-snug [overflow-wrap:anywhere] ${isCjk(e.lang) ? 'cjk' : ''}`}><Headword lemma={e.lemma} reading={e.reading} lang={e.lang} /></span>
        <span className="line-clamp-2 text-ink-soft">{e.pendingToday ? t('wdHidden') : meanings(e, tl).slice(0, 3).join(', ')}</span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-0.5 text-sm text-ink-soft">
        {e.favorite && <Star on />}{showLang && <span>{LANG_NAME[e.lang]?.[ui]}</span>}{status && <span>{status}</span>}
      </span>
    </>
  );
  const cls = `flex w-full items-center gap-3 px-4 py-3 text-left transition-colors ${current ? 'bg-accent/30' : 'hover:bg-ink/[0.035]'}`;
  if (!picking) return <button type="button" className={cls} aria-current={current || undefined} onClick={onOpen}>{body}</button>;
  return <label className={`${cls} ${e.pendingToday ? 'opacity-50' : 'cursor-pointer'}`}><input type="checkbox" className="size-6 shrink-0 accent-ink" disabled={e.pendingToday} checked={picked} onChange={onPick} />{body}</label>;
}

/** Nothing among the learner's own words. The whole dictionary is one tap away, and it is clear that it is another place. */
function NoHit({ q, lang, onOpen }: { q: string; lang: string; onOpen: (id: string) => void }) {
  const { t } = useT();
  const [found, setFound] = useState<{ q: string; list: WordCard[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const look = async () => {
    setBusy(true);
    try { setFound({ q, list: (await api<{ results: NonNullable<typeof found>['list'] }>(`/lexicon/lookup?lang=${lang}&q=${encodeURIComponent(q)}`)).results }); } catch { setFound({ q, list: [] }); } finally { setBusy(false); }
  };
  const here = found?.q === q ? found.list : null;
  return (
    <div className="surface p-5">
      <p className="text-lg font-bold [overflow-wrap:anywhere]">{fill(t('wdNoHit'), { q })}</p>
      <p className="text-ink-soft">{t('wdNoHitBody')}</p>
      {!here && <button type="button" className="btn-ghost mt-3" disabled={busy} onClick={look}>{t(busy ? 'wdLooking' : 'wdLookup')}</button>}
      {here?.length === 0 && <p className="mt-3 font-semibold" role="status">{t('wdNotFound')}</p>}
      {here && here.length > 0 && (
        <ul className="-mx-5 mt-3 divide-y divide-line border-t border-line">
          {here.map((w) => <li key={w.id}><Row onClick={() => onOpen(w.id)} title={<Headword lemma={w.lemma} reading={w.reading} lang={lang} className="text-xl" />} sub={w.pending ? t('wdHidden') : w.gloss.slice(0, 3).join(', ')} /></li>)}
        </ul>
      )}
    </div>
  );
}

function EmptyWords() {
  const { t } = useT();
  return (
    <div className="surface flex flex-col items-start gap-4 p-6">
      <Mascot mood="wave" size={72} />
      <p className="text-lg">{t('dictEmpty')}</p>
      <Link to="/today" className="btn-ink">{t('hbStart')}</Link>
    </div>
  );
}

function Star({ on }: { on?: boolean }) {
  const { t } = useT();
  return <><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.8z" fill={on ? 'var(--accent)' : 'none'} stroke="var(--color-ink)" strokeWidth="1.8" strokeLinejoin="round" /></svg><span className="sr-only">{t('wdFav')}</span></>;
}

const day = (iso: string, ui: string) => new Date(iso).toLocaleDateString(ui === 'sv' ? 'sv-SE' : 'en-GB', { day: 'numeric', month: 'short' });

/** One entry: the word and its meaning, one main action, then sections that open when wanted. From GET /api/lexicon/:id. */
function EntryPanel({ id, onChange }: { id: string; onChange: () => void; onClose: () => void }) {
  const { t, lang: ui } = useT();
  const { me } = useSession();
  const tl = me?.translationLang ?? 'en';
  const { data, error, patch } = useLexicon(id);
  const [editNote, setEditNote] = useState(0);
  const [msg, setMsg] = useState('');
  const memory = useRef<HTMLDivElement>(null);
  if (error) return <p role="alert">{t('flashcardsUnavailable')}</p>;
  if (!data) return <Spinner />;
  const w = data.word as Word | null;
  const cjk = isCjk(data.lang);
  const sense = data.displaySenses[0];
  const examples = w?.examples?.length ? w.examples : w?.example ? [w.example] : [];
  const reload = () => { invalidateLexicon(id); onChange(); };
  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    setMsg('');
    try { await fn(); if (ok) setMsg(ok); reload(); } catch (e) { setMsg(e instanceof ApiError && e.code === 'word_pending_today' ? t('wordPendingToday') : t('flashcardsUnavailable')); }
  };
  const toggleKnown = () => act(async () => { await api(`/dictionary/${encodeURIComponent(id)}/known`, { body: { known: !data.known } }); patch({ known: !data.known }); });
  const addCards = () => act(() => api('/practice/cards', { body: { vocabIds: [id] } }), t('addedToFlashcards'));
  const due = data.nextReview;
  const gloss = !data.pending && sense ? (tl === 'sv' && sense.sv?.length ? sense.sv : sense.en) : [];
  const senseNote = sense?.note?.[ui] ?? sense?.note?.en;
  const g = data.groups;
  const hasMore = data.displaySenses.length > 1 || Boolean(sense?.exampleItems?.length) || (sense?.en.length ?? 0) > 3 || [g.synonyms, g.antonyms, g.semantic, g.confused, g.sharedChars, g.sharedRoot].some((x) => x.length > 0);
  const hasNote = Boolean(data.note && (data.note.note || data.note.mnemonic));

  return (
    <div>
      <header>
        <div className="flex items-start gap-2">
          <h2 lang={data.lang} className={`min-w-0 flex-1 text-[clamp(2.5rem,11vw,3.25rem)] font-extrabold leading-[1.08] tracking-tight [overflow-wrap:anywhere] ${cjk ? 'cjk' : ''}`}>
            {data.lemma}
            {w?.traditional && w.traditional !== data.lemma && <span className="ml-3 align-middle text-[0.4em] font-semibold text-ink-soft">{w.traditional}</span>}
          </h2>
          <FavoriteButton vocabId={id} onChange={onChange} icon />
          {!data.pending && <SpeakIcon text={data.lemma} lang={data.lang} className="bg-paper" />}
        </div>
        {data.reading && data.reading !== data.lemma && <p className="text-xl font-semibold text-ink-soft">{data.reading}</p>}
        <p className="meta mt-1"><PosLabel pos={sense?.pos ?? data.pos} />, {data.level}{data.known ? `, ${t('wdKnown').toLowerCase()}` : ''}</p>
        {data.pending ? <p className="mt-4 text-lg">{t('dictPending')}</p> : (
          <div className="mt-4">
            <p className="text-2xl font-bold leading-tight">{gloss.join(', ') || '–'}</p>
            {tl === 'sv' && sense && !sense.sv?.length && <p className="meta">{t('senseEnglishOnlyShort')}</p>}
            {senseNote && <p className="mt-1 text-ink-soft"><span lang={data.lang} className={cjk ? 'cjk' : ''}>{senseNote}</span></p>}
          </div>
        )}
      </header>

      {!data.pending && (
        <>
          <div className="mt-5 flex flex-wrap items-start gap-2">
            <Link to={`/practice?words=${encodeURIComponent(id)}`} className="btn-ink">{t('wdPractise')}</Link>
            <AddToCollection vocabId={id} lang={data.lang} onDone={onChange} />
            <button type="button" className="btn-ghost" onClick={() => { setEditNote((x) => x + 1); const d = memory.current?.querySelector('details'); if (d) d.open = true; memory.current?.scrollIntoView({ block: 'start' }); }}><Icon name="pen" size={18} />{t(hasNote ? 'dictEditNote' : 'wdNote')}</button>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-2">
            {due ? <p className="text-sm">{t('dictNextReview')}: <b>{new Date(due).getTime() <= Date.now() ? t('srsDueNow') : day(due, ui)}</b></p> : <button type="button" className="btn-quiet -ml-3 text-sm" onClick={addCards}>{t('dictAddCards')}</button>}
            <button type="button" className="btn-quiet text-sm" onClick={toggleKnown}>{t(data.known ? 'unmarkKnown' : 'dictKnown')}</button>
          </div>
          {msg && <p role="status" className="text-sm font-semibold">{msg}</p>}

          <div className="mt-4 divide-y divide-line border-t border-line">
            <Fold title={t('wdExamples')} open><ExamplesTab data={data} examples={examples} tl={tl} /></Fold>
            {hasMore && <Fold title={t('wdRelated')}><Overview data={data} w={w} tl={tl} /></Fold>}
            <Fold title={t('wdGrammar')}><GrammarTab data={data} w={w} /></Fold>
            <div ref={memory} className="scroll-mt-16"><Fold title={t('wdMemory')} open={hasNote || undefined}><MemoryAidsPanel vocabId={id} startEditing={editNote} /></Fold></div>
            <Fold title={t('wdHistory')}><Activity data={data} /></Fold>
          </div>
          <ReportProblem key={id} vocabId={id} exercise="dictionary" categories={WORD_PROBLEMS} label={t('rpProblem')} />
        </>
      )}
    </div>
  );
}

function Overview({ data, w, tl }: { data: Lexicon; w: Word | null; tl: string }) {
  const { t } = useT();
  const rest = data.displaySenses.slice(1);
  const g = data.groups;
  const sections: { title: string; help?: string; list: WordRef[]; kind: string }[] = [
    { title: t('relSynonyms'), list: g.synonyms, kind: 'related' },
    { title: t('relAntonyms'), list: g.antonyms, kind: 'related' },
    { title: t('relSemantic'), list: g.semantic, kind: 'related' },
    { title: t('relConfused'), list: g.confused, kind: 'similar' },
    ...g.sharedChars.map((c) => ({ title: `${t('relSharedChars')} ${c.char}`, help: t('relSharedCharsHelp'), list: c.words, kind: 'related' })),
    { title: t('relSharedRoot'), list: g.sharedRoot, kind: 'related' },
  ].filter((s) => s.list.length > 0);
  return (
    <div className="space-y-6">
      {data.displaySenses[0]?.exampleItems?.length ? <Senses senses={data.displaySenses} examples={[]} lang={data.lang} translationLang={tl} showTitle={false} />
        : rest.length > 0 && <Senses senses={rest} examples={[]} lang={data.lang} translationLang={tl} showTitle={false} startAt={2} />}
      {rest.length > 0 && <h3 className="sr-only">{t('dictOtherMeanings')}</h3>}
      {rest.length === 0 && data.displaySenses[0] && (data.displaySenses[0].en.length > 1) && (
        <p className="text-ink-soft">{(tl === 'sv' && data.displaySenses[0].sv?.length ? data.displaySenses[0].sv : data.displaySenses[0].en).slice(3).join(', ')}</p>
      )}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {w?.freqRank && <span className="chip">#{w.freqRank} <span className="opacity-70">{t('freqRank')}</span></span>}
        <LevelBadge level={data.level} source={data.levelSource} />
      </div>
      {sections.map((s) => (
        <section key={s.title}>
          <h3 className="mb-1 font-semibold">{s.title}</h3>
          {s.help && <p className="mb-1.5 text-xs text-ink-soft">{s.help}</p>}
          <RelList list={s.list} lang={data.lang} kind={s.kind} />
        </section>
      ))}
    </div>
  );
}

function RelList({ list, lang, kind }: { list: WordRef[]; lang: string; kind: string }) {
  const { t } = useT();
  return (
    <ul className="flex flex-wrap gap-2">
      {list.map((w) => (
        <li key={w.id}>
          <Link to={`/words?open=${encodeURIComponent(w.id)}`} className="block min-h-11 rounded-2xl bg-paper px-3 py-2 hover:bg-paper-deep">
            <span lang={lang} className={`font-bold ${isCjk(lang) ? 'cjk' : ''}`}>{w.lemma}</span>
            {w.reading && w.reading !== w.lemma && <span className="ml-1 text-sm text-ink-soft">{w.reading}</span>}
            {w.gloss.length > 0 && <span className="ml-1 text-sm">{w.gloss.slice(0, 2).join(', ')}</span>}
            <span className="block text-xs text-ink-soft">{t(`${kind}_${w.reason}` as never)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function ExamplesTab({ data, examples, tl }: { data: Lexicon; examples: NonNullable<Word['examples']>; tl: string }) {
  const { t } = useT();
  const senseOf = (i: number) => data.displaySenses.length > 1 ? data.displaySenses.find((s) => s.examples?.includes(i)) : undefined;
  const mine = data.personalExamples;
  const english = tl !== 'en' && examples.some((e) => !e.translations?.[tl]);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-ink-soft">{t('popTapHint')}</p>
        <ReadingToggle lang={data.lang} />
      </div>
      {examples.length === 0 && mine.length === 0 && <p className="text-ink-soft">{t('dictNoExamples')}</p>}
      <ul className="space-y-3">
        {examples.map((ex, i) => {
          const tr = ex.translations?.[tl] ?? ex.translation;
          const s = senseOf(i);
          return (
            <li key={ex.source + i} className="well p-4">
              {s && <p className="mb-1"><span className="rounded-full bg-white px-2 py-0.5 text-xs font-semibold text-ink-soft"><PosLabel pos={s.pos} /></span></p>}
              <ReadingText clickable text={ex.text} lang={data.lang} pinyin={ex.pinyin} ruby={ex.ruby} className="text-lg" />
              {tr && <p className="mt-1 text-ink-soft">{tr}{tl !== 'en' && !ex.translations?.[tl] && <span className="ml-2 text-xs">({t('senseEnglishOnlyShort')})</span>}</p>}
            </li>
          );
        })}
      </ul>
      {english && <p className="text-xs text-ink-soft">{t('exampleInEnglish')}</p>}
      {mine.length > 0 && (
        <section>
          <h3 className="mb-1 font-semibold">{t('personalExamplesTitle')}</h3>
          <ul className="space-y-2">
            {mine.map((s) => (
              <li key={s.id} className="well p-4">
                <p lang={data.lang} className={isCjk(data.lang) ? 'cjk' : ''}>{s.text}</p>
                <p className="text-sm text-ink-soft">{s.translation} · {s.day}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
      {examples.length > 0 && <p className="text-xs text-ink-soft">Tatoeba · CC BY 2.0 FR</p>}
      {data.sources.length > 0 && (
        <details className="text-xs text-ink-soft">
          <summary className="cursor-pointer font-semibold">{t('sourcesTitle')}</summary>
          <ul className="mt-1 space-y-0.5">{data.sources.map((s) => <li key={s.id}><a className="underline" href={s.url} target="_blank" rel="noreferrer">{s.name}</a> ({s.license})</li>)}</ul>
        </details>
      )}
    </div>
  );
}

function GrammarTab({ data, w }: { data: Lexicon; w: Word | null }) {
  const { t, lang: ui } = useT();
  const g = getGrammar(data.lang as LangCode, w?.pos ?? data.pos, w?.grammar ?? {});
  const measure = (w?.grammar?.measureWords as string[] | undefined) ?? [];
  const rows: [string, string][] = [];
  const GENDER: Record<string, { en: string; sv: string }> = { m: { en: 'masculine', sv: 'maskulinum' }, f: { en: 'feminine', sv: 'femininum' }, n: { en: 'neuter', sv: 'neutrum' }, c: { en: 'common', sv: 'utrum' }, mf: { en: 'masculine or feminine', sv: 'maskulinum eller femininum' } };
  if (g.gender) rows.push([ui === 'sv' ? 'Genus' : 'Gender', GENDER[g.gender]?.[ui] ?? g.gender]);
  if (g.sv?.article) rows.push([ui === 'sv' ? 'Artikel' : 'Article', g.sv.article]);
  if (g.article?.def) rows.push([ui === 'sv' ? 'Bestämd artikel' : 'Definite article', g.article.def]);
  if (g.article?.indef) rows.push([ui === 'sv' ? 'Obestämd artikel' : 'Indefinite article', g.article.indef]);
  if (g.plural || g.sv?.plural) rows.push([ui === 'sv' ? 'Plural' : 'Plural', (g.plural ?? g.sv?.plural)!]);
  if (g.sv?.definite) rows.push([ui === 'sv' ? 'Bestämd form' : 'Definite', g.sv.definite]);
  if (g.sv?.definitePlural) rows.push([ui === 'sv' ? 'Bestämd plural' : 'Definite plural', g.sv.definitePlural]);
  if (g.adj) rows.push([ui === 'sv' ? 'Böjning' : 'Forms', `${g.adj.ms} · ${g.adj.fs} · ${g.adj.mp} · ${g.adj.fp}`]);
  if (g.verb?.auxiliary) rows.push([ui === 'sv' ? 'Hjälpverb' : 'Auxiliary', g.verb.auxiliary]);
  if (g.verb?.participle) rows.push([ui === 'sv' ? 'Particip' : 'Participle', g.verb.participle]);
  if (g.principal) for (const [k, v] of Object.entries(g.principal)) rows.push([k, v]);
  const tenses = g.verb?.tenses ? Object.entries(g.verb.tenses) : [];
  const conj = (w?.grammar?.conjugation as Record<string, string> | undefined) ?? undefined;
  const sensesWithNotes = data.displaySenses.filter((s) => s.note?.[ui] ?? s.note?.en);
  const empty = rows.length === 0 && measure.length === 0 && tenses.length === 0 && !(conj && tenses.length === 0) && sensesWithNotes.length === 0;
  return (
    <div className="space-y-5">
      {empty && <p className="text-ink-soft">{t('dictNoGrammar')}</p>}
      {sensesWithNotes.length > 0 && (
        <section>
          <h3 className="mb-1 font-semibold">{t('senseNoteLabel')}</h3>
          <ul className="space-y-2">
            {sensesWithNotes.map((s, i) => (
              <li key={i} className="flex flex-wrap gap-x-2">
                <span className="rounded-full bg-paper-deep px-2 py-0.5 text-xs font-semibold text-ink-soft"><PosLabel pos={s.pos} /></span>
                <span lang={data.lang} className={isCjk(data.lang) ? 'cjk' : ''}>{s.note?.[ui] ?? s.note?.en}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {(rows.length > 0 || measure.length > 0) && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          {measure.length > 0 && <><dt className="text-ink-soft">{t('measureWords')}</dt><dd lang={data.lang} className="cjk font-semibold">{measure.join('、')}</dd></>}
          {rows.map(([k, v]) => <div key={k} className="contents"><dt className="text-ink-soft">{k}</dt><dd lang={data.lang} className="font-semibold">{v}</dd></div>)}
        </dl>
      )}
      {tenses.length > 0 && (
        <div className="space-y-3">
          {tenses.map(([id, forms]) => (
            <section key={id}>
              <h3 className="mb-1 text-sm font-bold text-ink-soft">{g.verb?.tenseLabels?.[id]?.[ui] ?? id}</h3>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                {forms.map((f, i) => <div key={i} className="contents"><dt className="text-ink-soft">{g.verb?.pronouns?.[i] ?? ''}</dt><dd lang={data.lang} className="font-semibold">{f}</dd></div>)}
              </dl>
            </section>
          ))}
        </div>
      )}
      {tenses.length === 0 && conj && (
        <dl className="space-y-1.5">
          {Object.entries(conj).map(([tense, forms]) => <div key={tense}><dt className="text-sm text-ink-soft">{tense}</dt><dd lang={data.lang}>{forms}</dd></div>)}
        </dl>
      )}
    </div>
  );
}

/** Review schedule, history and mistakes for this word (only answered words reach this tab). */
function Activity({ data }: { data: Lexicon }) {
  const { t, lang: ui } = useT();
  const cjk = isCjk(data.lang) ? 'cjk' : '';
  const now = Date.now();
  return (
    <div className="space-y-5">
      <section>
        <h3 className="mb-1 font-semibold">{t('srsTitle')}</h3>
        {data.srs.length === 0 ? <p className="text-sm text-ink-soft">{t('srsNone')}</p> : (
          <ul className="space-y-1 text-sm">
            {data.srs.map((c) => (
              <li key={c.direction} className="flex justify-between gap-3">
                <span>{t(`srsDir_${c.direction}` as never)}</span>
                <span className="font-semibold">{c.suspended ? '–' : new Date(c.due).getTime() <= now ? t('srsDueNow') : day(c.due, ui)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h3 className="mb-1 font-semibold">{t('historyTitle')}</h3>
        {data.history.length === 0 ? <p className="text-sm text-ink-soft">{t('historyNone')}</p> : (
          <ol className="flex flex-wrap gap-1.5" aria-label={t('historyTitle')}>
            {data.history.slice(0, 12).map((h, i) => (
              <li key={i} className={`chip ${h.correct === true ? 'bg-good/20' : h.correct === false ? 'bg-bad/15' : ''}`}>
                {day(h.at, ui)} · {t(`history_${h.source}` as never)} · {h.correct === true ? t('historyRight') : h.correct === false ? t('historyWrong') : t('historyRevealed')}
              </li>
            ))}
          </ol>
        )}
      </section>
      {data.mistakes.length > 0 && (
        <section>
          <h3 className="mb-1 font-semibold">{t('mistakesTitle')}</h3>
          <ul className="space-y-1 text-sm">
            {data.mistakes.map((m, i) => (
              <li key={i}><span className="line-through decoration-bad">{m.answer}</span>{m.expected && <span className="text-ink-soft"> – {t('mistakesExpected')}: <span lang={data.lang} className={cjk}>{m.expected}</span></span>} <span className="text-xs text-ink-soft">({day(m.at, ui)})</span></li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

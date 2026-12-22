import { ReportProblem, WORD_PROBLEMS } from '../components/EvaluationNote';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useT, POS_LABEL } from '../lib/i18n';
import { api, ApiError } from '../lib/api';
import { useApi, useSession } from '../lib/session';
import { Mascot } from '../components/art';
import { Headword, LANG_NAME, LEVELS, LevelBadge, PageTitle, PosLabel, Segmented, Shell, Spinner, isCjk } from '../components/ui';
import { meanings, type Word } from '../components/play';
import { FavoriteButton, MemoryAidsPanel, Senses, invalidateLexicon, useLexicon, type Lexicon, type WordRef } from '../components/memory';
import { AddToCollection } from '../components/collections';
import { ReadingText, ReadingToggle } from '../components/reading';
import { SpeakButton } from '../components/practice/common';
import { getGrammar } from '../../shared/grammar';
import type { LangCode } from '../../shared/languages';

type Entry = Word & { firstSeen: string; timesSeen: number; timesCorrect: number; known: boolean; pendingToday: boolean; favorite?: boolean };

export default function Words() {
  const { t, n, lang: ui } = useT();
  const { me } = useSession();
  const [lang, setLang] = useState(me?.activeLang ?? '');
  const [level, setLevel] = useState('');
  const [pos, setPos] = useState('');
  const [q, setQ] = useState('');
  const [dq, setDq] = useState('');
  const [sort, setSort] = useState<'recent' | 'frequency' | 'alpha'>('recent');
  const [sp, setSp] = useSearchParams();
  const [openId, setOpenId] = useState<string | null>(sp.get('open'));
  const [favs, setFavs] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [cardMsg, setCardMsg] = useState('');
  useEffect(() => {
    const tm = setTimeout(() => setDq(q), 250);
    return () => clearTimeout(tm);
  }, [q]);
  const params = new URLSearchParams({ sort, ...(lang && { lang }), ...(level && { level }), ...(pos && { pos }), ...(dq && { q: dq }), ...(favs && { favorites: '1' }) });
  const { data, reload } = useApi<{ entries: Entry[] }>(`/dictionary?${params}`);
  const myLangs = me?.languages.map((l) => l.lang) ?? [];
  // /words?open=<id> opens an entry (from a clickable example sentence or a related word), even one not yet in the list
  const wanted = sp.get('open');
  useEffect(() => {
    if (wanted) setOpenId(wanted);
  }, [wanted]);
  const closeEntry = () => {
    setOpenId(null);
    if (sp.has('open')) setSp((p) => (p.delete('open'), p), { replace: true });
  };
  const inList = data?.entries.some((e) => e.id === openId) ?? false;
  const pick = (id: string) => (setCardMsg(''), setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id])));
  async function addCards() {
    try {
      await api('/practice/cards', { body: { vocabIds: picked } });
      picked.forEach(invalidateLexicon);
      setCardMsg(t('addedToFlashcards'));
    } catch (e) {
      setCardMsg(e instanceof ApiError && e.status === 404 ? t('flashcardsUnavailable') : e instanceof ApiError && e.code === 'word_pending_today' ? t('wordPendingToday') : t('flashcardsUnavailable'));
    }
  }

  return (
    <Shell>
      <PageTitle sub={data ? n(data.entries.length, 'word') : undefined}>{t('dictionary')}</PageTitle>
      <div className="mb-4 space-y-3">
        <label htmlFor="dq" className="sr-only">{t('search')}</label>
        <input id="dq" type="search" className="field" placeholder={t('search')} value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="flex flex-wrap gap-2">
          <select aria-label={t('languages')} className="rounded-full bg-white px-4 py-2 ring-1 ring-line" value={lang} onChange={(e) => (setLang(e.target.value), setLevel(''))}>
            <option value="">{t('allLanguages')}</option>
            {myLangs.map((l) => <option key={l} value={l}>{LANG_NAME[l]?.[ui]}</option>)}
          </select>
          <select aria-label={t('level')} className="rounded-full bg-white px-4 py-2 ring-1 ring-line" value={level} onChange={(e) => setLevel(e.target.value)} disabled={!lang}>
            <option value="">{t('allLevels')}</option>
            {(LEVELS[lang] ?? []).map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
          <select aria-label={t('grammar')} className="rounded-full bg-white px-4 py-2 ring-1 ring-line" value={pos} onChange={(e) => setPos(e.target.value)}>
            <option value="">{t('allClasses')}</option>
            {Object.keys(POS_LABEL).map((p) => <option key={p} value={p}>{POS_LABEL[p][ui]}</option>)}
          </select>
          <button type="button" className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 ring-1 ring-line aria-pressed:bg-accent aria-pressed:ring-ink" aria-pressed={favs} onClick={() => setFavs(!favs)}>
            <Star on={favs} />{t('favoritesOnly')}
          </button>
        </div>
        <Segmented label="Sort" value={sort} onChange={setSort} options={[{ value: 'recent', label: t('sortRecent') }, { value: 'frequency', label: t('sortFrequency') }, { value: 'alpha', label: t('sortAlpha') }]} />
      </div>

      {openId && data && !inList && (
        <section className="mb-6" aria-label={t('dictOpenFromText')}>
          <EntryPanel id={openId} onChange={reload} onClose={closeEntry} standalone />
        </section>
      )}
      {!data && <Spinner />}
      {data && data.entries.length === 0 && (
        <div className="flex items-center gap-4 rounded-[28px] bg-white/60 p-6 ring-1 ring-line">
          <Mascot mood="idle" size={64} />
          <p>{q || level || pos || favs ? t('noResults') : t('dictEmpty')}</p>
        </div>
      )}
      <ul className="divide-y divide-line rounded-[28px] bg-white ring-1 ring-line">
        {data?.entries.map((e) => (
          <li key={e.id} className="flex flex-wrap items-stretch">
            {!e.pendingToday ? (
              <label className="flex cursor-pointer items-center pl-4">
                <span className="sr-only">{t('selectWord')} {e.lemma}</span>
                <input type="checkbox" className="size-5 accent-ink" checked={picked.includes(e.id)} onChange={() => pick(e.id)} />
              </label>
            ) : <span className="w-9" aria-hidden="true" />}
            <button className="flex min-w-0 flex-1 items-center gap-3 px-4 py-4 sm:gap-4 text-left hover:bg-paper/60" aria-expanded={openId === e.id} onClick={() => (openId === e.id ? closeEntry() : setOpenId(e.id))}>
              <span className={`min-w-[5rem] text-2xl font-bold ${isCjk(e.lang) ? 'cjk' : ''}`}><Headword lemma={e.lemma} reading={e.reading} lang={e.lang} /></span>
              <span className="min-w-0 flex-1 truncate text-ink-soft">{e.pendingToday ? '· · ·' : meanings(e, me?.translationLang ?? 'en').slice(0, 2).join(', ')}</span>
              <span className="hidden text-sm text-ink-soft sm:inline"><PosLabel pos={e.pos} /></span>
              <LevelBadge level={e.level} source={e.levelSource} />
              {e.known && <span className="chip bg-accent">{t('known')}</span>}
              {e.favorite && <span title={t('favoritesOnly')}><Star on /></span>}
            </button>
            {openId === e.id && <div className="w-full"><EntryPanel id={e.id} onChange={reload} onClose={closeEntry} /></div>}
          </li>
        ))}
      </ul>
      {picked.length > 0 && (
        <div className="sticky bottom-[calc(env(safe-area-inset-bottom)+5rem)] z-10 mt-4 flex flex-wrap items-center gap-2 rounded-[24px] bg-ink p-3 text-paper shadow-lg sm:bottom-4" role="region" aria-label={t('selectedCount')}>
          <span className="px-2 font-semibold">{picked.length} {t('selectedCount')}</span>
          <Link to={`/practice?words=${picked.map(encodeURIComponent).join(',')}`} className="btn-ink !bg-accent !text-ink">{t('practiceSelected')}</Link>
          <button type="button" className="rounded-full px-4 py-2 font-semibold ring-1 ring-paper/50" onClick={addCards}>{t('addToFlashcards')}</button>
          <button type="button" className="ml-auto rounded-full px-3 py-2 text-sm underline" onClick={() => (setPicked([]), setCardMsg(''))}>{t('clearSelection')}</button>
          {cardMsg && <p role="status" className="w-full px-2 text-sm">{cardMsg}</p>}
        </div>
      )}
    </Shell>
  );
}

function Star({ on }: { on?: boolean }) {
  return <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.8z" fill={on ? 'var(--accent)' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /></svg>;
}

type TabId = 'overview' | 'examples' | 'grammar' | 'memory' | 'activity';
const TABS: TabId[] = ['overview', 'examples', 'grammar', 'memory', 'activity'];
const day = (iso: string, ui: string) => new Date(iso).toLocaleDateString(ui === 'sv' ? 'sv-SE' : 'en-GB', { day: 'numeric', month: 'short' });

/**
 * One dictionary entry: ticket header (word, reading, favourite, audio, primary meaning), actions, next review and
 * five sections. Everything is driven by GET /api/lexicon/:id, so it also works for words not yet in the user's list.
 */
function EntryPanel({ id, onChange, onClose, standalone = false }: { id: string; onChange: () => void; onClose: () => void; standalone?: boolean }) {
  const { t, lang: ui } = useT();
  const { me } = useSession();
  const tl = me?.translationLang ?? 'en';
  const { data, error, patch } = useLexicon(id);
  const [tab, setTab] = useState<TabId>('overview');
  const [editNote, setEditNote] = useState(0);
  const [msg, setMsg] = useState('');
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (standalone) panelRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [standalone, id]);
  useEffect(() => setTab('overview'), [id]);
  if (error) return <div className="px-5 pb-5" role="alert">{t('flashcardsUnavailable')}</div>;
  if (!data) return <div className="px-5 pb-5"><Spinner /></div>;
  const w = data.word as Word | null;
  const cjk = isCjk(data.lang);
  const sense = data.displaySenses[0];
  const examples = w?.examples?.length ? w.examples : w?.example ? [w.example] : [];
  const reload = () => (invalidateLexicon(id), onChange());

  async function toggleKnown() {
    setMsg('');
    try {
      await api(`/dictionary/${encodeURIComponent(id)}/known`, { body: { known: !data!.known } });
      patch({ known: !data!.known });
      reload();
    } catch (e) {
      setMsg(e instanceof ApiError && e.code === 'word_pending_today' ? t('wordPendingToday') : t('flashcardsUnavailable'));
    }
  }
  async function addCards() {
    setMsg('');
    try {
      await api('/practice/cards', { body: { vocabIds: [id] } });
      setMsg(t('addedToFlashcards'));
      reload();
    } catch (e) {
      setMsg(e instanceof ApiError && e.code === 'word_pending_today' ? t('wordPendingToday') : t('flashcardsUnavailable'));
    }
  }
  const goTab = (next: TabId) => (setTab(next), tabRefs.current[next]?.focus());
  const onTabKey = (e: React.KeyboardEvent, i: number) => {
    const to = e.key === 'ArrowRight' ? (i + 1) % TABS.length : e.key === 'ArrowLeft' ? (i + TABS.length - 1) % TABS.length : e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : -1;
    if (to >= 0) (e.preventDefault(), goTab(TABS[to]));
  };

  const due = data.nextReview;
  const dueNow = due ? new Date(due).getTime() <= Date.now() : false;
  const gloss = !data.pending && sense ? (tl === 'sv' && sense.sv?.length ? sense.sv : sense.en) : [];
  const glossEnglish = tl === 'sv' && sense && !sense.sv?.length;
  const senseNote = sense?.note?.[ui] ?? sense?.note?.en;

  return (
    <div ref={panelRef} className={`${standalone ? 'rounded-[28px] ring-1 ring-line' : ''} space-y-5 bg-paper/50 px-4 pb-6 pt-4 sm:px-6`}>
      {/* ticket header */}
      <header className="ticket px-5 pb-7 pt-5 sm:px-7">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 lang={data.lang} className={`text-[clamp(2.4rem,11vw,3.6rem)] font-extrabold leading-[1.05] [overflow-wrap:anywhere] ${cjk ? 'cjk' : ''}`}>
              {data.lemma}
              {w?.traditional && w.traditional !== data.lemma && <span className="ml-3 align-middle text-[0.35em] font-semibold opacity-60">{w.traditional}</span>}
            </h2>
            {data.reading && data.reading !== data.lemma && <p className="mt-0.5 text-xl font-semibold text-accent">{data.reading}</p>}
          </div>
          <button type="button" className="grid size-11 shrink-0 place-items-center rounded-full ring-2 ring-white/40 hover:bg-white/10" onClick={onClose} aria-label={t('dictBack')}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <span className="rounded-full bg-white/15 px-3 py-1 font-semibold"><PosLabel pos={sense?.pos ?? data.pos} /></span>
          <span className="rounded-full bg-white/15 px-3 py-1 font-semibold">{data.level}{data.levelSource === 'estimated' ? ' ≈' : ''}</span>
          {data.known && <span className="rounded-full bg-accent px-3 py-1 font-semibold text-ink">{t('known')}</span>}
        </div>
        {data.pending ? <p className="mt-4 text-lg text-white/80">{t('dictPending')}</p> : (
          <div className="mt-4">
            <p className="text-[clamp(1.4rem,6vw,2rem)] font-bold leading-tight">{gloss.join(', ') || '–'}</p>
            {glossEnglish && <p className="text-xs text-white/70">{t('senseEnglishOnlyShort')}</p>}
            {senseNote && <p className="mt-1 text-white/80"><span lang={data.lang} className={cjk ? 'cjk' : ''}>{senseNote}</span></p>}
          </div>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <HeaderFavorite vocabId={id} onChange={onChange} />
          {!data.pending && <SpeakOnInk text={data.lemma} lang={data.lang} />}
        </div>
      </header>

      {/* actions and next review */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-start gap-2">
          {!data.pending && <Link to={`/practice?words=${encodeURIComponent(id)}`} className="btn-ink min-h-11">{t('dictPractice')}</Link>}
          {!data.pending && <AddToCollection vocabId={id} lang={data.lang} buttonClass="btn-ghost min-h-11" onDone={onChange} />}
          <button type="button" className="btn-ghost min-h-11" onClick={() => (setTab('memory'), setEditNote((n) => n + 1))}>{data.note && (data.note.note || data.note.mnemonic) ? t('dictEditNote') : t('dictAddNote')}</button>
          {!data.pending && (
            <button type="button" className="btn-ghost min-h-11" aria-pressed={data.known} onClick={toggleKnown}>
              {data.known ? <>{t('dictKnownOn')} · <span className="underline">{t('dictKnownUndo')}</span></> : t('dictKnown')}
            </button>
          )}
        </div>
        {!data.pending && (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            {due ? <><span className="text-ink-soft">{t('dictNextReview')}:</span> <span className="font-semibold">{dueNow ? t('srsDueNow') : day(due, ui)}</span></>
              : <><span className="text-ink-soft">{t('dictNotInCards')}</span> <button type="button" className="btn-quiet !px-0 !py-1" onClick={addCards}>{t('dictAddCards')}</button></>}
          </p>
        )}
        {msg && <p role="status" className="text-sm font-semibold">{msg}</p>}
      </div>

      {/* tabs */}
      <div>
        <div role="tablist" aria-label={t('dictTabs')} className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
          {TABS.map((id2, i) => (
            <button
              key={id2} ref={(el) => { tabRefs.current[id2] = el; }} role="tab" id={`${id}-tab-${id2}`} aria-selected={tab === id2} aria-controls={`${id}-panel-${id2}`} tabIndex={tab === id2 ? 0 : -1}
              onClick={() => setTab(id2)} onKeyDown={(e) => onTabKey(e, i)}
              className={`min-h-11 shrink-0 rounded-full px-4 py-2 text-sm font-semibold ring-1 ring-line transition-colors ${tab === id2 ? 'bg-ink text-white ring-ink' : 'bg-white hover:bg-paper-deep'}`}
            >{t(`dictTab_${id2}` as never)}</button>
          ))}
        </div>
        <div role="tabpanel" id={`${id}-panel-${tab}`} aria-labelledby={`${id}-tab-${tab}`} tabIndex={0} className="mt-3 rounded-[24px] bg-white p-4 ring-1 ring-line sm:p-5">
          {data.pending && tab !== 'memory' ? <p className="text-ink-soft">{t('dictPending')}</p> : (
            <>
              {tab === 'overview' && <Overview data={data} w={w} tl={tl} />}
              {tab === 'examples' && <ExamplesTab data={data} examples={examples} tl={tl} />}
              {tab === 'grammar' && <GrammarTab data={data} w={w} />}
              {tab === 'memory' && <MemoryAidsPanel vocabId={id} startEditing={editNote} />}
              {tab === 'activity' && <Activity data={data} />}
            </>
          )}
        </div>
        {!data.pending && <div className="px-1"><ReportProblem key={id} vocabId={id} exercise="dictionary" categories={WORD_PROBLEMS} label={t('rpProblem')} /></div>}
      </div>
    </div>
  );
}

function HeaderFavorite({ vocabId, onChange }: { vocabId: string; onChange: () => void }) {
  // the shared FavoriteButton on a dark ticket
  return <FavoriteButton vocabId={vocabId} onChange={onChange} className="!bg-white !text-ink !ring-white min-h-11" />;
}
function SpeakOnInk({ text, lang }: { text: string; lang: string }) {
  const { t } = useT();
  return <span className="[&_button]:!bg-white [&_button]:!text-ink [&_button]:!ring-white"><SpeakButton text={text} lang={lang} label={t('dictListen')} /></span>;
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
  const extraGlosses = data.displaySenses.length === 1 ? [] : [];
  void extraGlosses;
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
          <h3 className="mb-1 text-sm font-bold uppercase tracking-wide text-ink-soft">{s.title}</h3>
          {s.help && <p className="mb-1.5 text-xs text-ink-soft">{s.help}</p>}
          <RelList list={s.list} lang={data.lang} kind={s.kind} />
        </section>
      ))}
      {sections.length === 0 && rest.length === 0 && null}
    </div>
  );
}

function RelList({ list, lang, kind }: { list: WordRef[]; lang: string; kind: string }) {
  const { t } = useT();
  return (
    <ul className="flex flex-wrap gap-2">
      {list.map((w) => (
        <li key={w.id}>
          <Link to={`/words?open=${encodeURIComponent(w.id)}`} className="block min-h-11 rounded-2xl bg-paper px-3 py-2 ring-1 ring-line hover:ring-ink">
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
            <li key={ex.source + i} className="rounded-2xl bg-paper-deep/50 p-3">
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
          <h3 className="mb-1 text-sm font-bold uppercase tracking-wide text-ink-soft">{t('personalExamplesTitle')}</h3>
          <ul className="space-y-2">
            {mine.map((s) => (
              <li key={s.id} className="rounded-2xl bg-white p-3 ring-1 ring-line">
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

const TENSE_FALLBACK: Record<string, { en: string; sv: string }> = {};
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
  void TENSE_FALLBACK;
  return (
    <div className="space-y-5">
      {empty && <p className="text-ink-soft">{t('dictNoGrammar')}</p>}
      {sensesWithNotes.length > 0 && (
        <section>
          <h3 className="mb-1 text-sm font-bold uppercase tracking-wide text-ink-soft">{t('senseNoteLabel')}</h3>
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
        <h3 className="mb-1 text-sm font-bold uppercase tracking-wide text-ink-soft">{t('srsTitle')}</h3>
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
        <h3 className="mb-1 text-sm font-bold uppercase tracking-wide text-ink-soft">{t('historyTitle')}</h3>
        {data.history.length === 0 ? <p className="text-sm text-ink-soft">{t('historyNone')}</p> : (
          <ol className="flex flex-wrap gap-1.5" aria-label={t('historyTitle')}>
            {data.history.slice(0, 12).map((h, i) => (
              <li key={i} className={`chip !py-0.5 text-xs ${h.correct === true ? 'bg-good/20' : h.correct === false ? 'bg-bad/15' : ''}`}>
                {day(h.at, ui)} · {t(`history_${h.source}` as never)} · {h.correct === true ? t('historyRight') : h.correct === false ? t('historyWrong') : t('historyRevealed')}
              </li>
            ))}
          </ol>
        )}
      </section>
      {data.mistakes.length > 0 && (
        <section>
          <h3 className="mb-1 text-sm font-bold uppercase tracking-wide text-ink-soft">{t('mistakesTitle')}</h3>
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

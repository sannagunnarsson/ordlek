import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useT, POS_LABEL } from '../lib/i18n';
import { api, ApiError } from '../lib/api';
import { useApi, useSession } from '../lib/session';
import { Mascot } from '../components/art';
import { Headword, LANG_NAME, LEVELS, LevelBadge, PageTitle, PosLabel, Segmented, Shell, Spinner, isCjk } from '../components/ui';
import { WordDetails, meanings, type Word } from '../components/play';
import { FavoriteButton, invalidateLexicon, useLexicon, type WordRef } from '../components/memory';

type Entry = Word & { firstSeen: string; timesSeen: number; timesCorrect: number; known: boolean; pendingToday: boolean; favorite?: boolean };

export default function Words() {
  const { t, lang: ui } = useT();
  const { me } = useSession();
  const [lang, setLang] = useState(me?.activeLang ?? '');
  const [level, setLevel] = useState('');
  const [pos, setPos] = useState('');
  const [q, setQ] = useState('');
  const [dq, setDq] = useState('');
  const [sort, setSort] = useState<'recent' | 'frequency' | 'alpha'>('recent');
  const [openId, setOpenId] = useState<string | null>(null);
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
      <PageTitle sub={data ? `${data.entries.length} ${t('navWords').toLowerCase()}` : undefined}>{t('dictionary')}</PageTitle>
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
            <button className="flex min-w-0 flex-1 items-center gap-3 px-4 py-4 sm:gap-4 text-left hover:bg-paper/60" aria-expanded={openId === e.id} onClick={() => setOpenId(openId === e.id ? null : e.id)}>
              <span className={`min-w-[5rem] text-2xl font-bold ${isCjk(e.lang) ? 'cjk' : ''}`}><Headword lemma={e.lemma} reading={e.reading} lang={e.lang} /></span>
              <span className="min-w-0 flex-1 truncate text-ink-soft">{e.pendingToday ? '· · ·' : meanings(e, me?.translationLang ?? 'en').slice(0, 2).join(', ')}</span>
              <span className="hidden text-sm text-ink-soft sm:inline"><PosLabel pos={e.pos} /></span>
              <LevelBadge level={e.level} source={e.levelSource} />
              {e.known && <span className="chip bg-accent">{t('known')}</span>}
              {e.favorite && <span title={t('favoritesOnly')}><Star on /></span>}
            </button>
            {openId === e.id && <div className="w-full"><EntryDetail id={e.id} onChange={reload} /></div>}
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

function EntryDetail({ id, onChange }: { id: string; onChange: () => void }) {
  const { t } = useT();
  const { data, reload } = useApi<{ entry: Entry; sentences: { id: string; text: string; intended_translation: string; day: string }[]; sources: { id: string; name: string; url: string; license: string }[] }>(`/dictionary/${encodeURIComponent(id)}`);
  if (!data) return <div className="px-5 pb-5"><Spinner /></div>;
  const e = data.entry;
  async function toggle() {
    await api(`/dictionary/${encodeURIComponent(id)}/known`, { body: { known: !e.known } });
    reload();
    onChange();
  }
  return (
    <div className="space-y-4 bg-paper/50 px-5 pb-6 pt-2">
      {e.translations ? <WordDetails word={e} /> : null}
      {e.pendingToday ? <p className="text-sm text-ink-soft">{t('wordPendingToday')}</p> : (
        <div className="flex flex-wrap gap-2">
          <button className="btn-ghost" onClick={toggle}>{e.known ? t('unmarkKnown') : t('markKnown')}</button>
          <FavoriteButton vocabId={id} onChange={onChange} />
        </div>
      )}
      {!e.pendingToday && <LexiconPanels id={id} lang={e.lang} />}
      {data.sentences.length > 0 && (
        <div>
          <p className="mb-1 text-sm text-ink-soft">{t('yourSentences')}</p>
          <ul className="space-y-2">
            {data.sentences.map((s) => (
              <li key={s.id} className="rounded-2xl bg-white p-3">
                <p lang={e.lang} className={isCjk(e.lang) ? 'cjk' : ''}>{s.text}</p>
                <p className="text-sm text-ink-soft">{s.intended_translation} · {s.day}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
      <details className="text-xs text-ink-soft">
        <summary className="cursor-pointer font-semibold">{t('sourcesTitle')}</summary>
        <ul className="mt-1 space-y-0.5">
          {data.sources.map((s) => <li key={s.id}><a className="underline" href={s.url} target="_blank" rel="noreferrer">{s.name}</a> ({s.license})</li>)}
        </ul>
      </details>
    </div>
  );
}

function Star({ on }: { on?: boolean }) {
  return <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.8z" fill={on ? 'var(--color-accent)' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /></svg>;
}

const day = (iso: string, ui: string) => new Date(iso).toLocaleDateString(ui === 'sv' ? 'sv-SE' : 'en-GB', { day: 'numeric', month: 'short' });

/** Review schedule, history, mistakes and related words from /api/lexicon/:id (only for answered words). */
function LexiconPanels({ id, lang }: { id: string; lang: string }) {
  const { t, lang: ui } = useT();
  const { data } = useLexicon(id);
  if (!data || data.pending) return null;
  const cjk = isCjk(lang) ? 'cjk' : '';
  const now = Date.now();
  const Words = ({ title, list, kind }: { title: string; list: WordRef[]; kind: 'related' | 'similar' }) => list.length === 0 ? null : (
    <section>
      <h3 className="mb-1 text-sm font-semibold">{title}</h3>
      <ul className="flex flex-wrap gap-2">
        {list.map((w) => (
          <li key={w.id} className="rounded-2xl bg-white px-3 py-2 ring-1 ring-line">
            <span lang={lang} className={`font-bold ${cjk}`}>{w.lemma}</span>
            {w.reading && w.reading !== w.lemma && <span className="ml-1 text-sm text-ink-soft">{w.reading}</span>}
            {w.gloss.length > 0 && <span className="ml-1 text-sm">{w.gloss.slice(0, 2).join(', ')}</span>}
            <span className="block text-xs text-ink-soft">{t(`${kind}_${w.reason}` as never)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
  return (
    <div className="space-y-4">
      <section>
        <h3 className="mb-1 text-sm font-semibold">{t('srsTitle')}</h3>
        {data.srs.length === 0 ? <p className="text-sm text-ink-soft">{t('srsNone')}</p> : (
          <ul className="space-y-1 text-sm">
            {data.srs.map((c) => (
              <li key={c.direction} className="flex justify-between gap-3">
                <span>{t(`srsDir_${c.direction}` as never)}</span>
                <span className="font-semibold">{new Date(c.due).getTime() <= now ? t('srsDueNow') : day(c.due, ui)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h3 className="mb-1 text-sm font-semibold">{t('historyTitle')}</h3>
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
          <h3 className="mb-1 text-sm font-semibold">{t('mistakesTitle')}</h3>
          <ul className="space-y-1 text-sm">
            {data.mistakes.map((m, i) => (
              <li key={i}><span className="line-through decoration-bad">{m.answer}</span>{m.expected && <span className="text-ink-soft"> – {t('mistakesExpected')}: <span lang={lang} className={cjk}>{m.expected}</span></span>} <span className="text-xs text-ink-soft">({day(m.at, ui)})</span></li>
            ))}
          </ul>
        </section>
      )}
      <Words title={t('relatedTitle')} list={data.related} kind="related" />
      <Words title={t('similarTitle')} list={data.similar} kind="similar" />
    </div>
  );
}

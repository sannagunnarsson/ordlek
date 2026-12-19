import { useEffect, useState } from 'react';
import { useT } from '../../lib/i18n';
import { api } from '../../lib/api';
import { isImeComposing } from '../input/composition';
import { Headword } from '../ui';
import type { Word } from '../play';
import type { Overview } from './types';

/** Own word sets: create, fill from the words you have met, practise from the setup screen. */
export function Collections({ lang, collections, reload }: { lang: string; collections: Overview['collections']; reload: () => void }) {
  const { t, n } = useT();
  const [name, setName] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [words, setWords] = useState<Word[]>([]);
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Word[]>([]);
  const [confirm, setConfirm] = useState<string | null>(null);

  const load = async (id: string) => setWords((await api<{ words: Word[] }>(`/practice/collections/${id}`)).words);
  useEffect(() => { if (open) void load(open); }, [open]);
  useEffect(() => {
    if (!open || !q.trim()) return setFound([]);
    const h = setTimeout(async () => setFound((await api<{ entries: Word[] }>(`/dictionary?lang=${lang}&q=${encodeURIComponent(q.trim())}`)).entries.slice(0, 8)), 250);
    return () => clearTimeout(h);
  }, [q, open, lang]);

  const create = async () => {
    if (!name.trim()) return;
    const c = await api<{ id: string }>('/practice/collections', { body: { name: name.trim(), lang } });
    setName('');
    reload();
    setOpen(c.id);
  };
  const add = async (id: string, vid: string) => { await api(`/practice/collections/${id}/items`, { body: { vocabIds: [vid] } }); await load(id); reload(); };
  const remove = async (id: string, vid: string) => { await api(`/practice/collections/${id}/items/${encodeURIComponent(vid)}`, { method: 'DELETE', body: {} }); await load(id); reload(); };

  return (
    <details className="panel p-4">
      <summary className="cursor-pointer font-semibold">{t('prCollections')} · {collections.length}</summary>
      <p className="mt-2 text-sm text-ink-soft">{t('prCollectionsHelp')}</p>
      <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); void create(); }}>
        <input className="field !py-2 text-base" value={name} maxLength={40} aria-label={t('prNewCollection')} placeholder={t('prNewCollection')} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && isImeComposing(e)) e.preventDefault(); }} />
        <button className="btn-ink shrink-0" disabled={!name.trim()}>{t('prCreate')}</button>
      </form>
      <ul className="mt-3 space-y-2">
        {collections.map((c) => (
          <li key={c.id} className="rounded-2xl bg-white/70 p-3 ring-1 ring-line">
            <div className="flex items-center justify-between gap-2">
              <p className="min-w-0 break-words font-bold">{c.name} <span className="font-normal text-ink-soft">· {n(c.n, 'word')}</span></p>
              <div className="flex shrink-0 gap-1">
                <button type="button" className="btn-quiet" aria-expanded={open === c.id} onClick={() => setOpen(open === c.id ? null : c.id)}>{open === c.id ? t('prClose') : t('prManage')}</button>
                {confirm === c.id
                  ? <button type="button" className="btn-quiet text-bad" onClick={async () => { await api(`/practice/collections/${c.id}`, { method: 'DELETE', body: {} }); setConfirm(null); setOpen(null); reload(); }}>{t('prDelete')}?</button>
                  : <button type="button" className="btn-quiet" onClick={() => setConfirm(c.id)}>{t('prDelete')}</button>}
              </div>
            </div>
            {open === c.id && (
              <div className="mt-3 space-y-3">
                <ul className="flex flex-wrap gap-2">
                  {words.map((w) => (
                    <li key={w.id} className="chip">
                      <Headword lemma={w.lemma} lang={w.lang} />
                      <button type="button" className="ml-1 px-1 font-bold" aria-label={`${t('prRemove')} ${w.lemma}`} onClick={() => void remove(c.id, w.id)}>×</button>
                    </li>
                  ))}
                </ul>
                <div>
                  <label className="label" htmlFor={`cs-${c.id}`}>{t('prAddWords')}</label>
                  <input id={`cs-${c.id}`} className="field !py-2 text-base" value={q} placeholder={t('prSearchWords')} onChange={(e) => setQ(e.target.value)} />
                  {q.trim() && found.length === 0 && <p className="mt-1 text-sm text-ink-soft">{t('prNoResults')}</p>}
                  <ul className="mt-2 space-y-1">
                    {found.filter((w) => !words.some((x) => x.id === w.id)).map((w) => (
                      <li key={w.id} className="flex items-center justify-between gap-2">
                        <Headword lemma={w.lemma} reading={w.reading} lang={w.lang} className="font-bold" />
                        <button type="button" className="btn-ghost min-h-9 px-3 py-1" onClick={() => void add(c.id, w.id)}>{t('prAddWords')}</button>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

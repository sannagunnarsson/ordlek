// "Lägg till i samling": pick one of the user's practice collections (or make a new one) for a word.
// Uses the existing endpoints GET/POST /api/practice/collections and POST /api/practice/collections/:id/items.
import { useId, useState } from 'react';
import { useT } from '../lib/i18n';
import { api, ApiError } from '../lib/api';

interface Collection { id: string; name: string; lang: string; n: number }

export function AddToCollection({ vocabId, lang, buttonClass = 'btn-ghost', onDone }: { vocabId: string; lang: string; buttonClass?: string; onDone?: () => void }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<Collection[] | null>(null);
  const [name, setName] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const uid = useId();

  const toggle = async () => {
    const next = !open;
    setOpen(next);
    setMsg(null);
    if (next && !list) {
      try {
        setList((await api<{ collections: Collection[] }>('/practice/collections')).collections.filter((c) => c.lang === lang));
      } catch {
        setList([]);
        setMsg({ ok: false, text: t('collError') });
      }
    }
  };
  const fail = (e: unknown) => setMsg({ ok: false, text: e instanceof ApiError && e.code === 'too_many_collections' ? t('collFull') : t('collError') });
  const addTo = async (c: Collection) => {
    setBusy(true);
    try {
      const r = await api<{ added: number }>(`/practice/collections/${encodeURIComponent(c.id)}/items`, { body: { vocabIds: [vocabId] } });
      setMsg({ ok: true, text: `${r.added ? t('collAddedTo') : t('collAlready')} ${c.name}` });
      setList((l) => l && l.map((x) => (x.id === c.id ? { ...x, n: x.n + r.added } : x)));
      onDone?.();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const create = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      const c = await api<{ id: string; name: string; lang: string }>('/practice/collections', { body: { name: name.trim(), lang, vocabIds: [vocabId] } });
      setList((l) => [...(l ?? []), { ...c, n: 1 }]);
      setName('');
      setMsg({ ok: true, text: `${t('collAddedTo')} ${c.name}` });
      onDone?.();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-w-0">
      <button type="button" className={buttonClass} aria-expanded={open} aria-controls={`${uid}-panel`} onClick={toggle}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><path d="M12 10v6M9 13h6" /></svg>
        {t('dictAddCollection')}
      </button>
      {open && (
        <div id={`${uid}-panel`} role="group" aria-label={t('collTitle')} className="mt-2 w-full space-y-2 rounded-2xl bg-white p-3 ring-1 ring-line sm:min-w-[16rem]">
          {list === null ? <p className="text-sm text-ink-soft">{t('loading')}</p> : list.length === 0 ? <p className="text-sm text-ink-soft">{t('collNone')}</p> : (
            <ul className="flex flex-wrap gap-2">
              {list.map((c) => (
                <li key={c.id}>
                  <button type="button" disabled={busy} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-paper px-4 py-2 text-sm font-semibold ring-1 ring-line hover:ring-ink disabled:opacity-60" onClick={() => addTo(c)}>
                    {c.name} <span className="text-ink-soft">{c.n}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <form onSubmit={create} className="flex flex-wrap items-end gap-2">
            <div className="min-w-[8rem] flex-1">
              <label className="label" htmlFor={`${uid}-n`}>{t('collNew')}</label>
              <input id={`${uid}-n`} className="field" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder={t('collNameLabel')} />
            </div>
            <button type="submit" className="btn-ink min-h-11" disabled={busy || !name.trim()}>{t('collCreate')}</button>
          </form>
          {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-sm font-semibold ${msg.ok ? 'text-good' : 'text-bad'}`}>{msg.text}</p>}
        </div>
      )}
    </div>
  );
}

import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { useT } from '../lib/i18n';
import { api, ApiError } from '../lib/api';
import { useApi, useSession } from '../lib/session';
import { Mascot } from '../components/art';
import { ErrorNote, LANG_NAME, LEVELS, PageTitle, Segmented, Shell, Spinner } from '../components/ui';

interface GroupRow { id: string; name: string; role: string; members: number; lang: string | null; word_mode: string }
interface Invite { id: string; groupName: string; invitedBy: string }

export default function Groups() {
  const { t, err, n, lang: ui } = useT();
  const nav = useNavigate();
  const { data, error, reload } = useApi<{ groups: GroupRow[]; invites: Invite[] }>('/groups');
  const [code, setCode] = useState('');
  const [creating, setCreating] = useState(false);
  const [fail, setFail] = useState<string | null>(null);

  async function join(e: FormEvent) {
    e.preventDefault();
    setFail(null);
    try {
      const r = await api<{ id: string }>('/groups/join', { body: { code } });
      nav(`/groups/${r.id}`);
    } catch (e2) {
      setFail((e2 as ApiError).code);
    }
  }
  async function answerInvite(id: string, accept: boolean) {
    try {
      const r = await api<{ groupId: string }>(`/invites/${id}`, { body: { accept } });
      if (accept) nav(`/groups/${r.groupId}`);
      else reload();
    } catch (e2) {
      setFail((e2 as ApiError).code);
    }
  }

  return (
    <Shell>
      <PageTitle art={<Mascot mood="wave" size={72} />}>{t('groups')}</PageTitle>
      {error && <ErrorNote code={error.code} onRetry={reload} />}
      {!data && !error && <Spinner />}
      {data && (
        <>
          {data.invites.length > 0 && (
            <section className="mb-8">
              <h2 className="mb-3 text-xl font-bold">{t('pendingInvites')}</h2>
              <ul className="space-y-2">
                {data.invites.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center gap-3 rounded-[24px] bg-accent/50 p-4 ring-2 ring-ink">
                    <p className="flex-1"><strong>{i.groupName}</strong> <span className="text-ink-soft">· {i.invitedBy}</span></p>
                    <button className="btn-ink" onClick={() => answerInvite(i.id, true)}>{t('accept')}</button>
                    <button className="btn-quiet" onClick={() => answerInvite(i.id, false)}>{t('decline')}</button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {data.groups.length === 0 && !creating && <p className="mb-6 text-lg text-ink-soft">{t('noGroupsYet')}</p>}
          <ul className="mb-8 space-y-3">
            {data.groups.map((g) => (
              <li key={g.id}>
                <Link to={`/groups/${g.id}`} data-lang={g.lang ?? undefined} className="flex items-center gap-4 rounded-[28px] bg-paper p-5 ring-2 ring-ink transition hover:-translate-y-0.5">
                  <span className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-accent text-2xl font-extrabold">{g.name.slice(0, 1).toUpperCase()}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xl font-bold">{g.name}</span>
                    <span className="text-sm text-ink-soft">
                      {n(g.members, 'member')} · {g.lang ? LANG_NAME[g.lang][ui] : ui === 'sv' ? 'blandade språk' : 'mixed languages'}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>

          {creating ? (
            <CreateGroup onCancel={() => setCreating(false)} onCreated={(id) => nav(`/groups/${id}`)} />
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <button className="btn-ink py-4 text-lg" onClick={() => setCreating(true)}>{t('newGroup')}</button>
              <form onSubmit={join} className="flex gap-2">
                <label htmlFor="code" className="sr-only">{t('inviteCode')}</label>
                <input id="code" className="field py-3 text-base uppercase tracking-widest" placeholder={t('inviteCode')} value={code} onChange={(e) => setCode(e.target.value)} maxLength={16} />
                <button className="btn-ghost shrink-0" disabled={code.trim().length < 4}>{t('join')}</button>
              </form>
            </div>
          )}
          {fail && <p role="alert" className="mt-3 text-bad">{err(fail)}</p>}
        </>
      )}
    </Shell>
  );
}

export function GroupSettingsForm({ initial, submitLabel, onSubmit, onCancel }: {
  initial: { name: string; wordMode: 'shared' | 'individual'; allowMixedLanguages: boolean; allowMixedLevels: boolean; lang: string | null; level: string | null };
  submitLabel: string; onSubmit: (v: typeof initial) => Promise<void>; onCancel?: () => void;
}) {
  const { t, err, lang: ui } = useT();
  const [v, setV] = useState(initial);
  const [fail, setFail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const shared = v.wordMode === 'shared';
  const needsLang = !v.allowMixedLanguages || shared;
  const needsLevel = shared || !v.allowMixedLevels;
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFail(null);
    try {
      await onSubmit({ ...v, lang: needsLang ? v.lang : null, level: needsLevel ? v.level : null, allowMixedLanguages: shared ? false : v.allowMixedLanguages });
    } catch (e2) {
      setFail((e2 as ApiError).code);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="space-y-5 rounded-[28px] bg-white p-5 ring-2 ring-ink sm:p-6">
      <div>
        <label className="label" htmlFor="gname">{t('groupName')}</label>
        <input id="gname" className="field" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} maxLength={40} required />
      </div>
      <div>
        <p className="label">{t('wordMode')}</p>
        <Segmented label={t('wordMode')} value={v.wordMode} onChange={(w) => setV({ ...v, wordMode: w, allowMixedLanguages: w === 'shared' ? false : v.allowMixedLanguages })}
          options={[{ value: 'individual', label: t('wordModeIndividual') }, { value: 'shared', label: t('wordModeShared') }]} />
      </div>
      <label className={`flex items-center gap-3 ${shared ? 'opacity-50' : ''}`}>
        <input type="checkbox" className="h-5 w-5 accent-ink" checked={v.allowMixedLanguages && !shared} disabled={shared} onChange={(e) => setV({ ...v, allowMixedLanguages: e.target.checked })} />
        {t('mixedLanguages')}
      </label>
      {shared && <p className="-mt-3 text-sm text-ink-soft">{err('shared_words_require_single_language').split('.')[0]}.</p>}
      <label className="flex items-center gap-3">
        <input type="checkbox" className="h-5 w-5 accent-ink" checked={v.allowMixedLevels} onChange={(e) => setV({ ...v, allowMixedLevels: e.target.checked })} />
        {t('mixedLevels')}
      </label>
      {needsLang && (
        <div>
          <label className="label" htmlFor="glang">{t('groupLanguage')}</label>
          <select id="glang" className="field" value={v.lang ?? ''} onChange={(e) => setV({ ...v, lang: e.target.value || null, level: null })} required>
            <option value="">—</option>
            {Object.keys(LANG_NAME).map((l) => <option key={l} value={l}>{LANG_NAME[l][ui]}</option>)}
          </select>
        </div>
      )}
      {needsLevel && v.lang && (
        <div>
          <label className="label" htmlFor="glevel">{t('groupLevel')}</label>
          <select id="glevel" className="field" value={v.level ?? ''} onChange={(e) => setV({ ...v, level: e.target.value || null })} required>
            <option value="">—</option>
            {LEVELS[v.lang].map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
        </div>
      )}
      {fail && <p role="alert" className="text-bad">{err(fail)}</p>}
      <div className="flex gap-3">
        {onCancel && <button type="button" className="btn-ghost" onClick={onCancel}>{t('back')}</button>}
        <button className="btn-ink" disabled={busy || !v.name.trim()}>{submitLabel}</button>
      </div>
    </form>
  );
}

function CreateGroup({ onCancel, onCreated }: { onCancel: () => void; onCreated: (id: string) => void }) {
  const { t } = useT();
  const { me } = useSession();
  const myLang = me?.activeLang ?? null;
  return (
    <GroupSettingsForm
      initial={{ name: '', wordMode: 'individual', allowMixedLanguages: true, allowMixedLevels: true, lang: myLang, level: me?.languages.find((l) => l.lang === myLang)?.level ?? null }}
      submitLabel={t('create')} onCancel={onCancel}
      onSubmit={async (v) => {
        const g = await api<{ id: string }>('/groups', { body: { ...v, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone } });
        onCreated(g.id);
      }}
    />
  );
}

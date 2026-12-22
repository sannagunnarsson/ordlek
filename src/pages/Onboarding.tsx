import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useT, type Key } from '../lib/i18n';
import { api, ApiError } from '../lib/api';
import { fill } from '../lib/fill';
import { useSession } from '../lib/session';
import { LangMotif } from '../components/art';
import { Icon } from '../components/kit';
import { LANG_NAME, LEVELS, Segmented } from '../components/ui';
import { Placement } from '../components/Placement';

/** Two questions: which language, and how much of it. What answers are written in is guessed from the app's language. */
export default function Onboarding() {
  const { t, err, lang: ui } = useT();
  const { me, setMe } = useSession();
  const nav = useNavigate();
  const [step, setStep] = useState(0);
  const [lang, setLang] = useState<string>(me?.languages[0]?.lang ?? '');
  const [level, setLevel] = useState('');
  const [setBy, setSetBy] = useState<'manual' | 'placement'>('manual');
  const [placing, setPlacing] = useState(false);
  const [tl, setTl] = useState<'en' | 'sv' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Someone who learns Swedish does not translate into Swedish.
  const into = tl ?? (lang === 'sv' ? 'en' : ui);

  async function finish() {
    setBusy(true);
    setError(null);
    try {
      await api(`/me/languages/${lang}`, { method: 'PUT', body: { level, setBy } });
      setMe(await api('/me', { method: 'PATCH', body: { activeLang: lang, translationLang: into, onboarded: true, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone } }));
      nav('/today', { replace: true });
    } catch (e) {
      setError((e as ApiError).code);
      setBusy(false);
    }
  }
  const back = () => { if (placing) setPlacing(false); else setStep(0); };

  return (
    <main data-lang={lang || undefined} className="min-h-dvh bg-paper">
      <div className="mx-auto flex min-h-dvh max-w-[620px] flex-col px-5 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <div className="mb-5 flex min-h-11 items-center gap-1">
          {step > 0 && <button type="button" className="btn-icon -ml-2.5" onClick={back} aria-label={t('back')}><Icon name="back" /></button>}
          <span className="flex-1 text-xl font-extrabold tracking-tight">{t('appName')}</span>
          <span className="meta">{fill(t('obStep'), { a: step + 1, b: 2 })}</span>
        </div>

        {step === 0 && (
          <>
            <h1 className="h1 mb-5">{t('onbWhich')}</h1>
            <div role="group" aria-label={t('onbWhich')} className="grid grid-cols-2 gap-3 pb-6">
              {Object.keys(LANG_NAME).map((l) => (
                <button key={l} type="button" aria-pressed={lang === l} data-lang={l} onClick={() => { if (l !== lang) setLevel(''); setLang(l); setStep(1); window.scrollTo(0, 0); }}
                  className="min-w-0 rounded-[1.375rem] bg-paper-deep/60 p-4 text-left transition-colors hover:bg-paper-deep">
                  <LangMotif lang={l} className="mb-2 h-14 w-full" />
                  <span className="block text-lg font-bold leading-tight [overflow-wrap:anywhere]">{LANG_NAME[l][ui]}</span>
                  <span lang={l} className="text-ink-soft">{LANG_NAME[l].native}</span>
                </button>
              ))}
            </div>
          </>
        )}

        {step === 1 && (
          <>
            <h1 className="h1">{t('onbLevel')}</h1>
            <p className="mb-5 mt-1 text-ink-soft">{LANG_NAME[lang][ui]}. {t('onbLevelHelp')}</p>
            {placing ? <div className="pb-8"><Placement lang={lang} onResult={(l) => { setLevel(l); setSetBy('placement'); setPlacing(false); }} /></div> : (
              <>
                <div role="radiogroup" aria-label={t('onbLevel')} className="surface divide-y divide-line overflow-hidden">
                  {LEVELS[lang].map((l, i) => (
                    <label key={l} className={`flex min-h-14 cursor-pointer items-center gap-4 px-5 py-2 has-[:focus-visible]:outline has-[:focus-visible]:outline-3 has-[:focus-visible]:-outline-offset-4 ${level === l ? 'bg-accent text-accent-ink' : 'hover:bg-ink/[0.035]'}`}>
                      <input type="radio" name="level" value={l} aria-label={l} checked={level === l} onChange={() => { setLevel(l); setSetBy('manual'); }} className="size-5 accent-ink" />
                      <span className="w-14 shrink-0 text-lg font-extrabold">{l}</span><span>{t(`lv_${Math.min(i + 1, 7)}` as Key)}</span>
                    </label>
                  ))}
                </div>
                <button type="button" className="btn-quiet -ml-3 mt-2" onClick={() => setPlacing(true)}>{t('takePlacement')}</button>
                <div className="mb-6 mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                  <p className="font-semibold">{t('obTl')}</p>
                  <Segmented label={t('obTl')} value={into} onChange={setTl} options={[{ value: 'en', label: 'English' }, { value: 'sv', label: 'Svenska' }]} />
                </div>
                {error && <p role="alert" className="mb-3 text-bad">{err(error)}</p>}
                <div className="sticky bottom-0 -mx-5 mt-auto bg-paper px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
                  <button type="button" className="btn-ink min-h-14 w-full text-lg" disabled={!level || busy} onClick={() => void finish()}>{t('startLearning')}</button>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </main>
  );
}

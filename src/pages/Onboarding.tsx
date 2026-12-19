import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useT } from '../lib/i18n';
import { api, ApiError } from '../lib/api';
import { useSession } from '../lib/session';
import { LangMotif, Mascot } from '../components/art';
import { LANG_NAME, LEVELS, Segmented } from '../components/ui';
import { Placement } from '../components/Placement';

export default function Onboarding() {
  const { t, err, lang: ui } = useT();
  const { me, setMe } = useSession();
  const nav = useNavigate();
  const [step, setStep] = useState(0);
  const [lang, setLang] = useState<string>(me?.languages[0]?.lang ?? '');
  const [level, setLevel] = useState<string>('');
  const [setBy, setSetBy] = useState<'manual' | 'placement'>('manual');
  const [placing, setPlacing] = useState(false);
  const [tl, setTl] = useState<'en' | 'sv'>(me?.translationLang ?? (ui === 'sv' ? 'sv' : 'en'));
  const [error, setError] = useState<string | null>(null);

  async function finish() {
    try {
      await api(`/me/languages/${lang}`, { method: 'PUT', body: { level, setBy } });
      setMe(await api('/me', { method: 'PATCH', body: { activeLang: lang, translationLang: tl, onboarded: true, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone } }));
      nav('/today', { replace: true });
    } catch (e) {
      setError((e as ApiError).code);
    }
  }

  return (
    <div data-lang={lang || undefined} className="min-h-dvh bg-paper">
      <div className="mx-auto max-w-[620px] px-5 py-8">
        <div className="mb-8 flex items-center justify-between">
          <span className="text-2xl font-extrabold tracking-tight">{t('appName')}</span>
          <span className="text-sm text-ink-soft">{step + 1} {t('of')} 3</span>
        </div>

        {step === 0 && (
          <section>
            <h1 className="mb-6 text-4xl font-extrabold tracking-tight">{t('onbWhich')}</h1>
            <div role="radiogroup" aria-label={t('onbWhich')} className="grid grid-cols-2 gap-3">
              {Object.keys(LANG_NAME).map((l) => (
                <button key={l} role="radio" aria-checked={lang === l} data-lang={l} onClick={() => (setLang(l), setLevel(''))}
                  className={`rounded-[28px] bg-paper p-4 text-left ring-2 transition ${lang === l ? 'ring-ink ring-[3px]' : 'ring-line hover:ring-ink/60'}`}>
                  <LangMotif lang={l} className="mb-3 h-16 w-full" />
                  <span className="block text-xl font-bold">{LANG_NAME[l][ui]}</span>
                  <span lang={l} className="text-ink-soft">{LANG_NAME[l].native}</span>
                </button>
              ))}
            </div>
            <button className="btn-ink mt-8" disabled={!lang} onClick={() => setStep(1)}>{t('continue')}</button>
          </section>
        )}

        {step === 1 && (
          <section>
            <h1 className="text-4xl font-extrabold tracking-tight">{t('onbLevel')}</h1>
            <p className="mb-6 mt-2 text-ink-soft">{t('onbLevelHelp')}</p>
            {!placing ? (
              <>
                <div role="radiogroup" aria-label={t('onbLevel')} className="flex flex-wrap gap-2">
                  {LEVELS[lang].map((l) => (
                    <button key={l} role="radio" aria-checked={level === l} onClick={() => (setLevel(l), setSetBy('manual'))}
                      className={`min-w-20 rounded-full px-5 py-3 text-lg font-bold ring-2 ${level === l ? 'bg-ink text-accent ring-ink' : 'bg-white ring-line hover:ring-ink'}`}>
                      {l}
                    </button>
                  ))}
                </div>
                <button className="btn-quiet mt-4" onClick={() => setPlacing(true)}>{t('takePlacement')}</button>
              </>
            ) : (
              <Placement lang={lang} onResult={(l) => (setLevel(l), setSetBy('placement'), setPlacing(false))} />
            )}
            <div className="mt-8 flex gap-3">
              <button className="btn-ghost" onClick={() => (placing ? setPlacing(false) : setStep(0))}>{t('back')}</button>
              {!placing && <button className="btn-ink" disabled={!level} onClick={() => setStep(2)}>{t('continue')}</button>}
            </div>
          </section>
        )}

        {step === 2 && (
          <section>
            <h1 className="text-4xl font-extrabold tracking-tight">{t('onbTranslate')}</h1>
            <p className="mb-6 mt-2 text-ink-soft">{t('onbTranslateHelp')}</p>
            <Segmented label={t('onbTranslate')} value={tl} onChange={setTl} options={[{ value: 'en', label: 'English' }, { value: 'sv', label: 'Svenska' }]} />
            <div className="mt-10 flex items-center gap-4">
              <Mascot mood="happy" size={80} />
              <p className="text-lg">{LANG_NAME[lang][ui]} · {level}</p>
            </div>
            {error && <p role="alert" className="mt-4 text-bad">{err(error)}</p>}
            <div className="mt-8 flex gap-3">
              <button className="btn-ghost" onClick={() => setStep(1)}>{t('back')}</button>
              <button className="btn-ink" onClick={finish}>{t('startLearning')}</button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

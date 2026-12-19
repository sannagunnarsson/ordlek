import { Link } from 'react-router';
import { useT } from '../lib/i18n';
import { LangMotif, Mascot } from '../components/art';
import { LANG_CODES, LANGUAGES } from '../../shared/languages';

export function Landing() {
  const { t, lang: ui } = useT();
  // Language names in running text: "Spanish, French and Japanese" / "spanska, franska och japanska".
  const names = LANG_CODES.map((l) => (ui === 'sv' ? LANGUAGES[l].names.sv.toLocaleLowerCase('sv') : LANGUAGES[l].names.en));
  const languages = new Intl.ListFormat(ui === 'sv' ? 'sv' : 'en-GB', { type: 'disjunction' }).format(names);
  return (
    <div className="mx-auto flex min-h-dvh max-w-[1100px] flex-col px-5 py-6 lg:px-10">
      <header className="flex items-center justify-between">
        <span className="text-2xl font-extrabold tracking-tight">{t('appName')}</span>
        <Link to="/login" className="btn-quiet">{t('logIn')}</Link>
      </header>
      <main className="grid flex-1 items-center gap-10 py-10 lg:grid-cols-[1.1fr_1fr]">
        <div>
          <h1 className="text-[clamp(2.8rem,8vw,5.6rem)] font-extrabold leading-[0.9] tracking-[-0.04em] [font-stretch:85%]">{t('tagline')}</h1>
          <p className="mt-6 max-w-[52ch] text-lg text-ink-soft">{t('landingBody').replace('{languages}', languages)}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link to="/signup" className="btn-ink px-7 py-4 text-lg">{t('getStarted')}</Link>
            <Link to="/login" className="btn-ghost px-7 py-4 text-lg">{t('logIn')}</Link>
          </div>
        </div>
        <div className="relative">
          <div className="ticket anim-pop px-8 pb-10 pt-8">
            <p className="text-white/60">fr · A1</p>
            <p lang="fr" className="mt-2 text-7xl font-extrabold tracking-tight text-accent">pain</p>
            <div className="mt-8 rounded-full bg-white/10 px-5 py-3 text-white/80" lang="en">bread</div>
          </div>
          <div className="relative -mt-4 ml-8 rotate-[-2deg] rounded-[28px] bg-white p-5 ring-2 ring-ink">
            <p lang="fr" className="text-lg font-semibold">“Le pain de ma grand-mère chante le matin.”</p>
            <p className="mt-1 text-ink-soft">{t('landingDemo')}</p>
          </div>
          <Mascot mood="wave" size={110} className="absolute -right-2 -top-12" />
          <div className="mt-8 grid grid-cols-3 gap-3" aria-hidden="true">
            {LANG_CODES.map((l) => (
              <div key={l} data-lang={l} className="min-w-0 rounded-[22px] bg-paper p-3 ring-1 ring-line">
                <LangMotif lang={l} className="h-14 w-full" />
              </div>
            ))}
          </div>
        </div>
      </main>
    </div>
  );
}

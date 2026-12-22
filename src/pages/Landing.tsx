import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useT } from '../lib/i18n';
import { fill } from '../lib/fill';
import { Avatar, Mascot } from '../components/art';
import { LangScene } from '../components/scenes';
import { LANG_CODES, LANGUAGES } from '../../shared/languages';

/** Says what Ordlek is by showing one round of it. */
export function Landing() {
  const { t, lang: ui } = useT();
  // Language names in running text: "Spanish, French and Japanese" / "spanska, franska och japanska".
  const names = LANG_CODES.map((l) => (ui === 'sv' ? LANGUAGES[l].names.sv.toLocaleLowerCase('sv') : LANGUAGES[l].names.en));
  const languages = new Intl.ListFormat(ui === 'sv' ? 'sv' : 'en-GB', { type: 'disjunction' }).format(names);
  const step = (label: string, children: ReactNode) => <li><p className="mb-1.5 text-sm font-semibold text-ink-soft">{label}</p>{children}</li>;
  return (
    <div className="mx-auto flex min-h-dvh max-w-[1160px] flex-col px-5 pb-10 pt-[max(1rem,env(safe-area-inset-top))] lg:px-10">
      <header className="flex items-center justify-between">
        <span className="text-2xl font-extrabold tracking-tight">{t('appName')}</span>
        <Link to="/login" className="btn-quiet -mr-3">{t('logIn')}</Link>
      </header>
      <main className="grid flex-1 items-center gap-x-16 gap-y-10 py-6 grid-cols-[minmax(0,1fr)] lg:grid-cols-[1.05fr_1fr] lg:py-10">
        <div>
          <Mascot mood="wave" size={92} className="mb-4" />
          <h1 className="text-[min(clamp(2.4rem,7vw,4.6rem),13vw)] font-extrabold leading-[0.98] tracking-[-0.035em] [font-stretch:88%] [text-wrap:balance]">{t('tagline')}</h1>
          <p className="mt-5 max-w-[44ch] text-lg text-ink-soft">{fill(t('ldLangs'), { languages })}</p>
          <Link to="/signup" className="btn-ink mt-7 min-h-14 w-full px-8 text-lg sm:w-auto">{t('getStarted')}</Link>
        </div>
        <section aria-label={t('ldHow')}>
          <ol className="space-y-5">
            {step(t('ldYou'), (
              <div className="ticket [--notch-y:6.5rem]">
                <LangScene lang="fr" className="h-[6.5rem]" />
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 border-t-2 border-dashed border-white/30 px-7 py-5"><span lang="fr" className="text-5xl font-extrabold tracking-tight text-accent">pain</span><span className="text-xl text-white/85">{ui === 'sv' ? 'bröd' : 'bread'}</span></div>
              </div>
            ))}
            {step(t('ldWrite'), <div className="flex items-end justify-end gap-2"><p lang="fr" className="max-w-[80%] rounded-[1.375rem] rounded-br-md bg-ink px-4 py-3 text-xl font-semibold leading-snug text-accent">Le pain de ma grand-mère chante le matin.</p><Avatar avatar="cat" color="coral" size={36} title="" /></div>)}
            {step(t('ldFriend'), <div className="flex items-end gap-2"><Avatar avatar="bird" color="sky" size={36} title="" /><p className="max-w-[80%] rounded-[1.375rem] rounded-bl-md bg-white px-4 py-3 text-lg">{t('ldGuess')}</p></div>)}
          </ol>
        </section>
      </main>
    </div>
  );
}

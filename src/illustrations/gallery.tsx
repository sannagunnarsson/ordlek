// Dev-only preview of every scene, language theme, motif, curated word illustration and the target-language input:
// open /src/illustrations/gallery.html on the Vite dev server (?ui=en for English strings). Not part of the app build
// (no route, not an entry point). The input demo needs no login: dictionaries are static files in public/ime/.
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../styles.css';
import { LangScene } from '../components/scenes';
import { LangMotif, Mascot } from '../components/art';
import { TargetTextInput, type TileGroup } from '../components/input/TargetTextInput';
import { I18nContext, type UiLang } from '../lib/i18n';
import { LANG_CODES, LANGUAGES } from '../../shared/languages';
import { ILLUSTRATIONS } from './registry';

const DEMO_TILES: Record<string, TileGroup[]> = {
  zh: [{ key: 'today', tiles: [
    { id: 'zh:来:verb', text: '来', reading: 'lái', traditional: '來', meaning: 'komma' },
    { id: 'zh:说:verb', text: '说', reading: 'shuō', traditional: '說', meaning: 'säga, tala' },
    { id: 'zh:中文:noun', text: '中文', reading: 'zhōngwén', traditional: null, meaning: 'kinesiska' },
  ] }, { key: 'pronouns', tiles: [{ id: 'zh:我:pronoun', text: '我', reading: 'wǒ', traditional: null, meaning: 'jag' }] }],
  ja: [{ key: 'today', tiles: [
    { id: 'ja:食べる:verb', text: '食べる', reading: 'たべる', traditional: null, meaning: 'äta' },
    { id: 'ja:私:pronoun', text: '私', reading: 'わたし', traditional: null, meaning: 'jag' },
  ] }],
};

function InputDemo({ lang }: { lang: string }) {
  const [v, setV] = useState('');
  const tiles = DEMO_TILES[lang];
  return (
    <TargetTextInput id={`demo-${lang}`} lang={lang} label={`${LANGUAGES[lang as keyof typeof LANGUAGES]?.names.sv ?? lang}`} value={v} onChange={setV}
      tiles={tiles} boost={tiles?.[0].tiles.map((x) => x.text)} targetWords={tiles?.[0].tiles.map((x) => ({ lemma: x.text, traditional: x.traditional }))} />
  );
}

function Gallery() {
  const words = [...new Map(Object.entries(ILLUSTRATIONS).map(([id, a]) => [a.src, { id, a }])).values()];
  return (
    <main className="mx-auto max-w-5xl space-y-8 p-4">
      <h1 className="text-3xl font-extrabold">Teman och scener</h1>
      {LANG_CODES.map((l) => (
        <section key={l} data-lang={l} id={`theme-${l}`} className="space-y-3 rounded-[28px] bg-paper p-3">
          <h2 className="font-bold">{l} · {LANGUAGES[l].names.sv}</h2>
          <div className="grid gap-4 sm:grid-cols-[358px_1fr]">
            <LangScene lang={l} className="min-h-[168px]"><div className="p-4"><span className="chip bg-white">Etikett</span></div></LangScene>
            <LangScene lang={l} className="min-h-[200px]" />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="ticket px-6 pb-6 pt-4"><p className="text-white/60">{l} · A1</p><p className="text-4xl font-extrabold text-accent">{LANGUAGES[l].nativeName}</p></div>
            <button className="btn-accent">Öva</button>
            <span className="chip bg-accent">Dags att repetera</span>
            <span className="rounded-2xl bg-deep px-4 py-2 font-semibold text-white">Svit 12</span>
            <span className="rounded-2xl bg-paper-deep px-4 py-2 text-ink-soft">paper-deep</span>
            <span className="rounded-2xl bg-second/30 px-4 py-2">second/30</span>
            <LangMotif lang={l} className="h-14 w-28" />
            <Mascot mood="happy" size={64} animate={false} />
          </div>
        </section>
      ))}
      <h1 className="text-3xl font-extrabold">Inmatning</h1>
      <div className="grid gap-6 lg:grid-cols-2">
        {['zh', 'ja', 'es', 'it', 'fr'].map((l) => (
          <section key={l} data-lang={l} id={`input-${l}`} className="min-w-0 rounded-[28px] bg-paper p-4 ring-1 ring-line"><InputDemo lang={l} /></section>
        ))}
      </div>
      <h1 className="text-3xl font-extrabold">Ordillustrationer</h1>
      <div className="grid gap-4 sm:grid-cols-2">
        {words.map(({ id, a }) => (
          <figure key={id} className="rounded-2xl bg-[#fbf6ea] p-2 ring-1 ring-line">
            <img src={a.src} alt={a.alt.sv} width={a.width} height={a.height} className="h-auto w-full" />
            <figcaption className="p-2 text-sm">{id} — {a.teaches.sv}</figcaption>
          </figure>
        ))}
      </div>
    </main>
  );
}
const ui: UiLang = new URLSearchParams(location.search).get('ui') === 'en' ? 'en' : 'sv';
createRoot(document.getElementById('root')!).render(<I18nContext.Provider value={ui}><Gallery /></I18nContext.Provider>);

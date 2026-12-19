// Dev-only preview of every scene and curated word illustration: open /src/illustrations/gallery.html on the Vite
// dev server. Not part of the app build (no route, not an entry point).
import { createRoot } from 'react-dom/client';
import '../styles.css';
import { LangScene } from '../components/scenes';
import { ILLUSTRATIONS } from './registry';

function Gallery() {
  const words = [...new Map(Object.entries(ILLUSTRATIONS).map(([id, a]) => [a.src, { id, a }])).values()];
  return (
    <main className="mx-auto max-w-5xl space-y-8 p-4">
      <h1 className="text-3xl font-extrabold">Scener</h1>
      {['zh', 'ja', 'fr', 'sv'].map((l) => (
        <section key={l} data-lang={l} className="space-y-3">
          <h2 className="font-bold">{l}</h2>
          <div className="grid gap-4 sm:grid-cols-[358px_1fr]">
            <LangScene lang={l} className="min-h-[168px]"><div className="p-4"><span className="chip bg-white">Etikett</span></div></LangScene>
            <LangScene lang={l} className="min-h-[200px]" />
          </div>
        </section>
      ))}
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
createRoot(document.getElementById('root')!).render(<Gallery />);

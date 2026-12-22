import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import './styles.css';
import { SessionProvider } from './lib/session';
import { App } from './App';
import { watchViewport } from './lib/viewport';
import { clearDrafts } from './lib/draft';

watchViewport();
clearDrafts(true);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <SessionProvider>
        <App />
      </SessionProvider>
    </BrowserRouter>
  </StrictMode>,
);

// A page from before a deploy asks for a file that no longer exists: load the new version, once.
window.addEventListener('vite:preloadError', (e) => {
  const at = Number(sessionStorage.getItem('ordlek:reloaded') ?? 0);
  if (Date.now() - at < 60_000) return;
  sessionStorage.setItem('ordlek:reloaded', String(Date.now()));
  e.preventDefault();
  location.reload();
});

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    // 'none': the browser always asks the server for sw.js itself, so a new version is found at the next visit.
    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then((reg) => {
      // An app on the Home Screen can stay open for days: look again when it is brought back, at most once an hour.
      let last = Date.now();
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && Date.now() - last > 3600_000) { last = Date.now(); reg.update().catch(() => {}); }
      });
    }, () => {});
  });
}

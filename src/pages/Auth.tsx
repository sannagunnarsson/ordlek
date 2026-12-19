import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useT } from '../lib/i18n';
import { api, ApiError } from '../lib/api';
import { useSession } from '../lib/session';
import { Mascot } from '../components/art';

export function Auth({ mode }: { mode: 'login' | 'signup' }) {
  const { t, err, lang } = useT();
  const { refresh } = useSession();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [form, setForm] = useState({ username: '', email: '', password: '', login: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'signup') {
        await api('/auth/register', { body: { username: form.username, email: form.email, password: form.password, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, uiLang: lang } });
      } else {
        await api('/auth/login', { body: { login: form.login, password: form.password } });
      }
      const me = await refresh();
      const next = params.get('next');
      nav(next && next.startsWith('/') ? next : me?.onboarded ? '/today' : '/welcome', { replace: true });
    } catch (e2) {
      setError((e2 as ApiError).code);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto grid min-h-dvh max-w-[440px] content-center px-5 py-10">
      <Link to="/" className="mb-8 text-2xl font-extrabold tracking-tight">{t('appName')}</Link>
      <Mascot mood={error ? 'sad' : 'wave'} size={88} />
      <h1 className="mb-6 mt-4 text-4xl font-extrabold tracking-tight">{mode === 'signup' ? t('createAccount') : t('logIn')}</h1>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {mode === 'signup' ? (
          <>
            <div>
              <label className="label" htmlFor="username">{t('username')}</label>
              <input id="username" className="field" autoComplete="username" value={form.username} onChange={set('username')} required pattern="[A-Za-z0-9_]{3,24}" aria-describedby="uh" />
              <p id="uh" className="mt-1 text-sm text-ink-soft">{t('usernameHint')}</p>
            </div>
            <div>
              <label className="label" htmlFor="email">{t('email')}</label>
              <input id="email" type="email" className="field" autoComplete="email" value={form.email} onChange={set('email')} required />
            </div>
          </>
        ) : (
          <div>
            <label className="label" htmlFor="login">{t('usernameOrEmail')}</label>
            <input id="login" className="field" autoComplete="username" value={form.login} onChange={set('login')} required />
          </div>
        )}
        <div>
          <label className="label" htmlFor="password">{t('password')}</label>
          <input id="password" type="password" className="field" autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} value={form.password} onChange={set('password')} required minLength={8} aria-describedby="ph" />
          {mode === 'signup' && <p id="ph" className="mt-1 text-sm text-ink-soft">{t('passwordHint')}</p>}
        </div>
        {error && <p role="alert" className="font-medium text-bad">{err(error)}</p>}
        <button className="btn-ink w-full py-4 text-lg" disabled={busy}>{mode === 'signup' ? t('createAccount') : t('logIn')}</button>
      </form>
      <p className="mt-6 text-ink-soft">
        {mode === 'signup' ? t('haveAccount') : t('noAccount')}{' '}
        <Link className="font-semibold underline decoration-2 underline-offset-4" to={(mode === 'signup' ? '/login' : '/signup') + (params.get('next') ? `?next=${encodeURIComponent(params.get('next')!)}` : '')}>
          {mode === 'signup' ? t('logIn') : t('getStarted')}
        </Link>
      </p>
    </div>
  );
}

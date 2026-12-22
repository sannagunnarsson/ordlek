import { lazy, Suspense, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router';
import { useSession } from './lib/session';
import { Spinner } from './components/ui';
import { Landing } from './pages/Landing';
import { Auth } from './pages/Auth';
import { Today } from './pages/Today';
import { useReminders } from './lib/reminders';
import { UnreadProvider } from './lib/notifications';

const Onboarding = lazy(() => import('./pages/Onboarding'));
const Groups = lazy(() => import('./pages/Groups'));
const GroupPage = lazy(() => import('./pages/Group'));
const Words = lazy(() => import('./pages/Words'));
const Practice = lazy(() => import('./pages/Practice'));
const Progress = lazy(() => import('./pages/Progress'));
const Notifications = lazy(() => import('./pages/Notifications'));
const Me = lazy(() => import('./pages/Me'));
const Profile = lazy(() => import('./pages/Profile'));
const Join = lazy(() => import('./pages/Join'));

function Private({ children }: { children: ReactNode }) {
  const { me, loading } = useSession();
  const loc = useLocation();
  if (loading) return <Spinner />;
  if (!me) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  if (!me.onboarded && !loc.pathname.startsWith('/welcome') && !loc.pathname.startsWith('/join')) return <Navigate to="/welcome" replace />;
  return <>{children}</>;
}

export function App() {
  const { me, loading } = useSession();
  useReminders();
  return (
    <UnreadProvider><Suspense fallback={<Spinner />}>
      <Routes>
        <Route path="/" element={loading ? <Spinner /> : me ? <Navigate to={me.onboarded ? '/today' : '/welcome'} replace /> : <Landing />} />
        <Route path="/login" element={<Auth mode="login" />} />
        <Route path="/signup" element={<Auth mode="signup" />} />
        <Route path="/join/:code" element={<Join />} />
        <Route path="/welcome" element={<Private><Onboarding /></Private>} />
        <Route path="/today" element={<Private><Today /></Private>} />
        <Route path="/practice" element={<Private><Practice /></Private>} />
        <Route path="/groups" element={<Private><Groups /></Private>} />
        <Route path="/groups/:id" element={<Private><GroupPage /></Private>} />
        <Route path="/words" element={<Private><Words /></Private>} />
        <Route path="/progress" element={<Private><Progress /></Private>} />
        <Route path="/notifications" element={<Private><Notifications /></Private>} />
        <Route path="/me" element={<Private><Me /></Private>} />
        <Route path="/me/:section" element={<Private><Me /></Private>} />
        <Route path="/u/:username" element={<Private><Profile /></Private>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense></UnreadProvider>
  );
}

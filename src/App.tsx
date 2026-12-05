import { useEffect, useState } from 'react';
import { HomePage } from './components/HomePage';
import { StudioPage } from './components/StudioPage';
import { AdminPage } from './components/AdminPage';
import { DashboardPage } from './components/DashboardPage';
import { getPresenceId, sendPresence } from './api';
import { useUser } from './userStore';

function useHashRoute() {
  const [hash, setHash] = useState(() => window.location.hash || '#/');
  useEffect(() => {
    const onChange = () => setHash(window.location.hash || '#/');
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return hash;
}

export default function App() {
  const hash = useHashRoute();
  const isStudio = hash.startsWith('#/studio');
  const isAdmin = hash.startsWith('#/admin');
  const isDashboard = hash.startsWith('#/dashboard');

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [hash]);

  useEffect(() => {
    const id = getPresenceId();
    sendPresence(id);
    const t = window.setInterval(() => sendPresence(id), 15000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => { void useUser.getState().init(); }, []);

  if (isAdmin) return <AdminPage />;
  if (isDashboard) return <DashboardPage />;
  return isStudio ? <StudioPage /> : <HomePage />;
}

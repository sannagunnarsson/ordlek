import { useEffect } from 'react';
import { useSession } from './session';
import { api } from './api';
import { reminderText } from '../../shared/notifications';

/** Longest time setTimeout is trusted for: a sleeping computer or phone pauses timers. */
const RECHECK_MS = 15 * 60_000;

/**
 * The daily reminder is sent by the server (server/services/reminders.ts) and arrives with the app closed. This hook only
 * covers the app being open at that moment: with push on here it asks the server for the same reminder, so it is on time
 * and still sent once; without push it shows a local notification, if the browser allows notifications.
 */
export function useReminders() {
  const { me } = useSession();
  const on = me?.notifications.enabled, time = me?.notifications.reminderTime, uiLang = me?.uiLang;
  useEffect(() => {
    if (!on || !time || !('Notification' in window) || Notification.permission !== 'granted') return;
    let timer: ReturnType<typeof setTimeout>;
    const [h, m] = time.split(':').map(Number);
    const at = new Date();
    at.setHours(h, m, 0, 0);
    if (at.getTime() <= Date.now()) return;
    const fire = async () => {
      const reg = await navigator.serviceWorker?.getRegistration();
      if (await reg?.pushManager?.getSubscription()) { await api('/push/reminder', { body: {} }).catch(() => null); return; }
      const key = `ordlek:reminded:${at.toDateString()}`;
      if (localStorage.getItem(key)) return;
      const today = await api<{ completed: boolean }>('/today').catch(() => null);
      if (!today || today.completed) return;
      localStorage.setItem(key, '1');
      const { title, body } = reminderText(uiLang === 'sv' ? 'sv' : 'en');
      if (reg) void reg.showNotification(title, { body, icon: '/icons/icon-192.png', badge: '/icons/badge-96.png', tag: 'daily', data: { url: '/today' } });
      else new Notification(title, { body });
    };
    const wait = () => {
      const left = at.getTime() - Date.now();
      timer = left <= 0 ? setTimeout(() => void fire(), 0) : setTimeout(wait, Math.min(left, RECHECK_MS));
    };
    wait();
    return () => clearTimeout(timer);
  }, [on, time, uiLang]);
}

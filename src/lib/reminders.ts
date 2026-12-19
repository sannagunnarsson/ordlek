import { useEffect } from 'react';
import { useSession } from './session';
import { api } from './api';

/**
 * Local daily reminder: while the app (or installed PWA) is open, show a notification at the chosen
 * time if today's words aren't done. Server-sent Web Push is a documented follow-up.
 */
export function useReminders() {
  const { me } = useSession();
  useEffect(() => {
    if (!me?.notifications.enabled || !('Notification' in window) || Notification.permission !== 'granted') return;
    const [h, m] = me.notifications.reminderTime.split(':').map(Number);
    const now = new Date();
    const at = new Date(now);
    at.setHours(h, m, 0, 0);
    if (at <= now) return;
    const timer = setTimeout(async () => {
      const key = `ordlek:reminded:${at.toDateString()}`;
      if (localStorage.getItem(key)) return;
      const today = await api<{ completed: boolean }>('/today').catch(() => null);
      if (today && !today.completed) {
        localStorage.setItem(key, '1');
        const reg = await navigator.serviceWorker?.getRegistration();
        const body = me.uiLang === 'sv' ? 'Dina tre ord väntar.' : 'Your three words are waiting.';
        if (reg) reg.showNotification('Ordlek', { body, icon: '/icons/icon-192.png', tag: 'daily' });
        else new Notification('Ordlek', { body });
      }
    }, at.getTime() - now.getTime());
    return () => clearTimeout(timer);
  }, [me?.notifications.enabled, me?.notifications.reminderTime, me?.uiLang]);
}

export async function requestNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!('Notification' in window)) return 'unsupported';
  return Notification.requestPermission();
}

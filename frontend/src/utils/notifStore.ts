import { useEffect, useState } from 'react';
import { apiFetch } from './api';

// One poller for the bell, the menu badge and the desktop alerts (every 60 s, on focus, and after a change)
export interface NotifBrief { id: string; title: string; body: string; kind: string; priority: string; sentAt: string; status: string; link: string; overdue: boolean }
export interface NotifSummary { unread: number; toAck: number; total: number; latest: NotifBrief[]; team?: { waiting: number; overdue: number; noLogin: number }; requests?: number; requestsAll?: number }

let state: NotifSummary | null = null;
const subs = new Set<(s: NotifSummary | null) => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let seen: Set<string> | null = null;   // ids already shown — desktop alerts only for new ones

export const ALERT_KEY = 'mms_notif_desktop';
export const desktopAlertsOn = () => { try { return localStorage.getItem(ALERT_KEY) === '1' && typeof Notification !== 'undefined' && Notification.permission === 'granted'; } catch { return false; } };

export async function refreshNotifs() {
  try {
    const s: NotifSummary = await apiFetch('/api/notifications/summary');
    const fresh = seen ? s.latest.filter(n => !seen!.has(n.id) && n.status === 'unread') : [];
    seen = new Set([...(seen || []), ...s.latest.map(n => n.id)]);
    if (fresh.length && desktopAlertsOn()) {
      for (const n of fresh.slice(0, 3)) {
        try { const a = new Notification(`MMS · ${n.title}`, { body: n.body || 'Open MMS to read and acknowledge', tag: n.id }); a.onclick = () => { window.focus(); window.location.href = '/notifications'; }; } catch { /* not supported */ }
      }
    }
    state = s; subs.forEach(f => f(s));
  } catch { /* offline / logged out — try again on the next tick */ }
}
export function useNotifSummary() {
  const [s, setS] = useState<NotifSummary | null>(state);
  useEffect(() => {
    subs.add(setS);
    if (!timer) {
      refreshNotifs();
      timer = setInterval(refreshNotifs, 60_000);
      window.addEventListener('focus', refreshNotifs);
      window.addEventListener('notif-changed', refreshNotifs);
    }
    return () => {
      subs.delete(setS);
      if (!subs.size && timer) { clearInterval(timer); timer = null; seen = null; state = null; window.removeEventListener('focus', refreshNotifs); window.removeEventListener('notif-changed', refreshNotifs); }
    };
  }, []);
  return s;
}
export const notifChanged = () => window.dispatchEvent(new Event('notif-changed'));

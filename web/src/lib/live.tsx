import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from './api';
import { useAuth } from './auth';
import { tr, trs } from './i18n';

export type Notice = { id: string; type: string; severity: 'info' | 'warning' | 'critical'; title: string; body?: string; link?: string; created_at: string; read_at: string | null };
type Toast = { id: number; tone: string; text: string; link?: string };

type Ctx = {
  notifications: Notice[];
  unread: number;
  reload: () => Promise<void>;
  markAllRead: () => Promise<void>;
  toast: (text: string, tone?: 'info' | 'warning' | 'critical' | 'error' | 'ok', link?: string) => void;
  toasts: Toast[];
  dismiss: (id: number) => void;
};
const LiveCtx = createContext<Ctx>(null as unknown as Ctx);

/** Server-Sent Events: live notifications + "something changed" pings that refresh open screens. */
export function LiveProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [notifications, setNotifications] = useState<Notice[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seq = useRef(0);

  const toast = useCallback((text: string, tone: string = 'info', link?: string) => {
    const id = ++seq.current;
    setToasts((t) => [...t.slice(-4), { id, tone, text: trs(text), link }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'critical' ? 12000 : 6000);
  }, []);
  const dismiss = (id: number) => setToasts((t) => t.filter((x) => x.id !== id));

  const reload = useCallback(async () => {
    if (!user) return setNotifications([]);
    setNotifications(await api.get<Notice[]>('/notifications').catch(() => []));
  }, [user]);

  useEffect(() => {
    void reload();
    if (!user) return;
    const es = new EventSource('/api/events', { withCredentials: true });
    es.addEventListener('notification', (e) => {
      const n = JSON.parse((e as MessageEvent).data) as Notice;
      setNotifications((list) => [n, ...list].slice(0, 100));
      toast(n.title, n.severity, n.link);
      if (n.severity === 'critical' && 'Notification' in window && Notification.permission === 'granted') new Notification(trs(n.title), { body: trs(n.body) });
    });
    es.addEventListener('change', (e) => window.dispatchEvent(new CustomEvent('po:change', { detail: JSON.parse((e as MessageEvent).data) })));
    return () => es.close();
  }, [user, reload, toast]);

  const markAllRead = async () => {
    await api.post('/notifications/read-all');
    setNotifications((l) => l.map((n) => ({ ...n, read_at: n.read_at ?? new Date().toISOString() })));
  };

  return (
    <LiveCtx.Provider value={{ notifications, unread: notifications.filter((n) => !n.read_at).length, reload, markAllRead, toast, toasts, dismiss }}>{children}</LiveCtx.Provider>
  );
}

export const useLive = () => useContext(LiveCtx);

/** Re-run `fn` whenever the server says the given entity changed (or any change if id omitted). */
export function useLiveRefresh(fn: () => void, entity?: string, id?: string) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    const h = (e: Event) => {
      const d = (e as CustomEvent).detail as { entity: string; id: string };
      if ((!entity || d.entity === entity) && (!id || d.id === id)) ref.current();
    };
    window.addEventListener('po:change', h);
    return () => window.removeEventListener('po:change', h);
  }, [entity, id]);
}

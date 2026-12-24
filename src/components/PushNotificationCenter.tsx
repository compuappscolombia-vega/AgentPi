import { useEffect, useRef, useState } from 'react';
import {
  Bell,
  BellRing,
  Brain,
  CheckCheck,
  Film,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  getBrowserNotificationPermission,
  isBrowserPushEnabled,
  loadPushNotifications,
  PUSH_NOTIFICATION_EVENT,
  requestBrowserNotificationPermission,
  savePushNotifications,
  setBrowserPushEnabled,
  type PiPushNotification,
  type PushNotificationKind,
} from '../lib/pushNotifications';
import type { WorkspaceView } from '../types/pi';

interface PushNotificationBellProps {
  onNavigateView: (view: WorkspaceView) => void;
}

function KindIcon({ kind }: { kind: PushNotificationKind }) {
  if (kind === 'deep_learning') {
    return <Brain className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />;
  }
  if (kind === 'quantum_tunnel') {
    return <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />;
  }
  if (kind === 'asset_bridge') {
    return <Film className="h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />;
  }
  return <BellRing className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />;
}

function formatTimeAgo(ts: number): string {
  const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (sec < 30) return 'Ahora';
  if (sec < 60) return `Hace ${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `Hace ${min} min`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `Hace ${hr} h`;
  return new Date(ts).toLocaleDateString('es-ES');
}

export function PushNotificationBell({ onNavigateView }: PushNotificationBellProps) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<PiPushNotification[]>(() => loadPushNotifications());
  const [browserPerm, setBrowserPerm] = useState(() => getBrowserNotificationPermission());
  const [browserEnabled, setBrowserEnabled] = useState(() => isBrowserPushEnabled());
  const containerRef = useRef<HTMLDivElement | null>(null);

  const unreadCount = items.filter((i) => !i.read).length;

  useEffect(() => {
    const onNew = (e: Event) => {
      const notif = (e as CustomEvent<PiPushNotification>).detail;
      if (!notif) return;
      setItems((prev) => [notif, ...prev.filter((p) => p.id !== notif.id)].slice(0, 30));
    };
    window.addEventListener(PUSH_NOTIFICATION_EVENT, onNew);
    return () => window.removeEventListener(PUSH_NOTIFICATION_EVENT, onNew);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, [open]);

  const markAllRead = () => {
    const next = items.map((i) => ({ ...i, read: true }));
    setItems(next);
    savePushNotifications(next);
  };

  const clearAll = () => {
    setItems([]);
    savePushNotifications([]);
  };

  const toggleBrowserPush = async () => {
    if (browserEnabled) {
      setBrowserPushEnabled(false);
      setBrowserEnabled(false);
      return;
    }
    const perm = await requestBrowserNotificationPermission();
    setBrowserPerm(perm);
    if (perm === 'granted') {
      setBrowserEnabled(true);
    }
  };

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        data-no-neon-hover="true"
        onClick={() => setOpen((v) => !v)}
        aria-label="Notificaciones en tiempo real"
        title="Notificaciones push en tiempo real"
        className="relative inline-flex h-9 w-9 items-center justify-center rounded-full bg-transparent text-slate-600 transition-transform hover:scale-105 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
      >
        {unreadCount > 0 ? (
          <BellRing className="h-[19px] w-[19px] text-indigo-600 dark:text-cyan-300" />
        ) : (
          <Bell className="h-[19px] w-[19px]" />
        )}
        {unreadCount > 0 && (
          <span className="absolute right-0.5 top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold leading-none text-white">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="fixed right-3 top-14 z-50 w-[min(92vw,340px)] rounded-2xl border border-slate-200 bg-white p-3 text-slate-900 shadow-2xl sm:absolute sm:right-0 sm:top-11 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2 dark:border-slate-700">
            <span className="text-xs font-semibold text-slate-900 dark:text-white">
              Alertas en tiempo real
            </span>
            <div className="flex items-center gap-1">
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={markAllRead}
                  title="Marcar todas como leídas"
                  className="rounded-md p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
                >
                  <CheckCheck className="h-3.5 w-3.5" />
                </button>
              )}
              {items.length > 0 && (
                <button
                  type="button"
                  onClick={clearAll}
                  title="Limpiar historial"
                  className="rounded-md p-1 text-slate-600 hover:bg-slate-100 hover:text-rose-600 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-md p-1 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="mt-2 flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-[11px] dark:border-slate-700 dark:bg-slate-800/70">
            <span className="font-medium text-slate-700 dark:text-slate-200">
              {browserPerm === 'unsupported'
                ? 'Push del navegador no disponible'
                : browserPerm === 'denied'
                  ? 'Permiso bloqueado en navegador'
                  : browserEnabled
                    ? 'Push del escritorio activado'
                    : 'Activar push del escritorio'}
            </span>
            {browserPerm !== 'unsupported' && browserPerm !== 'denied' && (
              <button
                type="button"
                onClick={() => void toggleBrowserPush()}
                className={`rounded-md px-2 py-0.5 font-semibold transition-colors ${
                  browserEnabled
                    ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                    : 'bg-slate-900 text-white hover:bg-slate-800 dark:bg-sky-500 dark:text-slate-950'
                }`}
              >
                {browserEnabled ? 'Activo' : 'Activar'}
              </button>
            )}
          </div>

          <div className="mt-2 max-h-72 space-y-1.5 overflow-y-auto pr-0.5">
            {items.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                Aquí verás alertas cuando finalice el sobreaprendizaje semanal o una sincronización del túnel cuántico.
              </p>
            ) : (
              items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    const next = items.map((n) => (n.id === item.id ? { ...n, read: true } : n));
                    setItems(next);
                    savePushNotifications(next);
                    if (item.targetView) {
                      onNavigateView(item.targetView);
                      setOpen(false);
                    }
                  }}
                  className={`flex w-full items-start gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                    item.read
                      ? 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800/70'
                      : 'border-indigo-500/35 bg-indigo-50/70 hover:bg-indigo-50 dark:border-indigo-400/35 dark:bg-indigo-950/35 dark:hover:bg-indigo-950/55'
                  }`}
                >
                  <div className="mt-0.5">
                    <KindIcon kind={item.kind} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                        {item.title}
                      </p>
                      <span className="shrink-0 text-[10px] text-slate-500 dark:text-slate-400">
                        {formatTimeAgo(item.createdAt)}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] leading-snug text-slate-600 dark:text-slate-300">
                      {item.body}
                    </p>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

interface PushToastStackProps {
  onNavigateView: (view: WorkspaceView) => void;
}

export function PushToastStack({ onNavigateView }: PushToastStackProps) {
  const [toasts, setToasts] = useState<PiPushNotification[]>([]);

  useEffect(() => {
    const onNew = (e: Event) => {
      const notif = (e as CustomEvent<PiPushNotification>).detail;
      if (!notif) return;
      setToasts((prev) => [notif, ...prev].slice(0, 3));
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== notif.id));
      }, 6500);
    };
    window.addEventListener(PUSH_NOTIFICATION_EVENT, onNew);
    return () => window.removeEventListener(PUSH_NOTIFICATION_EVENT, onNew);
  }, []);

  if (toasts.length === 0) return null;

  return (
    <div className="pointer-events-none fixed right-4 top-16 z-[110] flex w-[min(92vw,340px)] flex-col gap-2">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role="status"
          className="pointer-events-auto flex items-start gap-2.5 rounded-xl border border-slate-200 bg-white/95 p-3 text-slate-900 shadow-xl backdrop-blur-sm dark:border-slate-700 dark:bg-slate-900/95 dark:text-slate-100"
        >
          <div className="mt-0.5">
            <KindIcon kind={toast.kind} />
          </div>
          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={() => {
                if (toast.targetView) onNavigateView(toast.targetView);
                setToasts((prev) => prev.filter((t) => t.id !== toast.id));
              }}
              className="w-full text-left"
            >
              <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                {toast.title}
              </p>
              <p className="mt-0.5 text-[11px] leading-snug text-slate-600 dark:text-slate-300">
                {toast.body}
              </p>
            </button>
          </div>
          <button
            type="button"
            onClick={() => setToasts((prev) => prev.filter((t) => t.id !== toast.id))}
            className="rounded p-0.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
            aria-label="Cerrar notificación"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}

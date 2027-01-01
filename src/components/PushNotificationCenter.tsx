import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpCircle,
  Bell,
  BellRing,
  Brain,
  CheckCheck,
  Film,
  ShieldCheck,
  Terminal,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  clearAllNotifications,
  dismissNotification,
  emitPushNotification,
  getBrowserNotificationPermission,
  HISTORY_STORAGE_KEY,
  isBrowserPushEnabled,
  isPushSoundEnabled,
  loadPushNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  PUSH_NOTIFICATION_EVENT,
  PUSH_NOTIFICATIONS_UPDATED_EVENT,
  requestBrowserNotificationPermission,
  setBrowserPushEnabled,
  setPushSoundEnabled,
  type PiPushNotification,
  type PushNotificationKind,
  type PushNotificationSeverity,
} from '../lib/pushNotifications';
import type { WorkspaceView } from '../types/pi';

type NotificationFilter = 'all' | 'unread' | 'cli' | 'memory' | 'system';

interface PushNotificationBellProps {
  onNavigateView: (view: WorkspaceView) => void;
}

function KindIcon({ kind }: { kind: PushNotificationKind }) {
  if (kind === 'deep_learning' || kind === 'memory') {
    return <Brain className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />;
  }
  if (kind === 'quantum_tunnel') {
    return <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />;
  }
  if (kind === 'asset_bridge') {
    return <Film className="h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />;
  }
  if (kind === 'cli') {
    return <Terminal className="h-4 w-4 shrink-0 text-cyan-600 dark:text-cyan-400" />;
  }
  if (kind === 'update') {
    return <ArrowUpCircle className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />;
  }
  return <BellRing className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />;
}

function severityBorderClass(severity: PushNotificationSeverity | undefined, read: boolean): string {
  if (read) {
    return 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800/70';
  }
  if (severity === 'error') {
    return 'border-rose-500/45 bg-rose-50/80 hover:bg-rose-50 dark:border-rose-500/40 dark:bg-rose-950/35 dark:hover:bg-rose-950/50';
  }
  if (severity === 'warning') {
    return 'border-amber-500/45 bg-amber-50/80 hover:bg-amber-50 dark:border-amber-500/40 dark:bg-amber-950/30 dark:hover:bg-amber-950/45';
  }
  if (severity === 'success') {
    return 'border-emerald-500/45 bg-emerald-50/75 hover:bg-emerald-50 dark:border-emerald-500/40 dark:bg-emerald-950/30 dark:hover:bg-emerald-950/45';
  }
  return 'border-indigo-500/35 bg-indigo-50/70 hover:bg-indigo-50 dark:border-indigo-400/35 dark:bg-indigo-950/35 dark:hover:bg-indigo-950/55';
}

function formatTimeAgo(ts: number, nowMs: number): string {
  const sec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (sec < 30) return 'Ahora';
  if (sec < 60) return `Hace ${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `Hace ${min} min`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `Hace ${hr} h`;
  return new Date(ts).toLocaleDateString('es-ES');
}

function matchesFilter(item: PiPushNotification, filter: NotificationFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'unread') return !item.read;
  if (filter === 'cli') return item.kind === 'cli';
  if (filter === 'memory') return item.kind === 'memory' || item.kind === 'deep_learning' || item.kind === 'quantum_tunnel';
  return item.kind === 'system' || item.kind === 'update' || item.kind === 'asset_bridge';
}

export function PushNotificationBell({ onNavigateView }: PushNotificationBellProps) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<PiPushNotification[]>(() => loadPushNotifications());
  const [filter, setFilter] = useState<NotificationFilter>('all');
  const [browserPerm, setBrowserPerm] = useState(() => getBrowserNotificationPermission());
  const [browserEnabled, setBrowserEnabled] = useState(() => isBrowserPushEnabled());
  const [soundEnabled, setSoundEnabled] = useState(() => isPushSoundEnabled());
  const [nowTick, setNowTick] = useState(() => Date.now());
  const containerRef = useRef<HTMLDivElement | null>(null);

  const unreadCount = useMemo(() => items.filter((i) => !i.read).length, [items]);
  const filteredItems = useMemo(
    () => items.filter((i) => matchesFilter(i, filter)),
    [items, filter],
  );

  useEffect(() => {
    const onNew = (e: Event) => {
      const notif = (e as CustomEvent<PiPushNotification>).detail;
      if (!notif) return;
      setItems((prev) => [notif, ...prev.filter((p) => p.id !== notif.id)].slice(0, 50));
      setNowTick(Date.now());
    };
    const onUpdated = (e: Event) => {
      const next = (e as CustomEvent<PiPushNotification[]>).detail;
      if (Array.isArray(next)) {
        setItems(next);
      } else {
        setItems(loadPushNotifications());
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === HISTORY_STORAGE_KEY) {
        setItems(loadPushNotifications());
        setNowTick(Date.now());
      }
    };
    window.addEventListener(PUSH_NOTIFICATION_EVENT, onNew);
    window.addEventListener(PUSH_NOTIFICATIONS_UPDATED_EVENT, onUpdated);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(PUSH_NOTIFICATION_EVENT, onNew);
      window.removeEventListener(PUSH_NOTIFICATIONS_UPDATED_EVENT, onUpdated);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    setNowTick(Date.now());
    const tickTimer = window.setInterval(() => setNowTick(Date.now()), 30_000);
    const onClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => {
      window.clearInterval(tickTimer);
      document.removeEventListener('mousedown', onClickOutside);
    };
  }, [open]);

  const handleMarkAllRead = () => {
    setItems(markAllNotificationsRead());
  };

  const handleClearAll = () => {
    setItems(clearAllNotifications());
  };

  const handleDismiss = (id: string) => {
    setItems(dismissNotification(id));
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
      emitPushNotification({
        kind: 'system',
        severity: 'success',
        title: 'Alertas push activadas',
        body: 'Recibirás alertas dinámicas de PiAgentCLI, memoria, sobreaprendizaje y actualizaciones.',
        eventKey: 'push-enabled-confirm',
      });
    }
  };

  const toggleSound = () => {
    const next = !soundEnabled;
    setPushSoundEnabled(next);
    setSoundEnabled(next);
  };

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        data-no-neon-hover="true"
        onClick={() => setOpen((v) => !v)}
        aria-label="Notificaciones en tiempo real"
        title="Centro de notificaciones push y alertas dinámicas"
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
        <div className="fixed right-3 top-14 z-50 w-[min(94vw,368px)] rounded-2xl border border-slate-200 bg-white p-3 text-slate-900 shadow-2xl sm:absolute sm:right-0 sm:top-11 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2 dark:border-slate-700">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-900 dark:text-white">
                Centro de alertas
              </span>
              {unreadCount > 0 && (
                <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                  {unreadCount} sin leer
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={toggleSound}
                title={soundEnabled ? 'Silenciar tono de alerta' : 'Activar tono sutil de alerta'}
                className="rounded-md p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
              >
                {soundEnabled ? <Volume2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" /> : <VolumeX className="h-3.5 w-3.5" />}
              </button>
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={handleMarkAllRead}
                  title="Marcar todas como leídas"
                  className="rounded-md p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
                >
                  <CheckCheck className="h-3.5 w-3.5" />
                </button>
              )}
              {items.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearAll}
                  title="Limpiar historial"
                  className="rounded-md p-1 text-slate-600 hover:bg-slate-100 hover:text-rose-600 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Cerrar centro de alertas"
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

          <div className="mt-2 flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5">
            {(
              [
                ['all', 'Todas'],
                ['unread', 'Sin leer'],
                ['cli', 'CLI'],
                ['memory', 'Memoria'],
                ['system', 'Sistema'],
              ] as const
            ).map(([key, label]) => {
              const active = filter === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={`shrink-0 rounded-md px-2 py-1 text-[10px] font-semibold transition-colors ${
                    active
                      ? 'bg-slate-900 text-white dark:bg-cyan-500 dark:text-slate-950'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <div className="mt-2 max-h-72 space-y-1.5 overflow-y-auto pr-0.5">
            {filteredItems.length === 0 ? (
              <div className="space-y-2 py-6 text-center">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {filter === 'all'
                    ? 'Aquí verás alertas dinámicas de PiAgentCLI, sincronización de memoria, sobreaprendizaje y actualizaciones.'
                    : 'No hay alertas en esta categoría.'}
                </p>
                {filter === 'all' && (
                  <button
                    type="button"
                    onClick={() =>
                      emitPushNotification({
                        kind: 'system',
                        severity: 'info',
                        title: 'Alerta de prueba',
                        body: 'El centro de notificaciones push y alertas dinámicas está activo.',
                        eventKey: `test-alert-${Math.floor(Date.now() / 15000)}`,
                      })
                    }
                    className="rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    Probar alerta
                  </button>
                )}
              </div>
            ) : (
              filteredItems.map((item) => (
                <div
                  key={item.id}
                  className={`group flex w-full items-start gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors ${severityBorderClass(item.severity, item.read)}`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setItems(markNotificationRead(item.id));
                      if (item.targetView) {
                        onNavigateView(item.targetView);
                        setOpen(false);
                      }
                    }}
                    className="flex min-w-0 flex-1 items-start gap-2 text-left"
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
                          {formatTimeAgo(item.createdAt, nowTick)}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] leading-snug text-slate-600 dark:text-slate-300">
                        {item.body}
                      </p>
                      {item.actionLabel && item.targetView && (
                        <span className="mt-1 inline-block text-[10px] font-semibold text-indigo-600 dark:text-cyan-400">
                          {item.actionLabel} →
                        </span>
                      )}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDismiss(item.id)}
                    aria-label="Eliminar alerta"
                    className="shrink-0 rounded p-0.5 text-slate-400 opacity-70 hover:bg-slate-200/70 hover:text-slate-800 hover:opacity-100 dark:hover:bg-slate-700/70 dark:hover:text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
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
  const timersRef = useRef<Map<string, number>>(new Map());

  const scheduleDismiss = (id: string, delayMs = 6500) => {
    const prev = timersRef.current.get(id);
    if (prev) window.clearTimeout(prev);
    const timer = window.setTimeout(() => {
      timersRef.current.delete(id);
      setToasts((list) => list.filter((t) => t.id !== id));
    }, delayMs);
    timersRef.current.set(id, timer);
  };

  const pauseDismiss = (id: string) => {
    const prev = timersRef.current.get(id);
    if (prev) {
      window.clearTimeout(prev);
      timersRef.current.delete(id);
    }
  };

  useEffect(() => {
    const onNew = (e: Event) => {
      const notif = (e as CustomEvent<PiPushNotification>).detail;
      if (!notif) return;
      setToasts((prev) => [notif, ...prev.filter((t) => t.id !== notif.id)].slice(0, 3));
      scheduleDismiss(notif.id, notif.severity === 'error' ? 9000 : 6500);
    };
    window.addEventListener(PUSH_NOTIFICATION_EVENT, onNew);
    const timers = timersRef.current;
    return () => {
      window.removeEventListener(PUSH_NOTIFICATION_EVENT, onNew);
      timers.forEach((t) => window.clearTimeout(t));
      timers.clear();
    };
  }, []);

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed right-4 top-16 z-[110] flex w-[min(92vw,348px)] flex-col gap-2"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role="status"
          onMouseEnter={() => pauseDismiss(toast.id)}
          onMouseLeave={() => scheduleDismiss(toast.id, 3000)}
          className={`pointer-events-auto flex items-start gap-2.5 rounded-xl border p-3 text-slate-900 shadow-xl backdrop-blur-sm dark:text-slate-100 ${
            toast.severity === 'error'
              ? 'border-rose-400/70 bg-rose-50/95 dark:border-rose-500/50 dark:bg-rose-950/95'
              : toast.severity === 'warning'
                ? 'border-amber-400/70 bg-amber-50/95 dark:border-amber-500/50 dark:bg-amber-950/95'
                : toast.severity === 'success'
                  ? 'border-emerald-400/70 bg-emerald-50/95 dark:border-emerald-500/50 dark:bg-emerald-950/95'
                  : 'border-slate-200 bg-white/95 dark:border-slate-700 dark:bg-slate-900/95'
          }`}
        >
          <div className="mt-0.5">
            <KindIcon kind={toast.kind} />
          </div>
          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={() => {
                markNotificationRead(toast.id);
                if (toast.targetView) onNavigateView(toast.targetView);
                pauseDismiss(toast.id);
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
              {toast.actionLabel && toast.targetView && (
                <span className="mt-1 inline-block text-[10px] font-semibold text-indigo-600 dark:text-cyan-400">
                  {toast.actionLabel} →
                </span>
              )}
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              pauseDismiss(toast.id);
              setToasts((prev) => prev.filter((t) => t.id !== toast.id));
            }}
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

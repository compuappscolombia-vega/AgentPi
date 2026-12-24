import { Globe, Laptop, LogOut, RefreshCw, Send, ShieldAlert } from 'lucide-react';
import type { ActiveSessionLease } from '../lib/sessionGuard';
import { MAX_SIMULTANEOUS_SESSIONS } from '../lib/sessionGuard';

interface ConcurrentSessionBlockedModalProps {
  accountEmail: string;
  activeSessions: ActiveSessionLease[];
  checking: boolean;
  onRetry: () => void;
  onLogout: () => void;
}

function formatRelativeAgo(timestampMs: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestampMs) / 1000));
  if (diffSec < 15) return 'Activa ahora';
  if (diffSec < 60) return `Hace ${diffSec} s`;
  const diffMin = Math.floor(diffSec / 60);
  return `Hace ${diffMin} min`;
}

function PlatformIcon({ platform }: { platform: ActiveSessionLease['platform'] }) {
  if (platform === 'telegram') {
    return <Send className="h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />;
  }
  if (platform === 'desktop') {
    return <Laptop className="h-4 w-4 shrink-0 text-blue-600 dark:text-cyan-400" />;
  }
  return <Globe className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />;
}

export function ConcurrentSessionBlockedModal({
  accountEmail,
  activeSessions,
  checking,
  onRetry,
  onLogout,
}: ConcurrentSessionBlockedModalProps) {
  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="concurrent-session-title"
      className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-md rounded-2xl border border-rose-500/40 bg-white p-6 text-slate-900 shadow-2xl dark:border-rose-500/40 dark:bg-slate-900 dark:text-slate-100">
        <div className="flex items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-rose-100 text-rose-700 dark:bg-rose-950/80 dark:text-rose-300">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <div className="min-w-0">
            <h2
              id="concurrent-session-title"
              className="font-display text-lg font-semibold leading-snug text-slate-900 dark:text-white"
            >
              Límite de sesiones alcanzado
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
              No es permitido tener 3 o más sesiones abiertas simultáneamente con la misma cuenta.
            </p>
          </div>
        </div>

        <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200">
          <span className="font-semibold text-slate-900 dark:text-white">Cuenta:</span>{' '}
          <span className="break-all">{accountEmail}</span>
          <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-300">
            Se permiten máximo <strong>{MAX_SIMULTANEOUS_SESSIONS} sesiones activas</strong> (por ejemplo: PiAgent PC + PiAgent Telegram) comunicadas automáticamente por túnel cifrado cuántico (ML-KEM-768 + AES-256-GCM).
          </p>
        </div>

        {activeSessions.length > 0 && (
          <div className="mt-4 space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Sesiones activas detectadas
            </p>
            <ul className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
              {activeSessions.map((sess) => (
                <li
                  key={sess.deviceSessionId}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <PlatformIcon platform={sess.platform} />
                    <span className="truncate font-medium">{sess.label}</span>
                  </div>
                  <span className="shrink-0 text-[11px] text-slate-500 dark:text-slate-400">
                    {formatRelativeAgo(sess.lastSeenAtMs)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <p className="mt-4 text-xs text-slate-600 dark:text-slate-300">
          Cierra una de las sesiones abiertas en otro dispositivo o pestaña y vuelve a verificar.
        </p>

        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Cerrar esta sesión</span>
          </button>
          <button
            type="button"
            disabled={checking}
            onClick={onRetry}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-60 dark:bg-sky-500 dark:text-slate-950 dark:hover:bg-sky-400"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
            <span>{checking ? 'Verificando...' : 'Reintentar verificación'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

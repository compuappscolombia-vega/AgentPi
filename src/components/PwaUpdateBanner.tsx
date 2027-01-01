import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, ExternalLink, RefreshCw, RotateCcw, X } from 'lucide-react';
import { apiFetch } from '../lib/activeUserSession';
import { emitPushNotification } from '../lib/pushNotifications';

interface DesktopUpdaterState {
  status:
    | 'idle'
    | 'unsupported'
    | 'checking'
    | 'available'
    | 'up-to-date'
    | 'downloading'
    | 'downloaded'
    | 'error';
  currentVersion: string;
  availableVersion: string | null;
  progressPercent: number;
  feedUrl: string;
  isPackaged: boolean;
  message: string;
  checkedAt: number | null;
}

interface PwaUpdateBannerProps {
  accentBarClass: string;
}

interface RemoteUpdateCheckResponse {
  ok?: boolean;
  currentVersion?: string;
  latestVersion?: string | null;
  updateAvailable?: boolean;
  releaseUrl?: string;
  downloadUrl?: string;
  notes?: string;
  canAutoApplyLocal?: boolean;
  checkedAt?: string;
  message?: string;
}

const AUTO_CHECK_INTERVAL_MS = 15 * 60 * 1000;

export function PwaUpdateBanner({ accentBarClass: _accentBarClass }: PwaUpdateBannerProps) {
  const [needRefresh, setNeedRefresh] = useState(false);
  const [offlineReady, setOfflineReady] = useState(false);
  const [updateFunction, setUpdateFunction] = useState<(() => Promise<void>) | null>(null);
  const [desktopState, setDesktopState] = useState<DesktopUpdaterState | null>(null);
  const [remoteUpdate, setRemoteUpdate] = useState<RemoteUpdateCheckResponse | null>(null);
  const [dismissedKey, setDismissedKey] = useState<string>('');
  const [applyingLocal, setApplyingLocal] = useState(false);
  const [localApplyResult, setLocalApplyResult] = useState<{
    ok: boolean;
    message: string;
    reloadRequired?: boolean;
  } | null>(null);
  const lastCheckAtRef = useRef<number>(0);

  const checkRemoteUpdates = useCallback((force = false) => {
    const now = Date.now();
    if (!force && now - lastCheckAtRef.current < AUTO_CHECK_INTERVAL_MS) return;
    lastCheckAtRef.current = now;
    const url = force ? '/api/system/check-update?force=1' : '/api/system/check-update';
    void fetch(url)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: RemoteUpdateCheckResponse | null) => {
        if (data?.ok && data.updateAvailable && data.latestVersion) {
          setRemoteUpdate(data);
          emitPushNotification({
            kind: 'update',
            severity: 'info',
            title: `Actualización PiAgent v${data.latestVersion} disponible`,
            body: data.message || `Tienes v${data.currentVersion}. Actualiza sin perder tus datos ni memorias.`,
            eventKey: `update:remote:${data.latestVersion}`,
          });
        } else if (force && data && !data.updateAvailable) {
          setRemoteUpdate(null);
        }
      })
      .catch(() => {
        // Silent background check; ignore offline errors
      });
  }, []);

  useEffect(() => {
    // 1. PWA service worker refresh hook (if injected)
    const win = window as unknown as {
      __registerSW?: (options?: {
        onNeedRefresh?: () => void;
        onOfflineReady?: () => void;
      }) => (reloadPage?: boolean) => Promise<void>;
    };

    if (typeof win.__registerSW === 'function') {
      const updateFn = win.__registerSW({
        onNeedRefresh: () => {
          setNeedRefresh(true);
        },
        onOfflineReady: () => {
          setOfflineReady(true);
          window.setTimeout(() => setOfflineReady(false), 5000);
        },
      });
      if (typeof updateFn === 'function') {
        setUpdateFunction(() => async () => {
          await updateFn(true);
        });
      }
    }

    // 2. Desktop Electron auto-updater live events
    const updatesApi = window.piDesktop?.updates;
    let unsub: (() => void) | undefined;
    if (updatesApi) {
      void updatesApi.getState().then((st) => setDesktopState(st)).catch(() => {});
      unsub = updatesApi.onStatusChange((st) => {
        setDesktopState(st);
        if (st.status === 'available' && st.availableVersion) {
          emitPushNotification({
            kind: 'update',
            severity: 'info',
            title: `Nueva versión v${st.availableVersion} disponible`,
            body: 'Descárgala desde el banner superior sin perder tus llaves ni memorias.',
            eventKey: `update:desktop:available:${st.availableVersion}`,
          });
        } else if (st.status === 'downloaded' && st.availableVersion) {
          emitPushNotification({
            kind: 'update',
            severity: 'success',
            title: `PiAgent v${st.availableVersion} listo para instalar`,
            body: 'Reinicia con 1 clic para completar la actualización.',
            eventKey: `update:desktop:downloaded:${st.availableVersion}`,
          });
        }
      });
    }

    // 3. Automatic check on startup, every 15 min, on tab visibility, and on manual sync event
    const initialTimer = window.setTimeout(() => {
      checkRemoteUpdates(false);
    }, 4000);

    const intervalTimer = window.setInterval(() => {
      checkRemoteUpdates(false);
    }, AUTO_CHECK_INTERVAL_MS);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkRemoteUpdates(false);
      }
    };
    const onManualSync = (ev: Event) => {
      const detail = (ev as CustomEvent<{ force?: boolean } | undefined>).detail;
      checkRemoteUpdates(Boolean(detail?.force ?? true));
      if (updatesApi) {
        void updatesApi.getState().then((st) => setDesktopState(st)).catch(() => {});
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pi:check-updates', onManualSync);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pi:check-updates', onManualSync);
      unsub?.();
    };
  }, [checkRemoteUpdates]);

  const handleApplyLocalUpdate = useCallback(async () => {
    setApplyingLocal(true);
    setLocalApplyResult(null);
    try {
      const res = await apiFetch('/api/system/apply-update', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'PiAgent',
        },
      });
      const data = (await res.json()) as {
        ok?: boolean;
        reloadRequired?: boolean;
        message?: string;
        error?: string;
      };
      if (res.ok && data.ok) {
        setLocalApplyResult({
          ok: true,
          reloadRequired: Boolean(data.reloadRequired),
          message: data.message || 'Actualización aplicada correctamente.',
        });
      } else {
        setLocalApplyResult({
          ok: false,
          message: data.error || data.message || 'No se pudo aplicar la actualización automáticamente.',
        });
      }
    } catch {
      setLocalApplyResult({
        ok: false,
        message: 'No se pudo conectar con el servidor local para actualizar.',
      });
    } finally {
      setApplyingLocal(false);
    }
  }, []);

  const hasDesktopBanner = Boolean(
    desktopState &&
      (desktopState.status === 'available' ||
        desktopState.status === 'downloading' ||
        desktopState.status === 'downloaded'),
  );
  const desktopKey = hasDesktopBanner
    ? `desktop:${desktopState?.status}:${desktopState?.availableVersion || ''}`
    : '';
  const remoteKey = remoteUpdate?.updateAvailable
    ? `remote:${remoteUpdate.latestVersion || ''}`
    : '';

  const showDesktop = hasDesktopBanner && dismissedKey !== desktopKey;
  const showRemote = !showDesktop && Boolean(remoteKey) && dismissedKey !== remoteKey;
  const showLocalResult = Boolean(localApplyResult);
  const showPwa = !showDesktop && !showRemote && !showLocalResult && (needRefresh || offlineReady);

  if (!showDesktop && !showRemote && !showLocalResult && !showPwa) return null;

  let title = '';
  let subtitle = '';
  let versionBadge = '';
  let notesPreview = '';
  let currentKey = '';

  if (showLocalResult && localApplyResult) {
    title = localApplyResult.ok ? 'Actualización aplicada' : 'No se pudo actualizar automáticamente';
    subtitle = localApplyResult.message;
  } else if (showDesktop && desktopState) {
    currentKey = desktopKey;
    if (desktopState.availableVersion) {
      versionBadge = `v${desktopState.currentVersion} → v${desktopState.availableVersion}`;
    }
    if (desktopState.status === 'downloaded') {
      title = `¡PiAgent v${desktopState.availableVersion || ''} listo para instalar!`;
      subtitle = 'Reinicia ahora con 1 clic sin perder tus llaves ni conversaciones.';
    } else if (desktopState.status === 'downloading') {
      title = `Descargando actualización v${desktopState.availableVersion || ''} (${Math.round(desktopState.progressPercent || 0)}%)`;
      subtitle = 'Tus datos cifrados y configuraciones se mantienen intactos.';
    } else {
      title = `¡Nueva versión PiAgent v${desktopState.availableVersion || ''} disponible!`;
      subtitle = 'Descárgala directamente desde aquí sin necesidad de compilar el instalador.';
    }
  } else if (showRemote && remoteUpdate) {
    currentKey = remoteKey;
    if (remoteUpdate.currentVersion && remoteUpdate.latestVersion) {
      versionBadge = `v${remoteUpdate.currentVersion} → v${remoteUpdate.latestVersion}`;
    }
    title = `¡Nueva versión PiAgent v${remoteUpdate.latestVersion} disponible!`;
    subtitle =
      remoteUpdate.message ||
      `Tienes v${remoteUpdate.currentVersion}. Actualiza sin perder tus llaves ni chats.`;
    notesPreview = (remoteUpdate.notes || '')
      .split(/\r?\n/)
      .map((line) => line.replace(/^#+\s*/, '').trim())
      .find(Boolean) || '';
  } else {
    title = needRefresh
      ? '¡Nueva versión de PiAgent disponible!'
      : 'PiAgent listo para uso sin conexión';
    subtitle = needRefresh
      ? 'Actualiza ahora con 1 clic para obtener las últimas mejoras sin perder tus datos.'
      : 'Los recursos de la aplicación se han guardado en tu navegador.';
  }

  return (
    <div
      role="region"
      aria-label="Notificación de actualización de la aplicación"
      className="pi-neon-surface shrink-0 border-b border-blue-200 bg-blue-50 px-4 py-2 text-xs text-slate-900 shadow-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white z-50 flex flex-wrap items-center justify-between gap-3"
    >
      <div className="flex items-center gap-2.5 min-w-0 flex-1">
        <span
          className={`flex h-7 w-7 items-center justify-center rounded-lg text-white shrink-0 ${
            showLocalResult && localApplyResult?.ok
              ? 'bg-emerald-600'
              : showLocalResult && !localApplyResult?.ok
                ? 'bg-rose-600'
                : 'bg-blue-600'
          }`}
        >
          {showLocalResult && localApplyResult?.ok ? (
            <CheckCircle2 className="h-3.5 w-3.5" />
          ) : showDesktop && desktopState?.status === 'downloaded' ? (
            <RotateCcw className="h-3.5 w-3.5" />
          ) : applyingLocal || needRefresh || desktopState?.status === 'downloading' ? (
            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Download className="h-3.5 w-3.5" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-semibold text-slate-900 dark:text-white truncate">{title}</p>
            {versionBadge && (
              <span className="shrink-0 rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100">
                {versionBadge}
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-700 dark:text-slate-200 truncate">{subtitle}</p>
          {notesPreview && !showLocalResult && (
            <p className="text-[10px] text-slate-600 dark:text-slate-300 truncate">{notesPreview}</p>
          )}
          {showDesktop && desktopState?.status === 'downloading' && (
            <div className="mt-1 h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
              <div
                className="h-full bg-emerald-600 transition-all"
                style={{ width: `${Math.min(100, Math.max(4, Math.round(desktopState.progressPercent || 0)))}%` }}
              />
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 shrink-0">
        {showLocalResult && localApplyResult?.reloadRequired && (
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Recargar PiAgent</span>
          </button>
        )}

        {!showLocalResult && showDesktop && desktopState?.status === 'available' && (
          <button
            type="button"
            onClick={() => void window.piDesktop?.updates?.downloadUpdate()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Descargar v{desktopState.availableVersion}</span>
          </button>
        )}

        {!showLocalResult && showDesktop && desktopState?.status === 'downloaded' && (
          <button
            type="button"
            onClick={() => void window.piDesktop?.updates?.installAndRestart()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reiniciar e instalar</span>
          </button>
        )}

        {!showLocalResult && showRemote && remoteUpdate?.canAutoApplyLocal && (
          <button
            type="button"
            disabled={applyingLocal}
            onClick={() => void handleApplyLocalUpdate()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${applyingLocal ? 'animate-spin' : ''}`} />
            <span>{applyingLocal ? 'Actualizando...' : 'Actualizar ahora (1 clic)'}</span>
          </button>
        )}

        {!showLocalResult && showRemote && remoteUpdate && (remoteUpdate.downloadUrl || remoteUpdate.releaseUrl) && (
          <a
            href={remoteUpdate.downloadUrl || remoteUpdate.releaseUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap ${
              remoteUpdate.canAutoApplyLocal
                ? 'border border-slate-500 bg-slate-800 hover:bg-slate-700'
                : 'bg-emerald-600 hover:bg-emerald-700'
            }`}
          >
            <ExternalLink className="h-3.5 w-3.5" />
            <span>{remoteUpdate.downloadUrl ? `Descargar v${remoteUpdate.latestVersion}` : 'Ver versión'}</span>
          </a>
        )}

        {!showLocalResult && showPwa && needRefresh && (
          <button
            type="button"
            onClick={() => {
              if (updateFunction) {
                void updateFunction();
              } else {
                window.location.reload();
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Actualizar ahora</span>
          </button>
        )}

        <button
          type="button"
          aria-label="Cerrar aviso"
          onClick={() => {
            if (showLocalResult) {
              setLocalApplyResult(null);
            } else if (currentKey) {
              setDismissedKey(currentKey);
            } else {
              setNeedRefresh(false);
              setOfflineReady(false);
            }
          }}
          className="rounded-md p-1 text-slate-700 hover:bg-slate-200 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

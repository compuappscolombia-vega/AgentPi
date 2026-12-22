import { useEffect, useState } from 'react';
import { Download, ExternalLink, RefreshCw, RotateCcw, X } from 'lucide-react';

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
  message?: string;
}

export function PwaUpdateBanner({ accentBarClass: _accentBarClass }: PwaUpdateBannerProps) {
  const [needRefresh, setNeedRefresh] = useState(false);
  const [offlineReady, setOfflineReady] = useState(false);
  const [updateFunction, setUpdateFunction] = useState<(() => Promise<void>) | null>(null);
  const [desktopState, setDesktopState] = useState<DesktopUpdaterState | null>(null);
  const [remoteUpdate, setRemoteUpdate] = useState<RemoteUpdateCheckResponse | null>(null);
  const [dismissedKey, setDismissedKey] = useState<string>('');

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
      unsub = updatesApi.onStatusChange((st) => setDesktopState(st));
    }

    // 3. Background silent release check (works in web, unpacked local C:\Pi, and packaged .exe)
    const checkTimer = window.setTimeout(() => {
      void fetch('/api/system/check-update')
        .then((r) => (r.ok ? r.json() : null))
        .then((data: RemoteUpdateCheckResponse | null) => {
          if (data?.ok && data.updateAvailable && data.latestVersion) {
            setRemoteUpdate(data);
          }
        })
        .catch(() => {
          // Silent background check; ignore offline errors
        });
    }, 5500);

    return () => {
      window.clearTimeout(checkTimer);
      unsub?.();
    };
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
  const showPwa = !showDesktop && !showRemote && (needRefresh || offlineReady);

  if (!showDesktop && !showRemote && !showPwa) return null;

  let title = '';
  let subtitle = '';
  let currentKey = '';

  if (showDesktop && desktopState) {
    currentKey = desktopKey;
    if (desktopState.status === 'downloaded') {
      title = `¡PiAgent v${desktopState.availableVersion || ''} listo para instalar!`;
      subtitle = 'Reinicia ahora con 1 clic sin perder tus llaves ni conversaciones.';
    } else if (desktopState.status === 'downloading') {
      title = `Descargando actualización v${desktopState.availableVersion || ''} (${desktopState.progressPercent}%)`;
      subtitle = 'Tus datos cifrados y configuraciones se mantienen intactos.';
    } else {
      title = `¡Nueva versión PiAgent v${desktopState.availableVersion || ''} disponible!`;
      subtitle = 'Descárgala directamente desde aquí sin necesidad de compilar el instalador.';
    }
  } else if (showRemote && remoteUpdate) {
    currentKey = remoteKey;
    title = `¡Nueva versión PiAgent v${remoteUpdate.latestVersion} disponible!`;
    subtitle =
      remoteUpdate.message ||
      `Tienes v${remoteUpdate.currentVersion}. Actualiza sin perder tus llaves ni chats.`;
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
      className="pi-neon-surface shrink-0 border-b border-blue-200 bg-blue-50/95 px-4 py-2 text-xs text-slate-900 shadow-xs dark:border-cyan-900/60 dark:bg-slate-900 dark:text-slate-100 z-50 flex flex-wrap items-center justify-between gap-3"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-600 text-white shrink-0 shadow-xs">
          {showDesktop && desktopState?.status === 'downloaded' ? (
            <RotateCcw className="h-3.5 w-3.5" />
          ) : needRefresh || desktopState?.status === 'downloading' ? (
            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Download className="h-3.5 w-3.5" />
          )}
        </span>
        <div className="min-w-0">
          <p className="font-semibold text-slate-900 dark:text-white truncate">
            {title}
          </p>
          <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
            {subtitle}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {showDesktop && desktopState?.status === 'available' && (
          <button
            type="button"
            onClick={() => void window.piDesktop?.updates?.downloadUpdate()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 transition-colors whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Descargar v{desktopState.availableVersion}</span>
          </button>
        )}

        {showDesktop && desktopState?.status === 'downloaded' && (
          <button
            type="button"
            onClick={() => void window.piDesktop?.updates?.installAndRestart()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 transition-colors whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reiniciar e instalar</span>
          </button>
        )}

        {showRemote && remoteUpdate && (remoteUpdate.downloadUrl || remoteUpdate.releaseUrl) && (
          <a
            href={remoteUpdate.downloadUrl || remoteUpdate.releaseUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 transition-colors whitespace-nowrap"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            <span>Descargar v{remoteUpdate.latestVersion}</span>
          </a>
        )}

        {showPwa && needRefresh && (
          <button
            type="button"
            onClick={() => {
              if (updateFunction) {
                void updateFunction();
              } else {
                window.location.reload();
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-blue-700 transition-colors whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Actualizar ahora</span>
          </button>
        )}

        <button
          type="button"
          aria-label="Cerrar aviso"
          onClick={() => {
            if (currentKey) {
              setDismissedKey(currentKey);
            } else {
              setNeedRefresh(false);
              setOfflineReady(false);
            }
          }}
          className="rounded-md p-1 text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

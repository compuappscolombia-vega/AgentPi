import { useEffect, useState } from 'react';
import { Download, RefreshCw, X } from 'lucide-react';

interface PwaUpdateBannerProps {
  accentBarClass: string;
}

export function PwaUpdateBanner({ accentBarClass: _accentBarClass }: PwaUpdateBannerProps) {
  const [needRefresh, setNeedRefresh] = useState(false);
  const [offlineReady, setOfflineReady] = useState(false);
  const [updateFunction, setUpdateFunction] = useState<(() => Promise<void>) | null>(null);

  useEffect(() => {
    // Check if registerSW is present on window (injected by vite-plugin-pwa)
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
  }, []);

  if (!needRefresh && !offlineReady) return null;

  return (
    <div
      role="region"
      aria-label="Notificación de actualización de la aplicación"
      className="pi-neon-surface shrink-0 border-b border-blue-200 bg-blue-50/90 px-4 py-2.5 text-xs text-slate-900 shadow-xs backdrop-blur-md dark:border-cyan-900/60 dark:bg-slate-900 dark:text-slate-100 z-50 flex flex-wrap items-center justify-between gap-3"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-600 text-white shrink-0 shadow-xs">
          {needRefresh ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
        </span>
        <div className="min-w-0">
          <p className="font-semibold text-slate-900 dark:text-white truncate">
            {needRefresh
              ? '¡Nueva versión de PiAgent disponible!'
              : 'PiAgent listo para uso sin conexión (Offline Ready)'}
          </p>
          <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
            {needRefresh
              ? 'Actualiza ahora con 1 clic para obtener las últimas mejoras sin perder tus datos.'
              : 'Los recursos de la aplicación se han guardado en tu navegador.'}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {needRefresh && (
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
            setNeedRefresh(false);
            setOfflineReady(false);
          }}
          className="rounded-md p-1 text-slate-500 hover:bg-slate-200/60 dark:text-slate-400 dark:hover:bg-slate-800"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

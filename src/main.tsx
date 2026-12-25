import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {ErrorBoundary} from './components/ErrorBoundary.tsx';
import './index.css';

if (typeof window !== 'undefined') {
  window.addEventListener('unhandledrejection', (event) => {
    const msg = event.reason instanceof Error ? event.reason.message : String(event.reason ?? '');
    if (msg.includes('WebSocket closed without opened')) {
      event.preventDefault();
    }
  });

  const isElectronDesktop =
    'piDesktop' in window || /Electron/i.test(navigator.userAgent || '');

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      if (isElectronDesktop) {
        // Inside the packaged .exe, assets are served locally from disk.
        // Unregister any leftover SW from older versions so updates never freeze on stale chunks.
        void navigator.serviceWorker
          .getRegistrations()
          .then((regs) => Promise.all(regs.map((r) => r.unregister())))
          .catch(() => {});
        if ('caches' in window) {
          void caches
            .keys()
            .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
            .catch(() => {});
        }
      } else {
        void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
      }
    });
  }
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);

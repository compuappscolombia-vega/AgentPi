import { useState } from 'react';
import { Lock, Unlock } from 'lucide-react';

interface VaultLockScreenProps {
  onUnlock: (passphrase: string) => Promise<void>;
  onResetVault: () => Promise<void>;
}

export function VaultLockScreen({ onUnlock, onResetVault }: VaultLockScreenProps) {
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passphrase.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await onUnlock(passphrase.trim());
    } catch {
      setError('Contraseña incorrecta. Verifica tu frase de cifrado local.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6 dark:bg-slate-950">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-900 text-white dark:bg-blue-600">
            <Lock className="h-5 w-5" />
          </span>
          <div>
            <h1 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              Bóveda local de Pi cifrada
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Cifrado AES-256-GCM en tu navegador
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <label className="block">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Contraseña de desbloqueo
            </span>
            <input
              type="password"
              autoFocus
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              placeholder="Ingresa tu contraseña local..."
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
            />
          </label>

          {error && (
            <p className="text-xs text-red-600 dark:text-red-400">{error}</p>
          )}

          <button
            type="submit"
            disabled={busy || !passphrase.trim()}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
          >
            <Unlock className="h-4 w-4" />
            <span>{busy ? 'Descifrando...' : 'Desbloquear Pi 3.1416'}</span>
          </button>
        </form>

        <div className="mt-6 border-t border-slate-100 pt-4 text-center dark:border-slate-800">
          <button
            type="button"
            onClick={onResetVault}
            className="text-xs text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400"
          >
            Olvidé mi contraseña (reiniciar bóveda local)
          </button>
        </div>
      </div>
    </div>
  );
}

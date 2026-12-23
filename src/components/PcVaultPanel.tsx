import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  HardDrive,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { PIAGENT_VERSION } from '../lib/appVersion';
import {
  KNOWN_VAULT_SECRETS,
  deletePcVaultSecret,
  fetchPcVaultInfo,
  importLocalEnvSecretsToUserVault,
  savePcVaultSecret,
  type PcVaultInfoResponse,
  type VaultSecretStatus,
} from '../lib/pcVaultClient';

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

interface PiDesktopBridge {
  isDesktopApp: boolean;
  platform: string;
  openDataFolder?: () => Promise<{ ok: boolean; path?: string }>;
  pickModelFolder?: () => Promise<{ canceled: boolean; path: string }>;
  pickModelFile?: () => Promise<{ canceled: boolean; path: string }>;
  openExternalAuth?: (url: string) => Promise<{ ok: boolean; error?: string }>;
  updates?: {
    getState: () => Promise<DesktopUpdaterState>;
    setFeedUrl: (
      feedUrl: string,
    ) => Promise<{ ok: boolean; error?: string; state: DesktopUpdaterState }>;
    checkForUpdates: () => Promise<DesktopUpdaterState>;
    downloadUpdate: () => Promise<{ ok: boolean; state: DesktopUpdaterState }>;
    installAndRestart: () => Promise<{ ok: boolean }>;
    onStatusChange: (cb: (state: DesktopUpdaterState) => void) => () => void;
  };
}

declare global {
  interface Window {
    piDesktop?: PiDesktopBridge;
  }
}

interface PcVaultPanelProps {
  isAuthenticated?: boolean;
  activeUserName?: string;
  onRequireAuth?: (actionLabel: string) => boolean;
  onSecretUpdated?: () => void;
}

export function PcVaultPanel({
  isAuthenticated,
  activeUserName,
  onRequireAuth,
  onSecretUpdated,
}: PcVaultPanelProps) {
  const [info, setInfo] = useState<PcVaultInfoResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [filterText, setFilterText] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [revealedInputs, setRevealedInputs] = useState<Record<string, boolean>>({});
  const [savingKey, setSavingKey] = useState<string | null>(null);

  const [customKeyName, setCustomKeyName] = useState('');
  const [customKeyValue, setCustomKeyValue] = useState('');
  const [customRevealed, setCustomRevealed] = useState(false);

  const [updaterState, setUpdaterState] = useState<DesktopUpdaterState | null>(
    null,
  );
  const [feedUrlDraft, setFeedUrlDraft] = useState('');
  const [updaterBusy, setUpdaterBusy] = useState(false);
  const [updaterError, setUpdaterError] = useState<string | null>(null);
  const [webUpdateStatus, setWebUpdateStatus] = useState<{
    checking: boolean;
    message: string;
    latestVersion?: string | null;
    updateAvailable?: boolean;
    downloadUrl?: string;
    releaseUrl?: string;
  }>({ checking: false, message: '' });
  const [importingEnv, setImportingEnv] = useState(false);

  const loadInfo = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchPcVaultInfo();
      setInfo(res);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'No se pudo consultar la bóveda local.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInfo();
  }, [loadInfo, isAuthenticated]);

  useEffect(() => {
    const onAuthChanged = () => {
      void loadInfo();
    };
    window.addEventListener('pi:auth-changed', onAuthChanged);
    return () => window.removeEventListener('pi:auth-changed', onAuthChanged);
  }, [loadInfo]);

  useEffect(() => {
    const updatesApi = window.piDesktop?.updates;
    if (!updatesApi) return;
    let active = true;
    void updatesApi.getState().then((st) => {
      if (!active) return;
      setUpdaterState(st);
      setFeedUrlDraft(st.feedUrl || '');
    });
    const unsub = updatesApi.onStatusChange((st) => {
      setUpdaterState(st);
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  const statusByName = useMemo(() => {
    const map = new Map<string, VaultSecretStatus>();
    for (const item of info?.secrets || []) {
      map.set(item.name, item);
    }
    return map;
  }, [info?.secrets]);

  const entries = useMemo(() => {
    const knownSet = new Set(KNOWN_VAULT_SECRETS.map((k) => k.name));
    const extras = (info?.secrets || [])
      .filter((s) => !knownSet.has(s.name))
      .map((s) => ({
        name: s.name,
        label: s.name,
        provider: 'Variable personalizada',
        placeholder: 'Valor secreto...',
        helper: 'Credencial personalizada almacenada cifrada en disco.',
      }));

    const all = [...KNOWN_VAULT_SECRETS, ...extras];
    const q = filterText.trim().toLowerCase();
    if (!q) return all;
    return all.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.label.toLowerCase().includes(q) ||
        item.provider.toLowerCase().includes(q),
    );
  }, [filterText, info?.secrets]);

  const isVaultLocked = isAuthenticated === false || info?.authenticated === false;
  const isLocalVaultWritable = Boolean(info?.vaultWritable);

  const handleSaveSecret = async (name: string, rawValue?: string) => {
    if (onRequireAuth && !onRequireAuth(`guardar ${name} en tu bóveda privada`)) {
      return;
    }
    const value = (rawValue ?? drafts[name] ?? '').trim();
    if (!value) {
      setError(`Introduce primero un valor para ${name}.`);
      return;
    }
    setSavingKey(name);
    setError(null);
    setNotice(null);
    try {
      await savePcVaultSecret(name, value, { isLocalVaultWritable });
      setDrafts((prev) => ({ ...prev, [name]: '' }));
      setRevealedInputs((prev) => ({ ...prev, [name]: false }));
      setNotice(
        isLocalVaultWritable
          ? `${name} cifrada en tu bóveda privada del PC y activada al instante.`
          : `${name} cifrada en la bóveda privada de tu navegador para esta cuenta.`,
      );
      window.dispatchEvent(new CustomEvent('pi:vault-updated'));
      await loadInfo();
      onSecretUpdated?.();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : `Error al guardar ${name}.`,
      );
    } finally {
      setSavingKey(null);
    }
  };

  const handleDeleteSecret = async (name: string) => {
    if (onRequireAuth && !onRequireAuth(`eliminar ${name} de tu bóveda privada`)) {
      return;
    }
    setSavingKey(name);
    setError(null);
    setNotice(null);
    try {
      await deletePcVaultSecret(name, { isLocalVaultWritable });
      setNotice(`${name} eliminada de tu bóveda privada.`);
      window.dispatchEvent(new CustomEvent('pi:vault-updated'));
      await loadInfo();
      onSecretUpdated?.();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : `Error al eliminar ${name}.`,
      );
    } finally {
      setSavingKey(null);
    }
  };

  const handleAddCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (onRequireAuth && !onRequireAuth('agregar una variable secreta privada')) {
      return;
    }
    const cleanName = customKeyName.trim().toUpperCase();
    const cleanVal = customKeyValue.trim();
    if (!cleanName || !cleanVal) {
      setError('Indica nombre de variable y valor secreto.');
      return;
    }
    setSavingKey(cleanName);
    setError(null);
    setNotice(null);
    try {
      await savePcVaultSecret(cleanName, cleanVal, { isLocalVaultWritable });
      setCustomKeyName('');
      setCustomKeyValue('');
      setCustomRevealed(false);
      setNotice(`${cleanName} guardada en tu bóveda privada cifrada.`);
      window.dispatchEvent(new CustomEvent('pi:vault-updated'));
      await loadInfo();
      onSecretUpdated?.();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : `Error al guardar ${cleanName}.`,
      );
    } finally {
      setSavingKey(null);
    }
  };

  const handleImportLocalEnv = async () => {
    if (onRequireAuth && !onRequireAuth('importar credenciales desde .env.local')) {
      return;
    }
    setImportingEnv(true);
    setError(null);
    setNotice(null);
    try {
      const imported = await importLocalEnvSecretsToUserVault();
      setNotice(
        imported.length > 0
          ? `Importadas ${imported.length} llave(s) a tu bóveda privada: ${imported.join(', ')}.`
          : 'Todas las variables detectadas ya estaban guardadas en tu bóveda privada.',
      );
      window.dispatchEvent(new CustomEvent('pi:vault-updated'));
      await loadInfo();
      onSecretUpdated?.();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'No se pudieron importar las variables locales.',
      );
    } finally {
      setImportingEnv(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto p-3 space-y-3">
      {/* Architecture & Security Status Card */}
      <section className="pi-neon-subtle rounded-xl p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
              Bóveda Local Cifrada (PC)
            </h3>
          </div>
          <button
            type="button"
            onClick={() => void loadInfo()}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[10px] font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            <span>Actualizar</span>
          </button>
        </div>

        <p className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
          <strong>Guía rápida:</strong> 1. Pega y guarda tus claves API (Gemini, Groq, Token MCP, etc.) · 2. En{' '}
          <strong>Proxy / Webservices</strong> o <strong>Estudio → MCP</strong> selecciona la variable guardada (ej.{' '}
          <code className="font-mono">GROQ_API_KEY</code>) sin exponer el valor real.
        </p>

        {isVaultLocked ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-[11px] leading-relaxed text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200 space-y-2">
            <div className="flex items-center gap-1.5 font-semibold">
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span>Bóveda privada bloqueada (sesión requerida)</span>
            </div>
            <p>
              Cada usuario registrado en PiAgent posee su propia bóveda cifrada independiente para guardar Gemini, Frameo, Groq, Ollama o tokens MCP sin mezclarse ni quedar expuesta a terceros.
            </p>
            <button
              type="button"
              onClick={() =>
                onRequireAuth?.('configurar tu bóveda privada de API Keys')
              }
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>Iniciar sesión o registrarse para configurar llaves</span>
            </button>
          </div>
        ) : info && !info.vaultWritable ? (
          <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-2.5 text-[11px] leading-relaxed text-blue-900 dark:border-cyan-900/60 dark:bg-cyan-950/30 dark:text-cyan-100 space-y-1.5">
            <div className="flex items-center justify-between gap-2 font-semibold">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                <span>
                  Bóveda privada en navegador ({activeUserName || 'tu cuenta'})
                </span>
              </span>
              <span className="font-mono text-[10px] opacity-80">AES-256-GCM</span>
            </div>
            <p>
              En modo remoto/nube tus llaves se cifran localmente en tu navegador solo para esta cuenta y se inyectan de forma aislada al servidor al ejecutar trabajos. Nunca se comparten con otros usuarios ni se suben a Firestore.
            </p>
          </div>
        ) : (
          <div className="space-y-2 text-[11px] text-slate-600 dark:text-slate-300">
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-lg border border-slate-200/80 bg-white/70 p-2 dark:border-slate-800 dark:bg-slate-950/60">
                <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                  Cifrado en disco ({activeUserName || 'Usuario'})
                </span>
                <span className="font-mono text-[11px] font-semibold text-slate-900 dark:text-slate-100">
                  {info?.encryption || 'AES-256-GCM'}
                </span>
              </div>
              <div className="rounded-lg border border-slate-200/80 bg-white/70 p-2 dark:border-slate-800 dark:bg-slate-950/60">
                <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                  Protección de llave
                </span>
                <span className="font-mono text-[11px] font-semibold text-slate-900 dark:text-slate-100">
                  {info?.usingOsKeychain
                    ? 'SO Keychain / DPAPI'
                    : 'Archivo 0600 local'}
                </span>
              </div>
            </div>

            {info?.dataDir && (
              <div className="rounded-lg border border-slate-200/80 bg-slate-50 p-2 dark:border-slate-800 dark:bg-slate-950/70 space-y-1">
                <div className="flex items-center gap-1.5 text-[10px] font-medium text-slate-500 dark:text-slate-400">
                  <FolderOpen className="h-3 w-3 shrink-0" />
                  <span>Carpeta de datos aislada en tu PC</span>
                </div>
                <p className="break-all font-mono text-[10px] text-slate-800 dark:text-slate-200">
                  {info.dataDir}
                </p>
                <div className="flex items-center justify-between pt-1 text-[10px] text-slate-500 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1">
                    <HardDrive className="h-3 w-3" />
                    <span>DB local + {info.secretCount} llaves privadas</span>
                  </span>
                  <span className="font-mono">
                    {info.isDesktopApp ? 'App Escritorio' : 'Localhost PC'}
                  </span>
                </div>
              </div>
            )}

            {info?.isLocalClient &&
              Array.isArray(info.localEnvImportCandidates) &&
              info.localEnvImportCandidates.length > 0 && (
                <div className="rounded-lg border border-emerald-200/80 bg-emerald-50/70 p-2.5 dark:border-emerald-900/60 dark:bg-emerald-950/30 space-y-1.5">
                  <p className="text-[11px] font-medium text-emerald-900 dark:text-emerald-200">
                    Detectamos {info.localEnvImportCandidates.length} variable(s) en tu{' '}
                    <code className="font-mono">.env.local</code> ({info.localEnvImportCandidates.join(', ')}). No se activan automáticamente por privacidad entre cuentas.
                  </p>
                  <button
                    type="button"
                    disabled={importingEnv}
                    onClick={() => void handleImportLocalEnv()}
                    className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-2.5 py-1 text-[10px] font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    <Download className="h-3 w-3" />
                    <span>
                      {importingEnv
                        ? 'Importando a mi bóveda...'
                        : 'Importar .env.local a mi cuenta privada'}
                    </span>
                  </button>
                </div>
              )}
          </div>
        )}

        {error && (
          <p className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
            {error}
          </p>
        )}

        {notice && (
          <p className="flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            <span>{notice}</span>
          </p>
        )}
      </section>

      {/* Secrets List */}
      {!isVaultLocked && (
        <>
          <section className="pi-neon-subtle rounded-xl p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <KeyRound className="h-3.5 w-3.5 text-blue-600 dark:text-cyan-400" />
                <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Credenciales de Conectores y MCP
                </h4>
              </div>
            </div>

            <input
              type="text"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="Filtrar por servicio o variable (ej. FRAMEO, GEMINI, GFLOW)..."
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />

            <div className="space-y-2">
              {entries.map((spec) => {
                const status = statusByName.get(spec.name);
                const draftVal = drafts[spec.name] ?? '';
                const isRevealed = Boolean(revealedInputs[spec.name]);
                const isBusy = savingKey === spec.name;

                return (
                  <div
                    key={spec.name}
                    className="rounded-lg border border-slate-200/80 bg-white/75 p-2.5 space-y-1.5 dark:border-slate-800 dark:bg-slate-950/60"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[11px] font-semibold text-slate-900 dark:text-slate-100">
                            {spec.label}
                          </span>
                          <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                            {spec.name}
                          </span>
                        </div>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400">
                          {spec.helper}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 font-mono text-[10px] font-medium ${
                          status?.configured
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        {status?.source === 'vault'
                          ? `Bóveda PC (${status.maskedPreview})`
                          : status?.source === 'browser'
                            ? `Navegador (${status.maskedPreview})`
                            : status?.source === 'env'
                              ? `Env (${status.maskedPreview})`
                              : 'Sin llave'}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <div className="relative flex-1">
                        <input
                          type={isRevealed ? 'text' : 'password'}
                          value={draftVal}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [spec.name]: e.target.value,
                            }))
                          }
                          placeholder={
                            status?.configured
                              ? 'Escribe nueva llave para rotar/reemplazar...'
                              : spec.placeholder
                          }
                          autoComplete="off"
                          spellCheck={false}
                          className="w-full rounded-md border border-slate-200 bg-white py-1 pl-2 pr-7 font-mono text-[11px] text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          aria-label={
                            isRevealed ? 'Ocultar llave' : 'Mostrar llave'
                          }
                          onClick={() =>
                            setRevealedInputs((prev) => ({
                              ...prev,
                              [spec.name]: !prev[spec.name],
                            }))
                          }
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                        >
                          {isRevealed ? (
                            <EyeOff className="h-3.5 w-3.5" />
                          ) : (
                            <Eye className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>

                      <button
                        type="button"
                        disabled={isBusy || !draftVal.trim()}
                        onClick={() => void handleSaveSecret(spec.name)}
                        className="rounded-md bg-blue-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-700 disabled:opacity-40"
                      >
                        {isBusy ? '...' : 'Guardar'}
                      </button>

                      {(status?.source === 'vault' || status?.source === 'browser') && (
                        <button
                          type="button"
                          aria-label={`Eliminar ${spec.name} de bóveda`}
                          disabled={isBusy}
                          onClick={() => void handleDeleteSecret(spec.name)}
                          className="rounded-md border border-slate-200 p-1 text-slate-500 hover:border-red-300 hover:bg-red-50 hover:text-red-600 disabled:opacity-40 dark:border-slate-700 dark:text-slate-400 dark:hover:border-red-900 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Add Custom Secret Variable */}
          <section className="pi-neon-subtle rounded-xl p-3 space-y-2">
            <div className="flex items-center gap-1.5">
              <Plus className="h-3.5 w-3.5 text-blue-600 dark:text-cyan-400" />
              <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Agregar Variable Secreta Personalizada
              </h4>
            </div>
            <p className="text-[10px] text-slate-500 dark:text-slate-400">
              Útil para cualquier API nueva (ej. <code className="font-mono">ITERA</code>,{' '}
              <code className="font-mono">ITERA_API_KEY</code> o{' '}
              <code className="font-mono">MI_SERVICIO_TOKEN</code>). Aparecerá al instante en el selector de Webservice/REST.
            </p>
            <form onSubmit={(e) => void handleAddCustom(e)} className="space-y-1.5">
              <input
                type="text"
                value={customKeyName}
                onChange={(e) =>
                  setCustomKeyName(
                    e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, ''),
                  )
                }
                placeholder="ITERA_API_KEY"
                autoComplete="off"
                spellCheck={false}
                className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1">
                  <input
                    type={customRevealed ? 'text' : 'password'}
                    value={customKeyValue}
                    onChange={(e) => setCustomKeyValue(e.target.value)}
                    placeholder="Pega el token o API key..."
                    autoComplete="off"
                    spellCheck={false}
                    className="w-full rounded-md border border-slate-200 bg-white py-1.5 pl-2.5 pr-7 font-mono text-[11px] text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    aria-label={
                      customRevealed ? 'Ocultar valor' : 'Mostrar valor'
                    }
                    onClick={() => setCustomRevealed((prev) => !prev)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    {customRevealed ? (
                      <EyeOff className="h-3.5 w-3.5" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
                <button
                  type="submit"
                  disabled={
                    Boolean(savingKey) ||
                    !customKeyName.trim() ||
                    !customKeyValue.trim()
                  }
                  className="rounded-md bg-blue-600 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-blue-700 disabled:opacity-40"
                >
                  Guardar
                </button>
              </div>
            </form>
          </section>
        </>
      )}

      {/* Desktop App Update & Lifecycle Section */}
      <section className="pi-neon-subtle rounded-xl p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Download className="h-3.5 w-3.5 text-blue-600 dark:text-cyan-400" />
            <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Actualizaciones de PiAgent (PC)
            </h4>
          </div>
          <span className="font-mono text-[10px] text-slate-600 dark:text-slate-300">
            v{updaterState?.currentVersion || PIAGENT_VERSION}
          </span>
        </div>

        {window.piDesktop?.updates ? (
          <div className="space-y-2 text-[11px]">
            <div className="flex items-center gap-1.5">
              <input
                type="url"
                value={feedUrlDraft}
                onChange={(e) => setFeedUrlDraft(e.target.value)}
                placeholder="https://tu-servidor-o-releases/piagent"
                className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-[10px] text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <button
                type="button"
                disabled={updaterBusy}
                onClick={() => {
                  const updatesApi = window.piDesktop?.updates;
                  if (!updatesApi) return;
                  setUpdaterBusy(true);
                  setUpdaterError(null);
                  void updatesApi
                    .setFeedUrl(feedUrlDraft)
                    .then((res) => {
                      if (!res.ok && res.error) setUpdaterError(res.error);
                      setUpdaterState(res.state);
                    })
                    .finally(() => setUpdaterBusy(false));
                }}
                className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[10px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                Guardar canal
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={
                  updaterBusy ||
                  updaterState?.status === 'checking' ||
                  updaterState?.status === 'downloading'
                }
                onClick={() => {
                  const updatesApi = window.piDesktop?.updates;
                  if (!updatesApi) return;
                  setUpdaterBusy(true);
                  setUpdaterError(null);
                  void updatesApi
                    .checkForUpdates()
                    .then((st) => setUpdaterState(st))
                    .finally(() => setUpdaterBusy(false));
                }}
                className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-700 disabled:opacity-40"
              >
                <RefreshCw
                  className={`h-3 w-3 ${updaterState?.status === 'checking' ? 'animate-spin' : ''}`}
                />
                <span>Buscar actualizaciones</span>
              </button>

              {updaterState?.status === 'available' && (
                <button
                  type="button"
                  onClick={() => void window.piDesktop?.updates?.downloadUpdate()}
                  className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-700"
                >
                  <Download className="h-3 w-3" />
                  <span>Descargar v{updaterState.availableVersion}</span>
                </button>
              )}

              {updaterState?.status === 'downloaded' && (
                <button
                  type="button"
                  onClick={() => void window.piDesktop?.updates?.installAndRestart()}
                  className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-700"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Reiniciar e instalar</span>
                </button>
              )}

              {window.piDesktop?.openDataFolder && (
                <button
                  type="button"
                  onClick={() => void window.piDesktop?.openDataFolder?.()}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[10px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <FolderOpen className="h-3 w-3" />
                  <span>Abrir carpeta</span>
                </button>
              )}
            </div>

            {updaterError && (
              <p className="text-[10px] text-red-600 dark:text-red-400">
                {updaterError}
              </p>
            )}
            {updaterState?.message && (
              <p className="text-[10px] text-slate-600 dark:text-slate-300">
                {updaterState.message}
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={webUpdateStatus.checking}
                onClick={() => {
                  setWebUpdateStatus({ checking: true, message: 'Consultando nueva versión...' });
                  window.dispatchEvent(new CustomEvent('pi:check-updates', { detail: { force: true } }));
                  void fetch('/api/system/check-update?force=1')
                    .then((r) => r.json())
                    .then((data: {
                      ok?: boolean;
                      latestVersion?: string | null;
                      updateAvailable?: boolean;
                      downloadUrl?: string;
                      releaseUrl?: string;
                      message?: string;
                    }) => {
                      setWebUpdateStatus({
                        checking: false,
                        message: data.message || 'No se pudo consultar actualizaciones.',
                        latestVersion: data.latestVersion,
                        updateAvailable: data.updateAvailable,
                        downloadUrl: data.downloadUrl,
                        releaseUrl: data.releaseUrl,
                      });
                    })
                    .catch(() => {
                      setWebUpdateStatus({
                        checking: false,
                        message: 'No se pudo conectar al canal de actualizaciones.',
                      });
                    });
                }}
                className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-700 disabled:opacity-40"
              >
                <RefreshCw
                  className={`h-3 w-3 ${webUpdateStatus.checking ? 'animate-spin' : ''}`}
                />
                <span>Buscar actualizaciones</span>
              </button>

              {webUpdateStatus.updateAvailable &&
                (webUpdateStatus.downloadUrl || webUpdateStatus.releaseUrl) && (
                  <a
                    href={webUpdateStatus.downloadUrl || webUpdateStatus.releaseUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-700"
                  >
                    <Download className="h-3 w-3" />
                    <span>Descargar v{webUpdateStatus.latestVersion}</span>
                  </a>
                )}
            </div>

            {webUpdateStatus.message && (
              <p className="text-[10px] text-slate-600 dark:text-slate-300">
                {webUpdateStatus.message}
              </p>
            )}

            <p className="text-[10px] leading-relaxed text-slate-500 dark:text-slate-400">
              Para actualizar tu carpeta local sin rehacer el <code className="font-mono">.exe</code>, ejecuta{' '}
              <code className="font-mono">ACTUALIZAR-PIAGENT.bat</code>. Tus chats, memorias y llaves cifradas en{' '}
              <code className="font-mono">%APPDATA%\PiAgent</code> permanecen intactos.
            </p>
          </div>
        )}
      </section>
    </div>
  );
}

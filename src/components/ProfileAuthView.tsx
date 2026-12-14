import { useState } from 'react';
import {
  Check,
  Cloud,
  Database,
  KeyRound,
  LogIn,
  LogOut,
  RefreshCw,
  ShieldAlert,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import { listSavedProfileSummaries } from '../lib/localAuth';
import type {
  AgentRole,
  AppThemeId,
  BoardroomProject,
  MemoryCategory,
  MemoryItem,
  PiLocalSnapshot,
  UserProfile,
} from '../types/pi';
import { PrivacyView } from './PrivacyView';
import { ThemePicker } from './ThemePicker';

const CLOUD_CATEGORY_META: Array<{
  id: MemoryCategory;
  label: string;
  description: string;
}> = [
  {
    id: 'preferencias',
    label: 'Preferencias',
    description: 'Estilo de respuesta, idioma habitual y preferencias personales.',
  },
  {
    id: 'conocimiento',
    label: 'Conocimiento',
    description: 'Hechos clave, definiciones, conceptos y contexto de dominio.',
  },
  {
    id: 'tecnico',
    label: 'Técnico',
    description: 'Arquitectura, código, endpoints, comandos y parámetros técnicos.',
  },
  {
    id: 'proyectos',
    label: 'Proyectos',
    description: 'Metas activas, entregables, decisiones y seguimiento de tareas.',
  },
  {
    id: 'adaptacion',
    label: 'Adaptación',
    description: 'Correcciones de tono, formato y ajustes aprendidos por Pi.',
  },
];

interface ProfileAuthViewProps {
  activeUser: UserProfile | null;
  theme: AppThemeId;
  storageKB: number;
  sessionsCount: number;
  memoriesCount: number;
  rolesCount: number;
  roles: AgentRole[];
  memories: MemoryItem[];
  cloudMemoryCategories: MemoryCategory[];
  onChangeCloudMemoryCategories: (categories: MemoryCategory[]) => void;
  onForceCloudSync?: () => Promise<void>;
  cloudSyncStatus?: 'idle' | 'syncing' | 'synced' | 'error';
  cloudSyncError?: string | null;
  authGateReason?: string | null;
  onCloudGoogleLogin: (mode?: 'popup' | 'redirect') => Promise<void>;
  onLogin: (input: { email: string; password: string }) => Promise<void>;
  onRegister: (input: {
    name: string;
    email: string;
    password: string;
    bio: string;
    preferredTheme: AppThemeId;
    migrateGuestData: boolean;
  }) => Promise<void>;
  onUpdateProfile: (
    patch: Partial<Pick<UserProfile, 'name' | 'bio' | 'preferredTheme'>>,
  ) => void;
  onLogout: () => Promise<void>;
  onExportSnapshot: () => PiLocalSnapshot;
  onImportSnapshot: (snapshot: PiLocalSnapshot) => Promise<void>;
  onImportBoardroomProjects: (
    projects: BoardroomProject[],
  ) => Promise<{ addedCount: number; updatedCount: number }>;
  onLockWithPassphrase: (passphrase: string) => Promise<void>;
  onWipeAllData: () => Promise<void>;
}

export function ProfileAuthView({
  activeUser,
  theme,
  storageKB,
  sessionsCount,
  memoriesCount,
  rolesCount,
  roles,
  memories,
  cloudMemoryCategories,
  onChangeCloudMemoryCategories,
  onForceCloudSync,
  cloudSyncStatus = 'idle',
  cloudSyncError = null,
  authGateReason = null,
  onCloudGoogleLogin,
  onLogin,
  onRegister,
  onUpdateProfile,
  onLogout,
  onExportSnapshot,
  onImportSnapshot,
  onImportBoardroomProjects,
  onLockWithPassphrase,
  onWipeAllData,
}: ProfileAuthViewProps) {
  const [authTab, setAuthTab] = useState<'login' | 'register'>('login');

  // Login state
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // Register state
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirm, setRegConfirm] = useState('');
  const [regBio, setRegBio] = useState('');
  const [regTheme, setRegTheme] = useState<AppThemeId>(theme);
  const [migrateGuestData, setMigrateGuestData] = useState(false);

  // Active profile editor state
  const [editName, setEditName] = useState(activeUser?.name ?? '');
  const [editBio, setEditBio] = useState(activeUser?.bio ?? '');
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [persistenceNotice, setPersistenceNotice] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const savedProfiles = listSavedProfileSummaries();
  const selectedCategorySet = new Set<MemoryCategory>(cloudMemoryCategories);
  const coveredMemoriesCount = memories.filter((m) =>
    selectedCategorySet.has(m.category),
  ).length;

  const toggleCloudCategory = (cat: MemoryCategory) => {
    const next = selectedCategorySet.has(cat)
      ? cloudMemoryCategories.filter((c) => c !== cat)
      : [...cloudMemoryCategories, cat];
    onChangeCloudMemoryCategories(next);
    setPersistenceNotice('Preferencia de redundancia actualizada.');
    window.setTimeout(() => setPersistenceNotice(null), 2500);
  };

  const applyCategoryPreset = (cats: MemoryCategory[]) => {
    onChangeCloudMemoryCategories(cats);
    setPersistenceNotice('Selección de categorías actualizada.');
    window.setTimeout(() => setPersistenceNotice(null), 2500);
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setBusy(true);
    try {
      await onLogin({ email: loginEmail, password: loginPassword });
      setLoginPassword('');
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'No se pudo iniciar sesión.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);

    if (regPassword !== regConfirm) {
      setAuthError('Las contraseñas no coinciden.');
      return;
    }

    setBusy(true);
    try {
      await onRegister({
        name: regName,
        email: regEmail,
        password: regPassword,
        bio: regBio,
        preferredTheme: regTheme,
        migrateGuestData,
      });
      setRegPassword('');
      setRegConfirm('');
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'No se pudo registrar el perfil.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSaveProfileMeta = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeUser || editName.trim().length < 2) return;
    onUpdateProfile({
      name: editName.trim(),
      bio: editBio.trim(),
    });
    setSavedNotice('Perfil actualizado y guardado en tu dispositivo.');
    window.setTimeout(() => setSavedNotice(null), 3000);
  };

  return (
    <div className="flex-1 overflow-y-auto bg-slate-50/50 p-3 sm:p-6 lg:p-8 dark:bg-slate-950">
      <div className="mx-auto max-w-4xl space-y-10">
        {/* Account Profile & Local Auth Section */}
        <section className="space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5 dark:border-slate-800">
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-blue-700 dark:text-cyan-400">
                {activeUser?.authSource === 'cloud' ? (
                  <Cloud className="h-4 w-4" />
                ) : (
                  <UserCheck className="h-4 w-4" />
                )}
                <span>
                  {activeUser?.authSource === 'cloud'
                    ? 'Perfil sincronizado en Cloud Firestore + bóveda local'
                    : 'Acceso universal (Google sin Firestore y bóveda local en PC/Web)'}
                </span>
              </div>
              <h1 className="mt-2 font-display text-2xl font-semibold text-slate-900 dark:text-white">
                {activeUser
                  ? `Perfil de ${activeUser.name}`
                  : 'Iniciar sesión o registrarse'}
              </h1>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                Inicia sesión con Google en local, PC o web sin depender de Firestore ni nube, o crea una cuenta local cifrada en tu dispositivo.
              </p>
            </div>

            {activeUser && (
              <div className="flex items-center gap-2">
                {activeUser.authSource === 'cloud' && (
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium ${
                      cloudSyncStatus === 'error'
                        ? 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300'
                        : 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                    }`}
                  >
                    <Cloud className="h-3.5 w-3.5" />
                    <span>
                      {cloudSyncStatus === 'syncing'
                        ? 'Sincronizando...'
                        : cloudSyncStatus === 'error'
                          ? 'Error de sincronización'
                          : 'Nube sincronizada'}
                    </span>
                  </span>
                )}
                <button
                  type="button"
                  onClick={onLogout}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Cerrar sesión</span>
                </button>
              </div>
            )}
          </div>

          {cloudSyncError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
              {cloudSyncError}
            </div>
          )}

          {!activeUser && authGateReason && (
            <div className="pi-neon-subtle flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50/90 px-4 py-3 text-xs text-amber-950 dark:border-amber-700/70 dark:bg-amber-950/40 dark:text-amber-100">
              <ShieldAlert className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <p className="font-semibold">
                  Inicio de sesión requerido para ejecutar trabajos en PiAgent
                </p>
                <p className="leading-relaxed opacity-90">
                  Puedes explorar libremente la plataforma, pero para{' '}
                  <span className="font-semibold">{authGateReason}</span> debes iniciar sesión o crear tu cuenta privada. Cada usuario configura y aísla sus propias APIs, MCP de Frameo y llaves secretas.
                </p>
              </div>
            </div>
          )}

          {!activeUser ? (
            <div className="space-y-6">
              {/* Universal Google OAuth Card (works on localhost, PC desktop, preview & web without Firestore) */}
              <div className="pi-neon-card rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 dark:text-cyan-400">
                    <Cloud className="h-4 w-4" />
                    <span>Acceso Google Universal (Localhost, PC y Web — Sin Firestore)</span>
                  </div>
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    Registro e inicio de sesión directo con Google
                  </h2>
                  <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400 max-w-xl">
                    Verifica tu cuenta directamente con Google OAuth2 en cualquier entorno (localhost, app de escritorio PC o web) sin depender de Cloud Firestore. Tus chats, llaves, APIs y roles quedan aislados y guardados en tu bóveda local.
                  </p>
                  <details className="text-[11px] text-slate-500 dark:text-slate-400 pt-0.5">
                    <summary className="cursor-pointer hover:text-slate-700 dark:hover:text-slate-300">
                      URI de redirección OAuth si usas tu propio GOOGLE_CLIENT_ID
                    </summary>
                    <code className="mt-1 block rounded bg-slate-100 px-2 py-1 font-mono text-[10px] text-slate-700 dark:bg-slate-900 dark:text-cyan-300 select-all">
                      {typeof window !== 'undefined'
                        ? `${window.location.origin}/api/auth/google/callback`
                        : 'http://localhost:3000/api/auth/google/callback'}
                    </code>
                  </details>
                </div>
                <div className="flex flex-col items-stretch sm:items-end gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      setAuthError(null);
                      setBusy(true);
                      try {
                        await onCloudGoogleLogin('popup');
                      } catch (err) {
                        setAuthError(
                          err instanceof Error
                            ? err.message
                            : 'No se pudo iniciar sesión con Google.',
                        );
                      } finally {
                        setBusy(false);
                      }
                    }}
                    className="inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap"
                  >
                    <Cloud className="h-4 w-4" />
                    <span>
                      {busy
                        ? 'Conectando con Google...'
                        : typeof window !== 'undefined' && window.piDesktop?.isDesktopApp
                          ? 'Continuar con Google (Navegador)'
                          : 'Continuar con Google'}
                    </span>
                  </button>
                  {!(typeof window !== 'undefined' && window.piDesktop?.isDesktopApp) && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setAuthError(null);
                        setBusy(true);
                        try {
                          await onCloudGoogleLogin('redirect');
                        } catch (err) {
                          setAuthError(
                            err instanceof Error
                              ? err.message
                              : 'No se pudo redirigir a Google.',
                          );
                          setBusy(false);
                        }
                      }}
                      className="text-[11px] font-medium text-blue-700 hover:underline dark:text-cyan-400 text-center sm:text-right"
                    >
                      ¿Falla la ventana emergente? Usar redirección directa
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
              <div className="pi-neon-card lg:col-span-2 rounded-2xl p-6 space-y-5">
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-950">
                  <button
                    type="button"
                    onClick={() => {
                      setAuthTab('login');
                      setAuthError(null);
                    }}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                      authTab === 'login'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    <LogIn className="h-3.5 w-3.5" />
                    <span>Iniciar sesión</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthTab('register');
                      setAuthError(null);
                    }}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                      authTab === 'register'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    <span>Registrarse</span>
                  </button>
                </div>

                {authError && (
                  <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
                    {authError}
                  </div>
                )}

                {authTab === 'login' ? (
                  <form onSubmit={handleLoginSubmit} className="space-y-4">
                    <label className="block">
                      <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Correo electrónico
                      </span>
                      <input
                        type="email"
                        required
                        value={loginEmail}
                        onChange={(e) => setLoginEmail(e.target.value)}
                        placeholder="tu@correo.com"
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </label>

                    <label className="block">
                      <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Contraseña
                      </span>
                      <input
                        type="password"
                        required
                        value={loginPassword}
                        onChange={(e) => setLoginPassword(e.target.value)}
                        placeholder="••••••••"
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </label>

                    <button
                      type="submit"
                      disabled={busy}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
                    >
                      <LogIn className="h-3.5 w-3.5" />
                      <span>
                        {busy ? 'Verificando perfil...' : 'Entrar a mi perfil'}
                      </span>
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleRegisterSubmit} className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <label className="block">
                        <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                          Nombre completo
                        </span>
                        <input
                          type="text"
                          required
                          value={regName}
                          onChange={(e) => setRegName(e.target.value)}
                          placeholder="Ej. Ana Martínez"
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                        />
                      </label>

                      <label className="block">
                        <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                          Correo electrónico
                        </span>
                        <input
                          type="email"
                          required
                          value={regEmail}
                          onChange={(e) => setRegEmail(e.target.value)}
                          placeholder="ana@ejemplo.com"
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                        />
                      </label>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <label className="block">
                        <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                          Contraseña (mín. 8 caracteres)
                        </span>
                        <input
                          type="password"
                          required
                          minLength={8}
                          value={regPassword}
                          onChange={(e) => setRegPassword(e.target.value)}
                          placeholder="Mínimo 8 caracteres"
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                        />
                      </label>

                      <label className="block">
                        <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                          Confirmar contraseña
                        </span>
                        <input
                          type="password"
                          required
                          minLength={8}
                          value={regConfirm}
                          onChange={(e) => setRegConfirm(e.target.value)}
                          placeholder="Repite la contraseña"
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                        />
                      </label>
                    </div>

                    <label className="block">
                      <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Contexto o perfil profesional (opcional)
                      </span>
                      <input
                        type="text"
                        value={regBio}
                        onChange={(e) => setRegBio(e.target.value)}
                        placeholder="Ej. Desarrolladora full-stack, prefiero respuestas técnicas..."
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </label>

                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                      <p className="mb-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                        Tema preferido al iniciar
                      </p>
                      <ThemePicker
                        value={regTheme}
                        onChange={setRegTheme}
                        variant="detailed"
                      />
                    </div>

                    <label className="flex items-start gap-2.5 cursor-pointer pt-1">
                      <input
                        type="checkbox"
                        checked={migrateGuestData}
                        onChange={(e) => setMigrateGuestData(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                      />
                      <span className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                        Conservar solo mis conversaciones y roles de esta sesión (las conexiones MCP, APIs y llaves siempre son privadas por usuario).
                      </span>
                    </label>

                    <button
                      type="submit"
                      disabled={busy}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      <span>
                        {busy
                          ? 'Creando perfil cifrado...'
                          : 'Crear perfil y guardar ajustes'}
                      </span>
                    </button>
                  </form>
                )}
              </div>

              {/* Saved Local Profiles & Security Note */}
              <div className="pi-neon-surface rounded-2xl p-5 space-y-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                  <KeyRound className="h-4 w-4 text-blue-600 dark:text-cyan-400" />
                  <span>Perfiles en este dispositivo</span>
                </div>
                {savedProfiles.length === 0 ? (
                  <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    Aún no hay cuentas creadas aquí. Actualmente trabajas en modo{' '}
                    <span className="font-medium text-slate-900 dark:text-white">
                      Invitado local
                    </span>
                    . Registra un perfil para conservar tu configuración de forma dedicada.
                  </p>
                ) : (
                  <div className="space-y-2">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Selecciona un perfil para autocompletar su correo:
                    </p>
                    <div className="space-y-1.5">
                      {savedProfiles.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            setAuthTab('login');
                            setLoginEmail(p.email);
                            setAuthError(null);
                          }}
                          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-left transition-colors hover:border-blue-500 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-cyan-400"
                        >
                          <p className="text-xs font-medium text-slate-900 dark:text-white truncate">
                            {p.name}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {p.email}
                          </p>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <p className="border-t border-slate-200 pt-3 text-[11px] leading-relaxed text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  Las cuentas locales se cifran con PBKDF2-SHA-256 en tu dispositivo. Para sincronización en la nube usa «Continuar con Google».
                </p>
              </div>
              </div>
            </div>
          ) : (
            <div className="pi-neon-card rounded-2xl p-6 space-y-5">
              <div className="space-y-4 border-b border-slate-200 pb-4 dark:border-slate-800">
                <div>
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    {activeUser.email}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                    Perfil creado el{' '}
                    {new Date(activeUser.createdAt).toLocaleDateString()} · Último
                    acceso {new Date(activeUser.lastLoginAt).toLocaleString()}
                  </p>
                </div>

                <ThemePicker
                  value={theme}
                  onChange={(nextTheme) =>
                    onUpdateProfile({ preferredTheme: nextTheme })
                  }
                  variant="detailed"
                />
              </div>

              <form onSubmit={handleSaveProfileMeta} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <label className="block">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Nombre visible
                    </span>
                    <input
                      type="text"
                      required
                      minLength={2}
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </label>

                  <label className="block">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Nota de perfil / contexto
                    </span>
                    <input
                      type="text"
                      value={editBio}
                      onChange={(e) => setEditBio(e.target.value)}
                      placeholder="Especialidad, idioma o estilo preferido..."
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>Guardar cambios del perfil</span>
                  </button>
                  {savedNotice && (
                    <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                      {savedNotice}
                    </span>
                  )}
                </div>
              </form>
            </div>
          )}
        </section>

        {/* Data Persistence & Cloud Firestore Memory Redundancy Section */}
        <section className="pi-neon-card rounded-2xl p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-blue-700 dark:text-cyan-400">
                <Database className="h-4 w-4" />
                <span>Redundancia en Cloud Firestore</span>
              </div>
              <h2 className="mt-1 font-display text-lg font-semibold text-slate-900 dark:text-white">
                Persistencia de Datos
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400 max-w-2xl">
                Elige qué categorías de memoria deben sincronizarse siempre con Cloud Firestore para asegurar redundancia automática entre sesiones y dispositivos. Las categorías desmarcadas se conservan únicamente en la bóveda local de tu navegador.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  applyCategoryPreset([
                    'preferencias',
                    'conocimiento',
                    'tecnico',
                    'proyectos',
                    'adaptacion',
                  ])
                }
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Todas
              </button>
              <button
                type="button"
                onClick={() =>
                  applyCategoryPreset(['preferencias', 'conocimiento', 'tecnico'])
                }
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Esenciales
              </button>
              <button
                type="button"
                onClick={() => applyCategoryPreset([])}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Solo local
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {CLOUD_CATEGORY_META.map((cat) => {
              const checked = selectedCategorySet.has(cat.id);
              const count = memories.filter((m) => m.category === cat.id).length;
              return (
                <label
                  key={cat.id}
                  className={`flex items-start gap-3 rounded-xl border p-3.5 cursor-pointer transition-colors ${
                    checked
                      ? 'border-blue-500/60 bg-blue-50/60 dark:border-cyan-500/50 dark:bg-cyan-950/20'
                      : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-950/60 dark:hover:border-slate-700'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleCloudCategory(cat.id)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-white">
                        {cat.label}
                      </span>
                      <span
                        className={`text-[10px] font-medium tabular-nums ${
                          checked
                            ? 'text-blue-700 dark:text-cyan-300'
                            : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        {checked ? 'Cloud + Local' : 'Solo local'} · {count}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                      {cat.description}
                    </p>
                  </div>
                </label>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
            <div className="text-xs text-slate-600 dark:text-slate-400 tabular-nums">
              <span className="font-medium text-slate-900 dark:text-white">
                {cloudMemoryCategories.length} de {CLOUD_CATEGORY_META.length}
              </span>{' '}
              categorías con redundancia en Cloud Firestore ({coveredMemoriesCount}/{memories.length} recuerdos cubiertos).
              {persistenceNotice && (
                <span className="ml-2 font-medium text-emerald-700 dark:text-emerald-400">
                  {persistenceNotice}
                </span>
              )}
            </div>

            {activeUser?.authSource === 'cloud' && onForceCloudSync ? (
              <button
                type="button"
                disabled={cloudSyncStatus === 'syncing'}
                onClick={() => void onForceCloudSync()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${
                    cloudSyncStatus === 'syncing' ? 'animate-spin' : ''
                  }`}
                />
                <span>
                  {cloudSyncStatus === 'syncing'
                    ? 'Sincronizando...'
                    : 'Respaldar ahora en Firestore'}
                </span>
              </button>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setAuthError(null);
                  setBusy(true);
                  try {
                    await onCloudGoogleLogin();
                  } catch (err) {
                    setAuthError(
                      err instanceof Error
                        ? err.message
                        : 'No se pudo iniciar sesión con Google.',
                    );
                  } finally {
                    setBusy(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                <Cloud className="h-3.5 w-3.5" />
                <span>Vincular cuenta con Google</span>
              </button>
            )}
          </div>
        </section>

        {/* Embedded Local Privacy, AES-GCM Vault & Export Controls */}
        <PrivacyView
          embedded
          storageKB={storageKB}
          sessionsCount={sessionsCount}
          memoriesCount={memoriesCount}
          rolesCount={rolesCount}
          roles={roles}
          onExportSnapshot={onExportSnapshot}
          onImportSnapshot={onImportSnapshot}
          onImportBoardroomProjects={onImportBoardroomProjects}
          onLockWithPassphrase={onLockWithPassphrase}
          onWipeAllData={onWipeAllData}
        />
      </div>
    </div>
  );
}

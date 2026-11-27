import { useState } from 'react';
import {
  Check,
  Cloud,
  KeyRound,
  LogIn,
  LogOut,
  Moon,
  Sun,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import { listSavedProfileSummaries } from '../lib/localAuth';
import type { PiLocalSnapshot, UserProfile } from '../types/pi';
import { PrivacyView } from './PrivacyView';

interface ProfileAuthViewProps {
  activeUser: UserProfile | null;
  theme: 'light' | 'dark';
  storageKB: number;
  sessionsCount: number;
  memoriesCount: number;
  rolesCount: number;
  cloudSyncStatus?: 'idle' | 'syncing' | 'synced' | 'error';
  cloudSyncError?: string | null;
  onCloudGoogleLogin: () => Promise<void>;
  onLogin: (input: { email: string; password: string }) => Promise<void>;
  onRegister: (input: {
    name: string;
    email: string;
    password: string;
    bio: string;
    preferredTheme: 'light' | 'dark';
    migrateGuestData: boolean;
  }) => Promise<void>;
  onUpdateProfile: (
    patch: Partial<Pick<UserProfile, 'name' | 'bio' | 'preferredTheme'>>,
  ) => void;
  onLogout: () => Promise<void>;
  onExportSnapshot: () => PiLocalSnapshot;
  onImportSnapshot: (snapshot: PiLocalSnapshot) => Promise<void>;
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
  cloudSyncStatus = 'idle',
  cloudSyncError = null,
  onCloudGoogleLogin,
  onLogin,
  onRegister,
  onUpdateProfile,
  onLogout,
  onExportSnapshot,
  onImportSnapshot,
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
  const [regTheme, setRegTheme] = useState<'light' | 'dark'>(theme);
  const [migrateGuestData, setMigrateGuestData] = useState(true);

  // Active profile editor state
  const [editName, setEditName] = useState(activeUser?.name ?? '');
  const [editBio, setEditBio] = useState(activeUser?.bio ?? '');
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const savedProfiles = listSavedProfileSummaries();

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
    <div className="flex-1 overflow-y-auto bg-slate-50/50 p-4 sm:p-8 dark:bg-slate-950">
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
                    ? 'Perfil sincronizado en Cloud Firestore (Gratis)'
                    : 'Perfiles en la nube (Firestore) y respaldo local'}
                </span>
              </div>
              <h1 className="mt-2 font-display text-2xl font-semibold text-slate-900 dark:text-white">
                {activeUser
                  ? `Perfil de ${activeUser.name}`
                  : 'Iniciar sesión o registrarse'}
              </h1>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                Guarda tus chats, sesiones, roles personalizados, recuerdos, tema y configuración en Cloud Firestore gratis o trabaja localmente en tu navegador.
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

          {!activeUser ? (
            <div className="space-y-6">
              {/* Primary Cloud Firestore Auth Card */}
              <div className="pi-neon-card rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 dark:text-cyan-400">
                    <Cloud className="h-4 w-4" />
                    <span>Base de datos en la nube gratis (Firebase Firestore)</span>
                  </div>
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    Registro y login automático con Google
                  </h2>
                  <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400 max-w-xl">
                    Al entrar con Google creamos o cargamos tu cuenta en Cloud Firestore y migramos tus sesiones, historial de chats, roles y configuración para conservarlos desde cualquier dispositivo.
                  </p>
                </div>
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
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
                >
                  <Cloud className="h-4 w-4" />
                  <span>{busy ? 'Conectando nube...' : 'Continuar con Google'}</span>
                </button>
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

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Tema preferido al iniciar
                      </span>
                      <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-950">
                        <button
                          type="button"
                          onClick={() => setRegTheme('light')}
                          className={`inline-flex items-center gap-1 rounded-md px-3 py-1 text-xs font-medium ${
                            regTheme === 'light'
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          <Sun className="h-3.5 w-3.5" />
                          <span>Claro</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setRegTheme('dark')}
                          className={`inline-flex items-center gap-1 rounded-md px-3 py-1 text-xs font-medium ${
                            regTheme === 'dark'
                              ? 'bg-slate-800 text-white shadow-xs'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          <Moon className="h-3.5 w-3.5" />
                          <span>Oscuro</span>
                        </button>
                      </div>
                    </div>

                    <label className="flex items-start gap-2.5 cursor-pointer pt-1">
                      <input
                        type="checkbox"
                        checked={migrateGuestData}
                        onChange={(e) => setMigrateGuestData(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                      />
                      <span className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                        Conservar y migrar mis chats, roles y ajustes actuales de esta sesión hacia mi nuevo perfil.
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
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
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

                <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-950">
                  <button
                    type="button"
                    onClick={() => onUpdateProfile({ preferredTheme: 'light' })}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                      theme === 'light'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-500 hover:text-slate-900 dark:text-slate-400'
                    }`}
                  >
                    <Sun className="h-3.5 w-3.5" />
                    <span>Tema claro</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateProfile({ preferredTheme: 'dark' })}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                      theme === 'dark'
                        ? 'bg-slate-800 text-white shadow-xs'
                        : 'text-slate-500 hover:text-slate-900 dark:text-slate-400'
                    }`}
                  >
                    <Moon className="h-3.5 w-3.5" />
                    <span>Tema oscuro</span>
                  </button>
                </div>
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

        {/* Embedded Local Privacy, AES-GCM Vault & Export Controls */}
        <PrivacyView
          embedded
          storageKB={storageKB}
          sessionsCount={sessionsCount}
          memoriesCount={memoriesCount}
          rolesCount={rolesCount}
          onExportSnapshot={onExportSnapshot}
          onImportSnapshot={onImportSnapshot}
          onLockWithPassphrase={onLockWithPassphrase}
          onWipeAllData={onWipeAllData}
        />
      </div>
    </div>
  );
}

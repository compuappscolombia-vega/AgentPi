import { useRef, useState } from 'react';
import { Download, Lock, ShieldCheck, Trash2, Upload } from 'lucide-react';
import { parseBoardroomImportContent } from '../lib/boardroomExport';
import type { AgentRole, BoardroomProject, PiLocalSnapshot } from '../types/pi';

interface PrivacyViewProps {
  embedded?: boolean;
  storageKB: number;
  sessionsCount: number;
  memoriesCount: number;
  rolesCount: number;
  roles?: AgentRole[];
  onExportSnapshot: () => PiLocalSnapshot;
  onImportSnapshot: (snapshot: PiLocalSnapshot) => Promise<void>;
  onImportBoardroomProjects?: (
    projects: BoardroomProject[],
  ) => Promise<{ addedCount: number; updatedCount: number } | void>;
  onLockWithPassphrase: (passphrase: string) => Promise<void>;
  onWipeAllData: () => Promise<void>;
}

export function PrivacyView({
  embedded = false,
  storageKB,
  sessionsCount,
  memoriesCount,
  rolesCount,
  roles = [],
  onExportSnapshot,
  onImportSnapshot,
  onImportBoardroomProjects,
  onLockWithPassphrase,
  onWipeAllData,
}: PrivacyViewProps) {
  const [passphrase, setPassphrase] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmWipe, setConfirmWipe] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleExport = () => {
    const snapshot = onExportSnapshot();
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pi-31416-respaldo-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMsg(
      snapshot.exportedProfile
        ? `Respaldo JSON exportado con tu perfil (${snapshot.exportedProfile.name}), chats, roles y configuraciones.`
        : 'Respaldo JSON exportado directamente a tu equipo.',
    );
    setErrorMsg(null);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseBoardroomImportContent(text, file.name, roles);
      if (parsed.isFullSnapshot && parsed.fullSnapshot) {
        const snap = parsed.fullSnapshot as unknown as PiLocalSnapshot;
        await onImportSnapshot(snap);
        setStatusMsg(
          snap.exportedProfile
            ? `Respaldo restaurado completo junto con tu perfil de usuario (${snap.exportedProfile.name}).`
            : 'Respaldo completo restaurado en tu bóveda local.',
        );
      } else if (parsed.projects.length > 0 && onImportBoardroomProjects) {
        const summary = await onImportBoardroomProjects(parsed.projects);
        const detail =
          summary && typeof summary.addedCount === 'number'
            ? `${summary.addedCount} proyecto(s) nuevo(s), ${summary.updatedCount} fusionado(s)`
            : `${parsed.projects.length} proyecto(s)`;
        setStatusMsg(
          `Mesa Redonda importada (${parsed.sourceFormat.toUpperCase()}): ${detail}. Ya están disponibles en la Sala de Juntas.`,
        );
      } else {
        throw new Error('Formato de respaldo no válido.');
      }
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo importar el archivo.');
    } finally {
      e.target.value = '';
    }
  };

  const handleLock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passphrase.trim().length < 4) {
      setErrorMsg('Usa una frase de cifrado de al menos 4 caracteres.');
      return;
    }
    try {
      await onLockWithPassphrase(passphrase.trim());
      setPassphrase('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo cifrar la bóveda.');
    }
  };

  return (
    <div
      className={
        embedded
          ? 'space-y-6'
          : 'flex-1 overflow-y-auto bg-slate-50/50 p-4 sm:p-8 dark:bg-slate-950'
      }
    >
      <div className={embedded ? 'space-y-6' : 'mx-auto max-w-4xl space-y-6'}>
        <div className="border-b border-slate-200 pb-5 dark:border-slate-800">
          <div className="flex items-center gap-2 text-xs font-medium text-emerald-700 dark:text-emerald-400">
            <ShieldCheck className="h-4 w-4" />
            <span>Arquitectura 100% local · Sin bases de datos en la nube</span>
          </div>
          <h1 className="mt-2 font-display text-2xl font-semibold text-slate-900 dark:text-white">
            Privacidad, seguridad y control local
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Tus conversaciones, roles personalizados y memoria a largo plazo viven únicamente en la base local IndexedDB de tu navegador.
          </p>
        </div>

        {/* Real Local Metrics */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="pi-neon-subtle rounded-xl p-4">
            <span className="text-xs text-slate-500 dark:text-slate-400">Peso local</span>
            <p className="mt-1 font-mono text-xl font-semibold text-slate-900 dark:text-white tabular-nums">
              {storageKB} KB
            </p>
          </div>
          <div className="pi-neon-subtle rounded-xl p-4">
            <span className="text-xs text-slate-500 dark:text-slate-400">Sesiones</span>
            <p className="mt-1 font-mono text-xl font-semibold text-slate-900 dark:text-white tabular-nums">
              {sessionsCount}
            </p>
          </div>
          <div className="pi-neon-subtle rounded-xl p-4">
            <span className="text-xs text-slate-500 dark:text-slate-400">Recuerdos</span>
            <p className="mt-1 font-mono text-xl font-semibold text-slate-900 dark:text-white tabular-nums">
              {memoriesCount}
            </p>
          </div>
          <div className="pi-neon-subtle rounded-xl p-4">
            <span className="text-xs text-slate-500 dark:text-slate-400">Roles</span>
            <p className="mt-1 font-mono text-xl font-semibold text-slate-900 dark:text-white tabular-nums">
              {rolesCount}
            </p>
          </div>
        </div>

        {statusMsg && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300">
            {statusMsg}
          </div>
        )}
        {errorMsg && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
            {errorMsg}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* AES-GCM Local Vault Encryption */}
          <form
            onSubmit={handleLock}
            className="pi-neon-card rounded-xl p-5 space-y-4"
          >
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Cifrado local AES-256-GCM
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                Protege tu bóveda local con una contraseña antes de dejar el equipo. El cifrado ocurre en tu navegador con Web Crypto API y nunca sale del dispositivo.
              </p>
            </div>
            <input
              type="password"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              placeholder="Contraseña local de cifrado..."
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              <Lock className="h-3.5 w-3.5" />
              <span>Cifrar y bloquear bóveda</span>
            </button>
          </form>

          {/* Portability & Secure Wipe */}
          <div className="pi-neon-card rounded-xl p-5 space-y-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Portabilidad y borrado seguro
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                Exporta tus datos en JSON, importa respaldos completos o archivos de Mesa Redonda (.json / .md), o elimina cualquier rastro local.
              </p>
            </div>

            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={handleExport}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Exportar respaldo</span>
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Importar (.JSON / .MD)</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,.md,.markdown,application/json,text/markdown,text/plain"
                onChange={handleImportFile}
                className="hidden"
              />
            </div>

            <div className="border-t border-slate-100 pt-3 dark:border-slate-800">
              {!confirmWipe ? (
                <button
                  type="button"
                  onClick={() => setConfirmWipe(true)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-red-600 hover:text-red-700 dark:text-red-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Borrar todos los datos locales</span>
                </button>
              ) : (
                <div className="flex items-center gap-3">
                  <span className="text-xs text-red-700 dark:text-red-300">
                    ¿Confirmar borrado definitivo?
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      await onWipeAllData();
                      setConfirmWipe(false);
                      setStatusMsg('Todos los datos locales fueron eliminados.');
                    }}
                    className="rounded-md bg-red-600 px-3 py-1 text-xs font-medium text-white hover:bg-red-700"
                  >
                    Sí, borrar todo
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmWipe(false)}
                    className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                  >
                    Cancelar
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

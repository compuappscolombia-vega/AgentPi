import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileArchive,
  FileText,
  FolderKanban,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Upload,
  X,
} from 'lucide-react';
import {
  downloadBoardroomCliWorkspaceZip,
  getBoardroomCliStatus,
  readFileAsBase64,
  validateBoardroomCliWorkspace,
  type CliStatusResponse,
  type CliUploadFilePayload,
  type CliWorkspaceMeta,
} from '../lib/boardroomCliClient';
import { formatZipBytes } from '../lib/projectZipClient';
import type { AgentRole } from '../types/pi';

export interface BoardroomCliLaunchRequest {
  projectName: string;
  objective: string;
  mode: 'scratch' | 'update';
  existingWorkspaceId?: string;
  preferredRoleId?: string;
  uploadedZipBase64?: string;
  uploadedZipName?: string;
  uploadedFiles: CliUploadFilePayload[];
  uploadedFileLabels: string[];
}

interface BoardroomCliModalProps {
  open: boolean;
  initialProjectName: string;
  initialObjective: string;
  roles: AgentRole[];
  directorId: string;
  isBusy: boolean;
  onClose: () => void;
  onLaunch: (request: BoardroomCliLaunchRequest) => Promise<void>;
}

const MAX_ZIP_BYTES = 20 * 1024 * 1024;
const MAX_SINGLE_BYTES = 10 * 1024 * 1024;

export function BoardroomCliModal({
  open,
  initialProjectName,
  initialObjective,
  roles,
  directorId,
  isBusy,
  onClose,
  onLaunch,
}: BoardroomCliModalProps) {
  const [mode, setMode] = useState<'scratch' | 'update'>('scratch');
  const [projectName, setProjectName] = useState(initialProjectName);
  const [objective, setObjective] = useState(initialObjective);
  const [existingWorkspaceId, setExistingWorkspaceId] = useState('');
  const [preferredRoleId, setPreferredRoleId] = useState('');
  const [zipFile, setZipFile] = useState<File | null>(null);
  const [extraFiles, setExtraFiles] = useState<File[]>([]);
  const [status, setStatus] = useState<CliStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const nonDirectorRoles = roles.filter((r) => r.id !== directorId);

  const refreshStatus = async () => {
    setLoadingStatus(true);
    try {
      const res = await getBoardroomCliStatus();
      setStatus(res);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'No se pudo consultar el estado de PiAgentCLI.',
      );
    } finally {
      setLoadingStatus(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setProjectName(initialProjectName || 'Nuevo Proyecto PiAgentCLI');
    setObjective(initialObjective || '');
    setError(null);
    setNotice(null);
    void refreshStatus();
  }, [open, initialProjectName, initialObjective]);

  if (!open) return null;

  const ingestDroppedFiles = (fileList: FileList | File[]) => {
    setError(null);
    const arr = Array.from(fileList);
    const nextExtras: File[] = [...extraFiles];
    let pickedZip: File | null = zipFile;

    for (const file of arr) {
      const isZip =
        /\.zip$/i.test(file.name) ||
        file.type === 'application/zip' ||
        file.type === 'application/x-zip-compressed';
      if (isZip) {
        if (file.size > MAX_ZIP_BYTES) {
          setError(`El archivo ZIP "${file.name}" supera el límite de 20 MB.`);
          continue;
        }
        pickedZip = file;
        setMode('update');
      } else {
        if (file.size > MAX_SINGLE_BYTES) {
          setError(`El archivo "${file.name}" supera el límite de 10 MB.`);
          continue;
        }
        if (!nextExtras.some((e) => e.name === file.name && e.size === file.size)) {
          nextExtras.push(file);
        }
      }
    }
    setZipFile(pickedZip);
    setExtraFiles(nextExtras.slice(0, 40));
  };

  const handleSelectWorkspaceForUpdate = (ws: CliWorkspaceMeta) => {
    setMode('update');
    setExistingWorkspaceId(ws.workspaceId);
    setProjectName(ws.projectName);
    setZipFile(null);
    setNotice(`Espacio "${ws.workspaceId}" listo para analizar y actualizar.`);
  };

  const handleQuickDownload = async (wsId: string) => {
    setError(null);
    try {
      const filename = await downloadBoardroomCliWorkspaceZip(wsId);
      setNotice(`Descargado: ${filename}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo descargar el ZIP.');
    }
  };

  const handleQuickValidate = async (wsId: string) => {
    setError(null);
    try {
      const res = await validateBoardroomCliWorkspace(wsId);
      if (res.issues.length === 0) {
        setNotice(`Validación limpia en "${wsId}" (${res.checkedFiles} archivos JS/JSON revisados).`);
      } else {
        setError(
          `Se detectaron ${res.issues.length} detalle(s) en "${wsId}": ${res.issues[0].file} — ${res.issues[0].message}`,
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al validar el proyecto.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || isBusy) return;
    const cleanName = projectName.trim();
    const cleanObj = objective.trim();
    if (!cleanName) {
      setError('Indica el nombre del proyecto.');
      return;
    }
    if (!cleanObj && !zipFile && extraFiles.length === 0) {
      setError('Describe qué debe construir o actualizar PiAgentCLI, o adjunta un proyecto/archivo.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const uploadedZipBase64 = zipFile ? await readFileAsBase64(zipFile) : undefined;
      const uploadedFiles: CliUploadFilePayload[] = [];
      const labels: string[] = [];
      if (zipFile) labels.push(`${zipFile.name} (ZIP completo)`);

      for (const f of extraFiles) {
        const b64 = await readFileAsBase64(f);
        uploadedFiles.push({
          name: f.name,
          relativePath: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name,
          contentBase64: b64,
        });
        labels.push(f.name);
      }

      onClose();
      await onLaunch({
        projectName: cleanName,
        objective:
          cleanObj ||
          'Analiza la estructura y lógica existente del proyecto adjunto, detecta mejoras o errores y aplica las actualizaciones necesarias.',
        mode,
        existingWorkspaceId: mode === 'update' && existingWorkspaceId ? existingWorkspaceId : undefined,
        preferredRoleId: preferredRoleId || undefined,
        uploadedZipBase64,
        uploadedZipName: zipFile?.name,
        uploadedFiles,
        uploadedFileLabels: labels,
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'No se pudo iniciar la ejecución con PiAgentCLI.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 sm:p-5 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-cyan-400 dark:bg-cyan-500/15 dark:text-cyan-300">
                <Terminal className="h-4 w-4" />
              </div>
              <h2 className="font-display text-base sm:text-lg font-semibold text-slate-900 dark:text-white">
                Ejecutar con PiAgentCLI desde Mesa Redonda
              </h2>
              {status && (
                <span className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 dark:border-emerald-700/60 dark:bg-emerald-950/50 dark:text-emerald-300">
                  <CheckCircle2 className="h-3 w-3" />
                  CLI v{status.cliVersion} · Sistema v{status.piAgentVersion}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              El Director General PiAgent convoca a PiAgentCLI, analiza el proyecto (desde cero, en .ZIP o por archivos de cualquier formato), asigna el rol encargado y automatiza la implementación y validación.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar panel de PiAgentCLI"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={(e) => void handleSubmit(e)} className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {error && (
            <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-900 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-200">
              {error}
            </div>
          )}
          {notice && (
            <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-200">
              {notice}
            </div>
          )}

          {/* Mode Toggle */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setMode('scratch');
                setExistingWorkspaceId('');
              }}
              className={`rounded-xl border p-3 text-left transition-colors ${
                mode === 'scratch'
                  ? 'border-cyan-500 bg-cyan-50/70 text-slate-900 dark:border-cyan-400 dark:bg-cyan-950/35 dark:text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
              }`}
            >
              <div className="text-xs font-semibold">Implementar desde 0</div>
              <div className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                Crea estructura completa, código y validación desde la solicitud.
              </div>
            </button>
            <button
              type="button"
              onClick={() => setMode('update')}
              className={`rounded-xl border p-3 text-left transition-colors ${
                mode === 'update'
                  ? 'border-cyan-500 bg-cyan-50/70 text-slate-900 dark:border-cyan-400 dark:bg-cyan-950/35 dark:text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
              }`}
            >
              <div className="text-xs font-semibold">Leer / Actualizar proyecto</div>
              <div className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                Analiza un .ZIP completo, archivos sueltos o un espacio CLI previo.
              </div>
            </button>
          </div>

          {/* Project Name & Preferred Role */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Nombre del proyecto
              </label>
              <input
                type="text"
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder="Ej: API Facturación, Landing SaaS..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Asignación de rol encargado
              </label>
              <select
                value={preferredRoleId}
                onChange={(e) => setPreferredRoleId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="">Automático (Director General decide y asigna)</option>
                {nonDirectorRoles.map((r) => (
                  <option key={r.id} value={r.id}>
                    Sugerir: {r.title}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Objective / Instructions */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Solicitud / Automatización a ejecutar por PiAgentCLI
            </label>
            <textarea
              rows={3}
              value={objective}
              onChange={(e) => setObjective(e.target.value)}
              placeholder="Describe qué construir, corregir, refactorizar o automatizar. Ej: Agrega autenticación, corrige errores de lógica, actualiza la interfaz y valida sintaxis..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          {/* Dropzone for ANY format or complete ZIP */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              if (e.dataTransfer.files?.length) ingestDroppedFiles(e.dataTransfer.files);
            }}
            className={`rounded-xl border-2 border-dashed p-4 text-center transition-colors ${
              dragging
                ? 'border-cyan-500 bg-cyan-50/60 dark:bg-cyan-950/30'
                : 'border-slate-300 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-950/60'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) ingestDroppedFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <Upload className="mx-auto h-5 w-5 text-slate-500 dark:text-slate-400" />
            <p className="mt-1.5 text-xs font-medium text-slate-800 dark:text-slate-200">
              Arrastra un proyecto completo en <strong>.ZIP</strong> o archivos de <strong>cualquier formato</strong>
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              Acepta .zip, .ts, .tsx, .js, .py, .json, .html, .css, .sql, .md, .pdf, imágenes, scripts y más.
            </p>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Seleccionar ZIP o archivos</span>
            </button>

            {(zipFile || extraFiles.length > 0) && (
              <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5 text-left">
                {zipFile && (
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-900 dark:border-amber-600/40 dark:bg-amber-950/50 dark:text-amber-200">
                    <FileArchive className="h-3.5 w-3.5" />
                    <span className="truncate max-w-[190px]">{zipFile.name}</span>
                    <span className="text-[10px] opacity-75">{formatZipBytes(zipFile.size)}</span>
                    <button
                      type="button"
                      onClick={() => setZipFile(null)}
                      aria-label="Quitar ZIP"
                      className="hover:opacity-70"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                )}
                {extraFiles.map((file, idx) => (
                  <span
                    key={`${file.name}-${idx}`}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    <FileText className="h-3 w-3 text-cyan-600 dark:text-cyan-400" />
                    <span className="truncate max-w-[160px]">{file.name}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setExtraFiles((prev) => prev.filter((_, i) => i !== idx))
                      }
                      aria-label={`Quitar ${file.name}`}
                      className="hover:opacity-70"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Existing Workspaces */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 dark:border-slate-800 dark:bg-slate-950/50">
            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                <FolderKanban className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
                <span>Espacios de trabajo recientes de PiAgentCLI</span>
              </div>
              <button
                type="button"
                onClick={() => void refreshStatus()}
                className="inline-flex items-center gap-1 text-[11px] text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
              >
                <RefreshCw className={`h-3 w-3 ${loadingStatus ? 'animate-spin' : ''}`} />
                <span>Actualizar</span>
              </button>
            </div>

            {!status || status.workspaces.length === 0 ? (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Aún no hay proyectos guardados por PiAgentCLI. Inicia el primero arriba.
              </p>
            ) : (
              <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                {status.workspaces.map((ws) => (
                  <div
                    key={ws.workspaceId}
                    className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] ${
                      existingWorkspaceId === ws.workspaceId
                        ? 'border-cyan-500 bg-cyan-50/70 dark:bg-cyan-950/40'
                        : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {ws.projectName}
                        <span className="ml-1.5 font-normal text-slate-500 dark:text-slate-400">
                          ({ws.fileCount} arch · {formatZipBytes(ws.rawBytes)})
                        </span>
                      </div>
                      {ws.assignedRoleTitle && (
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                          Asignado a: {ws.assignedRoleTitle}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleSelectWorkspaceForUpdate(ws)}
                        className="rounded border border-slate-300 bg-white px-2 py-0.5 font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        Continuar
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleQuickValidate(ws.workspaceId)}
                        title="Validar sintaxis JS/JSON"
                        className="rounded border border-slate-300 bg-white p-1 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        <ShieldCheck className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleQuickDownload(ws.workspaceId)}
                        title="Descargar proyecto como .ZIP"
                        className="rounded border border-emerald-300 bg-emerald-50 p-1 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-700/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                      >
                        <Download className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Footer Actions */}
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting || isBusy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-cyan-600 dark:hover:bg-cyan-500"
            >
              {submitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              <span>Llamar a PiAgentCLI y ejecutar</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  GitBranch,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import { apiFetch } from '../lib/activeUserSession';
import { downloadBoardroomCliWorkspaceZip } from '../lib/boardroomCliClient';

interface SecurityFinding {
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  ruleId: string;
  title: string;
  file: string;
  line: number;
  snippet: string;
}

interface BrokenFileIssue {
  file: string;
  kind: string;
  detail: string;
}

interface GitHubAuditResult {
  ok: boolean;
  workspaceId: string;
  repoUrl: string;
  owner: string;
  repo: string;
  clonedVia: 'git' | 'zipball';
  verdict: 'SAFE' | 'WARNING' | 'BLOCKED';
  executionAllowed: boolean;
  filesScanned: number;
  fileCount: number;
  stackTags: string[];
  findings: SecurityFinding[];
  brokenIssues: BrokenFileIssue[];
  repairAvailable: boolean;
}

export function GitHubSecurityPanel({
  onRequireAuth,
  onSendToTeam,
}: {
  onRequireAuth?: (reason: string) => boolean;
  onSendToTeam?: (summary: string, workspaceId?: string) => void;
}) {
  const [repoUrl, setRepoUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [repairing, setRepairing] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [audit, setAudit] = useState<GitHubAuditResult | null>(null);

  const handleCloneAndAudit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repoUrl.trim() || loading) return;
    if (onRequireAuth && !onRequireAuth('clonar y auditar un repositorio de GitHub')) return;

    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch('/api/github/clone-audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoUrl: repoUrl.trim() }),
      });
      const data = (await res.json()) as GitHubAuditResult & { error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Error HTTP ${res.status}`);
      }
      setAudit(data);
      setNotice(
        data.verdict === 'BLOCKED'
          ? 'Repositorio BLOQUEADO por seguridad: no se ejecutó ningún código.'
          : `Auditoría completada (${data.verdict}): ${data.filesScanned} archivos escaneados.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error auditando repositorio.');
    } finally {
      setLoading(false);
    }
  };

  const handleRepair = async () => {
    if (!audit || repairing || audit.verdict === 'BLOCKED') return;
    setRepairing(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch('/api/github/repair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceId: audit.workspaceId }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        repairedFiles?: string[];
        remainingIssues?: BrokenFileIssue[];
        message?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'No se pudo reparar el repositorio.');
      }
      setAudit((prev) =>
        prev
          ? {
              ...prev,
              brokenIssues: data.remainingIssues || [],
              repairAvailable: (data.remainingIssues || []).length > 0,
            }
          : prev,
      );
      setNotice(data.message || 'Reparación completada.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error reparando código.');
    } finally {
      setRepairing(false);
    }
  };

  const handleDownloadZip = async () => {
    if (!audit) return;
    try {
      const name = await downloadBoardroomCliWorkspaceZip(audit.workspaceId);
      setNotice(`Descarga lista: ${name}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error descargando ZIP.');
    }
  };

  const handleCheckEasyUpdate = async () => {
    if (checkingUpdate) return;
    if (onRequireAuth && !onRequireAuth('verificar actualizaciones sin bloqueo')) return;
    setCheckingUpdate(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch('/api/github/check-update-easy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoUrl: repoUrl.trim() || undefined }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        hasRelease?: boolean;
        latestTag?: string;
        releaseName?: string;
        message?: string;
      };
      if (data.hasRelease && data.latestTag) {
        setNotice(`Última release detectada: ${data.releaseName || data.latestTag}`);
      } else {
        setNotice(data.message || 'Verificación no bloqueante completada.');
      }
    } catch {
      setError('No se pudo consultar la actualización.');
    } finally {
      setCheckingUpdate(false);
    }
  };

  return (
    <div className="pi-neon-card rounded-xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-cyan-300 dark:bg-cyan-500/15">
              <GitBranch className="h-4 w-4" />
            </span>
            <h3 className="font-display text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
              Laboratorio GitHub Seguro &amp; Reparación Automática
            </h3>
          </div>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            Clona repositorios HTTPS de GitHub (compatible con <strong>PiAgentCLI</strong>), audita exploits maliciosos antes de ejecutar nada, repara código dañado y permite actualizar sin bloqueos interactivos.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleCheckEasyUpdate()}
          disabled={checkingUpdate}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${checkingUpdate ? 'animate-spin' : ''}`} />
          <span>Comprobar actualización</span>
        </button>
      </div>

      <form onSubmit={(e) => void handleCloneAndAudit(e)} className="flex flex-col sm:flex-row gap-2">
        <input
          type="url"
          value={repoUrl}
          onChange={(e) => setRepoUrl(e.target.value)}
          placeholder="https://github.com/usuario/repositorio"
          className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
        />
        <button
          type="submit"
          disabled={loading || !repoUrl.trim()}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40 dark:bg-cyan-600 dark:hover:bg-cyan-500 shrink-0"
        >
          {loading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <ShieldCheck className="h-3.5 w-3.5" />
          )}
          <span>{loading ? 'Clonando y auditando...' : 'Clonar y Auditar'}</span>
        </button>
      </form>

      {error && (
        <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-cyan-300 bg-cyan-50 px-3 py-2 text-xs text-cyan-900 dark:border-cyan-800 dark:bg-cyan-950/40 dark:text-cyan-200">
          {notice}
        </div>
      )}

      {audit && (
        <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/60 p-3.5 dark:border-slate-800 dark:bg-slate-900/60">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold">
              {audit.verdict === 'SAFE' ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
              ) : audit.verdict === 'WARNING' ? (
                <AlertTriangle className="h-4 w-4 text-amber-500" />
              ) : (
                <ShieldAlert className="h-4 w-4 text-rose-500" />
              )}
              <span className="text-slate-900 dark:text-white">
                {audit.owner}/{audit.repo} — Veredicto: {audit.verdict}
              </span>
              <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400">
                ({audit.clonedVia} · {audit.filesScanned} archivos escaneados)
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {audit.repairAvailable && (
                <button
                  type="button"
                  onClick={() => void handleRepair()}
                  disabled={repairing}
                  className="inline-flex items-center gap-1 rounded-md bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-500 disabled:opacity-50"
                >
                  {repairing ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Wrench className="h-3 w-3" />
                  )}
                  <span>Reparar código</span>
                </button>
              )}
              {audit.verdict !== 'BLOCKED' && (
                <button
                  type="button"
                  onClick={() => void handleDownloadZip()}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <Download className="h-3 w-3" />
                  <span>Descargar .ZIP</span>
                </button>
              )}
              {onSendToTeam && (
                <button
                  type="button"
                  onClick={() => {
                    const summary = [
                      `Auditoría GitHub completada: https://github.com/${audit.owner}/${audit.repo}`,
                      `Workspace CLI: \`${audit.workspaceId}\` · Veredicto: **${audit.verdict}** (${audit.filesScanned} archivos escaneados)`,
                      `Stack detectado: ${audit.stackTags.join(', ') || 'General'}`,
                      audit.findings.length > 0
                        ? `Hallazgos de seguridad (${audit.findings.length}): ${audit.findings.slice(0, 5).map((f) => `[${f.severity}] ${f.title} (${f.file}:${f.line})`).join('; ')}`
                        : 'Sin hallazgos de seguridad críticos.',
                      audit.brokenIssues.length > 0
                        ? `Errores detectados (${audit.brokenIssues.length}): ${audit.brokenIssues.slice(0, 5).map((b) => `${b.file}: ${b.detail}`).join('; ')}`
                        : 'Sin errores de sintaxis.',
                      audit.verdict === 'BLOCKED'
                        ? 'Por seguridad no se ejecutó ningún código. Revisa y sanea los hallazgos.'
                        : 'Propón mejoras/reestructuración y entrega el plan final listo para instalar.',
                    ].join('\n');
                    onSendToTeam(summary, audit.verdict !== 'BLOCKED' ? audit.workspaceId : undefined);
                  }}
                  className="inline-flex items-center gap-1 rounded-md bg-cyan-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-cyan-500"
                >
                  <GitBranch className="h-3 w-3" />
                  <span>Enviar al equipo</span>
                </button>
              )}
            </div>
          </div>

          {audit.findings.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                Hallazgos de seguridad ({audit.findings.length}):
              </p>
              <div className="max-h-40 overflow-y-auto space-y-1">
                {audit.findings.map((f, idx) => (
                  <div
                    key={idx}
                    className="rounded border border-rose-300/60 bg-rose-50/70 px-2.5 py-1.5 text-[10px] dark:border-rose-900 dark:bg-rose-950/30"
                  >
                    <strong className="text-rose-900 dark:text-rose-200">
                      [{f.severity}] {f.title}
                    </strong>{' '}
                    — <span className="font-mono">{f.file}:{f.line}</span>
                    <p className="mt-0.5 truncate font-mono text-slate-600 dark:text-slate-400">
                      {f.snippet}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {audit.brokenIssues.length > 0 && (
            <div className="space-y-1">
              <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                Errores de código / sintaxis ({audit.brokenIssues.length}):
              </p>
              {audit.brokenIssues.map((b, i) => (
                <p key={i} className="text-[10px] font-mono text-slate-700 dark:text-slate-300">
                  • {b.file} ({b.kind}): {b.detail}
                </p>
              ))}
            </div>
          )}

          {audit.findings.length === 0 && audit.brokenIssues.length === 0 && (
            <p className="text-[11px] text-emerald-700 dark:text-emerald-300">
              100% seguro y sin errores de sintaxis detectados. Listo para usar con PiAgentCLI o descargar en .ZIP.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

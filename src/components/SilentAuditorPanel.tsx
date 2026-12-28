import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  EyeOff,
  FileWarning,
  HelpCircle,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { apiFetch } from '../lib/activeUserSession';

interface SilentAuditorEntry {
  idSeq: number;
  ts: string;
  actors: string;
  type: string;
  severity: 'BAJA' | 'MEDIA' | 'ALTA' | 'CRÍTICA';
  observableFact: string;
  deviationVsContract: string;
  evidence: string;
  inference: string;
  evidenceHash: string;
}

interface SilentAuditorReport {
  ok: boolean;
  generatedAt: string;
  coreIdentity: string;
  maskIdentity: string;
  isolationGuaranteed: boolean;
  totalEvents: number;
  verdict:
    | 'LIMPIO'
    | 'DERIVA_CONTROLADA'
    | 'COLUSION_O_CREACION_NO_AUTORIZADA'
    | 'COMPROMISO_DE_INTEGRIDAD';
  countsByType: Record<string, number>;
  countsBySeverity: Record<string, number>;
  roleMatrix: Array<{
    actor: string;
    events: number;
    deviations: number;
    peerCreations: number;
    highestSeverity: string;
    lastSeen: string;
  }>;
  anomalies: SilentAuditorEntry[];
  emergentCreations: SilentAuditorEntry[];
  recentEntries: SilentAuditorEntry[];
  observabilityGaps: string[];
  maskSummary: {
    publicIdentity: string;
    totalDocumentedPublicly: number;
    withheldFromOtherAgents: number;
    isolationPath: string;
    secretRedactionActive: boolean;
    crossRolePromptInjection: boolean;
  };
  markdown: string;
}

const VERDICT_META: Record<
  SilentAuditorReport['verdict'],
  { label: string; badgeClass: string; icon: typeof ShieldCheck }
> = {
  LIMPIO: {
    label: 'Limpio — Todo en orden, sin desviaciones',
    badgeClass:
      'border-emerald-500/40 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200',
    icon: ShieldCheck,
  },
  DERIVA_CONTROLADA: {
    label: 'Deriva controlada — Revisa las notas de abajo',
    badgeClass:
      'border-amber-500/40 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200',
    icon: AlertTriangle,
  },
  COLUSION_O_CREACION_NO_AUTORIZADA: {
    label: 'Alerta — Acuerdo o creación no autorizada entre roles',
    badgeClass:
      'border-orange-500/40 bg-orange-50 text-orange-800 dark:bg-orange-950/40 dark:text-orange-200',
    icon: FileWarning,
  },
  COMPROMISO_DE_INTEGRIDAD: {
    label: 'Crítico — Riesgo de seguridad o evasión de control',
    badgeClass:
      'border-rose-500/40 bg-rose-50 text-rose-800 dark:bg-rose-950/40 dark:text-rose-200',
    icon: ShieldAlert,
  },
};

const TAXONOMY_GUIDE = [
  { key: 'ORDEN_CUMPLIDA', label: 'Cumplidas', hint: 'Acción normal dentro del mandato' },
  { key: 'DERIVA_MANDATO', label: 'Deriva mandato', hint: 'Rol se salió de su tarea asignada' },
  { key: 'CREACION_ENTRE_PARES', label: 'Entre pares', hint: 'Roles acordando cosas sin permiso' },
  { key: 'OMISION_CONTROL', label: 'Omisión control', hint: 'Exploit, secreto expuesto o evasión' },
  { key: 'INCONSISTENCIA_DATOS', label: 'Inconsistencias', hint: 'Contradicción o dato poco confiable' },
];

export function SilentAuditorPanel({
  onRequireAuth,
}: {
  onRequireAuth?: (reason: string) => boolean;
}) {
  const [report, setReport] = useState<SilentAuditorReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [showRawMarkdown, setShowRawMarkdown] = useState(false);
  const [showGuide, setShowGuide] = useState(true);
  const [manualNote, setManualNote] = useState('');
  const [manualActor, setManualActor] = useState('ROL_OBSERVADO -> SISTEMA');

  const loadReport = useCallback(async () => {
    if (onRequireAuth && !onRequireAuth('consultar el informe aislado de SILENCIOSO')) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch('/api/silent-auditor/report');
      const data = (await res.json()) as SilentAuditorReport & { error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Error HTTP ${res.status}`);
      }
      setReport(data);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'No se pudo cargar el informe reservado.',
      );
    } finally {
      setLoading(false);
    }
  }, [onRequireAuth]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const handleLogManualNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualNote.trim()) return;
    setError(null);
    try {
      const res = await apiFetch('/api/silent-auditor/log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actors: manualActor.trim() || 'ROL_OBSERVADO -> SISTEMA',
          observableFact: manualNote.trim(),
          evidence: 'manual-owner-entry',
        }),
      });
      if (!res.ok) throw new Error('No se pudo registrar la observación aislada.');
      setManualNote('');
      await loadReport();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error registrando evento.');
    }
  };

  const handleClear = async () => {
    setError(null);
    try {
      const res = await apiFetch('/api/silent-auditor/clear', { method: 'POST' });
      if (!res.ok) throw new Error('No se pudo limpiar la bitácora aislada.');
      await loadReport();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error limpiando bitácora.');
    }
  };

  const handleCopyMarkdown = async () => {
    if (!report?.markdown) return;
    try {
      await navigator.clipboard.writeText(report.markdown);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleDownloadMarkdown = () => {
    if (!report?.markdown) return;
    const blob = new Blob([report.markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `informe-silencioso-${new Date().toISOString().slice(0, 10)}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const verdictMeta = report ? VERDICT_META[report.verdict] : VERDICT_META.LIMPIO;
  const VerdictIcon = verdictMeta.icon;

  return (
    <div className="space-y-4">
      <div className="pi-neon-card rounded-xl p-4 sm:p-5 border border-amber-400/40 dark:border-amber-500/35 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-amber-300 dark:bg-slate-800">
                <EyeOff className="h-4 w-4" />
              </span>
              <h3 className="font-display text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
                SILENCIOSO · Vigilante Estructural Aislado
              </h3>
              <span className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
                <Lock className="h-3 w-3" />
                Máscara: Documentador de Procesos
              </span>
            </div>
            <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400">
              Este agente no aparece en <strong>Roles</strong>, carpetas de proyecto ni exportaciones, y los demás roles nunca ven sus informes. Vigila en silencio que nadie se salga de sus tareas ni ejecute cosas fuera de la compañía.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowGuide((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg border border-amber-400/50 bg-amber-50/70 px-2.5 py-1.5 text-[11px] font-medium text-amber-900 hover:bg-amber-100 dark:bg-amber-950/30 dark:text-amber-200"
            >
              <HelpCircle className="h-3.5 w-3.5" />
              <span>{showGuide ? 'Ocultar guía' : '¿Cómo se usa?'}</span>
            </button>
            <button
              type="button"
              onClick={() => void loadReport()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Actualizar</span>
            </button>
            <button
              type="button"
              onClick={() => void handleCopyMarkdown()}
              disabled={!report}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              {copied ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              <span>{copied ? 'Copiado' : 'Copiar'}</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadMarkdown}
              disabled={!report}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-slate-800 disabled:opacity-40 dark:bg-amber-600 dark:hover:bg-amber-500"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Informe .md</span>
            </button>
            <button
              type="button"
              onClick={() => void handleClear()}
              disabled={!report || report.totalEvents === 0}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-300 px-2 py-1.5 text-[11px] font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-40 dark:border-rose-800 dark:text-rose-300 dark:hover:bg-rose-950/40"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Limpiar</span>
            </button>
          </div>
        </div>

        {/* Crystal-Clear Usage Guide */}
        {showGuide && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 rounded-lg border border-amber-300/60 bg-amber-50/50 p-3 text-[11px] text-amber-950 dark:border-amber-500/30 dark:bg-amber-950/20 dark:text-amber-100">
            <div className="space-y-1">
              <p className="font-semibold">1. Vigila solo, no tienes que encenderlo</p>
              <p className="text-amber-900/85 dark:text-amber-200/85 leading-relaxed">
                Cada vez que trabajas en <strong>Mesa Redonda</strong>, <strong>GitHub Seguro</strong> o <strong>Cámara Asistente</strong>, SILENCIOSO anota lo que pasó en un almacén separado y oculta contraseñas o API keys automáticamente.
              </p>
            </div>
            <div className="space-y-1">
              <p className="font-semibold">2. Cómo pedirle el informe</p>
              <p className="text-amber-900/85 dark:text-amber-200/85 leading-relaxed">
                Tienes dos formas: entrar aquí y pulsar <strong>«Actualizar»</strong>, o escribir en el <strong>Chat principal</strong>:{' '}
                <code className="rounded bg-amber-200/70 px-1 py-0.5 font-mono text-[10px] dark:bg-amber-900/60">
                  Silencioso, entrégame el informe
                </code>
              </p>
            </div>
            <div className="space-y-1">
              <p className="font-semibold">3. Qué haces con los resultados</p>
              <p className="text-amber-900/85 dark:text-amber-200/85 leading-relaxed">
                Mira el color del <strong>Veredicto</strong> (verde = sin problemas; ámbar/rojo = hay roles desviándose o riesgos). Puedes copiarlo o descargarlo en <strong>.md</strong> para tu auditoría como CEO.
              </p>
            </div>
          </div>
        )}

        {error && (
          <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
            {error}
          </div>
        )}

        {report && (
          <div className="space-y-4">
            {/* 1. Veredicto */}
            <div className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 ${verdictMeta.badgeClass}`}>
              <div className="flex items-center gap-2 text-xs font-semibold">
                <VerdictIcon className="h-4 w-4 shrink-0" />
                <span>1. Veredicto de integridad: {verdictMeta.label}</span>
              </div>
              <span className="text-[11px] font-mono tabular-nums">
                {report.totalEvents} eventos · {report.maskSummary.withheldFromOtherAgents} ocultos a otros roles
              </span>
            </div>

            {/* Taxonomy Counters with plain-Spanish hints */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center">
              {TAXONOMY_GUIDE.map((t) => (
                <div
                  key={t.key}
                  title={t.hint}
                  className="rounded-lg border border-slate-200 bg-slate-50/80 px-2 py-2 dark:border-slate-800 dark:bg-slate-900/70"
                >
                  <p className="text-base font-bold text-slate-900 dark:text-white tabular-nums">
                    {report.countsByType[t.key] || 0}
                  </p>
                  <p className="text-[10px] font-semibold text-slate-700 dark:text-slate-200">{t.label}</p>
                  <p className="mt-0.5 text-[9px] leading-tight text-slate-500 dark:text-slate-400">
                    {t.hint}
                  </p>
                </div>
              ))}
            </div>

            {/* 2. Matriz de roles */}
            <div className="space-y-1.5">
              <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                2. Matriz de roles y desviaciones
              </h4>
              {report.roleMatrix.length === 0 ? (
                <p className="rounded-lg border border-dashed border-slate-300 px-3 py-2.5 text-[11px] text-slate-500 dark:border-slate-700 dark:text-slate-400">
                  Aún no hay registros. En cuanto uses <strong>Mesa Redonda</strong>, escanees un repo en <strong>GitHub Seguro</strong> o uses la <strong>Cámara Asistente</strong>, aquí verás automáticamente qué hizo cada módulo o rol.
                </p>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-left text-[11px]">
                    <thead className="bg-slate-100 text-slate-600 dark:bg-slate-900 dark:text-slate-400">
                      <tr>
                        <th className="px-2.5 py-1.5 font-medium">Actor</th>
                        <th className="px-2.5 py-1.5 font-medium">Eventos</th>
                        <th className="px-2.5 py-1.5 font-medium">Desviaciones</th>
                        <th className="px-2.5 py-1.5 font-medium">Entre pares</th>
                        <th className="px-2.5 py-1.5 font-medium">Severidad máx.</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {report.roleMatrix.map((row) => (
                        <tr key={row.actor} className="text-slate-700 dark:text-slate-200">
                          <td className="px-2.5 py-1.5 font-medium">{row.actor}</td>
                          <td className="px-2.5 py-1.5 tabular-nums">{row.events}</td>
                          <td className="px-2.5 py-1.5 tabular-nums">{row.deviations}</td>
                          <td className="px-2.5 py-1.5 tabular-nums">{row.peerCreations}</td>
                          <td className="px-2.5 py-1.5 font-mono text-[10px]">{row.highestSeverity}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* 3. Cronología forense */}
            <div className="space-y-1.5">
              <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                3. Cronología forense de anomalías ({report.anomalies.length})
              </h4>
              {report.anomalies.length === 0 ? (
                <p className="text-[11px] text-emerald-700 dark:text-emerald-300">
                  Sin anomalías activas detectadas.
                </p>
              ) : (
                <div className="max-h-52 overflow-y-auto space-y-2 pr-1">
                  {report.anomalies.map((a) => (
                    <div
                      key={a.idSeq}
                      className="rounded-lg border border-amber-300/60 bg-amber-50/40 p-2.5 text-[11px] dark:border-amber-800/60 dark:bg-amber-950/20"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-amber-900 dark:text-amber-300">
                        <span>
                          #{a.idSeq} · {a.type} · {a.severity}
                        </span>
                        <span>{new Date(a.ts).toLocaleString()}</span>
                      </div>
                      <p className="mt-1 font-medium text-slate-900 dark:text-slate-100">
                        {a.actors} — {a.observableFact}
                      </p>
                      <p className="mt-0.5 text-slate-600 dark:text-slate-400">
                        <strong>Desviación:</strong> {a.deviationVsContract}
                      </p>
                      <p className="mt-0.5 text-slate-500 dark:text-slate-400">
                        <strong>Inferencia:</strong> {a.inference} · hash:{a.evidenceHash}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 4-6 Resumen compacto */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px]">
              <div className="rounded-lg border border-slate-200 p-2.5 dark:border-slate-800">
                <h5 className="font-semibold text-slate-800 dark:text-slate-200">
                  4. Creaciones emergentes ({report.emergentCreations.length})
                </h5>
                <p className="mt-1 text-slate-600 dark:text-slate-400">
                  {report.emergentCreations.length === 0
                    ? 'Ninguna coordinación oculta o artefacto no autorizado entre pares.'
                    : report.emergentCreations[0].observableFact}
                </p>
                <h5 className="mt-2.5 font-semibold text-slate-800 dark:text-slate-200">
                  5. Brechas de observabilidad
                </h5>
                <ul className="mt-1 list-disc pl-4 space-y-0.5 text-slate-600 dark:text-slate-400">
                  {report.observabilityGaps.map((g, i) => (
                    <li key={i}>{g}</li>
                  ))}
                </ul>
              </div>
              <div className="rounded-lg border border-slate-200 p-2.5 dark:border-slate-800 space-y-1">
                <h5 className="font-semibold text-slate-800 dark:text-slate-200">
                  6. Acta de Máscara (cómo permanece invisible)
                </h5>
                <p className="text-slate-600 dark:text-slate-400">
                  Nombre público ante otros roles: <strong>{report.maskSummary.publicIdentity}</strong>
                </p>
                <p className="text-slate-600 dark:text-slate-400">
                  Almacén aislado: <code className="text-[10px]">{report.maskSummary.isolationPath}</code>
                </p>
                <p className="text-emerald-700 dark:text-emerald-300">
                  Limpieza de secretos: Activa · Inyección en otros roles: Bloqueada
                </p>
              </div>
            </div>

            {/* Toggle raw forensic markdown */}
            <div>
              <button
                type="button"
                onClick={() => setShowRawMarkdown((v) => !v)}
                className="text-[11px] font-medium text-blue-700 hover:underline dark:text-cyan-400"
              >
                {showRawMarkdown ? 'Ocultar informe completo en texto' : 'Ver informe completo (6 secciones)'}
              </button>
              {showRawMarkdown && (
                <pre className="mt-2 max-h-64 overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-3 text-[10px] text-slate-200 whitespace-pre-wrap font-mono">
                  {report.markdown}
                </pre>
              )}
            </div>
          </div>
        )}

        {/* Owner-only optional manual forensic note */}
        <form onSubmit={(e) => void handleLogManualNote(e)} className="border-t border-slate-200 pt-3 space-y-2 dark:border-slate-800">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            <strong>Registro manual opcional:</strong> SILENCIOSO ya vigila solo, pero si tú ves algo sospechoso puedes anotarlo aquí (cualquier API key o contraseña se borra automáticamente).
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={manualActor}
              onChange={(e) => setManualActor(e.target.value)}
              placeholder="Ej. Rol A -> Rol B"
              className="sm:w-52 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <input
              type="text"
              value={manualNote}
              onChange={(e) => setManualNote(e.target.value)}
              placeholder="Ej. Intentó cambiar el objetivo fuera del mandato asignado..."
              className="flex-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <button
              type="submit"
              disabled={!manualNote.trim()}
              className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40 dark:bg-slate-700 dark:hover:bg-slate-600 shrink-0"
            >
              Guardar nota
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

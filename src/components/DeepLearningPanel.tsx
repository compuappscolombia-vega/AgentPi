import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  BookOpenCheck,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileDown,
  Globe,
  Play,
  Sparkles,
  Square,
} from 'lucide-react';
import {
  buildOrderedRolesForDeepLearning,
  generateDeepLearningLogbookPdf,
  isWeeklyCycleDue,
  loadDeepLearningState,
  runWeeklyDeepLearningCycle,
  saveDeepLearningState,
  type DeepLearningProgress,
  type DeepLearningState,
} from '../lib/deepLearningEngine';
import { emitPushNotification } from '../lib/pushNotifications';
import type { AgentRole, MemoryItem, PiControlConfig } from '../types/pi';

interface DeepLearningPanelProps {
  memories: MemoryItem[];
  roles?: AgentRole[];
  config?: PiControlConfig;
  logoSrc?: string;
  lowGraphicsMode?: boolean;
  onApplyLearnedMemories?: (
    candidates: Array<{ content: string; category: string; importance: number }>,
    sourceRole: string,
  ) => { addedCount: number; reinforcedCount: number };
}

export function DeepLearningPanel({
  memories,
  roles = [],
  config,
  logoSrc,
  lowGraphicsMode = false,
  onApplyLearnedMemories,
}: DeepLearningPanelProps) {
  const [dlState, setDlState] = useState<DeepLearningState>(() => loadDeepLearningState());
  const [isRunning, setIsRunning] = useState(false);
  const [progress, setProgress] = useState<DeepLearningProgress | null>(null);
  const [showReportDetails, setShowReportDetails] = useState(false);
  const [autoDownloadPdf, setAutoDownloadPdf] = useState(true);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const autoCheckedRef = useRef(false);

  const orderedQueue = useMemo(
    () => buildOrderedRolesForDeepLearning(memories, roles),
    [memories, roles],
  );

  const toggleWeeklyEnabled = () => {
    setDlState((prev) => {
      const next = { ...prev, enabled: !prev.enabled };
      saveDeepLearningState(next);
      return next;
    });
  };

  const executeCycle = async (trigger: 'weekly_auto' | 'manual') => {
    if (isRunning || orderedQueue.length === 0 || !onApplyLearnedMemories) return;
    setIsRunning(true);
    setStatusMsg(null);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const { report, nextState } = await runWeeklyDeepLearningCycle({
        memories,
        roles,
        config,
        trigger,
        previousState: dlState,
        signal: controller.signal,
        onProgress: setProgress,
        onApplyLearnedMemories,
      });

      setDlState(nextState);
      setShowReportDetails(true);
      setStatusMsg(
        `Ciclo #${report.cycleNumber} completado: ${report.totalNewConcepts} nuevos conceptos y ${report.totalReinforced} reforzados.`,
      );

      if (trigger === 'manual' && autoDownloadPdf && !controller.signal.aborted) {
        const pdfRes = await generateDeepLearningLogbookPdf(report, logoSrc);
        setStatusMsg(
          `Ciclo #${report.cycleNumber} completado y Bitácora PDF descargada (${pdfRes.pageCount} págs.).`,
        );
      }

      if (!controller.signal.aborted) {
        emitPushNotification({
          kind: 'deep_learning',
          title:
            trigger === 'weekly_auto'
              ? `Sobreaprendizaje semanal #${report.cycleNumber} finalizado`
              : `Sobreaprendizaje #${report.cycleNumber} completado`,
          body: `${report.totalNewConcepts} nuevos conceptos y ${report.totalReinforced} reforzados en ${report.roleResults.length} roles.`,
          targetView: 'memory',
        });
      }
    } catch (err) {
      setStatusMsg(
        `El ciclo se detuvo: ${err instanceof Error ? err.message : 'error inesperado'}.`,
      );
    } finally {
      setIsRunning(false);
      abortRef.current = null;
    }
  };

  // Autonomous weekly scheduler (runs non-blockingly at most once every 7 days)
  useEffect(() => {
    if (autoCheckedRef.current) return;
    if (!onApplyLearnedMemories || memories.length === 0) return;
    if (!isWeeklyCycleDue(dlState)) return;
    // Only auto-trigger if there is already a previous run older than 7 days,
    // or wait gently so first visit never surprises the user with an immediate modal/download
    if (dlState.lastRunAt === null) {
      autoCheckedRef.current = true;
      return;
    }
    autoCheckedRef.current = true;
    const timer = window.setTimeout(() => {
      void executeCycle('weekly_auto');
    }, 1800);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dlState.enabled, dlState.lastRunAt, memories.length]);

  const handleDownloadPdf = async () => {
    if (!dlState.lastReport) return;
    try {
      const res = await generateDeepLearningLogbookPdf(dlState.lastReport, logoSrc);
      setStatusMsg(`Bitácora de Sobreaprendizaje descargada (${res.pageCount} págs.).`);
    } catch (err) {
      setStatusMsg(
        `No se pudo generar la bitácora PDF: ${err instanceof Error ? err.message : 'error'}.`,
      );
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
    setStatusMsg('Ciclo detenido por el usuario.');
  };

  const lastRunLabel = dlState.lastRunAt
    ? new Date(dlState.lastRunAt).toLocaleDateString('es-ES', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      })
    : 'Pendiente';

  const nextRunLabel = dlState.nextRunAt
    ? new Date(dlState.nextRunAt).toLocaleDateString('es-ES', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      })
    : 'Al ejecutar primer ciclo';

  const report = dlState.lastReport;

  return (
    <motion.section
      initial={lowGraphicsMode ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: lowGraphicsMode ? 0 : 0.4 }}
      className="pi-neon-card overflow-hidden rounded-xl border border-violet-200/80 dark:border-violet-500/30"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 p-4">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-violet-500 to-cyan-500 text-white shadow-sm">
              <Sparkles className="h-3.5 w-3.5" />
            </span>
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Sobreaprendizaje Autónomo Semanal
            </h2>
            <span className="rounded-md border border-violet-300/70 bg-violet-50 px-2 py-0.5 text-[10px] font-semibold text-violet-800 dark:border-violet-500/40 dark:bg-violet-950/60 dark:text-violet-200">
              Cada 7 días · Ciclo #{dlState.totalCyclesCompleted + (isRunning ? 1 : 0)}
            </span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300">
            Investiga de forma autónoma conceptos, usos y ejecuciones en internet para cada rol — en orden desde el primero hasta el último aprendido en memoria — evalúa hallazgos y genera una bitácora ilustrativa.
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
            <span className="inline-flex items-center gap-1">
              <CalendarClock className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
              Último: <strong className="text-slate-700 dark:text-slate-200">{lastRunLabel}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Próximo: <strong className="text-slate-700 dark:text-slate-200">{nextRunLabel}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <label className="inline-flex cursor-pointer items-center gap-1.5 select-none">
              <input
                type="checkbox"
                checked={dlState.enabled}
                onChange={toggleWeeklyEnabled}
                className="h-3.5 w-3.5 accent-violet-600"
              />
              <span className="text-slate-700 dark:text-slate-300">Automático semanal</span>
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!isRunning ? (
            <button
              type="button"
              disabled={orderedQueue.length === 0 || !onApplyLearnedMemories}
              onClick={() => void executeCycle('manual')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-violet-600 to-cyan-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition-opacity hover:opacity-95 disabled:opacity-45 whitespace-nowrap"
            >
              <Play className="h-3.5 w-3.5" />
              <span>Aprender a profundidad</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleStop}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-rose-500 whitespace-nowrap"
            >
              <Square className="h-3 w-3" />
              <span>Detener</span>
            </button>
          )}
          {report && (
            <button
              type="button"
              onClick={() => void handleDownloadPdf()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
            >
              <FileDown className="h-3.5 w-3.5 text-violet-600 dark:text-violet-400" />
              <span>Bitácora PDF</span>
            </button>
          )}
        </div>
      </div>

      {/* Ordered Role Sequence Strip */}
      <div className="border-t border-slate-200/80 bg-slate-50/70 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-950/50">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Orden cronológico de aprendizaje ({orderedQueue.length} roles)
          </span>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[10px] text-slate-600 dark:text-slate-300">
            <input
              type="checkbox"
              checked={autoDownloadPdf}
              onChange={(e) => setAutoDownloadPdf(e.target.checked)}
              className="h-3 w-3 accent-violet-600"
            />
            <span>Descargar bitácora PDF al finalizar</span>
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {orderedQueue.slice(0, 12).map((item) => {
            const isCurrent =
              isRunning && progress?.currentRoleIndex === item.orderIndex;
            const isDone =
              isRunning &&
              progress !== null &&
              progress.currentRoleIndex > item.orderIndex;
            return (
              <span
                key={item.roleId}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-medium transition-all ${
                  isCurrent
                    ? 'border-violet-500 bg-violet-600 text-white shadow-sm'
                    : isDone
                      ? 'border-emerald-400/60 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                      : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                }`}
              >
                {isDone && <CheckCircle2 className="h-2.5 w-2.5" />}
                <span>
                  #{item.orderIndex} {item.roleTitle}
                </span>
                <span className="opacity-70 tabular-nums">({item.memoriesCount})</span>
              </span>
            );
          })}
          {orderedQueue.length > 12 && (
            <span className="text-[10px] text-slate-500 dark:text-slate-400">
              +{orderedQueue.length - 12} más
            </span>
          )}
        </div>
      </div>

      {/* Live Animated Execution Progress Bar */}
      <AnimatePresence initial={false}>
        {(isRunning || (progress && progress.phase === 'completed')) && progress && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="border-t border-slate-200/80 px-4 py-3 dark:border-slate-800"
          >
            <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-100">
                <Globe
                  className={`h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400 ${
                    isRunning ? 'animate-spin' : ''
                  }`}
                />
                {progress.message}
              </span>
              <span className="font-semibold text-violet-700 tabular-nums dark:text-violet-300">
                {progress.percent}%
              </span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
              <motion.div
                initial={false}
                animate={{ width: `${progress.percent}%` }}
                transition={{ duration: lowGraphicsMode ? 0 : 0.45, ease: 'easeOut' }}
                className="h-full rounded-full bg-gradient-to-r from-violet-500 via-fuchsia-400 to-cyan-400"
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {statusMsg && (
        <div className="border-t border-slate-200/80 bg-emerald-50/60 px-4 py-2 text-[11px] font-medium text-emerald-800 dark:border-slate-800 dark:bg-emerald-950/30 dark:text-emerald-300">
          {statusMsg}
        </div>
      )}

      {/* Expandable Inline Report & Conclusions */}
      {report && (
        <div className="border-t border-slate-200/80 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setShowReportDetails((v) => !v)}
            className="flex w-full items-center justify-between px-4 py-2.5 text-left text-xs font-medium text-slate-800 hover:bg-slate-50 dark:text-slate-100 dark:hover:bg-slate-800/50"
          >
            <span className="inline-flex items-center gap-2">
              <BookOpenCheck className="h-3.5 w-3.5 text-violet-600 dark:text-violet-400" />
              Última Bitácora de Sobreaprendizaje (Ciclo #{report.cycleNumber}: +{report.totalNewConcepts} nuevos, +{report.avgEfficiencyGain} pts eficiencia)
            </span>
            {showReportDetails ? (
              <ChevronUp className="h-4 w-4 text-slate-500" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-500" />
            )}
          </button>

          <AnimatePresence initial={false}>
            {showReportDetails && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="overflow-hidden border-t border-slate-200/70 bg-white/70 px-4 py-3 dark:border-slate-800 dark:bg-slate-950/40"
              >
                <div className="mb-3 rounded-lg border border-violet-200 bg-violet-50/70 p-3 text-xs text-slate-800 dark:border-violet-500/30 dark:bg-violet-950/40 dark:text-slate-200">
                  <p className="font-semibold text-violet-800 dark:text-violet-300">
                    Evaluación y Conclusión Global
                  </p>
                  <p className="mt-1">{report.globalEvaluation}</p>
                  <p className="mt-1 font-medium">{report.globalConclusion}</p>
                </div>

                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                  {report.roleResults.map((r) => (
                    <div
                      key={r.roleId}
                      className="rounded-lg border border-slate-200 bg-white p-3 text-[11px] dark:border-slate-800 dark:bg-slate-900/70"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900 dark:text-white">
                          #{r.orderIndex} {r.roleTitle}
                        </span>
                        <span className="rounded bg-violet-100 px-1.5 py-0.5 text-[10px] font-semibold text-violet-800 tabular-nums dark:bg-violet-950 dark:text-violet-300">
                          {r.efficiencyScoreBefore}% → {r.efficiencyScoreAfter}%
                        </span>
                      </div>
                      <p className="mt-1 text-slate-600 dark:text-slate-300">
                        {r.evaluationSummary}
                      </p>
                      <p className="mt-1 text-violet-800 dark:text-violet-300">
                        <strong>Conclusión:</strong> {r.conclusion}
                      </p>
                      {r.sourcesConsulted.length > 0 && (
                        <p className="mt-1 text-[10px] text-cyan-700 dark:text-cyan-400">
                          Fuentes web: {r.sourcesConsulted.map((s) => s.title).join(' · ')}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
    </motion.section>
  );
}

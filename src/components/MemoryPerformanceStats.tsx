import { useMemo } from 'react';
import { motion } from 'motion/react';
import { Activity, BrainCircuit, Gauge, Sparkles, Timer } from 'lucide-react';
import { computeRoleAndMemoryMetrics } from '../lib/corporateReportPdf';
import type {
  AgentRole,
  BoardroomProject,
  ConversationSession,
  MemoryCategory,
  MemoryItem,
  PiControlConfig,
} from '../types/pi';

interface MemoryPerformanceStatsProps {
  memories: MemoryItem[];
  roles?: AgentRole[];
  sessions?: ConversationSession[];
  boardroomProjects?: BoardroomProject[];
  config?: PiControlConfig;
  lowGraphicsMode?: boolean;
}

const CATEGORY_BAR_STYLES: Array<{
  id: MemoryCategory;
  label: string;
  barClass: string;
  dotColor: string;
}> = [
  {
    id: 'preferencias',
    label: 'Preferencias',
    barClass: 'from-cyan-400 to-sky-500',
    dotColor: '#67e8f9',
  },
  {
    id: 'conocimiento',
    label: 'Conocimiento',
    barClass: 'from-teal-300 to-emerald-500',
    dotColor: '#5eead4',
  },
  {
    id: 'tecnico',
    label: 'Técnico',
    barClass: 'from-violet-300 to-indigo-500',
    dotColor: '#c4b5fd',
  },
  {
    id: 'proyectos',
    label: 'Proyectos',
    barClass: 'from-emerald-300 to-teal-500',
    dotColor: '#6ee7b7',
  },
  {
    id: 'adaptacion',
    label: 'Adaptación',
    barClass: 'from-amber-300 to-orange-400',
    dotColor: '#fcd34d',
  },
];

function clampPct(n: number): number {
  return Math.max(0, Math.min(100, Math.round(Number.isFinite(n) ? n : 0)));
}

export function MemoryPerformanceStats({
  memories,
  roles = [],
  sessions = [],
  boardroomProjects = [],
  config,
  lowGraphicsMode = false,
}: MemoryPerformanceStatsProps) {
  const stats = useMemo(() => {
    const effectiveRoles: AgentRole[] =
      roles.length > 0
        ? roles
        : Array.from(new Set(memories.map((m) => m.sourceRole || 'General'))).map(
            (title, idx) => ({
              id: `r_${idx}`,
              title,
              domain: 'General',
              instructions: '',
              tone: 'Equilibrado',
              starterPrompts: [],
              updatedAt: Date.now(),
            }),
          );

    const metrics = computeRoleAndMemoryMetrics({
      roles: effectiveRoles,
      sessions,
      boardroomProjects,
      memories,
    });

    const total = memories.length;
    const reinforcedCount = memories.filter((m) => (m.reinforcements || 1) > 1).length;
    const totalReinforcements = memories.reduce(
      (acc, m) => acc + Math.max(1, m.reinforcements || 1),
      0,
    );
    const activeCats = CATEGORY_BAR_STYLES.filter(
      (c) => (metrics.memoriesByCategory[c.id] || 0) > 0,
    ).length;

    const autoPct =
      total > 0 ? clampPct((metrics.autoLearnedMemories / total) * 100) : 0;
    const retentionPct =
      total > 0
        ? clampPct(
            ((metrics.pinnedMemories * 1.4 + reinforcedCount) / total) * 70 + 25,
          )
        : 0;
    const avgLat = metrics.globalAvgLatencyMs;
    const speedPct =
      avgLat === null
        ? total > 0
          ? 74
          : 0
        : avgLat <= 1500
          ? 96
          : avgLat <= 3500
            ? 84
            : avgLat <= 7000
              ? 68
              : avgLat <= 15000
                ? 52
                : 36;
    const coveragePct = clampPct((activeCats / CATEGORY_BAR_STYLES.length) * 100);
    const modeBonus =
      config?.autoLearnMode === 'aggressive'
        ? 25
        : config?.autoLearnMode === 'disabled'
          ? 0
          : 15;
    const autonomyPct = clampPct(
      autoPct * 0.55 + modeBonus + (config?.webAgentEnabled !== false ? 20 : 6),
    );

    const topRoles = metrics.roleMetrics
      .filter(
        (r) =>
          r.memoriesCount > 0 ||
          r.chatMessagesCount > 0 ||
          r.boardroomMessagesCount > 0,
      )
      .slice(0, 4);

    const maxRoleActivity = Math.max(
      1,
      ...topRoles.map(
        (r) => r.memoriesCount * 2 + r.chatMessagesCount + r.boardroomMessagesCount,
      ),
    );

    return {
      metrics,
      reinforcedCount,
      totalReinforcements,
      autoPct,
      retentionPct,
      speedPct,
      coveragePct,
      autonomyPct,
      topRoles,
      maxRoleActivity,
    };
  }, [memories, roles, sessions, boardroomProjects, config]);

  const animDuration = lowGraphicsMode ? 0 : 0.72;
  const cardInitial = lowGraphicsMode ? false : { opacity: 0, y: 12 };
  const cardAnimate = { opacity: 1, y: 0 };

  const kpiCards = [
    {
      label: 'Retención y Refuerzo',
      value: `${stats.retentionPct}%`,
      sub: `${stats.metrics.pinnedMemories} fijados · ${stats.totalReinforcements} refuerzos`,
      progress: stats.retentionPct,
      gradient: 'from-cyan-400 via-sky-500 to-indigo-500',
      icon: BrainCircuit,
    },
    {
      label: 'Auto-aprendizaje',
      value: `${stats.autoPct}%`,
      sub: `${stats.metrics.autoLearnedMemories} auto · ${stats.metrics.manualMemories} manual`,
      progress: stats.autoPct,
      gradient: 'from-teal-300 via-emerald-400 to-cyan-500',
      icon: Sparkles,
    },
    {
      label: 'Índice de Autonomía',
      value: `${stats.autonomyPct}%`,
      sub: `Cobertura ${stats.coveragePct}% de categorías`,
      progress: stats.autonomyPct,
      gradient: 'from-violet-400 via-purple-500 to-fuchsia-400',
      icon: Gauge,
    },
    {
      label: 'Velocidad de Respuesta',
      value: stats.metrics.globalAvgLatencyMs
        ? `${stats.metrics.globalAvgLatencyMs} ms`
        : 'Óptima',
      sub: `${stats.metrics.totalChatMessages} msgs · ${stats.metrics.totalRoles} roles`,
      progress: stats.speedPct,
      gradient: 'from-amber-300 via-orange-400 to-rose-400',
      icon: Timer,
    },
  ];

  return (
    <section
      aria-label="Estadísticas dinámicas de rendimiento de memoria"
      className="space-y-4"
    >
      {/* Animated KPI Cards with Dynamic Progress Bars */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {kpiCards.map((card, idx) => {
          const Icon = card.icon;
          return (
            <motion.div
              key={card.label}
              initial={cardInitial}
              animate={cardAnimate}
              transition={{
                duration: lowGraphicsMode ? 0 : 0.4,
                delay: lowGraphicsMode ? 0 : idx * 0.06,
                ease: 'easeOut',
              }}
              className="pi-neon-card group rounded-xl p-3.5 transition-transform duration-200 hover:-translate-y-0.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  {card.label}
                </span>
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-sky-300">
                  <Icon className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="mt-1.5 flex items-baseline justify-between gap-2">
                <span className="font-display text-xl font-semibold text-slate-900 tabular-nums dark:text-white">
                  {card.value}
                </span>
                <span className="text-[10px] font-medium text-slate-500 tabular-nums dark:text-slate-400">
                  {card.progress}%
                </span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-800">
                <motion.div
                  initial={lowGraphicsMode ? false : { width: 0 }}
                  animate={{ width: `${card.progress}%` }}
                  transition={{
                    duration: animDuration,
                    delay: lowGraphicsMode ? 0 : 0.12 + idx * 0.07,
                    ease: [0.22, 1, 0.36, 1],
                  }}
                  className={`h-full rounded-full bg-gradient-to-r ${card.gradient}`}
                />
              </div>
              <p className="mt-1.5 text-[10px] text-slate-500 tabular-nums dark:text-slate-400">
                {card.sub}
              </p>
            </motion.div>
          );
        })}
      </div>

      {/* Category & Role Performance Animated Bars */}
      <motion.div
        initial={cardInitial}
        animate={cardAnimate}
        transition={{ duration: lowGraphicsMode ? 0 : 0.45, delay: lowGraphicsMode ? 0 : 0.16 }}
        className="grid grid-cols-1 gap-4 lg:grid-cols-2"
      >
        <div className="pi-neon-surface rounded-xl p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold text-slate-900 dark:text-white">
              Distribución Dinámica por Categoría
            </h2>
            <span className="text-[10px] text-slate-500 tabular-nums dark:text-slate-400">
              {memories.length} registros
            </span>
          </div>
          <div className="space-y-2.5">
            {CATEGORY_BAR_STYLES.map((cat, idx) => {
              const count = stats.metrics.memoriesByCategory[cat.id] || 0;
              const pct =
                memories.length > 0 ? clampPct((count / memories.length) * 100) : 0;
              return (
                <div key={cat.id} className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
                      <span
                        className="h-2 w-2 rounded-full shrink-0"
                        style={{ backgroundColor: cat.dotColor }}
                      />
                      {cat.label}
                    </span>
                    <span className="text-slate-500 tabular-nums dark:text-slate-400">
                      {count} ({pct}%)
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-800">
                    <motion.div
                      initial={lowGraphicsMode ? false : { width: 0 }}
                      animate={{ width: `${pct}%` }}
                      transition={{
                        duration: animDuration,
                        delay: lowGraphicsMode ? 0 : idx * 0.05,
                        ease: [0.22, 1, 0.36, 1],
                      }}
                      className={`h-full rounded-full bg-gradient-to-r ${cat.barClass}`}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="pi-neon-surface rounded-xl p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
              <Activity className="h-3.5 w-3.5 text-violet-500 dark:text-violet-400" />
              Rendimiento por Rol Activo
            </h2>
            <span className="text-[10px] text-slate-500 tabular-nums dark:text-slate-400">
              Top {stats.topRoles.length}
            </span>
          </div>
          {stats.topRoles.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
              Cuando los roles participen en conversaciones o memorias verás aquí sus barras de rendimiento.
            </p>
          ) : (
            <div className="space-y-3">
              {stats.topRoles.map((role, idx) => {
                const activityScore =
                  role.memoriesCount * 2 +
                  role.chatMessagesCount +
                  role.boardroomMessagesCount;
                const pct = clampPct((activityScore / stats.maxRoleActivity) * 100);
                return (
                  <div key={role.roleId} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="truncate font-medium text-slate-800 dark:text-slate-100">
                        {role.title}
                      </span>
                      <span className="shrink-0 text-[10px] text-slate-500 tabular-nums dark:text-slate-400">
                        {role.memoriesCount} mem · {role.chatMessagesCount + role.boardroomMessagesCount} msgs
                        {role.avgLatencyMs ? ` · ${role.avgLatencyMs} ms` : ''}
                      </span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-800">
                      <motion.div
                        initial={lowGraphicsMode ? false : { width: 0 }}
                        animate={{ width: `${pct}%` }}
                        transition={{
                          duration: animDuration,
                          delay: lowGraphicsMode ? 0 : idx * 0.07,
                          ease: [0.22, 1, 0.36, 1],
                        }}
                        className="h-full rounded-full bg-gradient-to-r from-violet-400 via-fuchsia-400 to-cyan-400"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </motion.div>
    </section>
  );
}

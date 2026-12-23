import { jsPDF } from 'jspdf';
import { PIAGENT_DISPLAY_VERSION, PIAGENT_VERSION } from './appVersion';
import {
  computeRoleAndMemoryMetrics,
  type CorporateMetricsSnapshot,
} from './corporateReportPdf';
import { detectMessageSentiment, type MessageSentiment } from './sentimentEngine';
import type {
  AgentRole,
  BoardroomProject,
  ConversationSession,
  MemoryCategory,
  MemoryItem,
  PiControlConfig,
  UserProfile,
} from '../types/pi';

export interface MemoryExportBundleInput {
  memories: MemoryItem[];
  activeRoleTitle: string;
  roles?: AgentRole[];
  sessions?: ConversationSession[];
  boardroomProjects?: BoardroomProject[];
  config?: PiControlConfig;
  activeUser?: UserProfile | null;
  logoSrc?: string;
}

interface SynapseEdge {
  sourceId: string;
  targetId: string;
  sharedTerms: string[];
  weight: number;
}

interface KeywordCount {
  term: string;
  count: number;
}

interface AutonomyScores {
  retention: number;
  autonomy: number;
  contextCoverage: number;
  execution: number;
  performance: number;
  sentimentQuality: number;
  overall: number;
}

interface ComputedSystemAnalysis {
  metrics: CorporateMetricsSnapshot;
  totalReinforcements: number;
  totalWordsInMemory: number;
  topKeywords: KeywordCount[];
  synapses: SynapseEdge[];
  sentimentCounts: Record<MessageSentiment, number>;
  autonomy: AutonomyScores;
  timelinePoints: Array<{
    dateLabel: string;
    timestamp: number;
    cumulativeMemories: number;
    cumulativeReinforcements: number;
  }>;
  memoryGraphCoverage: {
    activeCategoriesCount: number;
    activeRolesInMemoryCount: number;
    synapseLinksCount: number;
  };
}

const CATEGORY_META: Record<
  MemoryCategory,
  { label: string; color: string; angle: number }
> = {
  preferencias: { label: 'Preferencias', color: '#38bdf8', angle: -Math.PI / 2 },
  conocimiento: {
    label: 'Conocimiento',
    color: '#2dd4bf',
    angle: -Math.PI / 2 + (Math.PI * 2) / 5,
  },
  tecnico: {
    label: 'Tecnico',
    color: '#a78bfa',
    angle: -Math.PI / 2 + ((Math.PI * 2) / 5) * 2,
  },
  proyectos: {
    label: 'Proyectos',
    color: '#34d399',
    angle: -Math.PI / 2 + ((Math.PI * 2) / 5) * 3,
  },
  adaptacion: {
    label: 'Adaptacion',
    color: '#fbbf24',
    angle: -Math.PI / 2 + ((Math.PI * 2) / 5) * 4,
  },
};

const CATEGORY_ORDER: MemoryCategory[] = [
  'preferencias',
  'conocimiento',
  'tecnico',
  'proyectos',
  'adaptacion',
];

const ROLE_NODE_COLOR = '#f472b6';
const ROOT_NODE_COLOR = '#0ea5e9';

const STOPWORDS = new Set([
  'para', 'como', 'sobre', 'entre', 'desde', 'hasta', 'donde', 'cuando', 'porque',
  'puede', 'pueden', 'debe', 'deben', 'esta', 'este', 'estos', 'estas', 'todo', 'todos',
  'todas', 'tiene', 'tienen', 'hacer', 'hace', 'usar', 'usando', 'siempre', 'nunca',
  'pero', 'mas', 'menos', 'also', 'with', 'that', 'this', 'from', 'your', 'have',
  'will', 'about', 'into', 'than', 'then', 'them', 'they', 'were', 'been', 'being',
  'proceso', 'archivo', 'documento', 'consulta', 'usuario', 'asistente', 'piagent',
  'cuando', 'quiere', 'mejor', 'forma', 'parte', 'datos', 'sistema', 'modelo',
]);

function normalizeText(text: string): string {
  return (text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTerms(text: string): string[] {
  return normalizeText(text)
    .split(' ')
    .filter((w) => w.length >= 5 && !STOPWORDS.has(w));
}

function formatDateFileStamp(ts: number): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatShortDate(ts: number): string {
  try {
    return new Date(ts).toLocaleDateString('es-ES', {
      day: '2-digit',
      month: 'short',
    });
  } catch {
    return formatDateFileStamp(ts);
  }
}

function safePdfText(text: string): string {
  return (text || '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function truncateText(text: string, maxLen: number): string {
  const clean = safePdfText(text);
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(0, maxLen - 3))}...`;
}

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(Number.isFinite(value) ? value : 0)));
}

function buildEffectiveRoles(
  roles: AgentRole[] | undefined,
  memories: MemoryItem[],
  activeRoleTitle: string,
): AgentRole[] {
  if (roles && roles.length > 0) return roles;
  const titles = new Set<string>();
  if (activeRoleTitle.trim()) titles.add(activeRoleTitle.trim());
  for (const m of memories) {
    if (m.sourceRole && m.sourceRole.trim()) titles.add(m.sourceRole.trim());
  }
  return Array.from(titles).map((title, idx) => ({
    id: `derived_role_${idx}`,
    title,
    domain: 'General',
    instructions: '',
    tone: 'Equilibrado',
    starterPrompts: [],
    updatedAt: Date.now(),
  }));
}

function analyzeSystem(input: MemoryExportBundleInput): ComputedSystemAnalysis {
  const memories = input.memories || [];
  const sessions = input.sessions || [];
  const boardroomProjects = input.boardroomProjects || [];
  const effectiveRoles = buildEffectiveRoles(input.roles, memories, input.activeRoleTitle);

  const metrics = computeRoleAndMemoryMetrics({
    roles: effectiveRoles,
    sessions,
    boardroomProjects,
    memories,
  });

  let totalReinforcements = 0;
  let totalWordsInMemory = 0;
  const termFreq = new Map<string, number>();
  const termSets = new Map<string, Set<string>>();
  const activeRolesSet = new Set<string>();

  for (const mem of memories) {
    totalReinforcements += Math.max(1, mem.reinforcements || 1);
    const words = (mem.content || '').trim().split(/\s+/).filter(Boolean);
    totalWordsInMemory += words.length;
    if (mem.sourceRole?.trim()) activeRolesSet.add(mem.sourceRole.trim());

    const uniqueTerms = new Set(extractTerms(mem.content));
    termSets.set(mem.id, uniqueTerms);
    for (const term of uniqueTerms) {
      termFreq.set(term, (termFreq.get(term) || 0) + 1);
    }
  }

  const topKeywords: KeywordCount[] = Array.from(termFreq.entries())
    .map(([term, count]) => ({ term, count }))
    .sort((a, b) => b.count - a.count || a.term.localeCompare(b.term))
    .slice(0, 30);

  // Build semantic synapse links across up to 160 most important/recent memories
  const graphSample = [...memories]
    .sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      const impDiff = (b.importance || 0) - (a.importance || 0);
      if (impDiff !== 0) return impDiff;
      return b.lastUsedAt - a.lastUsedAt;
    })
    .slice(0, 160);

  const synapses: SynapseEdge[] = [];
  for (let i = 0; i < graphSample.length; i += 1) {
    const a = graphSample[i];
    const setA = termSets.get(a.id);
    if (!setA || setA.size === 0) continue;
    let linksForA = 0;
    for (let j = i + 1; j < graphSample.length; j += 1) {
      if (linksForA >= 4 || synapses.length >= 240) break;
      const b = graphSample[j];
      const setB = termSets.get(b.id);
      if (!setB || setB.size === 0) continue;
      const shared: string[] = [];
      for (const term of setA) {
        if (setB.has(term)) shared.push(term);
        if (shared.length >= 5) break;
      }
      if (shared.length >= 2) {
        synapses.push({
          sourceId: a.id,
          targetId: b.id,
          sharedTerms: shared,
          weight: shared.length,
        });
        linksForA += 1;
      }
    }
  }

  const sentimentCounts: Record<MessageSentiment, number> = {
    positivo: 0,
    analitico: 0,
    empatico: 0,
    urgente: 0,
    critico: 0,
    neutral: 0,
  };

  for (const s of sessions) {
    for (const m of s.messages) {
      const detected = m.sentiment || (m.content ? detectMessageSentiment(m.content) : 'neutral');
      if (detected in sentimentCounts) {
        sentimentCounts[detected] += 1;
      } else {
        sentimentCounts.neutral += 1;
      }
    }
  }

  const activeCategoriesCount = CATEGORY_ORDER.filter(
    (c) => (metrics.memoriesByCategory[c] || 0) > 0,
  ).length;

  // Timeline sorted by creation date
  const sortedByCreation = [...memories].sort(
    (a, b) => (a.createdAt || 0) - (b.createdAt || 0),
  );
  const dailyBuckets = new Map<string, { ts: number; count: number; reinf: number }>();
  for (const m of sortedByCreation) {
    const ts = m.createdAt || Date.now();
    const key = formatDateFileStamp(ts);
    const prev = dailyBuckets.get(key) || { ts, count: 0, reinf: 0 };
    prev.count += 1;
    prev.reinf += Math.max(1, m.reinforcements || 1);
    dailyBuckets.set(key, prev);
  }
  const orderedKeys = Array.from(dailyBuckets.keys()).sort();
  let runningMem = 0;
  let runningReinf = 0;
  const timelinePoints = orderedKeys.map((key) => {
    const b = dailyBuckets.get(key)!;
    runningMem += b.count;
    runningReinf += b.reinf;
    return {
      dateLabel: formatShortDate(b.ts),
      timestamp: b.ts,
      cumulativeMemories: runningMem,
      cumulativeReinforcements: runningReinf,
    };
  });

  // Autonomy & System Health Scores (0..100)
  const totalMem = memories.length;
  const reinforcedItems = memories.filter((m) => (m.reinforcements || 1) > 1).length;
  const retention =
    totalMem > 0
      ? clampScore(((metrics.pinnedMemories * 1.4 + reinforcedItems) / totalMem) * 75 + 25)
      : 0;

  const autoLearnMode =
    input.config?.autoLearnMode || (input.config?.autoLearnMemory === false ? 'disabled' : 'selective');
  const modeBonus = autoLearnMode === 'aggressive' ? 28 : autoLearnMode === 'selective' ? 18 : 0;
  const autoShare = totalMem > 0 ? (metrics.autoLearnedMemories / totalMem) * 52 : 0;
  const webBonus = input.config?.webAgentEnabled ? 20 : 8;
  const autonomy = clampScore(autoShare + modeBonus + webBonus);

  const catDiversity = (activeCategoriesCount / CATEGORY_ORDER.length) * 60;
  const roleCoverage =
    metrics.totalRoles > 0
      ? Math.min(40, (activeRolesSet.size / Math.max(1, metrics.totalRoles)) * 40)
      : 0;
  const contextCoverage = clampScore(catDiversity + roleCoverage);

  const execution =
    metrics.totalBoardroomTasks > 0
      ? clampScore(
          (metrics.deliveredTasks / metrics.totalBoardroomTasks) * 70 +
            (metrics.approvedTasks / metrics.totalBoardroomTasks) * 30,
        )
      : metrics.totalBoardroomProjects > 0
        ? 45
        : metrics.totalSessions > 0
          ? 55
          : 0;

  const avgLat = metrics.globalAvgLatencyMs;
  const performance =
    avgLat === null
      ? totalMem > 0
        ? 72
        : 0
      : avgLat <= 1500
        ? 96
        : avgLat <= 3500
          ? 84
          : avgLat <= 7000
            ? 70
            : avgLat <= 15000
              ? 55
              : 38;

  const totalSentMsgs = Object.values(sentimentCounts).reduce((a, b) => a + b, 0);
  const constructiveCount =
    sentimentCounts.positivo +
    sentimentCounts.analitico +
    sentimentCounts.empatico;
  const sentimentQuality =
    totalSentMsgs > 0
      ? clampScore((constructiveCount / totalSentMsgs) * 85 + 15)
      : totalMem > 0
        ? 68
        : 0;

  const activeDimensions = [
    retention,
    autonomy,
    contextCoverage,
    execution,
    performance,
    sentimentQuality,
  ];
  const overall = clampScore(
    activeDimensions.reduce((acc, v) => acc + v, 0) / activeDimensions.length,
  );

  return {
    metrics,
    totalReinforcements,
    totalWordsInMemory,
    topKeywords,
    synapses,
    sentimentCounts,
    autonomy: {
      retention,
      autonomy,
      contextCoverage,
      execution,
      performance,
      sentimentQuality,
      overall,
    },
    timelinePoints,
    memoryGraphCoverage: {
      activeCategoriesCount,
      activeRolesInMemoryCount: activeRolesSet.size,
      synapseLinksCount: synapses.length,
    },
  };
}

function sanitizeConfigForExport(config?: PiControlConfig) {
  if (!config) return null;
  return {
    aiProvider: config.aiProvider || 'gemini',
    reasoningMode: config.reasoningMode,
    responseStyle: config.responseStyle,
    autoLearnMemory: config.autoLearnMemory,
    autoLearnMode: config.autoLearnMode || 'selective',
    autoLearnMessageTypes: config.autoLearnMessageTypes || [],
    maxInjectedMemories: config.maxInjectedMemories,
    ecoContextPruning: config.ecoContextPruning,
    cloudMemoryCategories: config.cloudMemoryCategories || [],
    webAgentEnabled: Boolean(config.webAgentEnabled),
    voiceLanguage: config.voiceLanguage,
    theme: config.theme,
    lowGraphicsMode: Boolean(config.lowGraphicsMode),
    mcpServersCount: (config.savedMcpServers || []).length,
    mcpServerNames: (config.savedMcpServers || []).map((s) => ({
      name: s.name,
      transport: s.transport,
      lastStatus: s.lastStatus || 'unknown',
      lastToolsCount: s.lastToolsCount || 0,
    })),
    mediaConnectorsCount: (config.savedMediaConnectors || []).length,
    savedApiConnectorsCount: (config.savedConnectors || []).length,
    discoveredLocalModelsCount: (config.discoveredLocalModels || []).length,
  };
}

function triggerDownloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Exports the complete PiAgent Knowledge Base + analytics + roles + context summary
 * as a structured, secret-free JSON file.
 */
export function exportKnowledgeBaseJson(input: MemoryExportBundleInput): {
  filename: string;
  totalMemories: number;
  sizeBytes: number;
} {
  const now = Date.now();
  const analysis = analyzeSystem(input);
  const effectiveRoles = buildEffectiveRoles(
    input.roles,
    input.memories,
    input.activeRoleTitle,
  );

  const byCategory: Record<MemoryCategory, MemoryItem[]> = {
    preferencias: [],
    conocimiento: [],
    tecnico: [],
    proyectos: [],
    adaptacion: [],
  };
  const byRole: Record<string, MemoryItem[]> = {};

  const sortedMemories = [...input.memories].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.lastUsedAt - a.lastUsedAt;
  });

  const enrichedMemories = sortedMemories.map((m) => {
    if (m.category in byCategory) {
      byCategory[m.category].push(m);
    }
    const roleKey = (m.sourceRole || 'General').trim() || 'General';
    if (!byRole[roleKey]) byRole[roleKey] = [];
    byRole[roleKey].push(m);

    const ageDays = Math.max(0, Math.round((now - (m.createdAt || now)) / 86400000));
    const words = (m.content || '').trim().split(/\s+/).filter(Boolean).length;
    return {
      ...m,
      origin: m.origin === 'manual' ? 'manual' : 'auto',
      reinforcements: Math.max(1, m.reinforcements || 1),
      wordCount: words,
      ageDays,
      terms: extractTerms(m.content).slice(0, 12),
    };
  });

  const sessionsSummary = (input.sessions || []).map((s) => {
    const assistantMsgs = s.messages.filter((m) => m.role === 'assistant');
    const latencies = assistantMsgs
      .map((m) => m.latencyMs)
      .filter((v): v is number => typeof v === 'number' && v > 0);
    const sentiments: Partial<Record<MessageSentiment, number>> = {};
    for (const m of s.messages) {
      const sent = m.sentiment || (m.content ? detectMessageSentiment(m.content) : 'neutral');
      sentiments[sent] = (sentiments[sent] || 0) + 1;
    }
    return {
      id: s.id,
      title: s.title,
      roleId: s.roleId,
      roleTitle: s.roleTitle,
      roleIds: s.roleIds,
      groupChatEnabled: Boolean(s.groupChatEnabled),
      messagesCount: s.messages.length,
      assistantMessagesCount: assistantMsgs.length,
      avgLatencyMs:
        latencies.length > 0
          ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
          : null,
      sentiments,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
    };
  });

  const boardroomSummary = (input.boardroomProjects || []).map((p) => {
    const tasks = p.tasks || [];
    return {
      id: p.id,
      name: p.name,
      objective: p.objective,
      status: p.status,
      participantRoleIds: p.participantRoleIds,
      directorEnabled: p.directorEnabled,
      messagesCount: (p.messages || []).length,
      tasksCount: tasks.length,
      deliveredTasksCount: tasks.filter((t) => t.status === 'delivered').length,
      approvedTasksCount: tasks.filter((t) => Boolean(t.reviewedByDirector)).length,
      tasks: tasks.map((t) => ({
        id: t.id,
        title: t.title,
        assignedRoleId: t.assignedRoleId,
        status: t.status,
        reviewedByDirector: Boolean(t.reviewedByDirector),
        updatedAt: t.updatedAt,
      })),
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    };
  });

  const payload = {
    schema: 'piagent.knowledge-base.v1',
    product: PIAGENT_DISPLAY_VERSION,
    version: PIAGENT_VERSION,
    exportedAt: new Date(now).toISOString(),
    exportedAtMs: now,
    activeUser: input.activeUser
      ? {
          id: input.activeUser.id,
          name: input.activeUser.name,
          email: input.activeUser.email,
          authSource: input.activeUser.authSource || 'local',
        }
      : null,
    activeRoleTitle: input.activeRoleTitle,
    autonomyConfig: sanitizeConfigForExport(input.config),
    analytics: {
      summary: {
        totalMemories: analysis.metrics.totalMemories,
        pinnedMemories: analysis.metrics.pinnedMemories,
        autoLearnedMemories: analysis.metrics.autoLearnedMemories,
        manualMemories: analysis.metrics.manualMemories,
        avgMemoryImportance: analysis.metrics.avgMemoryImportance,
        totalReinforcements: analysis.totalReinforcements,
        totalWordsInMemory: analysis.totalWordsInMemory,
        memoriesByCategory: analysis.metrics.memoriesByCategory,
        totalRoles: analysis.metrics.totalRoles,
        customRolesCount: analysis.metrics.customRolesCount,
        totalSessions: analysis.metrics.totalSessions,
        totalChatMessages: analysis.metrics.totalChatMessages,
        totalAssistantMessages: analysis.metrics.totalAssistantMessages,
        globalAvgLatencyMs: analysis.metrics.globalAvgLatencyMs,
        totalBoardroomProjects: analysis.metrics.totalBoardroomProjects,
        totalBoardroomTasks: analysis.metrics.totalBoardroomTasks,
        deliveredTasks: analysis.metrics.deliveredTasks,
        approvedTasks: analysis.metrics.approvedTasks,
      },
      autonomyScores: analysis.autonomy,
      graphCoverage: analysis.memoryGraphCoverage,
      sentimentCounts: analysis.sentimentCounts,
      topKeywords: analysis.topKeywords,
      learningTimeline: analysis.timelinePoints,
      rolePerformance: analysis.metrics.roleMetrics,
    },
    roles: effectiveRoles.map((r) => ({
      id: r.id,
      title: r.title,
      domain: r.domain,
      tone: r.tone,
      voiceId: r.voiceId || 'Auto',
      isCustom: Boolean(r.isCustom),
      instructions: r.instructions,
      starterPrompts: r.starterPrompts || [],
      updatedAt: r.updatedAt,
    })),
    knowledgeBase: {
      memories: enrichedMemories,
      byCategoryIds: {
        preferencias: byCategory.preferencias.map((m) => m.id),
        conocimiento: byCategory.conocimiento.map((m) => m.id),
        tecnico: byCategory.tecnico.map((m) => m.id),
        proyectos: byCategory.proyectos.map((m) => m.id),
        adaptacion: byCategory.adaptacion.map((m) => m.id),
      },
      byRoleIds: Object.fromEntries(
        Object.entries(byRole).map(([roleName, items]) => [
          roleName,
          items.map((m) => m.id),
        ]),
      ),
      synapseLinks: analysis.synapses,
    },
    contextSnapshot: {
      sessions: sessionsSummary,
      boardroomProjects: boardroomSummary,
    },
  };

  const jsonText = JSON.stringify(payload, null, 2);
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const filename = `PiAgent-Base-Conocimiento-v${PIAGENT_VERSION}-${formatDateFileStamp(now)}.json`;
  triggerDownloadBlob(blob, filename);

  return {
    filename,
    totalMemories: sortedMemories.length,
    sizeBytes: blob.size,
  };
}

// =========================================================================
// High-DPI Offscreen Canvas Chart Renderers (Embedded Images for PDF)
// =========================================================================

function createHiDpiCanvas(width: number, height: number) {
  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);
  return { canvas, ctx, width, height };
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Chart 1: System Memory Constellation Graph Image
 */
function renderMemoryGraphChart(
  memories: MemoryItem[],
  analysis: ComputedSystemAnalysis,
): string {
  const W = 900;
  const H = 500;
  const { canvas, ctx } = createHiDpiCanvas(W, H);

  // Dark executive starfield backdrop matching the 3D Memory Graph
  const bg = ctx.createRadialGradient(W / 2, H / 2, 20, W / 2, H / 2, 520);
  bg.addColorStop(0, '#0f1c36');
  bg.addColorStop(0.58, '#0b1222');
  bg.addColorStop(1, '#060a14');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Subtle concentric telemetry rings
  const cx = W / 2 - 25;
  const cy = H / 2 + 8;
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.14)';
  ctx.lineWidth = 1;
  for (const r of [78, 138, 196]) {
    ctx.setLineDash([4, 6]);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // Title inside frame
  ctx.fillStyle = '#e2e8f0';
  ctx.font = 'bold 16px Helvetica, Arial, sans-serif';
  ctx.fillText('Grafo de Memoria del Sistema (Constelacion Semantica)', 24, 30);
  ctx.fillStyle = '#94a3b8';
  ctx.font = '11px Helvetica, Arial, sans-serif';
  ctx.fillText(
    `${memories.length} nodos · ${analysis.memoryGraphCoverage.activeCategoriesCount}/5 categorias · ${analysis.memoryGraphCoverage.activeRolesInMemoryCount} roles · ${analysis.synapses.length} sinapsis`,
    24,
    47,
  );

  // Deterministic node positioning
  const catCoords = new Map<MemoryCategory, { x: number; y: number }>();
  const hubRadius = 112;
  for (const cat of CATEGORY_ORDER) {
    const meta = CATEGORY_META[cat];
    catCoords.set(cat, {
      x: cx + Math.cos(meta.angle) * hubRadius,
      y: cy + Math.sin(meta.angle) * hubRadius,
    });
  }

  // Unique roles in memory
  const roleCounts = new Map<string, number>();
  for (const m of memories) {
    const r = (m.sourceRole || 'General').trim();
    roleCounts.set(r, (roleCounts.get(r) || 0) + 1);
  }
  const topRoles = Array.from(roleCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8);
  const roleCoords = new Map<string, { x: number; y: number }>();
  topRoles.forEach(([roleName], idx) => {
    const angle = -Math.PI / 4 + (idx / Math.max(1, topRoles.length)) * Math.PI * 2;
    roleCoords.set(roleName, {
      x: cx + Math.cos(angle) * 194,
      y: cy + Math.sin(angle) * 194,
    });
  });

  // Position memory leaf nodes around their category hub
  const sampleMems = [...memories]
    .sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return (b.importance || 0) - (a.importance || 0);
    })
    .slice(0, 120);

  const memCoords = new Map<string, { x: number; y: number; mem: MemoryItem }>();
  const perCatIdx: Record<MemoryCategory, number> = {
    preferencias: 0,
    conocimiento: 0,
    tecnico: 0,
    proyectos: 0,
    adaptacion: 0,
  };

  for (const mem of sampleMems) {
    const cat = mem.category in CATEGORY_META ? mem.category : 'conocimiento';
    const meta = CATEGORY_META[cat];
    const hub = catCoords.get(cat)!;
    const idx = perCatIdx[cat];
    perCatIdx[cat] += 1;
    const spread = 0.24;
    const ringStep = Math.floor(idx / 7);
    const slot = idx % 7;
    const dist = 42 + ringStep * 18;
    const localAngle = meta.angle + (slot - 3) * spread + ringStep * 0.14;
    memCoords.set(mem.id, {
      x: hub.x + Math.cos(localAngle) * dist,
      y: hub.y + Math.sin(localAngle) * dist,
      mem,
    });
  }

  // Structural lines: root -> category hubs
  for (const cat of CATEGORY_ORDER) {
    const hub = catCoords.get(cat)!;
    const meta = CATEGORY_META[cat];
    ctx.strokeStyle = `${meta.color}66`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(hub.x, hub.y);
    ctx.stroke();
  }

  // Cobweb ring between category hubs
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  CATEGORY_ORDER.forEach((cat, idx) => {
    const hub = catCoords.get(cat)!;
    if (idx === 0) ctx.moveTo(hub.x, hub.y);
    else ctx.lineTo(hub.x, hub.y);
  });
  ctx.closePath();
  ctx.stroke();

  // Semantic synapse edges between memories
  for (const syn of analysis.synapses) {
    const a = memCoords.get(syn.sourceId);
    const b = memCoords.get(syn.targetId);
    if (!a || !b) continue;
    ctx.strokeStyle = `rgba(56, 189, 248, ${Math.min(0.42, 0.1 + syn.weight * 0.08)})`;
    ctx.lineWidth = Math.min(1.8, 0.6 + syn.weight * 0.25);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }

  // Category hub -> memory nodes
  for (const entry of memCoords.values()) {
    const cat = entry.mem.category in CATEGORY_META ? entry.mem.category : 'conocimiento';
    const hub = catCoords.get(cat)!;
    const meta = CATEGORY_META[cat];
    ctx.strokeStyle = `${meta.color}44`;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(hub.x, hub.y);
    ctx.lineTo(entry.x, entry.y);
    ctx.stroke();

    // Optional soft role tether
    const rc = roleCoords.get((entry.mem.sourceRole || 'General').trim());
    if (rc && entry.mem.pinned) {
      ctx.strokeStyle = 'rgba(244, 114, 182, 0.35)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(entry.x, entry.y);
      ctx.lineTo(rc.x, rc.y);
      ctx.stroke();
    }
  }

  // Draw memory nodes
  for (const { x, y, mem } of memCoords.values()) {
    const cat = mem.category in CATEGORY_META ? mem.category : 'conocimiento';
    const color = CATEGORY_META[cat].color;
    const r = Math.max(3, 2.2 + (mem.importance || 3) * 0.7 + (mem.pinned ? 1.8 : 0));

    if (mem.pinned) {
      ctx.fillStyle = `${color}44`;
      ctx.beginPath();
      ctx.arc(x, y, r + 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    if (mem.pinned) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
  }

  // Draw role satellite nodes
  for (const [roleName, pos] of roleCoords.entries()) {
    ctx.fillStyle = 'rgba(244, 114, 182, 0.25)';
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, 12, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = ROLE_NODE_COLOR;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, 6.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#fbcfe8';
    ctx.font = 'bold 9.5px Helvetica, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(truncateText(roleName, 16), pos.x, pos.y + 18);
  }

  // Draw category hubs
  for (const cat of CATEGORY_ORDER) {
    const meta = CATEGORY_META[cat];
    const hub = catCoords.get(cat)!;
    const count = analysis.metrics.memoriesByCategory[cat] || 0;

    const glow = ctx.createRadialGradient(hub.x, hub.y, 4, hub.x, hub.y, 26);
    glow.addColorStop(0, `${meta.color}cc`);
    glow.addColorStop(1, `${meta.color}00`);
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(hub.x, hub.y, 26, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = meta.color;
    ctx.beginPath();
    ctx.arc(hub.x, hub.y, 12.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 10px Helvetica, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(count), hub.x, hub.y);

    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 11px Helvetica, Arial, sans-serif';
    ctx.fillText(meta.label, hub.x, hub.y - 18);
  }

  // Root PiAgent Nucleus
  const rootGlow = ctx.createRadialGradient(cx, cy, 4, cx, cy, 40);
  rootGlow.addColorStop(0, 'rgba(14, 165, 233, 0.9)');
  rootGlow.addColorStop(1, 'rgba(14, 165, 233, 0)');
  ctx.fillStyle = rootGlow;
  ctx.beginPath();
  ctx.arc(cx, cy, 40, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = ROOT_NODE_COLOR;
  ctx.beginPath();
  ctx.arc(cx, cy, 20, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#e0f2fe';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 12px Helvetica, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('Pi', cx, cy);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';

  // Legend Panel on right
  const lx = 668;
  const ly = 72;
  drawRoundedRect(ctx, lx, ly, 208, 340, 12);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 12px Helvetica, Arial, sans-serif';
  ctx.fillText('LEYENDA DEL GRAFO', lx + 16, ly + 26);

  const legendItems = [
    { label: 'Nucleo PiAgent (Contexto)', color: ROOT_NODE_COLOR },
    ...CATEGORY_ORDER.map((c) => ({
      label: `${CATEGORY_META[c].label} (${analysis.metrics.memoriesByCategory[c] || 0})`,
      color: CATEGORY_META[c].color,
    })),
    { label: `Roles vinculados (${topRoles.length})`, color: ROLE_NODE_COLOR },
  ];

  legendItems.forEach((item, idx) => {
    const yy = ly + 56 + idx * 27;
    ctx.fillStyle = item.color;
    ctx.beginPath();
    ctx.arc(lx + 24, yy - 4, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '11px Helvetica, Arial, sans-serif';
    ctx.fillText(item.label, lx + 38, yy);
  });

  // Extra visual cues
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.6)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(lx + 18, ly + 258);
  ctx.lineTo(lx + 32, ly + 258);
  ctx.stroke();
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '10.5px Helvetica, Arial, sans-serif';
  ctx.fillText('Sinapsis semantica', lx + 38, ly + 262);

  ctx.fillStyle = '#38bdf8';
  ctx.beginPath();
  ctx.arc(lx + 24, ly + 286, 5.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = '#cbd5e1';
  ctx.fillText('Recuerdo fijado (alta prior.)', lx + 38, ly + 290);

  if (memories.length === 0) {
    drawRoundedRect(ctx, cx - 150, cy + 54, 300, 44, 10);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
    ctx.fill();
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '11.5px Helvetica, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Sin recuerdos aun — la red se poblara al aprender.', cx, cy + 80);
    ctx.textAlign = 'left';
  }

  return canvas.toDataURL('image/png');
}

/**
 * Chart 2: Category Distribution + Origin Donut
 */
function renderDistributionChart(analysis: ComputedSystemAnalysis): string {
  const W = 900;
  const H = 340;
  const { canvas, ctx } = createHiDpiCanvas(W, H);

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.5;
  drawRoundedRect(ctx, 1, 1, W - 2, H - 2, 12);
  ctx.stroke();

  // Left: Category Horizontal Bars
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 14px Helvetica, Arial, sans-serif';
  ctx.fillText('Distribucion de Memoria por Categoria', 26, 30);

  const total = Math.max(1, analysis.metrics.totalMemories);
  const maxVal = Math.max(
    1,
    ...CATEGORY_ORDER.map((c) => analysis.metrics.memoriesByCategory[c] || 0),
  );

  CATEGORY_ORDER.forEach((cat, idx) => {
    const meta = CATEGORY_META[cat];
    const val = analysis.metrics.memoriesByCategory[cat] || 0;
    const pct = analysis.metrics.totalMemories > 0 ? Math.round((val / total) * 100) : 0;
    const y = 70 + idx * 50;

    ctx.fillStyle = '#1e293b';
    ctx.font = 'bold 12px Helvetica, Arial, sans-serif';
    ctx.fillText(meta.label, 26, y);

    ctx.fillStyle = '#64748b';
    ctx.font = '11px Helvetica, Arial, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`${val} reg. (${pct}%)`, 518, y);
    ctx.textAlign = 'left';

    drawRoundedRect(ctx, 26, y + 8, 492, 18, 9);
    ctx.fillStyle = '#f1f5f9';
    ctx.fill();

    const barW = val > 0 ? Math.max(14, (val / maxVal) * 492) : 0;
    if (barW > 0) {
      drawRoundedRect(ctx, 26, y + 8, barW, 18, 9);
      ctx.fillStyle = meta.color;
      ctx.fill();
    }
  });

  // Divider
  ctx.strokeStyle = '#e2e8f0';
  ctx.beginPath();
  ctx.moveTo(556, 26);
  ctx.lineTo(556, H - 26);
  ctx.stroke();

  // Right: Origin Donut (Auto-aprendido vs Manual)
  const dcx = 728;
  const dcy = 162;
  const r = 74;
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 14px Helvetica, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('Origen del Conocimiento', dcx, 30);

  const autoVal = analysis.metrics.autoLearnedMemories;
  const manualVal = analysis.metrics.manualMemories;
  const sum = autoVal + manualVal;

  if (sum === 0) {
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 26;
    ctx.beginPath();
    ctx.arc(dcx, dcy, r, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    const autoAngle = (autoVal / sum) * Math.PI * 2;
    ctx.lineWidth = 26;
    ctx.strokeStyle = '#0ea5e9';
    ctx.beginPath();
    ctx.arc(dcx, dcy, r, -Math.PI / 2, -Math.PI / 2 + autoAngle);
    ctx.stroke();

    if (manualVal > 0) {
      ctx.strokeStyle = '#1e293b';
      ctx.beginPath();
      ctx.arc(dcx, dcy, r, -Math.PI / 2 + autoAngle, Math.PI * 1.5);
      ctx.stroke();
    }
  }

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 26px Helvetica, Arial, sans-serif';
  ctx.fillText(String(sum), dcx, dcy + 4);
  ctx.fillStyle = '#64748b';
  ctx.font = '11px Helvetica, Arial, sans-serif';
  ctx.fillText('registros', dcx, dcy + 22);
  ctx.textAlign = 'left';

  // Legend below donut
  const autoPct = sum > 0 ? Math.round((autoVal / sum) * 100) : 0;
  const manPct = sum > 0 ? 100 - autoPct : 0;

  ctx.fillStyle = '#0ea5e9';
  ctx.fillRect(610, 270, 12, 12);
  ctx.fillStyle = '#1e293b';
  ctx.font = '11.5px Helvetica, Arial, sans-serif';
  ctx.fillText(`Auto-aprendido: ${autoVal} (${autoPct}%)`, 628, 280);

  ctx.fillStyle = '#1e293b';
  ctx.fillRect(610, 294, 12, 12);
  ctx.fillStyle = '#1e293b';
  ctx.fillText(`Manual: ${manualVal} (${manPct}%)`, 628, 304);

  ctx.fillStyle = '#64748b';
  ctx.font = '10.5px Helvetica, Arial, sans-serif';
  ctx.fillText(
    `Fijados: ${analysis.metrics.pinnedMemories}  ·  Refuerzos: ${analysis.totalReinforcements}`,
    610,
    324,
  );

  return canvas.toDataURL('image/png');
}

/**
 * Chart 3: Role Activity & Performance Comparison
 */
function renderRolePerformanceChart(analysis: ComputedSystemAnalysis): string {
  const W = 900;
  const H = 330;
  const { canvas, ctx } = createHiDpiCanvas(W, H);

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.5;
  drawRoundedRect(ctx, 1, 1, W - 2, H - 2, 12);
  ctx.stroke();

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 14px Helvetica, Arial, sans-serif';
  ctx.fillText('Rendimiento y Actividad por Rol (Top 8 Roles)', 26, 30);

  // Legend
  const legend = [
    { color: '#0284c7', label: 'Respuestas Chat/Sala' },
    { color: '#14b8a6', label: 'Memorias Generadas' },
    { color: '#f59e0b', label: 'Tareas Sala Juntas' },
  ];
  let lx = 490;
  for (const item of legend) {
    ctx.fillStyle = item.color;
    ctx.fillRect(lx, 20, 10, 10);
    ctx.fillStyle = '#475569';
    ctx.font = '10.5px Helvetica, Arial, sans-serif';
    ctx.fillText(item.label, lx + 14, 29);
    lx += 136;
  }

  const topRoles = analysis.metrics.roleMetrics.slice(0, 8);
  const chartX = 48;
  const chartY = 64;
  const chartW = W - 80;
  const chartH = 190;

  if (topRoles.length === 0) {
    ctx.fillStyle = '#64748b';
    ctx.font = '12px Helvetica, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Sin actividad de roles registrada aun.', W / 2, H / 2);
    ctx.textAlign = 'left';
    return canvas.toDataURL('image/png');
  }

  const maxVal = Math.max(
    1,
    ...topRoles.flatMap((r) => [
      r.chatMessagesCount + r.boardroomMessagesCount,
      r.memoriesCount,
      r.tasksAssigned,
    ]),
  );

  // Gridlines
  ctx.strokeStyle = '#f1f5f9';
  ctx.lineWidth = 1;
  ctx.fillStyle = '#94a3b8';
  ctx.font = '10px Helvetica, Arial, sans-serif';
  for (let i = 0; i <= 4; i += 1) {
    const gy = chartY + chartH - (i / 4) * chartH;
    ctx.beginPath();
    ctx.moveTo(chartX, gy);
    ctx.lineTo(chartX + chartW, gy);
    ctx.stroke();
    ctx.textAlign = 'right';
    ctx.fillText(String(Math.round((i / 4) * maxVal)), chartX - 8, gy + 3);
  }
  ctx.textAlign = 'left';

  const groupW = chartW / topRoles.length;
  const barW = Math.min(20, (groupW - 22) / 3);

  topRoles.forEach((role, idx) => {
    const gx = chartX + idx * groupW + (groupW - barW * 3 - 8) / 2;
    const msgs = role.chatMessagesCount + role.boardroomMessagesCount;
    const mems = role.memoriesCount;
    const tasks = role.tasksAssigned;

    const series = [
      { v: msgs, c: '#0284c7' },
      { v: mems, c: '#14b8a6' },
      { v: tasks, c: '#f59e0b' },
    ];
    series.forEach((s, si) => {
      const h = s.v > 0 ? Math.max(4, (s.v / maxVal) * chartH) : 0;
      const bx = gx + si * (barW + 4);
      const by = chartY + chartH - h;
      if (h > 0) {
        drawRoundedRect(ctx, bx, by, barW, h, 3);
        ctx.fillStyle = s.c;
        ctx.fill();
      }
    });

    const centerX = chartX + idx * groupW + groupW / 2;
    ctx.fillStyle = '#1e293b';
    ctx.font = 'bold 9.5px Helvetica, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(truncateText(role.title, 13), centerX, chartY + chartH + 18);

    ctx.fillStyle = '#64748b';
    ctx.font = '9px Helvetica, Arial, sans-serif';
    const latLabel = role.avgLatencyMs ? `${role.avgLatencyMs} ms` : 'sin lat.';
    ctx.fillText(latLabel, centerX, chartY + chartH + 32);
  });

  ctx.textAlign = 'left';
  ctx.fillStyle = '#64748b';
  ctx.font = '10px Helvetica, Arial, sans-serif';
  const globalLat = analysis.metrics.globalAvgLatencyMs
    ? `${analysis.metrics.globalAvgLatencyMs} ms`
    : 'N/D';
  ctx.fillText(
    `Latencia promedio global: ${globalLat}  ·  Roles activos: ${analysis.metrics.totalRoles} (${analysis.metrics.customRolesCount} personalizados)`,
    26,
    H - 14,
  );

  return canvas.toDataURL('image/png');
}

/**
 * Chart 4: Learning Evolution Timeline + Autonomy Radar
 */
function renderLearningAndAutonomyChart(analysis: ComputedSystemAnalysis): string {
  const W = 900;
  const H = 350;
  const { canvas, ctx } = createHiDpiCanvas(W, H);

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.5;
  drawRoundedRect(ctx, 1, 1, W - 2, H - 2, 12);
  ctx.stroke();

  // Left: Learning Cumulative Curve
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 14px Helvetica, Arial, sans-serif';
  ctx.fillText('Evolucion Acumulada del Aprendizaje', 26, 30);

  const tx = 52;
  const ty = 64;
  const tw = 470;
  const th = 220;

  const points = analysis.timelinePoints;
  if (points.length === 0) {
    ctx.fillStyle = '#f8fafc';
    drawRoundedRect(ctx, tx, ty, tw, th, 8);
    ctx.fill();
    ctx.fillStyle = '#64748b';
    ctx.font = '11.5px Helvetica, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Aun no hay hitos temporales de aprendizaje.', tx + tw / 2, ty + th / 2);
    ctx.textAlign = 'left';
  } else {
    const maxY = Math.max(
      1,
      ...points.map((p) => Math.max(p.cumulativeMemories, p.cumulativeReinforcements)),
    );

    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1;
    ctx.fillStyle = '#94a3b8';
    ctx.font = '10px Helvetica, Arial, sans-serif';
    for (let i = 0; i <= 4; i += 1) {
      const gy = ty + th - (i / 4) * th;
      ctx.beginPath();
      ctx.moveTo(tx, gy);
      ctx.lineTo(tx + tw, gy);
      ctx.stroke();
      ctx.textAlign = 'right';
      ctx.fillText(String(Math.round((i / 4) * maxY)), tx - 8, gy + 3);
    }
    ctx.textAlign = 'left';

    const getX = (idx: number) =>
      points.length === 1 ? tx + tw / 2 : tx + (idx / (points.length - 1)) * tw;
    const getY = (val: number) => ty + th - (val / maxY) * th;

    // Reinforcements area + line
    ctx.beginPath();
    points.forEach((p, idx) => {
      const px = getX(idx);
      const py = getY(p.cumulativeReinforcements);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.strokeStyle = '#8b5cf6';
    ctx.lineWidth = 2.4;
    ctx.stroke();

    // Memories area
    ctx.beginPath();
    points.forEach((p, idx) => {
      const px = getX(idx);
      const py = getY(p.cumulativeMemories);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.strokeStyle = '#0ea5e9';
    ctx.lineWidth = 2.8;
    ctx.stroke();

    if (points.length > 1) {
      ctx.lineTo(getX(points.length - 1), ty + th);
      ctx.lineTo(getX(0), ty + th);
      ctx.closePath();
      ctx.fillStyle = 'rgba(14, 165, 233, 0.12)';
      ctx.fill();
    }

    // Points + sparse x labels
    const step = Math.max(1, Math.ceil(points.length / 6));
    points.forEach((p, idx) => {
      const px = getX(idx);
      ctx.fillStyle = '#0ea5e9';
      ctx.beginPath();
      ctx.arc(px, getY(p.cumulativeMemories), 3.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#8b5cf6';
      ctx.beginPath();
      ctx.arc(px, getY(p.cumulativeReinforcements), 2.8, 0, Math.PI * 2);
      ctx.fill();

      if (idx === 0 || idx === points.length - 1 || idx % step === 0) {
        ctx.fillStyle = '#64748b';
        ctx.font = '9.5px Helvetica, Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(p.dateLabel, px, ty + th + 16);
      }
    });
    ctx.textAlign = 'left';
  }

  // Timeline legend
  ctx.fillStyle = '#0ea5e9';
  ctx.fillRect(52, 318, 12, 4);
  ctx.fillStyle = '#334155';
  ctx.font = '10.5px Helvetica, Arial, sans-serif';
  ctx.fillText('Memorias acumuladas', 70, 324);

  ctx.fillStyle = '#8b5cf6';
  ctx.fillRect(216, 318, 12, 4);
  ctx.fillStyle = '#334155';
  ctx.fillText('Refuerzos acumulados', 234, 324);

  // Divider
  ctx.strokeStyle = '#e2e8f0';
  ctx.beginPath();
  ctx.moveTo(552, 24);
  ctx.lineTo(552, H - 24);
  ctx.stroke();

  // Right: Autonomy Radar Chart
  const rcx = 726;
  const rcy = 186;
  const rr = 96;

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 14px Helvetica, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`Indice de Autonomia: ${analysis.autonomy.overall}/100`, rcx, 30);

  const dims = [
    { label: 'Retencion', value: analysis.autonomy.retention },
    { label: 'Autonomia', value: analysis.autonomy.autonomy },
    { label: 'Contexto', value: analysis.autonomy.contextCoverage },
    { label: 'Ejecucion', value: analysis.autonomy.execution },
    { label: 'Rendimiento', value: analysis.autonomy.performance },
    { label: 'Calidad', value: analysis.autonomy.sentimentQuality },
  ];

  // Concentric hex grid
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1;
  for (const frac of [0.25, 0.5, 0.75, 1]) {
    ctx.beginPath();
    dims.forEach((_, idx) => {
      const a = -Math.PI / 2 + (idx / dims.length) * Math.PI * 2;
      const px = rcx + Math.cos(a) * rr * frac;
      const py = rcy + Math.sin(a) * rr * frac;
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.stroke();
  }

  // Axis lines & labels
  dims.forEach((d, idx) => {
    const a = -Math.PI / 2 + (idx / dims.length) * Math.PI * 2;
    ctx.strokeStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.moveTo(rcx, rcy);
    ctx.lineTo(rcx + Math.cos(a) * rr, rcy + Math.sin(a) * rr);
    ctx.stroke();

    const lx = rcx + Math.cos(a) * (rr + 24);
    const ly = rcy + Math.sin(a) * (rr + 18);
    ctx.fillStyle = '#1e293b';
    ctx.font = 'bold 10px Helvetica, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${d.label}`, lx, ly);
    ctx.fillStyle = '#0284c7';
    ctx.font = '9.5px Helvetica, Arial, sans-serif';
    ctx.fillText(`${d.value}%`, lx, ly + 12);
  });

  // Data polygon
  ctx.beginPath();
  dims.forEach((d, idx) => {
    const a = -Math.PI / 2 + (idx / dims.length) * Math.PI * 2;
    const frac = Math.max(0.04, d.value / 100);
    const px = rcx + Math.cos(a) * rr * frac;
    const py = rcy + Math.sin(a) * rr * frac;
    if (idx === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.closePath();
  ctx.fillStyle = 'rgba(14, 165, 233, 0.25)';
  ctx.fill();
  ctx.strokeStyle = '#0284c7';
  ctx.lineWidth = 2.4;
  ctx.stroke();

  dims.forEach((d, idx) => {
    const a = -Math.PI / 2 + (idx / dims.length) * Math.PI * 2;
    const frac = Math.max(0.04, d.value / 100);
    ctx.fillStyle = '#0284c7';
    ctx.beginPath();
    ctx.arc(rcx + Math.cos(a) * rr * frac, rcy + Math.sin(a) * rr * frac, 4, 0, Math.PI * 2);
    ctx.fill();
  });

  ctx.textAlign = 'left';
  return canvas.toDataURL('image/png');
}

/**
 * Chart 5: Top Semantic Concepts & Sentiment Distribution
 */
function renderConceptsAndSentimentChart(analysis: ComputedSystemAnalysis): string {
  const W = 900;
  const H = 310;
  const { canvas, ctx } = createHiDpiCanvas(W, H);

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.5;
  drawRoundedRect(ctx, 1, 1, W - 2, H - 2, 12);
  ctx.stroke();

  // Left: Top 10 Keywords
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 14px Helvetica, Arial, sans-serif';
  ctx.fillText('Conceptos Clave en la Base de Conocimiento (Top 10)', 26, 30);

  const kw = analysis.topKeywords.slice(0, 10);
  if (kw.length === 0) {
    ctx.fillStyle = '#64748b';
    ctx.font = '11.5px Helvetica, Arial, sans-serif';
    ctx.fillText('Sin conceptos extraidos aun.', 26, 150);
  } else {
    const maxCount = Math.max(1, ...kw.map((k) => k.count));
    kw.forEach((item, idx) => {
      const y = 58 + idx * 24;
      ctx.fillStyle = '#334155';
      ctx.font = 'bold 11px Helvetica, Arial, sans-serif';
      ctx.fillText(truncateText(item.term, 18), 26, y + 11);

      drawRoundedRect(ctx, 175, y + 1, 310, 13, 6);
      ctx.fillStyle = '#f1f5f9';
      ctx.fill();

      const bw = Math.max(10, (item.count / maxCount) * 310);
      drawRoundedRect(ctx, 175, y + 1, bw, 13, 6);
      ctx.fillStyle = idx < 3 ? '#0284c7' : '#38bdf8';
      ctx.fill();

      ctx.fillStyle = '#475569';
      ctx.font = '10.5px Helvetica, Arial, sans-serif';
      ctx.fillText(String(item.count), 495, y + 11);
    });
  }

  // Divider
  ctx.strokeStyle = '#e2e8f0';
  ctx.beginPath();
  ctx.moveTo(548, 24);
  ctx.lineTo(548, H - 24);
  ctx.stroke();

  // Right: Sentiment Breakdown
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 14px Helvetica, Arial, sans-serif';
  ctx.fillText('Clima y Sentimiento del Contexto', 572, 30);

  const sentMeta: Array<{ key: MessageSentiment; label: string; color: string }> = [
    { key: 'positivo', label: 'Positivo', color: '#10b981' },
    { key: 'analitico', label: 'Analitico', color: '#0284c7' },
    { key: 'empatico', label: 'Cercano', color: '#14b8a6' },
    { key: 'neutral', label: 'Neutral', color: '#64748b' },
    { key: 'urgente', label: 'Urgente', color: '#f59e0b' },
    { key: 'critico', label: 'Critico', color: '#ef4444' },
  ];

  const totalSent = Object.values(analysis.sentimentCounts).reduce((a, b) => a + b, 0);
  sentMeta.forEach((s, idx) => {
    const val = analysis.sentimentCounts[s.key] || 0;
    const pct = totalSent > 0 ? Math.round((val / totalSent) * 100) : 0;
    const y = 66 + idx * 33;

    ctx.fillStyle = '#1e293b';
    ctx.font = 'bold 11px Helvetica, Arial, sans-serif';
    ctx.fillText(s.label, 572, y + 9);

    drawRoundedRect(ctx, 650, y, 165, 13, 6);
    ctx.fillStyle = '#f1f5f9';
    ctx.fill();

    const bw = val > 0 ? Math.max(8, (val / Math.max(1, totalSent)) * 165) : 0;
    if (bw > 0) {
      drawRoundedRect(ctx, 650, y, bw, 13, 6);
      ctx.fillStyle = s.color;
      ctx.fill();
    }

    ctx.fillStyle = '#475569';
    ctx.font = '10px Helvetica, Arial, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`${val} (${pct}%)`, 874, y + 9);
    ctx.textAlign = 'left';
  });

  if (totalSent === 0) {
    ctx.fillStyle = '#64748b';
    ctx.font = '10.5px Helvetica, Arial, sans-serif';
    ctx.fillText('Aun no hay mensajes clasificados en sesiones.', 572, 294);
  }

  return canvas.toDataURL('image/png');
}

// =========================================================================
// PDF Composer: BITACORA GRAFICA DE SISTEMA
// =========================================================================

async function loadLogoDataUrl(logoSrc?: string): Promise<string | null> {
  const target = (logoSrc || '').trim() || '/assets/pi-agent-logo-3d.png';
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('logo load failed'));
      img.src = target;
    });
    const c = document.createElement('canvas');
    c.width = img.naturalWidth || 256;
    c.height = img.naturalHeight || 256;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0);
    return c.toDataURL('image/png');
  } catch {
    return null;
  }
}

function drawHeaderFooter(
  doc: jsPDF,
  sectionTitle: string,
  pageNumber: number,
  logoData: string | null,
) {
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 210, 15, 'F');
  if (logoData) {
    try {
      doc.addImage(logoData, 'PNG', 10, 2.5, 10, 10);
    } catch {
      // ignore logo error
    }
  }
  doc.setTextColor(248, 250, 252);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.text(
    `${PIAGENT_DISPLAY_VERSION.toUpperCase()}  |  BITACORA GRAFICA DE SISTEMA`,
    logoData ? 23 : 14,
    9.2,
  );
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.text(safePdfText(`${sectionTitle}  ·  Pag. ${pageNumber}`), 198, 9.2, {
    align: 'right',
  });

  doc.setDrawColor(226, 232, 240);
  doc.line(12, 285, 198, 285);
  doc.setTextColor(100, 116, 139);
  doc.setFontSize(7.2);
  doc.text(
    `Documento oficial generado por ${PIAGENT_DISPLAY_VERSION} · Base de conocimiento local`,
    12,
    290,
  );
  doc.text('Confidencialidad: Sin claves API ni credenciales', 198, 290, {
    align: 'right',
  });
}

function writeWrapped(
  doc: jsPDF,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight = 4.6,
): number {
  const lines = doc.splitTextToSize(safePdfText(text), maxWidth) as string[];
  doc.text(lines, x, y);
  return y + lines.length * lineHeight;
}

function drawKpiCard(
  doc: jsPDF,
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  value: string,
  sub: string,
  accentRgb: [number, number, number],
) {
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(x, y, w, h, 2.5, 2.5, 'FD');
  doc.setFillColor(accentRgb[0], accentRgb[1], accentRgb[2]);
  doc.rect(x, y, 2.2, h, 'F');
  doc.setTextColor(100, 116, 139);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.9);
  doc.text(safePdfText(label.toUpperCase()), x + 5, y + 6);
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(safePdfText(value), x + 5, y + 14.5);
  doc.setTextColor(71, 85, 105);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.1);
  doc.text(truncateText(sub, 28), x + 5, y + 20.2);
}

function drawSectionHeading(doc: jsPDF, title: string, y: number): number {
  doc.setFillColor(14, 165, 233);
  doc.rect(12, y - 3.6, 3, 6.2, 'F');
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text(safePdfText(title), 18, y + 1);
  return y + 7;
}

/**
 * Generates and downloads the illustrated PDF report:
 * "BITACORA GRAFICA DE SISTEMA"
 */
export async function generateSystemGraphicLogbookPdf(
  input: MemoryExportBundleInput,
): Promise<{
  filename: string;
  pageCount: number;
  totalMemories: number;
}> {
  const now = Date.now();
  const analysis = analyzeSystem(input);
  const logoData = await loadLogoDataUrl(input.logoSrc);

  // Render high-DPI chart images
  const graphImg = renderMemoryGraphChart(input.memories, analysis);
  const distImg = renderDistributionChart(analysis);
  const rolesImg = renderRolePerformanceChart(analysis);
  const learnImg = renderLearningAndAutonomyChart(analysis);
  const conceptsImg = renderConceptsAndSentimentChart(analysis);

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  let page = 1;

  // ==================== PAGE 1: COVER + MEMORY GRAPH ====================
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 210, 62, 'F');
  doc.setFillColor(14, 165, 233);
  doc.rect(0, 62, 210, 2.2, 'F');

  if (logoData) {
    try {
      doc.addImage(logoData, 'PNG', 14, 14, 24, 24);
    } catch {
      // ignore logo error
    }
  }

  doc.setTextColor(56, 189, 248);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text(`${PIAGENT_DISPLAY_VERSION.toUpperCase()}  ·  REPORTE INTEGRAL DEL SISTEMA`, logoData ? 44 : 14, 21);

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(22);
  doc.text('BITACORA GRAFICA DE SISTEMA', logoData ? 44 : 14, 33);

  doc.setTextColor(203, 213, 225);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(
    'Base de conocimiento, contexto, rendimiento, roles, aprendizaje y autonomia',
    logoData ? 44 : 14,
    41,
  );

  doc.setTextColor(148, 163, 184);
  doc.setFontSize(8);
  const userLabel = input.activeUser
    ? `${input.activeUser.name} (${input.activeUser.email})`
    : 'Usuario local';
  doc.text(
    safePdfText(
      `Fecha: ${new Date(now).toLocaleString('es-ES')}  ·  Perfil: ${userLabel}  ·  Rol activo: ${input.activeRoleTitle}`,
    ),
    14,
    54,
  );

  // KPI Strip
  let y = 72;
  const cardW = 43.5;
  const gap = 3.3;
  drawKpiCard(
    doc,
    12,
    y,
    cardW,
    24,
    'Base de Conocimiento',
    String(analysis.metrics.totalMemories),
    `${analysis.metrics.pinnedMemories} fijados · ${analysis.totalReinforcements} refuerzos`,
    [14, 165, 233],
  );
  drawKpiCard(
    doc,
    12 + (cardW + gap),
    y,
    cardW,
    24,
    'Indice de Autonomia',
    `${analysis.autonomy.overall}/100`,
    `Modo: ${input.config?.autoLearnMode || 'selective'}`,
    [20, 184, 166],
  );
  drawKpiCard(
    doc,
    12 + (cardW + gap) * 2,
    y,
    cardW,
    24,
    'Roles y Sesiones',
    `${analysis.metrics.totalRoles} roles`,
    `${analysis.metrics.totalSessions} chats · ${analysis.metrics.totalChatMessages} msgs`,
    [139, 92, 246],
  );
  drawKpiCard(
    doc,
    12 + (cardW + gap) * 3,
    y,
    cardW,
    24,
    'Rendimiento Global',
    analysis.metrics.globalAvgLatencyMs
      ? `${analysis.metrics.globalAvgLatencyMs} ms`
      : 'N/D',
    `${analysis.metrics.deliveredTasks}/${analysis.metrics.totalBoardroomTasks} tareas entreg.`,
    [245, 158, 11],
  );

  // Section 1: Graph image of System Memory
  y = 107;
  y = drawSectionHeading(doc, '1. Grafico de la Memoria del Sistema y Contexto', y);
  doc.addImage(graphImg, 'PNG', 12, y, 186, 103.3);
  y += 108;

  doc.setTextColor(51, 65, 85);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  y = writeWrapped(
    doc,
    `Explicacion del contexto: PiAgent organiza su memoria a largo plazo como una red semantica centrada en el nucleo activo ("Pi"). Cada recuerdo pertenece a una de las cinco categorias troncales (Preferencias, Conocimiento, Tecnico, Proyectos y Adaptacion) y se vincula con el rol que lo origino (${analysis.memoryGraphCoverage.activeRolesInMemoryCount} roles con memoria activa). Las lineas de sinapsis (${analysis.synapses.length} conexiones detectadas) unen recuerdos que comparten terminos tecnicos o conceptuales clave, permitiendo recuperar contexto relevante de forma precisa antes de cada respuesta.`,
    12,
    y,
    186,
    4.6,
  );
  y += 3;

  doc.setFillColor(240, 249, 255);
  doc.setDrawColor(186, 230, 253);
  doc.roundedRect(12, y, 186, 28, 2.5, 2.5, 'FD');
  doc.setTextColor(3, 105, 161);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.6);
  doc.text('Como prioriza el sistema el contexto en tiempo real:', 16, y + 6.5);
  doc.setTextColor(30, 41, 59);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  writeWrapped(
    doc,
    `• Coincidencia semantica con el mensaje actual y el rol activo (limite inyectado: ${input.config?.maxInjectedMemories ?? 8} recuerdos por turno).\n• Prioridad (1 a 5), estado "Fijado" (boost prioritario) y frecuencia de refuerzo (actualmente ${analysis.totalReinforcements} refuerzos acumulados).\n• Poda ecologica de contexto: ${input.config?.ecoContextPruning ? 'ACTIVADA' : 'Desactivada'} · Investigacion web autonoma: ${input.config?.webAgentEnabled ? 'ACTIVADA' : 'Desactivada'}.`,
    16,
    y + 12,
    178,
    4.4,
  );

  doc.setTextColor(100, 116, 139);
  doc.setFontSize(7.2);
  doc.text(
    `Documento oficial generado por ${PIAGENT_DISPLAY_VERSION} · Pag. ${page}`,
    105,
    290,
    { align: 'center' },
  );

  // ==================== PAGE 2: DISTRIBUTION & STATS ====================
  doc.addPage();
  page += 1;
  drawHeaderFooter(doc, 'Analisis y Estadisticas de Conocimiento', page, logoData);

  y = 25;
  y = drawSectionHeading(doc, '2. Analisis de la Base de Conocimiento y Estadisticas', y);
  doc.addImage(distImg, 'PNG', 12, y, 186, 70.3);
  y += 76;

  doc.setTextColor(51, 65, 85);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.7);
  y = writeWrapped(
    doc,
    `El volumen actual de la base de conocimiento asciende a ${analysis.metrics.totalMemories} registros (${analysis.totalWordsInMemory} palabras indexadas), con una prioridad media de ${analysis.metrics.avgMemoryImportance}/5. El ${analysis.metrics.totalMemories > 0 ? Math.round((analysis.metrics.autoLearnedMemories / analysis.metrics.totalMemories) * 100) : 0}% proviene del aprendizaje automatico de PiAgent a partir de conversaciones, herramientas MCP y documentos; el resto corresponde a registros guardados manualmente.`,
    12,
    y,
    186,
    4.5,
  );
  y += 4;

  // Table: Category breakdown
  doc.setFillColor(15, 23, 42);
  doc.rect(12, y, 186, 7.5, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.text('Categoria', 15, y + 5.1);
  doc.text('Registros', 68, y + 5.1, { align: 'right' });
  doc.text('% Total', 94, y + 5.1, { align: 'right' });
  doc.text('Fijados', 118, y + 5.1, { align: 'right' });
  doc.text('Prior. Media', 146, y + 5.1, { align: 'right' });
  doc.text('Refuerzos', 171, y + 5.1, { align: 'right' });
  doc.text('Auto / Man', 195, y + 5.1, { align: 'right' });
  y += 7.5;

  CATEGORY_ORDER.forEach((cat, idx) => {
    const items = input.memories.filter((m) => m.category === cat);
    const count = items.length;
    const pct =
      analysis.metrics.totalMemories > 0
        ? ((count / analysis.metrics.totalMemories) * 100).toFixed(1)
        : '0.0';
    const pinned = items.filter((m) => m.pinned).length;
    const avgImp =
      count > 0
        ? (items.reduce((a, m) => a + (m.importance || 0), 0) / count).toFixed(2)
        : '0.00';
    const reinf = items.reduce((a, m) => a + Math.max(1, m.reinforcements || 1), 0);
    const autoC = items.filter((m) => m.origin !== 'manual').length;
    const manC = items.filter((m) => m.origin === 'manual').length;

    if (idx % 2 === 0) {
      doc.setFillColor(248, 250, 252);
      doc.rect(12, y, 186, 7.2, 'F');
    }
    doc.setDrawColor(226, 232, 240);
    doc.line(12, y + 7.2, 198, y + 7.2);

    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.text(CATEGORY_META[cat].label, 15, y + 4.9);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(51, 65, 85);
    doc.text(String(count), 68, y + 4.9, { align: 'right' });
    doc.text(`${pct}%`, 94, y + 4.9, { align: 'right' });
    doc.text(String(pinned), 118, y + 4.9, { align: 'right' });
    doc.text(avgImp, 146, y + 4.9, { align: 'right' });
    doc.text(String(reinf), 171, y + 4.9, { align: 'right' });
    doc.text(`${autoC} / ${manC}`, 195, y + 4.9, { align: 'right' });
    y += 7.2;
  });

  y += 10;
  y = drawSectionHeading(doc, '3. Rendimiento y Desempeno por Rol', y);
  doc.addImage(rolesImg, 'PNG', 12, y, 186, 68.2);
  y += 74;

  doc.setTextColor(51, 65, 85);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  y = writeWrapped(
    doc,
    `Explicacion de rendimiento: Se comparan las interacciones totales (chat y Sala de Juntas), las memorias acumuladas por cada especialista y las tareas asignadas/entregadas. La latencia media global registrada es de ${analysis.metrics.globalAvgLatencyMs ? `${analysis.metrics.globalAvgLatencyMs} ms` : 'sin datos suficientes aun'}.`,
    12,
    y,
    186,
    4.5,
  );
  y += 3;

  // Compact Roles Table
  doc.setFillColor(15, 23, 42);
  doc.rect(12, y, 186, 7.2, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text('Rol', 15, y + 4.9);
  doc.text('Dominio', 64, y + 4.9);
  doc.text('Msgs', 112, y + 4.9, { align: 'right' });
  doc.text('Latencia', 136, y + 4.9, { align: 'right' });
  doc.text('Memorias', 160, y + 4.9, { align: 'right' });
  doc.text('Tareas (E/A)', 195, y + 4.9, { align: 'right' });
  y += 7.2;

  const roleRows = analysis.metrics.roleMetrics.slice(0, 7);
  roleRows.forEach((rm, idx) => {
    if (y > 274) return;
    if (idx % 2 === 0) {
      doc.setFillColor(248, 250, 252);
      doc.rect(12, y, 186, 6.8, 'F');
    }
    doc.setDrawColor(226, 232, 240);
    doc.line(12, y + 6.8, 198, y + 6.8);
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.4);
    doc.text(truncateText(rm.title, 26), 15, y + 4.6);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(71, 85, 105);
    doc.text(truncateText(rm.domain || 'General', 22), 64, y + 4.6);
    doc.text(String(rm.chatMessagesCount + rm.boardroomMessagesCount), 112, y + 4.6, {
      align: 'right',
    });
    doc.text(rm.avgLatencyMs ? `${rm.avgLatencyMs} ms` : 'N/D', 136, y + 4.6, {
      align: 'right',
    });
    doc.text(String(rm.memoriesCount), 160, y + 4.6, { align: 'right' });
    doc.text(`${rm.tasksDelivered}/${rm.tasksAssigned}`, 195, y + 4.6, { align: 'right' });
    y += 6.8;
  });

  // ==================== PAGE 3: LEARNING, AUTONOMY & CONCEPTS ====================
  doc.addPage();
  page += 1;
  drawHeaderFooter(doc, 'Aprendizaje, Autonomia y Contexto Semantico', page, logoData);

  y = 25;
  y = drawSectionHeading(doc, '4. Aprendizaje Continuo y Autonomia del Sistema', y);
  doc.addImage(learnImg, 'PNG', 12, y, 186, 72.3);
  y += 78;

  doc.setTextColor(51, 65, 85);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.6);
  y = writeWrapped(
    doc,
    `Explicacion del aprendizaje y autonomia: El indice compuesto de autonomia (${analysis.autonomy.overall}/100) integra seis dimensiones reales medidas sobre el estado actual de PiAgent: Retencion (${analysis.autonomy.retention}%), Autonomia de aprendizaje (${analysis.autonomy.autonomy}%), Cobertura de contexto (${analysis.autonomy.contextCoverage}%), Ejecucion en proyectos (${analysis.autonomy.execution}%), Rendimiento/latencia (${analysis.autonomy.performance}%) y Calidad del tono conversacional (${analysis.autonomy.sentimentQuality}%). Cuando un mismo patron se repite, el motor no duplica entradas: refuerza la memoria existente e incrementa su peso para futuras decisiones.`,
    12,
    y,
    186,
    4.5,
  );
  y += 5;

  // Mini Autonomy Status Boxes
  const safeCfg = sanitizeConfigForExport(input.config);
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(12, y, 186, 20, 2, 2, 'FD');
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.text('Politica de Autonomia Activa:', 16, y + 6);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(51, 65, 85);
  doc.setFontSize(7.8);
  doc.text(
    safePdfText(
      `Proveedor: ${safeCfg?.aiProvider || 'gemini'}  ·  Razonamiento: ${safeCfg?.reasoningMode || 'balanced'}  ·  Auto-aprendizaje: ${safeCfg?.autoLearnMode || 'selective'} (${safeCfg?.autoLearnMemory === false ? 'Pausado' : 'Activo'})`,
    ),
    16,
    y + 11.5,
  );
  doc.text(
    safePdfText(
      `Servidores MCP: ${safeCfg?.mcpServersCount ?? 0}  ·  Conectores Multimedia: ${safeCfg?.mediaConnectorsCount ?? 0}  ·  Modelos Locales: ${safeCfg?.discoveredLocalModelsCount ?? 0}  ·  Agente Web: ${safeCfg?.webAgentEnabled ? 'Si' : 'No'}`,
    ),
    16,
    y + 16.5,
  );
  y += 28;

  y = drawSectionHeading(doc, '5. Mapa Semantico de Conceptos y Clima del Contexto', y);
  doc.addImage(conceptsImg, 'PNG', 12, y, 186, 64);
  y += 70;

  doc.setTextColor(51, 65, 85);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.6);
  const top3Terms = analysis.topKeywords
    .slice(0, 3)
    .map((k) => `"${k.term}" (${k.count})`)
    .join(', ');
  y = writeWrapped(
    doc,
    `Interpretacion semantica: ${top3Terms ? `Los conceptos mas recurrentes en la base de conocimiento son ${top3Terms}. ` : 'Aun no hay terminos dominantes registrados. '}Esta frecuencia permite a PiAgent identificar los dominios de mayor interes del usuario y adaptar respuestas, propuestas y roles de forma proactiva. El perfil de sentimiento refleja el clima real de las conversaciones para ajustar el tono de asistencia.`,
    12,
    y,
    186,
    4.5,
  );

  // ==================== PAGE 4+: KNOWLEDGE BASE CATALOG ====================
  doc.addPage();
  page += 1;
  drawHeaderFooter(doc, 'Anexo: Base de Conocimiento Estructurada', page, logoData);

  y = 25;
  y = drawSectionHeading(doc, '6. Catalogo de la Base de Conocimiento Local', y);
  doc.setTextColor(71, 85, 105);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);

  const MAX_PDF_ITEMS = 120;
  const orderedMemories = [...input.memories].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if ((b.importance || 0) !== (a.importance || 0)) {
      return (b.importance || 0) - (a.importance || 0);
    }
    return b.lastUsedAt - a.lastUsedAt;
  });

  const shownMemories = orderedMemories.slice(0, MAX_PDF_ITEMS);
  y = writeWrapped(
    doc,
    `Mostrando ${shownMemories.length} de ${orderedMemories.length} registros ordenados por fijacion, prioridad y uso reciente.${orderedMemories.length > MAX_PDF_ITEMS ? ' Para consultar la base completa sin limite, utiliza el boton "Exportar JSON" en la vista de Memoria.' : ''}`,
    12,
    y,
    186,
    4.4,
  );
  y += 3;

  if (shownMemories.length === 0) {
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(12, y, 186, 18, 2, 2, 'F');
    doc.setTextColor(100, 116, 139);
    doc.setFontSize(8.5);
    doc.text('La base de conocimiento aun no contiene registros.', 105, y + 10.5, {
      align: 'center',
    });
  } else {
    for (let idx = 0; idx < shownMemories.length; idx += 1) {
      const m = shownMemories[idx];
      const wrapped = doc.splitTextToSize(safePdfText(m.content), 176) as string[];
      const boxH = 10 + wrapped.length * 3.9;

      if (y + boxH > 278) {
        doc.addPage();
        page += 1;
        drawHeaderFooter(doc, 'Anexo: Base de Conocimiento (cont.)', page, logoData);
        y = 24;
      }

      doc.setFillColor(idx % 2 === 0 ? 248 : 255, idx % 2 === 0 ? 250 : 255, idx % 2 === 0 ? 252 : 255);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(12, y, 186, boxH, 1.5, 1.5, 'FD');

      const metaLabel = `${m.pinned ? '[FIJADO] ' : ''}${CATEGORY_META[m.category]?.label || m.category} · ${m.origin === 'manual' ? 'Manual' : 'Auto-aprendido'} · Rol: ${m.sourceRole} · P${m.importance}/5 · ${Math.max(1, m.reinforcements || 1)}x · ${formatShortDate(m.createdAt)}`;
      doc.setTextColor(3, 105, 161);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.9);
      doc.text(truncateText(metaLabel, 115), 16, y + 4.8);

      doc.setTextColor(30, 41, 59);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.8);
      doc.text(wrapped, 16, y + 9.2);

      y += boxH + 2.2;
    }
  }

  const filename = `PiAgent-BITACORA-GRAFICA-DE-SISTEMA-v${PIAGENT_VERSION}-${formatDateFileStamp(now)}.pdf`;
  doc.save(filename);

  return {
    filename,
    pageCount: page,
    totalMemories: input.memories.length,
  };
}

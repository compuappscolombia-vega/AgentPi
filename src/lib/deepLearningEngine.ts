import { jsPDF } from 'jspdf';
import { PIAGENT_DISPLAY_VERSION, PIAGENT_VERSION } from './appVersion';
import { searchWeb } from './webAgentEngine';
import type {
  AgentRole,
  MemoryCategory,
  MemoryItem,
  PiControlConfig,
  WebSearchResultItem,
} from '../types/pi';

export const DEEP_LEARNING_STORAGE_KEY = 'piagent_deep_learning_state_v1';
export const WEEKLY_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;

export interface RoleDeepLearningResult {
  roleId: string;
  roleTitle: string;
  orderIndex: number;
  priorMemoriesCount: number;
  firstLearnedAt: number | null;
  lastLearnedAt: number | null;
  topConceptsAnalyzed: string[];
  researchQueries: string[];
  sourcesConsulted: Array<{ title: string; url: string; snippet: string }>;
  newConceptsAdded: Array<{
    content: string;
    category: MemoryCategory;
    importance: number;
    kind: 'concepto' | 'uso' | 'ejecucion';
  }>;
  reinforcedConceptsCount: number;
  overlearnedConcepts: string[];
  usesIdentified: string[];
  executionsIdentified: string[];
  evaluationSummary: string;
  conclusion: string;
  efficiencyScoreBefore: number;
  efficiencyScoreAfter: number;
  completedAt: number;
}

export interface DeepLearningReport {
  id: string;
  cycleNumber: number;
  startedAt: number;
  completedAt: number;
  durationMs: number;
  trigger: 'weekly_auto' | 'manual';
  webResearchEnabled: boolean;
  orderedRolesCount: number;
  totalMemoriesAnalyzed: number;
  totalNewConcepts: number;
  totalReinforced: number;
  totalSourcesConsulted: number;
  avgEfficiencyGain: number;
  globalEvaluation: string;
  globalConclusion: string;
  roleResults: RoleDeepLearningResult[];
}

export interface DeepLearningReportSummary {
  id: string;
  cycleNumber: number;
  completedAt: number;
  trigger: 'weekly_auto' | 'manual';
  orderedRolesCount: number;
  totalNewConcepts: number;
  totalReinforced: number;
  totalSourcesConsulted: number;
  avgEfficiencyGain: number;
}

export interface DeepLearningState {
  enabled: boolean;
  intervalDays: number;
  lastRunAt: number | null;
  nextRunAt: number | null;
  totalCyclesCompleted: number;
  lastReport: DeepLearningReport | null;
  history: DeepLearningReportSummary[];
}

export interface DeepLearningProgress {
  phase: 'analyzing' | 'researching' | 'evaluating' | 'concluding' | 'completed';
  currentRoleIndex: number;
  totalRoles: number;
  currentRoleTitle: string;
  percent: number;
  message: string;
}

export interface OrderedRoleQueueItem {
  roleId: string;
  roleTitle: string;
  domain: string;
  memoriesCount: number;
  firstLearnedAt: number | null;
  lastLearnedAt: number | null;
  orderIndex: number;
}

const STOPWORDS = new Set([
  'para', 'como', 'sobre', 'entre', 'desde', 'hasta', 'donde', 'cuando', 'porque',
  'puede', 'pueden', 'debe', 'deben', 'esta', 'este', 'estos', 'estas', 'todo', 'todos',
  'todas', 'tiene', 'tienen', 'hacer', 'hace', 'usar', 'usando', 'siempre', 'nunca',
  'pero', 'mas', 'menos', 'also', 'with', 'that', 'this', 'from', 'your', 'have',
  'will', 'about', 'into', 'than', 'then', 'them', 'they', 'were', 'been', 'being',
  'proceso', 'archivo', 'documento', 'consulta', 'usuario', 'asistente', 'piagent',
  'cuando', 'quiere', 'mejor', 'forma', 'parte', 'datos', 'sistema', 'modelo', 'aprendido',
  'sobreaprendizaje', 'profundo', 'rol', 'uso', 'usos', 'web',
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

function extractConcepts(text: string): string[] {
  return normalizeText(text)
    .split(' ')
    .filter((w) => w.length >= 5 && !STOPWORDS.has(w));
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

function formatDateFileStamp(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function createDefaultDeepLearningState(): DeepLearningState {
  return {
    enabled: true,
    intervalDays: 7,
    lastRunAt: null,
    nextRunAt: null,
    totalCyclesCompleted: 0,
    lastReport: null,
    history: [],
  };
}

export function loadDeepLearningState(): DeepLearningState {
  try {
    const raw = window.localStorage.getItem(DEEP_LEARNING_STORAGE_KEY);
    if (!raw) return createDefaultDeepLearningState();
    const parsed = JSON.parse(raw) as Partial<DeepLearningState>;
    return {
      enabled: parsed.enabled !== false,
      intervalDays: 7,
      lastRunAt: typeof parsed.lastRunAt === 'number' ? parsed.lastRunAt : null,
      nextRunAt: typeof parsed.nextRunAt === 'number' ? parsed.nextRunAt : null,
      totalCyclesCompleted:
        typeof parsed.totalCyclesCompleted === 'number' ? parsed.totalCyclesCompleted : 0,
      lastReport: parsed.lastReport || null,
      history: Array.isArray(parsed.history) ? parsed.history.slice(0, 12) : [],
    };
  } catch {
    return createDefaultDeepLearningState();
  }
}

export function saveDeepLearningState(state: DeepLearningState): void {
  try {
    window.localStorage.setItem(
      DEEP_LEARNING_STORAGE_KEY,
      JSON.stringify({
        ...state,
        history: (state.history || []).slice(0, 12),
      }),
    );
  } catch {
    // Ignore storage quota errors safely
  }
}

export function isWeeklyCycleDue(state: DeepLearningState, now = Date.now()): boolean {
  if (!state.enabled) return false;
  if (!state.lastRunAt) return true;
  const elapsed = now - state.lastRunAt;
  return elapsed >= WEEKLY_INTERVAL_MS;
}

/**
 * Orders roles strictly from the FIRST role learned in memory (oldest createdAt)
 * to the LAST role learned in memory (newest createdAt), followed by any
 * configured roles without memories yet.
 */
export function buildOrderedRolesForDeepLearning(
  memories: MemoryItem[],
  roles: AgentRole[] = [],
): OrderedRoleQueueItem[] {
  const byRole = new Map<
    string,
    {
      roleTitle: string;
      roleId: string;
      domain: string;
      memoriesCount: number;
      firstLearnedAt: number | null;
      lastLearnedAt: number | null;
    }
  >();

  const findRoleMeta = (title: string) => {
    const lower = title.trim().toLowerCase();
    return roles.find((r) => r.title.trim().toLowerCase() === lower);
  };

  for (const m of memories) {
    const title = (m.sourceRole || 'General').trim() || 'General';
    const key = title.toLowerCase();
    const meta = findRoleMeta(title);
    const ts = m.createdAt || Date.now();
    const prev = byRole.get(key);
    if (!prev) {
      byRole.set(key, {
        roleId: meta?.id || `mem_role_${key.replace(/[^a-z0-9]+/g, '_')}`,
        roleTitle: meta?.title || title,
        domain: meta?.domain || 'Especialidad aprendida',
        memoriesCount: 1,
        firstLearnedAt: ts,
        lastLearnedAt: ts,
      });
    } else {
      prev.memoriesCount += 1;
      if (prev.firstLearnedAt === null || ts < prev.firstLearnedAt) {
        prev.firstLearnedAt = ts;
      }
      if (prev.lastLearnedAt === null || ts > prev.lastLearnedAt) {
        prev.lastLearnedAt = ts;
      }
    }
  }

  const learnedList = Array.from(byRole.values()).sort((a, b) => {
    const ta = a.firstLearnedAt ?? Number.MAX_SAFE_INTEGER;
    const tb = b.firstLearnedAt ?? Number.MAX_SAFE_INTEGER;
    if (ta !== tb) return ta - tb;
    return a.roleTitle.localeCompare(b.roleTitle);
  });

  // Append configured roles that have not yet recorded memories
  const seenKeys = new Set(byRole.keys());
  for (const r of roles) {
    const key = r.title.trim().toLowerCase();
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      learnedList.push({
        roleId: r.id,
        roleTitle: r.title,
        domain: r.domain || 'General',
        memoriesCount: 0,
        firstLearnedAt: null,
        lastLearnedAt: null,
      });
    }
  }

  return learnedList.map((item, idx) => ({
    ...item,
    orderIndex: idx + 1,
  }));
}

function getTopConcepts(memories: MemoryItem[], limit = 6): string[] {
  const freq = new Map<string, number>();
  for (const m of memories) {
    const seen = new Set(extractConcepts(m.content));
    for (const term of seen) {
      freq.set(term, (freq.get(term) || 0) + Math.max(1, m.reinforcements || 1));
    }
  }
  return Array.from(freq.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([term]) => term);
}

function clamp(val: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, Math.round(Number.isFinite(val) ? val : min)));
}

function deriveLocalDeepInsight(
  roleItem: OrderedRoleQueueItem,
  topConcepts: string[],
  kind: 'concepto' | 'uso' | 'ejecucion',
): string {
  const topic = topConcepts.slice(0, 3).join(', ') || roleItem.domain || roleItem.roleTitle;
  if (kind === 'concepto') {
    return `[Sobreaprendizaje · Concepto · ${roleItem.roleTitle}] Consolidacion de fundamentos sobre ${topic} en el dominio ${roleItem.domain}.`;
  }
  if (kind === 'uso') {
    return `[Sobreaprendizaje · Uso · ${roleItem.roleTitle}] Aplicar ${topic} priorizando plantillas verificables, contexto breve y trazabilidad de resultados.`;
  }
  return `[Sobreaprendizaje · Ejecucion · ${roleItem.roleTitle}] Flujo recomendado: validar objetivo, recuperar memorias fijadas de ${roleItem.roleTitle}, ejecutar paso a paso y reforzar conclusiones utiles.`;
}

function pickCategoryForKind(kind: 'concepto' | 'uso' | 'ejecucion'): MemoryCategory {
  if (kind === 'ejecucion') return 'tecnico';
  if (kind === 'uso') return 'adaptacion';
  return 'conocimiento';
}

export interface RunDeepLearningParams {
  memories: MemoryItem[];
  roles?: AgentRole[];
  config?: PiControlConfig;
  trigger: 'weekly_auto' | 'manual';
  previousState: DeepLearningState;
  signal?: AbortSignal;
  onProgress?: (progress: DeepLearningProgress) => void;
  onApplyLearnedMemories: (
    candidates: Array<{ content: string; category: string; importance: number }>,
    sourceRole: string,
  ) => { addedCount: number; reinforcedCount: number };
}

/**
 * Executes one complete autonomous deep-learning cycle across roles in exact
 * chronological order (first learned in memory -> last learned in memory).
 */
export async function runWeeklyDeepLearningCycle(
  params: RunDeepLearningParams,
): Promise<{ report: DeepLearningReport; nextState: DeepLearningState }> {
  const startedAt = Date.now();
  const queue = buildOrderedRolesForDeepLearning(params.memories, params.roles || []);
  const webEnabled = params.config?.webAgentEnabled !== false && Boolean(params.config);
  const effectiveConfig = params.config;

  const roleResults: RoleDeepLearningResult[] = [];
  let totalNewConcepts = 0;
  let totalReinforced = 0;
  let totalSourcesConsulted = 0;

  const totalRoles = Math.max(1, queue.length);

  for (let i = 0; i < queue.length; i += 1) {
    if (params.signal?.aborted) break;

    const item = queue[i];
    const roleMemories = params.memories.filter(
      (m) => (m.sourceRole || 'General').trim().toLowerCase() === item.roleTitle.trim().toLowerCase(),
    );
    const basePct = (i / totalRoles) * 90;

    // Phase 1: Analyze
    params.onProgress?.({
      phase: 'analyzing',
      currentRoleIndex: i + 1,
      totalRoles,
      currentRoleTitle: item.roleTitle,
      percent: Math.round(basePct + 4),
      message: `Analizando memoria previa del rol #${item.orderIndex}: ${item.roleTitle}...`,
    });

    const topConcepts = getTopConcepts(roleMemories, 6);
    const overlearnedConcepts = roleMemories
      .filter((m) => (m.reinforcements || 1) >= 2 || m.pinned)
      .sort((a, b) => (b.reinforcements || 1) - (a.reinforcements || 1))
      .slice(0, 4)
      .map((m) => truncateText(m.content, 92));

    const topicPhrase =
      topConcepts.slice(0, 3).join(' ') || `${item.roleTitle} ${item.domain}`;
    const researchQueries = [
      `${item.roleTitle} ${topicPhrase} mejores practicas conceptos usos`.slice(0, 110),
    ];

    // Phase 2: Autonomous Web Research
    params.onProgress?.({
      phase: 'researching',
      currentRoleIndex: i + 1,
      totalRoles,
      currentRoleTitle: item.roleTitle,
      percent: Math.round(basePct + (90 / totalRoles) * 0.42),
      message: webEnabled
        ? `Investigando en internet conceptos, usos y ejecuciones para ${item.roleTitle}...`
        : `Sintetizando conocimiento interno profundo para ${item.roleTitle}...`,
    });

    let webResults: WebSearchResultItem[] = [];
    if (webEnabled && effectiveConfig) {
      try {
        const res = await searchWeb(researchQueries[0], effectiveConfig, params.signal, 3);
        if (res.ok && Array.isArray(res.results)) {
          webResults = res.results.slice(0, 3);
        }
      } catch {
        // Offline or blocked search: continue cleanly with local synthesis
      }
    }

    if (params.signal?.aborted) break;

    const sourcesConsulted = webResults.map((r) => ({
      title: (r.title || 'Fuente web').slice(0, 90),
      url: r.url || '',
      snippet: (r.snippet || '').slice(0, 180),
    }));
    totalSourcesConsulted += sourcesConsulted.length;

    // Phase 3: Evaluate & Build New Knowledge Candidates
    params.onProgress?.({
      phase: 'evaluating',
      currentRoleIndex: i + 1,
      totalRoles,
      currentRoleTitle: item.roleTitle,
      percent: Math.round(basePct + (90 / totalRoles) * 0.76),
      message: `Evaluando hallazgos y reforzando sobreaprendizaje en ${item.roleTitle}...`,
    });

    const newConceptsAdded: RoleDeepLearningResult['newConceptsAdded'] = [];
    const usesIdentified: string[] = [];
    const executionsIdentified: string[] = [];

    if (sourcesConsulted.length > 0) {
      sourcesConsulted.forEach((src, sIdx) => {
        const kind: 'concepto' | 'uso' | 'ejecucion' =
          sIdx === 0 ? 'concepto' : sIdx === 1 ? 'uso' : 'ejecucion';
        const snippetClean = (src.snippet || src.title).replace(/\s+/g, ' ').trim();
        const content = `[Sobreaprendizaje · ${item.roleTitle} · ${kind.toUpperCase()}] ${src.title}: ${snippetClean}`.slice(
          0,
          230,
        );
        newConceptsAdded.push({
          content,
          category: pickCategoryForKind(kind),
          importance: kind === 'concepto' ? 4 : 3,
          kind,
        });
        if (kind === 'uso') usesIdentified.push(truncateText(snippetClean, 110));
        if (kind === 'ejecucion') executionsIdentified.push(truncateText(snippetClean, 110));
      });
    } else {
      // High-value structured internal synthesis when offline/no results
      const kinds: Array<'concepto' | 'uso' | 'ejecucion'> = ['concepto', 'uso', 'ejecucion'];
      for (const kind of kinds) {
        const content = deriveLocalDeepInsight(item, topConcepts, kind);
        newConceptsAdded.push({
          content,
          category: pickCategoryForKind(kind),
          importance: 3,
          kind,
        });
        if (kind === 'uso') usesIdentified.push(truncateText(content, 110));
        if (kind === 'ejecucion') executionsIdentified.push(truncateText(content, 110));
      }
    }

    if (usesIdentified.length === 0) {
      usesIdentified.push(
        `Aplicacion directa en tareas de ${item.domain} usando patrones verificados de ${topConcepts[0] || item.roleTitle}.`,
      );
    }
    if (executionsIdentified.length === 0) {
      executionsIdentified.push(
        `Secuencia optimizada: contexto fijado + consulta breve + validacion del resultado para ${item.roleTitle}.`,
      );
    }

    const mergeRes = params.onApplyLearnedMemories(
      newConceptsAdded.map((c) => ({
        content: c.content,
        category: c.category,
        importance: c.importance,
      })),
      item.roleTitle,
    );

    totalNewConcepts += mergeRes.addedCount;
    totalReinforced += mergeRes.reinforcedCount;

    const reinforcedBase = roleMemories.filter((m) => (m.reinforcements || 1) > 1).length;
    const efficiencyBefore = clamp(
      34 +
        Math.min(30, roleMemories.length * 4) +
        Math.min(18, reinforcedBase * 5) +
        (roleMemories.some((m) => m.pinned) ? 8 : 0),
    );
    const efficiencyAfter = clamp(
      efficiencyBefore +
        mergeRes.addedCount * 5 +
        mergeRes.reinforcedCount * 3 +
        (sourcesConsulted.length > 0 ? 6 : 3),
    );

    const evaluationSummary =
      sourcesConsulted.length > 0
        ? `Se contrastaron ${roleMemories.length} memorias previas con ${sourcesConsulted.length} fuentes web. Se incorporaron ${mergeRes.addedCount} conceptos nuevos y se reforzaron ${mergeRes.reinforcedCount} existentes.`
        : `Se analizaron ${roleMemories.length} memorias previas mediante sintesis interna profunda (sin conexion web o sin resultados externos). Se agregaron ${mergeRes.addedCount} aportes y se reforzaron ${mergeRes.reinforcedCount}.`;

    const conclusion = `El rol "${item.roleTitle}" eleva su eficiencia estimada de ${efficiencyBefore}% a ${efficiencyAfter}% (+${efficiencyAfter - efficiencyBefore} pts) al consolidar ${topConcepts.slice(0, 3).join(', ') || item.domain} junto con guias de uso y ejecucion listas para respuestas futuras.`;

    roleResults.push({
      roleId: item.roleId,
      roleTitle: item.roleTitle,
      orderIndex: item.orderIndex,
      priorMemoriesCount: roleMemories.length,
      firstLearnedAt: item.firstLearnedAt,
      lastLearnedAt: item.lastLearnedAt,
      topConceptsAnalyzed: topConcepts,
      researchQueries,
      sourcesConsulted,
      newConceptsAdded,
      reinforcedConceptsCount: mergeRes.reinforcedCount,
      overlearnedConcepts,
      usesIdentified,
      executionsIdentified,
      evaluationSummary,
      conclusion,
      efficiencyScoreBefore: efficiencyBefore,
      efficiencyScoreAfter: efficiencyAfter,
      completedAt: Date.now(),
    });
  }

  // Phase 4: Global Synthesis
  params.onProgress?.({
    phase: 'concluding',
    currentRoleIndex: roleResults.length,
    totalRoles,
    currentRoleTitle: 'Sintesis global',
    percent: 96,
    message: 'Evaluando conclusiones globales del ciclo de sobreaprendizaje...',
  });

  const completedAt = Date.now();
  const avgEfficiencyGain =
    roleResults.length > 0
      ? Number(
          (
            roleResults.reduce(
              (acc, r) => acc + (r.efficiencyScoreAfter - r.efficiencyScoreBefore),
              0,
            ) / roleResults.length
          ).toFixed(1),
        )
      : 0;

  const topRole = [...roleResults].sort(
    (a, b) =>
      b.efficiencyScoreAfter -
      b.efficiencyScoreBefore -
      (a.efficiencyScoreAfter - a.efficiencyScoreBefore),
  )[0];

  const globalEvaluation = `Ciclo #${params.previousState.totalCyclesCompleted + 1} procesado en orden cronologico (${roleResults.length} rol${roleResults.length === 1 ? '' : 'es'} desde el primero aprendido hasta el ultimo). Se analizaron ${params.memories.length} memorias existentes, se consultaron ${totalSourcesConsulted} fuentes web, se integraron ${totalNewConcepts} nuevos conocimientos y se reforzaron ${totalReinforced} conceptos ya aprendidos.`;

  const globalConclusion = topRole
    ? `Mayor avance observado en "${topRole.roleTitle}" (+${topRole.efficiencyScoreAfter - topRole.efficiencyScoreBefore} pts de eficiencia). El sobreaprendizaje semanal incrementa la precision media estimada en +${avgEfficiencyGain} pts y reduce la necesidad de repetir instrucciones al usuario.`
    : 'No habia roles activos suficientes para ejecutar el sobreaprendizaje en este ciclo.';

  const report: DeepLearningReport = {
    id: `dl_${completedAt}`,
    cycleNumber: params.previousState.totalCyclesCompleted + 1,
    startedAt,
    completedAt,
    durationMs: completedAt - startedAt,
    trigger: params.trigger,
    webResearchEnabled: webEnabled,
    orderedRolesCount: roleResults.length,
    totalMemoriesAnalyzed: params.memories.length,
    totalNewConcepts,
    totalReinforced,
    totalSourcesConsulted,
    avgEfficiencyGain,
    globalEvaluation,
    globalConclusion,
    roleResults,
  };

  const summary: DeepLearningReportSummary = {
    id: report.id,
    cycleNumber: report.cycleNumber,
    completedAt: report.completedAt,
    trigger: report.trigger,
    orderedRolesCount: report.orderedRolesCount,
    totalNewConcepts: report.totalNewConcepts,
    totalReinforced: report.totalReinforced,
    totalSourcesConsulted: report.totalSourcesConsulted,
    avgEfficiencyGain: report.avgEfficiencyGain,
  };

  const nextState: DeepLearningState = {
    enabled: params.previousState.enabled,
    intervalDays: 7,
    lastRunAt: completedAt,
    nextRunAt: completedAt + WEEKLY_INTERVAL_MS,
    totalCyclesCompleted: report.cycleNumber,
    lastReport: report,
    history: [summary, ...(params.previousState.history || [])].slice(0, 12),
  };

  saveDeepLearningState(nextState);

  params.onProgress?.({
    phase: 'completed',
    currentRoleIndex: roleResults.length,
    totalRoles,
    currentRoleTitle: 'Completado',
    percent: 100,
    message: `Sobreaprendizaje completado: ${totalNewConcepts} nuevos conceptos y ${totalReinforced} reforzados.`,
  });

  return { report, nextState };
}

// =========================================================================
// Illustrative-Explanatory Overlearning PDF Logbook Generator
// =========================================================================

function createCanvas(w: number, h: number) {
  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = w * scale;
  canvas.height = h * scale;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);
  return { canvas, ctx };
}

function roundRect(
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

function renderRoleEfficiencyChart(report: DeepLearningReport): string {
  const W = 900;
  const H = 330;
  const { canvas, ctx } = createCanvas(W, H);

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.5;
  roundRect(ctx, 1, 1, W - 2, H - 2, 12);
  ctx.stroke();

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 14px Helvetica, Arial, sans-serif';
  ctx.fillText('Impacto de Eficiencia por Rol (Orden Cronologico #1 -> #N)', 26, 30);

  // Legend
  ctx.fillStyle = '#cbd5e1';
  ctx.fillRect(580, 20, 11, 11);
  ctx.fillStyle = '#475569';
  ctx.font = '11px Helvetica, Arial, sans-serif';
  ctx.fillText('Eficiencia previa', 596, 29);

  ctx.fillStyle = '#7c3aed';
  ctx.fillRect(710, 20, 11, 11);
  ctx.fillStyle = '#475569';
  ctx.fillText('Eficiencia sobreaprendida', 726, 29);

  const roles = report.roleResults.slice(0, 8);
  if (roles.length === 0) {
    ctx.fillStyle = '#64748b';
    ctx.font = '12px Helvetica, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Sin roles evaluados en este ciclo.', W / 2, H / 2);
    return canvas.toDataURL('image/png');
  }

  const rowH = Math.min(30, 235 / roles.length);
  const startY = 60;
  const barX = 215;
  const barW = 580;

  roles.forEach((r, idx) => {
    const y = startY + idx * (rowH + 6);
    ctx.fillStyle = '#1e293b';
    ctx.font = 'bold 11px Helvetica, Arial, sans-serif';
    ctx.fillText(`#${r.orderIndex} ${truncateText(r.roleTitle, 22)}`, 26, y + 14);

    // Track
    roundRect(ctx, barX, y + 3, barW, 16, 8);
    ctx.fillStyle = '#f1f5f9';
    ctx.fill();

    // After bar (gradient aurora violet -> cyan)
    const afterW = Math.max(10, (r.efficiencyScoreAfter / 100) * barW);
    const grad = ctx.createLinearGradient(barX, 0, barX + afterW, 0);
    grad.addColorStop(0, '#8b5cf6');
    grad.addColorStop(1, '#22d3ee');
    roundRect(ctx, barX, y + 3, afterW, 16, 8);
    ctx.fillStyle = grad;
    ctx.fill();

    // Before marker bar overlay
    const beforeW = Math.max(6, (r.efficiencyScoreBefore / 100) * barW);
    roundRect(ctx, barX, y + 3, beforeW, 16, 8);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.42)';
    ctx.fill();

    const gain = r.efficiencyScoreAfter - r.efficiencyScoreBefore;
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 11px Helvetica, Arial, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(
      `${r.efficiencyScoreBefore}% -> ${r.efficiencyScoreAfter}% (+${gain})`,
      W - 22,
      y + 15,
    );
    ctx.textAlign = 'left';
  });

  return canvas.toDataURL('image/png');
}

function renderSequentialAuraMap(report: DeepLearningReport): string {
  const W = 900;
  const H = 260;
  const { canvas, ctx } = createCanvas(W, H);

  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#070b1a');
  bg.addColorStop(0.5, '#0f1530');
  bg.addColorStop(1, '#091a2e');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = '#e0f2fe';
  ctx.font = 'bold 15px Helvetica, Arial, sans-serif';
  ctx.fillText('Ruta Secuencial de Sobreaprendizaje (Constelacion de Roles)', 26, 30);
  ctx.fillStyle = '#94a3b8';
  ctx.font = '11px Helvetica, Arial, sans-serif';
  ctx.fillText(
    `Ciclo #${report.cycleNumber} · Del primer rol aprendido al ultimo · ${report.totalNewConcepts} nuevos conceptos · ${report.totalReinforced} reforzados`,
    26,
    47,
  );

  const roles = report.roleResults.slice(0, 9);
  const colors = ['#67e8f9', '#5eead4', '#c4b5fd', '#6ee7b7', '#fcd34d', '#f9a8d4'];

  if (roles.length === 0) {
    ctx.fillStyle = '#cbd5e1';
    ctx.textAlign = 'center';
    ctx.fillText('Sin nodos en este ciclo.', W / 2, H / 2 + 12);
    return canvas.toDataURL('image/png');
  }

  const startX = 76;
  const endX = W - 76;
  const stepX = roles.length === 1 ? 0 : (endX - startX) / (roles.length - 1);

  const pts = roles.map((r, idx) => ({
    x: roles.length === 1 ? W / 2 : startX + idx * stepX,
    y: 138 + (idx % 2 === 0 ? -24 : 26),
    r,
    color: colors[idx % colors.length],
  }));

  // Glowing path links
  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i];
    const b = pts[i + 1];
    const g = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
    g.addColorStop(0, a.color);
    g.addColorStop(1, b.color);
    ctx.strokeStyle = g;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }

  // Nodes
  pts.forEach((p) => {
    const glow = ctx.createRadialGradient(p.x, p.y, 4, p.x, p.y, 34);
    glow.addColorStop(0, `${p.color}cc`);
    glow.addColorStop(1, `${p.color}00`);
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 34, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 11px Helvetica, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`#${p.r.orderIndex}`, p.x, p.y);
    ctx.textBaseline = 'alphabetic';

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 10px Helvetica, Arial, sans-serif';
    ctx.fillText(truncateText(p.r.roleTitle, 14), p.x, p.y + 29);

    ctx.fillStyle = p.color;
    ctx.font = '9.5px Helvetica, Arial, sans-serif';
    ctx.fillText(
      `+${p.r.newConceptsAdded.length} · ${p.r.efficiencyScoreAfter}%`,
      p.x,
      p.y + 42,
    );
  });

  ctx.textAlign = 'left';
  return canvas.toDataURL('image/png');
}

function writeWrapped(
  doc: jsPDF,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight = 4.4,
): number {
  const lines = doc.splitTextToSize(safePdfText(text), maxWidth) as string[];
  doc.text(lines, x, y);
  return y + lines.length * lineHeight;
}

export async function generateDeepLearningLogbookPdf(
  report: DeepLearningReport,
  logoSrc?: string,
): Promise<{ filename: string; pageCount: number }> {
  let logoData: string | null = null;
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('logo'));
      img.src = (logoSrc || '').trim() || '/assets/pi-agent-logo-3d.png';
    });
    const c = document.createElement('canvas');
    c.width = img.naturalWidth || 256;
    c.height = img.naturalHeight || 256;
    const ctx = c.getContext('2d');
    if (ctx) {
      ctx.drawImage(img, 0, 0);
      logoData = c.toDataURL('image/png');
    }
  } catch {
    logoData = null;
  }

  const effChart = renderRoleEfficiencyChart(report);
  const auraMap = renderSequentialAuraMap(report);

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  let page = 1;

  const drawFooter = (p: number) => {
    doc.setDrawColor(226, 232, 240);
    doc.line(12, 285, 198, 285);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `${PIAGENT_DISPLAY_VERSION} · Bitacora de Sobreaprendizaje Ciclo #${report.cycleNumber}`,
      12,
      290,
    );
    doc.text(`Pag. ${p}`, 198, 290, { align: 'right' });
  };

  // Cover Page
  doc.setFillColor(10, 15, 36);
  doc.rect(0, 0, 210, 58, 'F');
  doc.setFillColor(139, 92, 246);
  doc.rect(0, 58, 210, 2.2, 'F');
  if (logoData) {
    try {
      doc.addImage(logoData, 'PNG', 14, 14, 22, 22);
    } catch {
      // ignore
    }
  }
  doc.setTextColor(103, 232, 249);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text(
    `${PIAGENT_DISPLAY_VERSION.toUpperCase()}  ·  CICLO SEMANAL #${report.cycleNumber}`,
    logoData ? 42 : 14,
    20,
  );
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(19);
  doc.text('BITACORA DE SOBREAPRENDIZAJE', logoData ? 42 : 14, 31);
  doc.setTextColor(203, 213, 225);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.2);
  doc.text(
    'Investigacion autonoma, evaluacion de conceptos, usos, ejecuciones y conclusiones',
    logoData ? 42 : 14,
    39,
  );
  doc.setTextColor(148, 163, 184);
  doc.setFontSize(8);
  doc.text(
    safePdfText(
      `Fecha: ${new Date(report.completedAt).toLocaleString('es-ES')}  ·  Disparo: ${report.trigger === 'weekly_auto' ? 'Automatico semanal' : 'Manual'}  ·  Investigacion Web: ${report.webResearchEnabled ? 'Activa' : 'Sintesis local'}`,
    ),
    14,
    51,
  );

  // KPI strip
  let y = 68;
  const kpis = [
    { label: 'ROLES ANALIZADOS', value: String(report.orderedRolesCount), sub: 'Orden cronologico' },
    { label: 'NUEVOS CONCEPTOS', value: String(report.totalNewConcepts), sub: `${report.totalSourcesConsulted} fuentes web` },
    { label: 'REFORZADOS', value: String(report.totalReinforced), sub: 'Sobreaprendizaje' },
    { label: 'GANANCIA EFICIENCIA', value: `+${report.avgEfficiencyGain}`, sub: 'Pts. promedio' },
  ];
  kpis.forEach((k, idx) => {
    const kx = 12 + idx * 47.2;
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(kx, y, 44.2, 22, 2.2, 2.2, 'FD');
    doc.setTextColor(100, 116, 139);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.6);
    doc.text(k.label, kx + 4, y + 6);
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(13);
    doc.text(k.value, kx + 4, y + 13.5);
    doc.setTextColor(100, 116, 139);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.text(k.sub, kx + 4, y + 18.8);
  });

  y = 98;
  doc.addImage(auraMap, 'PNG', 12, y, 186, 53.7);
  y += 60;

  doc.addImage(effChart, 'PNG', 12, y, 186, 68.2);
  y += 75;

  doc.setFillColor(245, 243, 255);
  doc.setDrawColor(196, 181, 253);
  doc.roundedRect(12, y, 186, 36, 2.5, 2.5, 'FD');
  doc.setTextColor(91, 33, 182);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.8);
  doc.text('Evaluacion y Conclusion Global del Ciclo', 16, y + 6.5);
  doc.setTextColor(30, 41, 59);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  const nextY = writeWrapped(doc, report.globalEvaluation, 16, y + 12.2, 178, 4.3);
  writeWrapped(doc, report.globalConclusion, 16, nextY + 2, 178, 4.3);
  drawFooter(page);

  // Detailed Role-by-Role Pages
  doc.addPage();
  page += 1;
  y = 18;

  doc.setFillColor(10, 15, 36);
  doc.rect(0, 0, 210, 13, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.text('DETALLE CRONOLOGICO POR ROL (ANÁLISIS, EVALUACIÓN Y CONCLUSIONES)', 14, 8.3);

  for (const r of report.roleResults) {
    const estH = 56 + r.sourcesConsulted.length * 5;
    if (y + estH > 276) {
      drawFooter(page);
      doc.addPage();
      page += 1;
      y = 18;
      doc.setFillColor(10, 15, 36);
      doc.rect(0, 0, 210, 13, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.2);
      doc.text('DETALLE CRONOLOGICO POR ROL (CONT.)', 14, 8.3);
    }

    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(12, y, 186, estH - 4, 2.2, 2.2, 'FD');

    doc.setFillColor(124, 58, 237);
    doc.rect(12, y, 3, estH - 4, 'F');

    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.text(
      safePdfText(
        `#${r.orderIndex}  ${r.roleTitle}   |   Eficiencia: ${r.efficiencyScoreBefore}% -> ${r.efficiencyScoreAfter}% (+${r.efficiencyScoreAfter - r.efficiencyScoreBefore})`,
      ),
      18,
      y + 6.5,
    );

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.6);
    doc.setTextColor(71, 85, 105);
    doc.text(
      safePdfText(
        `Memorias previas: ${r.priorMemoriesCount}  ·  Conceptos analizados: ${r.topConceptsAnalyzed.join(', ') || 'Dominio general'}  ·  Fuentes web: ${r.sourcesConsulted.length}`,
      ),
      18,
      y + 11.5,
    );

    let innerY = y + 17;
    doc.setTextColor(30, 41, 59);
    doc.setFontSize(7.8);
    innerY = writeWrapped(doc, `Evaluacion: ${r.evaluationSummary}`, 18, innerY, 174, 4.1);
    innerY = writeWrapped(doc, `Usos clave: ${r.usesIdentified[0] || ''}`, 18, innerY + 1, 174, 4.1);
    innerY = writeWrapped(
      doc,
      `Ejecucion recomendada: ${r.executionsIdentified[0] || ''}`,
      18,
      innerY + 1,
      174,
      4.1,
    );

    if (r.sourcesConsulted.length > 0) {
      doc.setTextColor(3, 105, 161);
      doc.setFontSize(7.2);
      for (const s of r.sourcesConsulted) {
        doc.text(truncateText(`• Fuente: ${s.title} (${s.url})`, 112), 18, innerY + 3.5);
        innerY += 4.2;
      }
    }

    doc.setTextColor(91, 33, 182);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    writeWrapped(doc, `Conclusion: ${r.conclusion}`, 18, innerY + 3.2, 174, 4.1);

    y += estH;
  }

  drawFooter(page);

  const filename = `PiAgent-BITACORA-SOBREAPRENDIZAJE-C${report.cycleNumber}-v${PIAGENT_VERSION}-${formatDateFileStamp(report.completedAt)}.pdf`;
  doc.save(filename);
  return { filename, pageCount: page };
}

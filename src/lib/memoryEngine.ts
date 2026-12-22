import type { MemoryCategory, MemoryItem } from '../types/pi';

const STOPWORDS = new Set([
  'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'de', 'del', 'en', 'y', 'o', 'a', 'que',
  'es', 'por', 'para', 'con', 'se', 'su', 'al', 'lo', 'como', 'mas', 'pero', 'si', 'no', 'me',
  'mi', 'tu', 'te', 'le', 'nos', 'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are',
  'was', 'were', 'you', 'your', 'have', 'has', 'had', 'not', 'but', 'what', 'when', 'where',
  'how', 'who', 'can', 'could', 'would', 'should', 'will', 'about', 'into', 'than',
]);

function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(text: string): string[] {
  return normalizeText(text)
    .split(' ')
    .filter((token) => token.length > 2 && !STOPWORDS.has(token));
}

export function retrieveRelevantMemories(
  query: string,
  memories: MemoryItem[],
  maxCount: number,
  activeRoleTitle?: string,
): MemoryItem[] {
  if (maxCount <= 0 || memories.length === 0) return [];

  const queryTokens = new Set(tokenize(query));
  const roleTokens = activeRoleTitle ? new Set(tokenize(activeRoleTitle)) : new Set<string>();
  const now = Date.now();

  const scored = memories.map((mem) => {
    const memTokens = tokenize(mem.content);
    let overlap = 0;
    for (const token of memTokens) {
      if (queryTokens.has(token)) overlap += 2.2;
      if (roleTokens.has(token)) overlap += 0.8;
    }

    const ageDays = Math.max(0, (now - mem.lastUsedAt) / (1000 * 60 * 60 * 24));
    const recencyBoost = 1 / (1 + ageDays * 0.08);
    const importanceBoost = mem.importance * 0.6;
    const reinforcementBoost = Math.min(3, (mem.reinforcements || 1) * 0.45);
    const pinnedBoost = mem.pinned ? 5 : 0;
    const roleMatchBoost =
      activeRoleTitle && mem.sourceRole.toLowerCase() === activeRoleTitle.toLowerCase() ? 0.9 : 0;

    const score =
      overlap + recencyBoost + importanceBoost + reinforcementBoost + pinnedBoost + roleMatchBoost;
    return { mem, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, maxCount).map((entry) => entry.mem);
}

export interface MergeMemoryResult {
  nextMemories: MemoryItem[];
  addedCount: number;
  reinforcedCount: number;
}

export function mergeLearnedMemories(
  existing: MemoryItem[],
  candidates: Array<{ content: string; category: string; importance: number }>,
  sourceRole: string,
  origin: 'auto' | 'manual' = 'auto',
): MergeMemoryResult {
  const validCategories: Set<MemoryCategory> = new Set([
    'preferencias',
    'conocimiento',
    'proyectos',
    'adaptacion',
    'tecnico',
  ]);

  const now = Date.now();
  const working = existing.map((m) => ({ ...m }));
  let addedCount = 0;
  let reinforcedCount = 0;

  for (const cand of candidates) {
    const cleanContent = cand.content.trim();
    if (!cleanContent || cleanContent.length < 6) continue;
    const norm = normalizeText(cleanContent);

    const matchIndex = working.findIndex((ex) => {
      const exNorm = normalizeText(ex.content);
      return exNorm === norm || exNorm.includes(norm) || norm.includes(exNorm);
    });

    if (matchIndex >= 0) {
      const prev = working[matchIndex];
      working[matchIndex] = {
        ...prev,
        reinforcements: (prev.reinforcements || 1) + 1,
        importance: Math.min(5, Math.max(prev.importance, Math.round(cand.importance || 3))),
        lastUsedAt: now,
      };
      reinforcedCount += 1;
      continue;
    }

    const rawCat = cand.category?.toLowerCase().trim() as MemoryCategory;
    const category: MemoryCategory = validCategories.has(rawCat) ? rawCat : 'conocimiento';

    working.unshift({
      id: `mem_${now}_${Math.random().toString(36).slice(2, 7)}`,
      content: cleanContent,
      category,
      importance: Math.min(5, Math.max(1, Math.round(cand.importance || 3))),
      pinned: false,
      sourceRole,
      origin,
      reinforcements: 1,
      createdAt: now,
      lastUsedAt: now,
    });
    addedCount += 1;
  }

  return {
    nextMemories: working,
    addedCount,
    reinforcedCount,
  };
}

export type LocalCommand =
  | { type: 'role'; roleName: string }
  | { type: 'remember'; content: string }
  | { type: 'clear' }
  | null;

export function parseLocalCommand(input: string): LocalCommand {
  const trimmed = input.trim();
  if (trimmed.toLowerCase().startsWith('/rol ')) {
    const roleName = trimmed.slice(5).trim();
    if (roleName) return { type: 'role', roleName };
  }
  if (trimmed.toLowerCase().startsWith('/memoria ')) {
    const content = trimmed.slice(9).trim();
    if (content) return { type: 'remember', content };
  }
  if (trimmed.toLowerCase() === '/limpiar') {
    return { type: 'clear' };
  }
  return null;
}

export interface ProcessMemoryCandidate {
  content: string;
  category: MemoryCategory;
  importance: number;
}

/**
 * Deterministic, zero-latency memory extractor that learns from EVERY process
 * executed in PiAgent (all AI providers, MCP tool runs, attachments/PDFs,
 * and boardroom decisions), without blocking the UI thread.
 */
export function extractLocalProcessMemories(params: {
  userMessage: string;
  assistantMessage: string;
  roleTitle?: string;
  attachmentsSummary?: string[];
  mcpExecutionsSummary?: string[];
  mode?: 'aggressive' | 'selective' | 'disabled';
}): ProcessMemoryCandidate[] {
  if (params.mode === 'disabled') return [];
  const results: ProcessMemoryCandidate[] = [];
  const userText = (params.userMessage || '').trim();
  const assistantText = (params.assistantMessage || '').trim();

  // 1. User preferences / explicit constraints
  const prefPatterns = [
    /(?:prefiero|me gusta|siempre usa|no uses|evita|usa siempre|quiero que|recuerda que|mi nombre es|trabajo en|mi proyecto es)\s+([^.!?\n]{8,140})/gi,
  ];
  for (const pat of prefPatterns) {
    let m: RegExpExecArray | null;
    while ((m = pat.exec(userText)) !== null && results.length < 3) {
      const phrase = m[0].trim();
      if (phrase.length >= 12) {
        results.push({
          content: phrase.slice(0, 180),
          category: /proyecto|app|sistema|api/i.test(phrase) ? 'proyectos' : 'preferencias',
          importance: 4,
        });
      }
    }
  }

  // 2. MCP process executions (e.g. @Manto image/video generation workflows)
  if (params.mcpExecutionsSummary && params.mcpExecutionsSummary.length > 0) {
    for (const summary of params.mcpExecutionsSummary.slice(0, 3)) {
      const clean = summary.trim();
      if (clean.length >= 10) {
        results.push({
          content: clean.slice(0, 220),
          category: 'tecnico',
          importance: 4,
        });
      }
    }
  }

  // 3. Attachments / PDFs processed
  if (params.attachmentsSummary && params.attachmentsSummary.length > 0) {
    const joined = params.attachmentsSummary.slice(0, 3).join(', ');
    results.push({
      content: `Proceso de documento/archivo: ${joined}${userText ? ` — consulta: ${userText.slice(0, 110)}` : ''}`.slice(0, 220),
      category: 'proyectos',
      importance: 3,
    });
  }

  // 4. Key technical / factual outcome learned from the turn (always runs in aggressive, selectively in selective)
  const isAggressive = params.mode === 'aggressive';
  if (
    assistantText.length > 60 &&
    (isAggressive ||
      /(?:solucion|solución|configur|error|endpoint|modelo|api|pasos|comando|mcp|pdf|video|imagen|arquitectura|version|versión)/i.test(
        `${userText} ${assistantText}`,
      ))
  ) {
    const cleanPrompt = userText.replace(/\s+/g, ' ').slice(0, 90);
    const firstUsefulLine =
      assistantText
        .split(/\r?\n/)
        .map((line) => line.replace(/^[#>*\-\d.\s]+/, '').trim())
        .find((line) => line.length >= 28 && !line.startsWith('```')) || '';
    if (cleanPrompt && firstUsefulLine) {
      results.push({
        content: `[${params.roleTitle || 'PiAgent'}] ${cleanPrompt} -> ${firstUsefulLine.slice(0, 130)}`.slice(0, 220),
        category: /(?:error|api|mcp|codigo|código|comando|json|http|css|ts)/i.test(
          `${cleanPrompt} ${firstUsefulLine}`,
        )
          ? 'tecnico'
          : 'conocimiento',
        importance: isAggressive ? 3 : 2,
      });
    }
  }

  return results.slice(0, 5);
}

/**
 * Picks a concise web research query when auto-learning should consult the
 * internet for up-to-date context not already well represented in memory.
 */
export function buildAutoResearchQuery(
  userMessage: string,
  existingMemories: MemoryItem[],
): string | null {
  const clean = (userMessage || '').trim();
  if (clean.length < 18 || clean.startsWith('/')) return null;
  // Skip trivial greetings or pure short commands
  if (/^(hola|gracias|ok|vale|si|no|bien|perfecto|listo|adios|adiós)\b/i.test(clean) && clean.length < 36) {
    return null;
  }
  const tokens = tokenize(clean);
  if (tokens.length < 3) return null;

  const hasLearningSignal =
    /\?|como|cómo|que es|qué es|cual|cuál|mejor|error|solucion|solución|api|sdk|mcp|modelo|documentacion|documentación|ultima|última|actual|nuevo|nueva|version|versión|novedades|framework|tutorial|integrar|configurar|manto|frameo|veo|sora|gemini|ollama/i.test(
      clean,
    );
  if (!hasLearningSignal) return null;

  // Check if memory already covers almost all query tokens strongly
  const topExisting = retrieveRelevantMemories(clean, existingMemories, 3);
  if (topExisting.length > 0) {
    const existingTokens = new Set(tokenize(topExisting.map((m) => m.content).join(' ')));
    const covered = tokens.filter((t) => existingTokens.has(t)).length;
    if (covered / tokens.length >= 0.85) {
      return null;
    }
  }

  return clean
    .replace(/@[a-zA-Z0-9._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

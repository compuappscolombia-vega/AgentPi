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

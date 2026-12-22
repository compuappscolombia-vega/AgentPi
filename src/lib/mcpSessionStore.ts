import type { McpConnectResult } from './mcpClient';

export interface McpOAuthChallengeState {
  serverUrl: string;
  resourceMetadataUrl?: string;
}

export interface PersistedMcpRuntimeState {
  liveConnections: Record<string, McpConnectResult>;
  oauthChallenges: Record<string, McpOAuthChallengeState>;
  latencyHistory: Record<string, number[]>;
  expandedToolsIds: Record<string, boolean>;
  lastLiveCheckAt: number | null;
  contextIdsByCacheKey: Record<string, { cachedAt: number; contextIds: Record<string, unknown> }>;
  connectionUpdatedAt: Record<string, number>;
}

const STORAGE_KEY = 'pi_mcp_runtime_session_v1';
const CONNECTION_TTL_MS = 30 * 60 * 1000; // 30 min active session across tab switches
const CONTEXT_TTL_MS = 60 * 60 * 1000; // 60 min project_id / model cache

let memoryState: PersistedMcpRuntimeState | null = null;

function createEmptyState(): PersistedMcpRuntimeState {
  return {
    liveConnections: {},
    oauthChallenges: {},
    latencyHistory: {},
    expandedToolsIds: {},
    lastLiveCheckAt: null,
    contextIdsByCacheKey: {},
    connectionUpdatedAt: {},
  };
}

function hydrateState(): PersistedMcpRuntimeState {
  if (memoryState) return memoryState;
  const fallback = createEmptyState();
  if (typeof window === 'undefined') {
    memoryState = fallback;
    return memoryState;
  }
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) {
      memoryState = fallback;
      return memoryState;
    }
    const parsed = JSON.parse(raw) as Partial<PersistedMcpRuntimeState>;
    const now = Date.now();
    const validConnections: Record<string, McpConnectResult> = {};
    const validUpdatedAt: Record<string, number> = {};
    if (parsed.liveConnections && typeof parsed.liveConnections === 'object') {
      for (const [id, conn] of Object.entries(parsed.liveConnections)) {
        const ts = Number(parsed.connectionUpdatedAt?.[id] || 0);
        if (conn && conn.ok && (!ts || now - ts < CONNECTION_TTL_MS)) {
          validConnections[id] = conn;
          if (ts) validUpdatedAt[id] = ts;
        }
      }
    }
    const validCtx: PersistedMcpRuntimeState['contextIdsByCacheKey'] = {};
    if (parsed.contextIdsByCacheKey && typeof parsed.contextIdsByCacheKey === 'object') {
      for (const [key, entry] of Object.entries(parsed.contextIdsByCacheKey)) {
        if (entry && now - Number(entry.cachedAt || 0) < CONTEXT_TTL_MS) {
          validCtx[key] = entry;
        }
      }
    }
    memoryState = {
      liveConnections: validConnections,
      oauthChallenges:
        parsed.oauthChallenges && typeof parsed.oauthChallenges === 'object'
          ? parsed.oauthChallenges
          : {},
      latencyHistory:
        parsed.latencyHistory && typeof parsed.latencyHistory === 'object'
          ? parsed.latencyHistory
          : {},
      expandedToolsIds:
        parsed.expandedToolsIds && typeof parsed.expandedToolsIds === 'object'
          ? parsed.expandedToolsIds
          : {},
      lastLiveCheckAt:
        typeof parsed.lastLiveCheckAt === 'number' ? parsed.lastLiveCheckAt : null,
      contextIdsByCacheKey: validCtx,
      connectionUpdatedAt: validUpdatedAt,
    };
    return memoryState;
  } catch {
    memoryState = fallback;
    return memoryState;
  }
}

let persistTimer: number | null = null;
function schedulePersist() {
  if (typeof window === 'undefined' || !memoryState) return;
  if (persistTimer !== null) return;
  persistTimer = window.setTimeout(() => {
    persistTimer = null;
    try {
      if (memoryState) {
        window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(memoryState));
      }
    } catch {
      // Ignore quota errors on large manifests
    }
  }, 50);
}

export function getMcpRuntimeSnapshot(): PersistedMcpRuntimeState {
  const s = hydrateState();
  return {
    liveConnections: { ...s.liveConnections },
    oauthChallenges: { ...s.oauthChallenges },
    latencyHistory: { ...s.latencyHistory },
    expandedToolsIds: { ...s.expandedToolsIds },
    lastLiveCheckAt: s.lastLiveCheckAt,
    contextIdsByCacheKey: { ...s.contextIdsByCacheKey },
    connectionUpdatedAt: { ...s.connectionUpdatedAt },
  };
}

export function getCachedMcpConnection(serverId: string): McpConnectResult | null {
  const s = hydrateState();
  const conn = s.liveConnections[serverId];
  if (!conn || !conn.ok) return null;
  const ts = s.connectionUpdatedAt[serverId] || 0;
  if (ts && Date.now() - ts > CONNECTION_TTL_MS) {
    delete s.liveConnections[serverId];
    delete s.connectionUpdatedAt[serverId];
    schedulePersist();
    return null;
  }
  return conn;
}

export function setCachedMcpConnection(serverId: string, conn: McpConnectResult | null): void {
  const s = hydrateState();
  if (conn && conn.ok) {
    s.liveConnections[serverId] = conn;
    s.connectionUpdatedAt[serverId] = Date.now();
    delete s.oauthChallenges[serverId];
  } else {
    delete s.liveConnections[serverId];
    delete s.connectionUpdatedAt[serverId];
  }
  schedulePersist();
}

export function setCachedMcpSessionId(serverId: string, sessionId?: string): void {
  if (!sessionId) return;
  const s = hydrateState();
  const existing = s.liveConnections[serverId];
  if (existing && existing.ok) {
    s.liveConnections[serverId] = { ...existing, sessionId };
    s.connectionUpdatedAt[serverId] = Date.now();
    schedulePersist();
  }
}

export function setCachedMcpOAuthChallenge(
  serverId: string,
  challenge: McpOAuthChallengeState | null,
): void {
  const s = hydrateState();
  if (challenge) {
    s.oauthChallenges[serverId] = challenge;
  } else {
    delete s.oauthChallenges[serverId];
  }
  schedulePersist();
}

export function setCachedMcpLatencyHistory(
  history: Record<string, number[]>,
): void {
  const s = hydrateState();
  s.latencyHistory = { ...history };
  schedulePersist();
}

export function setCachedMcpExpandedTools(expanded: Record<string, boolean>): void {
  const s = hydrateState();
  s.expandedToolsIds = { ...expanded };
  schedulePersist();
}

export function setCachedMcpLastLiveCheckAt(ts: number | null): void {
  const s = hydrateState();
  s.lastLiveCheckAt = ts;
  schedulePersist();
}

export function getCachedMcpContextIds(cacheKey: string): Record<string, unknown> {
  const s = hydrateState();
  const entry = s.contextIdsByCacheKey[cacheKey];
  if (!entry) return {};
  if (Date.now() - entry.cachedAt > CONTEXT_TTL_MS) {
    delete s.contextIdsByCacheKey[cacheKey];
    schedulePersist();
    return {};
  }
  return { ...entry.contextIds };
}

export function mergeCachedMcpContextIds(
  cacheKey: string,
  newIds: Record<string, unknown>,
): void {
  if (Object.keys(newIds).length === 0) return;
  const s = hydrateState();
  const prev = s.contextIdsByCacheKey[cacheKey]?.contextIds || {};
  s.contextIdsByCacheKey[cacheKey] = {
    cachedAt: Date.now(),
    contextIds: { ...prev, ...newIds },
  };
  schedulePersist();
}

export function clearCachedMcpSessionForServer(serverId: string): void {
  const s = hydrateState();
  delete s.liveConnections[serverId];
  delete s.connectionUpdatedAt[serverId];
  delete s.oauthChallenges[serverId];
  schedulePersist();
}

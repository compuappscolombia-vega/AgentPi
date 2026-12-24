import { apiFetch, getActiveUserScope } from './activeUserSession';
import {
  completeClientPqHandshake,
  decryptTunnelPayload,
  encryptTunnelPayload,
  generateClientPqKeyPair,
  isWebCryptoAvailable,
  PQ_TUNNEL_ALGORITHM,
  type EncryptedTunnelEnvelope,
} from './pqTunnelCrypto';
import type { AgentRole, MemoryItem } from '../types/pi';

export const MAX_SIMULTANEOUS_SESSIONS = 2;
export const ACTIVE_SESSION_TTL_MS = 90_000;
export const HEARTBEAT_INTERVAL_MS = 30_000;

export type ClientPlatform = 'desktop' | 'telegram' | 'web';

export interface ActiveSessionLease {
  deviceSessionId: string;
  platform: ClientPlatform;
  label: string;
  lastSeenAtMs: number;
}

export interface SessionCheckResult {
  allowed: boolean;
  blocked: boolean;
  activeCount: number;
  activeSessions: ActiveSessionLease[];
  otherSessions: ActiveSessionLease[];
  selfSession: ActiveSessionLease;
}

export interface MergeResult<T> {
  merged: T[];
  addedFromRemote: number;
  toPushToRemote: T[];
}

export interface TunnelSyncResult {
  ok: boolean;
  blocked?: boolean;
  algorithm?: string;
  activeSessions: ActiveSessionLease[];
  peerSessionIds: string[];
  revision: number;
  memories?: MemoryItem[];
  roles?: AgentRole[];
  memoriesAdded: number;
  rolesAdded: number;
}

interface DecryptedTunnelState {
  memories?: MemoryItem[];
  roles?: AgentRole[];
  revision?: number;
  activeSessions?: ActiveSessionLease[];
  peerSessionIds?: string[];
}

const DEVICE_SESSION_STORAGE_KEY = 'piagent_device_session_id_v1';
const LOCAL_LEASES_PREFIX = 'piagent_local_active_sessions_v1_';
const BROADCAST_CHANNEL_NAME = 'piagent_session_guard_v1';

// Ephemeral in-memory hybrid post-quantum tunnel key (never stored on disk or localStorage)
let activeTunnelState: {
  userScope: string;
  sessionId: string;
  keyId: string;
  key: CryptoKey;
  algorithm: string;
  establishedAt: number;
} | null = null;

function normalizeKey(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function detectClientPlatform(): ClientPlatform {
  if (typeof window === 'undefined') return 'web';
  const w = window as unknown as Record<string, unknown>;
  const tg = w.Telegram as { WebApp?: { initData?: string } } | undefined;
  const searchAndHash = `${window.location.search || ''}${window.location.hash || ''}`;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';

  if (
    Boolean(tg?.WebApp?.initData) ||
    /tgWebAppData|tgWebAppPlatform|tgWebAppStartParam/i.test(searchAndHash) ||
    /Telegram/i.test(ua)
  ) {
    return 'telegram';
  }

  if ('piDesktop' in w || /Electron/i.test(ua)) {
    return 'desktop';
  }

  return 'web';
}

export function getPlatformLabel(platform: ClientPlatform): string {
  if (platform === 'telegram') return 'PiAgent Telegram';
  if (platform === 'desktop') return 'PiAgent PC';
  return 'PiAgent Web';
}

export function getOrCreateDeviceSessionId(): string {
  if (typeof window === 'undefined') {
    return `sess_${Date.now()}_srv`;
  }
  try {
    const existing = window.sessionStorage.getItem(DEVICE_SESSION_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,100}$/.test(existing)) {
      return existing;
    }
  } catch {
    // ignore storage errors
  }

  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/[^a-zA-Z0-9_-]/g, '')
      : `${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}`;
  const platform = detectClientPlatform();
  const nextId = `${platform}_${Date.now().toString(36)}_${rand}`.slice(0, 96);
  try {
    window.sessionStorage.setItem(DEVICE_SESSION_STORAGE_KEY, nextId);
  } catch {
    // ignore storage errors
  }
  return nextId;
}

export function buildSelfSessionLease(): ActiveSessionLease {
  const platform = detectClientPlatform();
  return {
    deviceSessionId: getOrCreateDeviceSessionId(),
    platform,
    label: getPlatformLabel(platform),
    lastSeenAtMs: Date.now(),
  };
}

/**
 * Non-destructive bidirectional merge of memories.
 * Never deletes or drops memories from either side; combines reinforcement metadata.
 */
export function mergeMemoriesBidirectional(
  local: MemoryItem[],
  remote: MemoryItem[],
): MergeResult<MemoryItem> {
  const byContent = new Map<string, MemoryItem>();
  const localContentSet = new Map<string, MemoryItem>();
  const remoteContentSet = new Map<string, MemoryItem>();

  for (const m of local) {
    if (!m?.content?.trim()) continue;
    const k = normalizeKey(m.content);
    localContentSet.set(k, m);
    byContent.set(k, m);
  }

  let addedFromRemote = 0;

  for (const rm of remote) {
    if (!rm?.content?.trim()) continue;
    const k = normalizeKey(rm.content);
    remoteContentSet.set(k, rm);
    const existing = byContent.get(k);
    if (!existing) {
      byContent.set(k, rm);
      addedFromRemote += 1;
      continue;
    }

    const mergedItem: MemoryItem = {
      ...existing,
      importance: Math.max(Number(existing.importance || 1), Number(rm.importance || 1)),
      pinned: Boolean(existing.pinned || rm.pinned),
      reinforcements: Math.max(
        Number(existing.reinforcements || 1),
        Number(rm.reinforcements || 1),
      ),
      lastUsedAt: Math.max(Number(existing.lastUsedAt || 0), Number(rm.lastUsedAt || 0)),
      createdAt:
        existing.createdAt && rm.createdAt
          ? Math.min(existing.createdAt, rm.createdAt)
          : existing.createdAt || rm.createdAt || Date.now(),
      origin: existing.origin === 'manual' || rm.origin === 'manual' ? 'manual' : 'auto',
    };
    byContent.set(k, mergedItem);
  }

  const toPushToRemote: MemoryItem[] = [];
  for (const [k, item] of byContent.entries()) {
    const rm = remoteContentSet.get(k);
    if (!rm) {
      if (localContentSet.has(k)) {
        toPushToRemote.push(item);
      }
      continue;
    }
    const improved =
      item.importance > (rm.importance || 1) ||
      (item.pinned && !rm.pinned) ||
      (item.reinforcements || 1) > (rm.reinforcements || 1) ||
      (item.lastUsedAt || 0) > (rm.lastUsedAt || 0);
    if (improved) {
      toPushToRemote.push(item);
    }
  }

  const merged = Array.from(byContent.values()).sort(
    (a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || (b.lastUsedAt || 0) - (a.lastUsedAt || 0),
  );

  return { merged, addedFromRemote, toPushToRemote };
}

/**
 * Non-destructive bidirectional merge of roles.
 * Deduplicates by id or normalized title; keeps the newest updatedAt copy.
 */
export function mergeRolesBidirectional(
  local: AgentRole[],
  remote: AgentRole[],
): MergeResult<AgentRole> {
  const byKey = new Map<string, AgentRole>();
  const remoteByKey = new Map<string, AgentRole>();

  const roleKey = (r: AgentRole) => `id:${r.id}`;
  const titleKey = (r: AgentRole) => normalizeKey(r.title || '');

  const localTitleToKey = new Map<string, string>();
  for (const r of local) {
    if (!r?.id || !r?.title?.trim()) continue;
    const k = roleKey(r);
    byKey.set(k, r);
    const tk = titleKey(r);
    if (tk) localTitleToKey.set(tk, k);
  }

  let addedFromRemote = 0;

  for (const rr of remote) {
    if (!rr?.id || !rr?.title?.trim()) continue;
    const tk = titleKey(rr);
    const directKey = roleKey(rr);
    const matchedKey = byKey.has(directKey) ? directKey : tk ? localTitleToKey.get(tk) : undefined;

    if (!matchedKey) {
      byKey.set(directKey, rr);
      remoteByKey.set(directKey, rr);
      if (tk) localTitleToKey.set(tk, directKey);
      addedFromRemote += 1;
      continue;
    }

    remoteByKey.set(matchedKey, rr);
    const existing = byKey.get(matchedKey)!;
    if ((rr.updatedAt || 0) > (existing.updatedAt || 0)) {
      byKey.set(matchedKey, {
        ...existing,
        ...rr,
        id: existing.id,
      });
    }
  }

  const toPushToRemote: AgentRole[] = [];
  for (const [k, role] of byKey.entries()) {
    const rr = remoteByKey.get(k);
    if (!rr) {
      toPushToRemote.push(role);
    } else if ((role.updatedAt || 0) > (rr.updatedAt || 0)) {
      toPushToRemote.push(role);
    }
  }

  return {
    merged: Array.from(byKey.values()),
    addedFromRemote,
    toPushToRemote,
  };
}

function sanitizeLocalAccountKey(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 64) || 'local';
}

function getLocalLeaseStorageKey(accountKey: string): string {
  return `${LOCAL_LEASES_PREFIX}${sanitizeLocalAccountKey(accountKey)}`;
}

function readLocalLeases(accountKey: string): ActiveSessionLease[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(getLocalLeaseStorageKey(accountKey));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed
      .filter(
        (item): item is ActiveSessionLease =>
          Boolean(item) &&
          typeof item.deviceSessionId === 'string' &&
          typeof item.lastSeenAtMs === 'number' &&
          now - item.lastSeenAtMs <= ACTIVE_SESSION_TTL_MS,
      )
      .map((item) => ({
        deviceSessionId: item.deviceSessionId,
        platform:
          item.platform === 'telegram' || item.platform === 'desktop' ? item.platform : 'web',
        label: typeof item.label === 'string' && item.label.trim() ? item.label : 'PiAgent Web',
        lastSeenAtMs: item.lastSeenAtMs,
      }));
  } catch {
    return [];
  }
}

function writeLocalLeases(accountKey: string, leases: ActiveSessionLease[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getLocalLeaseStorageKey(accountKey), JSON.stringify(leases));
  } catch {
    // ignore quota errors
  }
}

export function claimOrHeartbeatLocalSession(accountKey: string): SessionCheckResult {
  const self = buildSelfSessionLease();
  const active = readLocalLeases(accountKey);
  const others = active.filter((l) => l.deviceSessionId !== self.deviceSessionId);

  if (others.length >= MAX_SIMULTANEOUS_SESSIONS) {
    return {
      allowed: false,
      blocked: true,
      activeCount: others.length + 1,
      activeSessions: [...others, self].sort((a, b) => b.lastSeenAtMs - a.lastSeenAtMs),
      otherSessions: others.sort((a, b) => b.lastSeenAtMs - a.lastSeenAtMs),
      selfSession: self,
    };
  }

  const next = [...others, self].sort((a, b) => b.lastSeenAtMs - a.lastSeenAtMs);
  writeLocalLeases(accountKey, next);
  return {
    allowed: true,
    blocked: false,
    activeCount: next.length,
    activeSessions: next,
    otherSessions: others,
    selfSession: self,
  };
}

export function releaseLocalSession(accountKey: string): void {
  const selfId = getOrCreateDeviceSessionId();
  const active = readLocalLeases(accountKey);
  const remaining = active.filter((l) => l.deviceSessionId !== selfId);
  writeLocalLeases(accountKey, remaining);
}

/**
 * Performs an automatic hybrid post-quantum handshake (ML-KEM-768 + ECDH P-256 -> HKDF-SHA256 -> AES-256-GCM)
 * with the PiAgent proxy/tunnel server. Zero Firestore and zero manual setup.
 */
export async function ensurePqTunnelHandshake(force = false): Promise<{
  ok: boolean;
  blocked?: boolean;
  activeSessions: ActiveSessionLease[];
  peerSessionIds: string[];
  revision: number;
}> {
  const userScope = getActiveUserScope();
  const self = buildSelfSessionLease();
  if (!userScope || !isWebCryptoAvailable()) {
    return { ok: false, activeSessions: [self], peerSessionIds: [], revision: 0 };
  }

  if (
    !force &&
    activeTunnelState &&
    activeTunnelState.userScope === userScope &&
    activeTunnelState.sessionId === self.deviceSessionId &&
    Date.now() - activeTunnelState.establishedAt < 90 * 60 * 1000
  ) {
    return { ok: true, activeSessions: [self], peerSessionIds: [], revision: 0 };
  }

  const keyPair = await generateClientPqKeyPair();
  const res = await apiFetch('/api/session-tunnel/handshake', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sessionId: self.deviceSessionId,
      platform: self.platform,
      label: self.label,
      mlKemPublicKeyB64: keyPair.mlKemPublicKeyB64,
      ecdhPublicKeyB64: keyPair.ecdhPublicKeyB64,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    limitExceeded?: boolean;
    keyId?: string;
    algorithm?: string;
    mlKemCipherTextB64?: string;
    serverEcdhPublicKeyB64?: string;
    activeSessions?: ActiveSessionLease[];
    peerSessionIds?: string[];
    revision?: number;
  };

  if (res.status === 429 || data.limitExceeded) {
    activeTunnelState = null;
    return {
      ok: false,
      blocked: true,
      activeSessions: Array.isArray(data.activeSessions) ? data.activeSessions : [self],
      peerSessionIds: Array.isArray(data.peerSessionIds) ? data.peerSessionIds : [],
      revision: Number(data.revision || 0),
    };
  }

  if (!res.ok || !data.ok || !data.keyId || !data.mlKemCipherTextB64 || !data.serverEcdhPublicKeyB64) {
    return {
      ok: false,
      activeSessions: Array.isArray(data.activeSessions) ? data.activeSessions : [self],
      peerSessionIds: Array.isArray(data.peerSessionIds) ? data.peerSessionIds : [],
      revision: Number(data.revision || 0),
    };
  }

  const key = await completeClientPqHandshake({
    keyPair,
    mlKemCipherTextB64: data.mlKemCipherTextB64,
    serverEcdhPublicKeyB64: data.serverEcdhPublicKeyB64,
    userScope,
    sessionId: self.deviceSessionId,
    keyId: data.keyId,
  });

  activeTunnelState = {
    userScope,
    sessionId: self.deviceSessionId,
    keyId: data.keyId,
    key,
    algorithm: data.algorithm || PQ_TUNNEL_ALGORITHM,
    establishedAt: Date.now(),
  };

  return {
    ok: true,
    activeSessions: Array.isArray(data.activeSessions) ? data.activeSessions : [self],
    peerSessionIds: Array.isArray(data.peerSessionIds) ? data.peerSessionIds : [],
    revision: Number(data.revision || 0),
  };
}

/**
 * Encrypts local memories and roles with the ephemeral ML-KEM-768 + ECDH-P256 + AES-256-GCM tunnel key,
 * relays through the PiAgent proxy/tunnel, and merges any new learnings received from the sibling session.
 */
export async function syncThroughEncryptedTunnel(
  localMemories: MemoryItem[],
  localRoles: AgentRole[],
  retryOnRekey = true,
): Promise<TunnelSyncResult> {
  const self = buildSelfSessionLease();
  const handshake = await ensurePqTunnelHandshake(false);
  if (handshake.blocked) {
    return {
      ok: false,
      blocked: true,
      activeSessions: handshake.activeSessions,
      peerSessionIds: handshake.peerSessionIds,
      revision: handshake.revision,
      memoriesAdded: 0,
      rolesAdded: 0,
    };
  }
  if (!handshake.ok || !activeTunnelState) {
    return {
      ok: false,
      activeSessions: handshake.activeSessions,
      peerSessionIds: handshake.peerSessionIds,
      revision: handshake.revision,
      memoriesAdded: 0,
      rolesAdded: 0,
    };
  }

  const state = activeTunnelState;
  const envelope = await encryptTunnelPayload(
    state.key,
    {
      memories: localMemories,
      roles: localRoles,
    },
    state.userScope,
    state.sessionId,
  );

  const res = await apiFetch('/api/session-tunnel/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sessionId: state.sessionId,
      keyId: state.keyId,
      envelope,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    limitExceeded?: boolean;
    rehandshake?: boolean;
    activeSessions?: ActiveSessionLease[];
    peerSessionIds?: string[];
    revision?: number;
    envelope?: EncryptedTunnelEnvelope;
  };

  if (res.status === 429 || data.limitExceeded) {
    activeTunnelState = null;
    return {
      ok: false,
      blocked: true,
      activeSessions: Array.isArray(data.activeSessions) ? data.activeSessions : [self],
      peerSessionIds: Array.isArray(data.peerSessionIds) ? data.peerSessionIds : [],
      revision: Number(data.revision || 0),
      memoriesAdded: 0,
      rolesAdded: 0,
    };
  }

  if ((res.status === 409 || res.status === 403 || data.rehandshake) && retryOnRekey) {
    activeTunnelState = null;
    const renewed = await ensurePqTunnelHandshake(true);
    if (renewed.ok) {
      return syncThroughEncryptedTunnel(localMemories, localRoles, false);
    }
    if (renewed.blocked) {
      return {
        ok: false,
        blocked: true,
        activeSessions: renewed.activeSessions,
        peerSessionIds: renewed.peerSessionIds,
        revision: renewed.revision,
        memoriesAdded: 0,
        rolesAdded: 0,
      };
    }
  }

  if (!res.ok || !data.ok || !data.envelope) {
    return {
      ok: false,
      activeSessions: Array.isArray(data.activeSessions) ? data.activeSessions : [self],
      peerSessionIds: Array.isArray(data.peerSessionIds) ? data.peerSessionIds : [],
      revision: Number(data.revision || 0),
      memoriesAdded: 0,
      rolesAdded: 0,
    };
  }

  const decrypted = await decryptTunnelPayload<DecryptedTunnelState>(
    state.key,
    data.envelope,
    state.userScope,
    state.sessionId,
  );

  const remoteMemories = Array.isArray(decrypted.memories) ? decrypted.memories : [];
  const remoteRoles = Array.isArray(decrypted.roles) ? decrypted.roles : [];
  const memMerge = mergeMemoriesBidirectional(localMemories, remoteMemories);
  const roleMerge = mergeRolesBidirectional(localRoles, remoteRoles);

  return {
    ok: true,
    algorithm: state.algorithm,
    activeSessions: Array.isArray(decrypted.activeSessions)
      ? decrypted.activeSessions
      : Array.isArray(data.activeSessions)
        ? data.activeSessions
        : [self],
    peerSessionIds: Array.isArray(decrypted.peerSessionIds)
      ? decrypted.peerSessionIds
      : Array.isArray(data.peerSessionIds)
        ? data.peerSessionIds
        : [],
    revision: Number(decrypted.revision ?? data.revision ?? 0),
    memories: memMerge.merged,
    roles: roleMerge.merged,
    memoriesAdded: memMerge.addedFromRemote,
    rolesAdded: roleMerge.addedFromRemote,
  };
}

/**
 * Opens an authenticated fetch-based SSE stream through the encrypted tunnel proxy.
 * Zero session IDs or tokens are placed in the URL query string.
 */
export function openEncryptedTunnelStream(callbacks: {
  onStatus: (info: {
    activeSessions: ActiveSessionLease[];
    peerSessionIds: string[];
    revision: number;
  }) => void;
  onEncryptedSync: (payload: {
    memories: MemoryItem[];
    roles: AgentRole[];
    activeSessions: ActiveSessionLease[];
    peerSessionIds: string[];
    revision: number;
  }) => void;
  onBlocked: (activeSessions: ActiveSessionLease[]) => void;
  onNeedsReconnect?: () => void;
}): () => void {
  const controller = new AbortController();
  let stopped = false;

  const run = async () => {
    try {
      const handshake = await ensurePqTunnelHandshake(false);
      if (stopped || controller.signal.aborted) return;
      if (handshake.blocked) {
        callbacks.onBlocked(handshake.activeSessions);
        return;
      }
      if (!handshake.ok || !activeTunnelState) {
        callbacks.onNeedsReconnect?.();
        return;
      }

      const res = await apiFetch('/api/session-tunnel/stream', {
        method: 'GET',
        headers: { Accept: 'text/event-stream' },
        signal: controller.signal,
      });

      if (res.status === 429) {
        const errData = (await res.json().catch(() => ({}))) as {
          activeSessions?: ActiveSessionLease[];
        };
        callbacks.onBlocked(Array.isArray(errData.activeSessions) ? errData.activeSessions : []);
        return;
      }

      if (!res.ok || !res.body) {
        callbacks.onNeedsReconnect?.();
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (!stopped && !controller.signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let splitIdx = buffer.indexOf('\n\n');
        while (splitIdx !== -1) {
          const rawEvent = buffer.slice(0, splitIdx);
          buffer = buffer.slice(splitIdx + 2);
          splitIdx = buffer.indexOf('\n\n');

          let eventName = 'message';
          const dataLines: string[] = [];
          for (const line of rawEvent.split('\n')) {
            if (line.startsWith(':')) continue;
            if (line.startsWith('event:')) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trim());
            }
          }
          if (dataLines.length === 0) continue;

          try {
            const parsed = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
            if (eventName === 'tunnel:status') {
              callbacks.onStatus({
                activeSessions: Array.isArray(parsed.activeSessions)
                  ? (parsed.activeSessions as ActiveSessionLease[])
                  : [],
                peerSessionIds: Array.isArray(parsed.peerSessionIds)
                  ? (parsed.peerSessionIds as string[])
                  : [],
                revision: Number(parsed.revision || 0),
              });
            } else if (eventName === 'tunnel:sync' && activeTunnelState && parsed.envelope) {
              const dec = await decryptTunnelPayload<DecryptedTunnelState>(
                activeTunnelState.key,
                parsed.envelope as EncryptedTunnelEnvelope,
                activeTunnelState.userScope,
                activeTunnelState.sessionId,
              );
              callbacks.onEncryptedSync({
                memories: Array.isArray(dec.memories) ? dec.memories : [],
                roles: Array.isArray(dec.roles) ? dec.roles : [],
                activeSessions: Array.isArray(dec.activeSessions) ? dec.activeSessions : [],
                peerSessionIds: Array.isArray(dec.peerSessionIds) ? dec.peerSessionIds : [],
                revision: Number(dec.revision ?? parsed.revision ?? 0),
              });
            }
          } catch {
            // ignore single malformed SSE chunk
          }
        }
      }
      if (!stopped && !controller.signal.aborted) {
        callbacks.onNeedsReconnect?.();
      }
    } catch {
      if (!stopped && !controller.signal.aborted) {
        callbacks.onNeedsReconnect?.();
      }
    }
  };

  void run();

  return () => {
    stopped = true;
    controller.abort();
  };
}

export function releaseTunnelSession(keepalive = false): void {
  const selfId = getOrCreateDeviceSessionId();
  const userScope = getActiveUserScope();
  const self = buildSelfSessionLease();
  activeTunnelState = null;
  if (!userScope || typeof fetch !== 'function') return;
  void fetch('/api/session-tunnel/release', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Pi-User-Scope': userScope,
      'X-Pi-Session-Id': selfId,
      'X-Pi-Session-Platform': self.platform,
      'X-Pi-Session-Label': self.label,
    },
    body: JSON.stringify({ sessionId: selfId }),
    keepalive,
  }).catch(() => {});
}

export interface GuardBroadcastPayload {
  type: 'sync-snapshot' | 'session-heartbeat' | 'session-release';
  accountKey: string;
  senderSessionId: string;
  memories?: MemoryItem[];
  roles?: AgentRole[];
  sentAt: number;
}

export function createSessionBroadcastChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
  try {
    return new BroadcastChannel(BROADCAST_CHANNEL_NAME);
  } catch {
    return null;
  }
}

export function postSessionBroadcast(
  channel: BroadcastChannel | null,
  payload: GuardBroadcastPayload,
): void {
  if (!channel) return;
  try {
    channel.postMessage(payload);
  } catch {
    // ignore closed channel
  }
}

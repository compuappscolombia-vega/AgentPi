import crypto from 'node:crypto';
import type express from 'express';
import {
  decryptTunnelPayload,
  encryptTunnelPayload,
  PQ_TUNNEL_ALGORITHM,
  serverEncapsulatePqHandshake,
  type EncryptedTunnelEnvelope,
} from '../src/lib/pqTunnelCrypto.ts';

export const MAX_SIMULTANEOUS_SESSIONS = 2;
export const TUNNEL_SESSION_TTL_MS = 90_000;
export const TUNNEL_KEY_TTL_MS = 2 * 60 * 60 * 1000;

const MAX_MEMORIES_PER_ROOM = 500;
const MAX_ROLES_PER_ROOM = 100;
const SAFE_SESSION_ID_REGEX = /^[a-zA-Z0-9_-]{8,110}$/;

type ClientPlatform = 'desktop' | 'telegram' | 'web';

interface TunnelMemoryItem {
  id: string;
  content: string;
  category: 'preferencias' | 'conocimiento' | 'proyectos' | 'adaptacion' | 'tecnico';
  importance: number;
  pinned: boolean;
  sourceRole: string;
  origin?: 'auto' | 'manual';
  reinforcements?: number;
  createdAt: number;
  lastUsedAt: number;
}

interface TunnelRoleItem {
  id: string;
  title: string;
  domain: string;
  instructions: string;
  tone: string;
  starterPrompts: string[];
  visualStyle?: 'sapphire' | 'blueprint' | 'emerald' | 'amber' | 'teal' | 'crimson';
  voiceId?: 'Puck' | 'Charon' | 'Kore' | 'Fenrir' | 'Zephyr';
  isCustom?: boolean;
  updatedAt: number;
}

interface PublicLease {
  deviceSessionId: string;
  platform: ClientPlatform;
  label: string;
  lastSeenAtMs: number;
}

interface TunnelSessionEntry extends PublicLease {
  tunnelKey?: CryptoKey;
  keyId?: string;
  keyExpiresAtMs?: number;
  sseResponses: Set<express.Response>;
}

interface AccountTunnelRoom {
  userScope: string;
  sessions: Map<string, TunnelSessionEntry>;
  memoriesByKey: Map<string, TunnelMemoryItem>;
  rolesByKey: Map<string, TunnelRoleItem>;
  revision: number;
  updatedAtMs: number;
}

interface TunnelSyncPayload {
  memories?: unknown[];
  roles?: unknown[];
  clientRevision?: number;
}

const VALID_MEMORY_CATEGORIES = new Set<TunnelMemoryItem['category']>([
  'preferencias',
  'conocimiento',
  'proyectos',
  'adaptacion',
  'tecnico',
]);

const VALID_VISUAL_STYLES = new Set<NonNullable<TunnelRoleItem['visualStyle']>>([
  'sapphire',
  'blueprint',
  'emerald',
  'amber',
  'teal',
  'crimson',
]);

const VALID_VOICE_IDS = new Set<NonNullable<TunnelRoleItem['voiceId']>>([
  'Puck',
  'Charon',
  'Kore',
  'Fenrir',
  'Zephyr',
]);

const rooms = new Map<string, AccountTunnelRoom>();

function normalizeTextKey(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeSessionId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!SAFE_SESSION_ID_REGEX.test(trimmed)) return null;
  return trimmed;
}

function sanitizePlatform(raw: unknown): ClientPlatform {
  if (raw === 'telegram' || raw === 'desktop' || raw === 'web') return raw;
  return 'web';
}

function defaultPlatformLabel(platform: ClientPlatform): string {
  if (platform === 'telegram') return 'PiAgent Telegram';
  if (platform === 'desktop') return 'PiAgent PC';
  return 'PiAgent Web';
}

function sanitizeLabel(raw: unknown, platform: ClientPlatform): string {
  if (typeof raw !== 'string') return defaultPlatformLabel(platform);
  const cleaned = raw.replace(/[\r\n\t\x00-\x1f]/g, '').trim().slice(0, 80);
  return cleaned || defaultPlatformLabel(platform);
}

function getOrCreateRoom(userScope: string): AccountTunnelRoom {
  let room = rooms.get(userScope);
  if (!room) {
    room = {
      userScope,
      sessions: new Map(),
      memoriesByKey: new Map(),
      rolesByKey: new Map(),
      revision: 0,
      updatedAtMs: Date.now(),
    };
    rooms.set(userScope, room);
  }
  return room;
}

function pruneExpiredSessions(room: AccountTunnelRoom): void {
  const now = Date.now();
  for (const [sid, entry] of room.sessions.entries()) {
    if (now - entry.lastSeenAtMs > TUNNEL_SESSION_TTL_MS && entry.sseResponses.size === 0) {
      room.sessions.delete(sid);
    } else if (entry.keyExpiresAtMs && now > entry.keyExpiresAtMs) {
      entry.tunnelKey = undefined;
      entry.keyId = undefined;
      entry.keyExpiresAtMs = undefined;
    }
  }
}

function toPublicLeases(room: AccountTunnelRoom): PublicLease[] {
  return Array.from(room.sessions.values())
    .map((s) => ({
      deviceSessionId: s.deviceSessionId,
      platform: s.platform,
      label: s.label,
      lastSeenAtMs: s.lastSeenAtMs,
    }))
    .sort((a, b) => b.lastSeenAtMs - a.lastSeenAtMs);
}

function sanitizeMemoryItem(raw: unknown): TunnelMemoryItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const content = typeof obj.content === 'string' ? obj.content.trim().slice(0, 1500) : '';
  if (!content) return null;
  const id =
    typeof obj.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(obj.id)
      ? obj.id
      : `mem_${crypto.createHash('sha256').update(content).digest('hex').slice(0, 16)}`;
  const rawCat = typeof obj.category === 'string' ? obj.category : 'conocimiento';
  const category = VALID_MEMORY_CATEGORIES.has(rawCat as TunnelMemoryItem['category'])
    ? (rawCat as TunnelMemoryItem['category'])
    : 'conocimiento';
  const now = Date.now();
  const importance = Math.max(1, Math.min(5, Math.round(Number(obj.importance || 3))));
  const reinforcements = Math.max(1, Math.min(100_000, Math.round(Number(obj.reinforcements || 1))));
  return {
    id,
    content,
    category,
    importance,
    pinned: Boolean(obj.pinned),
    sourceRole:
      typeof obj.sourceRole === 'string' && obj.sourceRole.trim()
        ? obj.sourceRole.trim().slice(0, 120)
        : 'PiAgent',
    origin: obj.origin === 'manual' ? 'manual' : 'auto',
    reinforcements,
    createdAt: Number.isFinite(Number(obj.createdAt)) && Number(obj.createdAt) > 0 ? Number(obj.createdAt) : now,
    lastUsedAt: Number.isFinite(Number(obj.lastUsedAt)) && Number(obj.lastUsedAt) >= 0 ? Number(obj.lastUsedAt) : now,
  };
}

function sanitizeRoleItem(raw: unknown): TunnelRoleItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(obj.id) ? obj.id : '';
  const title = typeof obj.title === 'string' ? obj.title.trim().slice(0, 120) : '';
  if (!id || !title) return null;
  const instructions =
    typeof obj.instructions === 'string' && obj.instructions.trim()
      ? obj.instructions.trim().slice(0, 4000)
      : 'Asiste con precisión y rigor.';
  const starterPrompts = Array.isArray(obj.starterPrompts)
    ? obj.starterPrompts
        .filter((p): p is string => typeof p === 'string' && Boolean(p.trim()))
        .map((p) => p.trim().slice(0, 300))
        .slice(0, 8)
    : [];
  const rawStyle = typeof obj.visualStyle === 'string' ? obj.visualStyle : '';
  const rawVoice = typeof obj.voiceId === 'string' ? obj.voiceId : '';
  return {
    id,
    title,
    domain: typeof obj.domain === 'string' ? obj.domain.trim().slice(0, 160) : '',
    instructions,
    tone: typeof obj.tone === 'string' ? obj.tone.trim().slice(0, 200) : 'Profesional',
    starterPrompts,
    visualStyle: VALID_VISUAL_STYLES.has(rawStyle as NonNullable<TunnelRoleItem['visualStyle']>)
      ? (rawStyle as NonNullable<TunnelRoleItem['visualStyle']>)
      : 'sapphire',
    ...(VALID_VOICE_IDS.has(rawVoice as NonNullable<TunnelRoleItem['voiceId']>)
      ? { voiceId: rawVoice as NonNullable<TunnelRoleItem['voiceId']> }
      : {}),
    isCustom: Boolean(obj.isCustom),
    updatedAt: Number.isFinite(Number(obj.updatedAt)) && Number(obj.updatedAt) > 0 ? Number(obj.updatedAt) : Date.now(),
  };
}

function mergePayloadIntoRoom(
  room: AccountTunnelRoom,
  payload: TunnelSyncPayload,
): { changed: boolean; memoriesAdded: number; rolesAdded: number } {
  let memoriesAdded = 0;
  let rolesAdded = 0;
  let changed = false;

  if (Array.isArray(payload.memories)) {
    for (const rawMem of payload.memories.slice(0, MAX_MEMORIES_PER_ROOM)) {
      const mem = sanitizeMemoryItem(rawMem);
      if (!mem) continue;
      const key = normalizeTextKey(mem.content);
      const existing = room.memoriesByKey.get(key);
      if (!existing) {
        if (room.memoriesByKey.size < MAX_MEMORIES_PER_ROOM) {
          room.memoriesByKey.set(key, mem);
          memoriesAdded += 1;
          changed = true;
        }
        continue;
      }
      const nextImportance = Math.max(existing.importance, mem.importance);
      const nextPinned = existing.pinned || mem.pinned;
      const nextReinforcements = Math.max(existing.reinforcements || 1, mem.reinforcements || 1);
      const nextLastUsed = Math.max(existing.lastUsedAt || 0, mem.lastUsedAt || 0);
      const nextOrigin = existing.origin === 'manual' || mem.origin === 'manual' ? 'manual' : 'auto';
      if (
        nextImportance !== existing.importance ||
        nextPinned !== existing.pinned ||
        nextReinforcements !== (existing.reinforcements || 1) ||
        nextLastUsed > (existing.lastUsedAt || 0) ||
        nextOrigin !== existing.origin
      ) {
        room.memoriesByKey.set(key, {
          ...existing,
          importance: nextImportance,
          pinned: nextPinned,
          reinforcements: nextReinforcements,
          lastUsedAt: nextLastUsed,
          createdAt: Math.min(existing.createdAt, mem.createdAt),
          origin: nextOrigin,
        });
        changed = true;
      }
    }
  }

  if (Array.isArray(payload.roles)) {
    for (const rawRole of payload.roles.slice(0, MAX_ROLES_PER_ROOM)) {
      const role = sanitizeRoleItem(rawRole);
      if (!role) continue;
      const key = `id:${role.id}`;
      const titleKey = normalizeTextKey(role.title);
      let existingKey: string | null = room.rolesByKey.has(key) ? key : null;
      if (!existingKey && titleKey) {
        for (const [k, existingRole] of room.rolesByKey.entries()) {
          if (normalizeTextKey(existingRole.title) === titleKey) {
            existingKey = k;
            break;
          }
        }
      }
      if (!existingKey) {
        if (room.rolesByKey.size < MAX_ROLES_PER_ROOM) {
          room.rolesByKey.set(key, role);
          rolesAdded += 1;
          changed = true;
        }
        continue;
      }
      const existing = room.rolesByKey.get(existingKey)!;
      if (role.updatedAt > existing.updatedAt) {
        room.rolesByKey.set(existingKey, { ...existing, ...role, id: existing.id });
        changed = true;
      }
    }
  }

  if (changed) {
    room.revision += 1;
    room.updatedAtMs = Date.now();
  }
  return { changed, memoriesAdded, rolesAdded };
}

function getRoomMemoriesArray(room: AccountTunnelRoom): TunnelMemoryItem[] {
  return Array.from(room.memoriesByKey.values()).sort(
    (a, b) => Number(b.pinned) - Number(a.pinned) || b.lastUsedAt - a.lastUsedAt,
  );
}

function getRoomRolesArray(room: AccountTunnelRoom): TunnelRoleItem[] {
  return Array.from(room.rolesByKey.values());
}

function writeSseEvent(res: express.Response, eventName: string, data: unknown): void {
  try {
    res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch {
    // closed stream handled by req.on('close')
  }
}

async function broadcastRoomUpdate(room: AccountTunnelRoom, excludeSessionId?: string): Promise<void> {
  const leases = toPublicLeases(room);
  const memories = getRoomMemoriesArray(room);
  const roles = getRoomRolesArray(room);

  for (const entry of room.sessions.values()) {
    if (entry.sseResponses.size === 0) continue;
    const peerSessionIds = leases
      .filter((l) => l.deviceSessionId !== entry.deviceSessionId)
      .map((l) => l.deviceSessionId);

    for (const sseRes of entry.sseResponses) {
      writeSseEvent(sseRes, 'tunnel:status', {
        activeSessions: leases,
        peerSessionIds,
        revision: room.revision,
      });
    }

    if (excludeSessionId && entry.deviceSessionId === excludeSessionId) continue;
    if (!entry.tunnelKey || !entry.keyId) continue;

    try {
      const envelope = await encryptTunnelPayload(
        entry.tunnelKey,
        {
          memories,
          roles,
          revision: room.revision,
          activeSessions: leases,
          peerSessionIds,
        },
        room.userScope,
        entry.deviceSessionId,
      );
      for (const sseRes of entry.sseResponses) {
        writeSseEvent(sseRes, 'tunnel:sync', {
          keyId: entry.keyId,
          envelope,
          revision: room.revision,
        });
      }
    } catch {
      // skip broken key, client will re-handshake
    }
  }
}

/**
 * Automatic request-level session tracking middleware hook.
 * Reads X-Pi-Session-Id / X-Pi-Session-Platform / X-Pi-Session-Label from ANY authenticated /api/* request
 * and returns discovery headers so paired sessions find each other automatically without Firestore.
 */
export function attachTunnelHeadersFromRequest(
  userScope: string,
  req: express.Request,
  res: express.Response,
): { allowed: boolean; sessionId: string | null; activeCount: number; peerSessionIds: string[]; revision: number } {
  const sessionId = sanitizeSessionId(req.header('x-pi-session-id'));
  if (!sessionId) {
    return { allowed: true, sessionId: null, activeCount: 0, peerSessionIds: [], revision: 0 };
  }

  const platform = sanitizePlatform(req.header('x-pi-session-platform'));
  const label = sanitizeLabel(req.header('x-pi-session-label'), platform);
  const room = getOrCreateRoom(userScope);
  pruneExpiredSessions(room);

  const now = Date.now();
  const existing = room.sessions.get(sessionId);
  const otherCount = existing ? room.sessions.size - 1 : room.sessions.size;
  const peerSessionIds = Array.from(room.sessions.keys()).filter((id) => id !== sessionId);

  if (!existing && otherCount >= MAX_SIMULTANEOUS_SESSIONS) {
    res.setHeader('X-Pi-Tunnel-Sessions', String(otherCount + 1));
    res.setHeader('X-Pi-Tunnel-Peers', peerSessionIds.join(','));
    res.setHeader('X-Pi-Tunnel-Rev', String(room.revision));
    res.setHeader('X-Pi-Tunnel-Limit-Exceeded', '1');
    return {
      allowed: false,
      sessionId,
      activeCount: otherCount + 1,
      peerSessionIds,
      revision: room.revision,
    };
  }

  if (existing) {
    existing.platform = platform;
    existing.label = label;
    existing.lastSeenAtMs = now;
  } else {
    room.sessions.set(sessionId, {
      deviceSessionId: sessionId,
      platform,
      label,
      lastSeenAtMs: now,
      sseResponses: new Set(),
    });
    // Notify any already-connected peer over SSE so both sessions know instantly
    void broadcastRoomUpdate(room, sessionId);
  }

  res.setHeader('X-Pi-Tunnel-Sessions', String(room.sessions.size));
  res.setHeader('X-Pi-Tunnel-Peers', peerSessionIds.join(','));
  res.setHeader('X-Pi-Tunnel-Rev', String(room.revision));
  res.setHeader('X-Pi-Tunnel-Limit-Exceeded', '0');

  return {
    allowed: true,
    sessionId,
    activeCount: room.sessions.size,
    peerSessionIds,
    revision: room.revision,
  };
}

export function registerSessionTunnelRoutes(
  app: express.Express,
  requireAuthScope: (req: express.Request, res: express.Response) => string | null,
): void {
  // 1. Automatic post-quantum hybrid handshake (ML-KEM-768 + ECDH P-256 -> HKDF-SHA256 -> AES-256-GCM)
  app.post('/api/session-tunnel/handshake', async (req, res) => {
    const userScope = requireAuthScope(req, res);
    if (!userScope) return;

    const body = (req.body || {}) as Record<string, unknown>;
    const sessionId = sanitizeSessionId(body.sessionId ?? req.header('x-pi-session-id'));
    if (!sessionId) {
      res.status(400).json({ ok: false, error: 'Identificador de sesión inválido.' });
      return;
    }

    const platform = sanitizePlatform(body.platform ?? req.header('x-pi-session-platform'));
    const label = sanitizeLabel(body.label ?? req.header('x-pi-session-label'), platform);
    const mlKemPublicKeyB64 = typeof body.mlKemPublicKeyB64 === 'string' ? body.mlKemPublicKeyB64.trim() : '';
    const ecdhPublicKeyB64 = typeof body.ecdhPublicKeyB64 === 'string' ? body.ecdhPublicKeyB64.trim() : '';

    if (!mlKemPublicKeyB64 || !ecdhPublicKeyB64) {
      res.status(400).json({ ok: false, error: 'Faltan claves públicas para el intercambio cuántico.' });
      return;
    }

    const room = getOrCreateRoom(userScope);
    pruneExpiredSessions(room);

    const existing = room.sessions.get(sessionId);
    const otherCount = existing ? room.sessions.size - 1 : room.sessions.size;
    if (!existing && otherCount >= MAX_SIMULTANEOUS_SESSIONS) {
      const leases = toPublicLeases(room);
      res.status(429).json({
        ok: false,
        limitExceeded: true,
        error: 'No es permitido tener 3 o más sesiones abiertas simultáneamente con la misma cuenta.',
        activeSessions: leases,
        peerSessionIds: leases.map((l) => l.deviceSessionId),
        revision: room.revision,
      });
      return;
    }

    try {
      const keyId = `pq_${crypto.randomBytes(12).toString('hex')}`;
      const encapsulated = await serverEncapsulatePqHandshake({
        clientMlKemPublicKeyB64: mlKemPublicKeyB64,
        clientEcdhPublicKeyB64: ecdhPublicKeyB64,
        userScope,
        sessionId,
        keyId,
      });

      const now = Date.now();
      if (existing) {
        existing.platform = platform;
        existing.label = label;
        existing.lastSeenAtMs = now;
        existing.tunnelKey = encapsulated.tunnelKey;
        existing.keyId = keyId;
        existing.keyExpiresAtMs = now + TUNNEL_KEY_TTL_MS;
      } else {
        room.sessions.set(sessionId, {
          deviceSessionId: sessionId,
          platform,
          label,
          lastSeenAtMs: now,
          tunnelKey: encapsulated.tunnelKey,
          keyId,
          keyExpiresAtMs: now + TUNNEL_KEY_TTL_MS,
          sseResponses: new Set(),
        });
      }

      const leases = toPublicLeases(room);
      const peerSessionIds = leases
        .filter((l) => l.deviceSessionId !== sessionId)
        .map((l) => l.deviceSessionId);

      void broadcastRoomUpdate(room, sessionId);

      res.json({
        ok: true,
        algorithm: PQ_TUNNEL_ALGORITHM,
        keyId,
        mlKemCipherTextB64: encapsulated.mlKemCipherTextB64,
        serverEcdhPublicKeyB64: encapsulated.serverEcdhPublicKeyB64,
        activeSessions: leases,
        peerSessionIds,
        revision: room.revision,
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'No se pudo completar el cifrado del túnel.',
      });
    }
  });

  // 2. Encrypted bidirectional Memory & Roles sync
  app.post('/api/session-tunnel/sync', async (req, res) => {
    const userScope = requireAuthScope(req, res);
    if (!userScope) return;

    const body = (req.body || {}) as Record<string, unknown>;
    const sessionId = sanitizeSessionId(body.sessionId ?? req.header('x-pi-session-id'));
    const keyId = typeof body.keyId === 'string' ? body.keyId.trim() : '';
    const envelope = body.envelope as EncryptedTunnelEnvelope | undefined;

    if (!sessionId || !keyId || !envelope) {
      res.status(400).json({ ok: false, error: 'Solicitud de sincronización incompleta.' });
      return;
    }

    const room = getOrCreateRoom(userScope);
    pruneExpiredSessions(room);
    const entry = room.sessions.get(sessionId);

    if (!entry) {
      if (room.sessions.size >= MAX_SIMULTANEOUS_SESSIONS) {
        const leases = toPublicLeases(room);
        res.status(429).json({
          ok: false,
          limitExceeded: true,
          activeSessions: leases,
          error: 'No es permitido tener 3 o más sesiones abiertas simultáneamente.',
        });
        return;
      }
      res.status(409).json({ ok: false, rehandshake: true, error: 'Sesión de túnel reiniciada.' });
      return;
    }

    if (!entry.tunnelKey || entry.keyId !== keyId) {
      res.status(409).json({ ok: false, rehandshake: true, error: 'Se requiere renovar clave del túnel.' });
      return;
    }

    try {
      const decrypted = await decryptTunnelPayload<TunnelSyncPayload>(
        entry.tunnelKey,
        envelope,
        userScope,
        sessionId,
      );

      entry.lastSeenAtMs = Date.now();
      const mergeStats = mergePayloadIntoRoom(room, decrypted);

      const leases = toPublicLeases(room);
      const peerSessionIds = leases
        .filter((l) => l.deviceSessionId !== sessionId)
        .map((l) => l.deviceSessionId);

      if (mergeStats.changed) {
        void broadcastRoomUpdate(room, sessionId);
      }

      const responseEnvelope = await encryptTunnelPayload(
        entry.tunnelKey,
        {
          memories: getRoomMemoriesArray(room),
          roles: getRoomRolesArray(room),
          revision: room.revision,
          activeSessions: leases,
          peerSessionIds,
        },
        userScope,
        sessionId,
      );

      res.json({
        ok: true,
        keyId: entry.keyId,
        revision: room.revision,
        activeSessions: leases,
        peerSessionIds,
        envelope: responseEnvelope,
      });
    } catch {
      res.status(403).json({
        ok: false,
        rehandshake: true,
        error: 'No se pudo autenticar o descifrar el paquete del túnel.',
      });
    }
  });

  // 3. Real-time encrypted push tunnel stream (fetch-based SSE so auth/session IDs stay in headers)
  app.get('/api/session-tunnel/stream', (req, res) => {
    const userScope = requireAuthScope(req, res);
    if (!userScope) return;

    const sessionId = sanitizeSessionId(req.header('x-pi-session-id'));
    if (!sessionId) {
      res.status(400).json({ ok: false, error: 'Falta X-Pi-Session-Id.' });
      return;
    }

    const room = getOrCreateRoom(userScope);
    pruneExpiredSessions(room);
    const entry = room.sessions.get(sessionId);

    if (!entry) {
      if (room.sessions.size >= MAX_SIMULTANEOUS_SESSIONS) {
        res.status(429).json({
          ok: false,
          limitExceeded: true,
          activeSessions: toPublicLeases(room),
        });
        return;
      }
      res.status(409).json({ ok: false, rehandshake: true });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    entry.lastSeenAtMs = Date.now();
    entry.sseResponses.add(res);

    const leases = toPublicLeases(room);
    const peerSessionIds = leases
      .filter((l) => l.deviceSessionId !== sessionId)
      .map((l) => l.deviceSessionId);

    writeSseEvent(res, 'tunnel:status', {
      activeSessions: leases,
      peerSessionIds,
      revision: room.revision,
    });

    const keepAlive = setInterval(() => {
      entry.lastSeenAtMs = Date.now();
      try {
        res.write(': keepalive\n\n');
      } catch {
        // handled on close
      }
    }, 20_000);

    req.on('close', () => {
      clearInterval(keepAlive);
      entry.sseResponses.delete(res);
      entry.lastSeenAtMs = Date.now();
    });
  });

  // 4. Immediate lease release on sign-out / tab close
  app.post('/api/session-tunnel/release', (req, res) => {
    const userScope = requireAuthScope(req, res);
    if (!userScope) return;

    const body = (req.body || {}) as Record<string, unknown>;
    const sessionId = sanitizeSessionId(body.sessionId ?? req.header('x-pi-session-id'));
    if (!sessionId) {
      res.json({ ok: true });
      return;
    }

    const room = rooms.get(userScope);
    if (room) {
      const existing = room.sessions.get(sessionId);
      if (existing) {
        for (const sseRes of existing.sseResponses) {
          try {
            sseRes.end();
          } catch {
            // ignore
          }
        }
        room.sessions.delete(sessionId);
        void broadcastRoomUpdate(room);
      }
    }
    res.json({ ok: true });
  });
}

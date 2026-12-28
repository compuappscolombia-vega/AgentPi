import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import { DEFAULT_CONFIG, DEFAULT_ROLES } from '../data/presetRoles';
import { createAllDefaultConnectorProfiles } from './connectorIsolation';
import { normalizeAppTheme } from './themes';
import type {
  AgentRole,
  AppThemeId,
  ChatMessage,
  ConversationSession,
  MemoryCategory,
  MemoryItem,
  PiControlConfig,
  PiLocalSnapshot,
  RoleVisualStyleId,
  UserProfile,
} from '../types/pi';
import { OperationType, db, handleFirestoreError } from './firebase';

const VALID_STYLES = new Set<RoleVisualStyleId>([
  'sapphire',
  'blueprint',
  'emerald',
  'amber',
  'teal',
  'crimson',
]);

const VALID_MEMORY_CATEGORIES = new Set<MemoryCategory>([
  'preferencias',
  'conocimiento',
  'proyectos',
  'adaptacion',
  'tecnico',
]);

export const DEFAULT_CLOUD_MEMORY_CATEGORIES: MemoryCategory[] = [
  'preferencias',
  'conocimiento',
  'tecnico',
  'proyectos',
  'adaptacion',
];

const VALID_SENTIMENTS = new Set([
  'positivo',
  'analitico',
  'empatico',
  'urgente',
  'critico',
  'neutral',
]);

export function sanitizeFirestoreId(raw: string, fallbackPrefix = 'item'): string {
  const cleaned = (raw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  if (cleaned.length >= 1) return cleaned;
  return `${fallbackPrefix}_${Date.now()}`;
}

function clampString(val: unknown, max: number, fallback = ''): string {
  const str = typeof val === 'string' ? val : fallback;
  return str.slice(0, max);
}

function timestampToMs(ts: unknown, fallback: number): number {
  if (ts && typeof (ts as Timestamp).toMillis === 'function') {
    return (ts as Timestamp).toMillis();
  }
  if (typeof ts === 'number' && Number.isFinite(ts)) {
    return ts;
  }
  return fallback;
}

const CLOUD_ALLOWED_THEMES = new Set<AppThemeId>([
  'light',
  'dark',
  'silver',
  'paper',
  'sage',
  'nord',
  'mint',
  'aurora',
  'sakura',
]);

function toCloudSafeTheme(rawTheme: unknown): AppThemeId {
  const norm = normalizeAppTheme(rawTheme);
  if (CLOUD_ALLOWED_THEMES.has(norm)) return norm;
  if (norm === 'titanium' || norm === 'emerald-glass') return 'silver';
  return 'dark';
}

export function sanitizeConfigForCloud(cfg: PiControlConfig): Record<string, unknown> {
  const aiProvider =
    cfg.aiProvider === 'ollama'
      ? 'ollama'
      : cfg.aiProvider === 'oneai'
        ? 'oneai'
        : cfg.aiProvider === 'webservice'
          ? 'webservice'
          : 'gemini';
  const ollamaConnectionMode =
    cfg.ollamaConnectionMode === 'proxy' || cfg.ollamaConnectionMode === 'browser'
      ? cfg.ollamaConnectionMode
      : 'auto';
  const webservicePlatform =
    cfg.webservicePlatform === 'oneai' ||
    cfg.webservicePlatform === 'anthropic' ||
    cfg.webservicePlatform === 'lmstudio' ||
    cfg.webservicePlatform === 'openwebui' ||
    cfg.webservicePlatform === 'custom-rest'
      ? cfg.webservicePlatform
      : 'openai-compat';
  const reasoningMode =
    cfg.reasoningMode === 'balanced' || cfg.reasoningMode === 'deep'
      ? cfg.reasoningMode
      : 'fast';
  const responseStyle =
    cfg.responseStyle === 'concise' || cfg.responseStyle === 'detailed'
      ? cfg.responseStyle
      : 'balanced';
  const theme = toCloudSafeTheme(cfg.theme);

  const widgetOrder = Array.isArray(cfg.widgetOrder)
    ? cfg.widgetOrder.filter((w) => typeof w === 'string').slice(0, 10)
    : [...DEFAULT_CONFIG.widgetOrder];

  const vis = cfg.visibleWidgets || DEFAULT_CONFIG.visibleWidgets;

  const sanitizeHeadersList = (list: unknown) =>
    Array.isArray(list)
      ? list.slice(0, 12).map((hdr) => {
          const item = (hdr || {}) as Record<string, unknown>;
          const cleanName = clampString(item.name || '', 80);
          const isSensitive = /^(authorization|proxy-authorization|x-api-key|api-key|x-auth-token)$/i.test(
            cleanName.trim(),
          );
          return {
            id: clampString(item.id || '', 80),
            name: cleanName,
            value:
              item.isSecretRef || isSensitive ? '' : clampString(item.value || '', 300),
            isSecretRef: Boolean(item.isSecretRef),
            secretEnvVar: clampString(item.secretEnvVar || '', 80),
            secretPrefix: clampString(item.secretPrefix || '', 32),
            enabled: Boolean(item.enabled),
          };
        })
      : [];

  const normalizeProxyMode = (m: unknown) =>
    m === 'direct' || m === 'custom' ? m : 'inherit';

  const sanitizedConnectorProfiles: Record<string, unknown> = {};
  if (cfg.connectorProfilesByKey && typeof cfg.connectorProfilesByKey === 'object') {
    for (const [k, rawProf] of Object.entries(cfg.connectorProfilesByKey).slice(0, 10)) {
      if (!rawProf || typeof rawProf !== 'object') continue;
      const safeKey = clampString(k, 40);
      sanitizedConnectorProfiles[safeKey] = {
        platform:
          rawProf.platform === 'oneai' ||
          rawProf.platform === 'anthropic' ||
          rawProf.platform === 'lmstudio' ||
          rawProf.platform === 'openwebui' ||
          rawProf.platform === 'custom-rest'
            ? rawProf.platform
            : 'openai-compat',
        baseUrl: clampString(rawProf.baseUrl || '', 300),
        model: clampString(rawProf.model || '', 160),
        secretEnvVar: clampString(rawProf.secretEnvVar || '', 80),
        customPath: clampString(rawProf.customPath || '', 160),
        discoveredModels: Array.isArray(rawProf.discoveredModels)
          ? rawProf.discoveredModels
              .filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
              .slice(0, 60)
              .map((m) => clampString(m, 160))
          : [],
        proxyMode: normalizeProxyMode(rawProf.proxyMode),
        proxyUrl: clampString(rawProf.proxyUrl || '', 300),
        headers: sanitizeHeadersList(rawProf.headers),
      };
    }
  }

  return {
    aiProvider,
    ollamaConnectionMode,
    ollamaUrl: clampString(cfg.ollamaUrl || DEFAULT_CONFIG.ollamaUrl, 300),
    ollamaModel: clampString(cfg.ollamaModel || DEFAULT_CONFIG.ollamaModel, 160),
    ollamaSecretEnvVar: clampString(cfg.ollamaSecretEnvVar ?? 'OLLAMA_API_KEY', 80),
    ollamaProxyMode:
      cfg.ollamaProxyMode === 'inherit' || cfg.ollamaProxyMode === 'custom'
        ? cfg.ollamaProxyMode
        : 'direct',
    ollamaProxyUrl: clampString(cfg.ollamaProxyUrl || '', 300),
    ollamaHeaders: sanitizeHeadersList(cfg.ollamaHeaders),
    ollamaDiscoveredModels: Array.isArray(cfg.ollamaDiscoveredModels)
      ? cfg.ollamaDiscoveredModels
          .filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
          .slice(0, 60)
          .map((m) => clampString(m, 160))
      : [],
    proxyEnabled: Boolean(cfg.proxyEnabled),
    corporateProxyUrl: clampString(cfg.corporateProxyUrl || '', 300),
    webservicePlatform,
    webserviceUrl: clampString(cfg.webserviceUrl || DEFAULT_CONFIG.webserviceUrl, 300),
    webserviceModel: clampString(cfg.webserviceModel || DEFAULT_CONFIG.webserviceModel, 160),
    webserviceSecretEnvVar: clampString(cfg.webserviceSecretEnvVar || '', 80),
    webserviceCustomPath: clampString(cfg.webserviceCustomPath || '', 160),
    savedConnectors: Array.isArray(cfg.savedConnectors)
      ? cfg.savedConnectors.slice(0, 200).map((conn) => ({
          id: clampString(conn.id || '', 80),
          name: clampString(conn.name || '', 120),
          platform:
            conn.platform === 'oneai' ||
            conn.platform === 'anthropic' ||
            conn.platform === 'lmstudio' ||
            conn.platform === 'openwebui' ||
            conn.platform === 'custom-rest'
              ? conn.platform
              : 'openai-compat',
          baseUrl: clampString(conn.baseUrl || '', 300),
          model: clampString(conn.model || '', 160),
          secretEnvVar: clampString(conn.secretEnvVar || '', 80),
          customPath: clampString(conn.customPath || '', 160),
          discoveredModels: Array.isArray(conn.discoveredModels)
            ? conn.discoveredModels
                .filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
                .slice(0, 60)
                .map((m) => clampString(m, 160))
            : [],
          proxyMode: normalizeProxyMode(conn.proxyMode),
          proxyUrl: clampString(conn.proxyUrl || '', 300),
          headers: sanitizeHeadersList(conn.headers),
          createdAt: Number(conn.createdAt || Date.now()),
        }))
      : [],
    activeSavedConnectorId: clampString(cfg.activeSavedConnectorId || '', 80),
    connectorProfilesByKey: sanitizedConnectorProfiles,
    discoveredWebserviceModels: Array.isArray(cfg.discoveredWebserviceModels)
      ? cfg.discoveredWebserviceModels
          .filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
          .slice(0, 60)
          .map((m) => clampString(m, 160))
      : [],
    activeMediaEngine: clampString(cfg.activeMediaEngine || 'pollinations', 40),
    savedMcpServers: Array.isArray(cfg.savedMcpServers)
      ? cfg.savedMcpServers.slice(0, 20).map((srv) => ({
          id: clampString(srv.id || '', 80),
          name: clampString(srv.name || '', 120),
          serverUrl: clampString(srv.serverUrl || '', 300),
          command: clampString(srv.command || '', 300),
          transport:
            srv.transport === 'streamable-http' ||
            srv.transport === 'sse' ||
            srv.transport === 'stdio'
              ? srv.transport
              : 'auto',
          authMode: clampString(srv.authMode || 'none', 20),
          secretEnvVar: clampString(srv.secretEnvVar || '', 80),
          useCorporateProxy: Boolean(srv.useCorporateProxy),
          validatedAt: typeof srv.validatedAt === 'number' ? srv.validatedAt : undefined,
          lastServerInfo: clampString(srv.lastServerInfo || '', 120),
          lastToolsCount:
            typeof srv.lastToolsCount === 'number' ? srv.lastToolsCount : undefined,
          lastStatus:
            srv.lastStatus === 'active' || srv.lastStatus === 'inactive'
              ? srv.lastStatus
              : undefined,
          lastCheckedAt:
            typeof srv.lastCheckedAt === 'number' ? srv.lastCheckedAt : undefined,
          lastLatencyMs:
            typeof srv.lastLatencyMs === 'number' ? srv.lastLatencyMs : undefined,
          lastError: srv.lastError ? clampString(srv.lastError, 240) : undefined,
          lastTools: Array.isArray(srv.lastTools)
            ? srv.lastTools.slice(0, 40).map((t) => ({
                name: clampString(t.name || '', 120),
                description: t.description ? clampString(t.description, 200) : undefined,
                paramCount: typeof t.paramCount === 'number' ? t.paramCount : undefined,
              }))
            : undefined,
          createdAt: Number(srv.createdAt || Date.now()),
        }))
      : [],
    proxyAuthHeaders: sanitizeHeadersList(cfg.proxyAuthHeaders),
    webserviceHeaderName: clampString(cfg.webserviceHeaderName || '', 80),
    webserviceHeaderValue: clampString(cfg.webserviceHeaderValue || '', 300),
    reasoningMode,
    responseStyle,
    autoLearnMemory: Boolean(cfg.autoLearnMemory),
    maxInjectedMemories: Math.min(20, Math.max(0, Number(cfg.maxInjectedMemories ?? 6))),
    ecoContextPruning: Boolean(cfg.ecoContextPruning),
    cloudMemoryCategories: Array.isArray(cfg.cloudMemoryCategories)
      ? Array.from(
          new Set(
            cfg.cloudMemoryCategories.filter((c): c is MemoryCategory =>
              VALID_MEMORY_CATEGORIES.has(c as MemoryCategory),
            ),
          ),
        ).slice(0, 10)
      : [...DEFAULT_CLOUD_MEMORY_CATEGORIES],
    voiceLanguage: clampString(cfg.voiceLanguage || 'auto', 16),
    autoSpeakReplies: Boolean(cfg.autoSpeakReplies),
    voiceRate: Math.min(1.5, Math.max(0.75, Number(cfg.voiceRate ?? 1.05))),
    voicePitch: Math.min(1.25, Math.max(0.75, Number(cfg.voicePitch ?? 1.0))),
    continuousVoiceMode: Boolean(cfg.continuousVoiceMode),
    authorizedPrincipals: Array.isArray(cfg.authorizedPrincipals)
      ? Array.from(
          new Set(
            cfg.authorizedPrincipals
              .map((p) => clampString(String(p || '').trim(), 80))
              .filter(Boolean),
          ),
        ).slice(0, 12)
      : ['Director General CEO DiegoM', 'Diego Monroy'],
    ownerRecognitionHint: clampString(
      typeof cfg.ownerRecognitionHint === 'string' ? cfg.ownerRecognitionHint : '',
      400,
    ),
    userNotes: clampString(cfg.userNotes || '', 4000),
    theme,
    customLogoDataUrl:
      typeof cfg.customLogoDataUrl === 'string' &&
      cfg.customLogoDataUrl.trim() &&
      !cfg.customLogoDataUrl.startsWith('data:')
        ? clampString(cfg.customLogoDataUrl.trim(), 300)
        : '',
    webAgentEnabled: cfg.webAgentEnabled !== false,
    lowGraphicsMode: Boolean(cfg.lowGraphicsMode),
    iconStyle: cfg.iconStyle === 'flat' ? 'flat' : '3d',
    controlPanelOpen: Boolean(cfg.controlPanelOpen),
    sessionsSidebarOpen: cfg.sessionsSidebarOpen !== false,
    widgetOrder,
    visibleWidgets: {
      role: Boolean(vis.role),
      reasoning: Boolean(vis.reasoning),
      memory: Boolean(vis.memory),
      voice: Boolean(vis.voice),
      notes: Boolean(vis.notes),
    },
  };
}

function buildRolePayload(uid: string, role: AgentRole, isCreate: boolean) {
  const prompts = Array.isArray(role.starterPrompts)
    ? role.starterPrompts.filter((p) => typeof p === 'string' && p.trim()).slice(0, 8)
    : [];
  const base: Record<string, unknown> = {
    ownerId: uid,
    title: clampString(role.title.trim() || 'Rol', 120),
    domain: clampString(role.domain || 'General', 160),
    instructions: clampString(role.instructions.trim() || 'Asiste al usuario con precisión.', 4000),
    tone: clampString(role.tone || 'Claro y resolutivo', 200),
    starterPrompts: prompts.map((p) => p.slice(0, 300)),
    isCustom: Boolean(role.isCustom),
    updatedAt: serverTimestamp(),
  };
  if (role.visualStyle && VALID_STYLES.has(role.visualStyle)) {
    base.visualStyle = role.visualStyle;
  }
  if (isCreate) {
    base.createdAt = serverTimestamp();
  }
  return base;
}

function buildMemoryPayload(uid: string, mem: MemoryItem, isCreate: boolean) {
  const category: MemoryCategory = VALID_MEMORY_CATEGORIES.has(mem.category)
    ? mem.category
    : 'conocimiento';
  const base: Record<string, unknown> = {
    ownerId: uid,
    content: clampString(mem.content.trim() || 'Recuerdo', 1000),
    category,
    importance: Math.min(5, Math.max(1, Math.round(Number(mem.importance || 3)))),
    pinned: Boolean(mem.pinned),
    sourceRole: clampString(mem.sourceRole || 'General', 120),
    origin: mem.origin === 'manual' ? 'manual' : 'auto',
    reinforcements: Math.min(100000, Math.max(1, Math.round(Number(mem.reinforcements || 1)))),
    lastUsedAt: Math.max(0, Number(mem.lastUsedAt || Date.now())),
    updatedAt: serverTimestamp(),
  };
  if (isCreate) {
    base.createdAt = serverTimestamp();
  }
  return base;
}

function buildSessionPayload(uid: string, session: ConversationSession, isCreate: boolean) {
  const safeRoleId = sanitizeFirestoreId(session.roleId || DEFAULT_ROLES[0].id, 'role');
  const safeRoleIds = Array.from(
    new Set(
      (Array.isArray(session.roleIds) && session.roleIds.length > 0
        ? session.roleIds
        : [safeRoleId]
      ).map((id) => sanitizeFirestoreId(id, 'role')),
    ),
  ).slice(0, 5);

  const base: Record<string, unknown> = {
    ownerId: uid,
    title: clampString(session.title.trim() || 'Nueva conversación', 200),
    roleId: safeRoleId,
    roleTitle: clampString(session.roleTitle.trim() || 'Asistente', 120),
    roleIds: safeRoleIds.length > 0 ? safeRoleIds : [safeRoleId],
    updatedAt: serverTimestamp(),
  };
  if (isCreate) {
    base.createdAt = serverTimestamp();
  }
  return base;
}

function buildMessagePayload(
  uid: string,
  sessionId: string,
  msg: ChatMessage,
  isCreate: boolean,
) {
  const base: Record<string, unknown> = {
    ownerId: uid,
    sessionId,
    role: msg.role === 'assistant' ? 'assistant' : 'user',
    content: clampString(msg.content || '', 32000),
    timestampMs: Math.max(0, Number(msg.timestamp || Date.now())),
    updatedAt: serverTimestamp(),
  };
  if (typeof msg.latencyMs === 'number' && msg.latencyMs >= 0) {
    base.latencyMs = Math.round(msg.latencyMs);
  }
  if (msg.modelUsed) {
    base.modelUsed = clampString(msg.modelUsed, 120);
  }
  if (msg.roleId) {
    base.roleId = sanitizeFirestoreId(msg.roleId, 'role');
  }
  if (msg.roleTitle) {
    base.roleTitle = clampString(msg.roleTitle, 120);
  }
  if (typeof msg.memoriesUsed === 'number' && msg.memoriesUsed >= 0) {
    base.memoriesUsed = Math.round(msg.memoriesUsed);
  }
  if (msg.inputMode === 'voice' || msg.inputMode === 'text') {
    base.inputMode = msg.inputMode;
  }
  if (msg.sentiment && VALID_SENTIMENTS.has(msg.sentiment)) {
    base.sentiment = msg.sentiment;
  }
  if (isCreate) {
    base.createdAt = serverTimestamp();
  }
  return base;
}

export interface CloudWorkspaceResult {
  profile: UserProfile;
  snapshot: PiLocalSnapshot;
  isNewAccount: boolean;
}

export async function loadOrCreateCloudWorkspace(
  user: User,
  seedSnapshot: PiLocalSnapshot,
): Promise<CloudWorkspaceResult> {
  const uid = sanitizeFirestoreId(user.uid, 'user');
  const userPath = `users/${uid}`;
  const privatePath = `users/${uid}/private/account`;
  const userRef = doc(db, 'users', uid);
  const privateRef = doc(db, 'users', uid, 'private', 'account');

  let userSnap;
  try {
    userSnap = await getDoc(userRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, userPath);
  }

  const displayName = clampString(
    user.displayName || user.email?.split('@')[0] || 'Usuario Agent',
    120,
  );
  const email = clampString(user.email || `${uid}@cloud.local`, 254);

  if (!userSnap.exists()) {
    // Brand-new Cloud account starts strictly clean & isolated per user:
    // never inherit another user's or guest's APIs, MCP servers, connectors, or memories.
    const rolesToSeed = DEFAULT_ROLES;
    const activeRoleId = sanitizeFirestoreId(rolesToSeed[0].id, 'role');
    const cleanSession: ConversationSession = {
      id: `sess_${Date.now()}`,
      title: 'Nueva conversación',
      roleId: activeRoleId,
      roleTitle: rolesToSeed[0].title,
      roleIds: [activeRoleId],
      messages: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    const sessionsToSeed: ConversationSession[] = [cleanSession];
    const activeSessionId = sanitizeFirestoreId(cleanSession.id, 'sess');
    const preferredTheme = normalizeAppTheme(seedSnapshot.config?.theme);
    const cloudSafeTheme = toCloudSafeTheme(preferredTheme);
    const cleanConfig: PiControlConfig = {
      ...DEFAULT_CONFIG,
      aiProvider: 'gemini',
      theme: preferredTheme,
      reasoningMode: seedSnapshot.config?.reasoningMode || DEFAULT_CONFIG.reasoningMode,
      responseStyle: seedSnapshot.config?.responseStyle || DEFAULT_CONFIG.responseStyle,
      voiceLanguage: seedSnapshot.config?.voiceLanguage || DEFAULT_CONFIG.voiceLanguage,
      controlPanelOpen:
        seedSnapshot.config?.controlPanelOpen ?? DEFAULT_CONFIG.controlPanelOpen,
      cloudMemoryCategories:
        Array.isArray(seedSnapshot.config?.cloudMemoryCategories) &&
        seedSnapshot.config.cloudMemoryCategories.length > 0
          ? seedSnapshot.config.cloudMemoryCategories
          : [...DEFAULT_CLOUD_MEMORY_CATEGORIES],
      savedConnectors: [],
      activeSavedConnectorId: '',
      savedMediaConnectors: [],
      savedMcpServers: [],
      proxyAuthHeaders: [],
      ollamaHeaders: [],
      ollamaDiscoveredModels: [],
      discoveredWebserviceModels: [],
      webserviceHeaderName: '',
      webserviceHeaderValue: '',
      userNotes: '',
      connectorProfilesByKey: createAllDefaultConnectorProfiles(),
    };

    try {
      await setDoc(userRef, {
        uid,
        displayName,
        bio: '',
        preferredTheme: cloudSafeTheme,
        activeRoleId,
        activeSessionId,
        config: sanitizeConfigForCloud(cleanConfig),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, userPath);
    }

    try {
      await setDoc(privateRef, {
        uid,
        email,
        createdAt: serverTimestamp(),
        lastLoginAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, privatePath);
    }

    // Seed clean default roles and an empty starter session
    const operations: Array<{ ref: ReturnType<typeof doc>; data: Record<string, unknown> }> = [];
    for (const r of rolesToSeed) {
      const rid = sanitizeFirestoreId(r.id, 'role');
      operations.push({
        ref: doc(db, 'users', uid, 'roles', rid),
        data: buildRolePayload(uid, r, true),
      });
    }
    for (const s of sessionsToSeed) {
      const sid = sanitizeFirestoreId(s.id, 'sess');
      operations.push({
        ref: doc(db, 'users', uid, 'sessions', sid),
        data: buildSessionPayload(uid, s, true),
      });
    }

    try {
      for (let i = 0; i < operations.length; i += 400) {
        const batch = writeBatch(db);
        const chunk = operations.slice(i, i + 400);
        for (const op of chunk) {
          batch.set(op.ref, op.data);
        }
        await batch.commit();
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
    }

    const now = Date.now();
    return {
      isNewAccount: true,
      profile: {
        id: uid,
        name: displayName,
        email,
        bio: '',
        preferredTheme,
        createdAt: now,
        lastLoginAt: now,
        authSource: 'cloud',
        photoURL: user.photoURL || undefined,
      },
      snapshot: {
        version: 1,
        exportedAt: now,
        activeRoleId,
        activeSessionId,
        roles: rolesToSeed,
        memories: [],
        sessions: sessionsToSeed,
        config: cleanConfig,
      },
    };
  }

  // Existing cloud user: update lastLoginAt & load all collections
  const userData = userSnap.data() as Record<string, unknown>;
  let privateCreatedAt = Date.now();
  let lastLoginAt = Date.now();

  try {
    const privSnap = await getDoc(privateRef);
    if (privSnap.exists()) {
      const privData = privSnap.data() as Record<string, unknown>;
      privateCreatedAt = timestampToMs(privData.createdAt, privateCreatedAt);
      await updateDoc(privateRef, {
        email,
        lastLoginAt: serverTimestamp(),
      });
    } else {
      await setDoc(privateRef, {
        uid,
        email,
        createdAt: serverTimestamp(),
        lastLoginAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, privatePath);
  }

  // Query roles (must include where('ownerId', '==', uid) per security rules)
  const rolesPath = `users/${uid}/roles`;
  let roles: AgentRole[] = [];
  try {
    const rolesSnap = await getDocs(
      query(collection(db, 'users', uid, 'roles'), where('ownerId', '==', uid)),
    );
    roles = rolesSnap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        title: String(data.title || 'Rol'),
        domain: String(data.domain || 'General'),
        instructions: String(data.instructions || ''),
        tone: String(data.tone || ''),
        starterPrompts: Array.isArray(data.starterPrompts)
          ? (data.starterPrompts as string[])
          : [],
        visualStyle: data.visualStyle as RoleVisualStyleId | undefined,
        isCustom: Boolean(data.isCustom),
        updatedAt: timestampToMs(data.updatedAt, Date.now()),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, rolesPath);
  }

  // Query memories
  const memoriesPath = `users/${uid}/memories`;
  let memories: MemoryItem[] = [];
  try {
    const memSnap = await getDocs(
      query(collection(db, 'users', uid, 'memories'), where('ownerId', '==', uid)),
    );
    memories = memSnap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        content: String(data.content || ''),
        category: (data.category as MemoryCategory) || 'conocimiento',
        importance: Number(data.importance ?? 3),
        pinned: Boolean(data.pinned),
        sourceRole: String(data.sourceRole || 'General'),
        origin: data.origin === 'manual' ? 'manual' : 'auto',
        reinforcements: Number(data.reinforcements ?? 1),
        createdAt: timestampToMs(data.createdAt, Date.now()),
        lastUsedAt: Number(data.lastUsedAt ?? Date.now()),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, memoriesPath);
  }

  // Query sessions & each session's messages subcollection
  const sessionsPath = `users/${uid}/sessions`;
  let sessions: ConversationSession[] = [];
  try {
    const sessSnap = await getDocs(
      query(collection(db, 'users', uid, 'sessions'), where('ownerId', '==', uid)),
    );
    sessions = await Promise.all(
      sessSnap.docs.map(async (d) => {
        const data = d.data() as Record<string, unknown>;
        const msgPath = `users/${uid}/sessions/${d.id}/messages`;
        let msgs: ChatMessage[] = [];
        try {
          const msgSnap = await getDocs(
            query(
              collection(db, 'users', uid, 'sessions', d.id, 'messages'),
              where('ownerId', '==', uid),
            ),
          );
          msgs = msgSnap.docs
            .map((md) => {
              const mdata = md.data() as Record<string, unknown>;
              return {
                id: md.id,
                role: (mdata.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
                content: String(mdata.content || ''),
                timestamp: Number(mdata.timestampMs ?? timestampToMs(mdata.createdAt, Date.now())),
                latencyMs: typeof mdata.latencyMs === 'number' ? mdata.latencyMs : undefined,
                modelUsed: typeof mdata.modelUsed === 'string' ? mdata.modelUsed : undefined,
                roleId: typeof mdata.roleId === 'string' ? mdata.roleId : undefined,
                roleTitle: typeof mdata.roleTitle === 'string' ? mdata.roleTitle : undefined,
                memoriesUsed:
                  typeof mdata.memoriesUsed === 'number' ? mdata.memoriesUsed : undefined,
                inputMode: (
                  mdata.inputMode === 'voice'
                    ? 'voice'
                    : mdata.inputMode === 'text'
                      ? 'text'
                      : undefined
                ) as ChatMessage['inputMode'],
                sentiment: mdata.sentiment as ChatMessage['sentiment'],
              };
            })
            .sort((a, b) => a.timestamp - b.timestamp);
        } catch (err) {
          handleFirestoreError(err, OperationType.LIST, msgPath);
        }

        const roleId = String(data.roleId || roles[0]?.id || DEFAULT_ROLES[0].id);
        return {
          id: d.id,
          title: String(data.title || 'Conversación'),
          roleId,
          roleTitle: String(data.roleTitle || 'Asistente'),
          roleIds: Array.isArray(data.roleIds) && data.roleIds.length > 0
            ? (data.roleIds as string[]).slice(0, 5)
            : [roleId],
          messages: msgs,
          createdAt: timestampToMs(data.createdAt, Date.now()),
          updatedAt: timestampToMs(data.updatedAt, Date.now()),
        };
      }),
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, sessionsPath);
  }

  const finalRoles = roles.length > 0 ? roles : DEFAULT_ROLES;
  const preferredTheme = normalizeAppTheme(userData.preferredTheme);
  const rawCloudConfig = (userData.config as Partial<PiControlConfig>) || {};
  const mergedConfig: PiControlConfig = {
    ...DEFAULT_CONFIG,
    ...rawCloudConfig,
    connectorProfilesByKey: {
      ...createAllDefaultConnectorProfiles(),
      ...(rawCloudConfig.connectorProfilesByKey || {}),
    },
  };

  const finalSessions =
    sessions.length > 0
      ? sessions
      : [
          {
            id: `sess_${Date.now()}`,
            title: 'Nueva conversación',
            roleId: finalRoles[0].id,
            roleTitle: finalRoles[0].title,
            roleIds: [finalRoles[0].id],
            messages: [],
            createdAt: Date.now(),
            updatedAt: Date.now(),
          },
        ];

  return {
    isNewAccount: false,
    profile: {
      id: uid,
      name: String(userData.displayName || displayName),
      email,
      bio: String(userData.bio || ''),
      preferredTheme,
      createdAt: timestampToMs(userData.createdAt, privateCreatedAt),
      lastLoginAt,
      authSource: 'cloud',
      photoURL: user.photoURL || undefined,
    },
    snapshot: {
      version: 1,
      exportedAt: Date.now(),
      activeRoleId: String(userData.activeRoleId || finalRoles[0].id),
      activeSessionId: String(userData.activeSessionId || finalSessions[0].id),
      roles: finalRoles,
      memories,
      sessions: finalSessions,
      config: mergedConfig,
    },
  };
}

export async function updateCloudUserHeader(
  uid: string,
  patch: {
    displayName?: string;
    bio?: string;
    preferredTheme?: AppThemeId;
    activeRoleId?: string;
    activeSessionId?: string;
    config?: PiControlConfig;
  },
): Promise<void> {
  const safeUid = sanitizeFirestoreId(uid, 'user');
  const path = `users/${safeUid}`;
  const ref = doc(db, 'users', safeUid);
  const updateBody: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (patch.displayName !== undefined) {
    updateBody.displayName = clampString(patch.displayName.trim() || 'Usuario', 120);
  }
  if (patch.bio !== undefined) {
    updateBody.bio = clampString(patch.bio.trim(), 500);
  }
  if (patch.preferredTheme !== undefined) {
    updateBody.preferredTheme = toCloudSafeTheme(patch.preferredTheme);
  }
  if (patch.activeRoleId !== undefined) {
    updateBody.activeRoleId = sanitizeFirestoreId(patch.activeRoleId, 'role');
  }
  if (patch.activeSessionId !== undefined) {
    updateBody.activeSessionId = sanitizeFirestoreId(patch.activeSessionId, 'sess');
  }
  if (patch.config !== undefined) {
    updateBody.config = sanitizeConfigForCloud(patch.config);
  }

  try {
    await updateDoc(ref, updateBody);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function upsertCloudRole(
  uid: string,
  role: AgentRole,
  isNew: boolean,
): Promise<void> {
  const safeUid = sanitizeFirestoreId(uid, 'user');
  const rid = sanitizeFirestoreId(role.id, 'role');
  const path = `users/${safeUid}/roles/${rid}`;
  const ref = doc(db, 'users', safeUid, 'roles', rid);
  try {
    if (isNew) {
      await setDoc(ref, buildRolePayload(safeUid, role, true));
    } else {
      const { ownerId: _o, ...rest } = buildRolePayload(safeUid, role, false);
      void _o;
      await updateDoc(ref, rest);
    }
  } catch (err) {
    handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function removeCloudRole(uid: string, roleId: string): Promise<void> {
  const safeUid = sanitizeFirestoreId(uid, 'user');
  const rid = sanitizeFirestoreId(roleId, 'role');
  const path = `users/${safeUid}/roles/${rid}`;
  try {
    await deleteDoc(doc(db, 'users', safeUid, 'roles', rid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function upsertCloudMemory(
  uid: string,
  mem: MemoryItem,
  isNew: boolean,
): Promise<void> {
  const safeUid = sanitizeFirestoreId(uid, 'user');
  const mid = sanitizeFirestoreId(mem.id, 'mem');
  const path = `users/${safeUid}/memories/${mid}`;
  const ref = doc(db, 'users', safeUid, 'memories', mid);
  try {
    if (isNew) {
      await setDoc(ref, buildMemoryPayload(safeUid, mem, true));
    } else {
      const { ownerId: _o, ...rest } = buildMemoryPayload(safeUid, mem, false);
      void _o;
      await updateDoc(ref, rest);
    }
  } catch (err) {
    handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function removeCloudMemory(uid: string, memoryId: string): Promise<void> {
  const safeUid = sanitizeFirestoreId(uid, 'user');
  const mid = sanitizeFirestoreId(memoryId, 'mem');
  const path = `users/${safeUid}/memories/${mid}`;
  try {
    await deleteDoc(doc(db, 'users', safeUid, 'memories', mid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function upsertCloudSession(
  uid: string,
  session: ConversationSession,
  isNew: boolean,
): Promise<void> {
  const safeUid = sanitizeFirestoreId(uid, 'user');
  const sid = sanitizeFirestoreId(session.id, 'sess');
  const path = `users/${safeUid}/sessions/${sid}`;
  const ref = doc(db, 'users', safeUid, 'sessions', sid);
  try {
    if (isNew) {
      await setDoc(ref, buildSessionPayload(safeUid, session, true));
    } else {
      const { ownerId: _o, ...rest } = buildSessionPayload(safeUid, session, false);
      void _o;
      await updateDoc(ref, rest);
    }
  } catch (err) {
    handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function removeCloudSession(uid: string, sessionId: string): Promise<void> {
  const safeUid = sanitizeFirestoreId(uid, 'user');
  const sid = sanitizeFirestoreId(sessionId, 'sess');
  const msgPath = `users/${safeUid}/sessions/${sid}/messages`;
  try {
    const msgsSnap = await getDocs(
      query(
        collection(db, 'users', safeUid, 'sessions', sid, 'messages'),
        where('ownerId', '==', safeUid),
      ),
    );
    const batch = writeBatch(db);
    for (const d of msgsSnap.docs) {
      batch.delete(d.ref);
    }
    batch.delete(doc(db, 'users', safeUid, 'sessions', sid));
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, msgPath);
  }
}

export async function upsertCloudMessage(
  uid: string,
  session: ConversationSession,
  msg: ChatMessage,
  isNew: boolean,
): Promise<void> {
  const safeUid = sanitizeFirestoreId(uid, 'user');
  const sid = sanitizeFirestoreId(session.id, 'sess');
  const mid = sanitizeFirestoreId(msg.id, 'msg');
  const sessionRef = doc(db, 'users', safeUid, 'sessions', sid);
  const msgRef = doc(db, 'users', safeUid, 'sessions', sid, 'messages', mid);
  const path = `users/${safeUid}/sessions/${sid}/messages/${mid}`;

  try {
    // Ensure parent session exists for Master Gate rule
    const sessSnap = await getDoc(sessionRef);
    if (!sessSnap.exists()) {
      await setDoc(sessionRef, buildSessionPayload(safeUid, session, true));
    }
    if (isNew) {
      await setDoc(msgRef, buildMessagePayload(safeUid, sid, msg, true));
    } else {
      const existingMsg = await getDoc(msgRef);
      if (!existingMsg.exists()) {
        await setDoc(msgRef, buildMessagePayload(safeUid, sid, msg, true));
      } else {
        const payload = buildMessagePayload(safeUid, sid, msg, false);
        const patch: Record<string, unknown> = {
          content: payload.content,
          updatedAt: serverTimestamp(),
        };
        if (payload.latencyMs !== undefined) patch.latencyMs = payload.latencyMs;
        if (payload.modelUsed !== undefined) patch.modelUsed = payload.modelUsed;
        if (payload.memoriesUsed !== undefined) patch.memoriesUsed = payload.memoriesUsed;
        if (payload.sentiment !== undefined) patch.sentiment = payload.sentiment;
        await updateDoc(msgRef, patch);
      }
    }
  } catch (err) {
    handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function wipeCloudUserData(uid: string): Promise<void> {
  const safeUid = sanitizeFirestoreId(uid, 'user');
  try {
    const [rolesSnap, memSnap, sessSnap] = await Promise.all([
      getDocs(query(collection(db, 'users', safeUid, 'roles'), where('ownerId', '==', safeUid))),
      getDocs(query(collection(db, 'users', safeUid, 'memories'), where('ownerId', '==', safeUid))),
      getDocs(query(collection(db, 'users', safeUid, 'sessions'), where('ownerId', '==', safeUid))),
    ]);

    const refsToDelete = [
      ...rolesSnap.docs.map((d) => d.ref),
      ...memSnap.docs.map((d) => d.ref),
    ];

    for (const s of sessSnap.docs) {
      const mSnap = await getDocs(
        query(
          collection(db, 'users', safeUid, 'sessions', s.id, 'messages'),
          where('ownerId', '==', safeUid),
        ),
      );
      for (const m of mSnap.docs) refsToDelete.push(m.ref);
      refsToDelete.push(s.ref);
    }

    for (let i = 0; i < refsToDelete.length; i += 400) {
      const batch = writeBatch(db);
      for (const ref of refsToDelete.slice(i, i + 400)) {
        batch.delete(ref);
      }
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `users/${safeUid}`);
  }
}

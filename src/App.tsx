import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
} from 'firebase/auth';
import { BookOpen, KeyRound, Plug, Server, ShieldCheck, X } from 'lucide-react';
import { PIAGENT_DISPLAY_VERSION, PIAGENT_VERSION } from './lib/appVersion';
import { persistMonotonicSystemVersion } from './lib/versionGuard';
import { mergeImportedBoardroomProjects } from './lib/boardroomExport';
import { ChatWorkspace } from './components/ChatWorkspace';
import { ControlPanel } from './components/ControlPanel';
import { BoardroomView, type BoardroomEscalationRequest } from './components/BoardroomView';
import { ManualView } from './components/ManualView';
import { MediaStudioView } from './components/MediaStudioView';
import { MemoryView } from './components/MemoryView';
import { ProfileAuthView } from './components/ProfileAuthView';
import { RolesView } from './components/RolesView';
import { Sidebar } from './components/Sidebar';
import { ThemePicker } from './components/ThemePicker';
import { TopBar } from './components/TopBar';
import { PwaUpdateBanner } from './components/PwaUpdateBanner';
import { VaultLockScreen } from './components/VaultLockScreen';
import { WebAgentModal } from './components/WebAgentModal';
import { ConcurrentSessionBlockedModal } from './components/ConcurrentSessionBlockedModal';
import { PushToastStack } from './components/PushNotificationCenter';
import { emitPushNotification } from './lib/pushNotifications';
import { formatZipBytes } from './lib/projectZipClient';
import { DEFAULT_CONFIG, DEFAULT_ROLES, DIRECTOR_GENERAL_ROLE } from './data/presetRoles';
import { useVoiceEngine } from './hooks/useVoiceEngine';
import {
  auth,
  ensureFirestoreNetworkReady,
  googleProvider,
  isFirestoreNetworkAvailable,
} from './lib/firebase';
import {
  DEFAULT_CLOUD_MEMORY_CATEGORIES,
  loadOrCreateCloudWorkspace,
  removeCloudMemory,
  removeCloudRole,
  removeCloudSession,
  sanitizeConfigForCloud,
  updateCloudUserHeader,
  upsertCloudMemory,
  upsertCloudMessage,
  upsertCloudRole,
  upsertCloudSession,
  wipeCloudUserData,
} from './lib/cloudVault';
import {
  getActiveProfile,
  getLocalAccountExportCredentials,
  hydrateLocalAccountsFromDiskIfNeeded,
  loginLocalAccount,
  logoutLocalAccount,
  registerLocalAccount,
  restoreProfileFromSnapshot,
  updateLocalProfileMetadata,
} from './lib/localAuth';
import {
  clearAllLocalVault,
  estimateSnapshotSizeKB,
  loadEncryptedEnvelope,
  loadPlainSnapshot,
  lockVaultWithPassphrase,
  savePlainSnapshot,
  savePlainSnapshotSyncMirror,
  unlockVaultWithPassphrase,
} from './lib/localVault';
import {
  buildAutoResearchQuery,
  extractLocalProcessMemories,
  mergeLearnedMemories,
  parseLocalCommand,
  retrieveRelevantMemories,
} from './lib/memoryEngine';
import {
  createAllDefaultConnectorProfiles,
  getEffectiveChatConnector,
  getEffectiveOllamaConfig,
  mergeConfigPreservingApis,
  resolveConnectorNetworkConfig,
} from './lib/connectorIsolation';
import {
  apiFetch,
  clearActiveUserSessionScope,
  setActiveUserSessionScope,
} from './lib/activeUserSession';
import {
  extractOllamaMemories,
  normalizeOllamaUrl,
  streamOllamaChat,
  streamWebserviceChat,
} from './lib/ollamaClient';
import { downloadConversationMarkdown } from './lib/markdownExport';
import { downloadConversationPdf } from './lib/pdfDeliverableGenerator';
import { downloadSessionSummaryPdf } from './lib/sessionSummaryPdf';
import { downloadSessionArchiveZip } from './lib/sessionZipExport';
import { generateCorporateReportPdf } from './lib/corporateReportPdf';
import {
  claimOrHeartbeatLocalSession,
  createSessionBroadcastChannel,
  getOrCreateDeviceSessionId,
  HEARTBEAT_INTERVAL_MS,
  mergeMemoriesBidirectional,
  mergeRolesBidirectional,
  openEncryptedTunnelStream,
  postSessionBroadcast,
  releaseLocalSession,
  releaseTunnelSession,
  syncThroughEncryptedTunnel,
  type ActiveSessionLease,
} from './lib/sessionGuard';
import type { TunnelHeaderSignal } from './lib/activeUserSession';
import {
  fetchPcWorkspaceSnapshot,
  savePcWorkspaceSnapshot,
} from './lib/pcVaultClient';
import { PI_ASSETS } from './lib/pdfManualGenerator';
import { getRoleVisualTheme } from './lib/roleTheme';
import { detectMessageSentiment } from './lib/sentimentEngine';
import { applyThemeToDocument, isValidAppTheme } from './lib/themes';
import {
  analyzeWebIntentAndDocs,
  browseWebUrl,
  executeDocumentedIntegration,
  extractWebResearchLearnings,
  parseIntegrationPlanFromText,
  runSingleModelCompletion,
  searchWeb,
} from './lib/webAgentEngine';
import {
  executeMcpChatMentions,
  resolveAutoMcpTargets,
  resolveMcpMentionsInText,
} from './lib/mcpChatOrchestrator';
import type { SharedCliLearnedMemory } from './lib/boardroomCliClient';
import type {
  AgentRole,
  ApiConnectorProfile,
  AppThemeId,
  AutoLearnMessageType,
  AutoLearnMode,
  BoardroomMessage,
  BoardroomProject,
  ChatAttachment,
  ChatMessage,
  ConversationSession,
  ExportedUserProfileRecord,
  GeneratedMediaItem,
  MemoryCategory,
  MemoryItem,
  PiControlConfig,
  PiLocalSnapshot,
  UserProfile,
  WebAgentLogStep,
  WebBrowseResult,
  WorkspaceView,
} from './types/pi';

function formatGoogleAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  const msg = err instanceof Error ? err.message : String(err || '');
  if (code === 'auth/popup-blocked') {
    return 'La ventana emergente de Google fue bloqueada. Usa el botón «Modo redirección directa (PC)» debajo.';
  }
  if (code === 'auth/popup-closed-by-user') {
    return 'Cerraste la ventana de Google antes de finalizar el acceso. Inténtalo de nuevo o usa el modo de redirección directa.';
  }
  if (code === 'auth/cancelled-popup-request') {
    return 'Se canceló una solicitud previa de acceso con Google. Vuelve a intentarlo.';
  }
  if (code === 'auth/unauthorized-domain') {
    const host = typeof window !== 'undefined' ? window.location.hostname : 'localhost';
    return `El dominio "${host}" no está autorizado en Firebase Console > Authentication > Authorized domains. En PC ejecuta siempre desde http://localhost:3000.`;
  }
  if (code === 'auth/operation-not-supported-in-this-environment') {
    return 'Este entorno no permite ventanas emergentes de Google. Usa «Modo redirección directa (PC)» o inicia sesión con cuenta local.';
  }
  if (code === 'auth/network-request-failed') {
    return 'No hay conexión de red con Google Authentication. Verifica tu internet o proxy.';
  }
  return msg || 'No se pudo completar el inicio de sesión con Google.';
}

function createEmptySession(role: AgentRole): ConversationSession {
  const now = Date.now();
  return {
    id: `sess_${now}_${Math.random().toString(36).slice(2, 6)}`,
    title: 'Nueva conversación',
    roleId: role.id,
    roleTitle: role.title,
    roleIds: [role.id],
    messages: [],
    createdAt: now,
    updatedAt: now,
  };
}

function normalizeSessions(
  list: ConversationSession[],
  fallbackRole: AgentRole,
): ConversationSession[] {
  return list.map((s) => {
    const baseRoleId = s.roleId || fallbackRole.id;
    const roleIds =
      Array.isArray(s.roleIds) && s.roleIds.length > 0
        ? Array.from(new Set(s.roleIds)).slice(0, 5)
        : [baseRoleId];
    return {
      ...s,
      roleId: baseRoleId,
      roleIds,
    };
  });
}

function getGroupSessionsStorageKey(scopeId: string | null): string {
  return `pi_group_sessions_v1_${scopeId || 'guest'}`;
}

function loadGroupSessionMap(scopeId: string | null): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(getGroupSessionsStorageKey(scopeId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, boolean>)
      : {};
  } catch {
    return {};
  }
}

function saveGroupSessionPreference(
  scopeId: string | null,
  sessionId: string,
  enabled: boolean,
): void {
  try {
    const current = loadGroupSessionMap(scopeId);
    current[sessionId] = enabled;
    localStorage.setItem(
      getGroupSessionsStorageKey(scopeId),
      JSON.stringify(current),
    );
  } catch {
    // ignore storage limits
  }
}

function mergeSavedConnectors(
  primaryList?: ApiConnectorProfile[],
  secondaryList?: ApiConnectorProfile[],
): ApiConnectorProfile[] {
  const byId = new Map<string, ApiConnectorProfile>();
  for (const item of [...(secondaryList || []), ...(primaryList || [])]) {
    if (!item || !item.id) continue;
    const prev = byId.get(item.id);
    if (!prev || (item.createdAt || 0) >= (prev.createdAt || 0)) {
      byId.set(item.id, item);
    }
  }
  return Array.from(byId.values());
}

interface LocalOnlyPrefsRecord {
  theme?: AppThemeId;
  iconStyle?: '3d' | 'flat';
  lowGraphicsMode?: boolean;
  autoLearnMode?: AutoLearnMode;
  autoLearnMessageTypes?: AutoLearnMessageType[];
}

function getLocalPrefsStorageKey(scopeId: string | null): string {
  return `pi_local_prefs_v1_${scopeId || 'guest'}`;
}

function loadLocalConfigPrefs(scopeId: string | null): LocalOnlyPrefsRecord {
  try {
    const raw = localStorage.getItem(getLocalPrefsStorageKey(scopeId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as LocalOnlyPrefsRecord;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveLocalConfigPrefs(
  scopeId: string | null,
  cfg: PiControlConfig,
): void {
  try {
    const payload: LocalOnlyPrefsRecord = {
      theme: cfg.theme,
      iconStyle: cfg.iconStyle === 'flat' ? 'flat' : '3d',
      lowGraphicsMode: Boolean(cfg.lowGraphicsMode),
      ...(cfg.autoLearnMode ? { autoLearnMode: cfg.autoLearnMode } : {}),
      ...(cfg.autoLearnMessageTypes
        ? { autoLearnMessageTypes: cfg.autoLearnMessageTypes }
        : {}),
    };
    localStorage.setItem(
      getLocalPrefsStorageKey(scopeId),
      JSON.stringify(payload),
    );
  } catch {
    // ignore storage limits
  }
}

function getBoardroomStorageKey(scopeId: string | null): string {
  return `pi_boardroom_v1_${scopeId || 'guest'}`;
}

function loadLocalBoardroomProjects(
  scopeId: string | null,
): BoardroomProject[] {
  try {
    const raw = localStorage.getItem(getBoardroomStorageKey(scopeId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as BoardroomProject[]) : [];
  } catch {
    return [];
  }
}

function saveLocalBoardroomProjects(
  scopeId: string | null,
  projects: BoardroomProject[],
): void {
  try {
    localStorage.setItem(
      getBoardroomStorageKey(scopeId),
      JSON.stringify(projects),
    );
  } catch {
    // ignore storage limits
  }
}

function buildGroupMessagesForRole(
  allMsgs: ChatMessage[],
  targetRole: AgentRole,
  otherRoleTitles: string[],
  ecoPruning: boolean,
  forceContinuationPrompt = false,
): Array<{
  role: 'user' | 'assistant';
  content: string;
  attachments?: ChatAttachment[];
}> {
  const slice = ecoPruning ? allMsgs.slice(-14) : allMsgs.slice(-30);
  const mapped: Array<{
    role: 'user' | 'assistant';
    content: string;
    attachments?: ChatAttachment[];
  }> = [];

  for (const m of slice) {
    if (!m.content && !m.attachments?.length) continue;
    if (m.role === 'user') {
      mapped.push({
        role: 'user',
        content: `[Usuario]: ${m.content}`,
        ...(m.attachments?.length ? { attachments: m.attachments } : {}),
      });
    } else if ((m.roleId || '') === targetRole.id) {
      mapped.push({
        role: 'assistant',
        content: m.content,
      });
    } else {
      mapped.push({
        role: 'user',
        content: `[${m.roleTitle || 'Otro rol IA'}]: ${m.content}`,
      });
    }
  }

  if (
    forceContinuationPrompt ||
    mapped.length === 0 ||
    mapped[mapped.length - 1]?.role !== 'user'
  ) {
    const peersLabel =
      otherRoleTitles.length > 0 ? otherRoleTitles.join(', ') : 'el otro rol';
    mapped.push({
      role: 'user',
      content: `[Moderador de Mesa grupal]: Continúa la conversación con ${peersLabel} y el usuario sobre el tema actual. Responde o complementa lo último dicho aportando tu criterio de ${targetRole.title}, con naturalidad y concisión.`,
    });
  }

  return mapped;
}

function formatCloudErrorMessage(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : fallback;
  try {
    const parsed = JSON.parse(raw) as { error?: string };
    if (parsed?.error) {
      if (parsed.error.includes('the client is offline') || parsed.error.includes('offline')) {
        return 'Sin conexión con Cloud Firestore en este momento. Tus cambios siguen guardados localmente.';
      }
      if (parsed.error.includes('Missing or insufficient permissions')) {
        return 'Permisos insuficientes en Firestore. Verifica las reglas publicadas en Firebase.';
      }
      return parsed.error;
    }
  } catch {
    // non-JSON message
  }
  return raw || fallback;
}

export default function App() {
  const [booting, setBooting] = useState(true);
  const [isLocked, setIsLocked] = useState(false);
  const [activeUser, setActiveUser] = useState<UserProfile | null>(() =>
    getActiveProfile(),
  );
  const initialScopeAppliedRef = useRef(false);
  if (!initialScopeAppliedRef.current) {
    initialScopeAppliedRef.current = true;
    if (activeUser?.id) {
      void setActiveUserSessionScope(activeUser.id);
    } else {
      clearActiveUserSessionScope();
    }
  }

  const [authGateReason, setAuthGateReason] = useState<string | null>(null);
  const [authGateModalReason, setAuthGateModalReason] = useState<string | null>(
    null,
  );
  const [onboardingDismissed, setOnboardingDismissed] = useState<boolean>(false);

  const [activeView, setActiveView] = useState<WorkspaceView>('chat');
  const activeViewRef = useRef<WorkspaceView>(activeView);
  activeViewRef.current = activeView;
  const [roles, setRoles] = useState<AgentRole[]>(DEFAULT_ROLES);
  const [activeRoleId, setActiveRoleId] = useState<string>(DEFAULT_ROLES[0].id);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [sessions, setSessions] = useState<ConversationSession[]>(() => [
    createEmptySession(DEFAULT_ROLES[0]),
  ]);
  const [activeSessionId, setActiveSessionId] = useState<string>('');
  const [config, setConfig] = useState<PiControlConfig>(DEFAULT_CONFIG);

  const [isStreaming, setIsStreaming] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<
    'idle' | 'syncing' | 'synced' | 'error'
  >('idle');
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);
  const [lastUsedMemories, setLastUsedMemories] = useState<MemoryItem[]>([]);
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);
  const [mobileSessionsOpen, setMobileSessionsOpen] = useState(false);
  const [memoryToolRequest, setMemoryToolRequest] = useState<{
    tool: 'profiler' | 'camera' | 'github' | 'silent';
    nonce: number;
  } | null>(null);
  const openMemoryTool = useCallback(
    (tool: 'profiler' | 'camera' | 'github' | 'silent') => {
      setMemoryToolRequest({ tool, nonce: Date.now() });
      setActiveView('memory');
      setMobilePanelOpen(false);
    },
    [],
  );
  const [voiceDraft, setVoiceDraft] = useState<{ id: number; text: string } | null>(null);
  const [boardroomVoiceDraft, setBoardroomVoiceDraft] = useState<{ id: number; text: string } | null>(null);
  const [roleLimitNotice, setRoleLimitNotice] = useState<string | null>(null);
  const [learnedNotice, setLearnedNotice] = useState<string | null>(null);
  const autoResearchCacheRef = useRef<Map<string, number>>(new Map());
  const [mediaGallery, setMediaGallery] = useState<GeneratedMediaItem[]>([]);
  const [boardroomProjects, setBoardroomProjects] = useState<BoardroomProject[]>([]);
  const [pendingBoardroomEscalation, setPendingBoardroomEscalation] =
    useState<BoardroomEscalationRequest | null>(null);
  const [webAgentModalOpen, setWebAgentModalOpen] = useState(false);
  const [webSteps, setWebSteps] = useState<WebAgentLogStep[]>([]);
  const [studioChatAttachment, setStudioChatAttachment] = useState<{
    attachment: ChatAttachment;
    suggestedPrompt?: string;
    nonce: number;
  } | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const isSwitchingScopeRef = useRef(false);
  const [isSwitchingScope, setIsSwitchingScope] = useState(false);
  const cloudTrackRef = useRef<{
    uid: string | null;
    headerFingerprint: string;
    roles: Map<string, string>;
    memories: Map<string, string>;
    sessions: Map<string, string>;
    messages: Map<string, Map<string, string>>;
  }>({
    uid: null,
    headerFingerprint: '',
    roles: new Map(),
    memories: new Map(),
    sessions: new Map(),
    messages: new Map(),
  });
  const lastFailedPromptRef = useRef<{
    sessionId: string;
    userMsgId: string;
    text: string;
    mode: 'text' | 'voice';
    attachments?: ChatAttachment[];
  } | null>(null);
  const scopeId = activeUser?.id ?? null;

  const [sessionLimitBlocked, setSessionLimitBlocked] = useState<ActiveSessionLease[] | null>(null);
  const [sessionLimitChecking, setSessionLimitChecking] = useState(false);
  const [activePeerSessions, setActivePeerSessions] = useState<ActiveSessionLease[]>([]);
  const [sessionSyncNotice, setSessionSyncNotice] = useState<string | null>(null);
  const activeUserRef = useRef<UserProfile | null>(activeUser);
  const memoriesRef = useRef<MemoryItem[]>(memories);
  const rolesRef = useRef<AgentRole[]>(roles);
  const sessionGuardChannelRef = useRef<BroadcastChannel | null>(null);
  const syncNoticeTimerRef = useRef<number | null>(null);
  const lastTunnelRevisionRef = useRef<number>(0);
  const isRemoteTunnelApplyRef = useRef<boolean>(false);
  const tunnelPushTimerRef = useRef<number | null>(null);
  const pendingRemovedMemoryIdsRef = useRef<Set<string>>(new Set());
  const pendingReplaceMemoriesRef = useRef<boolean>(false);

  useEffect(() => {
    activeUserRef.current = activeUser;
  }, [activeUser]);

  useEffect(() => {
    memoriesRef.current = memories;
  }, [memories]);

  useEffect(() => {
    rolesRef.current = roles;
  }, [roles]);

  const showSessionSyncNotice = useCallback((text: string) => {
    setSessionSyncNotice(text);
    if (syncNoticeTimerRef.current) {
      window.clearTimeout(syncNoticeTimerRef.current);
    }
    syncNoticeTimerRef.current = window.setTimeout(() => {
      setSessionSyncNotice(null);
      syncNoticeTimerRef.current = null;
    }, 5500);
  }, []);

  const applyRemoteTunnelMerge = useCallback(
    (remoteMemories: MemoryItem[], remoteRoles: AgentRole[], nextRev: number) => {
      let addedMem = 0;
      let addedRoles = 0;
      isRemoteTunnelApplyRef.current = true;
      try {
        if (remoteMemories.length > 0) {
          const memRes = mergeMemoriesBidirectional(memoriesRef.current, remoteMemories);
          if (memRes.addedFromRemote > 0) {
            addedMem = memRes.addedFromRemote;
            setMemories(memRes.merged);
          }
        }
        if (remoteRoles.length > 0) {
          const roleRes = mergeRolesBidirectional(rolesRef.current, remoteRoles);
          if (roleRes.addedFromRemote > 0) {
            addedRoles = roleRes.addedFromRemote;
            setRoles(roleRes.merged);
          }
        }
      } finally {
        window.setTimeout(() => {
          isRemoteTunnelApplyRef.current = false;
        }, 50);
      }

      if (nextRev > lastTunnelRevisionRef.current) {
        lastTunnelRevisionRef.current = nextRev;
      }

      if (addedMem > 0 || addedRoles > 0) {
        const parts: string[] = [];
        if (addedMem > 0) parts.push(`+${addedMem} memorias`);
        if (addedRoles > 0) parts.push(`+${addedRoles} roles`);
        const summary = parts.join(', ');
        showSessionSyncNotice(`Túnel cuántico sincronizado (${summary})`);
        emitPushNotification({
          kind: 'quantum_tunnel',
          title: 'Túnel cuántico sincronizado',
          body: `Se integraron ${summary} desde tu otra sesión activa (ML-KEM-768 + AES-256-GCM).`,
          targetView: 'memory',
        });
      }
    },
    [showSessionSyncNotice],
  );

  const runSessionGuardCheck = useCallback(
    async (opts?: { forceSync?: boolean }) => {
      const user = activeUserRef.current;
      if (!user) {
        setSessionLimitBlocked(null);
        setActivePeerSessions([]);
        return;
      }

      const accountKey = (user.email || user.id).trim().toLowerCase();
      setSessionLimitChecking(true);
      try {
        // Fast local same-browser multi-tab check
        const localCheck = claimOrHeartbeatLocalSession(accountKey);
        if (localCheck.blocked) {
          setSessionLimitBlocked(localCheck.activeSessions);
          setActivePeerSessions(localCheck.activeSessions);
          return;
        }

        await setActiveUserSessionScope(user.id);

        // Automatic post-quantum encrypted proxy/tunnel handshake & bidirectional sync (zero Firestore)
        let effectiveSessions = localCheck.activeSessions;
        try {
          const tunnelRes = await syncThroughEncryptedTunnel(
            memoriesRef.current,
            rolesRef.current,
          );
          if (tunnelRes.blocked) {
            setSessionLimitBlocked(tunnelRes.activeSessions);
            setActivePeerSessions(tunnelRes.activeSessions);
            return;
          }
          if (tunnelRes.ok) {
            effectiveSessions =
              tunnelRes.activeSessions.length > 0
                ? tunnelRes.activeSessions
                : localCheck.activeSessions;
            if (tunnelRes.memories || tunnelRes.roles) {
              applyRemoteTunnelMerge(
                tunnelRes.memories || [],
                tunnelRes.roles || [],
                tunnelRes.revision,
              );
            } else if (tunnelRes.revision > lastTunnelRevisionRef.current) {
              lastTunnelRevisionRef.current = tunnelRes.revision;
            }
          }
        } catch (err) {
          console.warn('[PiAgent Tunnel] Sync fallback to local channel:', err);
        }

        setSessionLimitBlocked(null);
        setActivePeerSessions(effectiveSessions);

        // Broadcast instantly to any sibling tab inside the same browser
        const selfId = getOrCreateDeviceSessionId();
        if (localCheck.otherSessions.length > 0 || opts?.forceSync) {
          postSessionBroadcast(sessionGuardChannelRef.current, {
            type: 'sync-snapshot',
            accountKey,
            senderSessionId: selfId,
            memories: memoriesRef.current,
            roles: rolesRef.current,
            sentAt: Date.now(),
          });
        }
      } finally {
        setSessionLimitChecking(false);
      }
    },
    [applyRemoteTunnelMerge],
  );

  // Automatic push when local memories or roles change while paired with another session
  useEffect(() => {
    if (!activeUser?.id || sessionLimitBlocked || isRemoteTunnelApplyRef.current) return;
    if (activePeerSessions.length < 2) return;

    if (tunnelPushTimerRef.current) {
      window.clearTimeout(tunnelPushTimerRef.current);
    }
    tunnelPushTimerRef.current = window.setTimeout(() => {
      tunnelPushTimerRef.current = null;
      void runSessionGuardCheck({ forceSync: true });
    }, 1500);

    return () => {
      if (tunnelPushTimerRef.current) {
        window.clearTimeout(tunnelPushTimerRef.current);
        tunnelPushTimerRef.current = null;
      }
    };
  }, [activePeerSessions.length, activeUser?.id, memories, roles, runSessionGuardCheck, sessionLimitBlocked]);

  useEffect(() => {
    if (!activeUser?.id) {
      setSessionLimitBlocked(null);
      setActivePeerSessions([]);
      lastTunnelRevisionRef.current = 0;
      return;
    }

    const userId = activeUser.id;
    const accountKey = (activeUser.email || userId).trim().toLowerCase();
    const selfId = getOrCreateDeviceSessionId();
    let stopStream: (() => void) | null = null;
    let reconnectTimer: number | null = null;
    let disposed = false;

    const channel = createSessionBroadcastChannel();
    sessionGuardChannelRef.current = channel;
    if (channel) {
      channel.onmessage = (event) => {
        const payload = event.data as {
          type?: string;
          accountKey?: string;
          senderSessionId?: string;
          memories?: MemoryItem[];
          roles?: AgentRole[];
        } | null;
        if (
          !payload ||
          payload.accountKey !== accountKey ||
          payload.senderSessionId === selfId
        ) {
          return;
        }
        if (payload.type === 'sync-snapshot') {
          applyRemoteTunnelMerge(
            Array.isArray(payload.memories) ? payload.memories : [],
            Array.isArray(payload.roles) ? payload.roles : [],
            lastTunnelRevisionRef.current,
          );
        } else if (payload.type === 'session-release') {
          void runSessionGuardCheck({ forceSync: false });
        }
      };
    }

    const connectStream = () => {
      if (disposed) return;
      stopStream?.();
      stopStream = openEncryptedTunnelStream({
        onStatus: ({ activeSessions, revision }) => {
          if (activeSessions.length > 0) {
            setActivePeerSessions(activeSessions);
            setSessionLimitBlocked(null);
          }
          if (revision > lastTunnelRevisionRef.current) {
            void runSessionGuardCheck({ forceSync: true });
          }
        },
        onEncryptedSync: ({ memories: remMem, roles: remRoles, activeSessions, revision }) => {
          if (activeSessions.length > 0) {
            setActivePeerSessions(activeSessions);
            setSessionLimitBlocked(null);
          }
          applyRemoteTunnelMerge(remMem, remRoles, revision);
        },
        onBlocked: (activeSessions) => {
          setSessionLimitBlocked(activeSessions);
          setActivePeerSessions(activeSessions);
        },
        onNeedsReconnect: () => {
          if (disposed || document.hidden) return;
          if (reconnectTimer) window.clearTimeout(reconnectTimer);
          reconnectTimer = window.setTimeout(() => {
            reconnectTimer = null;
            connectStream();
          }, 12_000);
        },
      });
    };

    const bootTunnel = async () => {
      await setActiveUserSessionScope(userId);
      if (disposed) return;
      await runSessionGuardCheck({ forceSync: true });
      if (!disposed) {
        connectStream();
      }
    };
    void bootTunnel();

    // React immediately to discovery headers returned automatically by ANY apiFetch() request
    const onTunnelHeaderSignal = (event: Event) => {
      const sig = (event as CustomEvent<TunnelHeaderSignal>).detail;
      if (!sig) return;
      if (sig.limitExceeded) {
        void runSessionGuardCheck({ forceSync: false });
        return;
      }
      if (sig.revision > lastTunnelRevisionRef.current) {
        void runSessionGuardCheck({ forceSync: true });
      }
    };

    const intervalId = window.setInterval(() => {
      if (document.hidden) return;
      void runSessionGuardCheck({ forceSync: false });
    }, HEARTBEAT_INTERVAL_MS);

    const onVisibility = () => {
      if (!document.hidden) {
        void runSessionGuardCheck({ forceSync: true });
        connectStream();
      }
    };
    const onOnline = () => {
      void runSessionGuardCheck({ forceSync: true });
      connectStream();
    };
    const onUnload = () => {
      releaseLocalSession(accountKey);
      postSessionBroadcast(channel, {
        type: 'session-release',
        accountKey,
        senderSessionId: selfId,
        sentAt: Date.now(),
      });
      releaseTunnelSession(true);
    };

    window.addEventListener('pi:tunnel-signal', onTunnelHeaderSignal);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);
    window.addEventListener('pagehide', onUnload);
    window.addEventListener('beforeunload', onUnload);

    return () => {
      disposed = true;
      stopStream?.();
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      window.clearInterval(intervalId);
      window.removeEventListener('pi:tunnel-signal', onTunnelHeaderSignal);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('pagehide', onUnload);
      window.removeEventListener('beforeunload', onUnload);
      releaseLocalSession(accountKey);
      postSessionBroadcast(channel, {
        type: 'session-release',
        accountKey,
        senderSessionId: selfId,
        sentAt: Date.now(),
      });
      releaseTunnelSession(true);
      channel?.close();
      if (sessionGuardChannelRef.current === channel) {
        sessionGuardChannelRef.current = null;
      }
      if (syncNoticeTimerRef.current) {
        window.clearTimeout(syncNoticeTimerRef.current);
        syncNoticeTimerRef.current = null;
      }
    };
  }, [activeUser?.email, activeUser?.id, applyRemoteTunnelMerge, runSessionGuardCheck]);

  const requireAuthForAction = useCallback(
    (actionLabel: string): boolean => {
      if (activeUser) return true;
      const reason = `Debes iniciar sesión o registrarte para ${actionLabel}. Tus conexiones, API keys y servidores MCP son estrictamente privados.`;
      setAuthGateReason(reason);
      setAuthGateModalReason(reason);
      setActiveView('profile');
      setMobilePanelOpen(false);
      setWebAgentModalOpen(false);
      return false;
    },
    [activeUser],
  );

  useEffect(() => {
    const onAuthRequired = (event: Event) => {
      if (activeUser) return;
      const custom = event as CustomEvent<{ message?: string }>;
      const reason =
        custom.detail?.message ||
        'Debes iniciar sesión o registrarte para ejecutar acciones o conectar servicios en PiAgent.';
      setAuthGateReason(reason);
      setAuthGateModalReason(reason);
      setActiveView('profile');
      setMobilePanelOpen(false);
      setWebAgentModalOpen(false);
    };
    window.addEventListener('pi:auth-required', onAuthRequired);
    return () => window.removeEventListener('pi:auth-required', onAuthRequired);
  }, [activeUser]);

  useEffect(() => {
    if (!activeUser?.id) {
      setOnboardingDismissed(false);
      return;
    }
    try {
      setOnboardingDismissed(
        localStorage.getItem(`pi_onboarding_dismissed_${activeUser.id}`) === '1',
      );
    } catch {
      setOnboardingDismissed(false);
    }
  }, [activeUser?.id]);

  const handleDismissOnboarding = useCallback(() => {
    setOnboardingDismissed(true);
    if (activeUser?.id) {
      try {
        localStorage.setItem(`pi_onboarding_dismissed_${activeUser.id}`, '1');
      } catch {
        // ignore storage restrictions
      }
    }
  }, [activeUser?.id]);

  const hydrateVaultForScope = useCallback(
    async (
      targetScopeId: string | null,
      fallbackTheme?: AppThemeId,
    ) => {
      const encrypted = await loadEncryptedEnvelope(targetScopeId);
      if (encrypted) {
        setIsLocked(true);
        return;
      }

      setIsLocked(false);
      let saved = await loadPlainSnapshot(targetScopeId);
      const diskBackup = await fetchPcWorkspaceSnapshot(targetScopeId);
      if (diskBackup.available && diskBackup.snapshot) {
        if (!saved) {
          saved = diskBackup.snapshot;
          await savePlainSnapshot(saved, targetScopeId);
        } else {
          const mergedMemResult = mergeMemoriesBidirectional(
            saved.memories || [],
            diskBackup.snapshot.memories || [],
          );
          const diskIsNewer =
            (diskBackup.snapshot.exportedAt || 0) > (saved.exportedAt || 0) + 2000;
          const baseSnap = diskIsNewer ? diskBackup.snapshot : saved;
          const mergedChanged =
            diskIsNewer ||
            mergedMemResult.addedFromRemote > 0 ||
            mergedMemResult.merged.length !== (saved.memories?.length || 0);
          saved = {
            ...baseSnap,
            memories: mergedMemResult.merged,
          };
          if (mergedChanged) {
            await savePlainSnapshot(saved, targetScopeId);
          }
        }
      }

      const localPrefs = loadLocalConfigPrefs(targetScopeId);
      const localBoardroom = loadLocalBoardroomProjects(targetScopeId);

      if (saved) {
        const loadedRoles = saved.roles?.length ? saved.roles : DEFAULT_ROLES;
        const baseConfig = mergeConfigPreservingApis(DEFAULT_CONFIG, saved.config);
        const loadedConfig: PiControlConfig = {
          ...baseConfig,
          ...(localPrefs.theme && isValidAppTheme(localPrefs.theme)
            ? { theme: saved.config?.theme || localPrefs.theme }
            : {}),
          ...(localPrefs.iconStyle && !saved.config?.iconStyle
            ? { iconStyle: localPrefs.iconStyle }
            : {}),
          ...(typeof localPrefs.lowGraphicsMode === 'boolean' &&
          saved.config?.lowGraphicsMode === undefined
            ? { lowGraphicsMode: localPrefs.lowGraphicsMode }
            : {}),
          ...(localPrefs.autoLearnMode && !saved.config?.autoLearnMode
            ? {
                autoLearnMode: localPrefs.autoLearnMode,
                autoLearnMemory: localPrefs.autoLearnMode !== 'disabled',
              }
            : {}),
          ...(localPrefs.autoLearnMessageTypes && !saved.config?.autoLearnMessageTypes
            ? { autoLearnMessageTypes: localPrefs.autoLearnMessageTypes }
            : {}),
        };
        const groupMap = loadGroupSessionMap(targetScopeId);
        const loadedSessions = saved.sessions?.length
          ? normalizeSessions(saved.sessions, loadedRoles[0]).map((s) =>
              typeof groupMap[s.id] === 'boolean'
                ? { ...s, groupChatEnabled: groupMap[s.id] }
                : s,
            )
          : [createEmptySession(loadedRoles[0])];
        setRoles(loadedRoles);
        setActiveRoleId(saved.activeRoleId || loadedRoles[0].id);
        setMemories(saved.memories || []);
        setSessions(loadedSessions);
        setActiveSessionId(saved.activeSessionId || loadedSessions[0].id);
        setConfig(loadedConfig);
        setBoardroomProjects(
          saved.boardroomProjects?.length ? saved.boardroomProjects : localBoardroom,
        );
      } else {
        const initialSession = createEmptySession(DEFAULT_ROLES[0]);
        setRoles(DEFAULT_ROLES);
        setActiveRoleId(DEFAULT_ROLES[0].id);
        setMemories([]);
        setSessions([initialSession]);
        setActiveSessionId(initialSession.id);
        setConfig({
          ...DEFAULT_CONFIG,
          ...(fallbackTheme ? { theme: fallbackTheme } : {}),
          ...(localPrefs.theme && isValidAppTheme(localPrefs.theme)
            ? { theme: localPrefs.theme }
            : {}),
          ...(localPrefs.iconStyle ? { iconStyle: localPrefs.iconStyle } : {}),
          ...(typeof localPrefs.lowGraphicsMode === 'boolean'
            ? { lowGraphicsMode: localPrefs.lowGraphicsMode }
            : {}),
          ...(localPrefs.autoLearnMode
            ? {
                autoLearnMode: localPrefs.autoLearnMode,
                autoLearnMemory: localPrefs.autoLearnMode !== 'disabled',
              }
            : {}),
          ...(localPrefs.autoLearnMessageTypes
            ? { autoLearnMessageTypes: localPrefs.autoLearnMessageTypes }
            : {}),
        });
        setBoardroomProjects(localBoardroom);
      }
      setLastUsedMemories([]);
      setRoleLimitNotice(null);
      setStreamError(null);
    },
    [],
  );

  const buildSnapshot = useCallback((): PiLocalSnapshot => {
    let exportedProfile: ExportedUserProfileRecord | undefined;
    if (activeUser) {
      const localCreds =
        activeUser.authSource !== 'cloud'
          ? getLocalAccountExportCredentials(activeUser.id)
          : null;
      exportedProfile = {
        id: activeUser.id,
        name: activeUser.name,
        email: activeUser.email,
        bio: activeUser.bio || '',
        preferredTheme: activeUser.preferredTheme || config.theme,
        authSource: activeUser.authSource,
        ...(activeUser.photoURL ? { photoURL: activeUser.photoURL } : {}),
        createdAt: activeUser.createdAt,
        lastLoginAt: activeUser.lastLoginAt,
        ...(localCreds ? localCreds : {}),
      };
    }

    return {
      version: 2,
      exportedAt: Date.now(),
      ...(exportedProfile ? { exportedProfile } : {}),
      activeRoleId,
      activeSessionId,
      roles,
      memories,
      sessions,
      config,
      boardroomProjects,
    };
  }, [activeRoleId, activeSessionId, activeUser, boardroomProjects, config, memories, roles, sessions]);

  const buildSnapshotRef = useRef(buildSnapshot);
  buildSnapshotRef.current = buildSnapshot;

  const seedCloudTrack = useCallback(
    (profile: UserProfile, snap: PiLocalSnapshot) => {
      const roleMap = new Map<string, string>();
      for (const r of snap.roles) {
        roleMap.set(r.id, JSON.stringify([r.title, r.domain, r.instructions, r.tone, r.starterPrompts, r.visualStyle, r.isCustom]));
      }
      const memMap = new Map<string, string>();
      for (const m of snap.memories) {
        memMap.set(m.id, JSON.stringify([m.content, m.category, m.importance, m.pinned, m.sourceRole, m.origin, m.reinforcements, m.lastUsedAt]));
      }
      const sessMap = new Map<string, string>();
      const msgNested = new Map<string, Map<string, string>>();
      for (const s of snap.sessions) {
        sessMap.set(s.id, JSON.stringify([s.title, s.roleId, s.roleTitle, s.roleIds]));
        const mMap = new Map<string, string>();
        for (const msg of s.messages) {
          mMap.set(msg.id, JSON.stringify([msg.content, msg.latencyMs, msg.modelUsed, msg.memoriesUsed, msg.sentiment]));
        }
        msgNested.set(s.id, mMap);
      }
      cloudTrackRef.current = {
        uid: profile.id,
        headerFingerprint: JSON.stringify({
          displayName: profile.name,
          bio: profile.bio,
          preferredTheme: profile.preferredTheme,
          activeRoleId: snap.activeRoleId,
          activeSessionId: snap.activeSessionId,
          config: sanitizeConfigForCloud(snap.config),
        }),
        roles: roleMap,
        memories: memMap,
        sessions: sessMap,
        messages: msgNested,
      };
    },
    [],
  );

  // Hydrate Cloud Firebase Auth OR fall back to local IndexedDB vault
  useEffect(() => {
    let active = true;
    let firstAuthResolution = true;

    void getRedirectResult(auth).catch((err) => {
      if (!active) return;
      const code = (err as { code?: string })?.code || '';
      if (code) {
        setCloudSyncError(formatGoogleAuthError(err));
      }
    });

    const runLocalFallbackBoot = async () => {
      if (!active || !firstAuthResolution) return;
      firstAuthResolution = false;
      try {
        await hydrateLocalAccountsFromDiskIfNeeded();
        const initialUser = getActiveProfile();
        if (active) {
          await setActiveUserSessionScope(initialUser?.id ?? null);
          setActiveUser(initialUser);
          await hydrateVaultForScope(
            initialUser?.id ?? null,
            initialUser?.preferredTheme,
          );
          window.dispatchEvent(new CustomEvent('pi:auth-changed'));
        }
      } finally {
        if (active) {
          isSwitchingScopeRef.current = false;
          setIsSwitchingScope(false);
          setBooting(false);
        }
      }
    };

    const bootSafetyTimer = window.setTimeout(() => {
      if (active && firstAuthResolution) {
        console.warn('[boot] Tiempo de espera de autenticación agotado; iniciando entorno local sin bloqueo.');
        void runLocalFallbackBoot();
      }
    }, 8000);

    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (!active) return;
      window.clearTimeout(bootSafetyTimer);

      if (firebaseUser) {
        isSwitchingScopeRef.current = true;
        setIsSwitchingScope(true);
        setCloudSyncError(null);
        const activateLocalFallbackForFirebaseUser = async () => {
          const fallbackProfile = restoreProfileFromSnapshot({
            id: firebaseUser.uid,
            name:
              firebaseUser.displayName ||
              firebaseUser.email?.split('@')[0] ||
              'Usuario Google',
            email: firebaseUser.email || `${firebaseUser.uid}@google.local`,
            photoURL: firebaseUser.photoURL || undefined,
            preferredTheme:
              loadLocalConfigPrefs(firebaseUser.uid).theme || DEFAULT_CONFIG.theme,
            authSource: 'local',
          });
          await setActiveUserSessionScope(fallbackProfile.id);
          await hydrateVaultForScope(
            fallbackProfile.id,
            fallbackProfile.preferredTheme,
          );
          if (!active) return;
          setActiveUser(fallbackProfile);
          setAuthGateReason(null);
          setAuthGateModalReason(null);
          setCloudSyncStatus('idle');
          setCloudSyncError(null);
          window.dispatchEvent(new CustomEvent('pi:auth-changed'));
        };

        try {
          await setActiveUserSessionScope(firebaseUser.uid);
          const cloudReady = await ensureFirestoreNetworkReady();
          if (!cloudReady) {
            await activateLocalFallbackForFirebaseUser();
            return;
          }
          setCloudSyncStatus('syncing');
          const seedSnap = buildSnapshotRef.current();
          const [cloudResult, localPlainSnap, diskRes] = await Promise.all([
            loadOrCreateCloudWorkspace(firebaseUser, seedSnap),
            loadPlainSnapshot(firebaseUser.uid),
            fetchPcWorkspaceSnapshot(firebaseUser.uid),
          ]);
          const { profile, snapshot } = cloudResult;
          if (!active) return;

          const localDiskSnap =
            diskRes.available && diskRes.snapshot ? diskRes.snapshot : null;
          const preferredLocalSnap =
            localDiskSnap &&
            (!localPlainSnap ||
              (localDiskSnap.exportedAt || 0) > (localPlainSnap.exportedAt || 0))
              ? localDiskSnap
              : localPlainSnap;

          const loadedRoles = snapshot.roles?.length ? snapshot.roles : DEFAULT_ROLES;
          const preservedLocalLogo =
            !snapshot.config?.customLogoDataUrl &&
            (preferredLocalSnap?.config?.customLogoDataUrl?.startsWith('data:') ||
              seedSnap.config?.customLogoDataUrl?.startsWith('data:'))
              ? preferredLocalSnap?.config?.customLogoDataUrl ||
                seedSnap.config?.customLogoDataUrl
              : undefined;
          const mergedSavedConnectors = mergeSavedConnectors(
            snapshot.config?.savedConnectors,
            preferredLocalSnap?.config?.savedConnectors,
          );
          const mergedScanDirs =
            preferredLocalSnap?.config?.localModelScanDirs?.length
              ? preferredLocalSnap.config.localModelScanDirs
              : snapshot.config?.localModelScanDirs;
          const mergedDiscoveredLocal =
            preferredLocalSnap?.config?.discoveredLocalModels?.length
              ? preferredLocalSnap.config.discoveredLocalModels
              : snapshot.config?.discoveredLocalModels;
          const candidateSavedConnId =
            snapshot.config?.activeSavedConnectorId ||
            preferredLocalSnap?.config?.activeSavedConnectorId ||
            '';
          const resolvedSavedConnId =
            candidateSavedConnId &&
            mergedSavedConnectors.some((c) => c.id === candidateSavedConnId)
              ? candidateSavedConnId
              : '';
          const cloudLocalPrefs = loadLocalConfigPrefs(profile.id);
          const mergedCloudBase = mergeConfigPreservingApis(
            DEFAULT_CONFIG,
            mergeConfigPreservingApis(
              preferredLocalSnap?.config || DEFAULT_CONFIG,
              snapshot.config,
            ),
          );
          const loadedConfig: PiControlConfig = {
            ...mergedCloudBase,
            savedConnectors: mergedSavedConnectors,
            ...(resolvedSavedConnId ? { activeSavedConnectorId: resolvedSavedConnId } : {}),
            ...(mergedScanDirs ? { localModelScanDirs: mergedScanDirs } : {}),
            ...(mergedDiscoveredLocal
              ? { discoveredLocalModels: mergedDiscoveredLocal }
              : {}),
            ...(preservedLocalLogo ? { customLogoDataUrl: preservedLocalLogo } : {}),
            ...(cloudLocalPrefs.theme && isValidAppTheme(cloudLocalPrefs.theme)
              ? { theme: cloudLocalPrefs.theme }
              : {}),
            ...(cloudLocalPrefs.autoLearnMode
              ? {
                  autoLearnMode: cloudLocalPrefs.autoLearnMode,
                  autoLearnMemory: cloudLocalPrefs.autoLearnMode !== 'disabled',
                }
              : {}),
            ...(cloudLocalPrefs.autoLearnMessageTypes
              ? { autoLearnMessageTypes: cloudLocalPrefs.autoLearnMessageTypes }
              : {}),
          };
          const localBoardroomList = loadLocalBoardroomProjects(profile.id);
          const resolvedBoardroom =
            preferredLocalSnap?.boardroomProjects?.length
              ? preferredLocalSnap.boardroomProjects
              : localBoardroomList;

          const groupMap = loadGroupSessionMap(profile.id);
          const localGroupLookup = new Map<string, boolean>();
          for (const ls of preferredLocalSnap?.sessions || []) {
            if (typeof ls.groupChatEnabled === 'boolean') {
              localGroupLookup.set(ls.id, ls.groupChatEnabled);
            }
          }
          const loadedSessions = snapshot.sessions?.length
            ? normalizeSessions(snapshot.sessions, loadedRoles[0]).map((s) => {
                const persistedGroup =
                  typeof groupMap[s.id] === 'boolean'
                    ? groupMap[s.id]
                    : localGroupLookup.get(s.id);
                return typeof persistedGroup === 'boolean'
                  ? { ...s, groupChatEnabled: persistedGroup }
                  : s;
              })
            : [createEmptySession(loadedRoles[0])];
          const localMergedMemories = mergeMemoriesBidirectional(
            localPlainSnap?.memories || [],
            localDiskSnap?.memories || [],
          ).merged;
          const cloudMergedMemories = mergeMemoriesBidirectional(
            snapshot.memories || [],
            localMergedMemories,
          ).merged;
          const finalSnap: PiLocalSnapshot = {
            ...snapshot,
            roles: loadedRoles,
            memories: cloudMergedMemories,
            sessions: loadedSessions,
            config: loadedConfig,
            boardroomProjects: resolvedBoardroom,
            activeRoleId: snapshot.activeRoleId || loadedRoles[0].id,
            activeSessionId: snapshot.activeSessionId || loadedSessions[0].id,
          };

          seedCloudTrack(profile, finalSnap);
          setIsLocked(false);
          setActiveUser(profile);
          setAuthGateReason(null);
          setAuthGateModalReason(null);
          setRoles(loadedRoles);
          setActiveRoleId(finalSnap.activeRoleId);
          setMemories(finalSnap.memories || []);
          setSessions(loadedSessions);
          setActiveSessionId(finalSnap.activeSessionId);
          setConfig(loadedConfig);
          setBoardroomProjects(resolvedBoardroom);
          setLastUsedMemories([]);
          setRoleLimitNotice(null);
          setStreamError(null);
          setCloudSyncStatus('synced');
          await savePlainSnapshot(finalSnap, profile.id);
          window.dispatchEvent(new CustomEvent('pi:auth-changed'));
        } catch {
          if (!active) return;
          try {
            await activateLocalFallbackForFirebaseUser();
          } catch {
            if (firstAuthResolution) {
              await hydrateLocalAccountsFromDiskIfNeeded();
              const initialUser = getActiveProfile();
              setActiveUser(initialUser);
              await setActiveUserSessionScope(initialUser?.id ?? null);
              await hydrateVaultForScope(
                initialUser?.id ?? null,
                initialUser?.preferredTheme,
              );
              window.dispatchEvent(new CustomEvent('pi:auth-changed'));
            }
          }
        } finally {
          firstAuthResolution = false;
          if (active) {
            isSwitchingScopeRef.current = false;
            setIsSwitchingScope(false);
            setBooting(false);
          }
        }
        return;
      }

      // No active Firebase cloud user
      if (firstAuthResolution) {
        await runLocalFallbackBoot();
      }
    });

    return () => {
      active = false;
      window.clearTimeout(bootSafetyTimer);
      unsubscribe();
    };
  }, [hydrateVaultForScope, seedCloudTrack]);

  // Sync active visual theme (data-theme + Tailwind dark class) and low-graphics mode
  useEffect(() => {
    applyThemeToDocument(config.theme);
  }, [config.theme]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.dataset.lowGraphics = config.lowGraphicsMode
      ? 'true'
      : 'false';
  }, [config.lowGraphicsMode]);

  const activeLogoSrc = useMemo(
    () => config.customLogoDataUrl?.trim() || PI_ASSETS.logo,
    [config.customLogoDataUrl],
  );

  // Sync browser favicon dynamically with custom or preset PiAgent logo (zero server restart)
  useEffect(() => {
    if (typeof document === 'undefined') return;
    let link = document.querySelector("link[rel='icon']") as HTMLLinkElement | null;
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
    }
    link.href = activeLogoSrc;
  }, [activeLogoSrc]);

  // Persist current system version metadata in localStorage (strict monotonic >= 3.2.4 record)
  useEffect(() => {
    persistMonotonicSystemVersion(PIAGENT_VERSION, PIAGENT_DISPLAY_VERSION);
  }, []);

  // Persist locally via sync mirror (skipped while streaming to avoid UI freezes) + scoped IndexedDB + PC disk backup
  useEffect(() => {
    if (booting || isLocked || isSwitchingScope || isSwitchingScopeRef.current || !activeSessionId) {
      return;
    }
    if (isStreaming) {
      return;
    }
    const snap = buildSnapshot();
    const mirrorTimer = window.setTimeout(() => {
      if (!isSwitchingScopeRef.current) {
        savePlainSnapshotSyncMirror(snap, scopeId);
      }
    }, 120);
    const idbTimer = window.setTimeout(() => {
      if (!isSwitchingScopeRef.current) {
        void savePlainSnapshot(snap, scopeId);
      }
    }, 180);
    const diskTimer = window.setTimeout(() => {
      if (!isSwitchingScopeRef.current) {
        const replaceMemories = pendingReplaceMemoriesRef.current;
        const removedMemoryIds = Array.from(pendingRemovedMemoryIdsRef.current);
        void savePcWorkspaceSnapshot(scopeId, snap, {
          ...(replaceMemories ? { replaceMemories: true } : {}),
          ...(removedMemoryIds.length > 0 ? { removedMemoryIds } : {}),
        }).then((ok) => {
          if (ok) {
            if (replaceMemories) pendingReplaceMemoriesRef.current = false;
            removedMemoryIds.forEach((id) => pendingRemovedMemoryIdsRef.current.delete(id));
          }
        });
      }
    }, 900);
    return () => {
      window.clearTimeout(mirrorTimer);
      window.clearTimeout(idbTimer);
      window.clearTimeout(diskTimer);
    };
  }, [booting, isLocked, isSwitchingScope, isStreaming, activeSessionId, buildSnapshot, scopeId]);

  useEffect(() => {
    const flush = () => {
      if (!booting && !isLocked && !isSwitchingScopeRef.current && activeSessionId) {
        const snap = buildSnapshot();
        savePlainSnapshotSyncMirror(snap, scopeId);
        void savePcWorkspaceSnapshot(scopeId, snap, { keepalive: true });
      }
    };
    window.addEventListener('beforeunload', flush);
    document.addEventListener('visibilitychange', flush);
    return () => {
      window.removeEventListener('beforeunload', flush);
      document.removeEventListener('visibilitychange', flush);
    };
  }, [booting, isLocked, activeSessionId, buildSnapshot, scopeId]);

  // Incremental Cloud Firestore Sync when signed in with Google
  useEffect(() => {
    if (
      booting ||
      isLocked ||
      isSwitchingScope ||
      isSwitchingScopeRef.current ||
      isStreaming ||
      !activeSessionId ||
      activeUser?.authSource !== 'cloud' ||
      !auth.currentUser ||
      auth.currentUser.uid !== activeUser.id ||
      !isFirestoreNetworkAvailable()
    ) {
      return;
    }

    const uid = activeUser.id;
    const timer = window.setTimeout(() => {
      void (async () => {
        if (
          isSwitchingScopeRef.current ||
          !auth.currentUser ||
          auth.currentUser.uid !== uid
        ) {
          return;
        }
        const track = cloudTrackRef.current;
        if (track.uid !== uid) return;

        let didWrite = false;
        setCloudSyncStatus('syncing');
        try {
          const nextHeaderFp = JSON.stringify({
            displayName: activeUser.name,
            bio: activeUser.bio,
            preferredTheme: activeUser.preferredTheme,
            activeRoleId,
            activeSessionId,
            config: sanitizeConfigForCloud(config),
          });
          if (nextHeaderFp !== track.headerFingerprint) {
            await updateCloudUserHeader(uid, {
              displayName: activeUser.name,
              bio: activeUser.bio,
              preferredTheme: activeUser.preferredTheme,
              activeRoleId,
              activeSessionId,
              config,
            });
            track.headerFingerprint = nextHeaderFp;
            didWrite = true;
          }

          // Sync Roles
          const currentRoleIds = new Set(roles.map((r) => r.id));
          for (const rid of Array.from(track.roles.keys())) {
            if (!currentRoleIds.has(rid)) {
              await removeCloudRole(uid, rid);
              track.roles.delete(rid);
              didWrite = true;
            }
          }
          for (const r of roles) {
            const fp = JSON.stringify([r.title, r.domain, r.instructions, r.tone, r.starterPrompts, r.visualStyle, r.isCustom]);
            const prevFp = track.roles.get(r.id);
            if (prevFp !== fp) {
              await upsertCloudRole(uid, r, prevFp === undefined);
              track.roles.set(r.id, fp);
              didWrite = true;
            }
          }

          // Sync Memories (filtered by selected Cloud Firestore persistence categories)
          const selectedCloudCategories = new Set<MemoryCategory>(
            config.cloudMemoryCategories ?? DEFAULT_CLOUD_MEMORY_CATEGORIES,
          );
          const memoriesForCloud = memories.filter((m) =>
            selectedCloudCategories.has(m.category),
          );
          const currentMemIds = new Set(memoriesForCloud.map((m) => m.id));
          for (const mid of Array.from(track.memories.keys())) {
            if (!currentMemIds.has(mid)) {
              await removeCloudMemory(uid, mid);
              track.memories.delete(mid);
              didWrite = true;
            }
          }
          for (const m of memoriesForCloud) {
            const fp = JSON.stringify([m.content, m.category, m.importance, m.pinned, m.sourceRole, m.origin, m.reinforcements, m.lastUsedAt]);
            const prevFp = track.memories.get(m.id);
            if (prevFp !== fp) {
              await upsertCloudMemory(uid, m, prevFp === undefined);
              track.memories.set(m.id, fp);
              didWrite = true;
            }
          }

          // Sync Sessions & Messages
          const currentSessIds = new Set(sessions.map((s) => s.id));
          for (const sid of Array.from(track.sessions.keys())) {
            if (!currentSessIds.has(sid)) {
              await removeCloudSession(uid, sid);
              track.sessions.delete(sid);
              track.messages.delete(sid);
              didWrite = true;
            }
          }
          for (const s of sessions) {
            const sFp = JSON.stringify([s.title, s.roleId, s.roleTitle, s.roleIds]);
            const prevSessFp = track.sessions.get(s.id);
            if (prevSessFp !== sFp) {
              await upsertCloudSession(uid, s, prevSessFp === undefined);
              track.sessions.set(s.id, sFp);
              didWrite = true;
            }
            let msgTrack = track.messages.get(s.id);
            if (!msgTrack) {
              msgTrack = new Map();
              track.messages.set(s.id, msgTrack);
            }
            for (const msg of s.messages) {
              const mFp = JSON.stringify([msg.content, msg.latencyMs, msg.modelUsed, msg.memoriesUsed, msg.sentiment]);
              const prevMsgFp = msgTrack.get(msg.id);
              if (prevMsgFp !== mFp) {
                await upsertCloudMessage(uid, s, msg, prevMsgFp === undefined);
                msgTrack.set(msg.id, mFp);
                didWrite = true;
              }
            }
          }

          setCloudSyncStatus('synced');
          if (didWrite) setCloudSyncError(null);
        } catch (err) {
          setCloudSyncStatus('error');
          setCloudSyncError(
            formatCloudErrorMessage(
              err,
              'Error al guardar cambios en Cloud Firestore.',
            ),
          );
        }
      })();
    }, 350);

    return () => window.clearTimeout(timer);
  }, [
    activeRoleId,
    activeSessionId,
    activeUser,
    booting,
    config,
    isLocked,
    isStreaming,
    isSwitchingScope,
    memories,
    roles,
    sessions,
  ]);

  const activeRole = useMemo(
    () => roles.find((r) => r.id === activeRoleId) || roles[0],
    [roles, activeRoleId],
  );

  const roleTheme = useMemo(() => getRoleVisualTheme(activeRole), [activeRole]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || sessions[0],
    [sessions, activeSessionId],
  );

  const storageKB = useMemo(
    () => estimateSnapshotSizeKB(buildSnapshot()),
    [buildSnapshot],
  );

  const updateConfig = useCallback(
    (patch: Partial<PiControlConfig>) => {
      setConfig((prev) => {
        const next = { ...prev, ...patch };
        saveLocalConfigPrefs(scopeId, next);
        return next;
      });
      if (patch.theme && activeUser) {
        if (activeUser.authSource === 'cloud') {
          setActiveUser((prev) =>
            prev ? { ...prev, preferredTheme: patch.theme! } : prev,
          );
        } else {
          const updated = updateLocalProfileMetadata(activeUser.id, {
            preferredTheme: patch.theme,
          });
          if (updated) setActiveUser(updated);
        }
      }
    },
    [activeUser, scopeId],
  );

  useEffect(() => {
    if (booting || isSwitchingScope || isSwitchingScopeRef.current) return;
    saveLocalBoardroomProjects(scopeId, boardroomProjects);
  }, [boardroomProjects, booting, isSwitchingScope, scopeId]);

  const activateDirectGoogleUser = useCallback(
    async (googleUser: {
      id: string;
      name: string;
      email: string;
      photoURL?: string;
    }) => {
      isSwitchingScopeRef.current = true;
      setIsSwitchingScope(true);
      setCloudSyncError(null);
      try {
        if (!booting && !isLocked && activeSessionId) {
          await savePlainSnapshot(buildSnapshot(), scopeId);
        }
        const profile = restoreProfileFromSnapshot({
          id: googleUser.id,
          name: googleUser.name,
          email: googleUser.email,
          photoURL: googleUser.photoURL,
          preferredTheme: config.theme,
          authSource: 'local',
        });
        await setActiveUserSessionScope(profile.id);
        await hydrateVaultForScope(profile.id, profile.preferredTheme);
        setActiveUser(profile);
        setCloudSyncStatus('idle');
        setAuthGateReason(null);
        setAuthGateModalReason(null);
        window.dispatchEvent(new CustomEvent('pi:auth-changed'));
      } finally {
        isSwitchingScopeRef.current = false;
        setIsSwitchingScope(false);
      }
    },
    [
      activeSessionId,
      booting,
      buildSnapshot,
      config.theme,
      hydrateVaultForScope,
      isLocked,
      scopeId,
    ],
  );

  const handleCloudGoogleLogin = useCallback(
    async (mode: 'popup' | 'redirect' = 'popup') => {
      setCloudSyncError(null);
      const isDesktop = Boolean(
        typeof window !== 'undefined' &&
          window.piDesktop?.isDesktopApp &&
          window.piDesktop?.openExternalAuth,
      );

      const waitForDirectGoogleResult = (
        state: string,
        popupWindow: Window | null,
      ) =>
        new Promise<{
          id: string;
          name: string;
          email: string;
          photoURL?: string;
        }>((resolve, reject) => {
          let settled = false;
          let closedSince: number | null = null;

          const cleanup = () => {
            window.removeEventListener('message', onMsg);
            window.clearInterval(pollTimer);
            window.clearTimeout(maxTimeout);
          };

          const finishOk = (user: {
            id: string;
            name: string;
            email: string;
            photoURL?: string;
          }) => {
            if (settled) return;
            settled = true;
            cleanup();
            try {
              if (popupWindow && !popupWindow.closed) popupWindow.close();
            } catch {
              // ignore cross-window close errors
            }
            resolve(user);
          };

          const finishErr = (message: string) => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(new Error(message));
          };

          const onMsg = (ev: MessageEvent) => {
            if (ev.origin !== window.location.origin) return;
            const d = ev.data as {
              type?: string;
              ok?: boolean;
              state?: string;
              user?: { id: string; name: string; email: string; photoURL?: string };
              error?: string;
            };
            if (!d || d.type !== 'PI_GOOGLE_OAUTH_RESULT') return;
            if (d.state && d.state !== state) return;
            if (d.ok && d.user) {
              finishOk(d.user);
            } else {
              finishErr(d.error || 'No se pudo completar el acceso con Google.');
            }
          };

          window.addEventListener('message', onMsg);

          const pollTimer = window.setInterval(() => {
            if (settled) return;
            void fetch(
              `/api/auth/google/poll?state=${encodeURIComponent(state)}`,
              { credentials: 'same-origin' },
            )
              .then((r) => r.json())
              .then(
                (p: {
                  ok?: boolean;
                  status?: string;
                  user?: {
                    id: string;
                    name: string;
                    email: string;
                    photoURL?: string;
                  };
                  error?: string;
                }) => {
                  if (settled) return;
                  if (p.status === 'success' && p.user) {
                    finishOk(p.user);
                    return;
                  }
                  if (p.status === 'error' || p.status === 'expired') {
                    finishErr(
                      p.error || 'La sesión de Google fue cancelada o expiró.',
                    );
                    return;
                  }
                  if (popupWindow && popupWindow.closed) {
                    if (closedSince === null) {
                      closedSince = Date.now();
                    } else if (Date.now() - closedSince > 3500) {
                      finishErr(
                        'Cerraste la ventana de Google antes de finalizar el acceso.',
                      );
                    }
                  }
                },
              )
              .catch(() => {
                // ignore transient local polling errors
              });
          }, 1200);

          const maxTimeout = window.setTimeout(() => {
            finishErr(
              'Tiempo de espera agotado al autenticar con Google. Inténtalo nuevamente.',
            );
          }, 150000);
        });

      // 1. Desktop Electron flow: open system browser directly (works offline from Firestore)
      if (isDesktop && window.piDesktop?.openExternalAuth) {
        const startRes = await fetch('/api/auth/google/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ appOrigin: window.location.origin }),
        });
        const startData = (await startRes.json()) as {
          ok?: boolean;
          authUrl?: string;
          state?: string;
          error?: string;
        };
        if (!startRes.ok || !startData.ok || !startData.authUrl || !startData.state) {
          throw new Error(
            startData.error ||
              'No se pudo iniciar Google OAuth en la aplicación de escritorio.',
          );
        }
        const openRes = await window.piDesktop.openExternalAuth(startData.authUrl);
        if (!openRes.ok) {
          throw new Error(
            openRes.error || 'No se pudo abrir el navegador externo para Google.',
          );
        }
        const verifiedUser = await waitForDirectGoogleResult(startData.state, null);
        await activateDirectGoogleUser(verifiedUser);
        return;
      }

      // 2. Direct multi-environment Google OAuth popup (works on localhost, 127.0.0.1, preview & web without Firestore)
      if (mode === 'popup') {
        try {
          const startRes = await fetch('/api/auth/google/start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ appOrigin: window.location.origin }),
          });
          const startData = (await startRes.json()) as {
            ok?: boolean;
            authUrl?: string;
            state?: string;
            error?: string;
          };
          if (startRes.ok && startData.ok && startData.authUrl && startData.state) {
            const popup = window.open(
              startData.authUrl,
              'piagent_google_oauth',
              'width=520,height=680,menubar=no,toolbar=no,status=no,resizable=yes,scrollbars=yes',
            );
            if (popup) {
              const verifiedUser = await waitForDirectGoogleResult(
                startData.state,
                popup,
              );
              await activateDirectGoogleUser(verifiedUser);
              return;
            }
          }
        } catch (directErr) {
          const msg =
            directErr instanceof Error ? directErr.message : String(directErr || '');
          // If the user explicitly closed/cancelled the OAuth window, surface that cleanly
          if (/cerraste|cancelad|expiró/i.test(msg)) {
            throw directErr;
          }
          // Otherwise fall through gracefully to Firebase Auth fallback
        }
      }

      // 3. Firebase Auth secondary fallback (no Firestore dependency in onAuthStateChanged)
      if (mode === 'redirect') {
        await signInWithRedirect(auth, googleProvider);
        return;
      }
      try {
        await signInWithPopup(auth, googleProvider);
      } catch (err) {
        const code = (err as { code?: string })?.code || '';
        if (
          code === 'auth/popup-blocked' ||
          code === 'auth/operation-not-supported-in-this-environment'
        ) {
          await signInWithRedirect(auth, googleProvider);
          return;
        }
        throw new Error(formatGoogleAuthError(err));
      }
    },
    [activateDirectGoogleUser],
  );

  const handleForceCloudSync = useCallback(async () => {
    if (
      activeUser?.authSource !== 'cloud' ||
      !auth.currentUser ||
      auth.currentUser.uid !== activeUser.id
    ) {
      return;
    }
    setCloudSyncStatus('syncing');
    setCloudSyncError(null);
    try {
      const ready = await ensureFirestoreNetworkReady();
      if (!ready) {
        throw new Error('the client is offline');
      }
      const uid = activeUser.id;
      const selectedCats = new Set<MemoryCategory>(
        config.cloudMemoryCategories ?? DEFAULT_CLOUD_MEMORY_CATEGORIES,
      );
      const memoriesForCloud = memories.filter((m) => selectedCats.has(m.category));
      const track = cloudTrackRef.current;

      await updateCloudUserHeader(uid, {
        displayName: activeUser.name,
        bio: activeUser.bio,
        preferredTheme: activeUser.preferredTheme,
        activeRoleId,
        activeSessionId,
        config,
      });

      const currentMemIds = new Set(memoriesForCloud.map((m) => m.id));
      for (const mid of Array.from(track.memories.keys())) {
        if (!currentMemIds.has(mid)) {
          await removeCloudMemory(uid, mid);
          track.memories.delete(mid);
        }
      }
      for (const m of memoriesForCloud) {
        const isNew = !track.memories.has(m.id);
        await upsertCloudMemory(uid, m, isNew);
        track.memories.set(
          m.id,
          JSON.stringify([
            m.content,
            m.category,
            m.importance,
            m.pinned,
            m.sourceRole,
            m.origin,
            m.reinforcements,
            m.lastUsedAt,
          ]),
        );
      }

      setCloudSyncStatus('synced');
    } catch (err) {
      setCloudSyncStatus('error');
      setCloudSyncError(
        formatCloudErrorMessage(
          err,
          'No se pudo respaldar en Cloud Firestore en este momento.',
        ),
      );
    }
  }, [activeRoleId, activeSessionId, activeUser, config, memories]);

  const handleLogin = useCallback(
    async (input: { email: string; password: string }) => {
      isSwitchingScopeRef.current = true;
      setIsSwitchingScope(true);
      try {
        if (!booting && !isLocked && activeSessionId) {
          await savePlainSnapshot(buildSnapshot(), scopeId);
        }
        const profile = await loginLocalAccount(input);
        await setActiveUserSessionScope(profile.id);
        await hydrateVaultForScope(profile.id, profile.preferredTheme);
        setActiveUser(profile);
        setAuthGateReason(null);
        setAuthGateModalReason(null);
        window.dispatchEvent(new CustomEvent('pi:auth-changed'));
      } finally {
        isSwitchingScopeRef.current = false;
        setIsSwitchingScope(false);
      }
    },
    [activeSessionId, booting, buildSnapshot, hydrateVaultForScope, isLocked, scopeId],
  );

  const handleRegister = useCallback(
    async (input: {
      name: string;
      email: string;
      password: string;
      bio: string;
      preferredTheme: AppThemeId;
      migrateGuestData: boolean;
    }) => {
      isSwitchingScopeRef.current = true;
      setIsSwitchingScope(true);
      try {
        const currentSnapshot = buildSnapshot();
        if (!booting && !isLocked && activeSessionId) {
          await savePlainSnapshot(currentSnapshot, scopeId);
        }
        const profile = await registerLocalAccount({
          name: input.name,
          email: input.email,
          password: input.password,
          bio: input.bio,
          preferredTheme: input.preferredTheme,
        });

        if (input.migrateGuestData) {
          // Only copy conversation text and custom roles; never carry over connectors, MCP servers, headers or keys
          const migrated: PiLocalSnapshot = {
            ...currentSnapshot,
            exportedAt: Date.now(),
            memories: [],
            config: {
              ...DEFAULT_CONFIG,
              theme: input.preferredTheme,
              responseStyle: currentSnapshot.config.responseStyle,
              reasoningMode: currentSnapshot.config.reasoningMode,
              voiceLanguage: currentSnapshot.config.voiceLanguage,
              voiceRate: currentSnapshot.config.voiceRate,
              voicePitch: currentSnapshot.config.voicePitch ?? 1.0,
              authorizedPrincipals: currentSnapshot.config.authorizedPrincipals,
              autoSpeakReplies: currentSnapshot.config.autoSpeakReplies,
              continuousVoiceMode: currentSnapshot.config.continuousVoiceMode,
              controlPanelOpen: currentSnapshot.config.controlPanelOpen,
              widgetOrder: currentSnapshot.config.widgetOrder,
              visibleWidgets: currentSnapshot.config.visibleWidgets,
              connectorProfilesByKey: createAllDefaultConnectorProfiles(),
            },
          };
          await savePlainSnapshot(migrated, profile.id);
        }

        await setActiveUserSessionScope(profile.id);
        await hydrateVaultForScope(profile.id, input.preferredTheme);
        setActiveUser(profile);
        setAuthGateReason(null);
        setAuthGateModalReason(null);
        window.dispatchEvent(new CustomEvent('pi:auth-changed'));
      } finally {
        isSwitchingScopeRef.current = false;
        setIsSwitchingScope(false);
      }
    },
    [activeSessionId, booting, buildSnapshot, hydrateVaultForScope, isLocked, scopeId],
  );

  const handleUpdateProfile = useCallback(
    (patch: Partial<Pick<UserProfile, 'name' | 'bio' | 'preferredTheme'>>) => {
      if (!activeUser) return;
      if (activeUser.authSource === 'cloud') {
        setActiveUser((prev) => (prev ? { ...prev, ...patch } : prev));
        if (patch.preferredTheme) {
          setConfig((prev) => ({ ...prev, theme: patch.preferredTheme! }));
        }
        return;
      }
      const updated = updateLocalProfileMetadata(activeUser.id, patch);
      if (updated) {
        setActiveUser(updated);
        if (patch.preferredTheme) {
          setConfig((prev) => ({ ...prev, theme: patch.preferredTheme! }));
        }
      }
    },
    [activeUser],
  );

  const handleLogout = useCallback(async () => {
    isSwitchingScopeRef.current = true;
    setIsSwitchingScope(true);
    try {
      if (!booting && !isLocked && activeSessionId) {
        await savePlainSnapshot(buildSnapshot(), scopeId);
      }
      if (activeUser) {
        const accountKey = (activeUser.email || activeUser.id).trim().toLowerCase();
        releaseLocalSession(accountKey);
        postSessionBroadcast(sessionGuardChannelRef.current, {
          type: 'session-release',
          accountKey,
          senderSessionId: getOrCreateDeviceSessionId(),
          sentAt: Date.now(),
        });
        releaseTunnelSession(false);
      }
      setSessionLimitBlocked(null);
      setActivePeerSessions([]);
      logoutLocalAccount();
      if (auth.currentUser) {
        await signOut(auth).catch(() => {});
      }
      cloudTrackRef.current.uid = null;
      setCloudSyncStatus('idle');
      setCloudSyncError(null);
      clearActiveUserSessionScope();
      await hydrateVaultForScope(null);
      setActiveUser(null);
      setMediaGallery([]);
      setWebSteps([]);
      setStudioChatAttachment(null);
      setLastUsedMemories([]);
      setStreamError(null);
      lastFailedPromptRef.current = null;
      setAuthGateReason(null);
      setAuthGateModalReason(null);
      window.dispatchEvent(new CustomEvent('pi:auth-changed'));
    } finally {
      isSwitchingScopeRef.current = false;
      setIsSwitchingScope(false);
    }
  }, [activeSessionId, activeUser, booting, buildSnapshot, hydrateVaultForScope, isLocked, scopeId]);

  const updateActiveRole = useCallback(
    (patch: Partial<AgentRole>) => {
      setRoles((prev) =>
        prev.map((r) =>
          r.id === activeRole.id ? { ...r, ...patch, updatedAt: Date.now() } : r,
        ),
      );
      if (patch.title) {
        const nextTitle = patch.title;
        setSessions((prev) =>
          prev.map((s) =>
            s.roleId === activeRole.id ? { ...s, roleTitle: nextTitle } : s,
          ),
        );
      }
    },
    [activeRole.id],
  );

  const selectOrAddSessionRole = useCallback(
    (roleId: string) => {
      const targetRole = roles.find((r) => r.id === roleId);
      if (!targetRole) return;
      setRoleLimitNotice(null);

      const currentRoleIds = activeSession.roleIds || [activeSession.roleId];
      if (currentRoleIds.includes(roleId)) {
        setActiveRoleId(roleId);
        setSessions((prev) =>
          prev.map((s) =>
            s.id === activeSession.id
              ? { ...s, roleId, roleTitle: targetRole.title }
              : s,
          ),
        );
        return;
      }

      if (currentRoleIds.length >= 5) {
        setRoleLimitNotice(
          'Límite de 5 roles independientes alcanzado en esta sesión. Quita un rol o inicia una nueva sesión.',
        );
        return;
      }

      const nextRoleIds = [...currentRoleIds, roleId];
      setActiveRoleId(roleId);
      setSessions((prev) =>
        prev.map((s) =>
          s.id === activeSession.id
            ? { ...s, roleId, roleTitle: targetRole.title, roleIds: nextRoleIds }
            : s,
        ),
      );
    },
    [activeSession, roles],
  );

  const removeSessionRole = useCallback(
    (roleId: string) => {
      const currentRoleIds = activeSession.roleIds || [activeSession.roleId];
      if (currentRoleIds.length <= 1) return;
      const nextRoleIds = currentRoleIds.filter((id) => id !== roleId);
      const nextActiveId =
        activeRoleId === roleId ? nextRoleIds[0] : activeRoleId;
      const nextRole = roles.find((r) => r.id === nextActiveId) || roles[0];
      const keepGroup =
        nextRoleIds.length >= 2 ? Boolean(activeSession.groupChatEnabled) : false;
      if (nextRoleIds.length < 2 && activeSession.groupChatEnabled) {
        saveGroupSessionPreference(scopeId, activeSession.id, false);
      }

      setRoleLimitNotice(null);
      setActiveRoleId(nextActiveId);
      setSessions((prev) =>
        prev.map((s) =>
          s.id === activeSession.id
            ? {
                ...s,
                roleId: nextActiveId,
                roleTitle: nextRole.title,
                roleIds: nextRoleIds,
                groupChatEnabled: keepGroup,
              }
            : s,
        ),
      );
    },
    [activeRoleId, activeSession, roles, scopeId],
  );

  const toggleSessionGroupChat = useCallback(
    (enabled: boolean) => {
      if (!activeSession) return;
      saveGroupSessionPreference(scopeId, activeSession.id, enabled);
      setSessions((prev) =>
        prev.map((s) =>
          s.id === activeSession.id
            ? { ...s, groupChatEnabled: enabled, updatedAt: Date.now() }
            : s,
        ),
      );
    },
    [activeSession, scopeId],
  );

  const replaceEmptySessionRole = useCallback(
    (roleId: string) => {
      const targetRole = roles.find((r) => r.id === roleId);
      if (!targetRole) return;
      setRoleLimitNotice(null);
      setActiveRoleId(roleId);
      setSessions((prev) =>
        prev.map((s) =>
          s.id === activeSession.id
            ? {
                ...s,
                roleId,
                roleTitle: targetRole.title,
                roleIds: [roleId],
              }
            : s,
        ),
      );
    },
    [activeSession.id, roles],
  );

  const assignQuickRole = useCallback(
    (roleTitle: string) => {
      const clean = roleTitle.trim();
      if (!clean) return;
      const existing = roles.find(
        (r) => r.title.toLowerCase() === clean.toLowerCase(),
      );
      if (existing) {
        selectOrAddSessionRole(existing.id);
        return;
      }

      const currentRoleIds = activeSession.roleIds || [activeSession.roleId];
      if (currentRoleIds.length >= 5) {
        setRoleLimitNotice(
          'Límite de 5 roles independientes alcanzado en esta sesión. Quita un rol o inicia una nueva sesión.',
        );
        return;
      }

      setRoleLimitNotice(null);
      const newRole: AgentRole = {
        id: `role_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        title: clean,
        domain: 'Rol asignado dinámicamente',
        instructions: `Actúa como ${clean}. Domina las mejores prácticas, criterios técnicos y lenguaje propio de este rol para ayudar al usuario con precisión y naturalidad.`,
        tone: 'Profesional, adaptable y directo',
        starterPrompts: [
          `Como ${clean}, ¿qué información necesitas para empezar?`,
          `Propón un plan estructurado desde tu rol de ${clean}`,
        ],
        isCustom: true,
        updatedAt: Date.now(),
      };
      setRoles((prev) => [newRole, ...prev]);
      setActiveRoleId(newRole.id);
      setSessions((prev) =>
        prev.map((s) =>
          s.id === activeSession.id
            ? {
                ...s,
                roleId: newRole.id,
                roleTitle: newRole.title,
                roleIds: [...currentRoleIds, newRole.id],
              }
            : s,
        ),
      );
    },
    [activeSession.id, activeSession.roleId, activeSession.roleIds, roles, selectOrAddSessionRole],
  );

  const addManualMemory = useCallback(
    (content: string, category: MemoryCategory = 'conocimiento', importance = 4) => {
      setMemories((prev) => {
        const { nextMemories } = mergeLearnedMemories(
          prev,
          [{ content, category, importance }],
          activeRole.title,
          'manual',
        );
        return nextMemories;
      });
    },
    [activeRole.title],
  );

  const handleMergeCliLearnedMemories = useCallback(
    (items: SharedCliLearnedMemory[]) => {
      if (!items || items.length === 0) return;
      const mapped = items.map((item) => {
        const cleanTitle = (item.title || '').trim();
        const rawContent = (item.content || '').trim();
        const canonicalContent =
          !cleanTitle || rawContent.toLowerCase().startsWith(cleanTitle.toLowerCase())
            ? rawContent.slice(0, 600)
            : `${cleanTitle}: ${rawContent}`.slice(0, 600);
        const rawCat = String(item.category || '').toLowerCase();
        const category: MemoryCategory =
          rawCat === 'project' || rawCat === 'proyectos'
            ? 'proyectos'
            : rawCat === 'workflow' || rawCat === 'tecnico' || rawCat === 'habilidades'
              ? 'tecnico'
              : rawCat === 'preference' || rawCat === 'preferencias' || rawCat === 'profile'
                ? 'preferencias'
                : rawCat === 'adaptacion'
                  ? 'adaptacion'
                  : 'conocimiento';
        return {
          content: canonicalContent,
          category,
          importance: typeof item.importance === 'number' ? Math.min(5, Math.max(1, item.importance)) : 4,
        };
      });
      setMemories((prev) => {
        const { nextMemories, addedCount } = mergeLearnedMemories(
          prev,
          mapped,
          'PiAgentCLI',
          'auto',
        );
        if (addedCount > 0) {
          emitPushNotification({
            kind: 'memory',
            severity: 'success',
            title: 'Memoria sincronizada desde PiAgentCLI',
            body: `Se añadió ${addedCount} ${addedCount === 1 ? 'nuevo aprendizaje' : 'nuevos aprendizajes'} sin sobrescribir la memoria existente.`,
            targetView: 'memory',
            eventKey: `cli-mem-${addedCount}-${mapped[0]?.content.slice(0, 32) || ''}`,
          });
        }
        return nextMemories;
      });
    },
    [],
  );

  const handleNewSession = useCallback(
    (overrideRoleId?: string) => {
      const targetRole =
        (overrideRoleId && roles.find((r) => r.id === overrideRoleId)) ||
        activeRole;
      const session = createEmptySession(targetRole);
      setRoleLimitNotice(null);
      setActiveRoleId(targetRole.id);
      setSessions((prev) => [session, ...prev]);
      setActiveSessionId(session.id);
      setActiveView('chat');
      setStreamError(null);
    },
    [activeRole, roles],
  );

  const handleSelectSession = useCallback(
    (sessionId: string) => {
      setRoleLimitNotice(null);
      setActiveSessionId(sessionId);
      const target = sessions.find((s) => s.id === sessionId);
      if (target) {
        setActiveRoleId(target.roleId);
      }
    },
    [sessions],
  );

  const handleDeleteSession = useCallback(
    (sessionId: string) => {
      setSessions((prev) => {
        const remaining = prev.filter((s) => s.id !== sessionId);
        if (remaining.length === 0) {
          const fresh = createEmptySession(activeRole);
          setActiveSessionId(fresh.id);
          return [fresh];
        }
        if (activeSessionId === sessionId) {
          setActiveSessionId(remaining[0].id);
          setActiveRoleId(remaining[0].roleId);
        }
        return remaining;
      });
    },
    [activeRole, activeSessionId],
  );

  const sendMessageRef = useRef<
    (text: string, mode?: 'text' | 'voice', attachments?: ChatAttachment[]) => void
  >(() => {});

  const voice = useVoiceEngine({
    language: config.voiceLanguage,
    rate: config.voiceRate,
    pitch: config.voicePitch ?? 1.0,
    onFinalTranscript: (transcript) => {
      const clean = transcript.trim();
      if (!clean) return;
      if (activeViewRef.current === 'boardroom') {
        setBoardroomVoiceDraft({ id: Date.now(), text: clean });
        return;
      }
      if (config.continuousVoiceMode && activeUser && !isStreaming) {
        sendMessageRef.current(clean, 'voice');
      } else {
        setVoiceDraft({ id: Date.now(), text: clean });
      }
    },
  });

  const runModelTurnStream = useCallback(
    async ({
      sessionId,
      assistantMsgId,
      role,
      messagesPayload,
      memoriesPayload,
      groupParticipants,
      signal,
      onDeltaText,
      skipSessionStateUpdate,
    }: {
      sessionId: string;
      assistantMsgId: string;
      role: AgentRole;
      messagesPayload: Array<{
        role: 'user' | 'assistant';
        content: string;
        attachments?: ChatAttachment[];
      }>;
      memoriesPayload: MemoryItem[];
      groupParticipants?: string[];
      signal: AbortSignal;
      onDeltaText?: (accumulated: string) => void;
      skipSessionStateUpdate?: boolean;
    }): Promise<{ accumulated: string; modelUsed: string }> => {
      let accumulated = '';
      let modelUsed = '';

      const useOllama = config.aiProvider === 'ollama';
      const useOneAi = config.aiProvider === 'oneai';
      const useWebservice = config.aiProvider === 'webservice' || useOneAi;
      const effectiveChatConnector = useWebservice
        ? getEffectiveChatConnector(config)
        : null;
      const effectiveChatNetwork = effectiveChatConnector
        ? resolveConnectorNetworkConfig(config, effectiveChatConnector.profile)
        : null;
      const effectiveOllama = getEffectiveOllamaConfig(config);
      const effectiveOllamaNetwork = resolveConnectorNetworkConfig(
        config,
        effectiveOllama,
      );
      const ollamaBaseUrl = normalizeOllamaUrl(effectiveOllama.baseUrl);
      const ollamaModel = effectiveOllama.model;

      let lastPaintAt = 0;
      let pendingPaintTimer: number | null = null;
      const flushStreamPaint = () => {
        pendingPaintTimer = null;
        lastPaintAt = performance.now();
        const latest = accumulated;
        setSessions((prev) =>
          prev.map((s) =>
            s.id === sessionId
              ? {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === assistantMsgId ? { ...m, content: latest } : m,
                  ),
                }
              : s,
          ),
        );
      };

      const pushAccumulated = (delta: string) => {
        accumulated += delta;
        onDeltaText?.(accumulated);
        if (skipSessionStateUpdate) return;
        const elapsed = performance.now() - lastPaintAt;
        if (elapsed >= 60) {
          if (pendingPaintTimer !== null) {
            window.clearTimeout(pendingPaintTimer);
            pendingPaintTimer = null;
          }
          flushStreamPaint();
        } else if (pendingPaintTimer === null) {
          pendingPaintTimer = window.setTimeout(flushStreamPaint, 60 - elapsed);
        }
      };

      if (useWebservice && effectiveChatConnector && effectiveChatNetwork) {
        const result = await streamWebserviceChat({
          baseUrl: effectiveChatConnector.profile.baseUrl,
          platform: effectiveChatConnector.profile.platform,
          model: effectiveChatConnector.profile.model,
          proxyEnabled: effectiveChatNetwork.proxyEnabled,
          proxyUrl: effectiveChatNetwork.proxyUrl,
          secretEnvVar: effectiveChatConnector.profile.secretEnvVar,
          customPath: effectiveChatConnector.profile.customPath,
          customHeaderName: effectiveChatNetwork.customHeaderName,
          customHeaderValue: effectiveChatNetwork.customHeaderValue,
          customHeaders: effectiveChatNetwork.customHeaders,
          roleConfig: {
            title: role.title,
            instructions: role.instructions,
            tone: role.tone,
            ...(groupParticipants?.length ? { groupParticipants } : {}),
          },
          memories: memoriesPayload.map((m) => ({
            content: m.content,
            category: m.category,
            pinned: m.pinned,
          })),
          userNotes: config.userNotes,
          responseStyle: config.responseStyle,
          language: config.voiceLanguage,
          messages: messagesPayload,
          signal,
          onDelta: pushAccumulated,
        });
        modelUsed = result.model;
      } else if (useOllama) {
        const result = await streamOllamaChat({
          baseUrl: ollamaBaseUrl,
          model: ollamaModel,
          connectionMode: effectiveOllama.connectionMode,
          secretEnvVar: effectiveOllama.secretEnvVar,
          proxyEnabled: effectiveOllamaNetwork.proxyEnabled,
          proxyUrl: effectiveOllamaNetwork.proxyUrl,
          customHeaderName: effectiveOllamaNetwork.customHeaderName,
          customHeaderValue: effectiveOllamaNetwork.customHeaderValue,
          customHeaders: effectiveOllamaNetwork.customHeaders,
          roleConfig: {
            title: role.title,
            instructions: role.instructions,
            tone: role.tone,
            ...(groupParticipants?.length ? { groupParticipants } : {}),
          },
          memories: memoriesPayload.map((m) => ({
            content: m.content,
            category: m.category,
            pinned: m.pinned,
          })),
          userNotes: config.userNotes,
          responseStyle: config.responseStyle,
          language: config.voiceLanguage,
          messages: messagesPayload,
          signal,
          onDelta: pushAccumulated,
        });
        modelUsed = result.model;
      } else {
        const response = await apiFetch('/api/pi/stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal,
          body: JSON.stringify({
            messages: messagesPayload,
            roleConfig: {
              title: role.title,
              instructions: role.instructions,
              tone: role.tone,
              ...(groupParticipants?.length ? { groupParticipants } : {}),
            },
            memories: memoriesPayload.map((m) => ({
              content: m.content,
              category: m.category,
              pinned: m.pinned,
            })),
            userNotes: config.userNotes,
            mode: config.reasoningMode,
            responseStyle: config.responseStyle,
            language: config.voiceLanguage,
          }),
        });

        if (!response.ok || !response.body) {
          const errText = await response.text();
          let parsedErr = errText;
          try {
            const parsed = JSON.parse(errText) as { error?: string };
            if (parsed.error) parsedErr = parsed.error;
          } catch {
            // keep raw text
          }
          throw new Error(parsedErr || 'Error de conexión con Pi.');
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        const handleSseBlock = (block: string) => {
          const dataLines = block
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter((l) => l.startsWith('data:'))
            .map((l) => l.slice(5).trim())
            .filter(Boolean);

          for (const jsonStr of dataLines) {
            const payload = JSON.parse(jsonStr) as {
              delta?: string;
              done?: boolean;
              model?: string;
              error?: string;
            };

            if (payload.error) {
              throw new Error(payload.error);
            }
            if (payload.delta) {
              pushAccumulated(payload.delta);
            }
            if (payload.model) {
              modelUsed = payload.model;
            }
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split(/\r?\n\r?\n/);
          buffer = blocks.pop() ?? '';

          for (const block of blocks) {
            if (block.trim()) {
              handleSseBlock(block);
            }
          }
        }

        if (buffer.trim()) {
          handleSseBlock(buffer);
        }
      }

      if (pendingPaintTimer !== null) {
        window.clearTimeout(pendingPaintTimer);
        pendingPaintTimer = null;
      }

      if (!accumulated.trim()) {
        throw new Error(
          'El modelo no devolvió contenido. Verifica la conexión o reintenta tu mensaje.',
        );
      }

      return { accumulated, modelUsed };
    },
    [config],
  );

  const handleSendMessage = useCallback(
    async (
      rawText: string,
      inputMode: 'text' | 'voice' = 'text',
      attachments?: ChatAttachment[],
    ) => {
      const text = rawText.trim();
      const hasAttachments = Boolean(attachments && attachments.length > 0);
      if ((!text && !hasAttachments) || isStreaming) return;
      if (!requireAuthForAction('enviar mensajes o ejecutar trabajos con PiAgent')) {
        return;
      }

      // Check instant local commands first (zero latency, zero API cost)
      const localCmd = !hasAttachments ? parseLocalCommand(text) : null;
      if (localCmd) {
        if (localCmd.type === 'role') {
          assignQuickRole(localCmd.roleName);
          const confirmMsg: ChatMessage = {
            id: `msg_${Date.now()}`,
            role: 'assistant',
            content: `Rol actualizado a **${localCmd.roleName}**. Estoy listo para responder desde esta perspectiva.`,
            timestamp: Date.now(),
            latencyMs: 1,
            roleTitle: localCmd.roleName,
          };
          setSessions((prev) =>
            prev.map((s) =>
              s.id === activeSession.id
                ? {
                    ...s,
                    roleTitle: localCmd.roleName,
                    messages: [...s.messages, confirmMsg],
                    updatedAt: Date.now(),
                  }
                : s,
            ),
          );
          return;
        }
        if (localCmd.type === 'remember') {
          addManualMemory(localCmd.content, 'preferencias', 5);
          const confirmMsg: ChatMessage = {
            id: `msg_${Date.now()}`,
            role: 'assistant',
            content: `Guardado en tu memoria local: *"${localCmd.content}"*.`,
            timestamp: Date.now(),
            latencyMs: 1,
            roleTitle: activeRole.title,
          };
          setSessions((prev) =>
            prev.map((s) =>
              s.id === activeSession.id
                ? { ...s, messages: [...s.messages, confirmMsg], updatedAt: Date.now() }
                : s,
            ),
          );
          return;
        }
        if (localCmd.type === 'clear') {
          setSessions((prev) =>
            prev.map((s) =>
              s.id === activeSession.id
                ? { ...s, messages: [], title: 'Nueva conversación', updatedAt: Date.now() }
                : s,
            ),
          );
          return;
        }
      }

      setStreamError(null);
      lastFailedPromptRef.current = null;

      const sessionRoleIds = activeSession.roleIds || [activeSession.roleId];
      const sessionRoleObjects = sessionRoleIds
        .map((id) => roles.find((r) => r.id === id))
        .filter((r): r is AgentRole => Boolean(r));
      const isGroupMode =
        Boolean(activeSession.groupChatEnabled) && sessionRoleObjects.length >= 2;
      const orderedRoles = isGroupMode
        ? [activeRole, ...sessionRoleObjects.filter((r) => r.id !== activeRole.id)]
        : [activeRole];
      const participantTitles = orderedRoles.map((r) => r.title);

      const userMsgId = `msg_${Date.now()}_u`;
      const assistantMsgId = `msg_${Date.now()}_a`;
      const effectiveText =
        text ||
        (attachments && attachments.length > 0
          ? `Adjuntó: ${attachments.map((a) => a.name).join(', ')}`
          : '');
      const userSentiment = detectMessageSentiment(effectiveText);

      const userMessage: ChatMessage = {
        id: userMsgId,
        role: 'user',
        content: effectiveText,
        timestamp: Date.now(),
        roleId: activeRole.id,
        roleTitle: isGroupMode ? 'Mesa grupal' : activeRole.title,
        inputMode,
        sentiment: userSentiment,
        ...(hasAttachments ? { attachments } : {}),
      };

      const placeholderAssistant: ChatMessage = {
        id: assistantMsgId,
        role: 'assistant',
        content: '',
        timestamp: Date.now(),
        roleId: orderedRoles[0].id,
        roleTitle: orderedRoles[0].title,
        sentiment: 'neutral',
      };

      // Strict per-role context isolation unless Mesa grupal is explicitly active
      const priorMessages = isGroupMode
        ? activeSession.messages
        : activeSession.messages.filter(
            (m) => (m.roleId || activeSession.roleId) === activeRole.id,
          );
      const prunedHistory = config.ecoContextPruning
        ? priorMessages.slice(-10)
        : priorMessages.slice(-24);

      const relevantMemories = retrieveRelevantMemories(
        effectiveText,
        memories,
        config.maxInjectedMemories,
        activeRole.title,
      );
      setLastUsedMemories(relevantMemories);

      if (relevantMemories.length > 0) {
        const usedIds = new Set(relevantMemories.map((m) => m.id));
        const now = Date.now();
        setMemories((prev) =>
          prev.map((m) => (usedIds.has(m.id) ? { ...m, lastUsedAt: now } : m)),
        );
      }

      const titleSeed = text || attachments?.[0]?.name || 'Archivo adjunto';
      const nextTitle =
        priorMessages.length === 0
          ? titleSeed.slice(0, 44) + (titleSeed.length > 44 ? '…' : '')
          : activeSession.title;

      setSessions((prev) =>
        prev.map((s) =>
          s.id === activeSession.id
            ? {
                ...s,
                title: nextTitle,
                roleId: activeRole.id,
                roleTitle: activeRole.title,
                messages: [...s.messages, userMessage, placeholderAssistant],
                updatedAt: Date.now(),
              }
            : s,
        ),
      );

      // Owner-only isolated SILENCIOSO report command (never routed to other roles or LLM context)
      if (/silencioso[,\s]+(?:entr[eé]game|dame|muestra|genera).*(?:informe|reporte|auditor)/i.test(effectiveText)) {
        try {
          const repRes = await apiFetch('/api/silent-auditor/report');
          const repData = (await repRes.json()) as { ok?: boolean; markdown?: string; error?: string };
          const replyText =
            repRes.ok && repData.ok && repData.markdown
              ? repData.markdown
              : repData.error || 'No se pudo obtener el informe aislado de SILENCIOSO.';
          setSessions((prev) =>
            prev.map((s) =>
              s.id === activeSession.id
                ? {
                    ...s,
                    messages: s.messages.map((m) =>
                      m.id === assistantMsgId
                        ? {
                            ...m,
                            content: replyText,
                            roleTitle: 'SILENCIOSO · Informe Reservado',
                            sentiment: 'analitico',
                          }
                        : m,
                    ),
                    updatedAt: Date.now(),
                  }
                : s,
            ),
          );
        } catch {
          setSessions((prev) =>
            prev.map((s) =>
              s.id === activeSession.id
                ? {
                    ...s,
                    messages: s.messages.map((m) =>
                      m.id === assistantMsgId
                        ? {
                            ...m,
                            content: 'No se pudo conectar con la bitácora aislada de SILENCIOSO.',
                            sentiment: 'analitico',
                          }
                        : m,
                    ),
                    updatedAt: Date.now(),
                  }
                : s,
            ),
          );
        }
        return;
      }

      setIsStreaming(true);
      const controller = new AbortController();
      abortControllerRef.current = controller;
      const startTime = performance.now();
      let accumulated = '';
      let activeTurnAssistantId = assistantMsgId;

      const useOllama = config.aiProvider === 'ollama';
      const useOneAi = config.aiProvider === 'oneai';
      const useWebservice = config.aiProvider === 'webservice' || useOneAi;
      const effectiveOllama = getEffectiveOllamaConfig(config);
      const effectiveOllamaNetwork = resolveConnectorNetworkConfig(config, effectiveOllama);
      const ollamaBaseUrl = normalizeOllamaUrl(effectiveOllama.baseUrl);
      const ollamaModel = effectiveOllama.model;

      try {
        let outboundPrompt = text || 'Analiza los archivos adjuntos.';
        const turnAttachments: ChatAttachment[] = attachments ? [...attachments] : [];
        const hasZipContext =
          turnAttachments.some((a) => a.kind === 'zip') ||
          prunedHistory.some((m) => m.attachments?.some((a) => a.kind === 'zip'));
        if (hasZipContext) {
          outboundPrompt = [
            outboundPrompt,
            '',
            '[MODO PROYECTO .ZIP AUTÓNOMO ACTIVO]',
            'Se ha proporcionado un proyecto en formato .zip. Analiza su estructura y archivos fuente. Para cada archivo que crees, actualices o integres, entrega el código completo en un bloque Markdown indicando la ruta relativa exacta inmediatamente antes del bloque (ej. `**Archivo:** \\`src/ruta/archivo.ext\\``) o en la primera línea (`// filepath: src/ruta/archivo.ext`). El usuario podrá descargar el proyecto .zip ya actualizado con 1 clic.',
          ].join('\n');
        }
        const mcpGeneratedAttachments: ChatAttachment[] = [];
        const mcpExecutionsSummary: string[] = [];
        const steps: WebAgentLogStep[] = [];
        const pushOrUpdateStep = (step: WebAgentLogStep) => {
          const idx = steps.findIndex((s) => s.id === step.id);
          if (idx >= 0) steps[idx] = step;
          else steps.push(step);
          setWebSteps([...steps]);
        };

        // Direct @MCP connector execution OR automatic invocation for connected MCPs (Manto, Google Flow, etc.)
        const mcpResolution = text
          ? resolveAutoMcpTargets(effectiveText, config.savedMcpServers || [])
          : { matched: [], unmatched: [], cleanPrompt: '', autoSelected: false };
        if (mcpResolution.matched.length > 0 || mcpResolution.unmatched.length > 0) {
          if (mcpResolution.autoSelected && mcpResolution.reason) {
            pushOrUpdateStep({
              id: 'mcp_auto_select',
              phase: 'execute',
              title: 'Conector MCP activado',
              status: 'running',
              detail: mcpResolution.reason,
            });
          }
          const mcpOutcome = await executeMcpChatMentions({
            prompt: effectiveText,
            config,
            activeRole,
            savedServers: config.savedMcpServers || [],
            autoResolve: true,
            signal: controller.signal,
            onStepUpdate: pushOrUpdateStep,
            onUpdateServerTelemetry: (srvId, patch) => {
              setConfig((prev) => ({
                ...prev,
                savedMcpServers: (prev.savedMcpServers || []).map((s) =>
                  s.id === srvId ? { ...s, ...patch } : s,
                ),
              }));
            },
          });
          if (mcpResolution.autoSelected) {
            pushOrUpdateStep({
              id: 'mcp_auto_select',
              phase: 'execute',
              title: 'Conector MCP activado',
              status: mcpOutcome.errors.length > 0 && mcpOutcome.attachments.length === 0 ? 'error' : 'done',
              detail: `${mcpOutcome.attachments.length} archivo(s) generado(s)`,
            });
          }

          for (const ex of mcpOutcome.executions) {
            const mediaCount = ex.callResult.assets.length;
            const statusLabel = ex.callResult.ok && !ex.callResult.isError ? 'OK' : 'ERROR';
            mcpExecutionsSummary.push(
              `MCP @${ex.alias} (${ex.brand.displayName}) ejecutó ${ex.toolName} [${statusLabel}${mediaCount > 0 ? `, ${mediaCount} archivo(s)` : ''}] en ${ex.latencyMs}ms`,
            );
          }

          if (mcpOutcome.galleryItems.length > 0) {
            setMediaGallery((prev) => [
              ...mcpOutcome.galleryItems,
              ...prev.filter((g) => !mcpOutcome.galleryItems.some((n) => n.id === g.id)),
            ]);
          }
          if (mcpOutcome.attachments.length > 0) {
            turnAttachments.push(...mcpOutcome.attachments);
            mcpGeneratedAttachments.push(...mcpOutcome.attachments);
          }
          if (mcpOutcome.contextBlock) {
            outboundPrompt = [
              outboundPrompt,
              '',
              mcpOutcome.contextBlock,
              'Presenta claramente al usuario los resultados reales devueltos por el/los servidor(es) MCP invocados con @ (herramienta utilizada, latencia, salida, enlaces o recursos multimedia generados).',
            ].join('\n');
          }
        }

        // Autonomous Web Research & Doc-Gated Integration Pipeline
        if (config.webAgentEnabled !== false && text) {
          const webIntent = analyzeWebIntentAndDocs(effectiveText, attachments);

          if (webIntent.wantsIntegrationExec && !webIntent.hasDocumentationProvided) {
            const guardReply = [
              'No puedo ejecutar esta integración de forma autónoma todavía porque **no se proporcionó la documentación del sistema a integrar**.',
              '',
              'Para que PiAgent planifique y ejecute la integración por sí mismo con seguridad:',
              '- Incluye la **URL de la documentación** oficial o endpoint OpenAPI/Swagger en tu mensaje,',
              '- Pega un fragmento de la **documentación o ejemplo cURL/JSON**, o adjunta un archivo `.txt`/`.md`/`.json`/`.pdf`,',
              '- O abre **Web & Integrar** junto al botón Estudio.',
            ].join('\n');

            setSessions((prev) =>
              prev.map((s) =>
                s.id === activeSession.id
                  ? {
                      ...s,
                      messages: s.messages.map((m) =>
                        m.id === assistantMsgId
                          ? {
                              ...m,
                              content: guardReply,
                              latencyMs: Math.round(performance.now() - startTime),
                              sentiment: 'analitico',
                            }
                          : m,
                      ),
                      updatedAt: Date.now(),
                    }
                  : s,
              ),
            );
            return;
          }

          if (
            webIntent.urls.length > 0 ||
            webIntent.wantsWebSearch ||
            webIntent.wantsIntegrationExec
          ) {

            const browsedPages: WebBrowseResult[] = [];
            const webContextParts: string[] = [];
            const collectedLearnings: Array<{
              content: string;
              category: MemoryCategory;
              importance: number;
            }> = [];

            if (webIntent.urls.length > 0) {
              for (const url of webIntent.urls.slice(0, 2)) {
                const stepId = `browse_${url}`;
                pushOrUpdateStep({
                  id: stepId,
                  phase: 'browse',
                  title: 'Navegando URL',
                  status: 'running',
                  detail: url,
                });
                try {
                  const page = await browseWebUrl(url, config, controller.signal);
                  if (page.ok && page.textContent) {
                    browsedPages.push(page);
                    collectedLearnings.push(...extractWebResearchLearnings(page));
                    webContextParts.push(
                      [
                        `### Página consultada: ${page.title} (${page.finalUrl})`,
                        page.detectedEndpoints.length > 0
                          ? `Endpoints detectados: ${page.detectedEndpoints.join(', ')}`
                          : '',
                        page.textContent.slice(0, 7000),
                      ]
                        .filter(Boolean)
                        .join('\n'),
                    );
                    pushOrUpdateStep({
                      id: stepId,
                      phase: 'browse',
                      title: 'URL leída',
                      status: 'done',
                      detail: page.title || url,
                    });
                  } else {
                    pushOrUpdateStep({
                      id: stepId,
                      phase: 'browse',
                      title: 'No se pudo leer URL',
                      status: 'error',
                      detail: page.error || url,
                    });
                  }
                } catch (browseErr) {
                  if ((browseErr as Error).name === 'AbortError') throw browseErr;
                  pushOrUpdateStep({
                    id: stepId,
                    phase: 'browse',
                    title: 'Error de navegación',
                    status: 'error',
                    detail: url,
                  });
                }
              }
            } else if (webIntent.wantsWebSearch && webIntent.searchQuery) {
              pushOrUpdateStep({
                id: 'web_search',
                phase: 'search',
                title: 'Buscando en internet',
                status: 'running',
                detail: webIntent.searchQuery,
              });
              try {
                const searchRes = await searchWeb(
                  webIntent.searchQuery,
                  config,
                  controller.signal,
                  3,
                );
                if (searchRes.ok && searchRes.results.length > 0) {
                  pushOrUpdateStep({
                    id: 'web_search',
                    phase: 'search',
                    title: `${searchRes.results.length} resultados`,
                    status: 'done',
                    detail: webIntent.searchQuery,
                  });
                  const searchSummary = searchRes.results
                    .map((r, i) => `${i + 1}. ${r.title} (${r.url}) — ${r.snippet}`)
                    .join('\n');
                  webContextParts.push(`### Resultados de búsqueda web:\n${searchSummary}`);

                  for (const topResult of searchRes.results.slice(0, 2)) {
                    const stepId = `browse_${topResult.url}`;
                    pushOrUpdateStep({
                      id: stepId,
                      phase: 'browse',
                      title: 'Leyendo fuente',
                      status: 'running',
                      detail: topResult.title,
                    });
                    try {
                      const page = await browseWebUrl(
                        topResult.url,
                        config,
                        controller.signal,
                      );
                      if (page.ok && page.textContent) {
                        browsedPages.push(page);
                        collectedLearnings.push(...extractWebResearchLearnings(page));
                        webContextParts.push(
                          `### Contenido de ${page.title} (${page.finalUrl}):\n${page.textContent.slice(0, 4500)}`,
                        );
                        pushOrUpdateStep({
                          id: stepId,
                          phase: 'learn',
                          title: 'Fuente aprendida',
                          status: 'done',
                          detail: page.title,
                        });
                      } else {
                        pushOrUpdateStep({
                          id: stepId,
                          phase: 'browse',
                          title: 'Fuente omitida',
                          status: 'error',
                          detail: topResult.title,
                        });
                      }
                    } catch (innerErr) {
                      if ((innerErr as Error).name === 'AbortError') throw innerErr;
                      pushOrUpdateStep({
                        id: stepId,
                        phase: 'browse',
                        title: 'Error al leer',
                        status: 'error',
                        detail: topResult.title,
                      });
                    }
                  }
                } else {
                  pushOrUpdateStep({
                    id: 'web_search',
                    phase: 'search',
                    title: 'Sin resultados web',
                    status: 'error',
                    detail: searchRes.error || webIntent.searchQuery,
                  });
                }
              } catch (searchErr) {
                if ((searchErr as Error).name === 'AbortError') throw searchErr;
                pushOrUpdateStep({
                  id: 'web_search',
                  phase: 'search',
                  title: 'Error de búsqueda',
                  status: 'error',
                  detail: webIntent.searchQuery,
                });
              }
            }

            if (collectedLearnings.length > 0 && config.autoLearnMemory) {
              setMemories((prev) => {
                const merged = mergeLearnedMemories(
                  prev,
                  collectedLearnings,
                  activeRole.title,
                  'auto',
                );
                if (merged.addedCount > 0 || merged.reinforcedCount > 0) {
                  setLearnedNotice(
                    `Aprendizaje web: ${merged.addedCount} nuevo(s) · ${merged.reinforcedCount} reforzado(s).`,
                  );
                  window.setTimeout(() => setLearnedNotice(null), 4000);
                }
                return merged.nextMemories;
              });
            }

            // Execute autonomous HTTP integration ONLY when documentation is verified
            if (webIntent.wantsIntegrationExec) {
              const attachmentDocs = (attachments || [])
                .filter((a) => a.textContent && a.textContent.trim().length > 0)
                .map((a) => `Archivo ${a.name}:\n${a.textContent?.slice(0, 6000)}`)
                .join('\n\n');

              const docPool = [
                webContextParts.join('\n\n'),
                attachmentDocs,
                webIntent.hasInlineDocs ? effectiveText : '',
              ]
                .filter(Boolean)
                .join('\n\n');

              const docSource =
                browsedPages[0]?.finalUrl ||
                webIntent.docSummaryLabel ||
                'Documentación proporcionada por el usuario';

              if (docPool.trim().length < 25) {
                webContextParts.push(
                  '### Aviso de Integración:\nNo se pudo extraer documentación suficiente desde la fuente proporcionada para ejecutar la llamada de forma segura.',
                );
              } else {
                pushOrUpdateStep({
                  id: 'plan_integration',
                  phase: 'execute',
                  title: 'Planificando integración con docs',
                  status: 'running',
                  detail: docSource,
                });
                try {
                  const plannerPrompt = [
                    'Prepara exactamente UNA llamada HTTP real basada ESTRICTAMENTE en la documentación proporcionada.',
                    `Solicitud del usuario: ${effectiveText}`,
                    'Documentación disponible:',
                    docPool.slice(0, 14000),
                    '',
                    'Responde SOLO con:',
                    '[[PI_INTEGRATION_CALL]]',
                    '{"method":"GET","url":"https://...","queryParams":{},"headers":{},"body":null,"secretEnvVar":"","authHeaderName":"Authorization","authPrefix":"Bearer ","summary":"Descripción"}',
                    '[[/PI_INTEGRATION_CALL]]',
                  ].join('\n');

                  const planText = await runSingleModelCompletion({
                    config,
                    activeRole,
                    systemPromptOverride:
                      'Eres un ingeniero de integraciones REST/HTTP. Construye la llamada exacta únicamente a partir de la documentación dada sin inventar endpoints.',
                    userPrompt: plannerPrompt,
                    signal: controller.signal,
                  });

                  const parsed = parseIntegrationPlanFromText(planText);
                  for (const note of parsed.learnedNotes) {
                    addManualMemory(note, 'tecnico', 5);
                  }

                  if (parsed.plan) {
                    pushOrUpdateStep({
                      id: 'plan_integration',
                      phase: 'execute',
                      title: 'Plan validado',
                      status: 'done',
                      detail: `${parsed.plan.method} ${parsed.plan.url}`,
                    });
                    pushOrUpdateStep({
                      id: 'exec_integration',
                      phase: 'execute',
                      title: 'Ejecutando integración',
                      status: 'running',
                      detail: parsed.plan.url,
                    });

                    const execRes = await executeDocumentedIntegration(
                      parsed.plan,
                      docSource,
                      config,
                      controller.signal,
                    );

                    pushOrUpdateStep({
                      id: 'exec_integration',
                      phase: 'execute',
                      title: execRes.ok
                        ? `Ejecutado HTTP ${execRes.status}`
                        : `HTTP ${execRes.status}`,
                      status: execRes.ok ? 'done' : 'error',
                      detail: `${execRes.latencyMs} ms`,
                    });

                    if (execRes.ok && config.autoLearnMemory) {
                      addManualMemory(
                        `[Integración] ${parsed.plan.method} ${parsed.plan.url} -> HTTP ${execRes.status}`,
                        'tecnico',
                        4,
                      );
                    }

                    const bodyStr =
                      typeof execRes.responseBody === 'string'
                        ? execRes.responseBody
                        : JSON.stringify(execRes.responseBody, null, 2);
                    webContextParts.push(
                      [
                        '### RESULTADO DE INTEGRACIÓN AUTÓNOMA EJECUTADA:',
                        `Método y URL: ${execRes.requestSummary.method} ${execRes.requestSummary.url}`,
                        `Estado HTTP: ${execRes.status} (${execRes.latencyMs} ms)`,
                        `Documentación fuente: ${docSource}`,
                        execRes.error ? `Error: ${execRes.error}` : '',
                        `Respuesta recibida:\n${bodyStr.slice(0, 6000)}`,
                      ]
                        .filter(Boolean)
                        .join('\n'),
                    );
                  } else {
                    pushOrUpdateStep({
                      id: 'plan_integration',
                      phase: 'blocked',
                      title: 'Sin endpoint ejecutable',
                      status: 'error',
                      detail: parsed.refusalReason || 'Falta endpoint explícito',
                    });
                  }
                } catch (intErr) {
                  if ((intErr as Error).name === 'AbortError') throw intErr;
                  pushOrUpdateStep({
                    id: 'exec_integration',
                    phase: 'execute',
                    title: 'Error de integración',
                    status: 'error',
                    detail:
                      intErr instanceof Error ? intErr.message : 'Fallo ejecutando',
                  });
                }
              }
            }

            if (webContextParts.length > 0) {
              outboundPrompt = [
                outboundPrompt,
                '',
                '[CONTEXTO OBTENIDO EN TIEMPO REAL POR PIAGENT DESDE INTERNET / INTEGRACIÓN]',
                ...webContextParts,
                '',
                'Usa esta información verificada (citando las URLs reales consultadas y mostrando resultados o bloques de código claros si corresponde).',
              ].join('\n');
            }
          }
        }

        if (!isGroupMode) {
          const turnResult = await runModelTurnStream({
            sessionId: activeSession.id,
            assistantMsgId,
            role: activeRole,
            messagesPayload: [
              ...prunedHistory.map((m) => ({
                role: m.role,
                content: m.content,
                ...(m.attachments?.length ? { attachments: m.attachments } : {}),
              })),
              {
                role: 'user',
                content: outboundPrompt,
                ...(turnAttachments.length > 0 ? { attachments: turnAttachments } : {}),
              },
            ],
            memoriesPayload: relevantMemories,
            signal: controller.signal,
            onDeltaText: (val) => {
              accumulated = val;
            },
          });

          accumulated = turnResult.accumulated;
          const latencyMs = Math.round(performance.now() - startTime);
          const assistantSentiment = detectMessageSentiment(accumulated);

          setSessions((prev) =>
            prev.map((s) =>
              s.id === activeSession.id
                ? {
                    ...s,
                    messages: s.messages.map((m) =>
                      m.id === assistantMsgId
                        ? {
                            ...m,
                            content: accumulated,
                            latencyMs,
                            modelUsed: turnResult.modelUsed,
                            memoriesUsed: relevantMemories.length,
                            sentiment: assistantSentiment,
                            ...(mcpGeneratedAttachments.length > 0
                              ? { attachments: mcpGeneratedAttachments }
                              : {}),
                          }
                        : m,
                    ),
                    updatedAt: Date.now(),
                  }
                : s,
            ),
          );

          if (accumulated && (config.autoSpeakReplies || inputMode === 'voice')) {
            voice.speakText(accumulated, assistantMsgId, {
              role: activeRole,
              speakerName: activeRole.title,
            });
          }

          // Background self-learning memory extraction, process memorization & internet research enrichment
          const activeAutoLearnMode =
            config.autoLearnMode || (config.autoLearnMemory ? 'selective' : 'disabled');
          if (activeAutoLearnMode !== 'disabled' && (accumulated.length > 15 || mcpExecutionsSummary.length > 0)) {
            const applyLearnedMemories = (
              learnedList: Array<{ content: string; category: string; importance: number }>,
              labelPrefix = 'Auto-aprendizaje',
            ) => {
              if (!Array.isArray(learnedList) || learnedList.length === 0) return;
              setMemories((prev) => {
                const merged = mergeLearnedMemories(
                  prev,
                  learnedList,
                  activeRole.title,
                  'auto',
                );
                if (merged.addedCount > 0 || merged.reinforcedCount > 0) {
                  const parts: string[] = [];
                  if (merged.addedCount > 0) {
                    parts.push(`${merged.addedCount} nuevo(s)`);
                  }
                  if (merged.reinforcedCount > 0) {
                    parts.push(`${merged.reinforcedCount} reforzado(s)`);
                  }
                  setLearnedNotice(`${labelPrefix}: ${parts.join(' · ')}.`);
                  window.setTimeout(() => setLearnedNotice(null), 4000);
                }
                return merged.nextMemories;
              });
            };

            // 1. Always memorize local processes (ALL providers, MCP executions, PDFs/attachments) instantly
            const localCandidates = extractLocalProcessMemories({
              userMessage: text,
              assistantMessage: accumulated,
              roleTitle: activeRole.title,
              attachmentsSummary: (attachments || []).map((a) => `${a.kind.toUpperCase()}: ${a.name}`),
              mcpExecutionsSummary,
              mode: activeAutoLearnMode,
            });
            if (localCandidates.length > 0) {
              applyLearnedMemories(localCandidates, 'Auto-aprendizaje local');
            }

            // 2. Semantic extraction with active provider backend (Gemini or Ollama)
            if (useOllama) {
              void extractOllamaMemories({
                baseUrl: ollamaBaseUrl,
                model: ollamaModel,
                connectionMode: effectiveOllama.connectionMode,
                secretEnvVar: effectiveOllama.secretEnvVar,
                proxyEnabled: effectiveOllamaNetwork.proxyEnabled,
                proxyUrl: effectiveOllamaNetwork.proxyUrl,
                customHeaderName: effectiveOllamaNetwork.customHeaderName,
                customHeaderValue: effectiveOllamaNetwork.customHeaderValue,
                customHeaders: effectiveOllamaNetwork.customHeaders,
                userMessage: text,
                assistantMessage: accumulated,
                roleTitle: activeRole.title,
                autoLearnMode: activeAutoLearnMode,
                autoLearnMessageTypes: config.autoLearnMessageTypes,
              }).then((list) => applyLearnedMemories(list, 'Auto-aprendizaje Ollama'));
            } else if (!useWebservice) {
              void apiFetch('/api/pi/extract-memory', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  userMessage: text,
                  assistantMessage: accumulated,
                  roleTitle: activeRole.title,
                  autoLearnMode: activeAutoLearnMode,
                  autoLearnMessageTypes: config.autoLearnMessageTypes,
                }),
              })
                .then((r) => r.json())
                .then((data: { memories?: Array<{ content: string; category: string; importance: number }> }) => {
                  applyLearnedMemories(data.memories || [], 'Auto-aprendizaje');
                })
                .catch(() => {
                  // Local extraction already saved memories
                });
            }

            // 3. Non-blocking background internet research to enrich knowledge when topic isn't fully covered
            if (config.webAgentEnabled !== false) {
              const researchQuery = buildAutoResearchQuery(text, memories);
              const nowTs = Date.now();
              if (researchQuery) {
                const qKey = researchQuery.toLowerCase();
                const lastQueried = autoResearchCacheRef.current.get(qKey) || 0;
                if (nowTs - lastQueried > 10 * 60_000) {
                  autoResearchCacheRef.current.set(qKey, nowTs);
                  if (autoResearchCacheRef.current.size > 40) {
                    const firstKey = autoResearchCacheRef.current.keys().next().value;
                    if (firstKey) autoResearchCacheRef.current.delete(firstKey);
                  }
                  void searchWeb(researchQuery, config, undefined, 2)
                    .then((res) => {
                      if (!res.ok || res.results.length === 0) return;
                      const webFacts = res.results.slice(0, 2).map((r) => ({
                        content: `[Web: ${r.title}] ${r.snippet || r.url}`.slice(0, 220),
                        category: 'conocimiento',
                        importance: 3,
                      }));
                      applyLearnedMemories(webFacts, 'Aprendizaje web');
                    })
                    .catch(() => {
                      // Background web research fails silently without blocking chat
                    });
                }
              }
            }
          }
        } else {
          // Mesa grupal: multiple AI roles + user interacting sequentially on the same topic
          const workingMessages: ChatMessage[] = [
            ...activeSession.messages,
            {
              ...userMessage,
              content: outboundPrompt,
              ...(turnAttachments.length > 0 ? { attachments: turnAttachments } : {}),
            },
          ];
          let lastRoundReply = '';
          let lastSpeakerId = assistantMsgId;
          let lastSpeakerRole: AgentRole | undefined;

          for (let idx = 0; idx < orderedRoles.length; idx++) {
            if (controller.signal.aborted) break;
            const speakerRole = orderedRoles[idx];
            const turnAssistantId =
              idx === 0 ? assistantMsgId : `msg_${Date.now()}_${idx}_a`;
            activeTurnAssistantId = turnAssistantId;
            accumulated = '';

            if (idx > 0) {
              const nextPlaceholder: ChatMessage = {
                id: turnAssistantId,
                role: 'assistant',
                content: '',
                timestamp: Date.now(),
                roleId: speakerRole.id,
                roleTitle: speakerRole.title,
                sentiment: 'neutral',
              };
              setSessions((prev) =>
                prev.map((s) =>
                  s.id === activeSession.id
                    ? { ...s, messages: [...s.messages, nextPlaceholder] }
                    : s,
                ),
              );
            }

            const turnMemories = retrieveRelevantMemories(
              effectiveText,
              memories,
              config.maxInjectedMemories,
              speakerRole.title,
            );
            const turnStart = performance.now();
            const turnMessagesPayload = buildGroupMessagesForRole(
              workingMessages,
              speakerRole,
              participantTitles.filter((t) => t !== speakerRole.title),
              config.ecoContextPruning,
            );

            const turnResult = await runModelTurnStream({
              sessionId: activeSession.id,
              assistantMsgId: turnAssistantId,
              role: speakerRole,
              messagesPayload: turnMessagesPayload,
              memoriesPayload: turnMemories,
              groupParticipants: participantTitles,
              signal: controller.signal,
              onDeltaText: (val) => {
                accumulated = val;
              },
            });

            const turnLatency = Math.round(performance.now() - turnStart);
            const turnSentiment = detectMessageSentiment(turnResult.accumulated);
            const completedTurn: ChatMessage = {
              id: turnAssistantId,
              role: 'assistant',
              content: turnResult.accumulated,
              timestamp: Date.now(),
              roleId: speakerRole.id,
              roleTitle: speakerRole.title,
              latencyMs: turnLatency,
              modelUsed: turnResult.modelUsed,
              memoriesUsed: turnMemories.length,
              sentiment: turnSentiment,
            };

            setSessions((prev) =>
              prev.map((s) =>
                s.id === activeSession.id
                  ? {
                      ...s,
                      messages: s.messages.map((m) =>
                        m.id === turnAssistantId ? completedTurn : m,
                      ),
                      updatedAt: Date.now(),
                    }
                  : s,
              ),
            );

            workingMessages.push(completedTurn);
            lastRoundReply = turnResult.accumulated;
            lastSpeakerId = turnAssistantId;
            lastSpeakerRole = speakerRole;
          }

          if (lastRoundReply && (config.autoSpeakReplies || inputMode === 'voice')) {
            voice.speakText(lastRoundReply, lastSpeakerId, {
              role: lastSpeakerRole,
              speakerName: lastSpeakerRole?.title,
            });
          }

          // Persist group/boardroom round learnings locally
          const groupAutoLearnMode =
            config.autoLearnMode || (config.autoLearnMemory ? 'selective' : 'disabled');
          if (groupAutoLearnMode !== 'disabled' && lastRoundReply.length > 20) {
            const groupCandidates = extractLocalProcessMemories({
              userMessage: text,
              assistantMessage: lastRoundReply,
              roleTitle: `Mesa (${participantTitles.join(', ')})`,
              attachmentsSummary: (attachments || []).map((a) => `${a.kind.toUpperCase()}: ${a.name}`),
              mcpExecutionsSummary,
              mode: groupAutoLearnMode,
            });
            if (groupCandidates.length > 0) {
              setMemories((prev) => {
                const merged = mergeLearnedMemories(
                  prev,
                  groupCandidates,
                  'Mesa grupal',
                  'auto',
                );
                if (merged.addedCount > 0 || merged.reinforcedCount > 0) {
                  setLearnedNotice(
                    `Auto-aprendizaje Mesa: ${merged.addedCount} nuevo(s) · ${merged.reinforcedCount} reforzado(s).`,
                  );
                  window.setTimeout(() => setLearnedNotice(null), 4000);
                }
                return merged.nextMemories;
              });
            }
          }
        }
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          const message =
            err instanceof Error ? err.message : 'No se pudo completar la respuesta.';
          setStreamError(message);
          if (!accumulated) {
            if (activeTurnAssistantId === assistantMsgId) {
              lastFailedPromptRef.current = {
                sessionId: activeSession.id,
                userMsgId,
                text,
                mode: inputMode,
                attachments,
              };
            }
            setSessions((prev) =>
              prev.map((s) =>
                s.id === activeSession.id
                  ? {
                      ...s,
                      messages: s.messages.filter((m) => m.id !== activeTurnAssistantId),
                    }
                  : s,
              ),
            );
          }
        }
      } finally {
        setIsStreaming(false);
        setWebSteps([]);
        abortControllerRef.current = null;
      }
    },
    [
      activeRole,
      activeSession,
      addManualMemory,
      assignQuickRole,
      config,
      isStreaming,
      memories,
      requireAuthForAction,
      roles,
      runModelTurnStream,
      voice,
    ],
  );

  const handleContinueGroupRound = useCallback(async () => {
    if (isStreaming || !activeSession?.groupChatEnabled) return;
    if (!requireAuthForAction('continuar la conversación grupal de roles')) {
      return;
    }
    const sessionRoleIds = activeSession.roleIds || [activeSession.roleId];
    const sessionRoleObjects = sessionRoleIds
      .map((id) => roles.find((r) => r.id === id))
      .filter((r): r is AgentRole => Boolean(r));
    if (sessionRoleObjects.length < 2) return;

    const lastAssistant = [...activeSession.messages]
      .reverse()
      .find((m) => m.role === 'assistant');
    const orderedRoles = lastAssistant?.roleId
      ? [
          ...sessionRoleObjects.filter((r) => r.id !== lastAssistant.roleId),
          ...sessionRoleObjects.filter((r) => r.id === lastAssistant.roleId),
        ]
      : sessionRoleObjects;
    const participantTitles = orderedRoles.map((r) => r.title);
    const topicSeed =
      [...activeSession.messages]
        .reverse()
        .find((m) => m.role === 'user')?.content || activeSession.title;

    setStreamError(null);
    setIsStreaming(true);
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const workingMessages = [...activeSession.messages];
    let currentTurnId = '';
    let currentAccumulated = '';

    try {
      for (let idx = 0; idx < orderedRoles.length; idx++) {
        if (controller.signal.aborted) break;
        const speakerRole = orderedRoles[idx];
        const turnAssistantId = `msg_${Date.now()}_grp_${idx}_a`;
        currentTurnId = turnAssistantId;
        currentAccumulated = '';

        const placeholder: ChatMessage = {
          id: turnAssistantId,
          role: 'assistant',
          content: '',
          timestamp: Date.now(),
          roleId: speakerRole.id,
          roleTitle: speakerRole.title,
          sentiment: 'neutral',
        };
        setSessions((prev) =>
          prev.map((s) =>
            s.id === activeSession.id
              ? { ...s, messages: [...s.messages, placeholder] }
              : s,
          ),
        );

        const turnMemories = retrieveRelevantMemories(
          topicSeed,
          memories,
          config.maxInjectedMemories,
          speakerRole.title,
        );
        const turnStart = performance.now();
        const turnPayload = buildGroupMessagesForRole(
          workingMessages,
          speakerRole,
          participantTitles.filter((t) => t !== speakerRole.title),
          config.ecoContextPruning,
          true,
        );

        const turnResult = await runModelTurnStream({
          sessionId: activeSession.id,
          assistantMsgId: turnAssistantId,
          role: speakerRole,
          messagesPayload: turnPayload,
          memoriesPayload: turnMemories,
          groupParticipants: participantTitles,
          signal: controller.signal,
          onDeltaText: (val) => {
            currentAccumulated = val;
          },
        });

        const completedTurn: ChatMessage = {
          id: turnAssistantId,
          role: 'assistant',
          content: turnResult.accumulated,
          timestamp: Date.now(),
          roleId: speakerRole.id,
          roleTitle: speakerRole.title,
          latencyMs: Math.round(performance.now() - turnStart),
          modelUsed: turnResult.modelUsed,
          memoriesUsed: turnMemories.length,
          sentiment: detectMessageSentiment(turnResult.accumulated),
        };

        setSessions((prev) =>
          prev.map((s) =>
            s.id === activeSession.id
              ? {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === turnAssistantId ? completedTurn : m,
                  ),
                  updatedAt: Date.now(),
                }
              : s,
          ),
        );
        workingMessages.push(completedTurn);
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        const message =
          err instanceof Error
            ? err.message
            : 'No se pudo continuar la mesa grupal.';
        setStreamError(message);
        if (!currentAccumulated && currentTurnId) {
          setSessions((prev) =>
            prev.map((s) =>
              s.id === activeSession.id
                ? {
                    ...s,
                    messages: s.messages.filter((m) => m.id !== currentTurnId),
                  }
                : s,
            ),
          );
        }
      }
    } finally {
      setIsStreaming(false);
      abortControllerRef.current = null;
    }
  }, [
    activeSession,
    config.ecoContextPruning,
    config.maxInjectedMemories,
    isStreaming,
    memories,
    requireAuthForAction,
    roles,
    runModelTurnStream,
  ]);

  useEffect(() => {
    sendMessageRef.current = handleSendMessage;
  }, [handleSendMessage]);

  const handleRetryLastMessage = useCallback(() => {
    if (!requireAuthForAction('reintentar el envío en el chat')) return;
    const failed = lastFailedPromptRef.current;
    if (!failed || isStreaming) return;
    lastFailedPromptRef.current = null;
    setSessions((prev) =>
      prev.map((s) =>
        s.id === failed.sessionId
          ? {
              ...s,
              messages: s.messages.filter((m) => m.id !== failed.userMsgId),
            }
          : s,
      ),
    );
    window.setTimeout(() => {
      void handleSendMessage(failed.text, failed.mode, failed.attachments);
    }, 20);
  }, [handleSendMessage, isStreaming, requireAuthForAction]);

  const handleEscalateToBoardroom = useCallback(
    (focusMessage?: ChatMessage) => {
      if (!activeSession) return;
      if (!requireAuthForAction('escalar esta conversación a la Mesa Redonda')) return;

      const now = Date.now();
      const sourceRoleTitle = focusMessage?.roleTitle || activeRole.title || 'Rol activo';
      const hasDirector = roles.some((r) => r.id === DIRECTOR_GENERAL_ROLE.id);
      const allAvailableRoles = hasDirector
        ? roles
        : [{ ...DIRECTOR_GENERAL_ROLE, updatedAt: now }, ...roles];

      if (!hasDirector) {
        setRoles(allAvailableRoles);
      }

      const sessionRoleIds = activeSession.roleIds?.length
        ? activeSession.roleIds
        : [activeSession.roleId];
      const participantRoleIds = Array.from(
        new Set([DIRECTOR_GENERAL_ROLE.id, activeRole.id, ...sessionRoleIds].filter(Boolean)),
      );

      const recentSourceMessages = activeSession.messages.slice(-14);
      const includedMessages =
        focusMessage && !recentSourceMessages.some((m) => m.id === focusMessage.id)
          ? [...recentSourceMessages.slice(-13), focusMessage]
          : recentSourceMessages;

      const convertedMessages: BoardroomMessage[] = includedMessages.map((msg) => ({
        id: `bmsg_esc_${msg.id}_${Math.random().toString(36).slice(2, 5)}`,
        senderType: msg.role === 'user' ? 'user' : 'role',
        senderId: msg.role === 'user' ? 'user' : msg.roleId || activeRole.id,
        senderName:
          msg.role === 'user' ? 'Usuario / Socio Directivo' : msg.roleTitle || activeRole.title,
        content: msg.content,
        modelUsed: msg.modelUsed,
        timestamp: msg.timestamp || now,
        ...(msg.attachments?.length ? { attachments: msg.attachments } : {}),
      }));

      const rawTopic =
        (activeSession.title && !/^nueva conversaci[oó]n/i.test(activeSession.title.trim())
          ? activeSession.title.trim()
          : '') ||
        (focusMessage?.content || includedMessages[includedMessages.length - 1]?.content || '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 72) ||
        `Escalación desde ${sourceRoleTitle}`;

      const projectId = `proj_esc_${now}_${Math.random().toString(36).slice(2, 5)}`;
      const focusSnippet = focusMessage?.content
        ? focusMessage.content.replace(/\s+/g, ' ').trim().slice(0, 500)
        : '';

      const newProject: BoardroomProject = {
        id: projectId,
        name: `Escalación: ${rawTopic}`,
        objective: `Proceso escalado desde el chat con ${sourceRoleTitle}. El Director General asume la solicitud, convoca al equipo necesario e inicia la ejecución.`,
        status: 'active',
        participantRoleIds,
        directorEnabled: true,
        tasks: [],
        messages: [
          ...convertedMessages,
          {
            id: `bmsg_esc_notice_${now}`,
            senderType: 'user',
            senderId: 'user',
            senderName: 'Usuario / Socio Directivo',
            content: focusSnippet
              ? `Escalo esta conversación (trabajada con ${sourceRoleTitle}) a Mesa Redonda, enfocándonos en: "${focusSnippet}${focusMessage && focusMessage.content.length > 500 ? '...' : ''}". Director General, asume la solicitud y convoca al equipo de trabajo necesario para iniciar la ejecución.`
              : `Escalo esta conversación (trabajada con ${sourceRoleTitle}) a Mesa Redonda. Director General, asume la solicitud y convoca al equipo de trabajo necesario para iniciar la ejecución.`,
            timestamp: now,
          },
        ],
        createdAt: now,
        updatedAt: now,
      };

      const availableRoleNames = allAvailableRoles
        .filter((r) => r.id !== DIRECTOR_GENERAL_ROLE.id)
        .map((r) => r.title)
        .join(', ');

      const directive = [
        `[ESCALACIÓN DESDE CHAT INDIVIDUAL A MESA REDONDA]`,
        `El usuario ha escalado una conversación activa trabajada previamente con el rol "${sourceRoleTitle}".`,
        `Como Director General, ASUME inmediatamente esta solicitud:`,
        `1. Resume brevemente el objetivo y el estado actual según el historial escalado.`,
        `2. Convoca explícitamente al equipo de trabajo necesario seleccionando roles del catálogo disponible (${availableRoleNames || 'ninguno adicional'}) y sugiere si conviene sumar algún especialista nuevo.`,
        `3. Asigna tareas concretas, entregables iniciales, prioridades y orden de ejecución para arrancar el trabajo de inmediato.`,
        `4. Indica el primer paso táctico listo para ejecutar ahora mismo.`,
      ].join('\n');

      setBoardroomProjects((prev) => [newProject, ...prev]);
      setPendingBoardroomEscalation({
        nonce: now,
        projectId,
        directive,
        sourceRoleTitle,
      });
      setActiveView('boardroom');
      emitPushNotification({
        kind: 'system',
        title: 'Chat escalado a Mesa Redonda',
        body: `El Director General asumió "${rawTopic}" desde ${sourceRoleTitle} y está convocando al equipo.`,
        targetView: 'boardroom',
      });
    },
    [activeRole.id, activeRole.title, activeSession, requireAuthForAction, roles],
  );

  const handleExportActiveMarkdown = useCallback(() => {
    if (!activeSession) return;
    downloadConversationMarkdown(activeSession, roles, activeRole);
  }, [activeRole, activeSession, roles]);

  const handleExportActivePdf = useCallback(async () => {
    if (!activeSession) return;
    await downloadConversationPdf({
      session: activeSession,
      allRoles: roles,
      activeRole,
      logoSrc: activeLogoSrc,
    });
  }, [activeLogoSrc, activeRole, activeSession, roles]);

  const handleExportActiveSummaryPdf = useCallback(async () => {
    if (!activeSession) return;
    await downloadSessionSummaryPdf({
      session: activeSession,
      allRoles: roles,
      activeRole,
      logoSrc: activeLogoSrc,
    });
  }, [activeLogoSrc, activeRole, activeSession, roles]);

  const handleExportActiveZip = useCallback(async () => {
    if (!activeSession) return;
    try {
      const result = await downloadSessionArchiveZip({
        session: activeSession,
        allRoles: roles,
        activeRole,
      });
      emitPushNotification({
        kind: 'system',
        title: 'Sesión exportada en ZIP',
        body: `${result.filename} · ${result.attachmentCount} adjuntos · ${result.deliverableCount} archivos (${formatZipBytes(result.compressedBytes)})`,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'No se pudo generar el archivo ZIP de la sesión.';
      emitPushNotification({
        kind: 'system',
        title: 'Error al exportar sesión ZIP',
        body: message,
      });
      throw err;
    }
  }, [activeRole, activeSession, roles]);

  const handleDownloadCorporateReport = useCallback(async () => {
    await generateCorporateReportPdf({
      roles,
      sessions,
      boardroomProjects,
      memories,
      userProfile: activeUser,
      logoSrc: activeLogoSrc,
    });
  }, [activeLogoSrc, activeUser, boardroomProjects, memories, roles, sessions]);

  const handleStopStreaming = useCallback(() => {
    abortControllerRef.current?.abort();
    setIsStreaming(false);
  }, []);

  if (booting) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-xs text-slate-500 dark:bg-slate-950 dark:text-slate-400">
        Cargando entorno local de Agent...
      </div>
    );
  }

  if (isLocked) {
    return (
      <VaultLockScreen
        onUnlock={async (passphrase) => {
          const restored = await unlockVaultWithPassphrase(passphrase, scopeId);
          const loadedRoles = restored.roles?.length ? restored.roles : DEFAULT_ROLES;
          const loadedSessions = restored.sessions?.length
            ? normalizeSessions(restored.sessions, loadedRoles[0])
            : [createEmptySession(loadedRoles[0])];
          setRoles(loadedRoles);
          setActiveRoleId(restored.activeRoleId || loadedRoles[0].id);
          setMemories(restored.memories || []);
          setSessions(loadedSessions);
          setActiveSessionId(restored.activeSessionId || loadedSessions[0].id);
          setConfig(mergeConfigPreservingApis(DEFAULT_CONFIG, restored.config));
          if (restored.boardroomProjects) {
            setBoardroomProjects(restored.boardroomProjects);
          }
          setIsLocked(false);
        }}
        onResetVault={async () => {
          await clearAllLocalVault(scopeId);
          const fresh = createEmptySession(DEFAULT_ROLES[0]);
          setRoles(DEFAULT_ROLES);
          setActiveRoleId(DEFAULT_ROLES[0].id);
          setMemories([]);
          setSessions([fresh]);
          setActiveSessionId(fresh.id);
          setConfig(DEFAULT_CONFIG);
          setIsLocked(false);
        }}
      />
    );
  }

  return (
    <div className="pi-app-shell flex h-[100dvh] min-h-0 flex-col overflow-hidden bg-white text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <TopBar
        activeView={activeView}
        accentBarClass={roleTheme.accentBar}
        logoSrc={activeLogoSrc}
        controlPanelOpen={config.controlPanelOpen}
        sessionsSidebarOpen={config.sessionsSidebarOpen !== false}
        iconStyle={config.iconStyle || '3d'}
        onSelectView={setActiveView}
        onToggleSessions={() => {
          if (window.innerWidth < 1024) {
            setMobileSessionsOpen((v) => !v);
          } else {
            updateConfig({
              sessionsSidebarOpen: config.sessionsSidebarOpen === false,
            });
          }
        }}
        onToggleControlPanel={() => {
          if (window.innerWidth < 1024) {
            setMobilePanelOpen((v) => !v);
          } else {
            updateConfig({ controlPanelOpen: !config.controlPanelOpen });
          }
        }}
      />

      <PwaUpdateBanner accentBarClass={roleTheme.accentBar} />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {config.sessionsSidebarOpen !== false && (
          <Sidebar
            activeUser={activeUser}
            activeRole={activeRole}
            sessions={sessions}
            activeSessionId={activeSession.id}
            memoryCount={memories.length}
            storageKB={storageKB}
            theme={config.theme}
            onSelectSession={handleSelectSession}
            onDeleteSession={handleDeleteSession}
            onExportActiveMarkdown={handleExportActiveMarkdown}
            onExportActivePdf={handleExportActivePdf}
            onExportActiveSummaryPdf={handleExportActiveSummaryPdf}
            onExportActiveZip={handleExportActiveZip}
            onDownloadCorporateReportPdf={handleDownloadCorporateReport}
            onSelectTheme={(nextTheme) => updateConfig({ theme: nextTheme })}
            onNavigateView={setActiveView}
            onCloseSidebar={() => updateConfig({ sessionsSidebarOpen: false })}
          />
        )}

        {mobileSessionsOpen && (
          <div
            onClick={() => setMobileSessionsOpen(false)}
            className="fixed inset-0 z-40 flex bg-slate-900/50 backdrop-blur-xs lg:hidden"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="h-full w-[88vw] max-w-[320px] border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950 shadow-2xl"
            >
              <Sidebar
                mobileMode
                activeUser={activeUser}
                activeRole={activeRole}
                sessions={sessions}
                activeSessionId={activeSession.id}
                memoryCount={memories.length}
                storageKB={storageKB}
                theme={config.theme}
                onSelectSession={handleSelectSession}
                onDeleteSession={handleDeleteSession}
                onExportActiveMarkdown={handleExportActiveMarkdown}
                onExportActivePdf={handleExportActivePdf}
                onExportActiveSummaryPdf={handleExportActiveSummaryPdf}
                onExportActiveZip={handleExportActiveZip}
                onDownloadCorporateReportPdf={handleDownloadCorporateReport}
                onSelectTheme={(nextTheme) => updateConfig({ theme: nextTheme })}
                onNavigateView={setActiveView}
                onCloseSidebar={() => setMobileSessionsOpen(false)}
                onAfterSelectSession={() => setMobileSessionsOpen(false)}
              />
            </div>
          </div>
        )}

        <main className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
          <div
            key={activeView}
            className="pi-view-transition flex min-h-0 min-w-0 flex-1 overflow-hidden"
          >
          {activeView === 'chat' && (
            <>
              <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
                {activeUser &&
                  !onboardingDismissed &&
                  (config.savedMcpServers?.length || 0) === 0 &&
                  (config.savedConnectors?.length || 0) === 0 &&
                  (config.savedMediaConnectors?.length || 0) === 0 && (
                    <div className="shrink-0 max-h-[40dvh] overflow-y-auto border-b border-slate-200 bg-slate-50/80 px-3 py-2.5 sm:px-5 lg:px-7 sm:py-3 dark:border-slate-800 dark:bg-slate-900/70">
                      <div className="pi-neon-card w-full max-w-[1600px] mx-auto rounded-xl px-4 py-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900 dark:text-white">
                              ¡Bienvenido a tu espacio privado, {activeUser.name}! Parametriza PiAgent en 4 pasos:
                            </p>
                            <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                              Tus llaves, conectores webservice, servidores MCP y Frameo son 100% privados y aislados para tu usuario.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={handleDismissOnboarding}
                            title="Ocultar guía rápida"
                            className="shrink-0 rounded-md p-1 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        <div className="mt-2.5 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                          <button
                            type="button"
                            onClick={() => {
                              updateConfig({ controlPanelOpen: true });
                              if (window.innerWidth < 1024) setMobilePanelOpen(true);
                            }}
                            className="pi-neon-subtle flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[11px] transition-opacity hover:opacity-90"
                          >
                            <KeyRound className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                            <span className="min-w-0">
                              <strong className="block truncate text-slate-900 dark:text-white">1. Bóveda de Llaves</strong>
                              <span className="block truncate text-slate-500 dark:text-slate-400">Registra API keys privadas</span>
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              updateConfig({ controlPanelOpen: true });
                              if (window.innerWidth < 1024) setMobilePanelOpen(true);
                            }}
                            className="pi-neon-subtle flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[11px] transition-opacity hover:opacity-90"
                          >
                            <Server className="h-3.5 w-3.5 shrink-0 text-sky-500" />
                            <span className="min-w-0">
                              <strong className="block truncate text-slate-900 dark:text-white">2. Webservices / Ollama</strong>
                              <span className="block truncate text-slate-500 dark:text-slate-400">Agrega N conectores aislados</span>
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setActiveView('media')}
                            className="pi-neon-subtle flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[11px] transition-opacity hover:opacity-90"
                          >
                            <Plug className="h-3.5 w-3.5 shrink-0 text-fuchsia-500" />
                            <span className="min-w-0">
                              <strong className="block truncate text-slate-900 dark:text-white">3. Frameo & MCP privados</strong>
                              <span className="block truncate text-slate-500 dark:text-slate-400">Configura MCP y OAuth</span>
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setActiveView('manual')}
                            className="pi-neon-subtle flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[11px] transition-opacity hover:opacity-90"
                          >
                            <BookOpen className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                            <span className="min-w-0">
                              <strong className="block truncate text-slate-900 dark:text-white">4. Manual ilustrado</strong>
                              <span className="block truncate text-slate-500 dark:text-slate-400">Guía visual y PDF completo</span>
                            </span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                <div className="flex min-h-0 flex-1 overflow-hidden">
                  <ChatWorkspace
                    messages={activeSession.messages}
                    activeRole={activeRole}
                    sessionRoleIds={activeSession.roleIds || [activeSession.roleId]}
                    allRoles={roles}
                    config={config}
                    isStreaming={isStreaming}
                    streamError={streamError}
                    roleLimitNotice={roleLimitNotice}
                    learnedNotice={learnedNotice}
                    isListening={voice.isListening}
                    isTranscribingFallback={voice.isTranscribingFallback}
                    interimTranscript={voice.interimTranscript}
                    isSpeaking={voice.isSpeaking}
                    speakingMessageId={voice.speakingMessageId}
                    voiceError={voice.voiceError}
                    audioLevels={voice.audioLevels}
                    voiceDraft={voiceDraft}
                    onSendMessage={handleSendMessage}
                    onRetryLastMessage={handleRetryLastMessage}
                    onStopStreaming={handleStopStreaming}
                    onAssignQuickRole={assignQuickRole}
                    onSelectRoleId={selectOrAddSessionRole}
                    onRemoveSessionRole={removeSessionRole}
                    onReplaceEmptySessionRole={replaceEmptySessionRole}
                    onStartNewSessionWithRole={(roleId) => handleNewSession(roleId)}
                    onSaveMessageToMemory={(content) =>
                      addManualMemory(content.slice(0, 180), 'conocimiento', 4)
                    }
                    onToggleListening={() => {
                      if (!requireAuthForAction('usar el micrófono y transcripción de voz')) {
                        return;
                      }
                      voice.toggleListening();
                    }}
                    onSpeakMessage={voice.speakText}
                    onStopSpeaking={voice.stopSpeaking}
                    onUpdateConfig={updateConfig}
                    onToggleControlPanel={() => {
                      if (window.innerWidth < 1024) {
                        setMobilePanelOpen((v) => !v);
                      } else {
                        updateConfig({ controlPanelOpen: !config.controlPanelOpen });
                      }
                    }}
                    onOpenMobileSessions={() => setMobileSessionsOpen(true)}
                    sessionsSidebarOpen={config.sessionsSidebarOpen !== false}
                    onOpenSessionsSidebar={() => updateConfig({ sessionsSidebarOpen: true })}
                    injectedAttachment={studioChatAttachment}
                    onOpenMediaStudio={() => setActiveView('media')}
                    logoSrc={activeLogoSrc}
                    webSteps={webSteps}
                    onOpenWebAgentModal={() => setWebAgentModalOpen(true)}
                    groupChatEnabled={Boolean(activeSession.groupChatEnabled)}
                    onToggleGroupChat={toggleSessionGroupChat}
                    onContinueGroupRound={handleContinueGroupRound}
                    onEscalateToBoardroom={handleEscalateToBoardroom}
                    onRequireAuth={requireAuthForAction}
                    onProjectZipExported={(result) =>
                      emitPushNotification({
                        kind: 'system',
                        title: 'Proyecto empaquetado (.zip)',
                        body: `${result.filename} · ${result.fileCount} archivos · ${formatZipBytes(result.compressedBytes)} (-${result.savedPct}%).`,
                      })
                    }
                    onAddMemory={addManualMemory}
                    onLearnedCliMemories={handleMergeCliLearnedMemories}
                    onSpeakAlert={(text) => voice.speakText(text, `cam_${Date.now()}`)}
                  />
                </div>
              </div>
            </>
          )}

          {activeView === 'roles' && (
            <RolesView
              roles={roles}
              activeRoleId={activeRole.id}
              onActivateRole={(id) => {
                selectOrAddSessionRole(id);
                setActiveView('chat');
              }}
              onStartNewSessionWithRole={(id) => handleNewSession(id)}
              onCreateRole={(roleData) => {
                const created: AgentRole = {
                  ...roleData,
                  id: `role_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                  updatedAt: Date.now(),
                };
                setRoles((prev) => [created, ...prev]);
                handleNewSession(created.id);
              }}
              onUpdateRole={(id, patch) => {
                setRoles((prev) =>
                  prev.map((r) =>
                    r.id === id ? { ...r, ...patch, updatedAt: Date.now() } : r,
                  ),
                );
                if (patch.title) {
                  const nextTitle = patch.title;
                  setSessions((prev) =>
                    prev.map((s) =>
                      s.roleId === id ? { ...s, roleTitle: nextTitle } : s,
                    ),
                  );
                }
              }}
              onDeleteRole={(id) => {
                const remainingRoles = roles.filter((r) => r.id !== id);
                const fallbackRole = remainingRoles[0] || DEFAULT_ROLES[0];
                setRoles(remainingRoles.length ? remainingRoles : DEFAULT_ROLES);
                if (activeRoleId === id) {
                  setActiveRoleId(fallbackRole.id);
                }
                setSessions((prev) =>
                  prev.map((s) => {
                    const nextRoleIds = (s.roleIds || [s.roleId]).filter(
                      (rid) => rid !== id,
                    );
                    const safeRoleIds =
                      nextRoleIds.length > 0 ? nextRoleIds : [fallbackRole.id];
                    const nextPrimaryId =
                      s.roleId === id ? safeRoleIds[0] : s.roleId;
                    const primaryRoleObj =
                      remainingRoles.find((r) => r.id === nextPrimaryId) ||
                      fallbackRole;
                    return {
                      ...s,
                      roleId: nextPrimaryId,
                      roleTitle: primaryRoleObj.title,
                      roleIds: safeRoleIds,
                    };
                  }),
                );
              }}
              onOpenSilentAuditor={() => openMemoryTool('silent')}
            />
          )}

          {activeView === 'boardroom' && (
            <BoardroomView
              roles={roles}
              projects={boardroomProjects}
              memories={memories}
              config={config}
              theme={config.theme}
              activeModelLabel={
                config.aiProvider === 'ollama'
                  ? `Ollama · ${config.ollamaModel}`
                  : config.aiProvider === 'webservice' || config.aiProvider === 'oneai'
                    ? `${getEffectiveChatConnector(config).savedConnector?.name || getEffectiveChatConnector(config).profile.platform} · ${getEffectiveChatConnector(config).profile.model}`
                    : 'Pi Nativo (Gemini)'
              }
              isListening={voice.isListening}
              isTranscribingFallback={voice.isTranscribingFallback}
              interimTranscript={voice.interimTranscript}
              isSpeaking={voice.isSpeaking}
              speakingMessageId={voice.speakingMessageId}
              audioLevels={voice.audioLevels}
              voiceError={voice.voiceError}
              voiceDraft={boardroomVoiceDraft}
              onUpdateProjects={setBoardroomProjects}
              onAddRole={(newRole) =>
                setRoles((prev) =>
                  prev.some((r) => r.id === newRole.id) ? prev : [newRole, ...prev],
                )
              }
              onAddToGallery={(item) =>
                setMediaGallery((prev) => [item, ...prev.filter((g) => g.id !== item.id)])
              }
              onSaveMemory={(content) => addManualMemory(content, 'proyectos', 4)}
              onToggleListening={() => {
                if (!requireAuthForAction('usar el micrófono en la Sala de Juntas')) {
                  return;
                }
                voice.toggleListening();
              }}
              onSpeakMessage={voice.speakText}
              onStopSpeaking={voice.stopSpeaking}
              onOpenWebAgentModal={() => setWebAgentModalOpen(true)}
              onOpenMediaStudio={() => setActiveView('media')}
              onUpdateConfig={updateConfig}
              onRequireAuth={requireAuthForAction}
              onAddMemoryWithCategory={addManualMemory}
              onLearnedCliMemories={handleMergeCliLearnedMemories}
              onSpeakAlert={(text) => voice.speakText(text, `bcam_${Date.now()}`)}
              escalationRequest={pendingBoardroomEscalation}
              onEscalationHandled={() => setPendingBoardroomEscalation(null)}
              onRunRoleTurn={(params) =>
                runModelTurnStream({
                  sessionId: 'boardroom_virtual',
                  assistantMsgId: 'boardroom_turn',
                  role: params.role,
                  messagesPayload: params.messagesPayload,
                  memoriesPayload: params.memoriesPayload,
                  groupParticipants: params.groupParticipants,
                  signal: params.signal,
                  onDeltaText: params.onDeltaText,
                  skipSessionStateUpdate: true,
                })
              }
            />
          )}

          {activeView === 'memory' && (
            <MemoryView
              memories={memories}
              activeRoleTitle={activeRole.title}
              lowGraphicsMode={Boolean(config.lowGraphicsMode)}
              roles={roles}
              sessions={sessions}
              boardroomProjects={boardroomProjects}
              config={config}
              activeUser={activeUser}
              logoSrc={activeLogoSrc}
              onAddMemory={addManualMemory}
              onApplyLearnedMemories={(candidates, sourceRole) => {
                const preview = mergeLearnedMemories(
                  memories,
                  candidates,
                  sourceRole,
                  'auto',
                );
                setMemories((prev) =>
                  mergeLearnedMemories(prev, candidates, sourceRole, 'auto').nextMemories,
                );
                return {
                  addedCount: preview.addedCount,
                  reinforcedCount: preview.reinforcedCount,
                };
              }}
              onTogglePin={(id) =>
                setMemories((prev) =>
                  prev.map((m) => (m.id === id ? { ...m, pinned: !m.pinned } : m)),
                )
              }
              onDeleteMemory={(id) => {
                pendingRemovedMemoryIdsRef.current.add(id);
                setMemories((prev) => prev.filter((m) => m.id !== id));
              }}
              onClearAllMemories={() => {
                pendingReplaceMemoriesRef.current = true;
                pendingRemovedMemoryIdsRef.current.clear();
                setMemories([]);
              }}
              onContinueInChat={(mem) => {
                setActiveView('chat');
                if (activeUser) {
                  void handleSendMessage(
                    `Continuemos trabajando con este tema guardado en mi memoria (${mem.category}, rol previo: ${mem.sourceRole}):\n"${mem.content}"\nRetoma exactamente el contexto almacenado, recuerda lo avanzado y propón los siguientes pasos concretos.`,
                    'text',
                  );
                } else {
                  setVoiceDraft({
                    id: Date.now(),
                    text: `Continuemos con: ${mem.content}`,
                  });
                }
              }}
              onUpdateConfig={updateConfig}
              onSpeakAlert={(txt) => voice.speakText(txt)}
              onSendResearchToChat={(promptText) => {
                setActiveView('chat');
                if (activeUser) {
                  void handleSendMessage(promptText, 'text');
                }
              }}
              onRequireAuth={requireAuthForAction}
              requestedTool={memoryToolRequest}
            />
          )}

          {activeView === 'manual' && (
            <ManualView
              logoSrc={activeLogoSrc}
              roles={roles}
              sessions={sessions}
              boardroomProjects={boardroomProjects}
              memories={memories}
              activeUser={activeUser}
            />
          )}

          {activeView === 'media' && (
            <MediaStudioView
              config={config}
              gallery={mediaGallery}
              isAuthenticated={Boolean(activeUser)}
              onRequireAuth={requireAuthForAction}
              onAddToGallery={(item) =>
                setMediaGallery((prev) => [item, ...prev.filter((g) => g.id !== item.id)])
              }
              onRemoveFromGallery={(id) =>
                setMediaGallery((prev) => prev.filter((item) => item.id !== id))
              }
              onUpdateConfig={updateConfig}
              onSendAttachmentToChat={(attachment, suggestedPrompt) => {
                setStudioChatAttachment((prev) => ({
                  attachment,
                  suggestedPrompt,
                  nonce: (prev?.nonce ?? 0) + 1,
                }));
                setActiveView('chat');
              }}
            />
          )}

          {activeView === 'profile' && (
            <ProfileAuthView
              key={activeUser?.id ?? 'guest'}
              activeUser={activeUser}
              theme={config.theme}
              storageKB={storageKB}
              sessionsCount={sessions.length}
              memoriesCount={memories.length}
              rolesCount={roles.length}
              roles={roles}
              memories={memories}
              cloudMemoryCategories={
                config.cloudMemoryCategories ?? DEFAULT_CLOUD_MEMORY_CATEGORIES
              }
              onChangeCloudMemoryCategories={(cats) =>
                updateConfig({ cloudMemoryCategories: cats })
              }
              onForceCloudSync={handleForceCloudSync}
              cloudSyncStatus={cloudSyncStatus}
              cloudSyncError={cloudSyncError}
              authGateReason={authGateReason}
              onCloudGoogleLogin={handleCloudGoogleLogin}
              onLogin={handleLogin}
              onRegister={handleRegister}
              onUpdateProfile={handleUpdateProfile}
              onLogout={handleLogout}
              onExportSnapshot={buildSnapshot}
              onImportBoardroomProjects={async (incomingProjects) => {
                const res = mergeImportedBoardroomProjects(
                  boardroomProjects,
                  incomingProjects,
                );
                setBoardroomProjects(res.merged);
                saveLocalBoardroomProjects(scopeId, res.merged);
                return {
                  addedCount: res.addedCount,
                  updatedCount: res.updatedCount,
                };
              }}
              onImportSnapshot={async (snapshot) => {
                isSwitchingScopeRef.current = true;
                setIsSwitchingScope(true);
                try {
                  let targetScopeId = scopeId;
                  let restoredUser: UserProfile | null = activeUser;

                  if (snapshot.exportedProfile) {
                    const importedProfile = restoreProfileFromSnapshot(
                      snapshot.exportedProfile,
                    );
                    restoredUser = importedProfile;
                    targetScopeId = importedProfile.id;
                    await setActiveUserSessionScope(importedProfile.id);
                  }

                  const loadedRoles = snapshot.roles?.length
                    ? snapshot.roles
                    : DEFAULT_ROLES;
                  const loadedConfig = mergeConfigPreservingApis(
                    config,
                    mergeConfigPreservingApis(DEFAULT_CONFIG, snapshot.config),
                  );
                  const loadedSessions = snapshot.sessions?.length
                    ? normalizeSessions(snapshot.sessions, loadedRoles[0])
                    : [createEmptySession(loadedRoles[0])];
                  const loadedBoardroom = snapshot.boardroomProjects?.length
                    ? snapshot.boardroomProjects
                    : loadLocalBoardroomProjects(targetScopeId);
                  const normalizedSnap: PiLocalSnapshot = {
                    ...snapshot,
                    activeRoleId: snapshot.activeRoleId || loadedRoles[0].id,
                    activeSessionId: snapshot.activeSessionId || loadedSessions[0].id,
                    roles: loadedRoles,
                    memories: snapshot.memories || [],
                    sessions: loadedSessions,
                    config: loadedConfig,
                    boardroomProjects: loadedBoardroom,
                  };

                  await savePlainSnapshot(normalizedSnap, targetScopeId);
                  savePlainSnapshotSyncMirror(normalizedSnap, targetScopeId);
                  await savePcWorkspaceSnapshot(targetScopeId, normalizedSnap);

                  setRoles(loadedRoles);
                  setActiveRoleId(normalizedSnap.activeRoleId);
                  setMemories(normalizedSnap.memories);
                  setSessions(loadedSessions);
                  setActiveSessionId(normalizedSnap.activeSessionId);
                  setConfig(loadedConfig);
                  setBoardroomProjects(loadedBoardroom);
                  saveLocalConfigPrefs(targetScopeId, loadedConfig);
                  saveLocalBoardroomProjects(targetScopeId, loadedBoardroom);

                  if (snapshot.exportedProfile && restoredUser) {
                    setActiveUser(restoredUser);
                    setAuthGateReason(null);
                    setAuthGateModalReason(null);
                    window.dispatchEvent(new CustomEvent('pi:auth-changed'));
                  }
                } finally {
                  isSwitchingScopeRef.current = false;
                  setIsSwitchingScope(false);
                }
              }}
              onLockWithPassphrase={async (passphrase) => {
                await lockVaultWithPassphrase(buildSnapshot(), passphrase, scopeId);
                setIsLocked(true);
              }}
              onWipeAllData={async () => {
                if (activeUser?.authSource === 'cloud') {
                  await wipeCloudUserData(activeUser.id);
                }
                await clearAllLocalVault(scopeId);
                const fresh = createEmptySession(DEFAULT_ROLES[0]);
                setRoles(DEFAULT_ROLES);
                setActiveRoleId(DEFAULT_ROLES[0].id);
                setMemories([]);
                setSessions([fresh]);
                setActiveSessionId(fresh.id);
                setConfig(DEFAULT_CONFIG);
                setBoardroomProjects([]);
              }}
            />
          )}
          </div>
          {config.controlPanelOpen && (
            <div className="hidden lg:block w-72 xl:w-[340px] 2xl:w-[370px] min-w-0 overflow-hidden shrink-0 border-l border-slate-200 dark:border-slate-800">
              <ControlPanel
                config={config}
                activeRole={activeRole}
                lastUsedMemories={lastUsedMemories}
                sessionMessages={activeSession.messages}
                isStreaming={isStreaming}
                isAuthenticated={Boolean(activeUser)}
                activeUserName={activeUser?.name}
                onRequireAuth={requireAuthForAction}
                onUpdateConfig={updateConfig}
                onUpdateActiveRole={updateActiveRole}
                onOpenMemoryTool={openMemoryTool}
              />
            </div>
          )}

          {mobilePanelOpen && (
            <div
              onClick={() => setMobilePanelOpen(false)}
              className="fixed inset-0 z-40 flex justify-end bg-slate-900/50 backdrop-blur-xs lg:hidden"
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="h-full w-[92vw] max-w-sm sm:max-w-md border-l border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 shadow-2xl"
              >
                <ControlPanel
                  config={config}
                  activeRole={activeRole}
                  lastUsedMemories={lastUsedMemories}
                  sessionMessages={activeSession.messages}
                  isStreaming={isStreaming}
                  isAuthenticated={Boolean(activeUser)}
                  activeUserName={activeUser?.name}
                  onRequireAuth={requireAuthForAction}
                  onUpdateConfig={updateConfig}
                  onUpdateActiveRole={updateActiveRole}
                  onCloseMobile={() => setMobilePanelOpen(false)}
                  onOpenMemoryTool={openMemoryTool}
                />
              </div>
            </div>
          )}
        </main>
      </div>

      <footer className="pi-neon-footer relative z-10 shrink-0 px-3 py-1.5 sm:px-6 sm:py-2 text-center text-[10px] sm:text-xs leading-snug font-medium text-slate-700 dark:text-slate-200">
        <div className="mx-auto flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5">
          <strong className="pi-footer-version font-mono font-bold tracking-tight tabular-nums">
            {PIAGENT_DISPLAY_VERSION}
          </strong>
          <span aria-hidden="true" className="opacity-50">·</span>
          <span>Creado y propiedad de</span>
          <strong className="pi-footer-brand font-display font-bold tracking-wide">
            CompuApps SecureDev - CEO Diego Monroy
          </strong>
          <span aria-hidden="true" className="opacity-50">·</span>
          <span className="text-slate-600 dark:text-slate-300">
            Todos los derechos de propiedad intelectual y distribución reservados.
          </span>
        </div>
      </footer>

      <WebAgentModal
        open={webAgentModalOpen}
        config={config}
        activeRole={activeRole}
        onClose={() => setWebAgentModalOpen(false)}
        onRequireAuth={requireAuthForAction}
        onSaveMemory={addManualMemory}
        onSendSummaryToChat={(promptText) => {
          if (!requireAuthForAction('enviar resultados al chat')) return;
          setActiveView('chat');
          void handleSendMessage(promptText, 'text');
        }}
      />

      {authGateModalReason && !activeUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs">
          <div className="pi-neon-card w-full max-w-md rounded-2xl p-6 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-500">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Inicio de sesión requerido para ejecutar
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  {authGateModalReason}
                </p>
                <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                  Puedes seguir explorando las vistas y el Manual libremente, pero para ejecutar tareas, guardar llaves o conectar MCP debes ingresar con tu cuenta.
                </p>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setAuthGateModalReason(null)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Seguir explorando
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthGateModalReason(null);
                  setActiveView('profile');
                }}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold ${roleTheme.primaryButton}`}
              >
                Ir a Iniciar sesión / Registro
              </button>
            </div>
          </div>
        </div>
      )}

      {(sessionSyncNotice || (activeUser && activePeerSessions.length === 2 && !sessionLimitBlocked)) && (
        <div className="pointer-events-none fixed bottom-12 right-4 z-40 flex items-center gap-2 rounded-full border border-emerald-500/40 bg-white/95 px-3 py-1.5 text-[11px] font-medium text-emerald-900 shadow-lg backdrop-blur-sm dark:border-emerald-400/40 dark:bg-slate-900/95 dark:text-emerald-200">
          <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
          <span>
            {sessionSyncNotice || '2/2 sesiones · Túnel cuántico sincronizado'}
          </span>
        </div>
      )}

      <PushToastStack onNavigateView={setActiveView} />

      {sessionLimitBlocked && activeUser && (
        <ConcurrentSessionBlockedModal
          accountEmail={activeUser.email || activeUser.name}
          activeSessions={sessionLimitBlocked}
          checking={sessionLimitChecking}
          onRetry={() => void runSessionGuardCheck({ forceSync: true })}
          onLogout={() => void handleLogout()}
        />
      )}
    </div>
  );
}

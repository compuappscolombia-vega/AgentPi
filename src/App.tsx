import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChatWorkspace } from './components/ChatWorkspace';
import { ControlPanel } from './components/ControlPanel';
import { MemoryView } from './components/MemoryView';
import { PrivacyView } from './components/PrivacyView';
import { RolesView } from './components/RolesView';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { VaultLockScreen } from './components/VaultLockScreen';
import { DEFAULT_CONFIG, DEFAULT_ROLES } from './data/presetRoles';
import { useVoiceEngine } from './hooks/useVoiceEngine';
import {
  clearAllLocalVault,
  estimateSnapshotSizeKB,
  loadEncryptedEnvelope,
  loadPlainSnapshot,
  lockVaultWithPassphrase,
  savePlainSnapshot,
  unlockVaultWithPassphrase,
} from './lib/localVault';
import {
  deduplicateMemories,
  parseLocalCommand,
  retrieveRelevantMemories,
} from './lib/memoryEngine';
import { detectMessageSentiment } from './lib/sentimentEngine';
import type {
  AgentRole,
  ChatMessage,
  ConversationSession,
  MemoryCategory,
  MemoryItem,
  PiControlConfig,
  PiLocalSnapshot,
  WorkspaceView,
} from './types/pi';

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

export default function App() {
  const [booting, setBooting] = useState(true);
  const [isLocked, setIsLocked] = useState(false);

  const [activeView, setActiveView] = useState<WorkspaceView>('chat');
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
  const [lastUsedMemories, setLastUsedMemories] = useState<MemoryItem[]>([]);
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);
  const [voiceDraft, setVoiceDraft] = useState<{ id: number; text: string } | null>(null);
  const [roleLimitNotice, setRoleLimitNotice] = useState<string | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);

  // Hydrate from 100% local IndexedDB vault
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const encrypted = await loadEncryptedEnvelope();
        if (encrypted) {
          if (active) {
            setIsLocked(true);
            setBooting(false);
          }
          return;
        }
        const saved = await loadPlainSnapshot();
        if (saved && active) {
          const loadedRoles = saved.roles?.length ? saved.roles : DEFAULT_ROLES;
          const loadedConfig = { ...DEFAULT_CONFIG, ...saved.config };
          const loadedSessions = saved.sessions?.length
            ? normalizeSessions(saved.sessions, loadedRoles[0])
            : [createEmptySession(loadedRoles[0])];
          setRoles(loadedRoles);
          setActiveRoleId(saved.activeRoleId || loadedRoles[0].id);
          setMemories(saved.memories || []);
          setSessions(loadedSessions);
          setActiveSessionId(saved.activeSessionId || loadedSessions[0].id);
          setConfig(loadedConfig);
        } else if (active) {
          const initialSession = createEmptySession(DEFAULT_ROLES[0]);
          setSessions([initialSession]);
          setActiveSessionId(initialSession.id);
        }
      } finally {
        if (active) setBooting(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Sync Tailwind dark mode class
  useEffect(() => {
    document.documentElement.classList.toggle('dark', config.theme === 'dark');
  }, [config.theme]);

  const buildSnapshot = useCallback((): PiLocalSnapshot => {
    return {
      version: 1,
      exportedAt: Date.now(),
      activeRoleId,
      activeSessionId,
      roles,
      memories,
      sessions,
      config,
    };
  }, [activeRoleId, activeSessionId, config, memories, roles, sessions]);

  // Persist locally on every state update once booted & unlocked
  useEffect(() => {
    if (booting || isLocked || !activeSessionId) return;
    const timer = window.setTimeout(() => {
      void savePlainSnapshot(buildSnapshot());
    }, 150);
    return () => window.clearTimeout(timer);
  }, [booting, isLocked, activeSessionId, buildSnapshot]);

  const activeRole = useMemo(
    () => roles.find((r) => r.id === activeRoleId) || roles[0],
    [roles, activeRoleId],
  );

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || sessions[0],
    [sessions, activeSessionId],
  );

  const storageKB = useMemo(
    () => estimateSnapshotSizeKB(buildSnapshot()),
    [buildSnapshot],
  );

  const updateConfig = useCallback((patch: Partial<PiControlConfig>) => {
    setConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const updateActiveRole = useCallback(
    (patch: Partial<AgentRole>) => {
      setRoles((prev) =>
        prev.map((r) =>
          r.id === activeRole.id ? { ...r, ...patch, updatedAt: Date.now() } : r,
        ),
      );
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
              }
            : s,
        ),
      );
    },
    [activeRoleId, activeSession, roles],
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
      const additions = deduplicateMemories(
        memories,
        [{ content, category, importance }],
        activeRole.title,
      );
      if (additions.length > 0) {
        setMemories((prev) => [...additions, ...prev]);
      }
    },
    [activeRole.title, memories],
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

  const sendMessageRef = useRef<(text: string, mode?: 'text' | 'voice') => void>(() => {});

  const voice = useVoiceEngine({
    language: config.voiceLanguage,
    rate: config.voiceRate,
    onFinalTranscript: (transcript) => {
      if (config.continuousVoiceMode) {
        sendMessageRef.current(transcript, 'voice');
      } else {
        setVoiceDraft({ id: Date.now(), text: transcript });
      }
    },
  });

  const handleSendMessage = useCallback(
    async (rawText: string, inputMode: 'text' | 'voice' = 'text') => {
      const text = rawText.trim();
      if (!text || isStreaming) return;

      // Check instant local commands first (zero latency, zero API cost)
      const localCmd = parseLocalCommand(text);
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
      const userMsgId = `msg_${Date.now()}_u`;
      const assistantMsgId = `msg_${Date.now()}_a`;
      const userSentiment = detectMessageSentiment(text);

      const userMessage: ChatMessage = {
        id: userMsgId,
        role: 'user',
        content: text,
        timestamp: Date.now(),
        roleId: activeRole.id,
        roleTitle: activeRole.title,
        inputMode,
        sentiment: userSentiment,
      };

      const placeholderAssistant: ChatMessage = {
        id: assistantMsgId,
        role: 'assistant',
        content: '',
        timestamp: Date.now(),
        roleId: activeRole.id,
        roleTitle: activeRole.title,
        sentiment: 'neutral',
      };

      // Strict per-role context isolation: Pi never mixes history across roles in the same session
      const priorMessages = activeSession.messages.filter(
        (m) => (m.roleId || activeSession.roleId) === activeRole.id,
      );
      const prunedHistory = config.ecoContextPruning
        ? priorMessages.slice(-10)
        : priorMessages.slice(-24);

      const relevantMemories = retrieveRelevantMemories(
        text,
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

      const nextTitle =
        priorMessages.length === 0
          ? text.slice(0, 44) + (text.length > 44 ? '…' : '')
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

      setIsStreaming(true);
      const controller = new AbortController();
      abortControllerRef.current = controller;
      const startTime = performance.now();
      let accumulated = '';
      let modelUsed = '';

      try {
        const response = await fetch('/api/pi/stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            messages: [
              ...prunedHistory.map((m) => ({ role: m.role, content: m.content })),
              { role: 'user', content: text },
            ],
            roleConfig: {
              title: activeRole.title,
              instructions: activeRole.instructions,
              tone: activeRole.tone,
            },
            memories: relevantMemories.map((m) => ({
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
          throw new Error(errText || 'Error de conexión con Pi.');
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n\n');
          buffer = lines.pop() ?? '';

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const jsonStr = trimmed.slice(5).trim();
            if (!jsonStr) continue;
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
              accumulated += payload.delta;
              setSessions((prev) =>
                prev.map((s) =>
                  s.id === activeSession.id
                    ? {
                        ...s,
                        messages: s.messages.map((m) =>
                          m.id === assistantMsgId ? { ...m, content: accumulated } : m,
                        ),
                      }
                    : s,
                ),
              );
            }
            if (payload.model) {
              modelUsed = payload.model;
            }
          }
        }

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
                          modelUsed,
                          memoriesUsed: relevantMemories.length,
                          sentiment: assistantSentiment,
                        }
                      : m,
                  ),
                  updatedAt: Date.now(),
                }
              : s,
          ),
        );

        if (accumulated && (config.autoSpeakReplies || inputMode === 'voice')) {
          voice.speakText(accumulated, assistantMsgId);
        }

        // Background local memory extraction
        if (config.autoLearnMemory && accumulated.length > 15) {
          void fetch('/api/pi/extract-memory', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userMessage: text,
              assistantMessage: accumulated,
              roleTitle: activeRole.title,
            }),
          })
            .then((r) => r.json())
            .then((data: { memories?: Array<{ content: string; category: string; importance: number }> }) => {
              if (Array.isArray(data.memories) && data.memories.length > 0) {
                setMemories((prev) => {
                  const additions = deduplicateMemories(
                    prev,
                    data.memories || [],
                    activeRole.title,
                  );
                  return additions.length > 0 ? [...additions, ...prev] : prev;
                });
              }
            })
            .catch(() => {
              // ignore background extraction error
            });
        }
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          const message =
            err instanceof Error ? err.message : 'No se pudo completar la respuesta.';
          setStreamError(message);
          if (!accumulated) {
            setSessions((prev) =>
              prev.map((s) =>
                s.id === activeSession.id
                  ? {
                      ...s,
                      messages: s.messages.filter((m) => m.id !== assistantMsgId),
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
    },
    [
      activeRole,
      activeSession,
      addManualMemory,
      assignQuickRole,
      config.autoLearnMemory,
      config.autoSpeakReplies,
      config.ecoContextPruning,
      config.maxInjectedMemories,
      config.reasoningMode,
      config.responseStyle,
      config.userNotes,
      config.voiceLanguage,
      isStreaming,
      memories,
      voice,
    ],
  );

  useEffect(() => {
    sendMessageRef.current = handleSendMessage;
  }, [handleSendMessage]);

  const handleStopStreaming = useCallback(() => {
    abortControllerRef.current?.abort();
    setIsStreaming(false);
  }, []);

  if (booting) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-xs text-slate-500 dark:bg-slate-950 dark:text-slate-400">
        Cargando entorno local de Pi 3.1416...
      </div>
    );
  }

  if (isLocked) {
    return (
      <VaultLockScreen
        onUnlock={async (passphrase) => {
          const restored = await unlockVaultWithPassphrase(passphrase);
          const loadedRoles = restored.roles?.length ? restored.roles : DEFAULT_ROLES;
          const loadedSessions = restored.sessions?.length
            ? normalizeSessions(restored.sessions, loadedRoles[0])
            : [createEmptySession(loadedRoles[0])];
          setRoles(loadedRoles);
          setActiveRoleId(restored.activeRoleId || loadedRoles[0].id);
          setMemories(restored.memories || []);
          setSessions(loadedSessions);
          setActiveSessionId(restored.activeSessionId || loadedSessions[0].id);
          setConfig({ ...DEFAULT_CONFIG, ...restored.config });
          setIsLocked(false);
        }}
        onResetVault={async () => {
          await clearAllLocalVault();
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
    <div className="flex h-screen flex-col overflow-hidden bg-white text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <TopBar
        activeView={activeView}
        onSelectView={setActiveView}
        onNewSession={() => handleNewSession()}
      />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar
          activeRole={activeRole}
          sessions={sessions}
          activeSessionId={activeSession.id}
          memoryCount={memories.length}
          storageKB={storageKB}
          theme={config.theme}
          onSelectSession={handleSelectSession}
          onDeleteSession={handleDeleteSession}
          onToggleTheme={() =>
            updateConfig({ theme: config.theme === 'dark' ? 'light' : 'dark' })
          }
          onNavigateView={setActiveView}
        />

        <main className="flex min-w-0 flex-1 overflow-hidden">
          {activeView === 'chat' && (
            <>
              <ChatWorkspace
                messages={activeSession.messages}
                activeRole={activeRole}
                sessionRoleIds={activeSession.roleIds || [activeSession.roleId]}
                allRoles={roles}
                config={config}
                isStreaming={isStreaming}
                streamError={streamError}
                roleLimitNotice={roleLimitNotice}
                isListening={voice.isListening}
                isTranscribingFallback={voice.isTranscribingFallback}
                interimTranscript={voice.interimTranscript}
                isSpeaking={voice.isSpeaking}
                speakingMessageId={voice.speakingMessageId}
                voiceError={voice.voiceError}
                voiceDraft={voiceDraft}
                onSendMessage={handleSendMessage}
                onStopStreaming={handleStopStreaming}
                onAssignQuickRole={assignQuickRole}
                onSelectRoleId={selectOrAddSessionRole}
                onRemoveSessionRole={removeSessionRole}
                onReplaceEmptySessionRole={replaceEmptySessionRole}
                onStartNewSessionWithRole={(roleId) => handleNewSession(roleId)}
                onSaveMessageToMemory={(content) =>
                  addManualMemory(content.slice(0, 180), 'conocimiento', 4)
                }
                onToggleListening={voice.toggleListening}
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
              />

              {config.controlPanelOpen && (
                <div className="hidden lg:block w-80 xl:w-[340px] shrink-0 border-l border-slate-200 dark:border-slate-800">
                  <ControlPanel
                    config={config}
                    activeRole={activeRole}
                    lastUsedMemories={lastUsedMemories}
                    onUpdateConfig={updateConfig}
                    onUpdateActiveRole={updateActiveRole}
                  />
                </div>
              )}

              {mobilePanelOpen && (
                <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/40 lg:hidden">
                  <div className="h-full w-full max-w-sm border-l border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                    <ControlPanel
                      config={config}
                      activeRole={activeRole}
                      lastUsedMemories={lastUsedMemories}
                      onUpdateConfig={updateConfig}
                      onUpdateActiveRole={updateActiveRole}
                      onCloseMobile={() => setMobilePanelOpen(false)}
                    />
                  </div>
                </div>
              )}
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
              }}
              onDeleteRole={(id) => {
                setRoles((prev) => {
                  const next = prev.filter((r) => r.id !== id);
                  if (activeRoleId === id && next.length > 0) {
                    setActiveRoleId(next[0].id);
                  }
                  return next;
                });
              }}
            />
          )}

          {activeView === 'memory' && (
            <MemoryView
              memories={memories}
              activeRoleTitle={activeRole.title}
              onAddMemory={addManualMemory}
              onTogglePin={(id) =>
                setMemories((prev) =>
                  prev.map((m) => (m.id === id ? { ...m, pinned: !m.pinned } : m)),
                )
              }
              onDeleteMemory={(id) =>
                setMemories((prev) => prev.filter((m) => m.id !== id))
              }
              onClearAllMemories={() => setMemories([])}
            />
          )}

          {activeView === 'privacy' && (
            <PrivacyView
              storageKB={storageKB}
              sessionsCount={sessions.length}
              memoriesCount={memories.length}
              rolesCount={roles.length}
              onExportSnapshot={buildSnapshot}
              onImportSnapshot={async (snapshot) => {
                const loadedRoles = snapshot.roles?.length
                  ? snapshot.roles
                  : DEFAULT_ROLES;
                const loadedSessions = snapshot.sessions?.length
                  ? normalizeSessions(snapshot.sessions, loadedRoles[0])
                  : [createEmptySession(loadedRoles[0])];
                setRoles(loadedRoles);
                setActiveRoleId(snapshot.activeRoleId || loadedRoles[0].id);
                setMemories(snapshot.memories || []);
                setSessions(loadedSessions);
                setActiveSessionId(snapshot.activeSessionId || loadedSessions[0].id);
                setConfig({ ...DEFAULT_CONFIG, ...snapshot.config });
                await savePlainSnapshot(snapshot);
              }}
              onLockWithPassphrase={async (passphrase) => {
                await lockVaultWithPassphrase(buildSnapshot(), passphrase);
                setIsLocked(true);
              }}
              onWipeAllData={async () => {
                await clearAllLocalVault();
                const fresh = createEmptySession(DEFAULT_ROLES[0]);
                setRoles(DEFAULT_ROLES);
                setActiveRoleId(DEFAULT_ROLES[0].id);
                setMemories([]);
                setSessions([fresh]);
                setActiveSessionId(fresh.id);
                setConfig(DEFAULT_CONFIG);
              }}
            />
          )}
        </main>
      </div>
    </div>
  );
}

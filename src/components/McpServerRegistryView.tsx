import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { copyTextSafe } from '../lib/clipboard';
import {
  Activity,
  AlertCircle,
  AtSign,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Layers,
  Loader2,
  Play,
  Plug,
  RefreshCw,
  Save,
  ShieldCheck,
  Terminal,
  Trash2,
  WifiOff,
  Wrench,
  Zap,
} from 'lucide-react';
import {
  MCP_SERVER_CATALOG,
  connectMcpServer,
  createMcpServerProfile,
  getCachedSpanishText,
  isGoogleFlowMcpTarget,
  parseMcpCliCommand,
  startMcpOAuth,
  translateMcpTextsToSpanish,
  validateMcpInputClient,
  type McpConnectResult,
  type McpToolDefinition,
} from '../lib/mcpClient';
import { buildMcpMentionAlias } from '../lib/mcpChatOrchestrator';
import {
  getMcpRuntimeSnapshot,
  setCachedMcpConnection,
  setCachedMcpExpandedTools,
  setCachedMcpLastLiveCheckAt,
  setCachedMcpLatencyHistory,
  setCachedMcpOAuthChallenge,
} from '../lib/mcpSessionStore';
import { McpBrandBadge } from './McpBrandBadge';
import { MEDIA_SECRET_SUGGESTIONS } from '../lib/mediaStudioEngine';
import type {
  McpServerProfile,
  McpToolSummary,
  McpTransportType,
  MediaAuthMode,
  PiControlConfig,
} from '../types/pi';

interface McpServerRegistryViewProps {
  config: PiControlConfig;
  savedServers: McpServerProfile[];
  isAuthenticated?: boolean;
  onRequireAuth?: (actionLabel: string) => boolean;
  onSaveServer: (profile: McpServerProfile) => void;
  onUpsertServersBatch?: (profiles: McpServerProfile[]) => void;
  onUpdateServer: (id: string, patch: Partial<McpServerProfile>) => void;
  onBatchUpdateServers?: (updates: Array<{ id: string; patch: Partial<McpServerProfile> }>) => void;
  onDeleteServer: (id: string) => void;
  onUseServerInExplorer: (
    profile: McpServerProfile,
    preconnectedResult?: McpConnectResult,
    preselectedTool?: McpToolDefinition,
  ) => void;
}

const TRANSPORT_LABELS: Record<McpTransportType, string> = {
  stdio: 'Stdio (Comando local)',
  sse: 'SSE (Server-Sent Events)',
  'streamable-http': 'Streamable HTTP',
  auto: 'Auto (HTTP → SSE)',
};

function toToolsSummary(tools: McpToolDefinition[]): McpToolSummary[] {
  return tools.slice(0, 40).map((t) => ({
    name: t.name,
    description: t.description,
    paramCount: Object.keys(t.inputSchema?.properties || {}).length,
  }));
}

export function McpServerRegistryView({
  config,
  savedServers,
  isAuthenticated,
  onRequireAuth,
  onSaveServer,
  onUpsertServersBatch,
  onUpdateServer,
  onBatchUpdateServers,
  onDeleteServer,
  onUseServerInExplorer,
}: McpServerRegistryViewProps) {
  const [serverName, setServerName] = useState('');
  const [serverType, setServerType] = useState<McpTransportType>('stdio');
  const [commandOrUrl, setCommandOrUrl] = useState('');
  const [authMode, setAuthMode] = useState<MediaAuthMode>('none');
  const [secretEnvVar, setSecretEnvVar] = useState('NONE');
  const [useCorporateProxy, setUseCorporateProxy] = useState(true);

  const [testing, setTesting] = useState(false);
  const [validationResult, setValidationResult] = useState<McpConnectResult | null>(null);
  const [validationFingerprint, setValidationFingerprint] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [saveSuccessNotice, setSaveSuccessNotice] = useState<string | null>(null);

  const [checkingIds, setCheckingIds] = useState<Record<string, boolean>>({});
  const [batchChecking, setBatchChecking] = useState(false);
  const [liveConnections, setLiveConnections] = useState<Record<string, McpConnectResult>>(
    () => getMcpRuntimeSnapshot().liveConnections,
  );
  const [latencyHistory, setLatencyHistory] = useState<Record<string, number[]>>(
    () => getMcpRuntimeSnapshot().latencyHistory,
  );
  const [liveMonitorEnabled, setLiveMonitorEnabled] = useState(false);
  const [lastLiveCheckAt, setLastLiveCheckAt] = useState<number | null>(
    () => getMcpRuntimeSnapshot().lastLiveCheckAt,
  );

  // Multi-server Simultaneous Auto-Configuration state
  const [multiConfigOpen, setMultiConfigOpen] = useState(false);
  const [selectedBatchPresetIds, setSelectedBatchPresetIds] = useState<string[]>([
    'frameo-mcp',
    'hf-mcp',
  ]);
  const [batchLinesInput, setBatchLinesInput] = useState('');
  const [batchAutoRunning, setBatchAutoRunning] = useState(false);
  const [batchAutoResults, setBatchAutoResults] = useState<
    Array<{
      name: string;
      target: string;
      transport: McpTransportType;
      ok: boolean;
      requiresOAuth?: boolean;
      latencyMs?: number;
      toolsCount: number;
      message: string;
    }>
  >([]);

  const [expandedToolsIds, setExpandedToolsIds] = useState<Record<string, boolean>>(
    () => getMcpRuntimeSnapshot().expandedToolsIds,
  );
  const [toolFilterByServer, setToolFilterByServer] = useState<Record<string, string>>({});
  const [cliImportNotice, setCliImportNotice] = useState<string | null>(null);
  const [draftOAuthChallenge, setDraftOAuthChallenge] = useState<{
    serverUrl: string;
    resourceMetadataUrl?: string;
  } | null>(null);
  const [serverOAuthChallenges, setServerOAuthChallenges] = useState<
    Record<string, { serverUrl: string; resourceMetadataUrl?: string }>
  >(() => getMcpRuntimeSnapshot().oauthChallenges);
  const [startingOAuthKey, setStartingOAuthKey] = useState<string | null>(null);
  const [mcpToolTranslations, setMcpToolTranslations] = useState<Record<string, string>>({});
  const [showGflowGuide, setShowGflowGuide] = useState(false);
  const [copiedGflowKey, setCopiedGflowKey] = useState<string | null>(null);
  const [copiedAliasId, setCopiedAliasId] = useState<string | null>(null);
  const pendingOAuthContextRef = useRef<{ kind: 'draft' } | { kind: 'saved'; serverId: string } | null>(
    null,
  );
  const autoCheckedIdsRef = useRef<Set<string>>(new Set());

  const copyGflowCommand = (key: string, cmd: string) => {
    void copyTextSafe(cmd);
    setCopiedGflowKey(key);
    window.setTimeout(() => {
      setCopiedGflowKey((prev) => (prev === key ? null : prev));
    }, 1800);
  };

  const autofillGoogleFlow = (mode: 'stdio' | 'http') => {
    if (mode === 'stdio') {
      setServerName('Google Flow MCP (Stdio)');
      setServerType('stdio');
      setCommandOrUrl('gflow mcp run');
      setAuthMode('none');
      setSecretEnvVar('NONE');
    } else {
      setServerName('Google Flow MCP (HTTP Local)');
      setServerType('streamable-http');
      setCommandOrUrl('http://127.0.0.1:8000/mcp');
      setAuthMode('none');
      setSecretEnvVar('NONE');
      setUseCorporateProxy(false);
    }
    setValidationResult(null);
    setValidationFingerprint('');
    setValidationError(null);
    setSaveSuccessNotice(null);
    setCliImportNotice(
      mode === 'stdio'
        ? 'Formulario listo para Google Flow vía Stdio (gflow mcp run). Pulsa «Probar conexión».'
        : 'Formulario listo para Google Flow vía HTTP Local (http://127.0.0.1:8000/mcp). Asegúrate de tener «gflow serve» abierto y pulsa «Probar conexión».',
    );
  };

  const trDesc = useCallback(
    (raw?: string) => {
      const clean = (raw || '').trim();
      if (!clean) return '';
      return mcpToolTranslations[clean] || getCachedSpanishText(clean) || clean;
    },
    [mcpToolTranslations],
  );

  useEffect(() => {
    const texts: string[] = [];
    for (const srv of savedServers) {
      if (!expandedToolsIds[srv.id]) continue;
      const liveConn = liveConnections[srv.id];
      const list = liveConn?.ok ? liveConn.tools : srv.lastTools || [];
      for (const t of list.slice(0, 20)) {
        if (t.description?.trim()) texts.push(t.description.trim());
      }
    }
    if (texts.length === 0) return;
    let cancelled = false;
    void translateMcpTextsToSpanish(texts).then((map) => {
      if (!cancelled && Object.keys(map).length > 0) {
        setMcpToolTranslations((prev) => ({ ...prev, ...map }));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [expandedToolsIds, liveConnections, savedServers]);

  const currentFingerprint = useMemo(
    () =>
      JSON.stringify([
        serverType,
        commandOrUrl.trim(),
        authMode,
        secretEnvVar,
        serverType === 'stdio' ? false : useCorporateProxy,
      ]),
    [authMode, commandOrUrl, secretEnvVar, serverType, useCorporateProxy],
  );

  const syntaxCheck = useMemo(
    () => validateMcpInputClient(commandOrUrl, serverType),
    [commandOrUrl, serverType],
  );

  const isValidatedForCurrentDraft = Boolean(
    validationResult?.ok && validationFingerprint === currentFingerprint,
  );
  const isValidationStale = Boolean(
    validationResult?.ok && validationFingerprint !== currentFingerprint,
  );

  const trimmedName = serverName.trim();
  const isGoogleFlowDraft = useMemo(
    () => isGoogleFlowMcpTarget(commandOrUrl, serverName),
    [commandOrUrl, serverName],
  );
  const canTestConnection = Boolean(syntaxCheck.valid && !testing);
  const canSaveServer = Boolean(
    trimmedName.length > 0 && syntaxCheck.valid && isValidatedForCurrentDraft,
  );

  const buildProxyPayload = useCallback(
    (inheritProxy: boolean) => ({
      proxyEnabled: inheritProxy ? Boolean(config.proxyEnabled) : false,
      proxyUrl:
        inheritProxy && config.proxyEnabled
          ? (config.corporateProxyUrl || '').trim() || undefined
          : undefined,
      customHeaderName: inheritProxy ? config.webserviceHeaderName : undefined,
      customHeaderValue: inheritProxy ? config.webserviceHeaderValue : undefined,
      customHeaders: inheritProxy ? config.proxyAuthHeaders : undefined,
    }),
    [
      config.corporateProxyUrl,
      config.proxyAuthHeaders,
      config.proxyEnabled,
      config.webserviceHeaderName,
      config.webserviceHeaderValue,
    ],
  );

  const recordLatencyPoint = useCallback((serverId: string, ms?: number) => {
    if (typeof ms !== 'number' || !Number.isFinite(ms)) return;
    const rounded = Math.max(1, Math.round(ms));
    setLatencyHistory((prev) => {
      const next = [...(prev[serverId] || []), rounded].slice(-12);
      const updated = { ...prev, [serverId]: next };
      setCachedMcpLatencyHistory(updated);
      return updated;
    });
  }, []);

  useEffect(() => {
    setCachedMcpExpandedTools(expandedToolsIds);
  }, [expandedToolsIds]);

  const probeServerOnce = useCallback(
    async (srv: McpServerProfile): Promise<{ res: McpConnectResult | null; patch: Partial<McpServerProfile> }> => {
      const target = (srv.command || srv.serverUrl).trim();
      try {
        const res = await connectMcpServer({
          serverUrl: target,
          ...(srv.transport === 'stdio' ? { command: target } : {}),
          transport: srv.transport,
          authMode: srv.transport === 'stdio' ? 'none' : srv.authMode || 'none',
          secretEnvVar: srv.secretEnvVar || 'NONE',
          ...(srv.transport === 'stdio'
            ? { proxyEnabled: false }
            : buildProxyPayload(srv.useCorporateProxy !== false)),
        });

        const now = Date.now();
        recordLatencyPoint(srv.id, res.latencyMs);

        if (res.ok) {
          setCachedMcpConnection(srv.id, res);
          setCachedMcpOAuthChallenge(srv.id, null);
          setServerOAuthChallenges((prev) => {
            if (!prev[srv.id]) return prev;
            const copy = { ...prev };
            delete copy[srv.id];
            return copy;
          });
          setLiveConnections((prev) => ({ ...prev, [srv.id]: res }));
          return {
            res,
            patch: {
              lastStatus: 'active',
              lastCheckedAt: now,
              validatedAt: now,
              lastLatencyMs: res.latencyMs,
              lastError: '',
              lastServerInfo: res.serverInfo?.name || srv.lastServerInfo || '',
              lastToolsCount: res.tools.length,
              lastTools: toToolsSummary(res.tools),
            },
          };
        }

        if (res.requiresOAuth) {
          const challenge = {
            serverUrl: res.serverUrl || target,
            resourceMetadataUrl: res.resourceMetadataUrl,
          };
          setCachedMcpOAuthChallenge(srv.id, challenge);
          setServerOAuthChallenges((prev) => ({
            ...prev,
            [srv.id]: challenge,
          }));
        }

        return {
          res,
          patch: {
            lastStatus: 'inactive',
            lastCheckedAt: now,
            lastLatencyMs: res.latencyMs,
            lastError: res.error || 'El servidor MCP no respondió al handshake.',
          },
        };
      } catch (err) {
        return {
          res: null,
          patch: {
            lastStatus: 'inactive',
            lastCheckedAt: Date.now(),
            lastError:
              err instanceof Error ? err.message : 'Error de red validando el servidor MCP.',
          },
        };
      }
    },
    [buildProxyPayload, recordLatencyPoint],
  );

  const checkSavedServerStatus = useCallback(
    async (srv: McpServerProfile): Promise<McpConnectResult | null> => {
      setCheckingIds((prev) => ({ ...prev, [srv.id]: true }));
      try {
        const { res, patch } = await probeServerOnce(srv);
        if (res?.ok) {
          setExpandedToolsIds((prev) => ({ ...prev, [srv.id]: true }));
        }
        onUpdateServer(srv.id, patch);
        const ts = Date.now();
        setLastLiveCheckAt(ts);
        setCachedMcpLastLiveCheckAt(ts);
        return res;
      } finally {
        setCheckingIds((prev) => ({ ...prev, [srv.id]: false }));
      }
    },
    [onUpdateServer, probeServerOnce],
  );

  // Auto-check registered servers once per mount only if not already live-cached
  useEffect(() => {
    if (isAuthenticated === false) return;
    const unchecked = savedServers.filter(
      (srv) =>
        !autoCheckedIdsRef.current.has(srv.id) &&
        !liveConnections[srv.id]?.ok &&
        !srv.lastCheckedAt,
    );
    if (unchecked.length === 0) return;
    for (const srv of unchecked) {
      autoCheckedIdsRef.current.add(srv.id);
      void checkSavedServerStatus(srv);
    }
  }, [checkSavedServerStatus, isAuthenticated, liveConnections, savedServers]);

  const handleCheckAllServers = useCallback(async () => {
    if (onRequireAuth && !onRequireAuth('validar el estado y latencia de tus servidores MCP')) {
      return;
    }
    if (savedServers.length === 0 || batchChecking) return;
    setBatchChecking(true);
    const idsMap: Record<string, boolean> = {};
    savedServers.forEach((s) => {
      idsMap[s.id] = true;
    });
    setCheckingIds((prev) => ({ ...prev, ...idsMap }));
    try {
      const settled = await Promise.allSettled(
        savedServers.map(async (srv) => ({
          id: srv.id,
          ...(await probeServerOnce(srv)),
        })),
      );
      const updates: Array<{ id: string; patch: Partial<McpServerProfile> }> = [];
      for (const item of settled) {
        if (item.status === 'fulfilled') {
          updates.push({ id: item.value.id, patch: item.value.patch });
        }
      }
      if (onBatchUpdateServers) {
        onBatchUpdateServers(updates);
      } else {
        updates.forEach((u) => onUpdateServer(u.id, u.patch));
      }
      setLastLiveCheckAt(Date.now());
    } finally {
      setCheckingIds((prev) => {
        const next = { ...prev };
        savedServers.forEach((s) => {
          next[s.id] = false;
        });
        return next;
      });
      setBatchChecking(false);
    }
  }, [batchChecking, onBatchUpdateServers, onRequireAuth, onUpdateServer, probeServerOnce, savedServers]);

  // Real-Time Live Latency Monitor (every 8s when toggled ON, pauses when tab is hidden)
  useEffect(() => {
    if (!liveMonitorEnabled || savedServers.length === 0 || isAuthenticated === false) {
      return;
    }
    if (typeof document === 'undefined' || !document.hidden) {
      void handleCheckAllServers();
    }
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void handleCheckAllServers();
    }, 8000);
    return () => window.clearInterval(timer);
  }, [handleCheckAllServers, isAuthenticated, liveMonitorEnabled, savedServers.length]);

  const handleRunBatchAutoConfig = async () => {
    if (onRequireAuth && !onRequireAuth('autoconfigurar múltiples servidores MCP')) {
      return;
    }
    if (batchAutoRunning) return;

    interface BatchTargetSpec {
      name: string;
      serverUrl: string;
      command?: string;
      transport: McpTransportType;
      authMode: MediaAuthMode;
      secretEnvVar: string;
      useCorporateProxy: boolean;
    }

    const candidates: BatchTargetSpec[] = [];
    const seenKeys = new Set<string>();
    const pushCandidate = (spec: BatchTargetSpec) => {
      const key = (spec.command || spec.serverUrl).trim().toLowerCase();
      if (!key || seenKeys.has(key)) return;
      seenKeys.add(key);
      candidates.push(spec);
    };

    for (const pid of selectedBatchPresetIds) {
      const preset = MCP_SERVER_CATALOG.find((p) => p.id === pid);
      if (!preset) continue;
      pushCandidate({
        name: preset.name,
        serverUrl: preset.serverUrl,
        ...(preset.transport === 'stdio' ? { command: preset.serverUrl } : {}),
        transport: preset.transport,
        authMode: preset.authMode,
        secretEnvVar: preset.secretEnvVar,
        useCorporateProxy: preset.transport !== 'stdio',
      });
    }

    const rawLines = batchLinesInput
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));

    for (const line of rawLines) {
      const parsedCli = parseMcpCliCommand(line);
      if (parsedCli) {
        pushCandidate({
          name: parsedCli.name,
          serverUrl: parsedCli.serverUrl,
          command: parsedCli.command,
          transport: parsedCli.transport,
          authMode: parsedCli.authMode,
          secretEnvVar: parsedCli.secretEnvVar,
          useCorporateProxy: parsedCli.transport !== 'stdio',
        });
        continue;
      }

      // Support "Nombre | URL_o_Comando"
      let explicitName = '';
      let rawTarget = line;
      if (line.includes('|')) {
        const [lhs, ...rhs] = line.split('|');
        explicitName = lhs.trim();
        rawTarget = rhs.join('|').trim();
      }

      if (/^https?:\/\//i.test(rawTarget) || /^builtin:\/\//i.test(rawTarget)) {
        const cleanUrl = rawTarget.replace(/\/+$/, '');
        const isSse = cleanUrl.toLowerCase().includes('/sse');
        const inferredHost = (() => {
          try {
            return new URL(cleanUrl).hostname.replace(/^www\./, '').replace(/^mcp\./, '');
          } catch {
            return cleanUrl.replace(/^builtin:\/\//i, '');
          }
        })();
        const isFrameo = /frameo/i.test(cleanUrl);
        const isHf = /huggingface\.co/i.test(cleanUrl);
        const isGflow = isGoogleFlowMcpTarget(cleanUrl, explicitName);
        pushCandidate({
          name: explicitName || `MCP ${inferredHost}`,
          serverUrl: cleanUrl,
          transport: isSse ? 'sse' : 'streamable-http',
          authMode: isFrameo || isHf || isGflow ? 'bearer' : 'none',
          secretEnvVar: isFrameo
            ? 'FRAMEO_API_KEY'
            : isHf
              ? 'HF_TOKEN'
              : isGflow
                ? 'GFLOW_CLI_DAEMON_TOKEN'
                : 'NONE',
          useCorporateProxy: !/127\.0\.0\.1|localhost/i.test(cleanUrl),
        });
      } else {
        const check = validateMcpInputClient(rawTarget, 'stdio');
        if (check.valid) {
          const baseName = rawTarget.split(/\s+/)[0] || 'stdio-mcp';
          pushCandidate({
            name: explicitName || `MCP ${baseName}`,
            serverUrl: rawTarget,
            command: rawTarget,
            transport: 'stdio',
            authMode: 'none',
            secretEnvVar: 'NONE',
            useCorporateProxy: false,
          });
        }
      }
    }

    if (candidates.length === 0) {
      setBatchAutoResults([
        {
          name: 'Sin objetivos válidos',
          target: '-',
          transport: 'auto',
          ok: false,
          toolsCount: 0,
          message: 'Marca al menos un conector rápido o pega URLs / comandos CLI válidos (1 por línea).',
        },
      ]);
      return;
    }

    setBatchAutoRunning(true);
    setBatchAutoResults([]);

    try {
      const settled = await Promise.allSettled(
        candidates.map(async (spec) => {
          const target = (spec.command || spec.serverUrl).trim();
          const res = await connectMcpServer({
            serverUrl: target,
            ...(spec.transport === 'stdio' ? { command: target } : {}),
            transport: spec.transport,
            authMode: spec.transport === 'stdio' ? 'none' : spec.authMode,
            secretEnvVar: spec.secretEnvVar,
            ...(spec.transport === 'stdio'
              ? { proxyEnabled: false }
              : buildProxyPayload(spec.useCorporateProxy)),
          });
          return { spec, res };
        }),
      );

      const profilesToSave: McpServerProfile[] = [];
      const resultsSummary: typeof batchAutoResults = [];
      const now = Date.now();

      for (const item of settled) {
        if (item.status !== 'fulfilled') {
          resultsSummary.push({
            name: 'Error',
            target: '-',
            transport: 'auto',
            ok: false,
            toolsCount: 0,
            message: 'Fallo ejecutando handshake paralelo.',
          });
          continue;
        }
        const { spec, res } = item.value;
        const target = (spec.command || spec.serverUrl).trim();
        const resolvedName =
          spec.name || res.serverInfo?.name || 'Servidor MCP';

        const profile = createMcpServerProfile({
          name: resolvedName,
          serverUrl: spec.serverUrl,
          command: spec.command,
          transport: res.transportUsed || spec.transport,
          authMode: spec.authMode,
          secretEnvVar: spec.secretEnvVar,
          useCorporateProxy: spec.useCorporateProxy,
          validatedAt: res.ok ? now : undefined,
          lastCheckedAt: now,
          lastStatus: res.ok ? 'active' : 'inactive',
          lastLatencyMs: res.latencyMs,
          lastError: res.ok ? '' : res.error || 'No respondió al handshake.',
          lastServerInfo: res.serverInfo?.name || TRANSPORT_LABELS[spec.transport],
          lastToolsCount: res.tools.length,
          lastTools: res.ok ? toToolsSummary(res.tools) : undefined,
        });

        autoCheckedIdsRef.current.add(profile.id);
        if (typeof res.latencyMs === 'number') {
          recordLatencyPoint(profile.id, res.latencyMs);
        }
        if (res.ok) {
          setCachedMcpConnection(profile.id, res);
          setCachedMcpOAuthChallenge(profile.id, null);
          setLiveConnections((prev) => ({ ...prev, [profile.id]: res }));
          setExpandedToolsIds((prev) => ({ ...prev, [profile.id]: true }));
        } else if (res.requiresOAuth) {
          const challenge = {
            serverUrl: res.serverUrl || target,
            resourceMetadataUrl: res.resourceMetadataUrl,
          };
          setCachedMcpOAuthChallenge(profile.id, challenge);
          setServerOAuthChallenges((prev) => ({
            ...prev,
            [profile.id]: challenge,
          }));
        }

        profilesToSave.push(profile);
        resultsSummary.push({
          name: resolvedName,
          target,
          transport: res.transportUsed || spec.transport,
          ok: res.ok,
          requiresOAuth: res.requiresOAuth,
          latencyMs: res.latencyMs,
          toolsCount: res.tools.length,
          message: res.ok
            ? `Activo · ${res.tools.length} herramienta(s) · ${res.latencyMs ?? 0} ms`
            : res.requiresOAuth
              ? 'Registrado · Requiere OAuth (haz clic en Autorizar en la tarjeta)'
              : res.error || 'Sin respuesta en el handshake',
        });
      }

      if (profilesToSave.length > 0) {
        if (onUpsertServersBatch) {
          onUpsertServersBatch(profilesToSave);
        } else {
          profilesToSave.forEach((p) => onSaveServer(p));
        }
      }
      setBatchAutoResults(resultsSummary);
      setLastLiveCheckAt(Date.now());
    } finally {
      setBatchAutoRunning(false);
    }
  };

  const handleTestConnection = useCallback(async () => {
    if (onRequireAuth && !onRequireAuth('probar la conexión con el servidor MCP')) {
      return;
    }
    if (!canTestConnection) return;
    setTesting(true);
    setValidationError(null);
    setSaveSuccessNotice(null);
    setDraftOAuthChallenge(null);
    const targetFingerprint = currentFingerprint;
    try {
      const cleanTarget = commandOrUrl.trim();
      const res = await connectMcpServer({
        serverUrl: cleanTarget,
        ...(serverType === 'stdio' ? { command: cleanTarget } : {}),
        transport: serverType,
        authMode: serverType === 'stdio' ? 'none' : authMode,
        secretEnvVar,
        ...(serverType === 'stdio'
          ? { proxyEnabled: false }
          : buildProxyPayload(useCorporateProxy)),
      });
      if (!res.ok) {
        setValidationResult(null);
        setValidationFingerprint('');
        if (res.requiresOAuth) {
          setDraftOAuthChallenge({
            serverUrl: res.serverUrl || cleanTarget,
            resourceMetadataUrl: res.resourceMetadataUrl,
          });
        }
        setValidationError(res.error || 'No se pudo validar la conexión con el servidor MCP.');
        return;
      }
      setValidationResult(res);
      setValidationFingerprint(targetFingerprint);
      if (!serverName.trim() && res.serverInfo?.name) {
        setServerName(res.serverInfo.name);
      }
    } catch (err) {
      setValidationResult(null);
      setValidationFingerprint('');
      setValidationError(
        err instanceof Error ? err.message : 'Error de red probando conexión MCP.',
      );
    } finally {
      setTesting(false);
    }
  }, [
    authMode,
    buildProxyPayload,
    canTestConnection,
    commandOrUrl,
    currentFingerprint,
    onRequireAuth,
    secretEnvVar,
    serverName,
    serverType,
    useCorporateProxy,
  ]);

  useEffect(() => {
    const onOAuthMessage = (event: MessageEvent) => {
      const origin = event.origin || '';
      if (
        origin !== window.location.origin &&
        !origin.endsWith('.run.app') &&
        !origin.includes('localhost') &&
        !origin.includes('127.0.0.1')
      ) {
        return;
      }
      const data = event.data as { type?: string; error?: string } | null;
      if (!data?.type) return;

      if (data.type === 'MCP_OAUTH_ERROR') {
        const ctx = pendingOAuthContextRef.current;
        pendingOAuthContextRef.current = null;
        if (ctx?.kind === 'draft') {
          setValidationError(data.error || 'Error autorizando con OAuth MCP.');
        } else if (ctx?.kind === 'saved') {
          onUpdateServer(ctx.serverId, {
            lastError: data.error || 'Error autorizando con OAuth MCP.',
          });
        }
        return;
      }

      if (data.type === 'MCP_OAUTH_SUCCESS') {
        const ctx = pendingOAuthContextRef.current;
        pendingOAuthContextRef.current = null;
        setDraftOAuthChallenge(null);
        if (ctx?.kind === 'saved') {
          const matched = savedServers.find((s) => s.id === ctx.serverId);
          if (matched) {
            void checkSavedServerStatus(matched);
          }
        } else {
          void handleTestConnection();
        }
      }
    };
    window.addEventListener('message', onOAuthMessage);
    return () => window.removeEventListener('message', onOAuthMessage);
  }, [checkSavedServerStatus, handleTestConnection, onUpdateServer, savedServers]);

  const handleStartOAuthPopup = async (opts: {
    key: string;
    serverUrl: string;
    resourceMetadataUrl?: string;
    inheritProxy: boolean;
    savedServerId?: string;
  }) => {
    if (onRequireAuth && !onRequireAuth('autorizar OAuth en este servidor MCP')) {
      return;
    }
    setStartingOAuthKey(opts.key);
    try {
      const res = await startMcpOAuth({
        serverUrl: opts.serverUrl,
        resourceMetadataUrl: opts.resourceMetadataUrl,
        ...buildProxyPayload(opts.inheritProxy),
      });
      if (!res.ok || !res.authUrl) {
        throw new Error(res.error || 'No se pudo iniciar el flujo OAuth MCP.');
      }
      pendingOAuthContextRef.current = opts.savedServerId
        ? { kind: 'saved', serverId: opts.savedServerId }
        : { kind: 'draft' };

      const popup = window.open(res.authUrl, 'mcp_oauth_popup', 'width=620,height=740');
      if (!popup) {
        throw new Error('El navegador bloqueó la ventana emergente de OAuth. Permite popups para continuar.');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error iniciando OAuth MCP.';
      if (opts.savedServerId) {
        onUpdateServer(opts.savedServerId, { lastError: msg });
      } else {
        setValidationError(msg);
      }
    } finally {
      setStartingOAuthKey(null);
    }
  };

  const handleCommandOrUrlChange = (rawVal: string) => {
    const parsed = parseMcpCliCommand(rawVal);
    if (parsed) {
      setServerName(parsed.name);
      setServerType(parsed.transport);
      setCommandOrUrl(parsed.serverUrl);
      setAuthMode(parsed.authMode);
      setSecretEnvVar(parsed.secretEnvVar);
      setValidationError(null);
      setDraftOAuthChallenge(null);
      setCliImportNotice(
        `Comando CLI importado: "${parsed.name}" (${parsed.transport}) → ${parsed.serverUrl}`,
      );
      return;
    }
    setCliImportNotice(null);
    setCommandOrUrl(rawVal);
    setValidationError(null);
    setDraftOAuthChallenge(null);
  };

  const handleSaveValidatedServer = (e: React.FormEvent) => {
    e.preventDefault();
    if (onRequireAuth && !onRequireAuth('guardar este servidor MCP en tu cuenta privada')) {
      return;
    }
    if (!canSaveServer || !validationResult?.ok) return;

    const now = Date.now();
    const profile = createMcpServerProfile({
      name: trimmedName,
      serverUrl: commandOrUrl.trim(),
      command: serverType === 'stdio' ? commandOrUrl.trim() : undefined,
      transport: serverType,
      authMode: serverType === 'stdio' ? 'none' : authMode,
      secretEnvVar,
      useCorporateProxy: serverType === 'stdio' ? false : useCorporateProxy,
      validatedAt: now,
      lastCheckedAt: now,
      lastStatus: 'active',
      lastLatencyMs: validationResult.latencyMs,
      lastServerInfo: validationResult.serverInfo?.name || TRANSPORT_LABELS[serverType],
      lastToolsCount: validationResult.tools.length,
      lastTools: toToolsSummary(validationResult.tools),
    });

    autoCheckedIdsRef.current.add(profile.id);
    setCachedMcpConnection(profile.id, validationResult);
    setCachedMcpOAuthChallenge(profile.id, null);
    setLiveConnections((prev) => ({ ...prev, [profile.id]: validationResult }));
    setExpandedToolsIds((prev) => ({ ...prev, [profile.id]: true }));
    onSaveServer(profile);

    setSaveSuccessNotice(
      `Servidor "${profile.name}" registrado en estado Activo con ${validationResult.tools.length} herramienta(s).`,
    );
    setServerName('');
    setCommandOrUrl('');
    setValidationResult(null);
    setValidationFingerprint('');
    setValidationError(null);
    window.setTimeout(() => setSaveSuccessNotice(null), 4000);
  };

  const handleApplyPreset = (presetId: string) => {
    const preset = MCP_SERVER_CATALOG.find((p) => p.id === presetId);
    if (!preset) return;
    setServerName(preset.name);
    setServerType(preset.transport);
    setCommandOrUrl(preset.serverUrl);
    setAuthMode(preset.authMode);
    setSecretEnvVar(preset.secretEnvVar);
    setValidationResult(null);
    setValidationFingerprint('');
    setValidationError(null);
    setSaveSuccessNotice(null);
  };

  const handleOpenInExecutor = async (
    srv: McpServerProfile,
    preselectedToolName?: string,
  ) => {
    if (onRequireAuth && !onRequireAuth(`abrir y ejecutar herramientas de ${srv.name}`)) {
      return;
    }
    let conn = liveConnections[srv.id];
    if (!conn || !conn.ok) {
      const checked = await checkSavedServerStatus(srv);
      if (checked?.ok) conn = checked;
    }
    const matchedTool =
      preselectedToolName && conn?.tools
        ? conn.tools.find((t) => t.name === preselectedToolName)
        : undefined;
    onUseServerInExplorer(srv, conn, matchedTool);
  };

  const activeCount = savedServers.filter((s) => s.lastStatus === 'active').length;
  const inactiveCount = savedServers.filter((s) => s.lastStatus === 'inactive').length;
  const activeLatencies = savedServers
    .filter((s) => s.lastStatus === 'active' && typeof s.lastLatencyMs === 'number')
    .map((s) => s.lastLatencyMs as number);
  const avgLatencyMs =
    activeLatencies.length > 0
      ? Math.round(activeLatencies.reduce((acc, v) => acc + v, 0) / activeLatencies.length)
      : null;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
      {/* Multi-Server Simultaneous Auto-Configuration Bar */}
      <div className="pi-neon-subtle rounded-xl p-4 lg:col-span-12 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Layers className="h-4 w-4 text-cyan-500 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                Autoconfiguración Simultánea de Múltiples Servidores MCP & Invocación @MCP en Chat
              </h3>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                Conecta y valida varios conectores en paralelo, mide su latencia en tiempo real y llámalos en chat escribiendo <code className="font-mono text-cyan-600 dark:text-cyan-300">@NombreMCP</code> (ej. <code className="font-mono">@Frameo</code>, <code className="font-mono">@Manto</code>).
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setMultiConfigOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
          >
            <Zap className="h-3.5 w-3.5" />
            <span>{multiConfigOpen ? 'Ocultar lote MCP' : 'Autoconfigurar múltiples MCP'}</span>
          </button>
        </div>

        {multiConfigOpen && (
          <div className="border-t border-slate-200/80 pt-3 space-y-3 dark:border-slate-800">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-6 space-y-2">
                <span className="block text-[11px] font-medium text-slate-700 dark:text-slate-300">
                  1. Selecciona conectores del catálogo para probar y registrar a la vez:
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-48 overflow-y-auto pr-1">
                  {MCP_SERVER_CATALOG.filter((c) => c.id !== 'custom-mcp').map((preset) => {
                    const checked = selectedBatchPresetIds.includes(preset.id);
                    return (
                      <label
                        key={preset.id}
                        className={`flex items-start gap-2 rounded-lg border px-2.5 py-2 text-[11px] cursor-pointer transition-colors ${
                          checked
                            ? 'border-blue-500/60 bg-blue-50/70 text-slate-900 dark:border-cyan-400/50 dark:bg-cyan-950/30 dark:text-white'
                            : 'border-slate-200 bg-white/70 text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            setSelectedBatchPresetIds((prev) =>
                              e.target.checked
                                ? [...prev, preset.id]
                                : prev.filter((id) => id !== preset.id),
                            );
                          }}
                          className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                        />
                        <span className="min-w-0">
                          <span className="block font-semibold truncate">{preset.name}</span>
                          <span className="block font-mono text-[10px] text-slate-500 dark:text-slate-400 truncate">
                            {preset.transport} · {preset.serverUrl}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="lg:col-span-6 space-y-2">
                <label className="block space-y-1">
                  <span className="block text-[11px] font-medium text-slate-700 dark:text-slate-300">
                    2. O pega múltiples URLs / comandos CLI (1 por línea):
                  </span>
                  <textarea
                    rows={5}
                    value={batchLinesInput}
                    onChange={(e) => setBatchLinesInput(e.target.value)}
                    placeholder={[
                      'gemini mcp add --transport http frameo https://mcp.frameo.ai/mcp',
                      'Manto | https://mcp.manto.ai/mcp',
                      'http://127.0.0.1:8000/mcp',
                      'gflow mcp run',
                    ].join('\n')}
                    className="w-full rounded-lg border border-slate-200 bg-white p-2.5 font-mono text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                  />
                </label>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">
                    Soporta <code className="font-mono">gemini/claude mcp add</code>, <code className="font-mono">Nombre | URL</code> o stdio.
                  </span>
                  <button
                    type="button"
                    disabled={batchAutoRunning}
                    onClick={() => void handleRunBatchAutoConfig()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-cyan-600 dark:hover:bg-cyan-500"
                  >
                    {batchAutoRunning ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Validando en paralelo...</span>
                      </>
                    ) : (
                      <>
                        <Zap className="h-3.5 w-3.5" />
                        <span>Autoconfigurar y validar todos</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>

            {batchAutoResults.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-1">
                {batchAutoResults.map((r, idx) => (
                  <div
                    key={`${r.target}-${idx}`}
                    className={`rounded-lg border px-3 py-2 text-[11px] space-y-0.5 ${
                      r.ok
                        ? 'border-emerald-300/70 bg-emerald-50/70 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200'
                        : 'border-amber-300/70 bg-amber-50/70 text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold truncate">{r.name}</span>
                      {typeof r.latencyMs === 'number' && (
                        <span className="font-mono text-[10px] tabular-nums shrink-0">
                          {r.latencyMs} ms
                        </span>
                      )}
                    </div>
                    <p className="text-[10px] opacity-90 line-clamp-2">{r.message}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Interactive Step-by-Step Guide for Google Flow MCP on Windows PC (.exe) */}
      <div className="pi-neon-subtle rounded-xl p-4 lg:col-span-12 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <BookOpen className="h-4 w-4 text-blue-600 dark:text-cyan-400 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                Guía paso a paso: Conectar Google Flow MCP (gflow-cli) en PiAgent PC (.exe)
              </h3>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                1. Instala <code className="font-mono">uv</code> y <code className="font-mono">gflow-cli</code> · 2. Inicia sesión en Chrome · 3. Rellena Stdio o HTTP local con 1 clic.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => autofillGoogleFlow('stdio')}
              className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
            >
              Rellenar Stdio (gflow mcp run)
            </button>
            <button
              type="button"
              onClick={() => autofillGoogleFlow('http')}
              className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
            >
              Rellenar HTTP local (gflow serve)
            </button>
            <button
              type="button"
              onClick={() => setShowGflowGuide((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              {showGflowGuide ? (
                <>
                  <ChevronUp className="h-3.5 w-3.5" />
                  <span>Ocultar pasos</span>
                </>
              ) : (
                <>
                  <ChevronDown className="h-3.5 w-3.5" />
                  <span>Ver guía completa</span>
                </>
              )}
            </button>
          </div>
        </div>

        {(showGflowGuide || isGoogleFlowDraft) && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 border-t border-slate-200/80 pt-3 text-[11px] leading-relaxed text-slate-700 dark:border-slate-800 dark:text-slate-300">
            <div className="rounded-lg border border-slate-200 bg-white/80 p-3 space-y-2 dark:border-slate-800 dark:bg-slate-950/70">
              <p className="font-semibold text-slate-900 dark:text-white">
                Paso 1 · Instalar uv y gflow-cli en PowerShell (Windows 10/11)
              </p>
              <div className="space-y-1.5">
                {[
                  {
                    id: 'uv',
                    label: '1A. Instalar gestor uv:',
                    cmd: 'powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"',
                  },
                  {
                    id: 'gflow',
                    label: '1B. Reabrir PowerShell e instalar gflow-cli:',
                    cmd: 'uv tool install --from git+https://github.com/ffroliva/gflow-cli gflow-cli',
                  },
                ].map((step) => (
                  <div key={step.id} className="space-y-1">
                    <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                      {step.label}
                    </span>
                    <div className="flex items-center gap-1.5 rounded border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[10px] dark:border-slate-800 dark:bg-slate-900">
                      <span className="min-w-0 flex-1 truncate">{step.cmd}</span>
                      <button
                        type="button"
                        onClick={() => copyGflowCommand(step.id, step.cmd)}
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-sans font-medium text-blue-600 hover:bg-blue-50 dark:text-cyan-400 dark:hover:bg-cyan-950/50 shrink-0"
                      >
                        {copiedGflowKey === step.id ? (
                          <>
                            <Check className="h-3 w-3 text-emerald-500" />
                            <span>Copiado</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            <span>Copiar</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white/80 p-3 space-y-2 dark:border-slate-800 dark:bg-slate-950/70">
              <p className="font-semibold text-slate-900 dark:text-white">
                Paso 2 · Iniciar sesión con Google Flow en Chrome
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                Google Flow no usa API key tradicional; autentica tu sesión de Google Labs desde Chrome en tu PC:
              </p>
              {[
                {
                  id: 'login',
                  label: '2A. Abrir Chrome e iniciar sesión:',
                  cmd: 'gflow auth login --browser chrome',
                },
                {
                  id: 'status',
                  label: '2B. Confirmar sesión activa:',
                  cmd: 'gflow auth status',
                },
              ].map((step) => (
                <div key={step.id} className="space-y-1">
                  <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                    {step.label}
                  </span>
                  <div className="flex items-center gap-1.5 rounded border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[10px] dark:border-slate-800 dark:bg-slate-900">
                    <span className="min-w-0 flex-1 truncate">{step.cmd}</span>
                    <button
                      type="button"
                      onClick={() => copyGflowCommand(step.id, step.cmd)}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-sans font-medium text-blue-600 hover:bg-blue-50 dark:text-cyan-400 dark:hover:bg-cyan-950/50 shrink-0"
                    >
                      {copiedGflowKey === step.id ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-500" />
                          <span>Copiado</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          <span>Copiar</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="rounded-lg border border-slate-200 bg-white/80 p-3 space-y-2 dark:border-slate-800 dark:bg-slate-950/70">
              <p className="font-semibold text-slate-900 dark:text-white">
                Paso 3 · Elegir modo de conexión en PiAgent PC (.exe)
              </p>
              <p>
                <strong>Opción A (Recomendada en .exe, sin puertos):</strong> Tipo <code className="font-mono">Stdio</code> y comando{' '}
                <code className="font-mono">gflow mcp run</code> (o <code className="font-mono">gflow mcp run --no-spend</code> para solo lectura).
              </p>
              <p>
                <strong>Opción B (Servicio HTTP local):</strong> Deja corriendo este comando en PowerShell y conecta{' '}
                <code className="font-mono">http://127.0.0.1:8000/mcp</code> como <code className="font-mono">Streamable HTTP</code>:
              </p>
              <div className="flex items-center gap-1.5 rounded border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[10px] dark:border-slate-800 dark:bg-slate-900">
                <span className="min-w-0 flex-1 truncate">gflow serve --host 127.0.0.1 --port 8000</span>
                <button
                  type="button"
                  onClick={() => copyGflowCommand('serve', 'gflow serve --host 127.0.0.1 --port 8000')}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-sans font-medium text-blue-600 hover:bg-blue-50 dark:text-cyan-400 dark:hover:bg-cyan-950/50 shrink-0"
                >
                  {copiedGflowKey === 'serve' ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-500" />
                      <span>Copiado</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      <span>Copiar</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white/80 p-3 space-y-2 dark:border-slate-800 dark:bg-slate-950/70">
              <p className="font-semibold text-slate-900 dark:text-white">
                Paso 4 · Probar, guardar y ejecutar en español
              </p>
              <ul className="space-y-1 list-disc list-inside text-[11px] text-slate-600 dark:text-slate-300">
                <li>Pulsa <strong>Probar conexión</strong> abajo para verificar que PiAgent lista todas las herramientas de Google Flow.</li>
                <li>Pulsa <strong>Guardar servidor MCP</strong> para guardarlo privado en tu cuenta (no aparece en otros usuarios).</li>
                <li>Pulsa <strong>Abrir en Estudio MCP</strong> para elegir el endpoint gráficamente, escribir lo que quieres generar y enviarlo sin editar JSON.</li>
              </ul>
            </div>
          </div>
        )}
      </div>

      {/* Left: Register Local Command or URL MCP Server */}
      <form
        onSubmit={handleSaveValidatedServer}
        className="pi-neon-card rounded-xl p-4 sm:p-5 min-w-0 lg:col-span-5 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
          <div className="space-y-1">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Registrar Servidor MCP
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              1. Elige plantilla o pega comando/URL · 2. Pulsa <strong>Probar conexión</strong> · 3. Pulsa <strong>Guardar servidor MCP</strong>.
            </p>
          </div>
        </div>

        {/* Quick Templates */}
        <div className="space-y-1.5">
          <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
            Plantillas locales y remotas
          </span>
          <div className="flex flex-wrap gap-1.5">
            {MCP_SERVER_CATALOG.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleApplyPreset(preset.id)}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                {preset.name}
              </button>
            ))}
          </div>
        </div>

        {/* Field 1 & 2: Nombre del Servidor + Tipo */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          <label className="block space-y-1 sm:col-span-7">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Nombre del Servidor <span className="text-rose-600">*</span>
            </span>
            <input
              type="text"
              required
              value={serverName}
              onChange={(e) => setServerName(e.target.value)}
              placeholder="Ej. ComfyUI Multimedia MCP"
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
            />
          </label>

          <label className="block space-y-1 sm:col-span-5">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Tipo
            </span>
            <select
              aria-label="Tipo de servidor MCP"
              value={serverType}
              onChange={(e) => {
                setServerType(e.target.value as McpTransportType);
                setValidationError(null);
              }}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
            >
              <option value="stdio">Stdio (Comando local)</option>
              <option value="sse">SSE (URL)</option>
              <option value="streamable-http">Streamable HTTP (URL)</option>
              <option value="auto">Auto (HTTP → SSE)</option>
            </select>
          </label>
        </div>

        {/* Field 3: Comando / URL */}
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="mcp-registry-command-url"
              className="text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Comando / URL <span className="text-rose-600">*</span>
            </label>
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              {serverType === 'stdio' ? 'gflow / uvx / npx / node / python3' : 'http://, https:// o builtin://frameo'}
            </span>
          </div>
          <input
            id="mcp-registry-command-url"
            type="text"
            required
            value={commandOrUrl}
            onChange={(e) => handleCommandOrUrlChange(e.target.value)}
            placeholder={
              serverType === 'stdio'
                ? 'gflow mcp run, uvx gflow-cli mcp run o npx -y ...'
                : serverType === 'sse'
                  ? 'http://127.0.0.1:8000/sse'
                  : 'http://127.0.0.1:8000/mcp, https://mcp.frameo.ai/mcp o pega gemini mcp add ...'
            }
            className={`w-full rounded-lg border bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:outline-none dark:bg-slate-900 dark:text-slate-100 ${
              commandOrUrl.trim() && !syntaxCheck.valid
                ? 'border-rose-500 focus:border-rose-600'
                : syntaxCheck.valid
                  ? 'border-emerald-500/70 focus:border-blue-600'
                  : 'border-slate-200 focus:border-blue-600 dark:border-slate-800'
            }`}
          />
          {cliImportNotice && (
            <p className="text-[11px] font-medium text-blue-700 dark:text-cyan-300">
              {cliImportNotice}
            </p>
          )}
          {commandOrUrl.trim() && !syntaxCheck.valid && (
            <p className="text-[11px] text-rose-600 dark:text-rose-400">
              {syntaxCheck.message}
            </p>
          )}
          {syntaxCheck.valid && syntaxCheck.hint && (
            <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
              {syntaxCheck.hint}
            </p>
          )}
        </div>

        {/* Auth & Secret Env Var (+ Proxy for network servers) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          {serverType !== 'stdio' && (
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                Autenticación HTTP
              </span>
              <select
                value={authMode}
                onChange={(e) => setAuthMode(e.target.value as MediaAuthMode)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
              >
                <option value="none">Sin Auth</option>
                <option value="bearer">Bearer</option>
                <option value="x-api-key">x-api-key</option>
                <option value="key">Key</option>
                <option value="token">Token</option>
              </select>
            </label>
          )}

          <label className={`block space-y-1 ${serverType === 'stdio' ? 'sm:col-span-2' : ''}`}>
            <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
              Secret en servidor (Settings &gt; Secrets)
            </span>
            <select
              value={secretEnvVar}
              onChange={(e) => setSecretEnvVar(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
            >
              {MEDIA_SECRET_SUGGESTIONS.map((envName) => (
                <option key={envName} value={envName}>
                  {envName === 'NONE' ? 'Sin variable secreta' : envName}
                </option>
              ))}
            </select>
          </label>
        </div>

        {serverType !== 'stdio' && (
          <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={useCorporateProxy}
              onChange={(e) => setUseCorporateProxy(e.target.checked)}
              className="h-3.5 w-3.5 accent-blue-600"
            />
            <span>
              Heredar proxy corporativo del Panel de Control
              {config.proxyEnabled && config.corporateProxyUrl
                ? ` (${config.corporateProxyUrl})`
                : ''}
            </span>
          </label>
        )}

        {isGoogleFlowDraft && (
          <div className="rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2.5 text-[11px] leading-relaxed text-slate-700 space-y-1 dark:border-blue-900/60 dark:bg-blue-950/30 dark:text-slate-200">
            <p className="font-semibold text-blue-900 dark:text-cyan-300">
              Guía de conexión · Google Flow MCP (ffroliva/gflow-cli)
            </p>
            <p>
              Flow no usa API Key tradicional: requiere sesión de Chrome iniciada con{' '}
              <code className="font-mono">uv tool install gflow-cli</code> y{' '}
              <code className="font-mono">gflow auth login --browser chrome</code>.
            </p>
            <p>
              Si ejecutas PiAgent en local (<code className="font-mono">npm run dev</code>), usa{' '}
              <code className="font-mono">gflow mcp run</code> (Stdio) o{' '}
              <code className="font-mono">http://127.0.0.1:8000/mcp</code>. Desde la nube, arranca{' '}
              <code className="font-mono">gflow serve --host 0.0.0.0 --port 8000</code> con{' '}
              <code className="font-mono">GFLOW_CLI_DAEMON_TOKEN</code>, expón <code className="font-mono">/mcp</code> vía túnel HTTPS y guarda el mismo token en Settings &gt; Secrets.
            </p>
          </div>
        )}

        {/* Validation Feedback Banner */}
        {validationError && (
          <div className="space-y-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
            <div className="flex items-start gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>Inactivo: {validationError}</span>
            </div>
            {draftOAuthChallenge && (
              <button
                type="button"
                disabled={startingOAuthKey === 'draft'}
                onClick={() =>
                  void handleStartOAuthPopup({
                    key: 'draft',
                    serverUrl: draftOAuthChallenge.serverUrl,
                    resourceMetadataUrl: draftOAuthChallenge.resourceMetadataUrl,
                    inheritProxy: useCorporateProxy,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                {startingOAuthKey === 'draft' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="h-3.5 w-3.5" />
                )}
                <span>Iniciar sesión OAuth MCP</span>
              </button>
            )}
          </div>
        )}

        {isValidatedForCurrentDraft && validationResult && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2.5 text-xs text-emerald-900 space-y-1.5 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
            <div className="flex items-center justify-between gap-2 font-semibold">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <span>Estado: Activo</span>
              </span>
              <span className="font-mono text-[11px] tabular-nums">
                {validationResult.transportUsed} · {validationResult.tools.length} herramienta(s) ·{' '}
                {validationResult.latencyMs} ms
              </span>
            </div>
            {validationResult.serverInfo?.name && (
              <p className="text-[11px] opacity-90">
                Servidor: <span className="font-mono">{validationResult.serverInfo.name}</span>
                {validationResult.serverInfo.version ? ` v${validationResult.serverInfo.version}` : ''}
              </p>
            )}
            {validationResult.tools.length > 0 && (
              <p className="text-[11px] opacity-90 truncate">
                Herramientas:{' '}
                <span className="font-mono">
                  {validationResult.tools
                    .slice(0, 5)
                    .map((t) => t.name)
                    .join(', ')}
                  {validationResult.tools.length > 5
                    ? ` (+${validationResult.tools.length - 5})`
                    : ''}
                </span>
              </p>
            )}
          </div>
        )}

        {isValidationStale && (
          <p className="text-[11px] text-amber-700 dark:text-amber-400">
            Modificaste la configuración. Vuelve a pulsar Probar conexión antes de guardar.
          </p>
        )}

        {saveSuccessNotice && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
            {saveSuccessNotice}
          </div>
        )}

        {/* Action Row: Test First -> Then Save */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
          <button
            type="button"
            disabled={!canTestConnection}
            onClick={() => void handleTestConnection()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-45 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            {testing ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Probando conexión...</span>
              </>
            ) : (
              <>
                <ShieldCheck className="h-3.5 w-3.5 text-blue-600 dark:text-cyan-400" />
                <span>Probar conexión</span>
              </>
            )}
          </button>

          <button
            type="submit"
            disabled={!canSaveServer}
            title={
              !isValidatedForCurrentDraft
                ? 'Prueba la conexión primero para validar este servidor MCP'
                : 'Guardar servidor MCP validado'
            }
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
          >
            <Save className="h-3.5 w-3.5" />
            <span>Guardar servidor MCP</span>
          </button>
        </div>
      </form>

      {/* Right: Registered MCP Servers with Live Active/Inactive Status & Real-Time Latency Monitor */}
      <div className="pi-neon-card rounded-xl p-4 sm:p-5 min-w-0 lg:col-span-7 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
          <div className="space-y-0.5 min-w-0">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Servidores MCP Registrados y Latencia en Tiempo Real
            </h3>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              <span>{savedServers.length} total</span>
              <span aria-hidden="true">·</span>
              <span className="text-emerald-700 dark:text-emerald-400">
                {activeCount} activo(s)
              </span>
              <span aria-hidden="true">·</span>
              <span className="text-rose-700 dark:text-rose-400">
                {inactiveCount} inactivo(s)
              </span>
              {avgLatencyMs !== null && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-cyan-700 dark:text-cyan-300">
                    Promedio {avgLatencyMs} ms
                  </span>
                </>
              )}
              {lastLiveCheckAt && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[10px]">
                    Último ping {new Date(lastLiveCheckAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                  </span>
                </>
              )}
            </div>
          </div>

          {savedServers.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                aria-pressed={liveMonitorEnabled}
                onClick={() => setLiveMonitorEnabled((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  liveMonitorEnabled
                    ? 'border-emerald-500/70 bg-emerald-50 text-emerald-800 dark:border-emerald-500/50 dark:bg-emerald-950/50 dark:text-emerald-300'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
                }`}
              >
                <Activity className={`h-3.5 w-3.5 ${liveMonitorEnabled ? 'animate-pulse text-emerald-500' : ''}`} />
                <span>{liveMonitorEnabled ? 'Monitor vivo: ON (8s)' : 'Monitor en vivo'}</span>
              </button>

              <button
                type="button"
                disabled={batchChecking}
                onClick={() => void handleCheckAllServers()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${batchChecking ? 'animate-spin' : ''}`} />
                <span>{batchChecking ? 'Midiendo...' : 'Medir latencia'}</span>
              </button>
            </div>
          )}
        </div>

        {savedServers.length === 0 ? (
          <div className="flex min-h-[260px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 p-6 text-center dark:border-slate-700 space-y-2">
            <Plug className="h-7 w-7 text-slate-400 dark:text-slate-500" />
            <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Aún no has registrado servidores MCP
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-sm">
              Usa el formulario o «Autoconfigurar múltiples MCP» arriba para validar varios servidores en paralelo y mencionarlos con @NombreMCP en el chat.
            </p>
          </div>
        ) : (
          <div className="space-y-3 max-h-[640px] overflow-y-auto pr-1">
            {savedServers.map((srv) => {
              const target = srv.command || srv.serverUrl;
              const isChecking = Boolean(checkingIds[srv.id]);
              const liveConn = liveConnections[srv.id];
              const mentionAlias = buildMcpMentionAlias(srv);
              const history = latencyHistory[srv.id] || (typeof srv.lastLatencyMs === 'number' ? [srv.lastLatencyMs] : []);
              const latestMs = typeof srv.lastLatencyMs === 'number' ? srv.lastLatencyMs : null;
              const latencyTierClass =
                latestMs === null
                  ? 'text-slate-500 dark:text-slate-400'
                  : latestMs < 300
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : latestMs < 1000
                      ? 'text-amber-700 dark:text-amber-300'
                      : 'text-rose-700 dark:text-rose-400';

              const sparkPoints =
                history.length >= 2
                  ? (() => {
                      const min = Math.min(...history);
                      const max = Math.max(...history);
                      const span = Math.max(20, max - min);
                      return history
                        .map((val, i) => {
                          const x = (i / (history.length - 1)) * 68 + 2;
                          const y = 16 - ((val - min) / span) * 12;
                          return `${x.toFixed(1)},${y.toFixed(1)}`;
                        })
                        .join(' ');
                    })()
                  : '';

              const toolsList: McpToolSummary[] = liveConn?.ok
                ? toToolsSummary(liveConn.tools)
                : srv.lastTools || [];
              const toolsCount =
                liveConn?.ok
                  ? liveConn.tools.length
                  : typeof srv.lastToolsCount === 'number'
                    ? srv.lastToolsCount
                    : toolsList.length;
              const isExpanded = Boolean(expandedToolsIds[srv.id]);
              const status = isChecking ? 'checking' : srv.lastStatus || 'unknown';
              const toolQuery = (toolFilterByServer[srv.id] || '').trim().toLowerCase();
              const visibleTools = toolQuery
                ? toolsList.filter(
                    (t) =>
                      t.name.toLowerCase().includes(toolQuery) ||
                      (t.description || '').toLowerCase().includes(toolQuery),
                  )
                : toolsList;

              return (
                <article
                  key={srv.id}
                  className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-2.5 dark:border-slate-800 dark:bg-slate-900"
                >
                  {/* Server Header: Name + Live Active/Inactive State + Sparkline */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <McpBrandBadge server={srv} size="sm" />
                        <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {srv.name}
                        </p>
                        <button
                          type="button"
                          title={`Copiar mención @${mentionAlias} para invocar en el chat`}
                          onClick={() => {
                            void copyTextSafe(`@${mentionAlias} `);
                            setCopiedAliasId(srv.id);
                            window.setTimeout(() => {
                              setCopiedAliasId((prev) => (prev === srv.id ? null : prev));
                            }, 1600);
                          }}
                          className="inline-flex items-center gap-0.5 rounded border border-cyan-500/40 bg-cyan-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-cyan-800 hover:bg-cyan-100 dark:bg-cyan-950/60 dark:text-cyan-300 dark:hover:bg-cyan-900/60"
                        >
                          <AtSign className="h-2.5 w-2.5" />
                          <span>{copiedAliasId === srv.id ? 'Copiado' : mentionAlias}</span>
                        </button>
                        {status === 'checking' ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            <span>Comprobando...</span>
                          </span>
                        ) : status === 'active' ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 className="h-3 w-3 shrink-0" />
                            <span>Activo</span>
                          </span>
                        ) : status === 'inactive' ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-700 dark:text-rose-400">
                            <WifiOff className="h-3 w-3 shrink-0" />
                            <span>Inactivo</span>
                          </span>
                        ) : (
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            Sin verificar
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        <span className="font-mono uppercase">{srv.transport}</span>
                        <span aria-hidden="true">·</span>
                        <span>{toolsCount} herramienta(s)</span>
                        {latestMs !== null && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className={`font-mono font-semibold ${latencyTierClass}`}>
                              {latestMs} ms
                              {latestMs < 300 ? ' (Rápido)' : latestMs < 1000 ? ' (Normal)' : ' (Lento)'}
                            </span>
                          </>
                        )}
                        {sparkPoints && (
                          <svg
                            width="72"
                            height="18"
                            viewBox="0 0 72 18"
                            aria-label="Historial de latencia en tiempo real"
                            className="shrink-0 text-cyan-500"
                          >
                            <polyline
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.6"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              points={sparkPoints}
                            />
                          </svg>
                        )}
                        {srv.lastServerInfo && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="truncate max-w-[160px]">{srv.lastServerInfo}</span>
                          </>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      aria-label={`Eliminar servidor ${srv.name}`}
                      onClick={() => onDeleteServer(srv.id)}
                      className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-rose-600 dark:hover:bg-slate-800 shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {/* Command / URL Line */}
                  <p
                    className="flex items-center gap-1.5 rounded bg-slate-50 px-2.5 py-1.5 font-mono text-[11px] text-slate-700 truncate dark:bg-slate-950 dark:text-slate-300"
                    title={target}
                  >
                    {srv.transport === 'stdio' ? (
                      <Terminal className="h-3 w-3 shrink-0 text-slate-400" />
                    ) : (
                      <Plug className="h-3 w-3 shrink-0 text-slate-400" />
                    )}
                    <span className="truncate">{target}</span>
                  </p>

                  {/* Inactive reason if failed */}
                  {status === 'inactive' && srv.lastError && (
                    <div className="space-y-2 rounded border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">
                      <p>{srv.lastError}</p>
                      {(serverOAuthChallenges[srv.id] || /oauth|401/i.test(srv.lastError)) &&
                        srv.transport !== 'stdio' && (
                          <button
                            type="button"
                            disabled={startingOAuthKey === srv.id}
                            onClick={() =>
                              void handleStartOAuthPopup({
                                key: srv.id,
                                serverUrl: serverOAuthChallenges[srv.id]?.serverUrl || target,
                                resourceMetadataUrl:
                                  serverOAuthChallenges[srv.id]?.resourceMetadataUrl,
                                inheritProxy: srv.useCorporateProxy !== false,
                                savedServerId: srv.id,
                              })
                            }
                            className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
                          >
                            {startingOAuthKey === srv.id ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <ShieldCheck className="h-3 w-3" />
                            )}
                            <span>Iniciar sesión OAuth MCP</span>
                          </button>
                        )}
                    </div>
                  )}

                  {/* Action Toolbar */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isChecking}
                        onClick={() => {
                          if (
                            onRequireAuth &&
                            !onRequireAuth(`comprobar el estado de ${srv.name}`)
                          ) {
                            return;
                          }
                          void checkSavedServerStatus(srv);
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        <RefreshCw className={`h-3 w-3 ${isChecking ? 'animate-spin' : ''}`} />
                        <span>{isChecking ? 'Comprobando...' : 'Comprobar estado'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setExpandedToolsIds((prev) => ({
                            ...prev,
                            [srv.id]: !prev[srv.id],
                          }))
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        <Wrench className="h-3 w-3" />
                        <span>Herramientas ({toolsCount})</span>
                        {isExpanded ? (
                          <ChevronUp className="h-3 w-3" />
                        ) : (
                          <ChevronDown className="h-3 w-3" />
                        )}
                      </button>
                    </div>

                    <button
                      type="button"
                      disabled={isChecking}
                      onClick={() => void handleOpenInExecutor(srv)}
                      className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1 text-[11px] font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap"
                    >
                      <Play className="h-3 w-3" />
                      <span>Abrir en Estudio MCP</span>
                    </button>
                  </div>

                  {/* Exposed Tools List Per Connected MCP Server */}
                  {isExpanded && (
                    <div className="border-t border-slate-200/80 pt-2.5 space-y-2 dark:border-slate-800">
                      {toolsList.length === 0 ? (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {status === 'active'
                            ? 'El servidor está activo pero no expuso herramientas públicas en tools/list.'
                            : 'Pulsa "Comprobar estado" para conectar y listar las herramientas expuestas por este servidor.'}
                        </p>
                      ) : (
                        <>
                          {toolsList.length > 5 && (
                            <input
                              type="search"
                              value={toolFilterByServer[srv.id] || ''}
                              onChange={(e) =>
                                setToolFilterByServer((prev) => ({
                                  ...prev,
                                  [srv.id]: e.target.value,
                                }))
                              }
                              placeholder={`Filtrar ${toolsList.length} herramientas de ${srv.name}...`}
                              className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] text-slate-900 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                            />
                          )}
                          <ul className="divide-y divide-slate-100 rounded-md border border-slate-200/80 bg-slate-50/60 dark:divide-slate-800/80 dark:border-slate-800 dark:bg-slate-950/60 max-h-56 overflow-y-auto">
                            {visibleTools.map((tool) => (
                              <li
                                key={tool.name}
                                className="flex items-start justify-between gap-2 px-2.5 py-2"
                              >
                                <div className="min-w-0 space-y-0.5">
                                  <div className="flex items-center gap-2 text-[11px]">
                                    <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 truncate">
                                      {tool.name}
                                    </span>
                                    {typeof tool.paramCount === 'number' && (
                                      <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                                        {tool.paramCount} parámetros
                                      </span>
                                    )}
                                  </div>
                                  {tool.description && (
                                    <p className="text-[11px] text-slate-600 dark:text-slate-400 line-clamp-2">
                                      {trDesc(tool.description)}
                                    </p>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => void handleOpenInExecutor(srv, tool.name)}
                                  className="rounded border border-slate-200 bg-white px-2 py-1 text-[10px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                                >
                                  Ejecutar
                                </button>
                              </li>
                            ))}
                          </ul>
                        </>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

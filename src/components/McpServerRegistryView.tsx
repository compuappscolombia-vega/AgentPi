import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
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
  onUpdateServer: (id: string, patch: Partial<McpServerProfile>) => void;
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
  onUpdateServer,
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
  const [liveConnections, setLiveConnections] = useState<Record<string, McpConnectResult>>({});
  const [expandedToolsIds, setExpandedToolsIds] = useState<Record<string, boolean>>({});
  const [toolFilterByServer, setToolFilterByServer] = useState<Record<string, string>>({});
  const [cliImportNotice, setCliImportNotice] = useState<string | null>(null);
  const [draftOAuthChallenge, setDraftOAuthChallenge] = useState<{
    serverUrl: string;
    resourceMetadataUrl?: string;
  } | null>(null);
  const [serverOAuthChallenges, setServerOAuthChallenges] = useState<
    Record<string, { serverUrl: string; resourceMetadataUrl?: string }>
  >({});
  const [startingOAuthKey, setStartingOAuthKey] = useState<string | null>(null);
  const [mcpToolTranslations, setMcpToolTranslations] = useState<Record<string, string>>({});
  const [showGflowGuide, setShowGflowGuide] = useState(false);
  const [copiedGflowKey, setCopiedGflowKey] = useState<string | null>(null);
  const pendingOAuthContextRef = useRef<{ kind: 'draft' } | { kind: 'saved'; serverId: string } | null>(
    null,
  );
  const autoCheckedIdsRef = useRef<Set<string>>(new Set());

  const copyGflowCommand = (key: string, cmd: string) => {
    void navigator.clipboard?.writeText(cmd);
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

  const checkSavedServerStatus = useCallback(
    async (srv: McpServerProfile): Promise<McpConnectResult | null> => {
      setCheckingIds((prev) => ({ ...prev, [srv.id]: true }));
      try {
        const target = (srv.command || srv.serverUrl).trim();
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
        if (res.ok) {
          setServerOAuthChallenges((prev) => {
            if (!prev[srv.id]) return prev;
            const copy = { ...prev };
            delete copy[srv.id];
            return copy;
          });
          setLiveConnections((prev) => ({ ...prev, [srv.id]: res }));
          setExpandedToolsIds((prev) => ({ ...prev, [srv.id]: true }));
          onUpdateServer(srv.id, {
            lastStatus: 'active',
            lastCheckedAt: now,
            validatedAt: now,
            lastLatencyMs: res.latencyMs,
            lastError: '',
            lastServerInfo: res.serverInfo?.name || srv.lastServerInfo || '',
            lastToolsCount: res.tools.length,
            lastTools: toToolsSummary(res.tools),
          });
          return res;
        }

        if (res.requiresOAuth) {
          setServerOAuthChallenges((prev) => ({
            ...prev,
            [srv.id]: {
              serverUrl: res.serverUrl || target,
              resourceMetadataUrl: res.resourceMetadataUrl,
            },
          }));
        }

        onUpdateServer(srv.id, {
          lastStatus: 'inactive',
          lastCheckedAt: now,
          lastLatencyMs: res.latencyMs,
          lastError: res.error || 'El servidor MCP no respondió al handshake.',
        });
        return res;
      } catch (err) {
        onUpdateServer(srv.id, {
          lastStatus: 'inactive',
          lastCheckedAt: Date.now(),
          lastError:
            err instanceof Error ? err.message : 'Error de red validando el servidor MCP.',
        });
        return null;
      } finally {
        setCheckingIds((prev) => ({ ...prev, [srv.id]: false }));
      }
    },
    [buildProxyPayload, onUpdateServer],
  );

  // Auto-check registered servers once per mount if authenticated & not checked yet
  useEffect(() => {
    if (isAuthenticated === false) return;
    const unchecked = savedServers.filter(
      (srv) => !autoCheckedIdsRef.current.has(srv.id) && !srv.lastCheckedAt,
    );
    if (unchecked.length === 0) return;
    for (const srv of unchecked) {
      autoCheckedIdsRef.current.add(srv.id);
      void checkSavedServerStatus(srv);
    }
  }, [checkSavedServerStatus, isAuthenticated, savedServers]);

  const handleCheckAllServers = async () => {
    if (onRequireAuth && !onRequireAuth('validar el estado de tus servidores MCP')) {
      return;
    }
    if (savedServers.length === 0 || batchChecking) return;
    setBatchChecking(true);
    try {
      await Promise.allSettled(savedServers.map((srv) => checkSavedServerStatus(srv)));
    } finally {
      setBatchChecking(false);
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

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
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
                <li>Pulsa <strong>Abrir en Ejecutor</strong> para usar formularios en español y copiar o descargar cualquier salida en <code className="font-mono">.json</code>.</li>
              </ul>
            </div>
          </div>
        )}
      </div>

      {/* Left: Register Local Command or URL MCP Server */}
      <form
        onSubmit={handleSaveValidatedServer}
        className="pi-neon-card rounded-xl p-5 lg:col-span-5 space-y-4"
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

      {/* Right: Registered MCP Servers with Live Active/Inactive Status & Exposed Tools */}
      <div className="pi-neon-card rounded-xl p-5 lg:col-span-7 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
          <div className="space-y-0.5">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Servidores MCP Registrados y Herramientas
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
            </div>
          </div>

          {savedServers.length > 0 && (
            <button
              type="button"
              disabled={batchChecking}
              onClick={() => void handleCheckAllServers()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${batchChecking ? 'animate-spin' : ''}`} />
              <span>{batchChecking ? 'Validando...' : 'Validar estado (todos)'}</span>
            </button>
          )}
        </div>

        {savedServers.length === 0 ? (
          <div className="flex min-h-[260px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 p-6 text-center dark:border-slate-700 space-y-2">
            <Plug className="h-7 w-7 text-slate-400 dark:text-slate-500" />
            <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Aún no has registrado servidores MCP
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-sm">
              Registra un comando local (Stdio) o URL (SSE / Streamable HTTP), verifica su estado y explora aquí todas las herramientas que expone cada servidor.
            </p>
          </div>
        ) : (
          <div className="space-y-3 max-h-[640px] overflow-y-auto pr-1">
            {savedServers.map((srv) => {
              const target = srv.command || srv.serverUrl;
              const isChecking = Boolean(checkingIds[srv.id]);
              const liveConn = liveConnections[srv.id];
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
                  {/* Server Header: Name + Live Active/Inactive State */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {srv.name}
                        </p>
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

                      <div className="flex flex-wrap items-center gap-x-1.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        <span className="font-mono uppercase">{srv.transport}</span>
                        <span aria-hidden="true">·</span>
                        <span>{toolsCount} herramienta(s)</span>
                        {typeof srv.lastLatencyMs === 'number' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">{srv.lastLatencyMs} ms</span>
                          </>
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
                      <span>Abrir ejecutor</span>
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

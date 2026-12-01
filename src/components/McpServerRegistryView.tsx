import { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Play,
  Plug,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Terminal,
  Trash2,
} from 'lucide-react';
import {
  MCP_SERVER_CATALOG,
  connectMcpServer,
  createMcpServerProfile,
  validateMcpInputClient,
  type McpConnectResult,
} from '../lib/mcpClient';
import { MEDIA_SECRET_SUGGESTIONS } from '../lib/mediaStudioEngine';
import type {
  McpServerProfile,
  McpTransportType,
  MediaAuthMode,
  PiControlConfig,
} from '../types/pi';

interface McpServerRegistryViewProps {
  config: PiControlConfig;
  savedServers: McpServerProfile[];
  onSaveServer: (profile: McpServerProfile) => void;
  onDeleteServer: (id: string) => void;
  onUseServerInExplorer: (
    profile: McpServerProfile,
    preconnectedResult?: McpConnectResult,
  ) => void;
}

const TRANSPORT_LABELS: Record<McpTransportType, string> = {
  stdio: 'Stdio (Comando local)',
  sse: 'SSE (Server-Sent Events)',
  'streamable-http': 'Streamable HTTP',
  auto: 'Auto (HTTP → SSE)',
};

export function McpServerRegistryView({
  config,
  savedServers,
  onSaveServer,
  onDeleteServer,
  onUseServerInExplorer,
}: McpServerRegistryViewProps) {
  const [serverName, setServerName] = useState('');
  const [serverType, setServerType] = useState<McpTransportType>('sse');
  const [commandOrUrl, setCommandOrUrl] = useState('');
  const [authMode, setAuthMode] = useState<MediaAuthMode>('none');
  const [secretEnvVar, setSecretEnvVar] = useState('NONE');
  const [useCorporateProxy, setUseCorporateProxy] = useState(true);

  const [testing, setTesting] = useState(false);
  const [validationResult, setValidationResult] = useState<McpConnectResult | null>(null);
  const [validationFingerprint, setValidationFingerprint] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [saveSuccessNotice, setSaveSuccessNotice] = useState<string | null>(null);

  const [revalidatingId, setRevalidatingId] = useState<string | null>(null);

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
  const canTestConnection = Boolean(syntaxCheck.valid && !testing);
  const canSaveServer = Boolean(
    trimmedName.length > 0 && syntaxCheck.valid && isValidatedForCurrentDraft,
  );

  const buildProxyPayload = (inheritProxy: boolean) => ({
    proxyEnabled: inheritProxy ? Boolean(config.proxyEnabled) : false,
    proxyUrl:
      inheritProxy && config.proxyEnabled
        ? (config.corporateProxyUrl || '').trim() || undefined
        : undefined,
    customHeaderName: inheritProxy ? config.webserviceHeaderName : undefined,
    customHeaderValue: inheritProxy ? config.webserviceHeaderValue : undefined,
    customHeaders: inheritProxy ? config.proxyAuthHeaders : undefined,
  });

  const handleTestConnection = async () => {
    if (!canTestConnection) return;
    setTesting(true);
    setValidationError(null);
    setSaveSuccessNotice(null);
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
  };

  const handleSaveValidatedServer = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSaveServer || !validationResult?.ok) return;

    const profile = createMcpServerProfile({
      name: trimmedName,
      serverUrl: commandOrUrl.trim(),
      command: serverType === 'stdio' ? commandOrUrl.trim() : undefined,
      transport: serverType,
      authMode: serverType === 'stdio' ? 'none' : authMode,
      secretEnvVar,
      useCorporateProxy: serverType === 'stdio' ? false : useCorporateProxy,
      validatedAt: Date.now(),
      lastServerInfo: validationResult.serverInfo?.name || TRANSPORT_LABELS[serverType],
      lastToolsCount: validationResult.tools.length,
    });

    onSaveServer(profile);
    setSaveSuccessNotice(`Servidor "${profile.name}" validado y guardado.`);
    setServerName('');
    setCommandOrUrl('');
    setValidationResult(null);
    setValidationFingerprint('');
    setValidationError(null);
    window.setTimeout(() => setSaveSuccessNotice(null), 3500);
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

  const handleConnectSaved = async (srv: McpServerProfile) => {
    setRevalidatingId(srv.id);
    try {
      const target = (srv.command || srv.serverUrl).trim();
      const res = await connectMcpServer({
        serverUrl: target,
        ...(srv.transport === 'stdio' ? { command: target } : {}),
        transport: srv.transport,
        authMode: srv.authMode || 'none',
        secretEnvVar: srv.secretEnvVar || 'NONE',
        ...(srv.transport === 'stdio'
          ? { proxyEnabled: false }
          : buildProxyPayload(srv.useCorporateProxy !== false)),
      });
      if (res.ok) {
        onUseServerInExplorer(srv, res);
      } else {
        onUseServerInExplorer(srv);
      }
    } catch {
      onUseServerInExplorer(srv);
    } finally {
      setRevalidatingId(null);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
      {/* Left: Registration Form with Live Validator Before Saving */}
      <form
        onSubmit={handleSaveValidatedServer}
        className="pi-neon-card rounded-xl p-5 lg:col-span-7 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
          <div className="space-y-1">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Registrar Nuevo Servidor MCP
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Define el nombre, tipo de transporte y comando o URL. La conexión se valida en vivo antes de guardar.
            </p>
          </div>
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
            {savedServers.length} guardado(s)
          </span>
        </div>

        {/* Quick Templates */}
        <div className="space-y-1.5">
          <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
            Plantillas de inicio rápido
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
              <option value="sse">SSE (Server-Sent Events)</option>
              <option value="streamable-http">Streamable HTTP</option>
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
              {serverType === 'stdio' ? 'npx / node / uvx / python3' : 'http:// o https://'}
            </span>
          </div>
          <input
            id="mcp-registry-command-url"
            type="text"
            required
            value={commandOrUrl}
            onChange={(e) => {
              setCommandOrUrl(e.target.value);
              setValidationError(null);
            }}
            placeholder={
              serverType === 'stdio'
                ? 'npx -y @modelcontextprotocol/server-everything'
                : serverType === 'sse'
                  ? 'http://127.0.0.1:3001/sse'
                  : 'https://huggingface.co/mcp'
            }
            className={`w-full rounded-lg border bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:outline-none dark:bg-slate-900 dark:text-slate-100 ${
              commandOrUrl.trim() && !syntaxCheck.valid
                ? 'border-rose-500 focus:border-rose-600'
                : syntaxCheck.valid
                  ? 'border-emerald-500/70 focus:border-blue-600'
                  : 'border-slate-200 focus:border-blue-600 dark:border-slate-800'
            }`}
          />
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
              Heredar proxy corporativo y cabeceras del Panel de Control
              {config.proxyEnabled && config.corporateProxyUrl
                ? ` (${config.corporateProxyUrl})`
                : ''}
            </span>
          </label>
        )}

        {/* Validation Feedback Banner */}
        {validationError && (
          <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{validationError}</span>
          </div>
        )}

        {isValidatedForCurrentDraft && validationResult && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2.5 text-xs text-emerald-900 space-y-1 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
            <div className="flex items-center justify-between gap-2 font-semibold">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <span>Conexión validada</span>
              </span>
              <span className="font-mono text-[11px] tabular-nums">
                {validationResult.transportUsed} · {validationResult.tools.length} tool(s) ·{' '}
                {validationResult.latencyMs} ms
              </span>
            </div>
            {validationResult.serverInfo?.name && (
              <p className="text-[11px] opacity-90">
                Servidor: <span className="font-mono">{validationResult.serverInfo.name}</span>
                {validationResult.serverInfo.version ? ` v${validationResult.serverInfo.version}` : ''}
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

      {/* Right: Registered MCP Servers Directory */}
      <div className="pi-neon-card rounded-xl p-5 lg:col-span-5 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
          <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Servidores MCP Registrados
          </h3>
          <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {savedServers.length}
          </span>
        </div>

        {savedServers.length === 0 ? (
          <div className="flex min-h-[240px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 p-6 text-center dark:border-slate-700 space-y-2">
            <Plug className="h-7 w-7 text-slate-400 dark:text-slate-500" />
            <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Aún no has registrado servidores MCP
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-xs">
              Completa el formulario de la izquierda, prueba la conexión en vivo y guarda tu servidor Stdio, SSE o Streamable HTTP.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5 max-h-[520px] overflow-y-auto pr-1">
            {savedServers.map((srv) => {
              const target = srv.command || srv.serverUrl;
              const isBusy = revalidatingId === srv.id;
              return (
                <div
                  key={srv.id}
                  className="rounded-lg border border-slate-200 bg-white p-3 space-y-2 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {srv.name}
                      </p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="font-mono uppercase">{srv.transport}</span>
                        {typeof srv.lastToolsCount === 'number' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">{srv.lastToolsCount} tools</span>
                          </>
                        )}
                        {srv.validatedAt && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-emerald-700 dark:text-emerald-400">
                              Validado
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      aria-label={`Eliminar servidor ${srv.name}`}
                      onClick={() => onDeleteServer(srv.id)}
                      className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-rose-600 dark:hover:bg-slate-800"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <p
                    className="flex items-center gap-1.5 rounded bg-slate-50 px-2 py-1 font-mono text-[11px] text-slate-700 truncate dark:bg-slate-950 dark:text-slate-300"
                    title={target}
                  >
                    {srv.transport === 'stdio' ? (
                      <Terminal className="h-3 w-3 shrink-0 text-slate-400" />
                    ) : (
                      <Plug className="h-3 w-3 shrink-0 text-slate-400" />
                    )}
                    <span className="truncate">{target}</span>
                  </p>

                  <div className="flex items-center justify-end gap-2 pt-0.5">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleConnectSaved(srv)}
                      className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap"
                    >
                      {isBusy ? (
                        <RefreshCw className="h-3 w-3 animate-spin" />
                      ) : (
                        <Play className="h-3 w-3" />
                      )}
                      <span>{isBusy ? 'Conectando...' : 'Abrir y Ejecutar'}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="border-t border-slate-200 pt-3 text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
          <p>
            <Plus className="inline h-3 w-3 mr-1" />
            Los servidores validados quedan disponibles en la pestaña Explorar y Ejecutar y se sincronizan en tu perfil.
          </p>
        </div>
      </div>
    </div>
  );
}

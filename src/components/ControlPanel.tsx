import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Cpu,
  Eye,
  EyeOff,
  Globe,
  Network,
  RefreshCw,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  WifiOff,
  X,
} from 'lucide-react';
import {
  LOCAL_FREE_OLLAMA_PRESETS,
  WEBSERVICE_PLATFORM_PRESETS,
  normalizeOllamaUrl,
  probeOllamaHost,
  probeWebserviceHost,
  type OllamaModelInfo,
  type OllamaProbeResult,
  type WebserviceProbeResult,
} from '../lib/ollamaClient';
import { ROLE_THEMES, resolveRoleStyleId } from '../lib/roleTheme';
import { LatencyChart } from './LatencyChart';
import type {
  AgentRole,
  AiProvider,
  ChatMessage,
  MemoryItem,
  OllamaConnectionMode,
  PanelWidgetId,
  PiControlConfig,
  ReasoningMode,
  ResponseStyle,
  RoleVisualStyleId,
  VoiceLanguage,
  WebservicePlatform,
} from '../types/pi';

interface ControlPanelProps {
  config: PiControlConfig;
  activeRole: AgentRole;
  lastUsedMemories: MemoryItem[];
  sessionMessages?: ChatMessage[];
  isStreaming?: boolean;
  onUpdateConfig: (patch: Partial<PiControlConfig>) => void;
  onUpdateActiveRole: (patch: Partial<AgentRole>) => void;
  onCloseMobile?: () => void;
}

const WIDGET_LABELS: Record<PanelWidgetId, string> = {
  role: 'Rol y directivas',
  reasoning: 'Motor y latencia',
  memory: 'Memoria en contexto',
  voice: 'Voz e idioma',
  notes: 'Directivas fijas',
};

const VOICE_LANGUAGES: Array<{ code: VoiceLanguage; label: string }> = [
  { code: 'auto', label: 'Automático (Multilingüe)' },
  { code: 'es-ES', label: 'Español' },
  { code: 'en-US', label: 'English' },
  { code: 'fr-FR', label: 'Français' },
  { code: 'pt-BR', label: 'Português' },
  { code: 'de-DE', label: 'Deutsch' },
  { code: 'it-IT', label: 'Italiano' },
  { code: 'ja-JP', label: '日本語' },
];

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  const mb = bytes / (1024 * 1024);
  return `${Math.round(mb)} MB`;
}

export function ControlPanel({
  config,
  activeRole,
  lastUsedMemories,
  sessionMessages = [],
  isStreaming = false,
  onUpdateConfig,
  onUpdateActiveRole,
  onCloseMobile,
}: ControlPanelProps) {
  const [panelView, setPanelView] = useState<'controls' | 'ollama' | 'proxy'>('controls');
  const [customizing, setCustomizing] = useState(false);
  const [snippetTab, setSnippetTab] = useState<'curl' | 'js' | 'python'>('curl');
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const [ollamaModels, setOllamaModels] = useState<OllamaModelInfo[]>([]);
  const [ollamaChecking, setOllamaChecking] = useState(true);
  const [ollamaProbe, setOllamaProbe] = useState<OllamaProbeResult | null>(null);
  const [wsChecking, setWsChecking] = useState(false);
  const [wsProbe, setWsProbe] = useState<WebserviceProbeResult | null>(null);
  const [showPaidCloudModels, setShowPaidCloudModels] = useState(false);
  const [customModelDraft, setCustomModelDraft] = useState(
    () => config.ollamaModel || 'qwen3.5',
  );
  const probeAbortRef = useRef<AbortController | null>(null);
  const currentOllamaUrl = config.ollamaUrl || 'http://localhost:11434';
  const currentOllamaModel = config.ollamaModel || 'qwen3.5';
  const currentConnectionMode: OllamaConnectionMode =
    config.ollamaConnectionMode || 'auto';
  const currentProxyUrl = config.proxyEnabled ? (config.corporateProxyUrl || '') : '';
  const currentWsPlatform: WebservicePlatform = config.webservicePlatform || 'openai-compat';
  const currentWsUrl = config.webserviceUrl || 'http://localhost:1234/v1';
  const currentWsModel = config.webserviceModel || 'gpt-4o-mini';
  const currentOllamaModelRef = useRef(currentOllamaModel);
  currentOllamaModelRef.current = currentOllamaModel;

  useEffect(() => {
    setCustomModelDraft(currentOllamaModel);
  }, [currentOllamaModel]);

  const freeOllamaModels = ollamaModels.filter((m) => !m.isCloudPaid);
  const paidCloudModels = ollamaModels.filter((m) => m.isCloudPaid);
  const displayedOllamaModels = showPaidCloudModels
    ? ollamaModels
    : freeOllamaModels;

  const runOllamaProbe = useCallback(
    async (
      targetUrl: string,
      mode: OllamaConnectionMode = currentConnectionMode,
      proxyOverride?: string,
    ) => {
      probeAbortRef.current?.abort();
      const controller = new AbortController();
      probeAbortRef.current = controller;
      setOllamaChecking(true);

      const effectiveProxy =
        proxyOverride !== undefined ? proxyOverride : currentProxyUrl;

      const result = await probeOllamaHost(targetUrl, controller.signal, mode, {
        proxyUrl: effectiveProxy || undefined,
        customHeaderName: config.webserviceHeaderName,
        customHeaderValue: config.webserviceHeaderValue,
      });
      if (controller.signal.aborted) return;

      setOllamaProbe(result);
      setOllamaModels(result.models);
      const freeOnly = result.models.filter((m) => !m.isCloudPaid);
      if (result.ok && freeOnly.length > 0 && !currentOllamaModelRef.current) {
        onUpdateConfig({ ollamaModel: freeOnly[0].name });
      }
      setOllamaChecking(false);
    },
    [
      config.webserviceHeaderName,
      config.webserviceHeaderValue,
      currentConnectionMode,
      currentProxyUrl,
      onUpdateConfig,
    ],
  );

  const runWebserviceProbe = useCallback(
    async (
      targetUrl: string = currentWsUrl,
      platform: WebservicePlatform = currentWsPlatform,
    ) => {
      setWsChecking(true);
      const result = await probeWebserviceHost({
        baseUrl: targetUrl,
        platform,
        proxyUrl: currentProxyUrl || undefined,
        customHeaderName: config.webserviceHeaderName,
        customHeaderValue: config.webserviceHeaderValue,
      });
      setWsProbe(result);
      if (result.ok && result.models.length > 0 && !config.webserviceModel) {
        onUpdateConfig({ webserviceModel: result.models[0].name });
      }
      setWsChecking(false);
    },
    [
      config.webserviceHeaderName,
      config.webserviceHeaderValue,
      config.webserviceModel,
      currentProxyUrl,
      currentWsPlatform,
      currentWsUrl,
      onUpdateConfig,
    ],
  );

  // Real-time Ollama health & model detection every 10 seconds
  useEffect(() => {
    const initialTimer = window.setTimeout(() => {
      void runOllamaProbe(currentOllamaUrl, currentConnectionMode);
    }, 350);

    const intervalId = window.setInterval(() => {
      void runOllamaProbe(currentOllamaUrl, currentConnectionMode);
    }, 10_000);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalId);
      probeAbortRef.current?.abort();
    };
  }, [currentOllamaUrl, currentConnectionMode, runOllamaProbe]);

  const ollamaDotClass = ollamaChecking
    ? 'bg-orange-500 animate-pulse ring-2 ring-orange-500/25'
    : ollamaProbe?.ok
      ? 'bg-emerald-500 ring-2 ring-emerald-500/25'
      : 'bg-red-500 ring-2 ring-red-500/25';

  const ollamaDotTitle = ollamaChecking
    ? `Ollama (${currentOllamaUrl}): verificando conexión...`
    : ollamaProbe?.ok
      ? `Ollama conectado (${ollamaProbe.latencyMs} ms)`
      : `Ollama sin conexión (${ollamaProbe?.error || currentOllamaUrl})`;

  const moveWidget = (id: PanelWidgetId, dir: -1 | 1) => {
    const idx = config.widgetOrder.indexOf(id);
    if (idx < 0) return;
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= config.widgetOrder.length) return;
    const copy = [...config.widgetOrder];
    const [removed] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, removed);
    onUpdateConfig({ widgetOrder: copy });
  };

  const toggleWidgetVisibility = (id: PanelWidgetId) => {
    onUpdateConfig({
      visibleWidgets: {
        ...config.visibleWidgets,
        [id]: !config.visibleWidgets[id],
      },
    });
  };

  const renderWidget = (id: PanelWidgetId) => {
    if (!config.visibleWidgets[id]) return null;

    if (id === 'role') {
      return (
        <section key={id} className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Rol asignado en tiempo real
            </h3>
            <span className="text-[11px] text-slate-400 dark:text-slate-500">
              Editable
            </span>
          </div>

          <div className="space-y-2">
            <label className="block">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Nombre del rol
              </span>
              <input
                type="text"
                value={activeRole.title}
                onChange={(e) => onUpdateActiveRole({ title: e.target.value })}
                className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
              />
            </label>

            <label className="block">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Directivas del comportamiento
              </span>
              <textarea
                rows={3}
                value={activeRole.instructions}
                onChange={(e) => onUpdateActiveRole({ instructions: e.target.value })}
                className="mt-1 w-full resize-none rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs leading-relaxed text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
              />
            </label>

            <label className="block">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Estilo visual de interfaz
              </span>
              <select
                value={resolveRoleStyleId(activeRole)}
                onChange={(e) =>
                  onUpdateActiveRole({
                    visualStyle: e.target.value as RoleVisualStyleId,
                  })
                }
                className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
              >
                {(Object.keys(ROLE_THEMES) as RoleVisualStyleId[]).map((key) => (
                  <option key={key} value={key}>
                    {ROLE_THEMES[key].label}
                  </option>
                ))}
              </select>
            </label>

            <div>
              <span className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                Formato de salida
              </span>
              <div className="grid grid-cols-3 gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-950">
                {(
                  [
                    { id: 'concise', label: 'Conciso' },
                    { id: 'balanced', label: 'Equilibrado' },
                    { id: 'detailed', label: 'Detallado' },
                  ] as Array<{ id: ResponseStyle; label: string }>
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onUpdateConfig({ responseStyle: opt.id })}
                    className={`rounded px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                      config.responseStyle === opt.id
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>
      );
    }

    if (id === 'reasoning') {
      const provider: AiProvider = config.aiProvider || 'gemini';
      const ollamaUrl = config.ollamaUrl || 'http://localhost:11434';
      const ollamaModel = config.ollamaModel || 'llama3.2';

      return (
        <section key={id} className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Motor y latencia
            </h3>
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[130px]">
              {provider === 'ollama'
                ? ollamaModel
                : provider === 'webservice'
                  ? currentWsModel
                  : config.reasoningMode === 'fast'
                    ? 'Flash Lite'
                    : 'Hydrogen'}
            </span>
          </div>

          <LatencyChart messages={sessionMessages} isStreaming={isStreaming} />

          <div>
            <span className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
              Proveedor de inferencia
            </span>
            <div className="grid grid-cols-3 gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-950">
              {(
                [
                  { id: 'gemini', label: 'Gemini' },
                  { id: 'ollama', label: 'Ollama' },
                  { id: 'webservice', label: 'Webservice' },
                ] as Array<{ id: AiProvider; label: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onUpdateConfig({ aiProvider: opt.id })}
                  className={`rounded px-1.5 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                    provider === opt.id
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {provider === 'gemini' ? (
            <div className="space-y-2.5">
              <div className="grid grid-cols-3 gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-950">
                {(
                  [
                    { id: 'fast', label: 'Rápido' },
                    { id: 'balanced', label: 'Estándar' },
                    { id: 'deep', label: 'Profundo' },
                  ] as Array<{ id: ReasoningMode; label: string }>
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onUpdateConfig({ reasoningMode: opt.id })}
                    className={`rounded px-2 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                      config.reasoningMode === opt.id
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <p className="rounded-lg border border-slate-200/80 bg-slate-50/70 px-2.5 py-2 text-[11px] leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                <strong className="font-medium text-slate-800 dark:text-slate-200">Modo gratuito:</strong> requiere <code className="font-mono">GEMINI_API_KEY</code> en Settings &gt; Secrets o usar <strong className="font-medium">Ollama Local</strong> (descargando tu modelo). Con <strong className="font-medium">API de pago</strong> se amplía la cuota manteniendo toda la persistencia local de AgentPi.
              </p>
            </div>
          ) : provider === 'webservice' ? (
            <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-950/60">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-500 dark:text-slate-400">Plataforma</span>
                <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
                  {WEBSERVICE_PLATFORM_PRESETS.find((p) => p.id === currentWsPlatform)?.label ||
                    currentWsPlatform}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-slate-500 dark:text-slate-400 shrink-0">Endpoint</span>
                <span className="font-mono text-slate-700 dark:text-slate-300 truncate">
                  {currentWsUrl}
                </span>
              </div>
              {config.proxyEnabled && config.corporateProxyUrl && (
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-slate-500 dark:text-slate-400 shrink-0">Proxy</span>
                  <span className="font-mono text-emerald-700 dark:text-emerald-400 truncate">
                    {config.corporateProxyUrl}
                  </span>
                </div>
              )}
              <button
                type="button"
                onClick={() => setPanelView('proxy')}
                className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Configurar Proxy y Webservices →
              </button>
            </div>
          ) : (
            <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-950/60">
              <label className="block">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Endpoint local de Ollama (Gratis)
                </span>
                <input
                  type="url"
                  value={ollamaUrl}
                  onChange={(e) => onUpdateConfig({ ollamaUrl: e.target.value })}
                  onBlur={() =>
                    onUpdateConfig({ ollamaUrl: normalizeOllamaUrl(ollamaUrl) })
                  }
                  placeholder="http://localhost:11434"
                  className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                />
              </label>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Modelo local (Gratis)
                  </span>
                  <button
                    type="button"
                    onClick={() => void runOllamaProbe(ollamaUrl)}
                    disabled={ollamaChecking}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:text-blue-700 disabled:opacity-50 dark:text-cyan-400 dark:hover:text-cyan-300"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${ollamaChecking ? 'animate-spin' : ''}`}
                    />
                    <span>{ollamaChecking ? 'Consultando...' : 'Actualizar'}</span>
                  </button>
                </div>

                <select
                  aria-label="Seleccionar modelo local de Ollama"
                  value={ollamaModel}
                  onChange={(e) => onUpdateConfig({ ollamaModel: e.target.value })}
                  className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 font-mono text-[11px] text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                >
                  {freeOllamaModels.length > 0 && (
                    <optgroup label="Detectados localmente (Gratis)">
                      {freeOllamaModels.map((m) => (
                        <option key={`free-${m.name}`} value={m.name}>
                          {m.name}
                          {m.parameterSize ? ` (${m.parameterSize})` : ''}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup label="Modelos locales populares (Gratis)">
                    {!freeOllamaModels.some((m) => m.name === ollamaModel) &&
                      !LOCAL_FREE_OLLAMA_PRESETS.includes(
                        ollamaModel as (typeof LOCAL_FREE_OLLAMA_PRESETS)[number],
                      ) && (
                        <option value={ollamaModel}>
                          {ollamaModel} (seleccionado)
                        </option>
                      )}
                    {LOCAL_FREE_OLLAMA_PRESETS.filter(
                      (p) => !freeOllamaModels.some((m) => m.name === p),
                    ).map((preset) => (
                      <option key={`preset-${preset}`} value={preset}>
                        {preset} (local)
                      </option>
                    ))}
                  </optgroup>
                  {showPaidCloudModels && paidCloudModels.length > 0 && (
                    <optgroup label="Ollama Cloud (Pago)">
                      {paidCloudModels.map((m) => (
                        <option key={`cloud-${m.name}`} value={m.name}>
                          {m.name} [Pago]
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>

                {/* Always-visible custom local model entry (e.g. qwen3.5) */}
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    value={customModelDraft}
                    onChange={(e) => setCustomModelDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const clean = customModelDraft.trim();
                        if (clean) {
                          onUpdateConfig({ aiProvider: 'ollama', ollamaModel: clean });
                        }
                      }
                    }}
                    placeholder="Ej. qwen3.5, qwen3.5:9b"
                    className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const clean = customModelDraft.trim();
                      if (clean) {
                        onUpdateConfig({ aiProvider: 'ollama', ollamaModel: clean });
                      }
                    }}
                    className="rounded-md bg-slate-900 px-2 py-1 text-[11px] font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
                  >
                    Fijar
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1">
                  {(['qwen3.5', 'llama3.2', 'deepseek-r1'] as const).map((mName) => (
                    <button
                      key={mName}
                      type="button"
                      onClick={() =>
                        onUpdateConfig({ aiProvider: 'ollama', ollamaModel: mName })
                      }
                      className={`rounded border px-1.5 py-0.5 font-mono text-[10px] transition-colors ${
                        ollamaModel === mName
                          ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-cyan-400 dark:bg-cyan-950/50 dark:text-cyan-300'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400'
                      }`}
                    >
                      {mName}
                    </button>
                  ))}
                </div>
              </div>

              {ollamaProbe && (
                <p
                  className={`text-[11px] leading-snug ${
                    ollamaProbe.ok
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-amber-700 dark:text-amber-400'
                  }`}
                >
                  {ollamaProbe.ok
                    ? `Conectado (${ollamaProbe.latencyMs} ms) · ${freeOllamaModels.length} gratis${paidCloudModels.length > 0 ? ` · ${paidCloudModels.length} cloud` : ''}`
                    : ollamaProbe.error}
                </p>
              )}

              <button
                type="button"
                onClick={() => setPanelView('ollama')}
                className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Abrir vista de conexión Ollama →
              </button>
            </div>
          )}

          <label className="flex items-center justify-between gap-2 pt-1 cursor-pointer">
            <div>
              <span className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                Poda local de contexto
              </span>
              <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                Reduce latencia y uso de tokens en chats largos
              </span>
            </div>
            <input
              type="checkbox"
              checked={config.ecoContextPruning}
              onChange={(e) => onUpdateConfig({ ecoContextPruning: e.target.checked })}
              className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
            />
          </label>
        </section>
      );
    }

    if (id === 'memory') {
      return (
        <section key={id} className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Memoria a largo plazo
            </h3>
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              Máx {config.maxInjectedMemories}
            </span>
          </div>

          <label className="flex items-center justify-between gap-2 cursor-pointer">
            <div>
              <span className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                Aprendizaje automático
              </span>
              <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                Extrae preferencias y contexto localmente
              </span>
            </div>
            <input
              type="checkbox"
              checked={config.autoLearnMemory}
              onChange={(e) => onUpdateConfig({ autoLearnMemory: e.target.checked })}
              className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
            />
          </label>

          <label className="block">
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span>Recuerdos inyectados por turno</span>
              <span className="font-mono tabular-nums">{config.maxInjectedMemories}</span>
            </div>
            <input
              type="range"
              min={0}
              max={12}
              step={1}
              value={config.maxInjectedMemories}
              onChange={(e) =>
                onUpdateConfig({ maxInjectedMemories: Number(e.target.value) })
              }
              className="mt-1.5 w-full accent-blue-600"
            />
          </label>

          {lastUsedMemories.length > 0 && (
            <div className="space-y-1.5 pt-1">
              <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Activos en el último turno
              </span>
              <ul className="space-y-1">
                {lastUsedMemories.slice(0, 3).map((m) => (
                  <li
                    key={m.id}
                    className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300 truncate"
                    title={m.content}
                  >
                    {m.content}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      );
    }

    if (id === 'voice') {
      return (
        <section key={id} className="p-4 space-y-3">
          <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            Voz y multilingüe
          </h3>

          <label className="block">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Idioma preferido
            </span>
            <select
              value={config.voiceLanguage}
              onChange={(e) =>
                onUpdateConfig({ voiceLanguage: e.target.value as VoiceLanguage })
              }
              className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
            >
              {VOICE_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.label}
                </option>
              ))}
            </select>
          </label>

          <label className="flex items-center justify-between gap-2 cursor-pointer">
            <span className="text-xs text-slate-700 dark:text-slate-200">
              Leer respuestas en voz alta
            </span>
            <input
              type="checkbox"
              checked={config.autoSpeakReplies}
              onChange={(e) => onUpdateConfig({ autoSpeakReplies: e.target.checked })}
              className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
            />
          </label>

          <label className="flex items-center justify-between gap-2 cursor-pointer">
            <span className="text-xs text-slate-700 dark:text-slate-200">
              Envío automático al finalizar voz
            </span>
            <input
              type="checkbox"
              checked={config.continuousVoiceMode}
              onChange={(e) =>
                onUpdateConfig({ continuousVoiceMode: e.target.checked })
              }
              className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
            />
          </label>

          <label className="block">
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span>Velocidad de voz</span>
              <span className="font-mono tabular-nums">{config.voiceRate.toFixed(2)}x</span>
            </div>
            <input
              type="range"
              min={0.8}
              max={1.45}
              step={0.05}
              value={config.voiceRate}
              onChange={(e) => onUpdateConfig({ voiceRate: Number(e.target.value) })}
              className="mt-1 w-full accent-blue-600"
            />
          </label>
        </section>
      );
    }

    if (id === 'notes') {
      return (
        <section key={id} className="p-4 space-y-2">
          <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            Directivas fijas del usuario
          </h3>
          <textarea
            rows={3}
            value={config.userNotes}
            onChange={(e) => onUpdateConfig({ userNotes: e.target.value })}
            placeholder="Ej. Prefiero ejemplos en TypeScript, vivo en Bogotá, respóndeme siempre con pasos claros..."
            className="w-full resize-none rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
          />
        </section>
      );
    }

    return null;
  };

  return (
    <aside className="flex h-full w-full flex-col bg-white dark:bg-slate-900">
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-slate-200 px-4 dark:border-slate-800">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
            Panel de control
          </span>
          <button
            type="button"
            onClick={() => setPanelView('ollama')}
            title={ollamaDotTitle}
            aria-label={ollamaDotTitle}
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800 shrink-0"
          >
            <span className={`h-2 w-2 rounded-full ${ollamaDotClass}`} />
            <span>Ollama</span>
          </button>
        </div>
        <div className="flex items-center gap-1.5">
          {panelView === 'controls' && (
            <button
              type="button"
              onClick={() => setCustomizing((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                customizing
                  ? 'bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300'
                  : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>{customizing ? 'Listo' : 'Personalizar'}</span>
            </button>
          )}
          {onCloseMobile && (
            <button
              type="button"
              aria-label="Cerrar panel"
              onClick={onCloseMobile}
              className="rounded-md p-1 text-slate-500 hover:bg-slate-100 lg:hidden dark:text-slate-400 dark:hover:bg-slate-800"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* View Switcher inside ControlPanel */}
      <div className="border-b border-slate-200 px-3 py-2 dark:border-slate-800">
        <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-950">
          <button
            type="button"
            onClick={() => setPanelView('controls')}
            className={`inline-flex items-center justify-center gap-1 rounded-md px-1.5 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
              panelView === 'controls'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <SlidersHorizontal className="h-3 w-3 shrink-0" />
            <span>Ajustes</span>
          </button>

          <button
            type="button"
            onClick={() => setPanelView('ollama')}
            title={ollamaDotTitle}
            className={`inline-flex items-center justify-center gap-1 rounded-md px-1.5 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
              panelView === 'ollama'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <Server className="h-3 w-3 shrink-0" />
            <span>Ollama</span>
            <span
              aria-label={ollamaDotTitle}
              className={`h-1.5 w-1.5 rounded-full shrink-0 ${ollamaDotClass}`}
            />
          </button>

          <button
            type="button"
            onClick={() => setPanelView('proxy')}
            className={`inline-flex items-center justify-center gap-1 rounded-md px-1.5 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
              panelView === 'proxy'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <Network className="h-3 w-3 shrink-0" />
            <span>Proxy/API</span>
          </button>
        </div>
      </div>

      {panelView === 'proxy' ? (
        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          {/* Corporate Proxy Config for Ollama & External Webservices */}
          <section className="pi-neon-subtle rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <ShieldCheck className="h-4 w-4 text-blue-600 dark:text-cyan-400 shrink-0" />
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  Proxy corporativo (Ollama / APIs)
                </h3>
              </div>
              <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 shrink-0">
                {config.proxyEnabled ? 'Activo' : 'Directo'}
              </span>
            </div>

            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <div>
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                  Enrutar tráfico por servidor proxy
                </span>
                <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                  Útil en redes corporativas o entornos restringidos
                </span>
              </div>
              <input
                type="checkbox"
                checked={Boolean(config.proxyEnabled)}
                onChange={(e) => {
                  const enabled = e.target.checked;
                  onUpdateConfig({ proxyEnabled: enabled });
                  void runOllamaProbe(
                    currentOllamaUrl,
                    currentConnectionMode,
                    enabled ? (config.corporateProxyUrl || '') : '',
                  );
                }}
                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
              />
            </label>

            <label className="block">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                URL del servidor proxy HTTP/HTTPS
              </span>
              <input
                type="url"
                value={config.corporateProxyUrl || ''}
                onChange={(e) => onUpdateConfig({ corporateProxyUrl: e.target.value })}
                placeholder="http://proxy.empresa.local:8080"
                className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
              />
            </label>

            <div className="grid grid-cols-2 gap-1.5">
              <label className="block">
                <span className="text-[10px] text-slate-500 dark:text-slate-400">
                  Cabecera opcional
                </span>
                <input
                  type="text"
                  value={config.webserviceHeaderName || ''}
                  onChange={(e) => onUpdateConfig({ webserviceHeaderName: e.target.value })}
                  placeholder="X-Tenant-Id"
                  className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                />
              </label>
              <label className="block">
                <span className="text-[10px] text-slate-500 dark:text-slate-400">
                  Valor cabecera
                </span>
                <input
                  type="text"
                  value={config.webserviceHeaderValue || ''}
                  onChange={(e) => onUpdateConfig({ webserviceHeaderValue: e.target.value })}
                  placeholder="corp-prod"
                  className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                />
              </label>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={ollamaChecking}
                onClick={() => {
                  onUpdateConfig({ proxyEnabled: true });
                  void runOllamaProbe(
                    currentOllamaUrl,
                    'proxy',
                    config.corporateProxyUrl || '',
                  );
                }}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${ollamaChecking ? 'animate-spin' : ''}`} />
                <span>Probar Ollama con Proxy</span>
              </button>
            </div>

            {ollamaProbe && (
              <p
                className={`text-[11px] leading-snug ${
                  ollamaProbe.ok
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-amber-700 dark:text-amber-400'
                }`}
              >
                {ollamaProbe.ok
                  ? `Ollama vía ${ollamaProbe.proxyActive ? 'Proxy corporativo' : ollamaProbe.via} (${ollamaProbe.latencyMs} ms)`
                  : ollamaProbe.error}
              </p>
            )}
          </section>

          {/* External Platforms / Webservice Connector */}
          <section className="pi-neon-subtle rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Network className="h-4 w-4 text-blue-600 dark:text-cyan-400 shrink-0" />
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  Otras plataformas (Webservice)
                </h3>
              </div>
              {config.aiProvider === 'webservice' && (
                <span className="font-mono text-[10px] font-medium text-emerald-700 dark:text-emerald-400 shrink-0">
                  Activo
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-950">
              {WEBSERVICE_PLATFORM_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() =>
                    onUpdateConfig({
                      webservicePlatform: preset.id,
                      webserviceUrl: preset.defaultUrl,
                      webserviceModel: preset.defaultModel,
                    })
                  }
                  className={`rounded px-2 py-1 text-[11px] font-medium transition-colors truncate ${
                    currentWsPlatform === preset.id
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {WEBSERVICE_PLATFORM_PRESETS.find((p) => p.id === currentWsPlatform)
                ?.description || 'Consume un webservice externo.'}
            </p>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runWebserviceProbe(currentWsUrl, currentWsPlatform);
              }}
              className="space-y-2"
            >
              <label className="block">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Endpoint del Webservice
                </span>
                <div className="mt-1 flex items-center gap-1.5">
                  <input
                    type="url"
                    value={currentWsUrl}
                    onChange={(e) => onUpdateConfig({ webserviceUrl: e.target.value })}
                    placeholder="http://localhost:1234/v1"
                    className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={wsChecking}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className={`h-3 w-3 ${wsChecking ? 'animate-spin' : ''}`} />
                    <span>Probar</span>
                  </button>
                </div>
              </label>

              {wsProbe && wsProbe.models.length > 0 && (
                <label className="block">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Modelos detectados en la plataforma
                  </span>
                  <select
                    aria-label="Modelo detectado del webservice"
                    value={currentWsModel}
                    onChange={(e) => onUpdateConfig({ webserviceModel: e.target.value })}
                    className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {!wsProbe.models.some((m) => m.name === currentWsModel) && (
                      <option value={currentWsModel}>{currentWsModel}</option>
                    )}
                    {wsProbe.models.map((m) => (
                      <option key={m.name} value={m.name}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label className="block">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Identificador de modelo
                </span>
                <input
                  type="text"
                  value={currentWsModel}
                  onChange={(e) => onUpdateConfig({ webserviceModel: e.target.value })}
                  placeholder="gpt-4o-mini / local-model"
                  className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                />
              </label>
            </form>

            {wsProbe && (
              <div
                className={`rounded-lg border p-2 text-[11px] ${
                  wsProbe.ok
                    ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200'
                    : 'border-amber-200 bg-amber-50/70 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2 font-medium">
                  <span>
                    {wsProbe.ok
                      ? `Conectado · ${wsProbe.models.length} modelo(s)${wsProbe.proxyActive ? ' · Proxy' : ''}`
                      : 'Error al conectar webservice'}
                  </span>
                  <span className="font-mono tabular-nums">{wsProbe.latencyMs} ms</span>
                </div>
                {!wsProbe.ok && wsProbe.error && (
                  <p className="mt-1 opacity-90">{wsProbe.error}</p>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => onUpdateConfig({ aiProvider: 'webservice' })}
              className={`w-full rounded-md px-3 py-2 text-xs font-medium transition-colors ${
                config.aiProvider === 'webservice'
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                  : 'bg-slate-900 text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500'
              }`}
            >
              {config.aiProvider === 'webservice'
                ? 'Webservice activo en el chat'
                : 'Usar este Webservice en el chat'}
            </button>

            <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              Para tokens Bearer o URL fija de proxy, define{' '}
              <code className="font-mono">WEBSERVICE_API_KEY</code> y{' '}
              <code className="font-mono">CORPORATE_PROXY_URL</code> en{' '}
              <strong>Settings &gt; Secrets</strong>; el servidor los adjunta de forma segura.
            </p>
          </section>
        </div>
      ) : panelView === 'ollama' ? (
        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          {/* Endpoint Config & Connection Tester */}
          <section className="pi-neon-subtle rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Server className="h-4 w-4 text-blue-600 dark:text-cyan-400" />
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Servidor Ollama local
                </h3>
              </div>
              <span
                title={ollamaDotTitle}
                className={`inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-[10px] font-medium ${
                  ollamaChecking
                    ? 'bg-orange-50 text-orange-700 dark:bg-orange-950/60 dark:text-orange-300'
                    : ollamaProbe?.ok
                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                      : 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                }`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${ollamaDotClass}`} />
                <span>
                  {ollamaChecking
                    ? 'Verificando...'
                    : ollamaProbe?.ok
                      ? 'Conectado'
                      : 'Error'}
                </span>
              </span>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const clean = normalizeOllamaUrl(currentOllamaUrl);
                onUpdateConfig({ ollamaUrl: clean });
                void runOllamaProbe(clean);
              }}
              className="space-y-2"
            >
              <label className="block">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  URL del endpoint
                </span>
                <div className="mt-1 flex items-center gap-1.5">
                  <input
                    type="url"
                    value={currentOllamaUrl}
                    onChange={(e) => onUpdateConfig({ ollamaUrl: e.target.value })}
                    placeholder="http://localhost:11434"
                    className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={ollamaChecking}
                    className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${ollamaChecking ? 'animate-spin' : ''}`}
                    />
                    <span>Probar</span>
                  </button>
                </div>
              </label>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] text-slate-400">Rápidos:</span>
                {[
                  { url: 'http://localhost:11434', label: 'localhost:11434 (Gratis)' },
                  { url: 'http://127.0.0.1:11434', label: '127.0.0.1:11434 (Gratis)' },
                  { url: 'https://ollama.com/api', label: 'ollama.com (Cloud/Pago)' },
                ].map((preset) => (
                  <button
                    key={preset.url}
                    type="button"
                    onClick={() => {
                      onUpdateConfig({ ollamaUrl: preset.url });
                      void runOllamaProbe(preset.url);
                    }}
                    className={`rounded border px-1.5 py-0.5 font-mono text-[10px] transition-colors ${
                      normalizeOllamaUrl(currentOllamaUrl) === preset.url
                        ? 'border-blue-500/60 bg-blue-50 text-blue-700 dark:border-cyan-500/50 dark:bg-cyan-950/40 dark:text-cyan-300'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div>
                <span className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                  Modo de conexión
                </span>
                <div className="grid grid-cols-3 gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-950">
                  {(
                    [
                      { id: 'auto', label: 'Auto' },
                      { id: 'proxy', label: 'Proxy JS' },
                      { id: 'browser', label: 'Navegador' },
                    ] as Array<{ id: OllamaConnectionMode; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        onUpdateConfig({ ollamaConnectionMode: opt.id });
                        void runOllamaProbe(currentOllamaUrl, opt.id);
                      }}
                      className={`rounded px-1.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                        currentConnectionMode === opt.id
                          ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </form>

            {/* Live Connection Diagnostics */}
            {ollamaProbe && (
              <div
                className={`rounded-lg border p-2.5 text-xs space-y-1.5 ${
                  ollamaProbe.ok
                    ? 'border-emerald-200 bg-emerald-50/60 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200'
                    : 'border-amber-200 bg-amber-50/70 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    {ollamaProbe.ok ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <WifiOff className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                    )}
                    <span>
                      {ollamaProbe.ok
                        ? 'Host Ollama operativo'
                        : 'No se pudo conectar al host'}
                    </span>
                  </span>
                  <span className="font-mono text-[11px] tabular-nums opacity-80">
                    {ollamaProbe.latencyMs} ms
                  </span>
                </div>

                {ollamaProbe.ok ? (
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] opacity-90">
                    <span className="font-mono">{ollamaProbe.endpoint}</span>
                    {ollamaProbe.version && (
                      <span className="font-mono">v{ollamaProbe.version}</span>
                    )}
                    <span>{ollamaProbe.models.length} modelo(s)</span>
                    <span className="font-mono">
                      {ollamaProbe.via === 'server-proxy' ? 'Proxy servidor' : 'Navegador'}
                    </span>
                    {ollamaProbe.hasApiKey && (
                      <span className="font-mono text-emerald-700 dark:text-emerald-300">
                        OLLAMA_API_KEY activa
                      </span>
                    )}
                  </div>
                ) : (
                  <p className="text-[11px] leading-relaxed">{ollamaProbe.error}</p>
                )}
              </div>
            )}
          </section>

          {/* Detected Models Dropdown, Filter (Free vs Cloud) & Always-Available Local Model Selection */}
          <section className="pi-neon-subtle rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Cpu className="h-4 w-4 text-slate-600 dark:text-slate-300" />
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Modelos locales y gratuitos
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void runOllamaProbe(currentOllamaUrl)}
                  disabled={ollamaChecking}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:text-blue-700 disabled:opacity-50 dark:text-cyan-400"
                >
                  <RefreshCw className={`h-3 w-3 ${ollamaChecking ? 'animate-spin' : ''}`} />
                  <span>Refrescar</span>
                </button>
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {freeOllamaModels.length} gratis
                </span>
              </div>
            </div>

            {/* Free/Local vs Paid Cloud filter */}
            <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-950">
              <button
                type="button"
                onClick={() => setShowPaidCloudModels(false)}
                className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                  !showPaidCloudModels
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                }`}
              >
                Solo Gratis / Local ({freeOllamaModels.length})
              </button>
              <button
                type="button"
                onClick={() => setShowPaidCloudModels(true)}
                className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                  showPaidCloudModels
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                }`}
              >
                Todos incl. Cloud ({ollamaModels.length})
              </button>
            </div>

            <label className="block">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Seleccionar modelo local activo
              </span>
              <select
                aria-label="Modelo activo de Ollama"
                value={currentOllamaModel}
                onChange={(e) =>
                  onUpdateConfig({
                    aiProvider: 'ollama',
                    ollamaModel: e.target.value,
                  })
                }
                className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
              >
                {displayedOllamaModels.length > 0 && (
                  <optgroup label="Detectados en tu servidor">
                    {displayedOllamaModels.map((model) => {
                      const details = [
                        model.isCloudPaid ? 'Cloud Pago' : 'Gratis Local',
                        model.parameterSize,
                        formatBytes(model.sizeBytes),
                      ]
                        .filter(Boolean)
                        .join(' · ');
                      return (
                        <option key={`det-${model.name}`} value={model.name}>
                          {model.name} ({details})
                        </option>
                      );
                    })}
                  </optgroup>
                )}
                <optgroup label="Modelos locales recomendados (Gratis)">
                  {!displayedOllamaModels.some((m) => m.name === currentOllamaModel) &&
                    !LOCAL_FREE_OLLAMA_PRESETS.includes(
                      currentOllamaModel as (typeof LOCAL_FREE_OLLAMA_PRESETS)[number],
                    ) && (
                      <option value={currentOllamaModel}>
                        {currentOllamaModel} (seleccionado manualmente)
                      </option>
                    )}
                  {LOCAL_FREE_OLLAMA_PRESETS.filter(
                    (p) => !displayedOllamaModels.some((m) => m.name === p),
                  ).map((preset) => (
                    <option key={`loc-${preset}`} value={preset}>
                      {preset} (local gratis)
                    </option>
                  ))}
                </optgroup>
              </select>
            </label>

            {/* Always visible custom local model input + 1-click chips (e.g. qwen3.5) */}
            <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-950/60">
              <span className="block text-[11px] font-medium text-slate-700 dark:text-slate-300">
                Escribir o fijar modelo local manualmente (ej. qwen3.5)
              </span>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={customModelDraft}
                  onChange={(e) => setCustomModelDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const clean = customModelDraft.trim();
                      if (clean) {
                        onUpdateConfig({ aiProvider: 'ollama', ollamaModel: clean });
                      }
                    }
                  }}
                  placeholder="qwen3.5"
                  className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => {
                    const clean = customModelDraft.trim();
                    if (clean) {
                      onUpdateConfig({ aiProvider: 'ollama', ollamaModel: clean });
                    }
                  }}
                  className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
                >
                  Activar
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                {LOCAL_FREE_OLLAMA_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() =>
                      onUpdateConfig({ aiProvider: 'ollama', ollamaModel: preset })
                    }
                    className={`rounded border px-2 py-0.5 font-mono text-[10px] transition-colors ${
                      currentOllamaModel === preset && config.aiProvider === 'ollama'
                        ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-cyan-400 dark:bg-cyan-950/40 dark:text-cyan-300'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            {displayedOllamaModels.length > 0 ? (
              <div className="space-y-1.5">
                {displayedOllamaModels.map((model) => {
                  const isSelected =
                    currentOllamaModel === model.name &&
                    config.aiProvider === 'ollama';
                  const isConfigured = currentOllamaModel === model.name;
                  const metaParts = [
                    model.isCloudPaid ? 'Cloud (Pago)' : 'Local (Gratis)',
                    model.parameterSize,
                    model.quantization,
                    formatBytes(model.sizeBytes),
                  ].filter(Boolean);

                  return (
                    <button
                      key={model.name}
                      type="button"
                      onClick={() =>
                        onUpdateConfig({
                          aiProvider: 'ollama',
                          ollamaModel: model.name,
                        })
                      }
                      className={`w-full rounded-lg border px-3 py-2 text-left transition-colors ${
                        isSelected
                          ? 'border-blue-600 bg-blue-50/70 dark:border-cyan-400 dark:bg-cyan-950/35'
                          : isConfigured
                            ? 'border-slate-300 bg-slate-50 dark:border-slate-700 dark:bg-slate-800/60'
                            : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950 dark:hover:bg-slate-900'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                          {model.name}
                        </span>
                        <span
                          className={`text-[10px] font-medium whitespace-nowrap ${
                            isSelected
                              ? 'text-blue-700 dark:text-cyan-300'
                              : model.isCloudPaid
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {isSelected
                            ? 'Activo en chat'
                            : model.isCloudPaid
                              ? 'Cloud Pago'
                              : 'Usar Gratis'}
                        </span>
                      </div>
                      {metaParts.length > 0 && (
                        <p className="mt-0.5 font-mono text-[10px] text-slate-500 dark:text-slate-400">
                          {metaParts.join(' · ')}
                        </p>
                      )}
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                {ollamaProbe?.ok && paidCloudModels.length > 0
                  ? `Solo se detectaron ${paidCloudModels.length} modelo(s) Cloud de pago en este endpoint. Para usar tus modelos locales gratuitos (como qwen3.5), apunta a http://localhost:11434 con OLLAMA_ORIGINS="*" o escríbelo arriba.`
                  : ollamaProbe?.ok
                    ? 'El servidor respondió sin modelos locales en /api/tags. Ejecuta "ollama pull qwen3.5" en tu PC o escríbelo arriba.'
                    : 'No se detectaron modelos locales todavía. Asegúrate de usar http://localhost:11434 o elige tu modelo local arriba (ej. qwen3.5).'}
              </p>
            )}
          </section>

          {/* Active Inference Switch + CORS Note */}
          <section className="pi-neon-subtle rounded-xl p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Motor de respuesta activo
              </span>
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                {config.aiProvider === 'ollama' ? 'Ollama' : 'Gemini'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => onUpdateConfig({ aiProvider: 'ollama' })}
                className={`inline-flex items-center justify-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  config.aiProvider === 'ollama'
                    ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-cyan-400 dark:bg-cyan-950/40 dark:text-cyan-300'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300'
                }`}
              >
                <Server className="h-3.5 w-3.5" />
                <span>Usar Ollama</span>
              </button>

              <button
                type="button"
                onClick={() => onUpdateConfig({ aiProvider: 'gemini' })}
                className={`inline-flex items-center justify-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  config.aiProvider !== 'ollama'
                    ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-cyan-400 dark:bg-cyan-950/40 dark:text-cyan-300'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300'
                }`}
              >
                <Globe className="h-3.5 w-3.5" />
                <span>Usar Gemini</span>
              </button>
            </div>

            <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              Para autenticación Bearer (Ollama Cloud o túnel protegido), define{' '}
              <code className="font-mono">OLLAMA_API_KEY</code> en{' '}
              <strong>Settings &gt; Secrets</strong>; el proxy del servidor la adjuntará automáticamente sin exponerla al navegador.
            </p>
          </section>

          {/* Official Connection Examples: cURL, JavaScript, Python */}
          <section className="pi-neon-subtle rounded-xl p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Code2 className="h-3.5 w-3.5 text-slate-600 dark:text-slate-300" />
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Conexión API (cURL · JS · Python)
                </span>
              </div>
              <button
                type="button"
                onClick={async () => {
                  const base = normalizeOllamaUrl(currentOllamaUrl);
                  const model = currentOllamaModel || 'llama3.2';
                  const snippetMap = {
                    curl: `curl ${base}/api/chat \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer $OLLAMA_API_KEY" \\\n  -d '{"model":"${model}","messages":[{"role":"user","content":"Hola"}],"stream":false}'`,
                    js: `const res = await fetch("${base}/api/chat", {\n  method: "POST",\n  headers: {\n    "Content-Type": "application/json",\n    "Authorization": \`Bearer \${process.env.OLLAMA_API_KEY || ""}\`\n  },\n  body: JSON.stringify({\n    model: "${model}",\n    stream: false,\n    messages: [{ role: "user", content: "Hola" }]\n  })\n});\nconsole.log(await res.json());`,
                    python: `import os, requests\n\nr = requests.post(\n    "${base}/api/chat",\n    headers={"Authorization": f"Bearer {os.getenv('OLLAMA_API_KEY', '')}"},\n    json={\n        "model": "${model}",\n        "stream": False,\n        "messages": [{"role": "user", "content": "Hola"}],\n    },\n)\nprint(r.json())`,
                  };
                  try {
                    await navigator.clipboard.writeText(snippetMap[snippetTab]);
                    setCopiedSnippet(true);
                    window.setTimeout(() => setCopiedSnippet(false), 1500);
                  } catch {
                    // ignore
                  }
                }}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:text-blue-700 dark:text-cyan-400"
              >
                {copiedSnippet ? (
                  <Check className="h-3 w-3 text-emerald-600" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                <span>{copiedSnippet ? 'Copiado' : 'Copiar'}</span>
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-950">
              {(
                [
                  { id: 'curl', label: 'cURL' },
                  { id: 'js', label: 'JavaScript' },
                  { id: 'python', label: 'Python' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSnippetTab(tab.id)}
                  className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                    snippetTab === tab.id
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <pre className="overflow-x-auto rounded-lg bg-slate-900 p-2.5 font-mono text-[10px] leading-relaxed text-slate-100">
              {snippetTab === 'curl'
                ? `curl ${normalizeOllamaUrl(currentOllamaUrl)}/api/chat \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer $OLLAMA_API_KEY" \\\n  -d '{"model":"${currentOllamaModel || 'llama3.2'}","messages":[{"role":"user","content":"Hola"}],"stream":false}'`
                : snippetTab === 'js'
                  ? `const res = await fetch("${normalizeOllamaUrl(currentOllamaUrl)}/api/chat", {\n  method: "POST",\n  headers: {\n    "Content-Type": "application/json",\n    "Authorization": \`Bearer \${process.env.OLLAMA_API_KEY || ""}\`\n  },\n  body: JSON.stringify({\n    model: "${currentOllamaModel || 'llama3.2'}",\n    stream: false,\n    messages: [{ role: "user", content: "Hola" }]\n  })\n});`
                  : `import os, requests\n\nr = requests.post(\n    "${normalizeOllamaUrl(currentOllamaUrl)}/api/chat",\n    headers={"Authorization": f"Bearer {os.getenv('OLLAMA_API_KEY', '')}"},\n    json={"model": "${currentOllamaModel || 'llama3.2'}", "stream": False, "messages": [{"role": "user", "content": "Hola"}]},\n)`}
            </pre>
          </section>
        </div>
      ) : (
        <>
          {customizing && (
            <div className="border-b border-slate-200 bg-slate-50 p-3 space-y-2 dark:border-slate-800 dark:bg-slate-950">
              <p className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                Activa, oculta o reordena los módulos de tu panel:
              </p>
              <div className="space-y-1">
                {config.widgetOrder.map((id, index) => {
                  const visible = config.visibleWidgets[id];
                  return (
                    <div
                      key={id}
                      className="flex items-center justify-between rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                    >
                      <span
                        className={
                          visible
                            ? 'font-medium text-slate-800 dark:text-slate-200'
                            : 'text-slate-400 line-through'
                        }
                      >
                        {WIDGET_LABELS[id]}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          aria-label={`Subir ${WIDGET_LABELS[id]}`}
                          disabled={index === 0}
                          onClick={() => moveWidget(id, -1)}
                          className="rounded p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-slate-800"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Bajar ${WIDGET_LABELS[id]}`}
                          disabled={index === config.widgetOrder.length - 1}
                          onClick={() => moveWidget(id, 1)}
                          className="rounded p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-slate-800"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={visible ? `Ocultar ${WIDGET_LABELS[id]}` : `Mostrar ${WIDGET_LABELS[id]}`}
                          onClick={() => toggleWidgetVisibility(id)}
                          className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          {visible ? (
                            <Eye className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                          ) : (
                            <EyeOff className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            {config.widgetOrder.map((id) => {
              const widget = renderWidget(id);
              if (!widget) return null;
              return (
                <div key={id} className="pi-neon-subtle rounded-xl overflow-hidden">
                  {widget}
                </div>
              );
            })}
          </div>
        </>
      )}
    </aside>
  );
}

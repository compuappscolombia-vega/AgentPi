import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Camera,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Cpu,
  Eye,
  EyeOff,
  GitBranch,
  Globe,
  KeyRound,
  Lock,
  Network,
  Pencil,
  Plus,
  RefreshCw,
  Server,
  SlidersHorizontal,
  Unlock,
  UserCheck,
  WifiOff,
  X,
} from 'lucide-react';
import {
  getActiveWebserviceKey,
  getConnectorConfig,
  getEffectiveChatConnector,
  getEffectiveOllamaConfig,
  patchIsolatedConnector,
  resolveConnectorNetworkConfig,
  savedProfileToIsolated,
  type ConnectorKey,
} from '../lib/connectorIsolation';
import {
  LOCAL_FREE_OLLAMA_PRESETS,
  ONEAI_PRESET,
  WEBSERVICE_PLATFORM_PRESETS,
  normalizeOllamaUrl,
  probeOllamaHost,
  probeWebserviceHost,
  type OllamaModelInfo,
  type OllamaProbeResult,
  type WebserviceProbeResult,
} from '../lib/ollamaClient';
import {
  SECRET_ENV_VAR_SUGGESTIONS,
  UNIVERSAL_PLATFORM_CATALOG,
  buildConnectorCodeSnippet,
  createConnectorProfile,
} from '../lib/universalApiConnector';
import { getActiveSecretsSnapshot } from '../lib/activeUserSession';
import { fetchPcVaultInfo, savePcVaultSecret } from '../lib/pcVaultClient';
import { ROLE_THEMES, resolveRoleStyleId } from '../lib/roleTheme';
import { ConnectorNetworkEditor } from './ConnectorNetworkEditor';
import { CorporateProxyAuthCard } from './CorporateProxyAuthCard';
import { LatencyChart } from './LatencyChart';
import { LocalModelsReaderCard } from './LocalModelsReaderCard';
import { LogoIdentityWidget } from './LogoIdentityWidget';
import { PcVaultPanel } from './PcVaultPanel';
import { ThemePicker } from './ThemePicker';
import { WebserviceModelSelector } from './WebserviceModelSelector';
import type {
  AgentRole,
  AiProvider,
  ApiConnectorProfile,
  ChatMessage,
  IsolatedConnectorConfig,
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
  isAuthenticated?: boolean;
  activeUserName?: string;
  onRequireAuth?: (actionLabel: string) => boolean;
  onUpdateConfig: (patch: Partial<PiControlConfig>) => void;
  onUpdateActiveRole: (patch: Partial<AgentRole>) => void;
  onCloseMobile?: () => void;
  onOpenMemoryTool?: (tool: 'profiler' | 'camera' | 'github' | 'silent') => void;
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
  isAuthenticated,
  activeUserName,
  onRequireAuth,
  onUpdateConfig,
  onUpdateActiveRole,
  onCloseMobile,
  onOpenMemoryTool,
}: ControlPanelProps) {
  const guardAuth = (actionLabel: string) =>
    !onRequireAuth || onRequireAuth(actionLabel);
  const [panelView, setPanelView] = useState<
    'controls' | 'ollama' | 'proxy' | 'vault'
  >('controls');
  const [customizing, setCustomizing] = useState(false);
  const [snippetTab, setSnippetTab] = useState<'curl' | 'js' | 'python'>('curl');
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const [ollamaModels, setOllamaModels] = useState<OllamaModelInfo[]>([]);
  const [ollamaChecking, setOllamaChecking] = useState(true);
  const [ollamaProbe, setOllamaProbe] = useState<OllamaProbeResult | null>(null);
  const [wsCheckingByKey, setWsCheckingByKey] = useState<Record<string, boolean>>({});
  const [wsProbesByKey, setWsProbesByKey] = useState<
    Record<string, WebserviceProbeResult>
  >({});
  const [editingScope, setEditingScope] = useState<'oneai' | 'webservice'>(() =>
    config.aiProvider === 'oneai' ? 'oneai' : 'webservice',
  );
  const [connectorNameDraft, setConnectorNameDraft] = useState('');
  const [wsSnippetTab, setWsSnippetTab] = useState<'curl' | 'js' | 'python'>('curl');
  const [copiedWsSnippet, setCopiedWsSnippet] = useState(false);
  const [showPaidCloudModels, setShowPaidCloudModels] = useState(false);
  const [unlockedSavedEditId, setUnlockedSavedEditId] = useState<string | null>(null);
  const [connectorEditNameDraft, setConnectorEditNameDraft] = useState('');
  const [savedConnectorsSearch, setSavedConnectorsSearch] = useState('');
  const [savedConnectorsNotice, setSavedConnectorsNotice] = useState<string | null>(null);
  const [vaultSecretsMap, setVaultSecretsMap] = useState<
    Array<{ name: string; source: string; configured: boolean }>
  >([]);
  const [vaultWritableOnPc, setVaultWritableOnPc] = useState(true);
  const [inlineSecretOpen, setInlineSecretOpen] = useState(false);
  const [inlineSecretDraft, setInlineSecretDraft] = useState('');
  const [inlineSecretShow, setInlineSecretShow] = useState(false);
  const [inlineSecretBusy, setInlineSecretBusy] = useState(false);
  const [inlineSecretFeedback, setInlineSecretFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const effectiveOllama = getEffectiveOllamaConfig(config);

  const [customModelDraft, setCustomModelDraft] = useState(
    () => effectiveOllama.model || 'qwen3.5',
  );
  const probeAbortRef = useRef<AbortController | null>(null);
  const wsProbeSeqRef = useRef<Record<string, number>>({});
  const latestConfigRef = useRef(config);
  latestConfigRef.current = config;

  const refreshVaultSecrets = useCallback(async () => {
    const browserEntries = getActiveSecretsSnapshot();
    const mergedMap = new Map<
      string,
      { name: string; source: string; configured: boolean }
    >();
    for (const key of Object.keys(browserEntries)) {
      if (browserEntries[key]?.trim()) {
        mergedMap.set(key.toUpperCase(), {
          name: key.toUpperCase(),
          source: 'browser',
          configured: true,
        });
      }
    }
    try {
      const info = await fetchPcVaultInfo();
      setVaultWritableOnPc(Boolean(info.vaultWritable));
      for (const s of info.secrets || []) {
        if (s.configured) {
          mergedMap.set(s.name.toUpperCase(), {
            name: s.name.toUpperCase(),
            source: s.source,
            configured: true,
          });
        }
      }
    } catch {
      // Keep browser vault entries if offline or unauthenticated
    }
    setVaultSecretsMap(
      Array.from(mergedMap.values()).sort((a, b) => a.name.localeCompare(b.name)),
    );
  }, []);

  useEffect(() => {
    void refreshVaultSecrets();
  }, [refreshVaultSecrets, isAuthenticated, panelView]);

  useEffect(() => {
    const onVaultEvent = () => {
      void refreshVaultSecrets();
    };
    window.addEventListener('pi:vault-updated', onVaultEvent);
    window.addEventListener('pi:auth-changed', onVaultEvent);
    return () => {
      window.removeEventListener('pi:vault-updated', onVaultEvent);
      window.removeEventListener('pi:auth-changed', onVaultEvent);
    };
  }, [refreshVaultSecrets]);

  useEffect(() => {
    if (config.aiProvider === 'oneai') setEditingScope('oneai');
    else if (config.aiProvider === 'webservice') setEditingScope('webservice');
  }, [config.aiProvider]);

  const currentOllamaUrl = effectiveOllama.baseUrl;
  const currentOllamaModel = effectiveOllama.model;
  const currentConnectionMode: OllamaConnectionMode = effectiveOllama.connectionMode;
  const savedConnectors = config.savedConnectors || [];

  const activeChatConnector = getEffectiveChatConnector(config);
  const activeChatCacheKey = activeChatConnector.savedConnector
    ? `saved:${activeChatConnector.savedConnector.id}`
    : `slot:${activeChatConnector.key}`;

  const editingConnector = (() => {
    if (config.activeSavedConnectorId) {
      const saved = savedConnectors.find((c) => c.id === config.activeSavedConnectorId);
      if (saved && (saved.platform === 'oneai') === (editingScope === 'oneai')) {
        return {
          scope: editingScope,
          key: saved.platform as ConnectorKey,
          savedConnector: saved,
          profile: savedProfileToIsolated(saved),
          cacheKey: `saved:${saved.id}`,
        };
      }
    }
    if (editingScope === 'oneai') {
      return {
        scope: 'oneai' as const,
        key: 'oneai' as ConnectorKey,
        savedConnector: undefined,
        profile: getConnectorConfig(config, 'oneai'),
        cacheKey: 'slot:oneai',
      };
    }
    const wsKey = getActiveWebserviceKey(config);
    return {
      scope: 'webservice' as const,
      key: wsKey as ConnectorKey,
      savedConnector: undefined,
      profile: getConnectorConfig(config, wsKey),
      cacheKey: `slot:${wsKey}`,
    };
  })();

  const activeChatNetwork = resolveConnectorNetworkConfig(
    config,
    activeChatConnector.profile,
  );
  const currentWsPlatform = editingConnector.profile.platform;
  const currentWsUrl = editingConnector.profile.baseUrl;
  const currentWsModel = editingConnector.profile.model;
  const currentWsSecretEnv = editingConnector.profile.secretEnvVar;
  const currentWsCustomPath = editingConnector.profile.customPath;
  const editingWsProbe = wsProbesByKey[editingConnector.cacheKey] || null;
  const editingWsChecking = Boolean(wsCheckingByKey[editingConnector.cacheKey]);
  const activeChatWsProbe = wsProbesByKey[activeChatCacheKey] || null;
  const activeChatWsChecking = Boolean(wsCheckingByKey[activeChatCacheKey]);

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

  useEffect(() => {
    if (!savedConnectorsNotice) return;
    const id = window.setTimeout(() => setSavedConnectorsNotice(null), 3200);
    return () => window.clearTimeout(id);
  }, [savedConnectorsNotice]);

  useEffect(() => {
    if (unlockedSavedEditId && config.activeSavedConnectorId !== unlockedSavedEditId) {
      setUnlockedSavedEditId(null);
    }
  }, [config.activeSavedConnectorId, unlockedSavedEditId]);

  useEffect(() => {
    if (editingConnector.savedConnector && unlockedSavedEditId === editingConnector.savedConnector.id) {
      setConnectorEditNameDraft(editingConnector.savedConnector.name);
    } else {
      setConnectorEditNameDraft('');
    }
  }, [editingConnector.savedConnector, unlockedSavedEditId]);

  useEffect(() => {
    setInlineSecretFeedback(null);
  }, [currentWsSecretEnv, editingConnector.cacheKey]);

  const patchEditingConnector = useCallback(
    (patch: Partial<IsolatedConnectorConfig>) => {
      const cfg = latestConfigRef.current;
      const savedConn = editingConnector.savedConnector;
      if (savedConn) {
        if (unlockedSavedEditId === savedConn.id) {
          onUpdateConfig(
            patchIsolatedConnector(cfg, editingConnector.key, patch, {
              savedConnectorId: savedConn.id,
              syncLegacyMirrors: false,
            }),
          );
          return;
        }
        // Protect existing saved connections: fork edits into an independent draft
        // so modifying parameters for a new API never alters existing saved profiles.
        const forkedKey = (patch.platform || savedConn.platform) as ConnectorKey;
        const baseFork = savedProfileToIsolated(savedConn);
        const draftPatch = patchIsolatedConnector(
          cfg,
          forkedKey,
          {
            ...baseFork,
            ...patch,
            platform: forkedKey,
          },
          {
            syncLegacyMirrors: forkedKey !== 'oneai',
          },
        );
        setEditingScope(forkedKey === 'oneai' ? 'oneai' : 'webservice');
        onUpdateConfig({
          ...draftPatch,
          activeSavedConnectorId: '',
          ...(forkedKey !== 'oneai' ? { webservicePlatform: forkedKey } : {}),
        });
        setSavedConnectorsNotice(
          `Editando nuevo borrador · "${savedConn.name}" permanece intacto.`,
        );
        return;
      }

      onUpdateConfig(
        patchIsolatedConnector(cfg, editingConnector.key, patch, {
          syncLegacyMirrors: editingConnector.key !== 'oneai',
        }),
      );
    },
    [
      editingConnector.key,
      editingConnector.savedConnector,
      onUpdateConfig,
      unlockedSavedEditId,
    ],
  );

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

      const cfg = latestConfigRef.current;
      const olCfg = getEffectiveOllamaConfig(cfg);
      const net =
        proxyOverride !== undefined
          ? {
              proxyEnabled: Boolean(proxyOverride.trim()),
              proxyUrl: proxyOverride.trim() || undefined,
              customHeaderName: undefined,
              customHeaderValue: undefined,
              customHeaders: olCfg.headers,
            }
          : resolveConnectorNetworkConfig(cfg, olCfg);

      const result = await probeOllamaHost(targetUrl, controller.signal, mode, {
        secretEnvVar: olCfg.secretEnvVar,
        proxyEnabled: net.proxyEnabled,
        proxyUrl: net.proxyUrl,
        customHeaderName: net.customHeaderName,
        customHeaderValue: net.customHeaderValue,
        customHeaders: net.customHeaders,
      });
      if (controller.signal.aborted) return;

      setOllamaProbe(result);
      setOllamaModels(result.models);
      if (result.ok) {
        const discoveredNames = Array.from(
          new Set(result.models.map((m) => m.name.trim()).filter(Boolean)),
        ).slice(0, 60);
        const freeOnly = result.models.filter((m) => !m.isCloudPaid);
        const nextPatch: Partial<PiControlConfig> = {};
        if (
          discoveredNames.join('|') !==
          (latestConfigRef.current.ollamaDiscoveredModels || []).join('|')
        ) {
          nextPatch.ollamaDiscoveredModels = discoveredNames;
        }
        if (freeOnly.length > 0 && !currentOllamaModelRef.current) {
          nextPatch.ollamaModel = freeOnly[0].name;
        }
        if (Object.keys(nextPatch).length > 0) {
          onUpdateConfig(nextPatch);
        }
      }
      setOllamaChecking(false);
    },
    [currentConnectionMode, onUpdateConfig],
  );

  const runWebserviceProbeForTarget = useCallback(
    async (target: {
      key: ConnectorKey;
      savedConnectorId?: string;
      cacheKey: string;
      profile: IsolatedConnectorConfig;
    }) => {
      const cacheKey = target.cacheKey;
      const seq = (wsProbeSeqRef.current[cacheKey] || 0) + 1;
      wsProbeSeqRef.current[cacheKey] = seq;
      setWsCheckingByKey((prev) => ({ ...prev, [cacheKey]: true }));

      const cfg = latestConfigRef.current;
      const net = resolveConnectorNetworkConfig(cfg, target.profile);

      const result = await probeWebserviceHost({
        baseUrl: target.profile.baseUrl,
        platform: target.profile.platform,
        proxyEnabled: net.proxyEnabled,
        proxyUrl: net.proxyUrl,
        secretEnvVar: target.profile.secretEnvVar,
        customPath: target.profile.customPath,
        customHeaderName: net.customHeaderName,
        customHeaderValue: net.customHeaderValue,
        customHeaders: net.customHeaders,
      });
      if (wsProbeSeqRef.current[cacheKey] !== seq) return;

      setWsProbesByKey((prev) => ({ ...prev, [cacheKey]: result }));

      if (result.ok && result.models.length > 0) {
        const discoveredNames = Array.from(
          new Set(result.models.map((m) => m.name.trim()).filter(Boolean)),
        ).slice(0, 60);

        const latestCfg = latestConfigRef.current;
        const latestProfile = target.savedConnectorId
          ? (() => {
              const s = (latestCfg.savedConnectors || []).find(
                (c) => c.id === target.savedConnectorId,
              );
              return s ? savedProfileToIsolated(s) : target.profile;
            })()
          : getConnectorConfig(latestCfg, target.key);

        const shouldAutoSelectFirst =
          !latestProfile.model.trim() ||
          (target.key === 'oneai' &&
            latestProfile.model === ONEAI_PRESET.defaultModel &&
            !discoveredNames.includes(ONEAI_PRESET.defaultModel));

        const nextModel = shouldAutoSelectFirst
          ? discoveredNames[0]
          : latestProfile.model;
        const listChanged =
          discoveredNames.join('|') !==
          (latestProfile.discoveredModels || []).join('|');
        const modelChanged = nextModel !== latestProfile.model;

        if (listChanged || modelChanged) {
          onUpdateConfig(
            patchIsolatedConnector(
              latestCfg,
              target.key,
              {
                discoveredModels: discoveredNames,
                ...(modelChanged ? { model: nextModel } : {}),
              },
              {
                savedConnectorId: target.savedConnectorId,
                syncLegacyMirrors:
                  !target.savedConnectorId && target.key !== 'oneai',
              },
            ),
          );
        }
      }

      setWsCheckingByKey((prev) => ({ ...prev, [cacheKey]: false }));
    },
    [onUpdateConfig],
  );

  // Dynamically fetch available models for the currently viewed/active isolated connector
  const probeTarget =
    panelView === 'proxy' ? editingConnector : activeChatConnector;
  const probeTargetCacheKey = probeTarget.savedConnector
    ? `saved:${probeTarget.savedConnector.id}`
    : `slot:${probeTarget.key}`;
  const probeTargetHeadersKey = JSON.stringify(probeTarget.profile.headers || []);

  useEffect(() => {
    if (isAuthenticated === false) return;
    const cleanUrl = probeTarget.profile.baseUrl.trim();
    if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl)) return;
    const timer = window.setTimeout(() => {
      void runWebserviceProbeForTarget({
        key: probeTarget.key,
        savedConnectorId: probeTarget.savedConnector?.id,
        cacheKey: probeTargetCacheKey,
        profile: probeTarget.profile,
      });
    }, 350);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isAuthenticated,
    probeTargetCacheKey,
    probeTarget.profile.baseUrl,
    probeTarget.profile.platform,
    probeTarget.profile.secretEnvVar,
    probeTarget.profile.customPath,
    probeTarget.profile.proxyMode,
    probeTarget.profile.proxyUrl,
    probeTargetHeadersKey,
    config.proxyEnabled,
    config.corporateProxyUrl,
    runWebserviceProbeForTarget,
  ]);

  // Real-time Ollama health & model detection (pauses when tab is hidden or in low-graphics mode)
  const ollamaHeadersKey = JSON.stringify(effectiveOllama.headers || []);
  const isOllamaSelected = config.aiProvider === 'ollama';
  useEffect(() => {
    if (isAuthenticated === false) {
      setOllamaChecking(false);
      setOllamaProbe(null);
      return;
    }
    const initialTimer = window.setTimeout(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void runOllamaProbe(currentOllamaUrl, currentConnectionMode);
    }, 350);

    // Avoid wasting background requests when static/low-graphics mode is enabled
    if (config.lowGraphicsMode || config.theme === 'matte-black') {
      return () => {
        window.clearTimeout(initialTimer);
        probeAbortRef.current?.abort();
      };
    }

    const pollIntervalMs = isOllamaSelected ? 15_000 : 45_000;
    const intervalId = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void runOllamaProbe(currentOllamaUrl, currentConnectionMode);
    }, pollIntervalMs);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalId);
      probeAbortRef.current?.abort();
    };
  }, [
    isAuthenticated,
    isOllamaSelected,
    config.lowGraphicsMode,
    config.theme,
    currentOllamaUrl,
    currentConnectionMode,
    effectiveOllama.secretEnvVar,
    effectiveOllama.proxyMode,
    effectiveOllama.proxyUrl,
    ollamaHeadersKey,
    config.proxyEnabled,
    config.corporateProxyUrl,
    runOllamaProbe,
  ]);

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
      const ollamaUrl = effectiveOllama.baseUrl;
      const ollamaModel = effectiveOllama.model;

      return (
        <section key={id} className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Motor y latencia
            </h3>
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[130px]">
              {provider === 'ollama'
                ? ollamaModel
                : provider === 'oneai' || provider === 'webservice'
                  ? activeChatConnector.profile.model || '(sin modelo)'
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
            <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-950">
              {(
                [
                  { id: 'gemini', label: 'Gemini' },
                  { id: 'ollama', label: 'Ollama' },
                  { id: 'oneai', label: 'One AI' },
                  { id: 'webservice', label: 'Webservice' },
                ] as Array<{ id: AiProvider; label: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    onUpdateConfig({ aiProvider: opt.id });
                    if (opt.id === 'oneai') setEditingScope('oneai');
                    else if (opt.id === 'webservice') setEditingScope('webservice');
                  }}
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
          ) : provider === 'webservice' || provider === 'oneai' ? (
            <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-950/60">
              <WebserviceModelSelector
                config={config}
                targetKey={activeChatConnector.key}
                savedConnectorId={activeChatConnector.savedConnector?.id}
                discoveredModels={activeChatWsProbe?.models}
                probeResult={activeChatWsProbe}
                isProbing={activeChatWsChecking}
                compact
                onUpdateConfig={onUpdateConfig}
                onSelectTargetKey={(k) =>
                  setEditingScope(k === 'oneai' ? 'oneai' : 'webservice')
                }
                onProbeModels={() => {
                  if (!guardAuth('consultar modelos de la API externa')) return;
                  void runWebserviceProbeForTarget({
                    key: activeChatConnector.key,
                    savedConnectorId: activeChatConnector.savedConnector?.id,
                    cacheKey: activeChatCacheKey,
                    profile: activeChatConnector.profile,
                  });
                }}
                onOpenFullConfig={() => {
                  setEditingScope(provider === 'oneai' ? 'oneai' : 'webservice');
                  setPanelView('proxy');
                }}
              />
              <div className="flex items-center justify-between text-[11px] pt-1 border-t border-slate-200/70 dark:border-slate-800/80">
                <span className="text-slate-500 dark:text-slate-400">Plataforma</span>
                <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
                  {activeChatConnector.profile.platform === 'oneai'
                    ? 'One AI (aislado)'
                    : WEBSERVICE_PLATFORM_PRESETS.find(
                        (p) => p.id === activeChatConnector.profile.platform,
                      )?.label || activeChatConnector.profile.platform}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-slate-500 dark:text-slate-400 shrink-0">Endpoint</span>
                <span
                  className="font-mono text-slate-700 dark:text-slate-300 truncate"
                  title={activeChatConnector.profile.baseUrl}
                >
                  {activeChatConnector.profile.baseUrl}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-slate-500 dark:text-slate-400 shrink-0">Red</span>
                <span className="font-mono text-slate-600 dark:text-slate-300 truncate">
                  {activeChatNetwork.proxyEnabled
                    ? `Proxy: ${activeChatNetwork.proxyUrl || 'CORPORATE_PROXY_URL'}`
                    : 'Directo (sin proxy)'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingScope(provider === 'oneai' ? 'oneai' : 'webservice');
                  setPanelView('proxy');
                }}
                className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                {provider === 'oneai'
                  ? 'Configurar One AI (aislado) →'
                  : 'Configurar Webservice y red →'}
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
                    onClick={() => {
                      if (!guardAuth('consultar los modelos locales de Ollama')) return;
                      void runOllamaProbe(ollamaUrl);
                    }}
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
                Abrir Ollama y Lector Local (.gguf) →
              </button>
            </div>
          )}

          {provider !== 'webservice' && provider !== 'oneai' && (
            <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-950/60">
              <WebserviceModelSelector
                config={config}
                targetKey={activeChatConnector.key}
                savedConnectorId={activeChatConnector.savedConnector?.id}
                discoveredModels={activeChatWsProbe?.models}
                probeResult={activeChatWsProbe}
                isProbing={activeChatWsChecking}
                compact
                onUpdateConfig={onUpdateConfig}
                onSelectTargetKey={(k) =>
                  setEditingScope(k === 'oneai' ? 'oneai' : 'webservice')
                }
                onProbeModels={() => {
                  if (!guardAuth('consultar modelos del webservice')) return;
                  void runWebserviceProbeForTarget({
                    key: activeChatConnector.key,
                    savedConnectorId: activeChatConnector.savedConnector?.id,
                    cacheKey: activeChatCacheKey,
                    profile: activeChatConnector.profile,
                  });
                }}
                onOpenFullConfig={() => setPanelView('proxy')}
              />
            </div>
          )}

          <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-slate-50/70 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="min-w-0">
              <span className="block text-[11px] font-medium text-slate-700 dark:text-slate-200 truncate">
                Proxy y cabeceras:{' '}
                <span className="font-mono text-slate-500 dark:text-slate-400">
                  {config.proxyEnabled
                    ? config.corporateProxyUrl?.trim() || 'Env CORPORATE_PROXY_URL'
                    : 'Directo'}
                </span>
              </span>
              <span className="block text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                {(config.proxyAuthHeaders || []).filter((h) => h.enabled).length} cabecera(s) dinámica(s)
              </span>
            </div>
            <button
              type="button"
              onClick={() => setPanelView('proxy')}
              className="rounded border border-slate-200 bg-white px-2 py-1 text-[10px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap shrink-0"
            >
              Configurar
            </button>
          </div>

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
      const currentMode =
        config.autoLearnMode ||
        (config.autoLearnMemory ? 'selective' : 'disabled');
      const selectedTypes = config.autoLearnMessageTypes || [
        'preferencias',
        'conocimiento',
        'proyectos',
        'tecnico',
        'adaptacion',
        'usuario',
      ];
      const toggleAutoLearnType = (
        key: NonNullable<typeof config.autoLearnMessageTypes>[number],
      ) => {
        const exists = selectedTypes.includes(key);
        const next = exists
          ? selectedTypes.filter((item) => item !== key)
          : [...selectedTypes, key];
        onUpdateConfig({ autoLearnMessageTypes: next });
      };

      return (
        <section key={id} className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Memoria y auto-aprendizaje
            </h3>
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              Máx {config.maxInjectedMemories}
            </span>
          </div>

          <div className="space-y-1.5">
            <span className="block text-[11px] font-medium text-slate-700 dark:text-slate-200">
              Modo de extracción automática
            </span>
            <div className="grid grid-cols-3 gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 dark:border-slate-800 dark:bg-slate-950/70">
              {(
                [
                  {
                    id: 'aggressive',
                    label: 'Agresivo',
                    hint: 'Extrae cada detalle técnico, proyecto y estilo',
                  },
                  {
                    id: 'selective',
                    label: 'Selectivo',
                    hint: 'Solo preferencias y datos clave duraderos',
                  },
                  {
                    id: 'disabled',
                    label: 'Desactivado',
                    hint: 'Solo guardado manual de recuerdos',
                  },
                ] as const
              ).map((opt) => {
                const active = currentMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    title={opt.hint}
                    onClick={() =>
                      onUpdateConfig({
                        autoLearnMode: opt.id,
                        autoLearnMemory: opt.id !== 'disabled',
                      })
                    }
                    className={`rounded-md px-2 py-1.5 text-[11px] font-medium transition-colors text-center ${
                      active
                        ? 'bg-slate-900 text-white shadow-xs dark:bg-blue-600'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <p className="text-[10px] leading-snug text-slate-500 dark:text-slate-400">
              {currentMode === 'aggressive'
                ? 'Aprendizaje agresivo: analiza a fondo cada turno para capturar hasta 5 recuerdos nuevos.'
                : currentMode === 'selective'
                  ? 'Aprendizaje selectivo: guarda solo datos reutilizables evitando saludos o ruido.'
                  : 'Desactivado: Pi no extraerá recuerdos automáticamente hasta que lo reactives.'}
            </p>
          </div>

          {currentMode !== 'disabled' && (
            <div className="space-y-1.5 rounded-lg border border-slate-200/80 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-950/60">
              <span className="block text-[11px] font-medium text-slate-700 dark:text-slate-200">
                Tipos de mensajes y temas a analizar
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { id: 'preferencias', label: 'Preferencias' },
                    { id: 'proyectos', label: 'Proyectos' },
                    { id: 'tecnico', label: 'Técnico' },
                    { id: 'conocimiento', label: 'Conocimiento' },
                    { id: 'adaptacion', label: 'Adaptación' },
                    { id: 'usuario', label: 'Del usuario' },
                    { id: 'asistente', label: 'Respuestas Pi' },
                    { id: 'codigo', label: 'Código / CLI' },
                  ] as const
                ).map((item) => {
                  const checked = selectedTypes.includes(item.id);
                  return (
                    <label
                      key={item.id}
                      className={`flex items-center gap-1.5 rounded border px-2 py-1 text-[10px] cursor-pointer transition-colors ${
                        checked
                          ? 'border-blue-500/40 bg-blue-50/70 text-slate-900 dark:border-cyan-400/40 dark:bg-cyan-950/30 dark:text-slate-100'
                          : 'border-slate-200/80 bg-white/70 text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleAutoLearnType(item.id)}
                        className="h-3 w-3 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                      />
                      <span className="truncate">{item.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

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

          <div className="space-y-2.5">
            <div>
              <span className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                Perfil acústico natural
              </span>
              <div className="grid grid-cols-3 gap-1">
                {[
                  { id: 'studio', label: 'Estudio', rate: 1.0, pitch: 1.0 },
                  { id: 'calm', label: 'Serena', rate: 0.95, pitch: 0.96 },
                  { id: 'dynamic', label: 'Dinámica', rate: 1.08, pitch: 1.03 },
                ].map((preset) => {
                  const currentPitch = config.voicePitch ?? 1.0;
                  const active =
                    Math.abs(config.voiceRate - preset.rate) < 0.02 &&
                    Math.abs(currentPitch - preset.pitch) < 0.02;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() =>
                        onUpdateConfig({
                          voiceRate: preset.rate,
                          voicePitch: preset.pitch,
                        })
                      }
                      className={`rounded-md border px-1.5 py-1 text-[10px] font-medium transition-colors ${
                        active
                          ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-cyan-400 dark:bg-cyan-950/50 dark:text-cyan-200'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <label className="block">
              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span>Velocidad de voz</span>
                <span className="font-mono tabular-nums">{config.voiceRate.toFixed(2)}x</span>
              </div>
              <input
                type="range"
                min={0.8}
                max={1.35}
                step={0.01}
                value={config.voiceRate}
                onChange={(e) => onUpdateConfig({ voiceRate: Number(e.target.value) })}
                className="mt-1 w-full accent-blue-600"
              />
            </label>

            <label className="block">
              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span>Tono de voz</span>
                <span className="font-mono tabular-nums">
                  {(config.voicePitch ?? 1.0).toFixed(2)}
                </span>
              </div>
              <input
                type="range"
                min={0.8}
                max={1.2}
                step={0.01}
                value={config.voicePitch ?? 1.0}
                onChange={(e) => onUpdateConfig({ voicePitch: Number(e.target.value) })}
                className="mt-1 w-full accent-blue-600"
              />
              <div className="mt-0.5 flex justify-between text-[9px] text-slate-400">
                <span>Grave</span>
                <span>Natural (1.00)</span>
                <span>Agudo</span>
              </div>
            </label>
          </div>

          {onOpenMemoryTool && (
            <div className="border-t border-slate-200 pt-3 space-y-2 dark:border-slate-800">
              <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                Accesos rápidos · Cámara, Seguridad y Vigilante
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => onOpenMemoryTool('camera')}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <Camera className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
                  <span className="truncate">Cámara &amp; CEO</span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenMemoryTool('silent')}
                  className="inline-flex items-center gap-1.5 rounded-md border border-amber-300/70 bg-amber-50/60 px-2 py-1.5 text-[11px] font-medium text-amber-800 hover:bg-amber-100/70 dark:border-amber-500/40 dark:bg-amber-950/25 dark:text-amber-200 dark:hover:bg-amber-950/45"
                >
                  <EyeOff className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span className="truncate">SILENCIOSO</span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenMemoryTool('github')}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <GitBranch className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="truncate">GitHub Seguro</span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenMemoryTool('profiler')}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <UserCheck className="h-3.5 w-3.5 text-violet-600 dark:text-violet-400 shrink-0" />
                  <span className="truncate">Perfilado</span>
                </button>
              </div>
            </div>
          )}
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
        <div className="grid grid-cols-4 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-950">
          <button
            type="button"
            onClick={() => setPanelView('controls')}
            className={`inline-flex items-center justify-center gap-1 rounded-md px-1 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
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
            className={`inline-flex items-center justify-center gap-1 rounded-md px-1 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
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
            className={`inline-flex items-center justify-center gap-1 rounded-md px-1 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
              panelView === 'proxy'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <Network className="h-3 w-3 shrink-0" />
            <span>Proxy</span>
          </button>

          <button
            type="button"
            onClick={() => setPanelView('vault')}
            className={`inline-flex items-center justify-center gap-1 rounded-md px-1 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
              panelView === 'vault'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <KeyRound className="h-3 w-3 shrink-0" />
            <span>Llaves</span>
          </button>
        </div>
      </div>

      {panelView === 'vault' ? (
        <PcVaultPanel
          isAuthenticated={isAuthenticated}
          activeUserName={activeUserName}
          onRequireAuth={onRequireAuth}
          onSecretUpdated={() => {
            if (isAuthenticated === false) return;
            if (currentOllamaUrl.trim()) {
              void runOllamaProbe(currentOllamaUrl, currentConnectionMode);
            }
            if (probeTarget.profile.baseUrl.trim()) {
              void runWebserviceProbeForTarget({
                key: probeTarget.key,
                savedConnectorId: probeTarget.savedConnector?.id,
                cacheKey: probeTargetCacheKey,
                profile: probeTarget.profile,
              });
            }
          }}
        />
      ) : panelView === 'proxy' ? (
        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          {/* Universal API, Model & Platform Connector (Strictly Isolated Per Connector) */}
          <section className="pi-neon-subtle rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Network className="h-4 w-4 text-blue-600 dark:text-cyan-400 shrink-0" />
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  Conector Universal (Aislado por API)
                </h3>
              </div>
              {(config.aiProvider === 'webservice' || config.aiProvider === 'oneai') && (
                <span className="font-mono text-[10px] font-medium text-emerald-700 dark:text-emerald-400 shrink-0">
                  {config.aiProvider === 'oneai' ? 'One AI activo' : 'Webservice activo'}
                </span>
              )}
            </div>

            <div className="rounded-lg border border-slate-200/80 bg-slate-50/80 px-2.5 py-2 text-[11px] leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
              <span className="font-semibold text-slate-800 dark:text-slate-100">
                Flujo rápido (cada API es independiente):
              </span>{' '}
              1. Guarda tu API key en <strong>Llaves</strong> · 2. Elige plataforma, URL y modelo y pulsa{' '}
              <strong>Probar</strong> · 3. Usa <strong>Guardar nueva</strong> (conserva todas las anteriores) o{' '}
              <strong>Usar este conector en el chat</strong>.
            </div>

            {/* Isolated Scope Switcher: One AI vs Webservice */}
            <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-950">
              <button
                type="button"
                onClick={() => setEditingScope('oneai')}
                className={`rounded px-2 py-1 text-[11px] font-medium transition-colors truncate ${
                  editingScope === 'oneai'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                One AI (independiente)
              </button>
              <button
                type="button"
                onClick={() => setEditingScope('webservice')}
                className={`rounded px-2 py-1 text-[11px] font-medium transition-colors truncate ${
                  editingScope === 'webservice'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                Webservice / Otras APIs
              </button>
            </div>

            {savedConnectors.length > 0 && (
              <label className="block">
                <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  Selector de APIs configuradas (individuales)
                </span>
                <select
                  aria-label="Seleccionar API guardada o nuevo borrador"
                  value={
                    editingConnector.savedConnector
                      ? `saved:${editingConnector.savedConnector.id}`
                      : '__draft__'
                  }
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === '__draft__') {
                      setUnlockedSavedEditId(null);
                      onUpdateConfig({ activeSavedConnectorId: '' });
                      return;
                    }
                    if (val.startsWith('saved:')) {
                      const id = val.slice('saved:'.length);
                      const conn = savedConnectors.find((c) => c.id === id);
                      if (!conn) return;
                      const scope = conn.platform === 'oneai' ? 'oneai' : 'webservice';
                      setUnlockedSavedEditId(null);
                      setEditingScope(scope);
                      onUpdateConfig({
                        aiProvider: scope,
                        activeSavedConnectorId: conn.id,
                        ...(conn.platform !== 'oneai'
                          ? { webservicePlatform: conn.platform }
                          : {}),
                      });
                    }
                  }}
                  className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="__draft__">
                    Nuevo borrador ({currentWsPlatform})
                  </option>
                  {savedConnectors.map((conn) => (
                    <option key={conn.id} value={`saved:${conn.id}`}>
                      {conn.name} · {conn.model || 'REST'}
                      {conn.secretEnvVar && conn.secretEnvVar !== 'NONE'
                        ? ` · [${conn.secretEnvVar}]`
                        : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {editingConnector.savedConnector && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-blue-200 bg-blue-50/70 px-2.5 py-1.5 text-[11px] text-blue-900 dark:border-cyan-900/60 dark:bg-cyan-950/30 dark:text-cyan-200">
                <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                  {unlockedSavedEditId === editingConnector.savedConnector.id ? (
                    <Unlock className="h-3 w-3 shrink-0 text-amber-600 dark:text-amber-400" />
                  ) : (
                    <Lock className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  )}
                  <span className="truncate">
                    {unlockedSavedEditId === editingConnector.savedConnector.id
                      ? 'Editando guardado:'
                      : 'Protegido:'}{' '}
                    <strong>{editingConnector.savedConnector.name}</strong>
                  </span>
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setUnlockedSavedEditId((prev) =>
                        prev === editingConnector.savedConnector?.id
                          ? null
                          : editingConnector.savedConnector?.id || null,
                      )
                    }
                    className="text-[10px] font-medium underline hover:opacity-80 whitespace-nowrap"
                  >
                    {unlockedSavedEditId === editingConnector.savedConnector.id
                      ? 'Guardar / Bloquear'
                      : 'Editar este'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setUnlockedSavedEditId(null);
                      onUpdateConfig({ activeSavedConnectorId: '' });
                    }}
                    className="inline-flex items-center gap-0.5 text-[10px] font-medium underline hover:opacity-80 whitespace-nowrap"
                  >
                    <Plus className="h-2.5 w-2.5" />
                    <span>Nueva API</span>
                  </button>
                </div>
              </div>
            )}

            {editingConnector.savedConnector &&
              unlockedSavedEditId === editingConnector.savedConnector.id && (
                <div className="flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50/60 p-2 dark:border-amber-900/50 dark:bg-amber-950/20">
                  <input
                    type="text"
                    value={connectorEditNameDraft}
                    onChange={(e) => setConnectorEditNameDraft(e.target.value)}
                    placeholder="Nombre de esta API guardada"
                    className="min-w-0 flex-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const targetSaved = editingConnector.savedConnector;
                      if (!targetSaved) return;
                      const finalName =
                        connectorEditNameDraft.trim() || targetSaved.name;
                      const updatedList = savedConnectors.map((c) =>
                        c.id === targetSaved.id ? { ...c, name: finalName } : c,
                      );
                      onUpdateConfig({ savedConnectors: updatedList });
                      setUnlockedSavedEditId(null);
                      setSavedConnectorsNotice(
                        `Cambios guardados en "${finalName}" de forma aislada.`,
                      );
                    }}
                    className="inline-flex items-center gap-1 rounded bg-amber-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-amber-700 whitespace-nowrap shrink-0"
                  >
                    <Check className="h-3 w-3" />
                    <span>Guardar cambios</span>
                  </button>
                </div>
              )}

            {savedConnectorsNotice && (
              <p className="rounded-md border border-emerald-200 bg-emerald-50/70 px-2.5 py-1.5 text-[11px] text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
                {savedConnectorsNotice}
              </p>
            )}

            <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-950">
              {UNIVERSAL_PLATFORM_CATALOG.map((item) => {
                const isSelected =
                  !editingConnector.savedConnector &&
                  currentWsPlatform === item.platform &&
                  currentWsUrl.toLowerCase().includes(
                    item.defaultUrl.replace(/^https?:\/\//, '').split('/')[0].toLowerCase(),
                  );
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      const targetSlot = getConnectorConfig(config, item.platform);
                      const sameUrl =
                        targetSlot.baseUrl.replace(/\/+$/, '').toLowerCase() ===
                        item.defaultUrl.replace(/\/+$/, '').toLowerCase();
                      const patch = patchIsolatedConnector(
                        config,
                        item.platform,
                        {
                          baseUrl: item.defaultUrl,
                          model: item.defaultModel,
                          secretEnvVar: item.recommendedEnvVar,
                          customPath: '',
                          discoveredModels: sameUrl ? targetSlot.discoveredModels : [],
                        },
                        { syncLegacyMirrors: item.platform !== 'oneai' },
                      );
                      setEditingScope(item.platform === 'oneai' ? 'oneai' : 'webservice');
                      onUpdateConfig({
                        ...patch,
                        activeSavedConnectorId: '',
                        ...(item.platform !== 'oneai'
                          ? { webservicePlatform: item.platform }
                          : {}),
                      });
                    }}
                    className={`rounded px-2 py-1 text-[11px] font-medium transition-colors truncate ${
                      isSelected
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>

            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {UNIVERSAL_PLATFORM_CATALOG.find(
                (p) =>
                  p.platform === currentWsPlatform &&
                  currentWsUrl
                    .toLowerCase()
                    .includes(p.defaultUrl.replace(/^https?:\/\//, '').split('/')[0].toLowerCase()),
              )?.description ||
                WEBSERVICE_PLATFORM_PRESETS.find((p) => p.id === currentWsPlatform)
                  ?.description ||
                'Conecta cualquier modelo o API sin alterar la configuración de otros conectores.'}
            </p>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!guardAuth('probar la conexión del webservice')) return;
                void runWebserviceProbeForTarget({
                  key: editingConnector.key,
                  savedConnectorId: editingConnector.savedConnector?.id,
                  cacheKey: editingConnector.cacheKey,
                  profile: editingConnector.profile,
                });
              }}
              className="space-y-2"
            >
              <label className="block">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Protocolo de API (slot independiente)
                </span>
                <select
                  aria-label="Protocolo de API"
                  value={currentWsPlatform}
                  onChange={(e) => {
                    const nextP = e.target.value as WebservicePlatform;
                    if (editingConnector.savedConnector) {
                      patchEditingConnector({ platform: nextP });
                      return;
                    }
                    setEditingScope(nextP === 'oneai' ? 'oneai' : 'webservice');
                    if (nextP === 'oneai') {
                      onUpdateConfig({ activeSavedConnectorId: '' });
                    } else {
                      const patch = patchIsolatedConnector(
                        config,
                        nextP,
                        {},
                        { syncLegacyMirrors: true },
                      );
                      onUpdateConfig({
                        ...patch,
                        activeSavedConnectorId: '',
                        webservicePlatform: nextP,
                      });
                    }
                  }}
                  className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="oneai">One AI (OpenAI /v1/chat/completions)</option>
                  <option value="anthropic">Anthropic (/v1/messages)</option>
                  <option value="openai-compat">OpenAI-Compatible (/v1/chat/completions)</option>
                  <option value="lmstudio">LM Studio (/v1/chat/completions)</option>
                  <option value="openwebui">Open WebUI (/api/chat/completions)</option>
                  <option value="custom-rest">Web / REST Personalizado</option>
                </select>
              </label>

              <label className="block">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  URL Base o Endpoint
                </span>
                <div className="mt-1 flex items-center gap-1.5">
                  <input
                    type="url"
                    value={currentWsUrl}
                    onChange={(e) => patchEditingConnector({ baseUrl: e.target.value })}
                    placeholder={
                      currentWsPlatform === 'oneai'
                        ? 'https://api.oneaiapikey.com/v1'
                        : 'https://api.openai.com/v1'
                    }
                    className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={editingWsChecking}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${editingWsChecking ? 'animate-spin' : ''}`}
                    />
                    <span>Probar</span>
                  </button>
                </div>
              </label>

              {currentWsPlatform === 'custom-rest' && (
                <label className="block">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Ruta adicional opcional (ej. /v1/agent)
                  </span>
                  <input
                    type="text"
                    value={currentWsCustomPath}
                    onChange={(e) =>
                      patchEditingConnector({ customPath: e.target.value })
                    }
                    placeholder="/chat"
                    className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                  />
                </label>
              )}

              <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-950/60">
                <WebserviceModelSelector
                  config={config}
                  targetKey={editingConnector.key}
                  savedConnectorId={editingConnector.savedConnector?.id}
                  discoveredModels={editingWsProbe?.models}
                  probeResult={editingWsProbe}
                  isProbing={editingWsChecking}
                  compact={false}
                  onUpdateConfig={onUpdateConfig}
                  onSelectTargetKey={(k) =>
                    setEditingScope(k === 'oneai' ? 'oneai' : 'webservice')
                  }
                  onProbeModels={() => {
                    if (!guardAuth('consultar modelos disponibles de esta API')) return;
                    void runWebserviceProbeForTarget({
                      key: editingConnector.key,
                      savedConnectorId: editingConnector.savedConnector?.id,
                      cacheKey: editingConnector.cacheKey,
                      profile: editingConnector.profile,
                    });
                  }}
                />
              </div>

              <label className="block">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Identificador de modelo (edición manual)
                </span>
                <input
                  type="text"
                  value={currentWsModel}
                  onChange={(e) => patchEditingConnector({ model: e.target.value })}
                  placeholder={ONEAI_PRESET.defaultModel}
                  className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                />
              </label>

              {(() => {
                const activeVaultNames = vaultSecretsMap
                  .filter((s) => s.configured)
                  .map((s) => s.name);
                const activeVaultSet = new Set(activeVaultNames);
                const standardRemaining = SECRET_ENV_VAR_SUGGESTIONS.filter(
                  (s) => !activeVaultSet.has(s),
                );
                const normalizedSecretName = currentWsSecretEnv.trim().toUpperCase();
                const isKnownInDropdown =
                  normalizedSecretName === '' ||
                  normalizedSecretName === 'NONE' ||
                  activeVaultSet.has(normalizedSecretName) ||
                  standardRemaining.includes(
                    normalizedSecretName as (typeof SECRET_ENV_VAR_SUGGESTIONS)[number],
                  );
                const isSecretActiveInVault = Boolean(
                  normalizedSecretName &&
                    normalizedSecretName !== 'NONE' &&
                    activeVaultSet.has(normalizedSecretName),
                );
                const mergedNetworkSuggestions = Array.from(
                  new Set([...activeVaultNames, ...SECRET_ENV_VAR_SUGGESTIONS]),
                );

                return (
                  <>
                    <div className="space-y-1.5">
                      <label className="block">
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          Variable de clave en Bóveda / Llaves (solo esta API)
                        </span>
                        <div className="mt-1 flex items-center gap-1.5">
                          <select
                            aria-label="Seleccionar variable secreta"
                            value={
                              normalizedSecretName === 'NONE'
                                ? 'NONE'
                                : normalizedSecretName || ''
                            }
                            onChange={(e) => {
                              const val = e.target.value;
                              if (val === '__custom__') {
                                setInlineSecretOpen(true);
                                return;
                              }
                              patchEditingConnector({ secretEnvVar: val });
                            }}
                            className="w-1/2 rounded-md border border-slate-200 bg-white px-2 py-1.5 font-mono text-[11px] text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                          >
                            <option value="">Auto por dominio</option>
                            <option value="NONE">Sin API key (NONE)</option>
                            {activeVaultNames.length > 0 && (
                              <optgroup label="Tus llaves guardadas (activas)">
                                {activeVaultNames.map((envName) => (
                                  <option key={envName} value={envName}>
                                    {envName} (activa)
                                  </option>
                                ))}
                              </optgroup>
                            )}
                            <optgroup label="Variables estándar">
                              {standardRemaining.map((envName) => (
                                <option key={envName} value={envName}>
                                  {envName}
                                </option>
                              ))}
                            </optgroup>
                            {!isKnownInDropdown && normalizedSecretName && (
                              <option value={normalizedSecretName}>
                                {normalizedSecretName} (asignada)
                              </option>
                            )}
                            <option value="__custom__">+ Nueva variable...</option>
                          </select>
                          <input
                            type="text"
                            value={currentWsSecretEnv}
                            onChange={(e) =>
                              patchEditingConnector({
                                secretEnvVar: e.target.value
                                  .toUpperCase()
                                  .replace(/[^A-Z0-9_]/g, ''),
                              })
                            }
                            placeholder="ITERA_API_KEY"
                            className="w-1/2 rounded-md border border-slate-200 bg-white px-2 py-1.5 font-mono text-[11px] text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                          />
                        </div>
                      </label>

                      {normalizedSecretName && normalizedSecretName !== 'NONE' && (
                        <div className="rounded-md border border-slate-200/80 bg-slate-50/70 px-2 py-1.5 text-[10px] space-y-1.5 dark:border-slate-800 dark:bg-slate-950/60">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`font-medium truncate ${
                                isSecretActiveInVault
                                  ? 'text-emerald-700 dark:text-emerald-300'
                                  : 'text-amber-700 dark:text-amber-300'
                              }`}
                            >
                              {isSecretActiveInVault
                                ? `✓ Clave "${normalizedSecretName}" guardada en tu bóveda`
                                : `Falta guardar el valor secreto de "${normalizedSecretName}"`}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setInlineSecretOpen((v) => !v);
                                setInlineSecretFeedback(null);
                              }}
                              className="inline-flex items-center gap-1 font-medium text-blue-600 hover:underline dark:text-cyan-400 whitespace-nowrap shrink-0"
                            >
                              <KeyRound className="h-3 w-3" />
                              <span>
                                {inlineSecretOpen
                                  ? 'Ocultar'
                                  : isSecretActiveInVault
                                    ? 'Actualizar llave'
                                    : 'Guardar llave aquí'}
                              </span>
                            </button>
                          </div>

                          {inlineSecretOpen && (
                            <div className="flex items-center gap-1.5">
                              <div className="relative flex-1">
                                <input
                                  type={inlineSecretShow ? 'text' : 'password'}
                                  value={inlineSecretDraft}
                                  onChange={(e) => setInlineSecretDraft(e.target.value)}
                                  placeholder={`Pega tu clave para ${normalizedSecretName}...`}
                                  autoComplete="off"
                                  spellCheck={false}
                                  className="w-full rounded border border-slate-200 bg-white py-1 pl-2 pr-7 font-mono text-[10px] text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                                />
                                <button
                                  type="button"
                                  aria-label={inlineSecretShow ? 'Ocultar clave' : 'Mostrar clave'}
                                  onClick={() => setInlineSecretShow((v) => !v)}
                                  className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                                >
                                  {inlineSecretShow ? (
                                    <EyeOff className="h-3 w-3" />
                                  ) : (
                                    <Eye className="h-3 w-3" />
                                  )}
                                </button>
                              </div>
                              <button
                                type="button"
                                disabled={inlineSecretBusy || !inlineSecretDraft.trim()}
                                onClick={async () => {
                                  if (!guardAuth(`guardar ${normalizedSecretName} en tu bóveda`)) {
                                    return;
                                  }
                                  setInlineSecretBusy(true);
                                  setInlineSecretFeedback(null);
                                  try {
                                    await savePcVaultSecret(
                                      normalizedSecretName,
                                      inlineSecretDraft.trim(),
                                      { isLocalVaultWritable: vaultWritableOnPc },
                                    );
                                    setInlineSecretDraft('');
                                    setInlineSecretShow(false);
                                    setInlineSecretOpen(false);
                                    window.dispatchEvent(new CustomEvent('pi:vault-updated'));
                                    await refreshVaultSecrets();
                                    setInlineSecretFeedback({
                                      ok: true,
                                      text: `${normalizedSecretName} cifrada y asignada a esta API.`,
                                    });
                                  } catch (err) {
                                    setInlineSecretFeedback({
                                      ok: false,
                                      text:
                                        err instanceof Error
                                          ? err.message
                                          : `No se pudo guardar ${normalizedSecretName}.`,
                                    });
                                  } finally {
                                    setInlineSecretBusy(false);
                                  }
                                }}
                                className="rounded bg-blue-600 px-2.5 py-1 text-[10px] font-medium text-white hover:bg-blue-700 disabled:opacity-40 whitespace-nowrap shrink-0"
                              >
                                {inlineSecretBusy ? 'Guardando...' : 'Guardar clave'}
                              </button>
                            </div>
                          )}

                          {inlineSecretFeedback && (
                            <p
                              className={
                                inlineSecretFeedback.ok
                                  ? 'text-emerald-700 dark:text-emerald-300'
                                  : 'text-rose-600 dark:text-rose-400'
                              }
                            >
                              {inlineSecretFeedback.text}
                            </p>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Isolated per-connector Proxy & Headers */}
                    <ConnectorNetworkEditor
                      title={`Red y cabeceras · ${editingConnector.savedConnector?.name || currentWsPlatform}`}
                      proxyMode={editingConnector.profile.proxyMode || 'inherit'}
                      proxyUrl={editingConnector.profile.proxyUrl || ''}
                      headers={editingConnector.profile.headers || []}
                      globalProxyEnabled={Boolean(config.proxyEnabled)}
                      globalProxyUrl={config.corporateProxyUrl}
                      secretEnvSuggestions={mergedNetworkSuggestions}
                      defaultSecretEnv={
                        currentWsSecretEnv && currentWsSecretEnv !== 'NONE'
                          ? currentWsSecretEnv
                          : currentWsPlatform === 'oneai'
                            ? 'ONEAI_API_KEY'
                            : currentWsPlatform === 'anthropic'
                              ? 'ANTHROPIC_API_KEY'
                              : 'WEBSERVICE_API_KEY'
                      }
                      onChange={(netPatch) => patchEditingConnector(netPatch)}
                    />
                  </>
                );
              })()}
            </form>

            {editingWsProbe && (
              <div
                className={`rounded-lg border p-2 text-[11px] ${
                  editingWsProbe.ok
                    ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200'
                    : 'border-amber-200 bg-amber-50/70 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2 font-medium">
                  <span>
                    {editingWsProbe.ok
                      ? `Conectado · ${editingWsProbe.models.length} modelo(s)${editingWsProbe.proxyActive ? ' · Proxy' : ''}`
                      : 'Error al conectar plataforma'}
                  </span>
                  <span className="font-mono tabular-nums">{editingWsProbe.latencyMs} ms</span>
                </div>
                <p className="mt-1 text-[10px] opacity-85 truncate" title={editingWsProbe.endpoint}>
                  Ruta: <span className="font-mono">{editingWsProbe.endpoint}</span>
                </p>
                {editingWsProbe.hasApiKey !== undefined && (
                  <p className="mt-0.5 text-[10px] opacity-85">
                    {editingWsProbe.hasApiKey
                      ? `Clave activa (${editingWsProbe.secretSource || 'servidor'}).`
                      : `Sin clave detectada (${editingWsProbe.secretSource || currentWsSecretEnv || 'Settings > Secrets'}).`}
                  </p>
                )}
                {!editingWsProbe.ok && editingWsProbe.error && (
                  <p className="mt-1 opacity-90">{editingWsProbe.error}</p>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() =>
                onUpdateConfig({
                  aiProvider: editingScope === 'oneai' ? 'oneai' : 'webservice',
                  ...(editingConnector.savedConnector
                    ? { activeSavedConnectorId: editingConnector.savedConnector.id }
                    : {
                        activeSavedConnectorId: '',
                        ...(editingConnector.key !== 'oneai'
                          ? { webservicePlatform: editingConnector.key }
                          : {}),
                      }),
                })
              }
              className={`w-full rounded-md px-3 py-2 text-xs font-medium transition-colors ${
                (config.aiProvider === 'oneai' && editingScope === 'oneai') ||
                (config.aiProvider === 'webservice' &&
                  editingScope === 'webservice' &&
                  (editingConnector.savedConnector
                    ? config.activeSavedConnectorId === editingConnector.savedConnector.id
                    : !config.activeSavedConnectorId))
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                  : 'bg-slate-900 text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500'
              }`}
            >
              {(config.aiProvider === 'oneai' && editingScope === 'oneai') ||
              (config.aiProvider === 'webservice' &&
                editingScope === 'webservice' &&
                (editingConnector.savedConnector
                  ? config.activeSavedConnectorId === editingConnector.savedConnector.id
                  : !config.activeSavedConnectorId))
                ? 'Conector activo en el chat'
                : 'Usar este conector en el chat'}
            </button>

            {/* Save independent reusable platform connector (preserves all existing N connections) */}
            <div className="rounded-lg border border-blue-200/80 bg-blue-50/40 p-2.5 space-y-2 dark:border-cyan-900/50 dark:bg-cyan-950/20">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-semibold text-slate-800 dark:text-slate-100">
                  Guardar API configurada ({savedConnectors.length} guardadas)
                </span>
                {editingConnector.savedConnector && (
                  <button
                    type="button"
                    onClick={() => {
                      setUnlockedSavedEditId(null);
                      setConnectorNameDraft('');
                      onUpdateConfig({ activeSavedConnectorId: '' });
                      setSavedConnectorsNotice(
                        'Modo borrador limpio listo para parametrizar otra API.',
                      );
                    }}
                    className="inline-flex items-center gap-1 text-[10px] font-medium text-blue-600 hover:underline dark:text-cyan-400 whitespace-nowrap"
                  >
                    <Plus className="h-3 w-3" />
                    <span>Nueva parametrización</span>
                  </button>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="block">
                  <span className="text-[10px] text-slate-600 dark:text-slate-400">
                    Nombre asignado a la nueva API (aparecerá en el selector del chat)
                  </span>
                  <input
                    type="text"
                    value={connectorNameDraft}
                    onChange={(e) => setConnectorNameDraft(e.target.value)}
                    placeholder="ej. Itera API o Claude Prod"
                    className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    if (!guardAuth('guardar una nueva conexión API')) return;
                    const cleanBaseUrl = currentWsUrl.trim();
                    if (!/^https?:\/\//i.test(cleanBaseUrl)) {
                      setSavedConnectorsNotice(
                        'Ingresa una URL válida (http:// o https://) antes de guardar la API.',
                      );
                      return;
                    }
                    const fallbackName = (() => {
                      try {
                        const host = new URL(cleanBaseUrl).hostname.replace(/^www\./, '');
                        return `${host}${currentWsModel ? ` · ${currentWsModel}` : ''}`;
                      } catch {
                        return `${currentWsPlatform} · ${currentWsModel || 'API'}`;
                      }
                    })();
                    const finalName = connectorNameDraft.trim() || fallbackName;
                    const created: ApiConnectorProfile = createConnectorProfile({
                      name: finalName,
                      platform: currentWsPlatform,
                      baseUrl: cleanBaseUrl,
                      model: currentWsModel.trim() || 'default',
                      secretEnvVar: currentWsSecretEnv || undefined,
                      customPath: currentWsCustomPath || undefined,
                      discoveredModels: editingConnector.profile.discoveredModels,
                      proxyMode: editingConnector.profile.proxyMode,
                      proxyUrl: editingConnector.profile.proxyUrl,
                      headers: editingConnector.profile.headers,
                    });
                    const nextList = [created, ...savedConnectors];
                    setUnlockedSavedEditId(null);
                    onUpdateConfig({
                      savedConnectors: nextList,
                      activeSavedConnectorId: created.id,
                      aiProvider:
                        created.platform === 'oneai' ? 'oneai' : 'webservice',
                      ...(created.platform !== 'oneai'
                        ? { webservicePlatform: created.platform }
                        : {}),
                    });
                    setEditingScope(created.platform === 'oneai' ? 'oneai' : 'webservice');
                    setConnectorNameDraft('');
                    setSavedConnectorsNotice(
                      `API "${created.name}" guardada de forma independiente (#${nextList.length}) con llave ${created.secretEnvVar || 'Auto'} y activa en el selector.`,
                    );
                  }}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Guardar nueva API</span>
                </button>
              </div>

              {savedConnectors.length > 4 && (
                <input
                  type="search"
                  value={savedConnectorsSearch}
                  onChange={(e) => setSavedConnectorsSearch(e.target.value)}
                  placeholder={`Filtrar ${savedConnectors.length} APIs guardadas...`}
                  className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                />
              )}

              {savedConnectors.length > 0 && (
                <div className="space-y-1 max-h-56 overflow-y-auto pr-0.5">
                  {savedConnectors
                    .filter((conn) => {
                      const q = savedConnectorsSearch.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        conn.name.toLowerCase().includes(q) ||
                        conn.model.toLowerCase().includes(q) ||
                        conn.platform.toLowerCase().includes(q) ||
                        conn.baseUrl.toLowerCase().includes(q) ||
                        (conn.secretEnvVar || '').toLowerCase().includes(q)
                      );
                    })
                    .map((conn) => {
                      const isActiveSaved = config.activeSavedConnectorId === conn.id;
                      const isEditingThis = unlockedSavedEditId === conn.id;
                      return (
                        <div
                          key={conn.id}
                          className={`flex items-center justify-between gap-1.5 rounded-md border px-2 py-1.5 text-[11px] ${
                            isActiveSaved
                              ? 'border-blue-500 bg-blue-50/70 dark:border-cyan-500 dark:bg-cyan-950/30'
                              : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              const scope =
                                conn.platform === 'oneai' ? 'oneai' : 'webservice';
                              setUnlockedSavedEditId(null);
                              setEditingScope(scope);
                              onUpdateConfig({
                                aiProvider: scope,
                                activeSavedConnectorId: conn.id,
                                ...(conn.platform !== 'oneai'
                                  ? { webservicePlatform: conn.platform }
                                  : {}),
                              });
                              if (isAuthenticated !== false) {
                                void runWebserviceProbeForTarget({
                                  key: conn.platform,
                                  savedConnectorId: conn.id,
                                  cacheKey: `saved:${conn.id}`,
                                  profile: savedProfileToIsolated(conn),
                                });
                              }
                            }}
                            title={`${conn.platform} · ${conn.baseUrl} · Llave: ${conn.secretEnvVar || 'Auto'}`}
                            className="min-w-0 flex-1 text-left truncate text-slate-800 hover:text-blue-600 dark:text-slate-200 dark:hover:text-cyan-400"
                          >
                            <span className="font-semibold block truncate">
                              {conn.name}
                            </span>
                            <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 block truncate">
                              {conn.model || 'REST'} · {conn.secretEnvVar || 'Auto'}
                            </span>
                          </button>
                          <button
                            type="button"
                            title={
                              isEditingThis
                                ? 'Bloquear edición directa'
                                : `Editar parámetros de ${conn.name}`
                            }
                            aria-label={`Editar ${conn.name}`}
                            onClick={() => {
                              const scope =
                                conn.platform === 'oneai' ? 'oneai' : 'webservice';
                              setEditingScope(scope);
                              onUpdateConfig({
                                aiProvider: scope,
                                activeSavedConnectorId: conn.id,
                                ...(conn.platform !== 'oneai'
                                  ? { webservicePlatform: conn.platform }
                                  : {}),
                              });
                              setUnlockedSavedEditId((prev) =>
                                prev === conn.id ? null : conn.id,
                              );
                            }}
                            className={`rounded p-0.5 transition-colors ${
                              isEditingThis
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-slate-400 hover:text-blue-600 dark:hover:text-cyan-400'
                            }`}
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Eliminar ${conn.name}`}
                            onClick={() => {
                              if (unlockedSavedEditId === conn.id) {
                                setUnlockedSavedEditId(null);
                              }
                              onUpdateConfig({
                                savedConnectors: savedConnectors.filter(
                                  (c) => c.id !== conn.id,
                                ),
                                ...(config.activeSavedConnectorId === conn.id
                                  ? { activeSavedConnectorId: '' }
                                  : {}),
                              });
                            }}
                            className="rounded p-0.5 text-slate-400 hover:text-rose-600"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      );
                    })}
                </div>
              )}
            </div>

            <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              Guarda cada API key en <strong>Settings &gt; Secrets</strong> (ej.{' '}
              <code className="font-mono">ONEAI_API_KEY</code>,{' '}
              <code className="font-mono">OPENAI_API_KEY</code>,{' '}
              <code className="font-mono">ANTHROPIC_API_KEY</code>). Cada conector lee únicamente su propia clave sin mezclarse con los demás.
            </p>

            {/* Live Integration Snippet */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1 rounded bg-slate-100 p-0.5 dark:bg-slate-950">
                  {(['curl', 'js', 'python'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setWsSnippetTab(t)}
                      className={`rounded px-2 py-0.5 text-[10px] font-medium ${
                        wsSnippetTab === t
                          ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                          : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                      }`}
                    >
                      {t === 'curl' ? 'cURL' : t === 'js' ? 'JS' : 'Python'}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    const snippet = buildConnectorCodeSnippet({
                      tab: wsSnippetTab,
                      platform: currentWsPlatform,
                      baseUrl: currentWsUrl,
                      model: currentWsModel,
                      secretEnvVar: currentWsSecretEnv,
                      customPath: currentWsCustomPath,
                    });
                    try {
                      await navigator.clipboard.writeText(snippet);
                      setCopiedWsSnippet(true);
                      window.setTimeout(() => setCopiedWsSnippet(false), 1500);
                    } catch {
                      // ignore
                    }
                  }}
                  className="inline-flex items-center gap-1 text-[10px] font-medium text-blue-600 dark:text-cyan-400"
                >
                  {copiedWsSnippet ? (
                    <Check className="h-3 w-3 text-emerald-500" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  <span>{copiedWsSnippet ? 'Copiado' : 'Copiar código'}</span>
                </button>
              </div>
              <pre className="overflow-x-auto rounded-lg bg-slate-900 p-2.5 font-mono text-[10px] leading-relaxed text-slate-100">
                {buildConnectorCodeSnippet({
                  tab: wsSnippetTab,
                  platform: currentWsPlatform,
                  baseUrl: currentWsUrl,
                  model: currentWsModel,
                  secretEnvVar: currentWsSecretEnv,
                  customPath: currentWsCustomPath,
                })}
              </pre>
            </div>
          </section>

          {/* Dynamic CORPORATE_PROXY_URL & Auth Headers Config */}
          <CorporateProxyAuthCard
            config={config}
            ollamaChecking={ollamaChecking}
            ollamaProbe={ollamaProbe}
            onRequireAuth={onRequireAuth}
            onUpdateConfig={onUpdateConfig}
            onTestOllamaWithProxy={(proxyOverride) =>
              void runOllamaProbe(currentOllamaUrl, 'proxy', proxyOverride ?? '')
            }
          />
        </div>
      ) : panelView === 'ollama' ? (
        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          <LocalModelsReaderCard
            config={config}
            isAuthenticated={isAuthenticated}
            onRequireAuth={onRequireAuth}
            onUpdateConfig={onUpdateConfig}
            onOllamaActivated={(baseUrl) => {
              if (isAuthenticated !== false) {
                void runOllamaProbe(baseUrl, currentConnectionMode);
              }
            }}
          />

          {/* Endpoint Config & Connection Tester */}
          <section className="pi-neon-subtle rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Server className="h-4 w-4 text-blue-600 dark:text-cyan-400" />
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Servidor Ollama (aislado)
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

            <div className="rounded-lg border border-slate-200/80 bg-slate-50/80 px-2.5 py-2 text-[11px] leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
              <strong>Cómo conectar Ollama:</strong> 1. Elige <code className="font-mono">localhost:11434</code> (local gratis) · 2. Pulsa{' '}
              <strong>Probar</strong> para detectar modelos · 3. Selecciona tu modelo abajo para activarlo en el chat.
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!guardAuth('probar la conexión con el servidor Ollama')) return;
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
                  { url: 'https://ollama.com', label: 'ollama.com (Cloud/Pago)' },
                ].map((preset) => (
                  <button
                    key={preset.url}
                    type="button"
                    onClick={() => {
                      onUpdateConfig({ ollamaUrl: preset.url });
                      if (isAuthenticated !== false) {
                        void runOllamaProbe(preset.url);
                      }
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
                        if (isAuthenticated !== false) {
                          void runOllamaProbe(currentOllamaUrl, opt.id);
                        }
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

              <label className="block">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Variable secreta para Ollama (aislada)
                </span>
                <div className="mt-1 flex items-center gap-1.5">
                  <select
                    aria-label="Variable secreta de Ollama"
                    value={
                      effectiveOllama.secretEnvVar === 'OLLAMA_API_KEY'
                        ? 'OLLAMA_API_KEY'
                        : effectiveOllama.secretEnvVar === 'NONE'
                          ? 'NONE'
                          : effectiveOllama.secretEnvVar
                            ? '__custom__'
                            : 'OLLAMA_API_KEY'
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === '__custom__') return;
                      onUpdateConfig({ ollamaSecretEnvVar: val });
                    }}
                    className="w-1/2 rounded-md border border-slate-200 bg-white px-2 py-1.5 font-mono text-[11px] text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="OLLAMA_API_KEY">OLLAMA_API_KEY</option>
                    <option value="NONE">Sin API key (local)</option>
                    <option value="__custom__">Personalizada...</option>
                  </select>
                  <input
                    type="text"
                    value={effectiveOllama.secretEnvVar}
                    onChange={(e) =>
                      onUpdateConfig({
                        ollamaSecretEnvVar: e.target.value
                          .toUpperCase()
                          .replace(/[^A-Z0-9_]/g, ''),
                      })
                    }
                    placeholder="OLLAMA_API_KEY"
                    className="w-1/2 rounded-md border border-slate-200 bg-white px-2 py-1.5 font-mono text-[11px] text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </label>

              <ConnectorNetworkEditor
                title="Red y cabeceras aisladas (solo Ollama)"
                proxyMode={effectiveOllama.proxyMode}
                proxyUrl={effectiveOllama.proxyUrl}
                headers={effectiveOllama.headers}
                globalProxyEnabled={Boolean(config.proxyEnabled)}
                globalProxyUrl={config.corporateProxyUrl}
                defaultSecretEnv={
                  effectiveOllama.secretEnvVar &&
                  effectiveOllama.secretEnvVar !== 'NONE'
                    ? effectiveOllama.secretEnvVar
                    : 'OLLAMA_API_KEY'
                }
                onChange={(netPatch) =>
                  onUpdateConfig({
                    ...(netPatch.proxyMode !== undefined
                      ? { ollamaProxyMode: netPatch.proxyMode }
                      : {}),
                    ...(netPatch.proxyUrl !== undefined
                      ? { ollamaProxyUrl: netPatch.proxyUrl }
                      : {}),
                    ...(netPatch.headers !== undefined
                      ? { ollamaHeaders: netPatch.headers }
                      : {}),
                  })
                }
              />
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
                  onClick={() => {
                    if (!guardAuth('refrescar la lista de modelos de Ollama')) return;
                    void runOllamaProbe(currentOllamaUrl);
                  }}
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
            <div className="pi-neon-subtle rounded-xl p-3">
              <LogoIdentityWidget
                customLogoUrl={config.customLogoDataUrl}
                onChangeLogo={(customLogoDataUrl) =>
                  onUpdateConfig({ customLogoDataUrl })
                }
              />
            </div>

            <div className="pi-neon-subtle rounded-xl p-3 space-y-3">
              <ThemePicker
                value={config.theme}
                onChange={(theme) => onUpdateConfig({ theme })}
                variant="compact"
              />
              <div className="border-t border-slate-200/70 pt-2.5 dark:border-slate-800/80 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                    Estilo de iconos superiores
                  </span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">
                    Incluye el engranaje
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 dark:border-slate-800 dark:bg-slate-950/70">
                  <button
                    type="button"
                    aria-pressed={(config.iconStyle || '3d') === '3d'}
                    onClick={() => onUpdateConfig({ iconStyle: '3d' })}
                    className={`rounded-md px-2 py-1.5 text-[11px] font-medium transition-colors ${
                      (config.iconStyle || '3d') === '3d'
                        ? 'bg-slate-900 text-white shadow-xs dark:bg-blue-600'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    3D Metálico
                  </button>
                  <button
                    type="button"
                    aria-pressed={config.iconStyle === 'flat'}
                    onClick={() => onUpdateConfig({ iconStyle: 'flat' })}
                    className={`rounded-md px-2 py-1.5 text-[11px] font-medium transition-colors ${
                      config.iconStyle === 'flat'
                        ? 'bg-slate-900 text-white shadow-xs dark:bg-blue-600'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    Clásico Plano
                  </button>
                </div>
              </div>
              <label className="flex items-center justify-between gap-2 border-t border-slate-200/70 pt-2.5 cursor-pointer dark:border-slate-800/80">
                <div>
                  <span className="block text-xs font-medium text-slate-800 dark:text-slate-200">
                    Navegación web e integraciones
                  </span>
                  <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                    Permite investigar internet, aprender y ejecutar APIs si das docs
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={config.webAgentEnabled !== false}
                  onChange={(e) =>
                    onUpdateConfig({ webAgentEnabled: e.target.checked })
                  }
                  className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                />
              </label>
              <label className="flex items-center justify-between gap-2 border-t border-slate-200/70 pt-2.5 cursor-pointer dark:border-slate-800/80">
                <div>
                  <span className="block text-xs font-medium text-slate-800 dark:text-slate-200">
                    Tema estático Negro Mate (Rendimiento)
                  </span>
                  <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                    Fondo negro mate y letras blancas sin brillos, neón ni animaciones
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={config.theme === 'matte-black'}
                  onChange={(e) => {
                    if (e.target.checked) {
                      try {
                        if (config.theme !== 'matte-black') {
                          localStorage.setItem('pi_prev_theme_before_matte', config.theme);
                        }
                      } catch {
                        // ignore
                      }
                      onUpdateConfig({
                        theme: 'matte-black',
                        lowGraphicsMode: true,
                        iconStyle: 'flat',
                      });
                    } else {
                      let restoreTheme = config.theme;
                      try {
                        const savedPrev = localStorage.getItem('pi_prev_theme_before_matte');
                        if (savedPrev && savedPrev !== 'matte-black') {
                          restoreTheme = savedPrev as typeof config.theme;
                        } else {
                          restoreTheme = 'dark';
                        }
                      } catch {
                        restoreTheme = 'dark';
                      }
                      onUpdateConfig({
                        theme: restoreTheme,
                        lowGraphicsMode: false,
                      });
                    }
                  }}
                  className="h-4 w-4 rounded border-slate-300 text-zinc-900 focus:ring-zinc-500"
                />
              </label>
              <label className="flex items-center justify-between gap-2 border-t border-slate-200/70 pt-2.5 cursor-pointer dark:border-slate-800/80">
                <div>
                  <span className="block text-xs font-medium text-slate-800 dark:text-slate-200">
                    Modo fluido (bajos recursos)
                  </span>
                  <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                    Desactiva animaciones neón, brillos, desenfoques, sondeos y 3D continuo
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(config.lowGraphicsMode)}
                  onChange={(e) =>
                    onUpdateConfig({ lowGraphicsMode: e.target.checked })
                  }
                  className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                />
              </label>
            </div>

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

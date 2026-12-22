import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AtSign,
  ChevronDown,
  Cpu,
  Globe,
  Paperclip,
  Plus,
  Search,
  Sparkles,
} from 'lucide-react';
import { apiFetch } from '../lib/activeUserSession';
import {
  getConnectorConfig,
  getEffectiveChatConnector,
  getEffectiveOllamaConfig,
  patchIsolatedConnector,
} from '../lib/connectorIsolation';
import { LOCAL_FREE_OLLAMA_PRESETS } from '../lib/ollamaClient';
import { CONFIGURED_WEBSERVICE_MODELS } from '../lib/universalApiConnector';
import type {
  AiProvider,
  PiControlConfig,
  ReasoningMode,
  VoiceLanguage,
} from '../types/pi';

interface ComposerActionsSelectorProps {
  disabled?: boolean;
  onTriggerMcp: () => void;
  onAttachFile: () => void;
  onOpenStudio?: () => void;
  studioLabel?: string;
  studioSubtitle?: string;
  onOpenWebIntegrate?: () => void;
  webLabel?: string;
  webSubtitle?: string;
  extraWebSearch?: {
    onToggleDrawer: () => void;
    autoWebResearch: boolean;
    onToggleAutoWeb: () => void;
  };
}

export function ComposerActionsSelector({
  disabled = false,
  onTriggerMcp,
  onAttachFile,
  onOpenStudio,
  studioLabel = 'Estudio',
  studioSubtitle = 'Imágenes, stickers, GIFs, video y MCP',
  onOpenWebIntegrate,
  webLabel = 'Web & Integrar',
  webSubtitle = 'Navegar documentación y ejecutar APIs',
  extraWebSearch,
}: ComposerActionsSelectorProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const runAndClose = (fn?: () => void) => {
    setOpen(false);
    fn?.();
  };

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        title="Funciones: @MCP, Adjuntar, Estudio, Web & Integrar"
        className="inline-flex min-h-[40px] sm:min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 sm:px-2.5 py-1.5 text-xs font-semibold text-slate-900 transition-colors hover:bg-slate-100 active:bg-slate-200 disabled:opacity-40 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 dark:active:bg-slate-700 whitespace-nowrap touch-manipulation"
      >
        <Plus className="h-4 w-4 sm:h-3.5 sm:w-3.5 shrink-0 text-slate-700 dark:text-slate-200" />
        <span>Funciones</span>
        <ChevronDown
          className={`h-3.5 w-3.5 sm:h-3 sm:w-3 shrink-0 text-slate-600 dark:text-slate-300 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <>
          <div
            aria-hidden="true"
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-40 bg-slate-950/35 sm:hidden"
          />
          <div
            role="menu"
            aria-label="Funciones del chat"
            className="pi-neon-card fixed inset-x-3 bottom-20 z-50 max-h-[65vh] overflow-y-auto overscroll-contain rounded-2xl border border-slate-300 bg-white p-2 shadow-2xl sm:absolute sm:inset-x-auto sm:bottom-full sm:left-0 sm:mb-2 sm:w-72 sm:rounded-xl sm:p-1.5 dark:border-slate-600 dark:bg-slate-900"
          >
            <div className="mb-1 flex items-center justify-between border-b border-slate-200 px-2.5 pb-1.5 pt-1 sm:hidden dark:border-slate-700">
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Funciones del chat
              </span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-md px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Cerrar
              </button>
            </div>

            <button
              type="button"
              role="menuitem"
              onClick={() => runAndClose(onTriggerMcp)}
              className="flex min-h-[46px] sm:min-h-[40px] w-full items-start gap-3 rounded-xl sm:rounded-lg px-3 py-2.5 sm:px-2.5 sm:py-2 text-left text-xs text-slate-900 transition-colors hover:bg-slate-100 active:bg-slate-200 dark:text-slate-100 dark:hover:bg-slate-800 dark:active:bg-slate-700 touch-manipulation"
            >
              <AtSign className="mt-0.5 h-4 w-4 shrink-0 text-slate-700 dark:text-slate-200" />
              <div className="min-w-0">
                <div className="font-semibold text-slate-900 dark:text-slate-100">@MCP</div>
                <div className="text-[11px] text-slate-600 dark:text-slate-300">
                  Invocar servidor o herramienta MCP
                </div>
              </div>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => runAndClose(onAttachFile)}
              className="flex min-h-[46px] sm:min-h-[40px] w-full items-start gap-3 rounded-xl sm:rounded-lg px-3 py-2.5 sm:px-2.5 sm:py-2 text-left text-xs text-slate-900 transition-colors hover:bg-slate-100 active:bg-slate-200 dark:text-slate-100 dark:hover:bg-slate-800 dark:active:bg-slate-700 touch-manipulation"
            >
              <Paperclip className="mt-0.5 h-4 w-4 shrink-0 text-slate-700 dark:text-slate-200" />
              <div className="min-w-0">
                <div className="font-semibold text-slate-900 dark:text-slate-100">Adjuntar</div>
                <div className="text-[11px] text-slate-600 dark:text-slate-300">
                  PDF (sin límite), imágenes, .ZIP, TXT, CSV
                </div>
              </div>
            </button>

            {onOpenStudio && (
              <button
                type="button"
                role="menuitem"
                onClick={() => runAndClose(onOpenStudio)}
                className="flex min-h-[46px] sm:min-h-[40px] w-full items-start gap-3 rounded-xl sm:rounded-lg px-3 py-2.5 sm:px-2.5 sm:py-2 text-left text-xs text-slate-900 transition-colors hover:bg-slate-100 active:bg-slate-200 dark:text-slate-100 dark:hover:bg-slate-800 dark:active:bg-slate-700 touch-manipulation"
              >
                <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-slate-700 dark:text-slate-200" />
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">{studioLabel}</div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-300">
                    {studioSubtitle}
                  </div>
                </div>
              </button>
            )}

            {extraWebSearch && (
              <button
                type="button"
                role="menuitem"
                onClick={() => runAndClose(extraWebSearch.onToggleDrawer)}
                className="flex min-h-[46px] sm:min-h-[40px] w-full items-start gap-3 rounded-xl sm:rounded-lg px-3 py-2.5 sm:px-2.5 sm:py-2 text-left text-xs text-slate-900 transition-colors hover:bg-slate-100 active:bg-slate-200 dark:text-slate-100 dark:hover:bg-slate-800 dark:active:bg-slate-700 touch-manipulation"
              >
                <Search className="mt-0.5 h-4 w-4 shrink-0 text-slate-700 dark:text-slate-200" />
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">Investigar en la Web</div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-300">
                    Buscar en Internet o leer una URL en vivo
                  </div>
                </div>
              </button>
            )}

            {onOpenWebIntegrate && (
              <button
                type="button"
                role="menuitem"
                onClick={() => runAndClose(onOpenWebIntegrate)}
                className="flex min-h-[46px] sm:min-h-[40px] w-full items-start gap-3 rounded-xl sm:rounded-lg px-3 py-2.5 sm:px-2.5 sm:py-2 text-left text-xs text-slate-900 transition-colors hover:bg-slate-100 active:bg-slate-200 dark:text-slate-100 dark:hover:bg-slate-800 dark:active:bg-slate-700 touch-manipulation"
              >
                <Globe className="mt-0.5 h-4 w-4 shrink-0 text-slate-700 dark:text-slate-200" />
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">{webLabel}</div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-300">
                    {webSubtitle}
                  </div>
                </div>
              </button>
            )}

            {extraWebSearch && (
              <div className="mt-1 border-t border-slate-200 px-3 py-2 sm:px-2.5 sm:py-1.5 dark:border-slate-700">
                <label className="flex min-h-[38px] sm:min-h-[30px] items-center justify-between gap-2 text-xs text-slate-900 dark:text-slate-100 cursor-pointer touch-manipulation">
                  <span>Auto-Web antes de responder</span>
                  <input
                    type="checkbox"
                    checked={extraWebSearch.autoWebResearch}
                    onChange={extraWebSearch.onToggleAutoWeb}
                    className="h-4 w-4 rounded border-slate-400"
                  />
                </label>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

interface ComposerModelSelectorProps {
  config: PiControlConfig;
  disabled?: boolean;
  onUpdateConfig: (patch: Partial<PiControlConfig>) => void;
}

export function ComposerModelSelector({
  config,
  disabled = false,
  onUpdateConfig,
}: ComposerModelSelectorProps) {
  const [open, setOpen] = useState(false);
  const [availableProviders, setAvailableProviders] = useState<Record<string, boolean>>({});
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    const refreshProviders = async () => {
      try {
        const res = await apiFetch('/api/connectors/available', { cache: 'no-store' });
        if (!res.ok || !active) return;
        const data = (await res.json()) as {
          ok?: boolean;
          providers?: Record<string, boolean>;
        };
        if (active && data.ok && data.providers) {
          setAvailableProviders(data.providers);
        }
      } catch {
        // ignore network hiccup
      }
    };
    void refreshProviders();
    const onVaultUpdated = () => {
      void refreshProviders();
    };
    window.addEventListener('pi:vault-updated', onVaultUpdated);
    window.addEventListener('pi:auth-changed', onVaultUpdated);
    return () => {
      active = false;
      window.removeEventListener('pi:vault-updated', onVaultUpdated);
      window.removeEventListener('pi:auth-changed', onVaultUpdated);
    };
  }, [config.aiProvider]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const quickExternalApis = useMemo(
    () =>
      [
        {
          id: 'groq',
          label: 'Groq Cloud (Conectado)',
          matchHost: 'api.groq.com',
          platform: 'openai-compat' as const,
          baseUrl: 'https://api.groq.com/openai/v1',
          defaultModel: 'llama-3.3-70b-versatile',
          secretEnvVar: 'GROQ_API_KEY',
          visible:
            Boolean(availableProviders.groq) ||
            getConnectorConfig(config, 'openai-compat')
              .baseUrl.toLowerCase()
              .includes('api.groq.com'),
        },
        {
          id: 'openai',
          label: 'OpenAI API (Conectado)',
          matchHost: 'api.openai.com',
          platform: 'openai-compat' as const,
          baseUrl: 'https://api.openai.com/v1',
          defaultModel: 'gpt-4o-mini',
          secretEnvVar: 'OPENAI_API_KEY',
          visible: Boolean(availableProviders.openai),
        },
        {
          id: 'anthropic',
          label: 'Anthropic Claude (Conectado)',
          matchHost: 'api.anthropic.com',
          platform: 'anthropic' as const,
          baseUrl: 'https://api.anthropic.com',
          defaultModel: 'claude-sonnet-4-20250514',
          secretEnvVar: 'ANTHROPIC_API_KEY',
          visible: Boolean(availableProviders.anthropic),
        },
        {
          id: 'deepseek',
          label: 'DeepSeek API (Conectado)',
          matchHost: 'api.deepseek.com',
          platform: 'openai-compat' as const,
          baseUrl: 'https://api.deepseek.com/v1',
          defaultModel: 'deepseek-chat',
          secretEnvVar: 'DEEPSEEK_API_KEY',
          visible: Boolean(availableProviders.deepseek),
        },
        {
          id: 'openrouter',
          label: 'OpenRouter API (Conectado)',
          matchHost: 'openrouter.ai',
          platform: 'openai-compat' as const,
          baseUrl: 'https://openrouter.ai/api/v1',
          defaultModel: 'openai/gpt-4o-mini',
          secretEnvVar: 'OPENROUTER_API_KEY',
          visible: Boolean(availableProviders.openrouter),
        },
      ].filter((item) => item.visible),
    [availableProviders, config],
  );

  const savedApis = config.savedConnectors || [];
  const activeSavedApi = config.activeSavedConnectorId
    ? savedApis.find((c) => c.id === config.activeSavedConnectorId)
    : undefined;

  const activeConn =
    config.aiProvider === 'webservice' && !activeSavedApi
      ? getEffectiveChatConnector(config)
      : null;
  const activeHost = activeConn ? activeConn.profile.baseUrl.toLowerCase() : '';
  const matchedQuick = quickExternalApis.find((q) => activeHost.includes(q.matchHost));

  const providerSelectValue = activeSavedApi
    ? `saved:${activeSavedApi.id}`
    : matchedQuick
      ? `quick:${matchedQuick.id}`
      : config.aiProvider || 'gemini';

  const summaryLabel = useMemo(() => {
    if (config.aiProvider === 'ollama') {
      const ollamaCfg = getEffectiveOllamaConfig(config);
      return `Ollama · ${ollamaCfg.model}`;
    }
    if (config.aiProvider === 'webservice' || config.aiProvider === 'oneai') {
      const eff = getEffectiveChatConnector(config);
      const prov =
        eff.savedConnector?.name ||
        (matchedQuick ? matchedQuick.id.toUpperCase() : eff.profile.platform);
      const mod = eff.profile.model || 'sin modelo';
      return `${prov} · ${mod}`;
    }
    const modeLabel =
      config.reasoningMode === 'deep'
        ? 'Profundo'
        : config.reasoningMode === 'fast'
          ? 'Rápido'
          : 'Equilibrado';
    return `Gemini · ${modeLabel}`;
  }, [config, matchedQuick]);

  const handleProviderChange = (val: string) => {
    if (val.startsWith('saved:')) {
      const savedId = val.slice('saved:'.length);
      const chosenSaved = savedApis.find((c) => c.id === savedId);
      if (!chosenSaved) return;
      onUpdateConfig({
        aiProvider: chosenSaved.platform === 'oneai' ? 'oneai' : 'webservice',
        activeSavedConnectorId: chosenSaved.id,
        ...(chosenSaved.platform !== 'oneai'
          ? { webservicePlatform: chosenSaved.platform }
          : {}),
      });
      return;
    }
    if (val.startsWith('quick:')) {
      const qId = val.slice('quick:'.length);
      const chosen = quickExternalApis.find((q) => q.id === qId);
      if (!chosen) return;
      const existingSlot = getConnectorConfig(config, chosen.platform);
      const sameHost = existingSlot.baseUrl.toLowerCase().includes(chosen.matchHost);
      const nextModel =
        sameHost && existingSlot.model.trim()
          ? existingSlot.model.trim()
          : chosen.defaultModel;
      const patch = patchIsolatedConnector(
        config,
        chosen.platform,
        {
          baseUrl: chosen.baseUrl,
          model: nextModel,
          secretEnvVar: chosen.secretEnvVar,
          customPath: '',
          discoveredModels: sameHost ? existingSlot.discoveredModels : [],
        },
        { syncLegacyMirrors: true },
      );
      onUpdateConfig({
        ...patch,
        aiProvider: 'webservice',
        activeSavedConnectorId: '',
        webservicePlatform: chosen.platform,
      });
      return;
    }
    onUpdateConfig({
      aiProvider: val as AiProvider,
      activeSavedConnectorId: '',
    });
  };

  const renderModelField = () => {
    if (config.aiProvider === 'webservice' || config.aiProvider === 'oneai') {
      const effectiveConn = getEffectiveChatConnector(config);
      const activeModel = effectiveConn.profile.model || '(sin modelo)';
      const activeUrl = effectiveConn.profile.baseUrl
        .trim()
        .replace(/\/+$/, '')
        .toLowerCase();
      const activePlatform = effectiveConn.profile.platform;
      const saved = config.savedConnectors || [];
      const discovered = effectiveConn.profile.discoveredModels || [];

      const matchedDiscovered = discovered.find((m) => m === activeModel);
      const matchedSaved = effectiveConn.savedConnector
        ? effectiveConn.savedConnector
        : saved.find(
            (c) =>
              c.model === activeModel &&
              c.platform === activePlatform &&
              c.baseUrl.replace(/\/+$/, '').toLowerCase() === activeUrl,
          );
      const matchedPreset = CONFIGURED_WEBSERVICE_MODELS.find(
        (p) =>
          p.model === activeModel &&
          p.baseUrl.replace(/\/+$/, '').toLowerCase() === activeUrl,
      );

      const selectVal = effectiveConn.savedConnector
        ? `saved:${effectiveConn.savedConnector.id}`
        : matchedDiscovered
          ? `discovered:${matchedDiscovered}`
          : matchedSaved
            ? `saved:${matchedSaved.id}`
            : matchedPreset
              ? `preset:${matchedPreset.id}`
              : '__current__';

      return (
        <select
          aria-label="Modelo del proveedor activo"
          value={selectVal}
          onChange={(e) => {
            const val = e.target.value;
            if (val.startsWith('saved:')) {
              const id = val.slice('saved:'.length);
              const conn = saved.find((c) => c.id === id);
              if (!conn) return;
              onUpdateConfig({
                aiProvider: conn.platform === 'oneai' ? 'oneai' : 'webservice',
                activeSavedConnectorId: conn.id,
                ...(conn.platform !== 'oneai' ? { webservicePlatform: conn.platform } : {}),
              });
            } else if (val.startsWith('discovered:')) {
              const modelName = val.slice('discovered:'.length);
              onUpdateConfig(
                patchIsolatedConnector(
                  config,
                  effectiveConn.key,
                  { model: modelName },
                  {
                    savedConnectorId: effectiveConn.savedConnector?.id,
                    syncLegacyMirrors:
                      !effectiveConn.savedConnector && effectiveConn.key !== 'oneai',
                  },
                ),
              );
            } else if (val.startsWith('preset:')) {
              const id = val.slice('preset:'.length);
              const preset = CONFIGURED_WEBSERVICE_MODELS.find((p) => p.id === id);
              if (!preset) return;
              const existingSlot = getConnectorConfig(config, preset.platform);
              const sameUrl =
                existingSlot.baseUrl.replace(/\/+$/, '').toLowerCase() ===
                preset.baseUrl.replace(/\/+$/, '').toLowerCase();
              const patch = patchIsolatedConnector(
                config,
                preset.platform,
                {
                  baseUrl: preset.baseUrl,
                  model: preset.model,
                  secretEnvVar: preset.secretEnvVar,
                  customPath: '',
                  discoveredModels: sameUrl ? existingSlot.discoveredModels : [],
                },
                {
                  syncLegacyMirrors: preset.platform !== 'oneai',
                },
              );
              onUpdateConfig({
                ...patch,
                aiProvider: preset.platform === 'oneai' ? 'oneai' : 'webservice',
                activeSavedConnectorId: '',
                ...(preset.platform !== 'oneai'
                  ? { webservicePlatform: preset.platform }
                  : {}),
              });
            }
          }}
          className="min-h-[40px] sm:min-h-[34px] w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-slate-500 focus:outline-none dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100"
        >
          {selectVal === '__current__' && (
            <option value="__current__">{activeModel}</option>
          )}
          {discovered.length > 0 && (
            <optgroup label={`Detectados en ${activePlatform}`}>
              {discovered.map((m) => (
                <option key={m} value={`discovered:${m}`}>
                  {m}
                </option>
              ))}
            </optgroup>
          )}
          {saved.length > 0 && (
            <optgroup label="APIs guardadas">
              {saved.map((conn) => (
                <option key={conn.id} value={`saved:${conn.id}`}>
                  {conn.name} ({conn.model || 'REST'})
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label="Catálogo rápido">
            {CONFIGURED_WEBSERVICE_MODELS.map((preset) => (
              <option key={preset.id} value={`preset:${preset.id}`}>
                {preset.label} · {preset.providerBadge}
              </option>
            ))}
          </optgroup>
        </select>
      );
    }

    if (config.aiProvider === 'ollama') {
      const ollamaCfg = getEffectiveOllamaConfig(config);
      const ollamaModel = ollamaCfg.model;
      const localReaderOllama = (config.discoveredLocalModels || [])
        .filter(
          (m) =>
            (m.source === 'ollama-live' || m.source === 'ollama-disk') &&
            Boolean(m.ollamaTag || m.name),
        )
        .map((m) => m.ollamaTag || m.name);
      const discoveredOllama = Array.from(
        new Set([...ollamaCfg.discoveredModels, ...localReaderOllama]),
      );
      const knownSet = new Set<string>([
        ...discoveredOllama,
        ...LOCAL_FREE_OLLAMA_PRESETS,
      ]);
      return (
        <select
          aria-label="Modelo local de Ollama"
          value={ollamaModel}
          onChange={(e) => onUpdateConfig({ ollamaModel: e.target.value })}
          className="min-h-[40px] sm:min-h-[34px] w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-slate-500 focus:outline-none dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100"
        >
          {!knownSet.has(ollamaModel) && (
            <option value={ollamaModel}>{ollamaModel}</option>
          )}
          {discoveredOllama.length > 0 && (
            <optgroup label="Detectados en Ollama">
              {discoveredOllama.map((m) => (
                <option key={`ol-det-${m}`} value={m}>
                  {m}
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label="Modelos populares">
            {LOCAL_FREE_OLLAMA_PRESETS.filter(
              (p) => !discoveredOllama.includes(p),
            ).map((preset) => (
              <option key={preset} value={preset}>
                {preset}
              </option>
            ))}
          </optgroup>
        </select>
      );
    }

    return (
      <select
        aria-label="Modo de modelo Gemini"
        value={config.reasoningMode || 'balanced'}
        onChange={(e) =>
          onUpdateConfig({ reasoningMode: e.target.value as ReasoningMode })
        }
        className="min-h-[40px] sm:min-h-[34px] w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-slate-500 focus:outline-none dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100"
      >
        <option value="fast">Gemini · Rápido (Flash Lite)</option>
        <option value="balanced">Gemini · Equilibrado (Flash)</option>
        <option value="deep">Gemini · Profundo (Pro / Razonamiento)</option>
      </select>
    );
  };

  return (
    <div ref={rootRef} className="relative min-w-0">
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        title={`Proveedor y modelo activos: ${summaryLabel}`}
        className="inline-flex min-h-[40px] sm:min-h-[34px] max-w-[185px] sm:max-w-[260px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900 transition-colors hover:bg-slate-100 active:bg-slate-200 disabled:opacity-40 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 dark:active:bg-slate-700 touch-manipulation"
      >
        <Cpu className="h-4 w-4 sm:h-3.5 sm:w-3.5 shrink-0 text-slate-700 dark:text-slate-200" />
        <span className="truncate text-slate-900 dark:text-slate-100">{summaryLabel}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 sm:h-3 sm:w-3 shrink-0 text-slate-600 dark:text-slate-300 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <>
          <div
            aria-hidden="true"
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-40 bg-slate-950/35 sm:hidden"
          />
          <div
            role="dialog"
            aria-label="Seleccionar proveedor y modelo"
            className="pi-neon-card fixed inset-x-3 bottom-20 z-50 max-h-[65vh] overflow-y-auto overscroll-contain rounded-2xl border border-slate-300 bg-white p-3.5 shadow-2xl space-y-3 sm:absolute sm:inset-x-auto sm:bottom-full sm:left-0 sm:mb-2 sm:w-80 sm:rounded-xl sm:p-3 sm:space-y-2.5 dark:border-slate-600 dark:bg-slate-900"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-2 sm:hidden dark:border-slate-700">
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Proveedor y modelo
              </span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-md px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Cerrar
              </button>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                Proveedor
              </label>
              <select
                aria-label="Proveedor de IA"
                value={providerSelectValue}
                onChange={(e) => handleProviderChange(e.target.value)}
                className="min-h-[40px] sm:min-h-[34px] w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-slate-500 focus:outline-none dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="gemini">Gemini (Gratis / Nativo)</option>
                <option value="ollama">Ollama Local</option>
                <option value="oneai">
                  {availableProviders.oneai
                    ? 'One AI (Conectado)'
                    : 'One AI (aislado)'}
                </option>
                {savedApis.length > 0 && (
                  <optgroup label="APIs guardadas (individuales)">
                    {savedApis.map((conn) => (
                      <option key={conn.id} value={`saved:${conn.id}`}>
                        API: {conn.name}
                        {conn.secretEnvVar ? ` [${conn.secretEnvVar}]` : ''}
                      </option>
                    ))}
                  </optgroup>
                )}
                {quickExternalApis.map((q) => (
                  <option key={q.id} value={`quick:${q.id}`}>
                    {q.label}
                  </option>
                ))}
                <option value="webservice">Webservice / API</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                Modelo
              </label>
              {renderModelField()}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

interface ComposerLanguageSelectProps {
  value: VoiceLanguage;
  onChange: (value: VoiceLanguage) => void;
}

export function ComposerLanguageSelect({
  value,
  onChange,
}: ComposerLanguageSelectProps) {
  return (
    <select
      aria-label="Idioma de interacción"
      value={value}
      onChange={(e) => onChange(e.target.value as VoiceLanguage)}
      className="min-h-[40px] sm:min-h-[34px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900 hover:bg-slate-100 focus:border-slate-500 focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 shrink-0 touch-manipulation"
    >
      <option value="auto">Auto</option>
      <option value="es-ES">ES</option>
      <option value="en-US">EN</option>
      <option value="fr-FR">FR</option>
      <option value="pt-BR">PT</option>
      <option value="de-DE">DE</option>
      <option value="it-IT">IT</option>
      <option value="ja-JP">JA</option>
    </select>
  );
}

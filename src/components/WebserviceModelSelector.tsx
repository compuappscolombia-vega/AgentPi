import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import {
  getConnectorConfig,
  getEffectiveChatConnector,
  patchIsolatedConnector,
  savedProfileToIsolated,
} from '../lib/connectorIsolation';
import {
  CONFIGURED_WEBSERVICE_MODELS,
  createConnectorProfile,
} from '../lib/universalApiConnector';
import type { WebserviceProbeResult } from '../lib/ollamaClient';
import type {
  ApiConnectorProfile,
  PiControlConfig,
  WebservicePlatform,
} from '../types/pi';

interface WebserviceModelSelectorProps {
  config: PiControlConfig;
  targetKey?: WebservicePlatform;
  savedConnectorId?: string;
  discoveredModels?: Array<{ name: string }>;
  probeResult?: WebserviceProbeResult | null;
  isProbing?: boolean;
  compact?: boolean;
  onUpdateConfig: (patch: Partial<PiControlConfig>) => void;
  onSelectTargetKey?: (key: WebservicePlatform) => void;
  onProbeModels?: () => void;
  onOpenFullConfig?: () => void;
}

interface ResolvedModelChoice {
  key: string;
  group: 'saved' | 'discovered' | 'configured';
  label: string;
  shortLabel: string;
  model: string;
  platform: WebservicePlatform;
  baseUrl: string;
  secretEnvVar?: string;
  customPath?: string;
}

export function WebserviceModelSelector({
  config,
  targetKey,
  savedConnectorId,
  discoveredModels = [],
  probeResult,
  isProbing = false,
  compact = false,
  onUpdateConfig,
  onSelectTargetKey,
  onProbeModels,
  onOpenFullConfig,
}: WebserviceModelSelectorProps) {
  const [quickSaveSuccess, setQuickSaveSuccess] = useState(false);
  const [modelSearch, setModelSearch] = useState('');
  const [sessionSwitchNotice, setSessionSwitchNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!sessionSwitchNotice) return;
    const id = window.setTimeout(() => setSessionSwitchNotice(null), 2600);
    return () => window.clearTimeout(id);
  }, [sessionSwitchNotice]);

  const savedConnectors = useMemo(
    () => config.savedConnectors || [],
    [config.savedConnectors],
  );

  const resolvedConnector = useMemo(() => {
    if (savedConnectorId) {
      const saved = savedConnectors.find((c) => c.id === savedConnectorId);
      if (saved) {
        return {
          key: saved.platform,
          savedConnector: saved,
          profile: savedProfileToIsolated(saved),
        };
      }
    }
    if (targetKey) {
      return {
        key: targetKey,
        savedConnector: undefined,
        profile: getConnectorConfig(config, targetKey),
      };
    }
    return getEffectiveChatConnector(config);
  }, [config, savedConnectorId, savedConnectors, targetKey]);

  const currentPlatform = resolvedConnector.profile.platform;
  const currentUrl = resolvedConnector.profile.baseUrl;
  const currentModel = resolvedConnector.profile.model;

  const persistedDiscovered = useMemo(
    () => resolvedConnector.profile.discoveredModels || [],
    [resolvedConnector.profile.discoveredModels],
  );

  const mergedDiscoveredNames = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const m of discoveredModels) {
      const name = m.name.trim();
      if (name && !seen.has(name)) {
        seen.add(name);
        out.push(name);
      }
    }
    for (const name of persistedDiscovered) {
      const clean = name.trim();
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        out.push(clean);
      }
    }
    return out;
  }, [discoveredModels, persistedDiscovered]);

  const modelMismatchWithLiveApi = Boolean(
    probeResult?.ok &&
      mergedDiscoveredNames.length > 0 &&
      currentPlatform !== 'custom-rest' &&
      (!currentModel || !mergedDiscoveredNames.includes(currentModel)),
  );

  const choices = useMemo<ResolvedModelChoice[]>(() => {
    const list: ResolvedModelChoice[] = [];

    for (const modelName of mergedDiscoveredNames) {
      list.push({
        key: `discovered:${modelName}`,
        group: 'discovered',
        label: `${modelName} (API activa)`,
        shortLabel: modelName,
        model: modelName,
        platform: currentPlatform,
        baseUrl: currentUrl,
        secretEnvVar: resolvedConnector.profile.secretEnvVar,
        customPath: resolvedConnector.profile.customPath,
      });
    }

    for (const conn of savedConnectors) {
      const keyTag =
        conn.secretEnvVar && conn.secretEnvVar !== 'NONE'
          ? ` · ${conn.secretEnvVar}`
          : '';
      list.push({
        key: `saved:${conn.id}`,
        group: 'saved',
        label: `${conn.name} (${conn.model || 'REST'}${keyTag})`,
        shortLabel: conn.name,
        model: conn.model,
        platform: conn.platform,
        baseUrl: conn.baseUrl,
        secretEnvVar: conn.secretEnvVar,
        customPath: conn.customPath,
      });
    }

    for (const preset of CONFIGURED_WEBSERVICE_MODELS) {
      list.push({
        key: `preset:${preset.id}`,
        group: 'configured',
        label: `${preset.label} · ${preset.providerBadge}`,
        shortLabel: preset.label,
        model: preset.model,
        platform: preset.platform,
        baseUrl: preset.baseUrl,
        secretEnvVar: preset.secretEnvVar,
      });
    }

    return list;
  }, [
    currentPlatform,
    currentUrl,
    mergedDiscoveredNames,
    resolvedConnector.profile.customPath,
    resolvedConnector.profile.secretEnvVar,
    savedConnectors,
  ]);

  const selectedKey = useMemo(() => {
    const normCurrentUrl = currentUrl.replace(/\/+$/, '').toLowerCase();
    if (resolvedConnector.savedConnector) {
      return `saved:${resolvedConnector.savedConnector.id}`;
    }

    const discoveredMatch = choices.find(
      (c) => c.group === 'discovered' && c.model === currentModel,
    );
    if (discoveredMatch) return discoveredMatch.key;

    const savedMatch = choices.find(
      (c) =>
        c.group === 'saved' &&
        c.model === currentModel &&
        c.baseUrl.replace(/\/+$/, '').toLowerCase() === normCurrentUrl &&
        c.platform === currentPlatform,
    );
    if (savedMatch) return savedMatch.key;

    const presetMatch = choices.find(
      (c) =>
        c.group === 'configured' &&
        c.model === currentModel &&
        c.baseUrl.replace(/\/+$/, '').toLowerCase() === normCurrentUrl,
    );
    if (presetMatch) return presetMatch.key;

    return '__current_custom__';
  }, [choices, currentModel, currentPlatform, currentUrl, resolvedConnector.savedConnector]);

  const handleSelectChoice = (choiceKey: string) => {
    const chosen = choices.find((c) => c.key === choiceKey);
    if (!chosen) return;

    if (chosen.group === 'discovered') {
      const patch = patchIsolatedConnector(
        config,
        resolvedConnector.key,
        { model: chosen.model },
        {
          savedConnectorId: resolvedConnector.savedConnector?.id,
          syncLegacyMirrors:
            !resolvedConnector.savedConnector && resolvedConnector.key !== 'oneai',
        },
      );
      onUpdateConfig(patch);
      setSessionSwitchNotice(`Modelo actualizado: ${chosen.model}`);
      return;
    }

    if (chosen.group === 'saved') {
      const id = choiceKey.slice('saved:'.length);
      const conn = savedConnectors.find((c) => c.id === id);
      if (!conn) return;
      onUpdateConfig({
        aiProvider: conn.platform === 'oneai' ? 'oneai' : 'webservice',
        activeSavedConnectorId: conn.id,
        ...(conn.platform !== 'oneai' ? { webservicePlatform: conn.platform } : {}),
      });
      onSelectTargetKey?.(conn.platform);
      setSessionSwitchNotice(`Conector activo: ${conn.name}`);
      return;
    }

    // Configured preset: update ONLY that preset's isolated platform slot
    const existingSlot = getConnectorConfig(config, chosen.platform);
    const sameUrl =
      existingSlot.baseUrl.replace(/\/+$/, '').toLowerCase() ===
      chosen.baseUrl.replace(/\/+$/, '').toLowerCase();
    const patch = patchIsolatedConnector(
      config,
      chosen.platform,
      {
        baseUrl: chosen.baseUrl,
        model: chosen.model,
        secretEnvVar: chosen.secretEnvVar || '',
        customPath: chosen.customPath || '',
        discoveredModels: sameUrl ? existingSlot.discoveredModels : [],
      },
      {
        syncLegacyMirrors: chosen.platform !== 'oneai',
      },
    );
    onUpdateConfig({
      ...patch,
      aiProvider: chosen.platform === 'oneai' ? 'oneai' : 'webservice',
      activeSavedConnectorId: '',
      ...(chosen.platform !== 'oneai' ? { webservicePlatform: chosen.platform } : {}),
    });
    onSelectTargetKey?.(chosen.platform);
    setSessionSwitchNotice(`Activo en sesión: ${chosen.model}`);
  };

  const handleQuickSaveCurrentModel = () => {
    if (!currentModel || !currentUrl) return;
    const alreadySaved = savedConnectors.some(
      (c) =>
        c.model === currentModel &&
        c.platform === currentPlatform &&
        c.baseUrl.replace(/\/+$/, '').toLowerCase() ===
          currentUrl.replace(/\/+$/, '').toLowerCase(),
    );
    if (alreadySaved) return;
    const profile: ApiConnectorProfile = createConnectorProfile({
      name: `${currentPlatform === 'oneai' ? 'One AI' : currentPlatform} · ${currentModel}`,
      platform: currentPlatform,
      baseUrl: currentUrl,
      model: currentModel,
      secretEnvVar: resolvedConnector.profile.secretEnvVar || undefined,
      customPath: resolvedConnector.profile.customPath || undefined,
      discoveredModels: resolvedConnector.profile.discoveredModels,
      proxyMode: resolvedConnector.profile.proxyMode,
      proxyUrl: resolvedConnector.profile.proxyUrl,
      headers: resolvedConnector.profile.headers,
    });
    onUpdateConfig({
      savedConnectors: [profile, ...savedConnectors],
    });
    setQuickSaveSuccess(true);
    window.setTimeout(() => setQuickSaveSuccess(false), 1800);
  };

  const searchLower = modelSearch.trim().toLowerCase();
  const filteredChoices = useMemo(() => {
    if (!searchLower) return choices;
    return choices.filter(
      (c) =>
        c.key === selectedKey ||
        c.model.toLowerCase().includes(searchLower) ||
        c.label.toLowerCase().includes(searchLower),
    );
  }, [choices, searchLower, selectedKey]);

  const discoveredChoices = filteredChoices.filter((c) => c.group === 'discovered');
  const savedChoices = filteredChoices.filter((c) => c.group === 'saved');
  const configuredChoices = filteredChoices.filter((c) => c.group === 'configured');

  const quickPickChoices = useMemo(() => {
    const dynamic = choices.filter((c) => c.group === 'discovered');
    if (dynamic.length > 0) return dynamic.slice(0, 4);
    return choices.filter((c) => c.group === 'configured').slice(0, 3);
  }, [choices]);

  const isWebserviceActive =
    config.aiProvider === 'webservice' || config.aiProvider === 'oneai';

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-slate-700 dark:text-slate-200 truncate">
          {resolvedConnector.savedConnector
            ? `Perfil: ${resolvedConnector.savedConnector.name}`
            : currentPlatform === 'oneai'
              ? 'Modelos · One AI (aislado)'
              : `Modelos · ${currentPlatform}`}
        </span>
        <div className="flex items-center gap-2 shrink-0">
          {onProbeModels && (
            <button
              type="button"
              disabled={isProbing}
              onClick={onProbeModels}
              title="Consultar modelos disponibles en esta API sin afectar otras conexiones"
              className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:text-blue-700 disabled:opacity-50 dark:text-cyan-400 dark:hover:text-cyan-300 whitespace-nowrap"
            >
              <RefreshCw className={`h-3 w-3 ${isProbing ? 'animate-spin' : ''}`} />
              <span>{isProbing ? 'Sincronizando...' : 'Sincronizar'}</span>
            </button>
          )}
          {onOpenFullConfig && (
            <button
              type="button"
              onClick={onOpenFullConfig}
              title="Editar URL, cabeceras o secretos de este conector"
              className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 whitespace-nowrap"
            >
              <SlidersHorizontal className="h-3 w-3" />
              <span>Ruta</span>
            </button>
          )}
        </div>
      </div>

      {/* Real-time API model fetch status */}
      <div className="flex items-center justify-between gap-2 text-[10px]">
        {isProbing ? (
          <span className="text-slate-500 dark:text-slate-400">
            Consultando modelos en {currentPlatform}...
          </span>
        ) : probeResult?.ok ? (
          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="h-3 w-3 shrink-0" />
            <span className="tabular-nums">
              {mergedDiscoveredNames.length} modelo(s) en API · {probeResult.latencyMs} ms
            </span>
          </span>
        ) : probeResult && !probeResult.ok ? (
          <span
            className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 truncate"
            title={probeResult.error}
          >
            <AlertTriangle className="h-3 w-3 shrink-0" />
            <span className="truncate">
              {mergedDiscoveredNames.length > 0
                ? `${mergedDiscoveredNames.length} en caché · ${probeResult.error}`
                : probeResult.error || 'API sin respuesta'}
            </span>
          </span>
        ) : (
          <span className="text-slate-500 dark:text-slate-400 tabular-nums">
            {mergedDiscoveredNames.length > 0
              ? `${mergedDiscoveredNames.length} modelo(s) detectados`
              : 'Configuración independiente por conector'}
          </span>
        )}
      </div>

      {modelMismatchWithLiveApi && (
        <div className="flex items-center justify-between gap-2 rounded-md border border-amber-300/80 bg-amber-50/80 px-2 py-1 text-[10px] text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200">
          <span className="truncate">
            <strong className="font-mono">{currentModel || '(vacío)'}</strong> no aparece en este endpoint.
          </span>
          <button
            type="button"
            onClick={() => handleSelectChoice(`discovered:${mergedDiscoveredNames[0]}`)}
            className="rounded border border-amber-400 bg-white px-1.5 py-0.5 font-mono text-[10px] font-medium text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-200 whitespace-nowrap shrink-0"
          >
            Usar {mergedDiscoveredNames[0]}
          </button>
        </div>
      )}

      {/* Filter input when API returns many dynamic models */}
      {mergedDiscoveredNames.length > 6 && (
        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={modelSearch}
            onChange={(e) => setModelSearch(e.target.value)}
            placeholder={`Filtrar ${mergedDiscoveredNames.length} modelos...`}
            className="w-full rounded-md border border-slate-200 bg-white pl-6 pr-2 py-1 text-[11px] text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>
      )}

      <select
        aria-label="Seleccionar modelo configurado de WebService API"
        value={selectedKey}
        onChange={(e) => handleSelectChoice(e.target.value)}
        className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
      >
        {selectedKey === '__current_custom__' && (
          <option value="__current_custom__">
            {currentModel || '(sin modelo)'} (ruta actual)
          </option>
        )}

        {discoveredChoices.length > 0 && (
          <optgroup label={`Disponibles en ${currentPlatform} (${discoveredChoices.length})`}>
            {discoveredChoices.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </optgroup>
        )}

        {savedChoices.length > 0 && (
          <optgroup label="Conectores independientes guardados">
            {savedChoices.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </optgroup>
        )}

        <optgroup label="Catálogo rápido por plataforma (aislado)">
          {configuredChoices.map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
        </optgroup>
      </select>

      {/* 1-click quick-switch buttons for dynamic / primary models */}
      {quickPickChoices.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {quickPickChoices.map((choice) => {
            const active =
              isWebserviceActive &&
              choice.model === currentModel &&
              choice.baseUrl.replace(/\/+$/, '').toLowerCase() ===
                currentUrl.replace(/\/+$/, '').toLowerCase();
            return (
              <button
                key={`qp-${choice.key}`}
                type="button"
                onClick={() => handleSelectChoice(choice.key)}
                title={`Cambiar a ${choice.model} sin recargar la sesión`}
                className={`max-w-[165px] truncate rounded border px-1.5 py-0.5 font-mono text-[10px] transition-colors ${
                  active
                    ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-cyan-400 dark:bg-cyan-950/50 dark:text-cyan-300'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                {choice.shortLabel}
              </button>
            );
          })}
        </div>
      )}

      {sessionSwitchNotice && (
        <p className="text-[10px] font-medium text-emerald-700 dark:text-emerald-400 truncate">
          {sessionSwitchNotice} (sin afectar otros conectores)
        </p>
      )}

      {!compact && (
        <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500 dark:text-slate-400">
          <span className="font-mono truncate" title={currentUrl}>
            {currentPlatform} · {currentUrl}
          </span>
          {selectedKey === '__current_custom__' && (
            <button
              type="button"
              onClick={handleQuickSaveCurrentModel}
              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap shrink-0"
            >
              {quickSaveSuccess ? (
                <>
                  <Check className="h-2.5 w-2.5 text-emerald-600" />
                  <span>Guardado</span>
                </>
              ) : (
                <>
                  <Plus className="h-2.5 w-2.5" />
                  <span>Guardar en selector</span>
                </>
              )}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

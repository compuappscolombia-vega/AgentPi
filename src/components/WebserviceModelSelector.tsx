import { useMemo, useState } from 'react';
import { Check, Plus, RefreshCw, SlidersHorizontal } from 'lucide-react';
import {
  CONFIGURED_WEBSERVICE_MODELS,
  createConnectorProfile,
} from '../lib/universalApiConnector';
import type {
  ApiConnectorProfile,
  PiControlConfig,
  WebservicePlatform,
} from '../types/pi';

interface WebserviceModelSelectorProps {
  config: PiControlConfig;
  discoveredModels?: Array<{ name: string }>;
  isProbing?: boolean;
  compact?: boolean;
  onUpdateConfig: (patch: Partial<PiControlConfig>) => void;
  onProbeModels?: () => void;
  onOpenFullConfig?: () => void;
}

interface ResolvedModelChoice {
  key: string;
  group: 'saved' | 'discovered' | 'configured';
  label: string;
  model: string;
  platform: WebservicePlatform;
  baseUrl: string;
  secretEnvVar?: string;
  customPath?: string;
}

export function WebserviceModelSelector({
  config,
  discoveredModels = [],
  isProbing = false,
  compact = false,
  onUpdateConfig,
  onProbeModels,
  onOpenFullConfig,
}: WebserviceModelSelectorProps) {
  const [quickSaveSuccess, setQuickSaveSuccess] = useState(false);

  const currentPlatform: WebservicePlatform = config.webservicePlatform || 'oneai';
  const currentUrl = (config.webserviceUrl || 'https://api.oneaiapikey.com/v1').trim();
  const currentModel = (
    config.webserviceModel || 'dealignai-deepseek-v4.1-flash-uncensored-fp8:free'
  ).trim();
  const savedConnectors = useMemo(
    () => config.savedConnectors || [],
    [config.savedConnectors],
  );
  const persistedDiscovered = useMemo(
    () => config.discoveredWebserviceModels || [],
    [config.discoveredWebserviceModels],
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

  const choices = useMemo<ResolvedModelChoice[]>(() => {
    const list: ResolvedModelChoice[] = [];

    for (const conn of savedConnectors) {
      list.push({
        key: `saved:${conn.id}`,
        group: 'saved',
        label: `${conn.name} (${conn.model})`,
        model: conn.model,
        platform: conn.platform,
        baseUrl: conn.baseUrl,
        secretEnvVar: conn.secretEnvVar,
        customPath: conn.customPath,
      });
    }

    for (const modelName of mergedDiscoveredNames) {
      list.push({
        key: `discovered:${modelName}`,
        group: 'discovered',
        label: `${modelName} (Endpoint activo)`,
        model: modelName,
        platform: currentPlatform,
        baseUrl: currentUrl,
        secretEnvVar: config.webserviceSecretEnvVar,
        customPath: config.webserviceCustomPath,
      });
    }

    for (const preset of CONFIGURED_WEBSERVICE_MODELS) {
      list.push({
        key: `preset:${preset.id}`,
        group: 'configured',
        label: `${preset.label} · ${preset.providerBadge}`,
        model: preset.model,
        platform: preset.platform,
        baseUrl: preset.baseUrl,
        secretEnvVar: preset.secretEnvVar,
      });
    }

    return list;
  }, [
    config.webserviceCustomPath,
    config.webserviceSecretEnvVar,
    currentPlatform,
    currentUrl,
    mergedDiscoveredNames,
    savedConnectors,
  ]);

  const selectedKey = useMemo(() => {
    const normCurrentUrl = currentUrl.replace(/\/+$/, '').toLowerCase();
    const savedMatch = choices.find(
      (c) =>
        c.group === 'saved' &&
        c.model === currentModel &&
        c.baseUrl.replace(/\/+$/, '').toLowerCase() === normCurrentUrl &&
        c.platform === currentPlatform,
    );
    if (savedMatch) return savedMatch.key;

    const discoveredMatch = choices.find(
      (c) => c.group === 'discovered' && c.model === currentModel,
    );
    if (discoveredMatch) return discoveredMatch.key;

    const presetMatch = choices.find(
      (c) =>
        c.group === 'configured' &&
        c.model === currentModel &&
        c.baseUrl.replace(/\/+$/, '').toLowerCase() === normCurrentUrl,
    );
    if (presetMatch) return presetMatch.key;

    return '__current_custom__';
  }, [choices, currentModel, currentPlatform, currentUrl]);

  const handleSelectChoice = (choiceKey: string) => {
    const chosen = choices.find((c) => c.key === choiceKey);
    if (!chosen) return;
    onUpdateConfig({
      aiProvider: chosen.platform === 'oneai' ? 'oneai' : 'webservice',
      webservicePlatform: chosen.platform,
      webserviceUrl: chosen.baseUrl,
      webserviceModel: chosen.model,
      webserviceSecretEnvVar: chosen.secretEnvVar || '',
      webserviceCustomPath: chosen.customPath || '',
    });
  };

  const handleQuickSaveCurrentModel = () => {
    if (!currentModel || !currentUrl) return;
    const alreadySaved = savedConnectors.some(
      (c) =>
        c.model === currentModel &&
        c.baseUrl.replace(/\/+$/, '').toLowerCase() ===
          currentUrl.replace(/\/+$/, '').toLowerCase(),
    );
    if (alreadySaved) return;
    const profile: ApiConnectorProfile = createConnectorProfile({
      name: `${currentPlatform === 'oneai' ? 'One AI' : currentPlatform} · ${currentModel}`,
      platform: currentPlatform,
      baseUrl: currentUrl,
      model: currentModel,
      secretEnvVar: config.webserviceSecretEnvVar || undefined,
      customPath: config.webserviceCustomPath || undefined,
    });
    onUpdateConfig({
      savedConnectors: [profile, ...savedConnectors].slice(0, 15),
    });
    setQuickSaveSuccess(true);
    window.setTimeout(() => setQuickSaveSuccess(false), 1800);
  };

  const savedChoices = choices.filter((c) => c.group === 'saved');
  const discoveredChoices = choices.filter((c) => c.group === 'discovered');
  const configuredChoices = choices.filter((c) => c.group === 'configured');

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
          Modelo WebService API
        </span>
        <div className="flex items-center gap-2">
          {onProbeModels && (
            <button
              type="button"
              disabled={isProbing}
              onClick={onProbeModels}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:text-blue-700 disabled:opacity-50 dark:text-cyan-400 dark:hover:text-cyan-300 whitespace-nowrap"
            >
              <RefreshCw className={`h-3 w-3 ${isProbing ? 'animate-spin' : ''}`} />
              <span>{isProbing ? 'Consultando...' : 'Detectar'}</span>
            </button>
          )}
          {onOpenFullConfig && (
            <button
              type="button"
              onClick={onOpenFullConfig}
              title="Editar URL o secretos del conector"
              className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 whitespace-nowrap"
            >
              <SlidersHorizontal className="h-3 w-3" />
              <span>Ruta</span>
            </button>
          )}
        </div>
      </div>

      <select
        aria-label="Seleccionar modelo configurado de WebService API"
        value={selectedKey}
        onChange={(e) => handleSelectChoice(e.target.value)}
        className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
      >
        {selectedKey === '__current_custom__' && (
          <option value="__current_custom__">
            {currentModel} (ruta actual)
          </option>
        )}

        {savedChoices.length > 0 && (
          <optgroup label="Conectores guardados">
            {savedChoices.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </optgroup>
        )}

        {discoveredChoices.length > 0 && (
          <optgroup label="Detectados en el endpoint (/models)">
            {discoveredChoices.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </optgroup>
        )}

        <optgroup label="Modelos WebService configurados (DeepSeek, Gemini, OpenAI, Claude)">
          {configuredChoices.map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
        </optgroup>
      </select>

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

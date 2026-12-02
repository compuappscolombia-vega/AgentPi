import type {
  ApiConnectorProfile,
  ConnectorProxyMode,
  IsolatedConnectorConfig,
  OllamaConnectionMode,
  PiControlConfig,
  ProxyAuthHeader,
  WebservicePlatform,
} from '../types/pi';

export type ConnectorKey = WebservicePlatform;

export const DEFAULT_CONNECTOR_PROFILES: Record<ConnectorKey, IsolatedConnectorConfig> = {
  oneai: {
    platform: 'oneai',
    baseUrl: 'https://api.oneaiapikey.com/v1',
    model: 'dealignai-deepseek-v4.1-flash-uncensored-fp8:free',
    secretEnvVar: 'ONEAI_API_KEY',
    customPath: '',
    discoveredModels: [],
    proxyMode: 'inherit',
    proxyUrl: '',
    headers: [],
  },
  'openai-compat': {
    platform: 'openai-compat',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    secretEnvVar: 'OPENAI_API_KEY',
    customPath: '',
    discoveredModels: [],
    proxyMode: 'inherit',
    proxyUrl: '',
    headers: [],
  },
  anthropic: {
    platform: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    model: 'claude-sonnet-4-20250514',
    secretEnvVar: 'ANTHROPIC_API_KEY',
    customPath: '',
    discoveredModels: [],
    proxyMode: 'inherit',
    proxyUrl: '',
    headers: [],
  },
  lmstudio: {
    platform: 'lmstudio',
    baseUrl: 'http://localhost:1234/v1',
    model: 'local-model',
    secretEnvVar: 'NONE',
    customPath: '',
    discoveredModels: [],
    proxyMode: 'direct',
    proxyUrl: '',
    headers: [],
  },
  openwebui: {
    platform: 'openwebui',
    baseUrl: 'http://localhost:3000',
    model: 'llama3.2',
    secretEnvVar: 'WEBSERVICE_API_KEY',
    customPath: '',
    discoveredModels: [],
    proxyMode: 'direct',
    proxyUrl: '',
    headers: [],
  },
  'custom-rest': {
    platform: 'custom-rest',
    baseUrl: 'https://api.miempresa.com/v1/agent',
    model: 'default',
    secretEnvVar: 'WEBSERVICE_API_KEY',
    customPath: '',
    discoveredModels: [],
    proxyMode: 'inherit',
    proxyUrl: '',
    headers: [],
  },
};

export function createAllDefaultConnectorProfiles(): Record<string, IsolatedConnectorConfig> {
  return Object.fromEntries(
    Object.entries(DEFAULT_CONNECTOR_PROFILES).map(([k, v]) => [
      k,
      {
        ...v,
        discoveredModels: [...v.discoveredModels],
        headers: [...(v.headers || [])],
      },
    ]),
  );
}

function normalizeProxyMode(
  mode: unknown,
  fallback: ConnectorProxyMode = 'inherit',
): ConnectorProxyMode {
  return mode === 'direct' || mode === 'custom' || mode === 'inherit' ? mode : fallback;
}

export function getConnectorConfig(
  config: PiControlConfig,
  key: ConnectorKey,
): IsolatedConnectorConfig {
  const baseDefault = DEFAULT_CONNECTOR_PROFILES[key] || DEFAULT_CONNECTOR_PROFILES['openai-compat'];
  const stored = config.connectorProfilesByKey?.[key];
  if (stored) {
    return {
      ...baseDefault,
      ...stored,
      platform: key,
      baseUrl: (stored.baseUrl ?? baseDefault.baseUrl).trim(),
      model: (stored.model ?? baseDefault.model).trim(),
      secretEnvVar: (stored.secretEnvVar ?? baseDefault.secretEnvVar).trim(),
      customPath: (stored.customPath ?? baseDefault.customPath).trim(),
      discoveredModels: Array.isArray(stored.discoveredModels)
        ? stored.discoveredModels.filter((m) => typeof m === 'string' && m.trim().length > 0)
        : [],
      proxyMode: normalizeProxyMode(stored.proxyMode, baseDefault.proxyMode),
      proxyUrl: (stored.proxyUrl ?? '').trim(),
      headers: Array.isArray(stored.headers) ? stored.headers : [],
    };
  }

  // Backward-compatible migration ONLY if legacy flat fields belong to this specific key
  const legacyUrl = (config.webserviceUrl || '').trim();
  const legacyIsOneAi =
    config.webservicePlatform === 'oneai' ||
    legacyUrl.toLowerCase().includes('oneaiapikey.com');

  if (key === 'oneai' && legacyIsOneAi && legacyUrl) {
    return {
      ...baseDefault,
      baseUrl: legacyUrl,
      model: (config.webserviceModel || baseDefault.model).trim(),
      secretEnvVar: (config.webserviceSecretEnvVar || baseDefault.secretEnvVar).trim(),
      customPath: (config.webserviceCustomPath || '').trim(),
      discoveredModels: Array.isArray(config.discoveredWebserviceModels)
        ? config.discoveredWebserviceModels
        : [],
    };
  }

  if (
    key !== 'oneai' &&
    config.webservicePlatform === key &&
    legacyUrl &&
    !legacyIsOneAi
  ) {
    return {
      ...baseDefault,
      baseUrl: legacyUrl,
      model: (config.webserviceModel || baseDefault.model).trim(),
      secretEnvVar: (config.webserviceSecretEnvVar || baseDefault.secretEnvVar).trim(),
      customPath: (config.webserviceCustomPath || '').trim(),
      discoveredModels: Array.isArray(config.discoveredWebserviceModels)
        ? config.discoveredWebserviceModels
        : [],
    };
  }

  return {
    ...baseDefault,
    discoveredModels: [...baseDefault.discoveredModels],
    headers: [...(baseDefault.headers || [])],
  };
}

export function getActiveWebserviceKey(config: PiControlConfig): WebservicePlatform {
  const p = config.webservicePlatform;
  if (
    p === 'anthropic' ||
    p === 'openai-compat' ||
    p === 'lmstudio' ||
    p === 'openwebui' ||
    p === 'custom-rest'
  ) {
    return p;
  }
  return 'openai-compat';
}

export function savedProfileToIsolated(conn: ApiConnectorProfile): IsolatedConnectorConfig {
  const baseDefault =
    DEFAULT_CONNECTOR_PROFILES[conn.platform] || DEFAULT_CONNECTOR_PROFILES['openai-compat'];
  return {
    platform: conn.platform,
    baseUrl: (conn.baseUrl || baseDefault.baseUrl).trim(),
    model: (conn.model || baseDefault.model).trim(),
    secretEnvVar: (conn.secretEnvVar ?? baseDefault.secretEnvVar).trim(),
    customPath: (conn.customPath || '').trim(),
    discoveredModels: Array.isArray(conn.discoveredModels) ? conn.discoveredModels : [],
    proxyMode: normalizeProxyMode(conn.proxyMode, baseDefault.proxyMode),
    proxyUrl: (conn.proxyUrl || '').trim(),
    headers: Array.isArray(conn.headers) ? conn.headers : [],
  };
}

export function getEffectiveChatConnector(config: PiControlConfig): {
  scope: 'oneai' | 'webservice';
  key: ConnectorKey;
  savedConnector?: ApiConnectorProfile;
  profile: IsolatedConnectorConfig;
} {
  if (config.aiProvider === 'oneai') {
    return {
      scope: 'oneai',
      key: 'oneai',
      profile: getConnectorConfig(config, 'oneai'),
    };
  }

  if (config.activeSavedConnectorId) {
    const saved = (config.savedConnectors || []).find(
      (c) => c.id === config.activeSavedConnectorId,
    );
    if (saved) {
      return {
        scope: 'webservice',
        key: saved.platform,
        savedConnector: saved,
        profile: savedProfileToIsolated(saved),
      };
    }
  }

  const wsKey = getActiveWebserviceKey(config);
  return {
    scope: 'webservice',
    key: wsKey,
    profile: getConnectorConfig(config, wsKey),
  };
}

export function patchIsolatedConnector(
  config: PiControlConfig,
  key: ConnectorKey,
  patch: Partial<IsolatedConnectorConfig>,
  options?: { savedConnectorId?: string; syncLegacyMirrors?: boolean },
): Partial<PiControlConfig> {
  if (options?.savedConnectorId) {
    const existingSaved = config.savedConnectors || [];
    const target = existingSaved.find((c) => c.id === options.savedConnectorId);
    if (target) {
      const updatedSaved = existingSaved.map((c) =>
        c.id === options.savedConnectorId
          ? {
              ...c,
              ...(patch.platform !== undefined ? { platform: patch.platform } : {}),
              ...(patch.baseUrl !== undefined ? { baseUrl: patch.baseUrl } : {}),
              ...(patch.model !== undefined ? { model: patch.model } : {}),
              ...(patch.secretEnvVar !== undefined ? { secretEnvVar: patch.secretEnvVar } : {}),
              ...(patch.customPath !== undefined ? { customPath: patch.customPath } : {}),
              ...(patch.discoveredModels !== undefined
                ? { discoveredModels: patch.discoveredModels }
                : {}),
              ...(patch.proxyMode !== undefined ? { proxyMode: patch.proxyMode } : {}),
              ...(patch.proxyUrl !== undefined ? { proxyUrl: patch.proxyUrl } : {}),
              ...(patch.headers !== undefined ? { headers: patch.headers } : {}),
            }
          : c,
      );
      return { savedConnectors: updatedSaved };
    }
  }

  const currentProfile = getConnectorConfig(config, key);
  const nextProfile: IsolatedConnectorConfig = {
    ...currentProfile,
    ...patch,
    platform: key,
  };

  const nextMap: Record<string, IsolatedConnectorConfig> = {
    ...createAllDefaultConnectorProfiles(),
    ...(config.connectorProfilesByKey || {}),
    [key]: nextProfile,
  };

  const result: Partial<PiControlConfig> = {
    connectorProfilesByKey: nextMap,
  };

  // Only mirror flat webservice* fields when editing a non-OneAI webservice platform
  // so OneAI and Webservice never overwrite each other's settings.
  if (options?.syncLegacyMirrors && key !== 'oneai') {
    result.webservicePlatform = key;
    result.webserviceUrl = nextProfile.baseUrl;
    result.webserviceModel = nextProfile.model;
    result.webserviceSecretEnvVar = nextProfile.secretEnvVar;
    result.webserviceCustomPath = nextProfile.customPath;
    result.discoveredWebserviceModels = nextProfile.discoveredModels;
  }

  return result;
}

export interface EffectiveOllamaConfig {
  baseUrl: string;
  model: string;
  connectionMode: OllamaConnectionMode;
  secretEnvVar: string;
  proxyMode: ConnectorProxyMode;
  proxyUrl: string;
  headers: ProxyAuthHeader[];
  discoveredModels: string[];
}

export function getEffectiveOllamaConfig(config: PiControlConfig): EffectiveOllamaConfig {
  return {
    baseUrl: (config.ollamaUrl || 'http://localhost:11434').trim(),
    model: (config.ollamaModel || 'llama3.2').trim(),
    connectionMode: config.ollamaConnectionMode || 'auto',
    secretEnvVar: (config.ollamaSecretEnvVar ?? 'OLLAMA_API_KEY').trim(),
    proxyMode: normalizeProxyMode(config.ollamaProxyMode, 'direct'),
    proxyUrl: (config.ollamaProxyUrl || '').trim(),
    headers: Array.isArray(config.ollamaHeaders) ? config.ollamaHeaders : [],
    discoveredModels: Array.isArray(config.ollamaDiscoveredModels)
      ? config.ollamaDiscoveredModels
      : [],
  };
}

const SENSITIVE_GLOBAL_HEADER_RE =
  /^(authorization|x-api-key|api-key|x-auth-token)$/i;

export function resolveConnectorNetworkConfig(
  config: PiControlConfig,
  connector: {
    proxyMode?: ConnectorProxyMode;
    proxyUrl?: string;
    headers?: ProxyAuthHeader[];
  },
): {
  proxyEnabled: boolean;
  proxyUrl?: string;
  customHeaders: ProxyAuthHeader[];
  customHeaderName?: string;
  customHeaderValue?: string;
} {
  const mode = normalizeProxyMode(connector.proxyMode, 'inherit');
  const ownHeaders = (connector.headers || []).filter((h) => h && h.enabled !== false);

  if (mode === 'direct') {
    return {
      proxyEnabled: false,
      proxyUrl: undefined,
      customHeaders: ownHeaders,
    };
  }

  if (mode === 'custom') {
    const customProxy = (connector.proxyUrl || '').trim() || undefined;
    return {
      proxyEnabled: Boolean(customProxy),
      proxyUrl: customProxy,
      customHeaders: ownHeaders,
    };
  }

  // mode === 'inherit': use global CORPORATE_PROXY_URL only when globally enabled,
  // and inherit ONLY proxy-routing headers (never global API Authorization / x-api-key)
  // so credentials of one service never leak into another connector.
  const globalProxyEnabled = Boolean(config.proxyEnabled);
  const globalProxyUrl = globalProxyEnabled
    ? (config.corporateProxyUrl || '').trim() || undefined
    : undefined;
  const globalRoutingHeaders = globalProxyEnabled
    ? (config.proxyAuthHeaders || []).filter(
        (h) =>
          h &&
          h.enabled !== false &&
          !SENSITIVE_GLOBAL_HEADER_RE.test((h.name || '').trim()),
      )
    : [];

  const mergedHeaders = [...globalRoutingHeaders];
  for (const own of ownHeaders) {
    const idx = mergedHeaders.findIndex(
      (g) => g.name.trim().toLowerCase() === own.name.trim().toLowerCase(),
    );
    if (idx >= 0) mergedHeaders[idx] = own;
    else mergedHeaders.push(own);
  }

  return {
    proxyEnabled: globalProxyEnabled,
    proxyUrl: globalProxyUrl,
    customHeaders: mergedHeaders,
    customHeaderName:
      globalProxyEnabled &&
      config.webserviceHeaderName &&
      !SENSITIVE_GLOBAL_HEADER_RE.test(config.webserviceHeaderName.trim())
        ? config.webserviceHeaderName
        : undefined,
    customHeaderValue:
      globalProxyEnabled &&
      config.webserviceHeaderName &&
      !SENSITIVE_GLOBAL_HEADER_RE.test(config.webserviceHeaderName.trim())
        ? config.webserviceHeaderValue
        : undefined,
  };
}

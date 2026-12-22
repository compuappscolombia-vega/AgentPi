import type readline from 'node:readline/promises';
import type {
  AiProvider,
  ApiConnectorProfile,
  ConnectorProxyMode,
  WebservicePlatform,
} from './types.ts';
import {
  DEFAULT_CONNECTOR_PROFILES,
  getConnectorConfig,
  resolveActiveConnector,
  resolveNetworkProxy,
  type AuthenticatedCliSession,
} from './vaultBridge.ts';
import { outboundHttpRequest } from './tools.ts';
import { ANSI } from './ui.ts';
import { PIAGENT_CLI_VERSION } from './version.ts';

export type DiscoveryKind =
  | 'gemini'
  | 'ollama'
  | 'openai-compat'
  | 'anthropic'
  | 'custom-rest';

export interface ModelDiscoveryResult {
  ok: boolean;
  models: string[];
  source: 'live' | 'cache' | 'none';
  endpoint?: string;
  error?: string;
}

export interface WebserviceListItem {
  id: string;
  label: string;
  provider: AiProvider;
  platform: WebservicePlatform | 'gemini' | 'ollama';
  baseUrl: string;
  model: string;
  secretEnvVar: string;
  hasKey: boolean;
  active: boolean;
  savedConnector?: ApiConnectorProfile;
  proxyMode?: ConnectorProxyMode;
  proxyUrl?: string;
  customPath?: string;
  discoveredModels?: string[];
}

export type LocalConfigIntent =
  | { kind: 'models' }
  | { kind: 'set_model'; model: string }
  | { kind: 'switch_provider' }
  | { kind: 'add_webservice' }
  | { kind: 'edit_webservice' }
  | { kind: 'delete_webservice' }
  | { kind: 'secrets' }
  | { kind: 'proxy' }
  | { kind: 'roles' }
  | { kind: 'menu' }
  | { kind: 'memories' }
  | { kind: 'help' }
  | { kind: 'status' };

function buildProxyAuthHeader(
  session: AuthenticatedCliSession,
): string | undefined {
  const token = session.getSecret('PROXY_AUTH_TOKEN');
  if (!token) return undefined;
  if (/^(Basic|Bearer)\s+/i.test(token)) return token;
  if (token.includes(':')) {
    return `Basic ${Buffer.from(token, 'utf8').toString('base64')}`;
  }
  return `Bearer ${token}`;
}

export function resolveModelsEndpoint(
  kind: DiscoveryKind,
  rawBaseUrl?: string,
): string {
  const base = (rawBaseUrl || '').trim().replace(/\/+$/, '');
  if (kind === 'gemini') {
    const gBase = base || 'https://generativelanguage.googleapis.com';
    return /\/v\d+(beta|alpha)?$/i.test(gBase)
      ? `${gBase}/models`
      : `${gBase}/v1beta/models`;
  }
  if (kind === 'ollama') {
    const oBase = base || 'http://localhost:11434';
    return `${oBase.replace(/\/api$/i, '')}/api/tags`;
  }
  if (kind === 'anthropic') {
    const aBase = base || 'https://api.anthropic.com';
    return /\/v1$/i.test(aBase) ? `${aBase}/models` : `${aBase}/v1/models`;
  }
  // openai-compat, oneai, lmstudio, openwebui, custom-rest
  const clean = base || 'https://api.openai.com/v1';
  if (/\/models$/i.test(clean)) return clean;
  if (/\/chat\/completions$/i.test(clean)) {
    return clean.replace(/\/chat\/completions$/i, '/models');
  }
  if (/\/openai$/i.test(clean)) return `${clean}/models`;
  if (/\/v\d+(beta|alpha)?$/i.test(clean)) return `${clean}/models`;
  return `${clean}/v1/models`;
}

function uniqueStrings(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const clean = (item || '').trim();
    if (!clean) continue;
    if (!seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

export async function discoverModelsForEndpoint(params: {
  kind: DiscoveryKind;
  baseUrl?: string;
  apiKey?: string;
  proxyUrl?: string | null;
  proxyAuthHeader?: string;
  customHeaders?: Record<string, string>;
  cachedModels?: string[];
  timeoutMs?: number;
}): Promise<ModelDiscoveryResult> {
  const cached = uniqueStrings(params.cachedModels || []);
  const endpoint = resolveModelsEndpoint(params.kind, params.baseUrl);
  const timeoutMs = params.timeoutMs ?? 12000;

  try {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...(params.customHeaders || {}),
    };
    let finalUrl = endpoint;

    if (params.kind === 'gemini') {
      if (!params.apiKey) {
        return {
          ok: cached.length > 0,
          models: cached,
          source: cached.length > 0 ? 'cache' : 'none',
          endpoint,
          error: 'No hay GEMINI_API_KEY configurada en la bóveda.',
        };
      }
      finalUrl = `${endpoint}?key=${encodeURIComponent(params.apiKey)}&pageSize=100`;
    } else if (params.kind === 'anthropic') {
      if (params.apiKey) headers['x-api-key'] = params.apiKey;
      headers['anthropic-version'] = '2023-06-01';
    } else if (params.apiKey) {
      headers.Authorization = `Bearer ${params.apiKey}`;
    }

    const res = await outboundHttpRequest(finalUrl, {
      method: 'GET',
      headers,
      proxyUrl: params.proxyUrl,
      proxyAuthHeader: params.proxyAuthHeader,
      timeoutMs,
    });

    if (!res.ok) {
      return {
        ok: cached.length > 0,
        models: cached,
        source: cached.length > 0 ? 'cache' : 'none',
        endpoint,
        error: `El servidor respondió HTTP ${res.status}: ${res.text.slice(0, 180)}`,
      };
    }

    const parsed = JSON.parse(res.text) as Record<string, unknown>;
    const found: string[] = [];

    if (params.kind === 'ollama') {
      const modelsArr = Array.isArray(parsed.models) ? parsed.models : [];
      for (const m of modelsArr) {
        if (m && typeof m === 'object') {
          const rec = m as { name?: string; model?: string };
          if (rec.name) found.push(rec.name);
          else if (rec.model) found.push(rec.model);
        }
      }
    } else if (params.kind === 'gemini') {
      const modelsArr = Array.isArray(parsed.models) ? parsed.models : [];
      for (const m of modelsArr) {
        if (!m || typeof m !== 'object') continue;
        const rec = m as {
          name?: string;
          supportedGenerationMethods?: string[];
        };
        if (!rec.name) continue;
        const methods = rec.supportedGenerationMethods;
        if (
          Array.isArray(methods) &&
          !methods.some((x) => /generateContent|streamGenerateContent/i.test(x))
        ) {
          continue;
        }
        const cleanId = rec.name.replace(/^models\//i, '').trim();
        if (cleanId && !/imagen|veo|embedding|aqa|tts/i.test(cleanId)) {
          found.push(cleanId);
        }
      }
    } else {
      const dataArr = Array.isArray(parsed.data)
        ? parsed.data
        : Array.isArray(parsed.models)
          ? parsed.models
          : Array.isArray(parsed)
            ? parsed
            : [];
      for (const m of dataArr) {
        if (typeof m === 'string') {
          found.push(m);
        } else if (m && typeof m === 'object') {
          const rec = m as { id?: string; name?: string; model?: string };
          if (rec.id) found.push(rec.id);
          else if (rec.name) found.push(rec.name);
          else if (rec.model) found.push(rec.model);
        }
      }
    }

    const models = uniqueStrings(found);
    if (models.length > 0) {
      return { ok: true, models, source: 'live', endpoint };
    }
    return {
      ok: cached.length > 0,
      models: cached,
      source: cached.length > 0 ? 'cache' : 'none',
      endpoint,
      error: 'El endpoint respondió sin modelos en la lista.',
    };
  } catch (err) {
    return {
      ok: cached.length > 0,
      models: cached,
      source: cached.length > 0 ? 'cache' : 'none',
      endpoint,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function getActiveEndpointDescriptor(session: AuthenticatedCliSession): {
  kind: DiscoveryKind;
  label: string;
  baseUrl: string;
  model: string;
  apiKey: string;
  secretEnvVar: string;
  proxyUrl: string | null;
  proxyAuthHeader?: string;
  customHeaders: Record<string, string>;
  cachedModels: string[];
} {
  const cfg = session.config;
  const provider = cfg.aiProvider || 'gemini';
  const proxyAuthHeader = buildProxyAuthHeader(session);
  const globalProxyUrl = cfg.proxyEnabled
    ? (cfg.corporateProxyUrl || session.getSecret('CORPORATE_PROXY_URL') || '').trim() || null
    : null;

  if (provider === 'ollama') {
    const net = resolveNetworkProxy(cfg, {
      proxyMode: cfg.ollamaProxyMode || 'direct',
      proxyUrl: cfg.ollamaProxyUrl,
      headers: cfg.ollamaHeaders,
    });
    const secretVar = (cfg.ollamaSecretEnvVar ?? 'OLLAMA_API_KEY').trim();
    const customHeaders: Record<string, string> = {};
    for (const h of net.customHeaders) {
      if (h.name && h.value) customHeaders[h.name] = h.value;
    }
    return {
      kind: 'ollama',
      label: 'Ollama',
      baseUrl: (cfg.ollamaUrl || 'http://localhost:11434').replace(/\/+$/, ''),
      model: (cfg.ollamaModel || 'llama3.2').trim(),
      apiKey: secretVar && secretVar !== 'NONE' ? session.getSecret(secretVar) : '',
      secretEnvVar: secretVar,
      proxyUrl: net.proxyEnabled
        ? net.proxyUrl || session.getSecret('CORPORATE_PROXY_URL') || null
        : null,
      proxyAuthHeader,
      customHeaders,
      cachedModels: cfg.ollamaModel ? [cfg.ollamaModel] : [],
    };
  }

  if (provider === 'oneai' || provider === 'webservice') {
    const conn = resolveActiveConnector({ ...cfg, aiProvider: provider });
    const prof = conn.profile;
    const net = resolveNetworkProxy(cfg, {
      proxyMode: prof.proxyMode,
      proxyUrl: prof.proxyUrl,
      headers: prof.headers,
    });
    let apiKey = '';
    if (prof.secretEnvVar && prof.secretEnvVar !== 'NONE') {
      apiKey = session.getSecret(prof.secretEnvVar);
      if (!apiKey && conn.key === 'oneai') {
        apiKey =
          session.getSecret('ONEAI_API_KEY') ||
          session.getSecret('ONEAIAPIKEY_API_KEY');
      }
    }
    const customHeaders: Record<string, string> = {};
    for (const h of net.customHeaders) {
      if (h.name && h.value) customHeaders[h.name] = h.value;
    }
    const kind: DiscoveryKind =
      prof.platform === 'anthropic'
        ? 'anthropic'
        : prof.platform === 'custom-rest'
          ? 'custom-rest'
          : 'openai-compat';
    const label = conn.savedConnector
      ? `${conn.savedConnector.name} (${prof.platform})`
      : conn.scope === 'oneai'
        ? 'OneAI'
        : prof.platform;
    return {
      kind,
      label,
      baseUrl: (prof.baseUrl || '').replace(/\/+$/, ''),
      model: (prof.model || '').trim(),
      apiKey,
      secretEnvVar: prof.secretEnvVar || 'WEBSERVICE_API_KEY',
      proxyUrl: net.proxyEnabled
        ? net.proxyUrl || session.getSecret('CORPORATE_PROXY_URL') || null
        : null,
      proxyAuthHeader,
      customHeaders,
      cachedModels: uniqueStrings([
        ...(prof.discoveredModels || []),
        ...(prof.model ? [prof.model] : []),
      ]),
    };
  }

  return {
    kind: 'gemini',
    label: 'Gemini API',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model:
      (cfg.geminiModel || '').trim() ||
      (cfg.reasoningMode === 'deep' ? 'gemini-4-neon' : 'gemini-4-hydrogen'),
    apiKey: session.getSecret('GEMINI_API_KEY'),
    secretEnvVar: 'GEMINI_API_KEY',
    proxyUrl: globalProxyUrl,
    proxyAuthHeader,
    customHeaders: {},
    cachedModels: cfg.geminiModel ? [cfg.geminiModel] : [],
  };
}

export async function discoverModelsForActiveSession(
  session: AuthenticatedCliSession,
): Promise<ModelDiscoveryResult> {
  const desc = getActiveEndpointDescriptor(session);
  const result = await discoverModelsForEndpoint({
    kind: desc.kind,
    baseUrl: desc.baseUrl,
    apiKey: desc.apiKey,
    proxyUrl: desc.proxyUrl,
    proxyAuthHeader: desc.proxyAuthHeader,
    customHeaders: desc.customHeaders,
    cachedModels: desc.cachedModels,
  });

  if (result.source === 'live' && result.models.length > 0) {
    saveDiscoveredModelsCache(session, result.models);
  }
  return result;
}

function saveDiscoveredModelsCache(
  session: AuthenticatedCliSession,
  models: string[],
): void {
  const cfg = session.config;
  const provider = cfg.aiProvider || 'gemini';
  if (provider === 'oneai') {
    if (!cfg.connectorProfilesByKey) {
      cfg.connectorProfilesByKey = { ...DEFAULT_CONNECTOR_PROFILES };
    }
    const prev = getConnectorConfig(cfg, 'oneai');
    cfg.connectorProfilesByKey.oneai = {
      ...prev,
      discoveredModels: uniqueStrings([...models, ...(prev.discoveredModels || [])]).slice(0, 120),
    };
    session.persistConfigToDisk();
  } else if (provider === 'webservice') {
    if (cfg.activeSavedConnectorId && Array.isArray(cfg.savedConnectors)) {
      const idx = cfg.savedConnectors.findIndex(
        (c) => c.id === cfg.activeSavedConnectorId,
      );
      if (idx >= 0) {
        cfg.savedConnectors[idx] = {
          ...cfg.savedConnectors[idx],
          discoveredModels: uniqueStrings([
            ...models,
            ...(cfg.savedConnectors[idx].discoveredModels || []),
          ]).slice(0, 120),
        };
        session.persistConfigToDisk();
        return;
      }
    }
    const wsKey =
      cfg.webservicePlatform && cfg.webservicePlatform !== 'oneai'
        ? cfg.webservicePlatform
        : 'openai-compat';
    if (!cfg.connectorProfilesByKey) {
      cfg.connectorProfilesByKey = { ...DEFAULT_CONNECTOR_PROFILES };
    }
    const prev = getConnectorConfig(cfg, wsKey);
    cfg.connectorProfilesByKey[wsKey] = {
      ...prev,
      discoveredModels: uniqueStrings([...models, ...(prev.discoveredModels || [])]).slice(0, 120),
    };
    session.persistConfigToDisk();
  }
}

export function listAllWebservices(
  session: AuthenticatedCliSession,
): WebserviceListItem[] {
  const cfg = session.config;
  const activeProv = cfg.aiProvider || 'gemini';
  const activeSavedId = cfg.activeSavedConnectorId || '';
  const activeWsPlat =
    cfg.webservicePlatform && cfg.webservicePlatform !== 'oneai'
      ? cfg.webservicePlatform
      : 'openai-compat';

  const hasSecret = (envVar?: string): boolean => {
    const clean = (envVar || '').trim().toUpperCase();
    if (!clean || clean === 'NONE') return true;
    return Boolean(session.getSecret(clean));
  };

  const items: WebserviceListItem[] = [];

  // 1) User's saved connectors first
  for (const sc of cfg.savedConnectors || []) {
    items.push({
      id: `saved:${sc.id}`,
      label: `${sc.name} (${sc.platform})`,
      provider: 'webservice',
      platform: sc.platform,
      baseUrl: sc.baseUrl,
      model: sc.model,
      secretEnvVar: sc.secretEnvVar || 'WEBSERVICE_API_KEY',
      hasKey: hasSecret(sc.secretEnvVar),
      active: activeProv === 'webservice' && activeSavedId === sc.id,
      savedConnector: sc,
      proxyMode: sc.proxyMode,
      proxyUrl: sc.proxyUrl,
      customPath: sc.customPath,
      discoveredModels: sc.discoveredModels,
    });
  }

  // 2) Core built-in platforms
  const geminiKey = Boolean(session.getSecret('GEMINI_API_KEY'));
  items.push({
    id: 'builtin:gemini',
    label: 'Gemini API (nativo Google)',
    provider: 'gemini',
    platform: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: (cfg.geminiModel || '').trim() || '(automático / descubrir)',
    secretEnvVar: 'GEMINI_API_KEY',
    hasKey: geminiKey,
    active: activeProv === 'gemini',
  });

  const oneaiProf = getConnectorConfig(cfg, 'oneai');
  items.push({
    id: 'builtin:oneai',
    label: 'OneAI',
    provider: 'oneai',
    platform: 'oneai',
    baseUrl: oneaiProf.baseUrl,
    model: oneaiProf.model,
    secretEnvVar: oneaiProf.secretEnvVar,
    hasKey: Boolean(
      session.getSecret(oneaiProf.secretEnvVar) ||
        session.getSecret('ONEAI_API_KEY') ||
        session.getSecret('ONEAIAPIKEY_API_KEY'),
    ),
    active: activeProv === 'oneai',
    proxyMode: oneaiProf.proxyMode,
    proxyUrl: oneaiProf.proxyUrl,
    discoveredModels: oneaiProf.discoveredModels,
  });

  const builtInWs: WebservicePlatform[] = [
    'openai-compat',
    'anthropic',
    'lmstudio',
    'openwebui',
    'custom-rest',
  ];
  for (const plat of builtInWs) {
    const prof = getConnectorConfig(cfg, plat);
    items.push({
      id: `builtin:${plat}`,
      label: `Webservice ${plat}`,
      provider: 'webservice',
      platform: plat,
      baseUrl: prof.baseUrl,
      model: prof.model,
      secretEnvVar: prof.secretEnvVar,
      hasKey: hasSecret(prof.secretEnvVar),
      active:
        activeProv === 'webservice' &&
        !activeSavedId &&
        activeWsPlat === plat,
      proxyMode: prof.proxyMode,
      proxyUrl: prof.proxyUrl,
      customPath: prof.customPath,
      discoveredModels: prof.discoveredModels,
    });
  }

  items.push({
    id: 'builtin:ollama',
    label: 'Ollama (local)',
    provider: 'ollama',
    platform: 'ollama',
    baseUrl: cfg.ollamaUrl || 'http://localhost:11434',
    model: cfg.ollamaModel || 'llama3.2',
    secretEnvVar: cfg.ollamaSecretEnvVar || 'NONE',
    hasKey: true,
    active: activeProv === 'ollama',
    proxyMode: cfg.ollamaProxyMode || 'direct',
    proxyUrl: cfg.ollamaProxyUrl,
  });

  return items;
}

export function formatConfigSummary(session: AuthenticatedCliSession): string {
  const desc = getActiveEndpointDescriptor(session);
  const cfg = session.config;
  const savedCount = (cfg.savedConnectors || []).length;
  const secretCount = session.secretsStatus.filter((s) => s.configured).length;
  const proxyInfo = desc.proxyUrl
    ? desc.proxyUrl
    : cfg.proxyEnabled
      ? 'Global activo (este conector usa directo)'
      : 'Directo (sin proxy)';

  return [
    `${ANSI.cyan}${ANSI.bold}Estado actual de PiAgentCLI v${PIAGENT_CLI_VERSION}${ANSI.reset}`,
    `  ${ANSI.gray}Motor / Webservice:${ANSI.reset} ${desc.label}`,
    `  ${ANSI.gray}Modelo activo:${ANSI.reset}      ${ANSI.brightCyan}${desc.model || '(sin definir)'}${ANSI.reset}`,
    `  ${ANSI.gray}Endpoint:${ANSI.reset}           ${desc.baseUrl || '(nativo)'}`,
    `  ${ANSI.gray}Llave:${ANSI.reset}              ${desc.secretEnvVar} (${desc.apiKey ? `${ANSI.green}✓ configurada${ANSI.reset}` : `${ANSI.yellow}✗ faltante${ANSI.reset}`})`,
    `  ${ANSI.gray}Red / Proxy:${ANSI.reset}        ${proxyInfo}`,
    `  ${ANSI.gray}Rol activo:${ANSI.reset}         ${session.activeRole.title}`,
    `  ${ANSI.gray}Guardados:${ANSI.reset}          ${savedCount} webservices · ${secretCount} credenciales · ${session.memories.length} memorias`,
  ].join('\n');
}

export function matchLocalConfigIntent(rawInput: string): LocalConfigIntent | null {
  const text = (rawInput || '').trim();
  if (!text) return null;
  const lower = text.toLowerCase();

  // Never intercept obvious coding/project-building prompts like:
  // "crea un webservice en node", "agrega un endpoint api en server.ts", "edita src/api.ts"
  const isCodingTask =
    /\b(en\s+(node|nodejs|python|java|go|rust|php|c#|dotnet|express|fastapi|flask|spring|laravel|react|next|vite|html|css|js|ts|typescript|javascript)|archivo|server\.ts|app\.tsx|\.ts\b|\.js\b|\.py\b|\.cs\b|\.php\b|carpeta|proyecto|base de datos|sql|postgres|mongo|rest api para|endpoint)\b/i.test(
      lower,
    );

  // Explicit menu / config help
  if (
    /^(config|configuración|configuracion|ajustes|opciones|menu|menú|panel|\/config|\/menu)$/i.test(
      lower,
    ) ||
    /\b(abrir|abre|mostrar|muestra|ver)\s+(el\s+)?(menú|menu|panel|configuración|configuracion|ajustes)\b/i.test(
      lower,
    )
  ) {
    return { kind: 'menu' };
  }

  // Status / current model check
  if (
    /^(estado|status|modelo actual|que modelo|qué modelo|\/status)$/i.test(lower) ||
    /\b(qu[eé]\s+modelo|cu[aá]l\s+(es\s+el\s+)?modelo|qu[eé]\s+proveedor|qu[eé]\s+webservice|en\s+qu[eé]\s+modelo)\b/i.test(
      lower,
    ) &&
      lower.length < 90
  ) {
    return { kind: 'status' };
  }

  // Direct set model: "usa el modelo gpt-4o-mini" / "cambia al modelo llama3.2" / "modelo: deepseek-chat"
  const directModelMatch = text.match(
    /^(?:cambi(?:a|ar)\s+(?:de\s+)?(?:el\s+)?(?:al\s+)?modelo(?:\s+a)?|usa(?:r)?\s+(?:el\s+)?modelo|pon(?:er)?\s+(?:el\s+)?modelo|modelo|\/model)\s*[:=]?\s+([a-zA-Z0-9._:/-]+)\s*$/i,
  );
  if (directModelMatch?.[1]) {
    const candidate = directModelMatch[1].trim();
    if (!/^(actual|disponibles|lista|listar|otro|por|favor)$/i.test(candidate)) {
      return { kind: 'set_model', model: candidate };
    }
  }

  // List or interactively switch models
  if (
    /^(modelos|modelo|listar modelos|ver modelos|cambiar modelo|cambiar de modelo|\/models|\/modelo)$/i.test(
      lower,
    ) ||
    /\b(cambi(?:a|ar|o|emos)\s+(?:de\s+|el\s+)?modelo|otro\s+modelo|elige\s+(?:un\s+)?modelo|elegir\s+modelo|seleccionar\s+modelo|listar?\s+(?:los\s+)?modelos|ver\s+(?:los\s+)?modelos|qu[eé]\s+modelos\s+(?:hay|tengo|est[aá]n))\b/i.test(
      lower,
    )
  ) {
    return { kind: 'models' };
  }

  // Add webservice / connection (strictly avoid coding requests!)
  if (
    !isCodingTask &&
    (/\b(agreg(?:a|ar)|añad(?:e|ir)|configur(?:a|ar)|registr(?:a|ar)|cre(?:a|ar)|nuevo|nueva|conectar|integr(?:a|ar))\s+(?:un\s+|una\s+|mi\s+)?(webservice|web service|conector|conexi[oó]n|proveedor|api externa|api de ia|servidor llm|endpoint de ia)\b/i.test(
      lower,
    ) ||
      /^(agregar webservice|nuevo webservice|añadir webservice|nueva conexion|nueva conexión|agregar conexion|agregar conexión|\/add-webservice)$/i.test(
        lower,
      ))
  ) {
    return { kind: 'add_webservice' };
  }

  // Edit webservice / connection
  if (
    !isCodingTask &&
    /\b(edit(?:a|ar)|modific(?:a|ar)|actualiz(?:a|ar)|correg(?:ir|í)|corrig(?:e))\s+(?:un\s+|una\s+|el\s+|la\s+|mi\s+|mis\s+)?(webservice|web service|webservices|conector|conexi[oó]n|conexiones|proveedor|api de ia|api externa)\b/i.test(
      lower,
    )
  ) {
    return { kind: 'edit_webservice' };
  }

  // Delete webservice / connection
  if (
    !isCodingTask &&
    /\b(elimin(?:a|ar)|borr(?:a|ar)|quit(?:a|ar))\s+(?:un\s+|una\s+|el\s+|la\s+|mi\s+)?(webservice|web service|conector|conexi[oó]n|api de ia|api externa)\b/i.test(
      lower,
    )
  ) {
    return { kind: 'delete_webservice' };
  }

  // Switch provider / webservice / connection
  if (
    /^(?:mis\s+)?(webservice|webservices|conexion|conexión|conexiones|proveedor|proveedores|conectores|cambiar proveedor|cambiar webservice|cambiar conexion|cambiar conexión|\/providers|\/webservice)$/i.test(
      lower,
    ) ||
    (!isCodingTask &&
      /\b(cambi(?:a|ar|o|emos)\s+(?:de\s+|el\s+|la\s+|al\s+)?(webservice|web service|proveedor|motor|conector|conexi[oó]n|api)|listar?\s+(?:los\s+|las\s+|mis\s+)?(webservices|web services|proveedores|conectores|conexiones)|ver\s+(?:los\s+|las\s+|mis\s+)?(webservices|web services|proveedores|conectores|conexiones))\b/i.test(
        lower,
      ))
  ) {
    return { kind: 'switch_provider' };
  }

  // Secrets / API keys vault management
  if (
    /^(llaves|claves|bóveda|boveda|api keys|secrets|\/keys|\/vault)$/i.test(lower) ||
    /\b(ver|listar|gestionar|agregar|añadir|cambiar|guardar|actualizar|borrar|eliminar)\s+(?:una\s+|las\s+|mis\s+|mi\s+)?(llave|llaves|clave|claves|api\s*key|api\s*keys|credencial|credenciales)\b/i.test(
      lower,
    )
  ) {
    return { kind: 'secrets' };
  }

  // Proxy settings
  if (
    /^(proxy|\/proxy)$/i.test(lower) ||
    /\b(configurar|cambiar|activar|desactivar|ver)\s+(?:el\s+)?proxy\b/i.test(lower)
  ) {
    return { kind: 'proxy' };
  }

  // Switch role
  if (
    /^(roles|rol|cambiar rol|\/roles)$/i.test(lower) ||
    /\b(cambi(?:a|ar)\s+(?:de\s+|el\s+)?rol|ver\s+(?:los\s+)?roles|listar\s+(?:los\s+)?roles)\b/i.test(
      lower,
    )
  ) {
    return { kind: 'roles' };
  }

  // Help / quick natural overview
  if (/^(ayuda|help|\?|comandos|\/help|\/ayuda)$/i.test(lower)) {
    return { kind: 'help' };
  }

  // Memory vault inspection & management
  if (
    /^(memorias|memoria|recuerdos|\/memories|\/memory)$/i.test(lower) ||
    /\b(ver|listar|mostrar|muestra|gestionar|borrar|eliminar|olvidar)\s+(?:las\s+|mis\s+|una\s+|la\s+)?(memorias|memoria|recuerdos)\b/i.test(
      lower,
    ) ||
    /\bqu[eé]\s+(recuerdas|has\s+aprendido|tienes\s+en\s+memoria)\b/i.test(lower)
  ) {
    return { kind: 'memories' };
  }

  return null;
}

async function ask(
  rl: readline.Interface,
  prompt: string,
): Promise<string> {
  try {
    return (await rl.question(prompt)).trim();
  } catch {
    return '';
  }
}

export async function interactiveSwitchModel(
  session: AuthenticatedCliSession,
  rl: readline.Interface,
): Promise<{ changed: boolean; model?: string }> {
  const desc = getActiveEndpointDescriptor(session);
  console.log('');
  console.log(
    `${ANSI.cyan}${ANSI.bold}Selector de Modelo${ANSI.reset} ${ANSI.gray}· ${desc.label} (${desc.baseUrl || 'nativo'})${ANSI.reset}`,
  );
  console.log(
    `${ANSI.gray}Modelo actual:${ANSI.reset} ${ANSI.brightCyan}${desc.model || '(sin definir)'}${ANSI.reset}`,
  );
  console.log(`${ANSI.dim}Consultando modelos disponibles en el endpoint...${ANSI.reset}`);

  const discovered = await discoverModelsForActiveSession(session);
  let models = [...discovered.models];

  if (discovered.source === 'live') {
    console.log(
      `${ANSI.green}✓ ${models.length} modelos obtenidos en vivo${ANSI.reset} ${ANSI.gray}(${discovered.endpoint})${ANSI.reset}`,
    );
  } else if (discovered.source === 'cache') {
    console.log(
      `${ANSI.yellow}⚠ No se pudo consultar en vivo (${discovered.error || 'sin respuesta'}). Mostrando ${models.length} modelos guardados.${ANSI.reset}`,
    );
  } else {
    console.log(
      `${ANSI.yellow}⚠ No se encontraron modelos automáticamente (${discovered.error || 'sin lista'}). Puedes escribir cualquier ID de modelo manualmente.${ANSI.reset}`,
    );
  }

  let filter = '';
  while (true) {
    const shown = filter
      ? models.filter((m) => m.toLowerCase().includes(filter.toLowerCase()))
      : models;

    if (shown.length > 0) {
      const limit = 40;
      console.log('');
      shown.slice(0, limit).forEach((m, idx) => {
        const mark = m === desc.model ? `${ANSI.green} (actual)${ANSI.reset}` : '';
        console.log(`  ${ANSI.cyan}${String(idx + 1).padStart(2, ' ')}.${ANSI.reset} ${m}${mark}`);
      });
      if (shown.length > limit) {
        console.log(
          `${ANSI.gray}  ... y ${shown.length - limit} más. Escribe "f <texto>" para filtrar.${ANSI.reset}`,
        );
      }
    }

    console.log('');
    const choice = await ask(
      rl,
      `Número, ID de modelo manual, "f <filtro>", o Enter para cancelar: `,
    );
    if (!choice) return { changed: false };

    if (/^f\s+/i.test(choice)) {
      filter = choice.slice(2).trim();
      continue;
    }

    const num = Number(choice);
    if (Number.isInteger(num) && num >= 1 && num <= Math.min(shown.length, 40)) {
      const selected = shown[num - 1];
      session.setActiveModelInSession(selected);
      console.log(
        `${ANSI.green}✓ Modelo cambiado y guardado:${ANSI.reset} ${ANSI.bold}${selected}${ANSI.reset}\n`,
      );
      return { changed: true, model: selected };
    }

    session.setActiveModelInSession(choice);
    console.log(
      `${ANSI.green}✓ Modelo personalizado guardado:${ANSI.reset} ${ANSI.bold}${choice}${ANSI.reset}\n`,
    );
    return { changed: true, model: choice };
  }
}

const PLATFORM_OPTIONS: Array<{
  id: WebservicePlatform;
  label: string;
  defaultUrl: string;
  defaultKey: string;
}> = [
  {
    id: 'openai-compat',
    label: 'OpenAI-compatible (OpenAI, DeepSeek, Groq, OpenRouter, Gemini OpenAI, vLLM)',
    defaultUrl: 'https://api.openai.com/v1',
    defaultKey: 'OPENAI_API_KEY',
  },
  {
    id: 'anthropic',
    label: 'Anthropic (Claude Messages API)',
    defaultUrl: 'https://api.anthropic.com',
    defaultKey: 'ANTHROPIC_API_KEY',
  },
  {
    id: 'oneai',
    label: 'OneAI',
    defaultUrl: 'https://api.oneaiapikey.com/v1',
    defaultKey: 'ONEAI_API_KEY',
  },
  {
    id: 'lmstudio',
    label: 'LM Studio (local)',
    defaultUrl: 'http://localhost:1234/v1',
    defaultKey: 'NONE',
  },
  {
    id: 'openwebui',
    label: 'Open WebUI',
    defaultUrl: 'http://localhost:3000',
    defaultKey: 'WEBSERVICE_API_KEY',
  },
  {
    id: 'custom-rest',
    label: 'REST personalizado',
    defaultUrl: 'https://api.miempresa.com/v1/agent',
    defaultKey: 'WEBSERVICE_API_KEY',
  },
];

function isBackCmd(input: string): boolean {
  return /^(<|<<|\.\.|atras|atrás|volver|anterior)$/i.test(input.trim());
}

function isCancelCmd(input: string): boolean {
  return /^(cancelar|cancel|salir|abortar|descartar)$/i.test(input.trim());
}

function isClearCmd(input: string): boolean {
  return /^(-|borrar|limpiar|ninguno|ninguna|vaciar)$/i.test(input.trim());
}

function maskPreview(val: string): string {
  const clean = (val || '').trim();
  if (!clean) return '';
  if (clean.length <= 8) return '•'.repeat(Math.max(6, clean.length));
  return `${clean.slice(0, 3)}••••${clean.slice(-4)}`;
}

async function promptModelSelectionForDraft(
  session: AuthenticatedCliSession,
  rl: readline.Interface,
  draft: {
    platform: WebservicePlatform;
    baseUrl: string;
    apiKey: string;
    proxyMode: ConnectorProxyMode;
    proxyUrl: string;
    currentModel?: string;
  },
): Promise<{ model: string; discoveredModels: string[]; action: 'ok' | 'back' | 'cancel' }> {
  console.log(`${ANSI.dim}\nConsultando modelos en ${draft.baseUrl}...${ANSI.reset}`);
  const effectiveProxy =
    draft.proxyMode === 'direct'
      ? null
      : draft.proxyMode === 'custom'
        ? draft.proxyUrl || null
        : session.config.proxyEnabled
          ? (session.config.corporateProxyUrl || session.getSecret('CORPORATE_PROXY_URL') || '').trim() || null
          : null;

  const discKind: DiscoveryKind =
    draft.platform === 'anthropic'
      ? 'anthropic'
      : draft.platform === 'custom-rest'
        ? 'custom-rest'
        : 'openai-compat';

  const discovered = await discoverModelsForEndpoint({
    kind: discKind,
    baseUrl: draft.baseUrl,
    apiKey: draft.apiKey,
    proxyUrl: effectiveProxy,
    proxyAuthHeader: buildProxyAuthHeader(session),
  });

  if (discovered.models.length > 0) {
    console.log(`${ANSI.green}✓ ${discovered.models.length} modelos encontrados:${ANSI.reset}`);
    discovered.models.slice(0, 30).forEach((m, idx) => {
      const mark = m === draft.currentModel ? `${ANSI.green} (actual)${ANSI.reset}` : '';
      console.log(`  ${ANSI.cyan}${String(idx + 1).padStart(2, ' ')}.${ANSI.reset} ${m}${mark}`);
    });
    if (discovered.models.length > 30) {
      console.log(`${ANSI.gray}  ... y ${discovered.models.length - 30} más (puedes escribir el ID manualmente).${ANSI.reset}`);
    }
  } else {
    console.log(
      `${ANSI.yellow}No se listaron modelos automáticamente (${discovered.error || 'sin respuesta'}). Puedes escribir cualquier ID manualmente.${ANSI.reset}`,
    );
  }

  const defaultHint = draft.currentModel
    ? ` [${draft.currentModel}]`
    : discovered.models.length > 0
      ? ' [1]'
      : '';

  while (true) {
    const mChoice = await ask(
      rl,
      `Modelo (número, ID manual, "atras" o "cancelar")${defaultHint}: `,
    );
    if (isCancelCmd(mChoice)) {
      return { model: draft.currentModel || '', discoveredModels: discovered.models, action: 'cancel' };
    }
    if (isBackCmd(mChoice)) {
      return { model: draft.currentModel || '', discoveredModels: discovered.models, action: 'back' };
    }
    if (!mChoice) {
      if (draft.currentModel) {
        return { model: draft.currentModel, discoveredModels: discovered.models, action: 'ok' };
      }
      if (discovered.models.length > 0) {
        return { model: discovered.models[0], discoveredModels: discovered.models, action: 'ok' };
      }
      console.log(`${ANSI.yellow}Escribe un ID de modelo o escribe "atras"/"cancelar".${ANSI.reset}`);
      continue;
    }
    const mNum = Number(mChoice);
    if (
      discovered.models.length > 0 &&
      Number.isInteger(mNum) &&
      mNum >= 1 &&
      mNum <= Math.min(discovered.models.length, 30)
    ) {
      return {
        model: discovered.models[mNum - 1],
        discoveredModels: discovered.models,
        action: 'ok',
      };
    }
    return { model: mChoice, discoveredModels: discovered.models, action: 'ok' };
  }
}

export async function interactiveSwitchWebservice(
  session: AuthenticatedCliSession,
  rl: readline.Interface,
): Promise<{ changed: boolean }> {
  let anyChanged = false;
  while (true) {
    const items = listAllWebservices(session);
    const saved = session.config.savedConnectors || [];
    console.log('');
    console.log(`${ANSI.cyan}${ANSI.bold}Proveedores y Webservices disponibles${ANSI.reset}`);
    items.forEach((it, idx) => {
      const keyTag = it.hasKey
        ? `${ANSI.green}✓ llave${ANSI.reset}`
        : `${ANSI.yellow}✗ sin llave (${it.secretEnvVar})${ANSI.reset}`;
      const activeTag = it.active ? ` ${ANSI.brightCyan}[ACTIVO]${ANSI.reset}` : '';
      const editableTag = it.savedConnector ? ` ${ANSI.gray}[editable]${ANSI.reset}` : '';
      console.log(
        `  ${ANSI.cyan}${String(idx + 1).padStart(2, ' ')}.${ANSI.reset} ${it.label}${activeTag}${editableTag}`,
      );
      console.log(
        `      ${ANSI.gray}${it.model || '(sin modelo)'} · ${it.baseUrl} · ${ANSI.reset}${keyTag}`,
      );
    });
    console.log(`  ${ANSI.cyan} +.${ANSI.reset} ${ANSI.bold}Agregar un nuevo webservice${ANSI.reset}`);
    if (saved.length > 0) {
      console.log(
        `  ${ANSI.gray}Acciones: "e <n>" editar · "d <n>" borrar · "+" agregar · Enter volver${ANSI.reset}`,
      );
    } else {
      console.log(`  ${ANSI.gray}Acciones: número activar · "+" agregar · Enter volver${ANSI.reset}`);
    }
    console.log('');

    const choice = await ask(rl, 'Opción: ');
    if (!choice || isCancelCmd(choice) || isBackCmd(choice)) {
      return { changed: anyChanged };
    }
    if (choice === '+' || /^(nuevo|agregar|añadir)$/i.test(choice)) {
      const res = await interactiveAddWebservice(session, rl);
      if (res.changed) return { changed: true };
      continue;
    }

    const editMatch = choice.match(/^(?:e|editar)\s*(\d*)$/i);
    if (editMatch) {
      const numStr = editMatch[1];
      if (numStr) {
        const idx = Number(numStr) - 1;
        const target = items[idx]?.savedConnector;
        if (!target) {
          console.log(`${ANSI.yellow}Solo puedes editar tus conexiones guardadas marcadas como [editable].${ANSI.reset}`);
          continue;
        }
        const res = await interactiveEditWebservice(session, rl, target.id);
        if (res.changed) anyChanged = true;
      } else {
        const res = await interactiveEditWebservice(session, rl);
        if (res.changed) anyChanged = true;
      }
      continue;
    }

    const delMatch = choice.match(/^(?:d|b|borrar|eliminar|quitar)\s*(\d*)$/i);
    if (delMatch) {
      const numStr = delMatch[1];
      if (numStr) {
        const idx = Number(numStr) - 1;
        const target = items[idx]?.savedConnector;
        if (!target) {
          console.log(`${ANSI.yellow}Solo puedes borrar tus conexiones guardadas marcadas como [editable].${ANSI.reset}`);
          continue;
        }
        const confirm = await ask(rl, `¿Confirmas borrar "${target.name}"? (s/N): `);
        if (/^(s|si|sí|y|yes)$/i.test(confirm)) {
          const res = session.deleteSavedConnector(target.id);
          if (res.ok) {
            console.log(`${ANSI.green}✓ Eliminado "${res.removedName}".${ANSI.reset}`);
            anyChanged = true;
          } else {
            console.log(`${ANSI.red}${res.error}${ANSI.reset}`);
          }
        }
      } else {
        const res = await interactiveDeleteWebservice(session, rl);
        if (res.changed) anyChanged = true;
      }
      continue;
    }

    const num = Number(choice);
    if (!Number.isInteger(num) || num < 1 || num > items.length) {
      console.log(`${ANSI.yellow}Opción inválida. Usa un número, "+", "e <n>", "d <n>" o Enter.${ANSI.reset}`);
      continue;
    }

    const chosen = items[num - 1];
    if (chosen.savedConnector) {
      session.updateActiveProviderInSession({
        aiProvider: 'webservice',
        activeSavedConnectorId: chosen.savedConnector.id,
        webservicePlatform: chosen.savedConnector.platform,
        webserviceUrl: chosen.savedConnector.baseUrl,
        webserviceModel: chosen.savedConnector.model,
        webserviceSecretEnvVar: chosen.savedConnector.secretEnvVar,
        webserviceCustomPath: chosen.savedConnector.customPath || '',
      });
    } else if (chosen.provider === 'gemini') {
      session.updateActiveProviderInSession({
        aiProvider: 'gemini',
        activeSavedConnectorId: '',
      });
    } else if (chosen.provider === 'oneai') {
      session.updateActiveProviderInSession({
        aiProvider: 'oneai',
        activeSavedConnectorId: '',
      });
    } else if (chosen.provider === 'ollama') {
      session.updateActiveProviderInSession({
        aiProvider: 'ollama',
        activeSavedConnectorId: '',
      });
    } else {
      const plat = chosen.platform as WebservicePlatform;
      const prof = getConnectorConfig(session.config, plat);
      session.updateActiveProviderInSession({
        aiProvider: 'webservice',
        activeSavedConnectorId: '',
        webservicePlatform: plat,
        webserviceUrl: prof.baseUrl,
        webserviceModel: prof.model,
        webserviceSecretEnvVar: prof.secretEnvVar,
        webserviceCustomPath: prof.customPath || '',
      });
    }

    console.log(
      `${ANSI.green}✓ Proveedor activo:${ANSI.reset} ${ANSI.bold}${chosen.label}${ANSI.reset}`,
    );

    if (!chosen.hasKey && chosen.secretEnvVar && chosen.secretEnvVar !== 'NONE') {
      const keyInput = await ask(
        rl,
        `Este conector no tiene ${chosen.secretEnvVar}. Pégala ahora para cifrarla en la bóveda (o Enter para omitir): `,
      );
      if (keyInput && !isCancelCmd(keyInput)) {
        const savedKey = session.saveSecretToVault(chosen.secretEnvVar, keyInput);
        if (savedKey.ok) {
          console.log(
            `${ANSI.green}✓ Llave ${savedKey.name} guardada cifrada (${savedKey.maskedPreview}).${ANSI.reset}`,
          );
        } else {
          console.log(`${ANSI.yellow}⚠ ${savedKey.error}${ANSI.reset}`);
        }
      }
    }

    const pickModel = await ask(rl, '¿Quieres elegir/descubrir el modelo ahora? (s/N): ');
    if (/^(s|si|sí|y|yes)$/i.test(pickModel)) {
      await interactiveSwitchModel(session, rl);
    } else {
      console.log('');
    }
    return { changed: true };
  }
}

export async function interactiveAddWebservice(
  session: AuthenticatedCliSession,
  rl: readline.Interface,
): Promise<{ changed: boolean }> {
  console.log('');
  console.log(`${ANSI.cyan}${ANSI.bold}Agregar nuevo Webservice / API${ANSI.reset}`);
  console.log(
    `${ANSI.dim}En cualquier paso puedes escribir "atras" para corregir el anterior o "cancelar" para salir sin guardar.${ANSI.reset}`,
  );

  let name = '';
  let platform: WebservicePlatform = 'openai-compat';
  let baseUrl = '';
  let customPath = '';
  let secretEnvVar = 'OPENAI_API_KEY';
  let pendingSecretValue: string | null = null; // null = keep existing vault value
  let clearPendingSecret = false;
  let proxyMode: ConnectorProxyMode = 'inherit';
  let proxyUrl = '';
  let model = '';
  let discoveredModels: string[] = [];

  const getPlatInfo = (id: WebservicePlatform) =>
    PLATFORM_OPTIONS.find((p) => p.id === id) || PLATFORM_OPTIONS[0];

  const getEffectiveApiKeyForDiscovery = (): string => {
    if (secretEnvVar === 'NONE' || clearPendingSecret) return '';
    if (pendingSecretValue !== null) return pendingSecretValue;
    return session.getSecret(secretEnvVar);
  };

  const editName = async (): Promise<'ok' | 'back' | 'cancel'> => {
    const def = name ? ` [${name}]` : '';
    const v = await ask(rl, `\n[1/7] Nombre visible (ej. Mi OpenRouter, Groq)${def}: `);
    if (isCancelCmd(v)) return 'cancel';
    if (isBackCmd(v)) return 'back';
    if (v) {
      name = v;
      return 'ok';
    }
    if (name) return 'ok';
    return 'cancel';
  };

  const editPlatform = async (): Promise<'ok' | 'back' | 'cancel'> => {
    console.log('\n[2/7] Tipo de plataforma:');
    PLATFORM_OPTIONS.forEach((p, idx) => {
      const mark = p.id === platform ? `${ANSI.green} (actual)${ANSI.reset}` : '';
      console.log(`  ${ANSI.cyan}${idx + 1}.${ANSI.reset} ${p.id} — ${ANSI.gray}${p.label}${ANSI.reset}${mark}`);
    });
    const curIdx = Math.max(1, PLATFORM_OPTIONS.findIndex((p) => p.id === platform) + 1);
    const v = await ask(rl, `Número [${curIdx}]: `);
    if (isCancelCmd(v)) return 'cancel';
    if (isBackCmd(v)) return 'back';
    if (v) {
      const idx = Number(v) - 1;
      if (Number.isInteger(idx) && idx >= 0 && idx < PLATFORM_OPTIONS.length) {
        const nextPlat = PLATFORM_OPTIONS[idx];
        const prevPlat = getPlatInfo(platform);
        platform = nextPlat.id;
        if (!baseUrl || baseUrl === prevPlat.defaultUrl) {
          baseUrl = nextPlat.defaultUrl;
        }
        if (secretEnvVar === prevPlat.defaultKey && pendingSecretValue === null) {
          secretEnvVar = nextPlat.defaultKey;
        }
      } else {
        console.log(`${ANSI.yellow}Opción inválida, se mantiene "${platform}".${ANSI.reset}`);
      }
    } else if (!baseUrl) {
      baseUrl = getPlatInfo(platform).defaultUrl;
    }
    return 'ok';
  };

  const editBaseUrl = async (): Promise<'ok' | 'back' | 'cancel'> => {
    const defUrl = baseUrl || getPlatInfo(platform).defaultUrl;
    while (true) {
      const v = await ask(rl, `\n[3/7] URL base [${defUrl}]: `);
      if (isCancelCmd(v)) return 'cancel';
      if (isBackCmd(v)) return 'back';
      const candidate = (v || defUrl).trim().replace(/\/+$/, '');
      if (!/^https?:\/\//i.test(candidate)) {
        console.log(`${ANSI.red}La URL debe comenzar con http:// o https://. Intenta de nuevo o escribe "atras".${ANSI.reset}`);
        continue;
      }
      baseUrl = candidate;
      if (!proxyUrl && /localhost|127\.0\.0\.1/i.test(baseUrl)) {
        proxyMode = 'direct';
      }
      return 'ok';
    }
  };

  const editCustomPath = async (): Promise<'ok' | 'back' | 'cancel'> => {
    const defLabel = customPath || 'automática';
    const v = await ask(
      rl,
      `\n[4/7] Ruta personalizada opcional [${defLabel}] ("-" para limpiar, Enter mantener): `,
    );
    if (isCancelCmd(v)) return 'cancel';
    if (isBackCmd(v)) return 'back';
    if (isClearCmd(v)) {
      customPath = '';
    } else if (v) {
      customPath = v;
    }
    return 'ok';
  };

  const editSecret = async (): Promise<'ok' | 'back' | 'cancel'> => {
    const configuredSecrets = session.secretsStatus.filter((s) => s.configured);
    console.log('\n[5/7] Credencial / API Key:');
    if (configuredSecrets.length > 0) {
      console.log(
        `${ANSI.gray}Llaves ya en tu bóveda:${ANSI.reset} ${configuredSecrets.map((s) => s.name).join(', ')}`,
      );
    }
    const v = await ask(
      rl,
      `Variable en bóveda (o "NONE" si no requiere) [${secretEnvVar}]: `,
    );
    if (isCancelCmd(v)) return 'cancel';
    if (isBackCmd(v)) return 'back';
    if (v) {
      const nextVar = v.trim().toUpperCase();
      if (nextVar !== secretEnvVar) {
        pendingSecretValue = null;
        clearPendingSecret = false;
        secretEnvVar = nextVar;
      }
    }
    if (secretEnvVar === 'NONE') {
      pendingSecretValue = null;
      clearPendingSecret = false;
      return 'ok';
    }

    const existing = session.getSecret(secretEnvVar);
    const hasPending = pendingSecretValue !== null;
    const statusLabel = hasPending
      ? `pendiente por guardar (${maskPreview(pendingSecretValue!)})`
      : existing && !clearPendingSecret
        ? `ya en bóveda (${maskPreview(existing)})`
        : 'sin valor aún';

    const val = await ask(
      rl,
      `API Key para ${secretEnvVar} [${statusLabel}] (pega nueva, "-" para borrar, Enter mantener): `,
    );
    if (isCancelCmd(val)) return 'cancel';
    if (isBackCmd(val)) return 'back';
    if (isClearCmd(val)) {
      pendingSecretValue = null;
      clearPendingSecret = true;
      console.log(`${ANSI.gray}Se omitirá / limpiará la llave al guardar.${ANSI.reset}`);
    } else if (val) {
      pendingSecretValue = val;
      clearPendingSecret = false;
      console.log(`${ANSI.green}✓ API Key lista para cifrarse al guardar (${maskPreview(val)}).${ANSI.reset}`);
    }
    return 'ok';
  };

  const editProxy = async (): Promise<'ok' | 'back' | 'cancel'> => {
    console.log('\n[6/7] Modo de red / proxy:');
    console.log(`  ${ANSI.cyan}1.${ANSI.reset} inherit — Heredar proxy global`);
    console.log(`  ${ANSI.cyan}2.${ANSI.reset} direct  — Conexión directa`);
    console.log(`  ${ANSI.cyan}3.${ANSI.reset} custom  — Proxy específico para este webservice`);
    const defNum = proxyMode === 'direct' ? '2' : proxyMode === 'custom' ? '3' : '1';
    const v = await ask(rl, `Opción [${defNum}]: `);
    if (isCancelCmd(v)) return 'cancel';
    if (isBackCmd(v)) return 'back';
    const pick = v || defNum;
    proxyMode = pick === '2' ? 'direct' : pick === '3' ? 'custom' : 'inherit';
    if (proxyMode === 'custom') {
      const pUrl = await ask(
        rl,
        `URL del proxy [${proxyUrl || 'ej. http://proxy.empresa.com:8080'}] ("-" para limpiar): `,
      );
      if (isCancelCmd(pUrl)) return 'cancel';
      if (isBackCmd(pUrl)) return 'back';
      if (isClearCmd(pUrl)) {
        proxyUrl = '';
      } else if (pUrl) {
        proxyUrl = pUrl;
      }
    } else {
      proxyUrl = '';
    }
    return 'ok';
  };

  const editModel = async (): Promise<'ok' | 'back' | 'cancel'> => {
    console.log('\n[7/7] Modelo:');
    const res = await promptModelSelectionForDraft(session, rl, {
      platform,
      baseUrl,
      apiKey: getEffectiveApiKeyForDiscovery(),
      proxyMode,
      proxyUrl,
      currentModel: model,
    });
    if (res.action === 'cancel') return 'cancel';
    if (res.action === 'back') return 'back';
    model = res.model;
    discoveredModels = res.discoveredModels;
    return 'ok';
  };

  const steps = [editName, editPlatform, editBaseUrl, editCustomPath, editSecret, editProxy, editModel];
  let stepIdx = 0;
  while (stepIdx < steps.length) {
    const res = await steps[stepIdx]();
    if (res === 'cancel') {
      console.log(`${ANSI.gray}Creación cancelada. No se guardó ningún cambio ni llave.${ANSI.reset}\n`);
      return { changed: false };
    }
    if (res === 'back') {
      if (stepIdx === 0) {
        console.log(`${ANSI.gray}Creación cancelada.${ANSI.reset}\n`);
        return { changed: false };
      }
      stepIdx--;
      continue;
    }
    stepIdx++;
  }

  // Review / edit screen before saving!
  while (true) {
    const keyDisplay =
      secretEnvVar === 'NONE'
        ? 'NONE (sin llave)'
        : pendingSecretValue !== null
          ? `${secretEnvVar} · nueva (${maskPreview(pendingSecretValue)})`
          : clearPendingSecret
            ? `${secretEnvVar} · (se limpiará)`
            : session.getSecret(secretEnvVar)
              ? `${secretEnvVar} · en bóveda (${maskPreview(session.getSecret(secretEnvVar))})`
              : `${secretEnvVar} · (pendiente)`;

    console.log('');
    console.log(`${ANSI.cyan}${ANSI.bold}Revisa tu nueva conexión antes de guardar${ANSI.reset}`);
    console.log(`  ${ANSI.cyan}1.${ANSI.reset} Nombre:       ${name}`);
    console.log(`  ${ANSI.cyan}2.${ANSI.reset} Plataforma:   ${platform}`);
    console.log(`  ${ANSI.cyan}3.${ANSI.reset} URL base:     ${baseUrl}`);
    console.log(`  ${ANSI.cyan}4.${ANSI.reset} Ruta extra:   ${customPath || '(automática)'}`);
    console.log(`  ${ANSI.cyan}5.${ANSI.reset} API Key:      ${keyDisplay}`);
    console.log(`  ${ANSI.cyan}6.${ANSI.reset} Proxy:        ${proxyMode}${proxyUrl ? ` (${proxyUrl})` : ''}`);
    console.log(`  ${ANSI.cyan}7.${ANSI.reset} Modelo:       ${model}`);
    console.log('');
    const action = await ask(
      rl,
      'Enter o "g" guardar y activar · "1-7" editar campo · "r" redescubrir modelos · "c" descartar: ',
    );

    if (!action || /^(g|guardar|s|si|sí|ok)$/i.test(action)) {
      if (!name || !baseUrl || !model) {
        console.log(`${ANSI.red}Falta nombre, URL base o modelo antes de guardar.${ANSI.reset}`);
        continue;
      }
      if (secretEnvVar !== 'NONE') {
        if (pendingSecretValue !== null) {
          const savedKey = session.saveSecretToVault(secretEnvVar, pendingSecretValue);
          if (savedKey.ok) {
            console.log(`${ANSI.green}✓ Llave ${savedKey.name} cifrada en bóveda (${savedKey.maskedPreview}).${ANSI.reset}`);
          } else {
            console.log(`${ANSI.yellow}⚠ ${savedKey.error}${ANSI.reset}`);
          }
        } else if (clearPendingSecret) {
          session.deleteSecretFromVault(secretEnvVar);
        }
      }
      const connector: ApiConnectorProfile = {
        id: `conn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name,
        platform,
        baseUrl,
        model,
        secretEnvVar,
        customPath,
        discoveredModels,
        proxyMode,
        proxyUrl,
        headers: [],
        createdAt: Date.now(),
      };
      session.upsertSavedConnector(connector, true);
      console.log(
        `\n${ANSI.green}✓ Webservice "${name}" guardado y activado con modelo "${model}".${ANSI.reset}\n`,
      );
      return { changed: true };
    }

    if (isCancelCmd(action) || /^(c|no|descartar|borrar)$/i.test(action)) {
      console.log(`${ANSI.gray}Conexión descartada. No se guardó ningún cambio.${ANSI.reset}\n`);
      return { changed: false };
    }
    if (action === '1') await editName();
    else if (action === '2') await editPlatform();
    else if (action === '3') await editBaseUrl();
    else if (action === '4') await editCustomPath();
    else if (action === '5') await editSecret();
    else if (action === '6') await editProxy();
    else if (action === '7' || /^r$/i.test(action)) await editModel();
    else console.log(`${ANSI.yellow}Opción inválida.${ANSI.reset}`);
  }
}

export async function interactiveEditWebservice(
  session: AuthenticatedCliSession,
  rl: readline.Interface,
  preselectedConnectorId?: string,
): Promise<{ changed: boolean }> {
  const saved = session.config.savedConnectors || [];
  if (saved.length === 0) {
    console.log(
      `\n${ANSI.yellow}No tienes webservices personalizados guardados aún. Usa "agregar webservice" para crear uno.${ANSI.reset}\n`,
    );
    return { changed: false };
  }

  let current = preselectedConnectorId
    ? saved.find((c) => c.id === preselectedConnectorId)
    : undefined;

  if (!current) {
    console.log('');
    console.log(`${ANSI.cyan}${ANSI.bold}Editar Webservice guardado${ANSI.reset}`);
    saved.forEach((sc, idx) => {
      const act = session.config.activeSavedConnectorId === sc.id ? ` ${ANSI.brightCyan}[ACTIVO]${ANSI.reset}` : '';
      console.log(
        `  ${ANSI.cyan}${idx + 1}.${ANSI.reset} ${sc.name} (${sc.platform})${act} — ${sc.model} · ${sc.baseUrl}`,
      );
    });
    const choice = await ask(rl, 'Número a editar (Enter o "cancelar" para volver): ');
    if (!choice || isCancelCmd(choice) || isBackCmd(choice)) return { changed: false };
    const idx = Number(choice) - 1;
    if (!Number.isInteger(idx) || idx < 0 || idx >= saved.length) {
      console.log(`${ANSI.yellow}Opción inválida.${ANSI.reset}\n`);
      return { changed: false };
    }
    current = saved[idx];
  }

  const draft: ApiConnectorProfile = {
    ...current,
    discoveredModels: [...(current.discoveredModels || [])],
  };
  let pendingSecretValue: string | null = null;
  let deleteExistingKey = false;
  let dirty = false;

  const getEffectiveKey = (): string => {
    const env = (draft.secretEnvVar || 'NONE').toUpperCase();
    if (env === 'NONE' || deleteExistingKey) return '';
    if (pendingSecretValue !== null) return pendingSecretValue;
    return session.getSecret(env);
  };

  while (true) {
    const envName = (draft.secretEnvVar || 'WEBSERVICE_API_KEY').toUpperCase();
    const existingVal = envName !== 'NONE' ? session.getSecret(envName) : '';
    const keyStatus =
      envName === 'NONE'
        ? 'NONE (sin llave)'
        : pendingSecretValue !== null
          ? `${envName} · nueva (${maskPreview(pendingSecretValue)})`
          : deleteExistingKey
            ? `${envName} · (se borrará de bóveda)`
            : existingVal
              ? `${envName} · configurada (${maskPreview(existingVal)})`
              : `${envName} · faltante`;

    console.log('');
    console.log(`${ANSI.cyan}${ANSI.bold}Editando conexión: ${draft.name}${ANSI.reset}${dirty ? ` ${ANSI.yellow}(cambios sin guardar)${ANSI.reset}` : ''}`);
    console.log(`  ${ANSI.cyan}1.${ANSI.reset} Nombre:       ${draft.name}`);
    console.log(`  ${ANSI.cyan}2.${ANSI.reset} Plataforma:   ${draft.platform}`);
    console.log(`  ${ANSI.cyan}3.${ANSI.reset} URL base:     ${draft.baseUrl}`);
    console.log(`  ${ANSI.cyan}4.${ANSI.reset} Ruta extra:   ${draft.customPath || '(automática)'}`);
    console.log(`  ${ANSI.cyan}5.${ANSI.reset} API Key:      ${keyStatus}`);
    console.log(`  ${ANSI.cyan}6.${ANSI.reset} Proxy:        ${draft.proxyMode || 'inherit'}${draft.proxyUrl ? ` (${draft.proxyUrl})` : ''}`);
    console.log(`  ${ANSI.cyan}7.${ANSI.reset} Modelo:       ${draft.model}`);
    console.log(`  ${ANSI.red}8.${ANSI.reset} Eliminar esta conexión`);
    console.log('');
    const action = await ask(
      rl,
      'Campo "1-8" editar · "g"/Enter guardar · "c" cancelar sin guardar: ',
    );

    if (!action || /^(g|guardar|s|si|sí)$/i.test(action)) {
      if (!draft.name.trim() || !draft.baseUrl.trim() || !draft.model.trim()) {
        console.log(`${ANSI.red}Nombre, URL base y modelo no pueden quedar vacíos.${ANSI.reset}`);
        continue;
      }
      if (envName !== 'NONE') {
        if (pendingSecretValue !== null) {
          const savedKey = session.saveSecretToVault(envName, pendingSecretValue);
          if (savedKey.ok) {
            console.log(`${ANSI.green}✓ Llave ${savedKey.name} actualizada (${savedKey.maskedPreview}).${ANSI.reset}`);
          } else {
            console.log(`${ANSI.yellow}⚠ ${savedKey.error}${ANSI.reset}`);
          }
        } else if (deleteExistingKey) {
          session.deleteSecretFromVault(envName);
          console.log(`${ANSI.gray}Llave ${envName} eliminada de la bóveda.${ANSI.reset}`);
        }
      }
      const activate = session.config.activeSavedConnectorId === current.id;
      session.upsertSavedConnector(draft, activate);
      console.log(`${ANSI.green}✓ Webservice "${draft.name}" actualizado.${ANSI.reset}\n`);
      return { changed: true };
    }

    if (isCancelCmd(action) || /^c$/i.test(action)) {
      console.log(`${ANSI.gray}Edición cancelada. No se guardaron los cambios.${ANSI.reset}\n`);
      return { changed: false };
    }

    if (action === '1') {
      const v = await ask(rl, `Nuevo nombre [${draft.name}]: `);
      if (v && !isCancelCmd(v) && !isBackCmd(v)) {
        draft.name = v;
        dirty = true;
      }
    } else if (action === '2') {
      PLATFORM_OPTIONS.forEach((p, idx) => {
        console.log(`  ${ANSI.cyan}${idx + 1}.${ANSI.reset} ${p.id}`);
      });
      const v = await ask(rl, `Plataforma [${draft.platform}]: `);
      const idx = Number(v) - 1;
      if (Number.isInteger(idx) && idx >= 0 && idx < PLATFORM_OPTIONS.length) {
        draft.platform = PLATFORM_OPTIONS[idx].id;
        dirty = true;
      }
    } else if (action === '3') {
      const v = await ask(rl, `URL base [${draft.baseUrl}]: `);
      if (v && !isCancelCmd(v) && !isBackCmd(v)) {
        const clean = v.trim().replace(/\/+$/, '');
        if (/^https?:\/\//i.test(clean)) {
          draft.baseUrl = clean;
          dirty = true;
        } else {
          console.log(`${ANSI.red}La URL debe comenzar con http:// o https://.${ANSI.reset}`);
        }
      }
    } else if (action === '4') {
      const v = await ask(
        rl,
        `Ruta personalizada [${draft.customPath || 'automática'}] ("-" para borrar): `,
      );
      if (isClearCmd(v)) {
        draft.customPath = '';
        dirty = true;
      } else if (v && !isCancelCmd(v) && !isBackCmd(v)) {
        draft.customPath = v;
        dirty = true;
      }
    } else if (action === '5') {
      const nextVar = await ask(
        rl,
        `Variable de llave (o "NONE") [${envName}]: `,
      );
      if (nextVar && !isCancelCmd(nextVar) && !isBackCmd(nextVar)) {
        const upper = nextVar.trim().toUpperCase();
        if (upper !== envName) {
          draft.secretEnvVar = upper;
          pendingSecretValue = null;
          deleteExistingKey = false;
          dirty = true;
        }
      }
      const curEnv = (draft.secretEnvVar || 'NONE').toUpperCase();
      if (curEnv !== 'NONE') {
        const val = await ask(
          rl,
          `API Key para ${curEnv} (pega nueva, "-" para borrar de bóveda, Enter mantener): `,
        );
        if (isClearCmd(val)) {
          pendingSecretValue = null;
          deleteExistingKey = true;
          dirty = true;
        } else if (val && !isCancelCmd(val) && !isBackCmd(val)) {
          pendingSecretValue = val;
          deleteExistingKey = false;
          dirty = true;
        }
      }
    } else if (action === '6') {
      const pm = await ask(
        rl,
        `Modo de proxy inherit|direct|custom [${draft.proxyMode || 'inherit'}]: `,
      );
      if (pm === 'inherit' || pm === 'direct' || pm === 'custom') {
        draft.proxyMode = pm;
        dirty = true;
      }
      if (draft.proxyMode === 'custom') {
        const pu = await ask(
          rl,
          `URL del proxy [${draft.proxyUrl || ''}] ("-" para borrar): `,
        );
        if (isClearCmd(pu)) {
          draft.proxyUrl = '';
          dirty = true;
        } else if (pu && !isCancelCmd(pu) && !isBackCmd(pu)) {
          draft.proxyUrl = pu;
          dirty = true;
        }
      } else {
        draft.proxyUrl = '';
      }
    } else if (action === '7') {
      const res = await promptModelSelectionForDraft(session, rl, {
        platform: draft.platform,
        baseUrl: draft.baseUrl,
        apiKey: getEffectiveKey(),
        proxyMode: draft.proxyMode || 'inherit',
        proxyUrl: draft.proxyUrl || '',
        currentModel: draft.model,
      });
      if (res.action === 'ok') {
        draft.model = res.model;
        if (res.discoveredModels.length > 0) {
          draft.discoveredModels = res.discoveredModels;
        }
        dirty = true;
      }
    } else if (action === '8') {
      const confirm = await ask(rl, `¿Confirmas eliminar definitivamente "${current.name}"? (s/N): `);
      if (/^(s|si|sí|y|yes)$/i.test(confirm)) {
        const res = session.deleteSavedConnector(current.id);
        if (res.ok) {
          console.log(`${ANSI.green}✓ Eliminado "${res.removedName}".${ANSI.reset}\n`);
          return { changed: true };
        }
        console.log(`${ANSI.red}${res.error}${ANSI.reset}\n`);
      }
    } else {
      console.log(`${ANSI.yellow}Opción inválida.${ANSI.reset}`);
    }
  }
}

export async function interactiveDeleteWebservice(
  session: AuthenticatedCliSession,
  rl: readline.Interface,
): Promise<{ changed: boolean }> {
  const saved = session.config.savedConnectors || [];
  if (saved.length === 0) {
    console.log(`\n${ANSI.yellow}No hay webservices personalizados para eliminar.${ANSI.reset}\n`);
    return { changed: false };
  }
  console.log('');
  console.log(`${ANSI.cyan}${ANSI.bold}Eliminar Webservice guardado${ANSI.reset}`);
  saved.forEach((sc, idx) => {
    console.log(
      `  ${ANSI.cyan}${idx + 1}.${ANSI.reset} ${sc.name} (${sc.platform}) — ${sc.baseUrl}`,
    );
  });
  const choice = await ask(rl, 'Número a eliminar (Enter o "cancelar" para volver): ');
  if (!choice || isCancelCmd(choice) || isBackCmd(choice)) return { changed: false };
  const idx = Number(choice) - 1;
  if (!Number.isInteger(idx) || idx < 0 || idx >= saved.length) {
    console.log(`${ANSI.yellow}Opción inválida.${ANSI.reset}\n`);
    return { changed: false };
  }
  const target = saved[idx];
  const confirm = await ask(rl, `¿Confirmas eliminar "${target.name}"? (s/N): `);
  if (!/^(s|si|sí|y|yes)$/i.test(confirm)) return { changed: false };
  const res = session.deleteSavedConnector(target.id);
  if (res.ok) {
    console.log(`${ANSI.green}✓ Eliminado "${res.removedName}".${ANSI.reset}\n`);
    return { changed: true };
  }
  console.log(`${ANSI.red}${res.error}${ANSI.reset}\n`);
  return { changed: false };
}

export async function interactiveManageSecrets(
  session: AuthenticatedCliSession,
  rl: readline.Interface,
): Promise<void> {
  while (true) {
    const configured = session.secretsStatus.filter((s) => s.configured);
    console.log('');
    console.log(`${ANSI.cyan}${ANSI.bold}Bóveda de Credenciales (AES-256-GCM)${ANSI.reset}`);
    if (configured.length === 0) {
      console.log(`  ${ANSI.yellow}No hay llaves configuradas aún.${ANSI.reset}`);
    } else {
      configured.forEach((s, idx) => {
        console.log(
          `  ${ANSI.cyan}${String(idx + 1).padStart(2, ' ')}.${ANSI.reset} ${s.name.padEnd(24, ' ')} ${ANSI.gray}${s.maskedPreview}${ANSI.reset}`,
        );
      });
    }
    console.log('');
    console.log(`  ${ANSI.cyan}1.${ANSI.reset} Agregar o actualizar una llave`);
    console.log(`  ${ANSI.cyan}2.${ANSI.reset} Eliminar una llave (por número o nombre)`);
    console.log(`  ${ANSI.cyan}Enter.${ANSI.reset} Volver`);
    const opt = await ask(rl, 'Opción: ');
    if (!opt || isCancelCmd(opt) || isBackCmd(opt)) return;
    if (opt === '1') {
      const nameInput = await ask(
        rl,
        'Número existente o nombre de variable (ej. OPENAI_API_KEY): ',
      );
      if (!nameInput || isCancelCmd(nameInput) || isBackCmd(nameInput)) continue;
      const num = Number(nameInput);
      const name =
        Number.isInteger(num) && num >= 1 && num <= configured.length
          ? configured[num - 1].name
          : nameInput.toUpperCase();
      const value = await ask(rl, `Valor para ${name} ("cancelar" para omitir): `);
      if (!value || isCancelCmd(value) || isBackCmd(value)) continue;
      const res = session.saveSecretToVault(name, value);
      if (res.ok) {
        console.log(`${ANSI.green}✓ ${res.name} guardada (${res.maskedPreview}).${ANSI.reset}`);
      } else {
        console.log(`${ANSI.red}${res.error}${ANSI.reset}`);
      }
    } else if (opt === '2') {
      if (configured.length === 0) {
        console.log(`${ANSI.yellow}No hay llaves para eliminar.${ANSI.reset}`);
        continue;
      }
      const targetInput = await ask(rl, 'Número o nombre exacto de la llave a eliminar: ');
      if (!targetInput || isCancelCmd(targetInput) || isBackCmd(targetInput)) continue;
      const num = Number(targetInput);
      const name =
        Number.isInteger(num) && num >= 1 && num <= configured.length
          ? configured[num - 1].name
          : targetInput.toUpperCase();
      const confirm = await ask(rl, `¿Eliminar ${name} de tu bóveda? (s/N): `);
      if (!/^(s|si|sí|y|yes)$/i.test(confirm)) continue;
      const res = session.deleteSecretFromVault(name);
      if (res.ok) {
        console.log(`${ANSI.green}✓ ${name} eliminada.${ANSI.reset}`);
      } else {
        console.log(`${ANSI.red}${res.error}${ANSI.reset}`);
      }
    }
  }
}

export async function interactiveManageProxy(
  session: AuthenticatedCliSession,
  rl: readline.Interface,
): Promise<void> {
  const cfg = session.config;
  console.log('');
  console.log(`${ANSI.cyan}${ANSI.bold}Configuración de Proxy de Red${ANSI.reset}`);
  console.log(
    `  Global: ${cfg.proxyEnabled ? `${ANSI.green}ACTIVO${ANSI.reset}` : `${ANSI.gray}DESACTIVADO${ANSI.reset}`} ${cfg.corporateProxyUrl || session.getSecret('CORPORATE_PROXY_URL') || '(sin URL)'}`,
  );
  console.log(`  ${ANSI.cyan}1.${ANSI.reset} Activar / actualizar proxy global`);
  console.log(`  ${ANSI.cyan}2.${ANSI.reset} Desactivar proxy global`);
  console.log(`  ${ANSI.cyan}Enter.${ANSI.reset} Volver`);
  const opt = await ask(rl, 'Opción: ');
  if (opt === '1') {
    const current = cfg.corporateProxyUrl || session.getSecret('CORPORATE_PROXY_URL') || '';
    const url = await ask(rl, `URL del proxy [${current}]: `);
    const finalUrl = (url || current).trim();
    if (!finalUrl || !/^https?:\/\//i.test(finalUrl)) {
      console.log(`${ANSI.red}URL de proxy inválida.${ANSI.reset}\n`);
      return;
    }
    session.updateActiveProviderInSession({
      proxyEnabled: true,
      corporateProxyUrl: finalUrl,
    });
    console.log(`${ANSI.green}✓ Proxy global activado: ${finalUrl}${ANSI.reset}\n`);
  } else if (opt === '2') {
    session.updateActiveProviderInSession({ proxyEnabled: false });
    console.log(`${ANSI.green}✓ Proxy global desactivado.${ANSI.reset}\n`);
  }
}

export async function interactiveSwitchRole(
  session: AuthenticatedCliSession,
  rl: readline.Interface,
): Promise<void> {
  console.log('');
  console.log(`${ANSI.cyan}${ANSI.bold}Roles disponibles${ANSI.reset}`);
  session.roles.forEach((r, idx) => {
    const mark = r.id === session.activeRole.id ? ` ${ANSI.brightCyan}[ACTIVO]${ANSI.reset}` : '';
    console.log(
      `  ${ANSI.cyan}${idx + 1}.${ANSI.reset} ${r.title} ${ANSI.gray}(${r.domain})${ANSI.reset}${mark}`,
    );
  });
  const choice = await ask(rl, 'Número de rol (Enter para cancelar): ');
  if (!choice) return;
  const idx = Number(choice) - 1;
  if (Number.isInteger(idx) && idx >= 0 && idx < session.roles.length) {
    session.updateActiveRoleInSession(session.roles[idx]);
    console.log(`${ANSI.green}✓ Rol activo: ${session.roles[idx].title}${ANSI.reset}\n`);
  }
}

export function printCliHelp(): void {
  console.log('');
  console.log(`${ANSI.cyan}${ANSI.bold}PiAgentCLI v${PIAGENT_CLI_VERSION} · Guía rápida${ANSI.reset}`);
  console.log(`${ANSI.dim}Puedes hablar normalmente o usar estas frases en cualquier momento:${ANSI.reset}`);
  console.log(`  ${ANSI.cyan}• cambiar modelo${ANSI.reset}      Descubre y elige otro modelo en vivo`);
  console.log(`  ${ANSI.cyan}• cambiar webservice${ANSI.reset}  Alterna entre Gemini, OneAI, OpenAI, Ollama o tus APIs`);
  console.log(`  ${ANSI.cyan}• agregar webservice${ANSI.reset}  Registra un nuevo proveedor o endpoint`);
  console.log(`  ${ANSI.cyan}• memorias${ANSI.reset}            Revisa o elimina lo que PiAgentCLI ha aprendido`);
  console.log(`  ${ANSI.cyan}• llaves / proxy / roles${ANSI.reset} Gestiona tu bóveda cifrada, red y rol activo`);
  console.log(`  ${ANSI.cyan}• config / estado${ANSI.reset}     Abre el menú completo o muestra tu configuración actual`);
  console.log(`  ${ANSI.cyan}• salir${ANSI.reset}               Cierra la sesión de forma segura\n`);
}

export async function interactiveManageMemories(
  session: AuthenticatedCliSession,
  rl: readline.Interface,
): Promise<void> {
  while (true) {
    const list = session.memories;
    console.log('');
    console.log(`${ANSI.cyan}${ANSI.bold}Memorias aprendidas en tu bóveda (${list.length}/300)${ANSI.reset}`);
    if (list.length === 0) {
      console.log(`  ${ANSI.gray}Todavía no hay memorias guardadas.${ANSI.reset}\n`);
      return;
    }

    const shown = list.slice(0, 20);
    shown.forEach((m, idx) => {
      const pinTag = m.pinned ? ` ${ANSI.yellow}[fijada]${ANSI.reset}` : '';
      const reinf = (m.reinforcements || 1) > 1 ? ` ${ANSI.gray}(x${m.reinforcements})${ANSI.reset}` : '';
      console.log(
        `  ${ANSI.cyan}${String(idx + 1).padStart(2, ' ')}.${ANSI.reset} [${m.category}] ${m.content.slice(0, 120)}${m.content.length > 120 ? '…' : ''}${reinf}${pinTag}`,
      );
    });
    if (list.length > 20) {
      console.log(`  ${ANSI.gray}... y ${list.length - 20} memorias más en la bóveda.${ANSI.reset}`);
    }
    console.log('');
    console.log(`  ${ANSI.gray}Escribe "d <n>" para olvidar una memoria, "nueva" para agregar una, o Enter para volver.${ANSI.reset}`);
    const opt = await ask(rl, 'Opción: ');
    if (!opt || isCancelCmd(opt) || isBackCmd(opt)) return;

    if (/^(nueva|agregar|añadir|\+)$/i.test(opt)) {
      const txt = await ask(rl, 'Qué quieres que recuerde siempre: ');
      if (txt && !isCancelCmd(txt)) {
        session.saveMemoryToVault(txt, 'preferencias', 5);
        console.log(`${ANSI.green}✓ Memoria guardada en la bóveda compartida.${ANSI.reset}`);
      }
      continue;
    }

    const delMatch = opt.match(/^(?:d|b|borrar|eliminar|olvidar)\s+(\d+)$/i);
    if (delMatch) {
      const idx = Number(delMatch[1]) - 1;
      const res = session.deleteMemoryFromVault(idx);
      if (res.ok) {
        console.log(`${ANSI.green}✓ Memoria eliminada.${ANSI.reset}`);
      } else {
        console.log(`${ANSI.yellow}${res.error}${ANSI.reset}`);
      }
      continue;
    }
    console.log(`${ANSI.yellow}Opción no reconocida. Usa "d <n>", "nueva" o Enter.${ANSI.reset}`);
  }
}

export async function interactiveConfigMenu(
  session: AuthenticatedCliSession,
  rl: readline.Interface,
): Promise<void> {
  while (true) {
    console.log('');
    console.log(formatConfigSummary(session));
    console.log('');
    console.log(`  ${ANSI.cyan}1.${ANSI.reset} Cambiar modelo (descubrir en vivo o manual)`);
    console.log(`  ${ANSI.cyan}2.${ANSI.reset} Cambiar webservice / proveedor`);
    console.log(`  ${ANSI.cyan}3.${ANSI.reset} Agregar nuevo webservice`);
    console.log(`  ${ANSI.cyan}4.${ANSI.reset} Editar webservice guardado`);
    console.log(`  ${ANSI.cyan}5.${ANSI.reset} Eliminar webservice guardado`);
    console.log(`  ${ANSI.cyan}6.${ANSI.reset} Gestionar llaves de la bóveda`);
    console.log(`  ${ANSI.cyan}7.${ANSI.reset} Configurar proxy`);
    console.log(`  ${ANSI.cyan}8.${ANSI.reset} Cambiar rol`);
    console.log(`  ${ANSI.cyan}9.${ANSI.reset} Ver / gestionar memorias aprendidas`);
    console.log(`  ${ANSI.cyan}Enter.${ANSI.reset} Volver al chat`);
    const choice = await ask(rl, 'Opción: ');
    if (!choice) return;

    if (choice === '1') await interactiveSwitchModel(session, rl);
    else if (choice === '2') await interactiveSwitchWebservice(session, rl);
    else if (choice === '3') await interactiveAddWebservice(session, rl);
    else if (choice === '4') await interactiveEditWebservice(session, rl);
    else if (choice === '5') await interactiveDeleteWebservice(session, rl);
    else if (choice === '6') await interactiveManageSecrets(session, rl);
    else if (choice === '7') await interactiveManageProxy(session, rl);
    else if (choice === '8') await interactiveSwitchRole(session, rl);
    else if (choice === '9') await interactiveManageMemories(session, rl);
  }
}

export async function interactiveRecoveryOnModelError(
  session: AuthenticatedCliSession,
  rl: readline.Interface,
  errMsg: string,
): Promise<'retry' | 'handled' | 'cancel'> {
  const isOverloaded = /\b(503|429|502|504|unavailable|overloaded|high demand|resource_exhausted|saturado|cuota|límite)\b/i.test(
    errMsg,
  );
  const desc = getActiveEndpointDescriptor(session);
  const altModels = desc.cachedModels
    .filter((m) => m && m !== desc.model)
    .slice(0, 3);
  const altProviders = listAllWebservices(session)
    .filter((w) => !w.active && w.hasKey)
    .slice(0, 2);

  console.log('');
  console.log(
    `${ANSI.yellow}${isOverloaded ? 'Este modelo está saturado o no disponible temporalmente.' : 'No se pudo completar la petición con el modelo/proveedor actual.'}${ANSI.reset}`,
  );
  if (altModels.length > 0) {
    console.log(
      `${ANSI.gray}  Modelos alternativos en este conector:${ANSI.reset} ${altModels.join(', ')}`,
    );
  }
  if (altProviders.length > 0) {
    console.log(
      `${ANSI.gray}  Otros proveedores con llave lista:${ANSI.reset} ${altProviders.map((p) => p.label).join(', ')}`,
    );
  }
  console.log(`  ${ANSI.cyan}1.${ANSI.reset} Cambiar de modelo ahora`);
  console.log(`  ${ANSI.cyan}2.${ANSI.reset} Cambiar de webservice / proveedor`);
  console.log(`  ${ANSI.cyan}3.${ANSI.reset} Agregar un nuevo webservice`);
  console.log(`  ${ANSI.cyan}4.${ANSI.reset} Reintentar el mismo mensaje`);
  console.log(`  ${ANSI.cyan}5.${ANSI.reset} Volver al chat`);

  const opt = await ask(rl, '¿Qué deseas hacer? [1-5]: ');
  if (opt === '1') {
    const res = await interactiveSwitchModel(session, rl);
    if (res.changed) {
      const retry = await ask(rl, '¿Reintentar tu mensaje con el nuevo modelo? (S/n): ');
      return /^(n|no)$/i.test(retry) ? 'handled' : 'retry';
    }
    return 'handled';
  }
  if (opt === '2') {
    const res = await interactiveSwitchWebservice(session, rl);
    if (res.changed) {
      const retry = await ask(rl, '¿Reintentar tu mensaje con el nuevo proveedor? (S/n): ');
      return /^(n|no)$/i.test(retry) ? 'handled' : 'retry';
    }
    return 'handled';
  }
  if (opt === '3') {
    const res = await interactiveAddWebservice(session, rl);
    if (res.changed) {
      const retry = await ask(rl, '¿Reintentar tu mensaje con el nuevo webservice? (S/n): ');
      return /^(n|no)$/i.test(retry) ? 'handled' : 'retry';
    }
    return 'handled';
  }
  if (opt === '4') return 'retry';
  return 'cancel';
}

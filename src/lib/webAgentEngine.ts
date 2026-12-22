import { apiFetch } from './activeUserSession';
import {
  getEffectiveChatConnector,
  getEffectiveOllamaConfig,
  resolveConnectorNetworkConfig,
} from './connectorIsolation';
import {
  normalizeOllamaUrl,
  streamOllamaChat,
  streamWebserviceChat,
} from './ollamaClient';
import {
  fetchFrameoModelsViaBackend,
  inspectGradioSpace,
  MEDIA_ENGINE_CATALOG,
  type FrameoModelInfo,
  type GradioEndpointInfo,
} from './mediaStudioEngine';
import type {
  AgentRole,
  ChatAttachment,
  MediaEngineType,
  MemoryCategory,
  PiControlConfig,
  WebBrowseResult,
  WebIntegrationExecutionResult,
  WebSearchResultItem,
} from '../types/pi';

export interface PlannedIntegrationCall {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  url: string;
  queryParams?: Record<string, string | number | boolean>;
  headers?: Record<string, string>;
  body?: unknown;
  secretEnvVar?: string;
  authHeaderName?: string;
  authPrefix?: string;
  summary?: string;
}

export interface WebIntentAnalysis {
  urls: string[];
  wantsWebSearch: boolean;
  searchQuery: string;
  wantsIntegrationExec: boolean;
  hasInlineDocs: boolean;
  hasAttachmentDocs: boolean;
  hasDocumentationProvided: boolean;
  docSummaryLabel: string;
}

const URL_EXTRACT_REGEX = /https?:\/\/[^\s"'<>`)\]]+/gi;

export function extractUrlsFromText(text: string): string[] {
  const matches = text.match(URL_EXTRACT_REGEX) || [];
  const clean: string[] = [];
  const seen = new Set<string>();
  for (const raw of matches) {
    const trimmed = raw.replace(/[.,;:!?]+$/, '');
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      clean.push(trimmed);
    }
  }
  return clean.slice(0, 4);
}

export function analyzeWebIntentAndDocs(
  prompt: string,
  attachments?: ChatAttachment[],
): WebIntentAnalysis {
  const text = (prompt || '').trim();
  const lower = text.toLowerCase();
  const urls = extractUrlsFromText(text);

  const hasAttachmentDocs = Boolean(
    attachments &&
      attachments.some(
        (a) =>
          (a.kind === 'text' || a.kind === 'csv' || a.kind === 'pdf') &&
          ((a.textContent && a.textContent.trim().length >= 25) ||
            Boolean(a.base64Data) ||
            Boolean(a.serverFileId)),
      ),
  );

  const hasApiMarkers =
    /\b(openapi|swagger|endpoint|endpoints|bearer|x-api-key|authorization|base_url|base url|curl\s+https?:|fetch\(|axios\.|application\/json)\b/i.test(
      text,
    ) ||
    /\b(GET|POST|PUT|PATCH|DELETE)\s+(https?:\/\/|\/[a-zA-Z0-9_-]+)/.test(text) ||
    /```[\s\S]{30,}```/.test(text);

  const hasInlineDocs =
    (hasApiMarkers && text.length >= 40) || text.length >= 260;

  const wantsWebSearch =
    /^\/web\b/i.test(text) ||
    /\b(busca(r)?\s+(en\s+)?(internet|la\s+web|google|online)|investiga(r)?\s+(en\s+)?(internet|la\s+web|online)?|navega(r)?\s+(a|en|por)|lee\s+(esta|la)\s+(página|web|url|documentaci[oó]n)|consulta\s+(en\s+)?internet|aprende\s+(de|sobre)\s+.+\s+(en\s+)?(internet|web))\b/i.test(
      lower,
    );

  const wantsIntegrationExec =
    /^\/integrar\b/i.test(text) ||
    /\b(ejecuta(r)?\s+(por\s+s[ií]\s+mismo\s+)?(la|una|esta)?\s*(integraci[oó]n|llamada|petici[oó]n|api|endpoint)|integra(r)?\s+(y\s+ejecuta|esta\s+api|el\s+sistema|con\s+la\s+documentaci[oó]n)|prueba(r)?\s+(el|este)\s+endpoint|consume\s+(la\s+api|el\s+endpoint)|realiza\s+(la\s+)?integraci[oó]n)\b/i.test(
      lower,
    );

  let searchQuery = text
    .replace(/^\/web\b/i, '')
    .replace(/^\/integrar\b/i, '')
    .replace(URL_EXTRACT_REGEX, '')
    .replace(
      /\b(por favor|busca en internet|busca en la web|investiga en internet|investiga en la web|navega por internet y aprende sobre|aprende sobre|lee la documentación de)\b/gi,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);

  if (!searchQuery && text) {
    searchQuery = text.slice(0, 140);
  }

  const hasDocumentationProvided =
    urls.length > 0 || hasAttachmentDocs || hasInlineDocs;

  const docSources: string[] = [];
  if (urls.length > 0) docSources.push(`URL: ${urls[0]}`);
  if (hasAttachmentDocs) docSources.push('Archivo adjunto');
  if (hasInlineDocs) docSources.push('Documentación en mensaje');

  return {
    urls,
    wantsWebSearch,
    searchQuery,
    wantsIntegrationExec,
    hasInlineDocs,
    hasAttachmentDocs,
    hasDocumentationProvided,
    docSummaryLabel: docSources.join(' + '),
  };
}

export async function searchWeb(
  query: string,
  config: PiControlConfig,
  signal?: AbortSignal,
  maxResults = 4,
): Promise<{ ok: boolean; results: WebSearchResultItem[]; error?: string }> {
  const res = await apiFetch('/api/pi/web/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      query,
      maxResults,
      proxyEnabled: Boolean(config.proxyEnabled),
      proxyUrl: config.proxyEnabled ? config.corporateProxyUrl : undefined,
      customHeaders: config.proxyAuthHeaders,
    }),
  });
  return (await res.json()) as {
    ok: boolean;
    results: WebSearchResultItem[];
    error?: string;
  };
}

export async function browseWebUrl(
  url: string,
  config: PiControlConfig,
  signal?: AbortSignal,
): Promise<WebBrowseResult> {
  const res = await apiFetch('/api/pi/web/browse', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      url,
      proxyEnabled: Boolean(config.proxyEnabled),
      proxyUrl: config.proxyEnabled ? config.corporateProxyUrl : undefined,
      customHeaders: config.proxyAuthHeaders,
    }),
  });
  return (await res.json()) as WebBrowseResult;
}

export async function executeDocumentedIntegration(
  plan: PlannedIntegrationCall,
  docSource: string,
  config: PiControlConfig,
  signal?: AbortSignal,
): Promise<WebIntegrationExecutionResult> {
  const res = await apiFetch('/api/pi/web/execute-integration', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      method: plan.method,
      url: plan.url,
      queryParams: plan.queryParams,
      headers: plan.headers,
      body: plan.body,
      secretEnvVar: plan.secretEnvVar,
      authHeaderName: plan.authHeaderName,
      authPrefix: plan.authPrefix,
      docVerified: Boolean(docSource && docSource.trim().length >= 10),
      docSource,
      proxyEnabled: Boolean(config.proxyEnabled),
      proxyUrl: config.proxyEnabled ? config.corporateProxyUrl : undefined,
      customHeaders: config.proxyAuthHeaders,
    }),
  });
  return (await res.json()) as WebIntegrationExecutionResult;
}

export function extractWebResearchLearnings(
  page: WebBrowseResult,
): Array<{ content: string; category: MemoryCategory; importance: number }> {
  if (!page.ok || !page.textContent.trim()) return [];
  const out: Array<{ content: string; category: MemoryCategory; importance: number }> = [];
  const host = (() => {
    try {
      return new URL(page.finalUrl || page.url).hostname;
    } catch {
      return page.url.slice(0, 40);
    }
  })();

  const lines = page.textContent
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length >= 30 && l.length <= 220);

  const summaryLine = lines[0] || page.title || page.textContent.slice(0, 120);
  if (summaryLine) {
    out.push({
      content: `[Web ${host}] ${summaryLine}`.slice(0, 140),
      category: 'conocimiento',
      importance: 4,
    });
  }

  if (page.detectedEndpoints.length > 0) {
    out.push({
      content: `[API ${host}] Endpoints: ${page.detectedEndpoints.slice(0, 2).join(', ')}`.slice(
        0,
        140,
      ),
      category: 'tecnico',
      importance: 5,
    });
  }

  return out;
}

export function parseIntegrationPlanFromText(raw: string): {
  plan: PlannedIntegrationCall | null;
  learnedNotes: string[];
  refusalReason?: string;
} {
  const learnedNotes: string[] = [];
  const learnMatches = raw.matchAll(/\[\[PI_LEARN\]\]([\s\S]*?)\[\[\/PI_LEARN\]\]/gi);
  for (const m of learnMatches) {
    const clean = m[1].trim();
    if (clean) learnedNotes.push(clean.slice(0, 140));
  }

  const blockMatch = raw.match(
    /\[\[PI_INTEGRATION_CALL\]\]([\s\S]*?)\[\[\/PI_INTEGRATION_CALL\]\]/i,
  );
  const jsonCandidate = blockMatch
    ? blockMatch[1].trim()
    : raw.match(/```json\s*([\s\S]*?)```/i)?.[1]?.trim();

  if (!jsonCandidate) {
    return { plan: null, learnedNotes };
  }

  try {
    const cleanedJson = jsonCandidate
      .replace(/^```json\s*/i, '')
      .replace(/```$/i, '')
      .trim();
    const parsed = JSON.parse(cleanedJson) as Partial<PlannedIntegrationCall> & {
      refusalReason?: string;
    };
    if (parsed.refusalReason) {
      return { plan: null, learnedNotes, refusalReason: String(parsed.refusalReason) };
    }
    if (!parsed.url || typeof parsed.url !== 'string' || !/^https?:\/\//i.test(parsed.url)) {
      return { plan: null, learnedNotes };
    }
    const method = String(parsed.method || 'GET').toUpperCase();
    const validMethod: PlannedIntegrationCall['method'] =
      method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE'
        ? method
        : 'GET';

    return {
      plan: {
        method: validMethod,
        url: parsed.url.trim(),
        queryParams:
          parsed.queryParams && typeof parsed.queryParams === 'object'
            ? parsed.queryParams
            : undefined,
        headers:
          parsed.headers && typeof parsed.headers === 'object'
            ? parsed.headers
            : undefined,
        body: parsed.body,
        secretEnvVar:
          typeof parsed.secretEnvVar === 'string' ? parsed.secretEnvVar : undefined,
        authHeaderName:
          typeof parsed.authHeaderName === 'string' ? parsed.authHeaderName : undefined,
        authPrefix:
          typeof parsed.authPrefix === 'string' ? parsed.authPrefix : undefined,
        summary: typeof parsed.summary === 'string' ? parsed.summary : undefined,
      },
      learnedNotes,
    };
  } catch {
    return { plan: null, learnedNotes };
  }
}

export async function runSingleModelCompletion(params: {
  config: PiControlConfig;
  activeRole: AgentRole;
  systemPromptOverride?: string;
  userPrompt: string;
  signal?: AbortSignal;
}): Promise<string> {
  const { config, activeRole, userPrompt, signal } = params;
  const provider = config.aiProvider || 'gemini';

  if (provider === 'webservice' || provider === 'oneai') {
    const activeConn = getEffectiveChatConnector(config);
    const network = resolveConnectorNetworkConfig(config, activeConn.profile);

    let out = '';
    await streamWebserviceChat({
      baseUrl: activeConn.profile.baseUrl,
      platform: activeConn.profile.platform,
      model: activeConn.profile.model,
      proxyEnabled: network.proxyEnabled,
      proxyUrl: network.proxyUrl,
      secretEnvVar: activeConn.profile.secretEnvVar,
      customPath: activeConn.profile.customPath,
      customHeaderName: network.customHeaderName,
      customHeaderValue: network.customHeaderValue,
      customHeaders: network.customHeaders,
      roleConfig: {
        title: activeRole.title,
        instructions: params.systemPromptOverride || activeRole.instructions,
        tone: activeRole.tone,
      },
      memories: [],
      userNotes: '',
      responseStyle: 'concise',
      language: config.voiceLanguage,
      messages: [{ role: 'user', content: userPrompt }],
      signal,
      onDelta: (d) => {
        out += d;
      },
    });
    return out;
  }

  if (provider === 'ollama') {
    const ollamaCfg = getEffectiveOllamaConfig(config);
    const network = resolveConnectorNetworkConfig(config, ollamaCfg);
    let out = '';
    await streamOllamaChat({
      baseUrl: normalizeOllamaUrl(ollamaCfg.baseUrl),
      model: ollamaCfg.model,
      connectionMode: ollamaCfg.connectionMode,
      secretEnvVar: ollamaCfg.secretEnvVar,
      proxyEnabled: network.proxyEnabled,
      proxyUrl: network.proxyUrl,
      customHeaderName: network.customHeaderName,
      customHeaderValue: network.customHeaderValue,
      customHeaders: network.customHeaders,
      roleConfig: {
        title: activeRole.title,
        instructions: params.systemPromptOverride || activeRole.instructions,
        tone: activeRole.tone,
      },
      memories: [],
      userNotes: '',
      responseStyle: 'concise',
      language: config.voiceLanguage,
      messages: [{ role: 'user', content: userPrompt }],
      signal,
      onDelta: (d) => {
        out += d;
      },
    });
    return out;
  }

  // Default: Gemini stream endpoint
  const response = await apiFetch('/api/pi/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      messages: [{ role: 'user', content: userPrompt }],
      roleConfig: {
        title: activeRole.title,
        instructions: params.systemPromptOverride || activeRole.instructions,
        tone: activeRole.tone,
      },
      memories: [],
      userNotes: '',
      mode: 'fast',
      responseStyle: 'concise',
      language: config.voiceLanguage,
    }),
  });

  if (!response.ok || !response.body) {
    throw new Error('No se pudo planificar la integración con el modelo.');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let out = '';

  const processBlock = (block: string) => {
    const lines = block
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trim())
      .filter(Boolean);
    for (const jsonStr of lines) {
      try {
        const payload = JSON.parse(jsonStr) as { delta?: string; error?: string };
        if (payload.error) throw new Error(payload.error);
        if (payload.delta) out += payload.delta;
      } catch (err) {
        if (err instanceof Error && err.message && !err.message.includes('JSON')) {
          throw err;
        }
      }
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const blocks = buffer.split(/\r?\n\r?\n/);
    buffer = blocks.pop() ?? '';
    for (const b of blocks) {
      if (b.trim()) processBlock(b);
    }
  }
  if (buffer.trim()) processBlock(buffer);
  return out;
}

// ============================================================================
// Model Media Capability Inspection (Image vs Video Generation)
// ============================================================================

export interface ModelMediaCapabilityResult {
  supportsImage: boolean;
  supportsVideo: boolean;
  supportsGif: boolean;
  supportsSticker: boolean;
  supportsText: boolean;
  modelName: string;
  engineLabel: string;
  detectedFrom: 'live-probe' | 'catalog-metadata' | 'model-heuristic';
  reason: string;
  videoReason: string;
}

export interface QueryModelMediaCapabilitiesParams {
  config: PiControlConfig;
  studioEngine?: MediaEngineType;
  studioModel?: string;
  studioEndpointUrl?: string;
  studioSecretEnvVar?: string;
  gradioFnName?: string;
  gradioEndpoints?: GradioEndpointInfo[];
  frameoModel?: FrameoModelInfo | null;
  frameoModels?: FrameoModelInfo[];
  signal?: AbortSignal;
}

const VIDEO_MODEL_TOKEN_REGEX =
  /\b(video|t2v|i2v|v2v|text[-_ ]to[-_ ]video|image[-_ ]to[-_ ]video|sora|veo|wan[-_.]?\d*|ltx[-_ ]?video|ltx|cogvideo|hunyuan[-_ ]?video|mochi|allegro|svd|stable[-_ ]video|kling|luma|ray[-_ ]?\d|runway|gen[-_ ]?[34]|pika|hailuo|minimax[-_ ]?video|seedance|animatediff)\b/i;

const IMAGE_ONLY_MODEL_TOKEN_REGEX =
  /\b(gpt[-_ ]?image|dall[-_ ]?e|flux|schnell|sdxl|sd[-_ ]?3|stable[-_ ]?diffusion|imagen|midjourney|ideogram|recraft|kolors|aura[-_ ]?flow|z[-_ ]?image|qwen[-_ ]?image|playground|kandinsky|pixart|photoreal|turbo[-_ ]?image)\b/i;

const IMAGE_OR_TEXT_LLM_TOKEN_REGEX =
  /\b(llama|qwen|deepseek|mistral|mixtral|gemma|phi[-_ ]?\d|claude|gpt[-_ ]?[345o]|gemini[-_ ]?\d|command[-_ ]?r|yi[-_ ]|solar|vicuna|codellama)\b/i;

export function assessModelMediaCapabilitiesSync(
  params: QueryModelMediaCapabilitiesParams,
): ModelMediaCapabilityResult {
  const { config, studioEngine, studioModel, studioEndpointUrl, gradioFnName, gradioEndpoints, frameoModel } =
    params;

  if (studioEngine) {
    const preset = MEDIA_ENGINE_CATALOG.find((p) => p.engine === studioEngine);
    const engineLabel = preset?.label || studioEngine;
    const rawModel = (studioModel || preset?.defaultModel || '').trim();
    const rawUrl = (studioEndpointUrl || preset?.defaultUrl || '').trim();
    const combinedTokens = `${rawModel} ${rawUrl} ${gradioFnName || ''}`.trim();

    if (studioEngine === 'pollinations' || studioEngine === 'perchance-bridge' || studioEngine === 'a1111') {
      return {
        supportsImage: true,
        supportsVideo: false,
        supportsGif: studioEngine === 'perchance-bridge',
        supportsSticker: true,
        supportsText: false,
        modelName: rawModel || engineLabel,
        engineLabel,
        detectedFrom: 'catalog-metadata',
        reason: `${engineLabel} genera imágenes y stickers de alta calidad.`,
        videoReason: `${engineLabel} únicamente genera imágenes estáticas/frames, no genera video MP4 nativo.`,
      };
    }

    if (studioEngine === 'gradio') {
      const endpoints = gradioEndpoints || [];
      const activeEp =
        endpoints.find((ep) => ep.name === gradioFnName) ||
        endpoints.find((ep) => ep.outputKind === 'video') ||
        endpoints[0];

      if (activeEp) {
        if (activeEp.outputKind === 'video') {
          return {
            supportsImage: false,
            supportsVideo: true,
            supportsGif: true,
            supportsSticker: false,
            supportsText: false,
            modelName: `${rawUrl} (${activeEp.name})`,
            engineLabel,
            detectedFrom: 'live-probe',
            reason: `La función ${activeEp.name} del Space Gradio devuelve salida de video.`,
            videoReason: `Función Gradio ${activeEp.name} verificada para generación de video.`,
          };
        }
        if (activeEp.outputKind === 'image') {
          return {
            supportsImage: true,
            supportsVideo: false,
            supportsGif: true,
            supportsSticker: true,
            supportsText: false,
            modelName: `${rawUrl} (${activeEp.name})`,
            engineLabel,
            detectedFrom: 'live-probe',
            reason: `La función ${activeEp.name} del Space Gradio genera imágenes, no videos.`,
            videoReason: `El Space Gradio conectado (${activeEp.name}) solo genera imágenes, no videos. Usa LTX-Video Distilled o Wan 2.1.`,
          };
        }
      }

      const looksVideo = VIDEO_MODEL_TOKEN_REGEX.test(combinedTokens);
      const looksImage = IMAGE_ONLY_MODEL_TOKEN_REGEX.test(combinedTokens);
      if (looksImage && !looksVideo) {
        return {
          supportsImage: true,
          supportsVideo: false,
          supportsGif: true,
          supportsSticker: true,
          supportsText: false,
          modelName: rawUrl || rawModel || 'Gradio Image Space',
          engineLabel,
          detectedFrom: 'model-heuristic',
          reason: 'Este Space Gradio está orientado a generación de imágenes.',
          videoReason: 'Este Space Gradio solo genera imágenes. Selecciona un Space de video (LTX-Video o Wan 2.1).',
        };
      }
      return {
        supportsImage: !looksVideo,
        supportsVideo: looksVideo,
        supportsGif: true,
        supportsSticker: !looksVideo,
        supportsText: false,
        modelName: rawUrl || rawModel || 'Gradio Space',
        engineLabel,
        detectedFrom: 'model-heuristic',
        reason: looksVideo
          ? 'Space Gradio detectado para generación de video.'
          : 'Pulsa «Detectar funciones» si quieres confirmar si este Space Gradio devuelve video.',
        videoReason: looksVideo
          ? 'Space Gradio compatible con generación de video.'
          : 'No se detectó capacidad de video en este Space Gradio; pulsa «Detectar funciones» o elige LTX-Video / Wan 2.1.',
      };
    }

    if (studioEngine === 'frameo') {
      if (frameoModel) {
        const typeStr = (frameoModel.type || '').toLowerCase();
        const combinedFrameo = `${frameoModel.id} ${frameoModel.name || ''} ${typeStr} ${(frameoModel.description || '')}`;
        const hasVideo =
          /video|t2v|i2v|v2v/i.test(typeStr) ||
          (Array.isArray(frameoModel.durations) && frameoModel.durations.length > 0) ||
          VIDEO_MODEL_TOKEN_REGEX.test(combinedFrameo);
        const hasImage =
          /image|img|edit/i.test(typeStr) ||
          (!hasVideo && !/audio/i.test(typeStr)) ||
          IMAGE_ONLY_MODEL_TOKEN_REGEX.test(combinedFrameo);
        return {
          supportsImage: hasImage,
          supportsVideo: hasVideo,
          supportsGif: true,
          supportsSticker: hasImage,
          supportsText: false,
          modelName: frameoModel.name || frameoModel.id,
          engineLabel,
          detectedFrom: 'live-probe',
          reason: hasVideo
            ? `Modelo Frameo ${frameoModel.id} soporta generación de video.`
            : `Modelo Frameo ${frameoModel.id} es de generación de imagen.`,
          videoReason: hasVideo
            ? `Modelo Frameo ${frameoModel.id} habilitado para video.`
            : `El modelo seleccionado en Frameo (${frameoModel.id}) solo genera imágenes, no videos.`,
        };
      }
      const looksVideo = rawModel ? VIDEO_MODEL_TOKEN_REGEX.test(rawModel) : true;
      const looksImageOnly = rawModel ? IMAGE_ONLY_MODEL_TOKEN_REGEX.test(rawModel) && !looksVideo : false;
      return {
        supportsImage: !looksVideo || looksImageOnly,
        supportsVideo: looksVideo && !looksImageOnly,
        supportsGif: true,
        supportsSticker: !looksVideo || looksImageOnly,
        supportsText: false,
        modelName: rawModel || 'Frameo AI',
        engineLabel,
        detectedFrom: 'catalog-metadata',
        reason: rawModel
          ? looksImageOnly
            ? `Modelo ${rawModel} orientado a imagen.`
            : `Modelo ${rawModel} con soporte multimedia.`
          : 'Carga los modelos en vivo de Frameo para ver capacidades exactas.',
        videoReason:
          looksImageOnly
            ? `El modelo ${rawModel} en Frameo está clasificado solo para imagen.`
            : 'Selecciona un modelo de video de Frameo para generar video.',
      };
    }

    if (studioEngine === 'openai-media') {
      const looksVideo = VIDEO_MODEL_TOKEN_REGEX.test(rawModel);
      return {
        supportsImage: !looksVideo,
        supportsVideo: looksVideo,
        supportsGif: true,
        supportsSticker: !looksVideo,
        supportsText: false,
        modelName: rawModel || 'gpt-image-1',
        engineLabel,
        detectedFrom: 'model-heuristic',
        reason: looksVideo
          ? `Modelo ${rawModel} compatible con generación de video.`
          : `Modelo ${rawModel || 'gpt-image-1'} es exclusivo de generación de imágenes.`,
        videoReason: looksVideo
          ? `Modelo ${rawModel} compatible con generación de video.`
          : `El modelo configurado (${rawModel || 'gpt-image-1'}) solo genera imágenes. Cambia a un modelo de video (ej. sora / veo) o usa otro motor.`,
      };
    }

    if (studioEngine === 'oneai' || studioEngine === 'huggingface' || studioEngine === 'fal' || studioEngine === 'replicate') {
      const looksVideo = VIDEO_MODEL_TOKEN_REGEX.test(combinedTokens);
      const looksImage = IMAGE_ONLY_MODEL_TOKEN_REGEX.test(combinedTokens);
      const isTextOnly = !looksVideo && !looksImage && IMAGE_OR_TEXT_LLM_TOKEN_REGEX.test(combinedTokens);
      return {
        supportsImage: !looksVideo && !isTextOnly,
        supportsVideo: looksVideo,
        supportsGif: !isTextOnly,
        supportsSticker: !looksVideo && !isTextOnly,
        supportsText: isTextOnly,
        modelName: rawModel || engineLabel,
        engineLabel,
        detectedFrom: 'model-heuristic',
        reason: looksVideo
          ? `Modelo ${rawModel} compatible con generación de video.`
          : isTextOnly
            ? `El modelo ${rawModel} es un LLM de texto/chat y no genera multimedia.`
            : `El modelo ${rawModel || engineLabel} genera imágenes.`,
        videoReason: looksVideo
          ? `Modelo ${rawModel} habilitado para video.`
          : `El modelo configurado (${rawModel || engineLabel}) solo genera ${isTextOnly ? 'texto' : 'imágenes'}, no videos. Indica un modelo de video (ej. wan-t2v, ltx-video, veo, kling).`,
      };
    }

    if (studioEngine === 'comfyui' || studioEngine === 'custom-rest') {
      const explicitlyImageOnly = IMAGE_ONLY_MODEL_TOKEN_REGEX.test(combinedTokens) && !VIDEO_MODEL_TOKEN_REGEX.test(combinedTokens);
      return {
        supportsImage: true,
        supportsVideo: !explicitlyImageOnly,
        supportsGif: true,
        supportsSticker: true,
        supportsText: false,
        modelName: rawModel || engineLabel,
        engineLabel,
        detectedFrom: 'catalog-metadata',
        reason: `${engineLabel} configurado para flujo personalizado.`,
        videoReason: explicitlyImageOnly
          ? `El modelo ${rawModel} configurado apunta a generación de imagen.`
          : `${engineLabel} admite workflows/endpoints de video.`,
      };
    }
  }

  // Fallback: Inspect global configured AI provider (ollama, webservice, oneai, gemini)
  const provider = config.aiProvider || 'gemini';
  if (provider === 'ollama') {
    const ollamaCfg = getEffectiveOllamaConfig(config);
    const modelName = (ollamaCfg.model || 'llama3').trim();
    const supportsVideo = VIDEO_MODEL_TOKEN_REGEX.test(modelName);
    const supportsImage = !supportsVideo && IMAGE_ONLY_MODEL_TOKEN_REGEX.test(modelName);
    return {
      supportsImage,
      supportsVideo,
      supportsGif: false,
      supportsSticker: supportsImage,
      supportsText: !supportsImage && !supportsVideo,
      modelName,
      engineLabel: 'Ollama',
      detectedFrom: 'model-heuristic',
      reason: supportsVideo
        ? `Modelo Ollama ${modelName} compatible con video.`
        : supportsImage
          ? `Modelo Ollama ${modelName} orientado a generación de imagen.`
          : `El modelo Ollama activo (${modelName}) es de texto/conversación y no genera video ni imagen directamente.`,
      videoReason: supportsVideo
        ? `Modelo Ollama ${modelName} soporta video.`
        : `El modelo configurado en Ollama (${modelName}) no soporta generación de video.`,
    };
  }

  if (provider === 'webservice' || provider === 'oneai') {
    const conn = getEffectiveChatConnector(config);
    const modelName = (conn.profile.model || '').trim();
    const supportsVideo = VIDEO_MODEL_TOKEN_REGEX.test(modelName);
    const supportsImage = !supportsVideo && IMAGE_ONLY_MODEL_TOKEN_REGEX.test(modelName);
    return {
      supportsImage,
      supportsVideo,
      supportsGif: false,
      supportsSticker: supportsImage,
      supportsText: !supportsImage && !supportsVideo,
      modelName: modelName || conn.profile.platform,
      engineLabel: conn.savedConnector?.name || conn.profile.platform,
      detectedFrom: 'model-heuristic',
      reason: supportsVideo
        ? `Modelo WebService ${modelName} compatible con video.`
        : supportsImage
          ? `Modelo WebService ${modelName} orientado a imagen.`
          : `El modelo WebService (${modelName || 'chat'}) es conversacional y no genera video.`,
      videoReason: supportsVideo
        ? `Modelo WebService ${modelName} habilitado para video.`
        : `El modelo configurado (${modelName || conn.profile.platform}) no soporta generación de video.`,
    };
  }

  return {
    supportsImage: false,
    supportsVideo: false,
    supportsGif: false,
    supportsSticker: false,
    supportsText: true,
    modelName: 'gemini-4-hydrogen',
    engineLabel: 'Gemini Chat',
    detectedFrom: 'catalog-metadata',
    reason: 'Motor conversacional Gemini (selecciona un motor multimedia en Estudio).',
    videoReason: 'El modelo de chat activo no genera video directamente; usa un motor multimedia compatible.',
  };
}

export async function queryConfiguredModelMediaCapabilities(
  params: QueryModelMediaCapabilitiesParams,
): Promise<ModelMediaCapabilityResult> {
  const syncBaseline = assessModelMediaCapabilitiesSync(params);
  const { config, studioEngine, studioModel, studioEndpointUrl, studioSecretEnvVar, gradioEndpoints, frameoModels, signal } =
    params;

  try {
    // Live Gradio inspection if endpoints were not inspected yet for this Space URL
    if (studioEngine === 'gradio' && studioEndpointUrl?.trim()) {
      if (!gradioEndpoints || gradioEndpoints.length === 0) {
        const insp = await inspectGradioSpace(
          studioEndpointUrl.trim(),
          studioSecretEnvVar || 'NONE',
        );
        if (insp.ok && insp.endpoints && insp.endpoints.length > 0) {
          return assessModelMediaCapabilitiesSync({
            ...params,
            gradioEndpoints: insp.endpoints,
          });
        }
      }
      return syncBaseline;
    }

    // Live Frameo catalog lookup if selected model isn't resolved yet
    if (studioEngine === 'frameo' && (!frameoModels || frameoModels.length === 0)) {
      const fRes = await fetchFrameoModelsViaBackend({
        baseUrl: studioEndpointUrl?.trim() || undefined,
        secretEnvVar: studioSecretEnvVar || 'FRAMEO_API_KEY',
        proxyEnabled: Boolean(config.proxyEnabled),
        proxyUrl: config.proxyEnabled ? config.corporateProxyUrl : undefined,
        customHeaderName: config.webserviceHeaderName,
        customHeaderValue: config.webserviceHeaderValue,
        customHeaders: config.proxyAuthHeaders,
      });
      if (fRes.ok && Array.isArray(fRes.models) && fRes.models.length > 0) {
        const found = fRes.models.find((m) => m.id === (studioModel || '').trim()) || null;
        if (found) {
          return assessModelMediaCapabilitiesSync({
            ...params,
            frameoModel: found,
            frameoModels: fRes.models,
          });
        }
      }
      return syncBaseline;
    }

    // Live Ollama / WebService endpoint probing when querying global chat model capabilities
    if (!studioEngine) {
      const provider = config.aiProvider || 'gemini';
      if (provider === 'ollama') {
        const ollamaCfg = getEffectiveOllamaConfig(config);
        const network = resolveConnectorNetworkConfig(config, ollamaCfg);
        const res = await apiFetch('/api/ollama/probe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal,
          body: JSON.stringify({
            baseUrl: normalizeOllamaUrl(ollamaCfg.baseUrl),
            secretEnvVar: ollamaCfg.secretEnvVar,
            proxyEnabled: network.proxyEnabled,
            proxyUrl: network.proxyUrl,
            customHeaderName: network.customHeaderName,
            customHeaderValue: network.customHeaderValue,
            customHeaders: network.customHeaders,
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as { ok?: boolean; models?: string[] };
          if (data.ok && Array.isArray(data.models)) {
            const hasVideoModel = data.models.some((m) => VIDEO_MODEL_TOKEN_REGEX.test(m));
            const currentSupportsVideo = VIDEO_MODEL_TOKEN_REGEX.test(ollamaCfg.model || '');
            return {
              ...syncBaseline,
              supportsVideo: currentSupportsVideo,
              detectedFrom: 'live-probe',
              videoReason: currentSupportsVideo
                ? `Modelo Ollama ${ollamaCfg.model} verificado con soporte de video.`
                : hasVideoModel
                  ? `Tu modelo activo (${ollamaCfg.model}) no genera video, aunque hay modelos de video disponibles en Ollama.`
                  : `El servidor Ollama activo (${ollamaCfg.model}) solo dispone de modelos de texto/imagen, sin soporte de video.`,
            };
          }
        }
      } else if (provider === 'webservice' || provider === 'oneai') {
        const conn = getEffectiveChatConnector(config);
        const network = resolveConnectorNetworkConfig(config, conn.profile);
        const res = await apiFetch('/api/webservice/probe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal,
          body: JSON.stringify({
            baseUrl: conn.profile.baseUrl,
            platform: conn.profile.platform,
            model: conn.profile.model,
            secretEnvVar: conn.profile.secretEnvVar,
            customPath: conn.profile.customPath,
            proxyEnabled: network.proxyEnabled,
            proxyUrl: network.proxyUrl,
            customHeaderName: network.customHeaderName,
            customHeaderValue: network.customHeaderValue,
            customHeaders: network.customHeaders,
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as { ok?: boolean; models?: string[] };
          if (data.ok && Array.isArray(data.models)) {
            const activeSupportsVideo = VIDEO_MODEL_TOKEN_REGEX.test(conn.profile.model || '');
            return {
              ...syncBaseline,
              supportsVideo: activeSupportsVideo,
              detectedFrom: 'live-probe',
              videoReason: activeSupportsVideo
                ? `Modelo ${conn.profile.model} verificado con soporte de video.`
                : `El endpoint WebService consultado (${conn.profile.model || conn.profile.platform}) no soporta generación de video.`,
            };
          }
        }
      }
    }
  } catch {
    // Graceful fallback to synchronous classification
  }

  return syncBaseline;
}


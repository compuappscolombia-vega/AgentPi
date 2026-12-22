import { apiFetch } from './activeUserSession';
import type {
  ChatAttachment,
  OllamaConnectionMode,
  ProxyAuthHeader,
  ResponseStyle,
  WebservicePlatform,
} from '../types/pi';

export const LOCAL_FREE_OLLAMA_PRESETS = [
  'qwen3.5',
  'qwen3.5:9b',
  'qwen3',
  'llama3.2',
  'gemma3',
  'deepseek-r1',
  'mistral',
] as const;

export const ONEAI_PRESET = {
  baseUrl: 'https://api.oneaiapikey.com/v1',
  defaultModel: 'dealignai-deepseek-v4.1-flash-uncensored-fp8:free',
} as const;

export const WEBSERVICE_PLATFORM_PRESETS: Array<{
  id: WebservicePlatform;
  label: string;
  defaultUrl: string;
  defaultModel: string;
  description: string;
}> = [
  {
    id: 'oneai',
    label: 'One AI (DeepSeek)',
    defaultUrl: ONEAI_PRESET.baseUrl,
    defaultModel: ONEAI_PRESET.defaultModel,
    description:
      'API OpenAI-compatible de One AI (https://api.oneaiapikey.com/v1) usando ONEAI_API_KEY.',
  },
  {
    id: 'anthropic',
    label: 'Anthropic / Claude',
    defaultUrl: 'https://api.anthropic.com',
    defaultModel: 'claude-sonnet-4-20250514',
    description:
      'Protocolo Anthropic (/v1/messages) nativo para Claude (https://api.anthropic.com) usando ANTHROPIC_API_KEY.',
  },
  {
    id: 'openai-compat',
    label: 'OpenAI-Compat / vLLM',
    defaultUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    description: 'OpenAI, OpenRouter, Groq, vLLM, LiteLLM o Gateway /v1.',
  },
  {
    id: 'lmstudio',
    label: 'LM Studio',
    defaultUrl: 'http://localhost:1234/v1',
    defaultModel: 'local-model',
    description: 'Servidor webservice local de LM Studio (/v1/chat/completions).',
  },
  {
    id: 'openwebui',
    label: 'Open WebUI',
    defaultUrl: 'http://localhost:3000',
    defaultModel: 'llama3.2',
    description: 'Instancia corporativa o personal de Open WebUI.',
  },
  {
    id: 'custom-rest',
    label: 'Webservice REST',
    defaultUrl: 'https://api.miempresa.com/v1/agent',
    defaultModel: 'default',
    description: 'Endpoint JSON REST propio ({ model, system, prompt, messages }).',
  },
];

export function normalizeOllamaUrl(url?: string): string {
  const trimmed = (url || 'http://localhost:11434').trim().replace(/\/+$/, '');
  if (!trimmed) return 'http://localhost:11434';
  if (/\/v\d+$/i.test(trimmed)) return trimmed;
  return trimmed.replace(/\/api(?:\/(?:tags|chat|version|generate))?$/i, '') || trimmed;
}

function resolveOllamaApiKey(): string {
  const procEnv = (
    globalThis as { process?: { env?: Record<string, string | undefined> } }
  ).process?.env;
  const metaEnv = (
    import.meta as { env?: Record<string, string | undefined> }
  ).env;
  return (procEnv?.OLLAMA_API_KEY || metaEnv?.VITE_OLLAMA_API_KEY || '').trim();
}

export function buildOllamaRequestHeaders(
  includeContentType = false,
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (includeContentType) {
    headers['Content-Type'] = 'application/json';
  }
  const apiKey = resolveOllamaApiKey();
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  return headers;
}

function isLoopbackEndpoint(url: string): boolean {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1';
  } catch {
    return false;
  }
}

function isAppRunningLocally(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

export function shouldUseServerProxy(
  baseUrl: string,
  mode: OllamaConnectionMode = 'auto',
  hasCorporateProxy = false,
): boolean {
  if (hasCorporateProxy) return true;
  if (mode === 'proxy') return true;
  if (mode === 'browser') return false;
  const cleanUrl = normalizeOllamaUrl(baseUrl);
  if (!isLoopbackEndpoint(cleanUrl)) return true;
  return isAppRunningLocally();
}

export function buildClientSystemInstruction(params: {
  roleTitle: string;
  roleInstructions: string;
  roleTone?: string;
  responseStyle: ResponseStyle;
  language: string;
  memories: Array<{ content: string; category: string; pinned?: boolean }>;
  userNotes?: string;
  groupParticipants?: string[];
}): string {
  const roleTitle = params.roleTitle.trim() || 'Asistente Universal';
  const roleInstructions =
    params.roleInstructions.trim() ||
    'Adapta tu razonamiento, claridad y formato a cualquier desafío que plantee el usuario.';
  const roleTone = params.roleTone?.trim() || 'claro, preciso y resolutivo';

  const styleGuide =
    params.responseStyle === 'concise'
      ? 'Sé directo y conciso. Ve al grano evitando rellenos innecesarios.'
      : params.responseStyle === 'detailed'
        ? 'Ofrece explicaciones completas, estructuradas paso a paso y con ejemplos prácticos cuando aporten valor.'
        : 'Mantén un equilibrio óptimo entre claridad, profundidad y brevedad.';

  const languageRule =
    params.language && params.language !== 'auto'
      ? `Responde siempre en el idioma con código "${params.language}", salvo que el usuario pida explícitamente traducir a otro idioma.`
      : 'Detecta automáticamente el idioma del último mensaje del usuario y responde de forma natural en ese mismo idioma.';

  const memoryBlock =
    params.memories.length > 0
      ? `\n\nMemoria local relevante del usuario (úsalas de forma natural sin revelar mecanismos internos):\n${params.memories
          .map((m) => `- [${m.category}${m.pinned ? ', fijado' : ''}] ${m.content}`)
          .join('\n')}`
      : '';

  const notesBlock = params.userNotes?.trim()
    ? `\n\nDirectivas permanentes definidas por el usuario:\n${params.userNotes.trim()}`
    : '';

  return [
    'Eres Agent (π), un sistema agéntico adaptable de alta precisión, privacidad local y baja latencia.',
    `Rol asignado actualmente por el usuario: ${roleTitle}.`,
    `Directivas del rol: ${roleInstructions}`,
    `Tono de comunicación: ${roleTone}.`,
    `Estilo de respuesta: ${styleGuide}`,
    `Idioma: ${languageRule}`,
    'Formato de código: Cuando generes código de programación, scripts, consultas SQL, configuraciones JSON/YAML o comandos de terminal, colócalo siempre en bloques Markdown con triple acento grave y su lenguaje (ej. ```python) separados del texto explicativo.',
    Array.isArray(params.groupParticipants) && params.groupParticipants.length >= 2
      ? `Mesa grupal interactiva activa: Participan el usuario y los roles [${params.groupParticipants.join(', ')}]. Cumple EXCLUSIVAMENTE tu rol "${roleTitle}" (no hables en nombre de otro rol ni adoptes su personalidad), pero SÍ responde al usuario e interactúa directamente con lo que acaban de decir los otros roles sobre el tema.`
      : `Aislamiento estricto de rol: En una misma sesión pueden convivir varios roles independientes. Cumple EXCLUSIVAMENTE el rol "${roleTitle}" sin mezclar instrucciones, memoria de personaje ni contexto de otros roles.`,
    memoryBlock,
    notesBlock,
  ]
    .filter(Boolean)
    .join('\n');
}

function formatOllamaConnectionError(err: unknown, baseUrl: string): Error {
  const msg = err instanceof Error ? err.message : String(err);
  if (
    msg.includes('Failed to fetch') ||
    msg.includes('NetworkError') ||
    msg.includes('Load failed') ||
    msg.includes('CORS')
  ) {
    const isHttpsPage =
      typeof window !== 'undefined' && window.location.protocol === 'https:';
    return new Error(
      isHttpsPage
        ? `El navegador bloqueó la petición directa hacia ${baseUrl}. Inicia Ollama con OLLAMA_ORIGINS="*", o usa un túnel HTTPS / Proxy servidor con OLLAMA_API_KEY en Settings > Secrets.`
        : `No se pudo conectar con Ollama en ${baseUrl}. Verifica que Ollama esté ejecutándose.`,
    );
  }
  return err instanceof Error ? err : new Error(msg);
}

export interface OllamaModelInfo {
  name: string;
  sizeBytes?: number;
  parameterSize?: string;
  quantization?: string;
  family?: string;
  modifiedAt?: string;
  isCloudPaid?: boolean;
}

export interface OllamaProbeResult {
  ok: boolean;
  endpoint: string;
  latencyMs: number;
  version?: string;
  models: OllamaModelInfo[];
  via?: 'server-proxy' | 'browser';
  proxyActive?: boolean;
  hasApiKey?: boolean;
  error?: string;
}

export async function probeOllamaHost(
  baseUrl: string,
  externalSignal?: AbortSignal,
  mode: OllamaConnectionMode = 'auto',
  proxyOptions?: {
    proxyEnabled?: boolean;
    proxyUrl?: string;
    secretEnvVar?: string;
    customHeaderName?: string;
    customHeaderValue?: string;
    customHeaders?: ProxyAuthHeader[];
  },
): Promise<OllamaProbeResult> {
  const cleanUrl = normalizeOllamaUrl(baseUrl);
  const proxyUrl = proxyOptions?.proxyUrl?.trim() || '';
  const hasProxy = Boolean(proxyOptions?.proxyEnabled && proxyUrl);
  const useProxy = shouldUseServerProxy(cleanUrl, mode, hasProxy);

  if (useProxy) {
    const controller = new AbortController();
    const onExternalAbort = () => controller.abort();
    externalSignal?.addEventListener('abort', onExternalAbort);
    const timer = window.setTimeout(() => controller.abort(), 6500);
    const startedAt = performance.now();

    try {
      const res = await apiFetch('/api/ollama/probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          baseUrl: cleanUrl,
          secretEnvVar: proxyOptions?.secretEnvVar,
          proxyEnabled: Boolean(proxyOptions?.proxyEnabled),
          proxyUrl: proxyUrl || undefined,
          customHeaderName: proxyOptions?.customHeaderName,
          customHeaderValue: proxyOptions?.customHeaderValue,
          customHeaders: proxyOptions?.customHeaders,
        }),
      });
      const data = (await res.json()) as OllamaProbeResult;
      return {
        ...data,
        via: 'server-proxy',
      };
    } catch (err) {
      const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
      return {
        ok: false,
        endpoint: cleanUrl,
        latencyMs,
        models: [],
        via: 'server-proxy',
        error:
          (err as Error).name === 'AbortError'
            ? externalSignal?.aborted
              ? 'Comprobación cancelada.'
              : `Tiempo de espera agotado al consultar ${cleanUrl} vía servidor.`
            : err instanceof Error
              ? err.message
              : 'Error al consultar Ollama vía proxy del servidor.',
      };
    } finally {
      window.clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    }
  }

  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort);
  const timer = window.setTimeout(() => controller.abort(), 5000);
  const startedAt = performance.now();
  const isV1 = cleanUrl.endsWith('/v1');

  try {
    const authHeaders = buildOllamaRequestHeaders(false);
    if (isV1) {
      const res = await fetch(`${cleanUrl}/models`, {
        method: 'GET',
        headers: authHeaders,
        signal: controller.signal,
      });
      const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
      if (!res.ok) {
        throw new Error(`El endpoint respondió con estado ${res.status}.`);
      }
      const data = (await res.json()) as { data?: Array<{ id?: string }> };
      const models = (data.data || [])
        .map((m) => (m.id || '').trim())
        .filter(Boolean)
        .map((name) => ({ name }));
      return {
        ok: true,
        endpoint: cleanUrl,
        latencyMs,
        models,
        via: 'browser',
        hasApiKey: Boolean(resolveOllamaApiKey()),
      };
    }

    const [tagsRes, versionRes] = await Promise.allSettled([
      fetch(`${cleanUrl}/api/tags`, {
        method: 'GET',
        headers: authHeaders,
        signal: controller.signal,
      }),
      fetch(`${cleanUrl}/api/version`, {
        method: 'GET',
        headers: authHeaders,
        signal: controller.signal,
      }),
    ]);

    const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));

    if (tagsRes.status === 'rejected') {
      throw tagsRes.reason;
    }

    const res = tagsRes.value;
    if (!res.ok) {
      throw new Error(`Ollama respondió con estado ${res.status}.`);
    }

    const data = (await res.json()) as {
      models?: Array<{
        name?: string;
        model?: string;
        size?: number;
        modified_at?: string;
        remote_host?: string;
        remote_model?: string;
        details?: {
          parameter_size?: string;
          quantization_level?: string;
          family?: string;
        };
      }>;
    };

    const isCloudEndpoint = cleanUrl.toLowerCase().includes('ollama.com');
    const seen = new Set<string>();
    const models: OllamaModelInfo[] = [];
    for (const m of data.models || []) {
      const name = (m.name || m.model || '').trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      const isCloudPaid = Boolean(
        isCloudEndpoint ||
          m.remote_host ||
          m.remote_model ||
          /(:|-)cloud$/i.test(name),
      );
      models.push({
        name,
        sizeBytes: typeof m.size === 'number' ? m.size : undefined,
        parameterSize: m.details?.parameter_size,
        quantization: m.details?.quantization_level,
        family: m.details?.family,
        modifiedAt: m.modified_at,
        isCloudPaid,
      });
    }

    let version: string | undefined;
    if (versionRes.status === 'fulfilled' && versionRes.value.ok) {
      try {
        const vData = (await versionRes.value.json()) as { version?: string };
        if (vData.version) version = vData.version;
      } catch {
        // ignore optional version parse failure
      }
    }

    return {
      ok: true,
      endpoint: cleanUrl,
      latencyMs,
      version,
      models,
      via: 'browser',
      hasApiKey: Boolean(resolveOllamaApiKey()),
    };
  } catch (err) {
    const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
    if ((err as Error).name === 'AbortError') {
      return {
        ok: false,
        endpoint: cleanUrl,
        latencyMs,
        models: [],
        via: 'browser',
        error: externalSignal?.aborted
          ? 'Comprobación cancelada.'
          : `Tiempo de espera agotado al consultar Ollama en ${cleanUrl}.`,
      };
    }
    const formatted = formatOllamaConnectionError(err, cleanUrl);
    return {
      ok: false,
      endpoint: cleanUrl,
      latencyMs,
      models: [],
      via: 'browser',
      error: formatted.message,
    };
  } finally {
    window.clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function fetchOllamaModels(baseUrl: string): Promise<string[]> {
  const probe = await probeOllamaHost(baseUrl);
  if (!probe.ok) {
    throw new Error(probe.error || 'No se pudo conectar con Ollama.');
  }
  return probe.models.map((m) => m.name);
}

export async function streamOllamaChat(params: {
  baseUrl: string;
  model: string;
  connectionMode?: OllamaConnectionMode;
  secretEnvVar?: string;
  proxyEnabled?: boolean;
  proxyUrl?: string;
  customHeaderName?: string;
  customHeaderValue?: string;
  customHeaders?: ProxyAuthHeader[];
  roleConfig: { title: string; instructions: string; tone?: string; groupParticipants?: string[] };
  memories: Array<{ content: string; category: string; pinned?: boolean }>;
  userNotes?: string;
  responseStyle: ResponseStyle;
  language: string;
  messages: Array<{
    role: 'user' | 'assistant';
    content: string;
    attachments?: ChatAttachment[];
  }>;
  signal?: AbortSignal;
  onDelta: (delta: string) => void;
}): Promise<{ model: string }> {
  const cleanUrl = normalizeOllamaUrl(params.baseUrl);
  const model = params.model.trim() || 'llama3.2';
  const proxyUrl = params.proxyUrl?.trim() || '';
  const hasProxy = Boolean(params.proxyEnabled && proxyUrl);
  const useProxy = shouldUseServerProxy(
    cleanUrl,
    params.connectionMode || 'auto',
    hasProxy,
  );

  if (useProxy) {
    const response = await apiFetch('/api/ollama/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: params.signal,
      body: JSON.stringify({
        baseUrl: cleanUrl,
        model,
        secretEnvVar: params.secretEnvVar,
        proxyEnabled: Boolean(params.proxyEnabled),
        proxyUrl: proxyUrl || undefined,
        customHeaderName: params.customHeaderName,
        customHeaderValue: params.customHeaderValue,
        customHeaders: params.customHeaders,
        messages: params.messages,
        roleConfig: params.roleConfig,
        memories: params.memories,
        userNotes: params.userNotes,
        responseStyle: params.responseStyle,
        language: params.language,
      }),
    });

    if (!response.ok || !response.body) {
      const errText = await response.text().catch(() => '');
      let parsedErr = errText;
      try {
        const parsed = JSON.parse(errText) as { error?: string };
        if (parsed.error) parsedErr = parsed.error;
      } catch {
        // keep raw
      }
      throw new Error(parsedErr || 'Error al conectar con Ollama vía servidor.');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let modelUsed = `ollama/${model}`;

    const handleSseBlock = (block: string) => {
      const dataLines = block
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .filter(Boolean);

      for (const jsonStr of dataLines) {
        const payload = JSON.parse(jsonStr) as {
          delta?: string;
          done?: boolean;
          model?: string;
          error?: string;
        };
        if (payload.error) throw new Error(payload.error);
        if (payload.delta) params.onDelta(payload.delta);
        if (payload.model) modelUsed = payload.model;
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() ?? '';
      for (const block of blocks) {
        if (block.trim()) handleSseBlock(block);
      }
    }

    if (buffer.trim()) {
      handleSseBlock(buffer);
    }

    return { model: modelUsed };
  }

  const systemInstruction = buildClientSystemInstruction({
    roleTitle: params.roleConfig.title,
    roleInstructions: params.roleConfig.instructions,
    roleTone: params.roleConfig.tone,
    groupParticipants: params.roleConfig.groupParticipants,
    responseStyle: params.responseStyle,
    language: params.language,
    memories: params.memories,
    userNotes: params.userNotes,
  });

  const isV1 = cleanUrl.endsWith('/v1');
  const endpoint = isV1 ? `${cleanUrl}/chat/completions` : `${cleanUrl}/api/chat`;

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: buildOllamaRequestHeaders(true),
      signal: params.signal,
      body: JSON.stringify({
        model,
        stream: true,
        messages: [
          { role: 'system', content: systemInstruction },
          ...params.messages.map((m) => {
            const atts = m.attachments || [];
            const extraText = atts
              .map((att) => {
                if ((att.kind === 'text' || att.kind === 'csv' || att.kind === 'zip') && att.textContent) {
                  return `[Archivo adjunto: ${att.name} (${att.kind.toUpperCase()})]\n${att.kind === 'zip' ? att.textContent : `\`\`\`\n${att.textContent}\n\`\`\``}`;
                }
                if (att.kind === 'pdf') {
                  if (att.textContent && att.textContent.trim()) {
                    return `[Documento PDF adjunto: ${att.name}${att.previewMeta ? ` (${att.previewMeta})` : ''}]\nContenido extraído:\n\`\`\`\n${att.textContent}\n\`\`\``;
                  }
                  return `[Documento PDF adjunto: ${att.name}${att.previewMeta ? ` (${att.previewMeta})` : ''} — Para lectura visual nativa de PDFs usa el motor Gemini o el proxy del servidor]`;
                }
                if (att.kind === 'image') {
                  return `[Imagen adjunta: ${att.name}]`;
                }
                return '';
              })
              .filter(Boolean)
              .join('\n\n');
            const fullText = [extraText, m.content].filter(Boolean).join('\n\n');
            const imgs = atts
              .filter((att) => att.kind === 'image' && att.base64Data)
              .map((att) => ({ mimeType: att.mimeType, data: att.base64Data! }));

            if (isV1 && imgs.length > 0) {
              return {
                role: m.role,
                content: [
                  { type: 'text', text: fullText },
                  ...imgs.map((img) => ({
                    type: 'image_url',
                    image_url: { url: `data:${img.mimeType};base64,${img.data}` },
                  })),
                ],
              };
            }
            return {
              role: m.role,
              content: fullText,
              ...(imgs.length > 0 ? { images: imgs.map((img) => img.data) } : {}),
            };
          }),
        ],
      }),
    });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw formatOllamaConnectionError(err, cleanUrl);
  }

  if (!response.ok || !response.body) {
    const errBody = await response.text().catch(() => '');
    let parsedMsg = errBody;
    try {
      const parsed = JSON.parse(errBody) as { error?: string };
      if (parsed.error) parsedMsg = parsed.error;
    } catch {
      // keep raw
    }
    throw new Error(
      parsedMsg || `Ollama (${model}) respondió con error ${response.status}.`,
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const processLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    const jsonPart = trimmed.startsWith('data:') ? trimmed.slice(5).trim() : trimmed;
    if (!jsonPart || jsonPart === '[DONE]') return;
    const chunk = JSON.parse(jsonPart) as {
      error?: string | { message?: string };
      message?: { content?: string };
      choices?: Array<{ delta?: { content?: string } }>;
      done?: boolean;
    };
    if (chunk.error) {
      throw new Error(
        typeof chunk.error === 'string'
          ? chunk.error
          : chunk.error.message || 'Error en Ollama.',
      );
    }
    const delta =
      chunk.message?.content ?? chunk.choices?.[0]?.delta?.content ?? '';
    if (delta) {
      params.onDelta(delta);
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      processLine(line);
    }
  }

  if (buffer.trim()) {
    processLine(buffer);
  }

  return { model: `ollama/${model}` };
}

export async function extractOllamaMemories(params: {
  baseUrl: string;
  model: string;
  connectionMode?: OllamaConnectionMode;
  secretEnvVar?: string;
  proxyEnabled?: boolean;
  proxyUrl?: string;
  customHeaderName?: string;
  customHeaderValue?: string;
  customHeaders?: ProxyAuthHeader[];
  userMessage: string;
  assistantMessage: string;
  roleTitle: string;
  autoLearnMode?: 'aggressive' | 'selective' | 'disabled';
  autoLearnMessageTypes?: string[];
}): Promise<Array<{ content: string; category: string; importance: number }>> {
  if (params.autoLearnMode === 'disabled') return [];
  const mode = params.autoLearnMode || 'selective';
  const maxItems = mode === 'aggressive' ? 5 : 3;
  const types = Array.isArray(params.autoLearnMessageTypes) && params.autoLearnMessageTypes.length > 0
    ? params.autoLearnMessageTypes
    : ['preferencias', 'conocimiento', 'proyectos', 'tecnico', 'adaptacion', 'usuario'];
  const allowedCats = ['preferencias', 'conocimiento', 'tecnico', 'proyectos', 'adaptacion'].filter((c) =>
    types.includes(c),
  );
  const effectiveCats = allowedCats.length > 0 ? allowedCats : ['preferencias', 'conocimiento', 'tecnico', 'proyectos', 'adaptacion'];
  const includeUser = types.includes('usuario') || types.includes('codigo');
  const includeAssistant = types.includes('asistente') || mode === 'aggressive';
  const cleanUrl = normalizeOllamaUrl(params.baseUrl);
  const model = params.model.trim() || 'llama3.2';
  const proxyUrl = params.proxyUrl?.trim() || '';
  const hasProxy = Boolean(params.proxyEnabled && proxyUrl);
  const useProxy = shouldUseServerProxy(
    cleanUrl,
    params.connectionMode || 'auto',
    hasProxy,
  );

  if (useProxy) {
    try {
      const res = await apiFetch('/api/ollama/extract-memory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl: cleanUrl,
          model,
          secretEnvVar: params.secretEnvVar,
          proxyEnabled: Boolean(params.proxyEnabled),
          proxyUrl: proxyUrl || undefined,
          customHeaderName: params.customHeaderName,
          customHeaderValue: params.customHeaderValue,
          customHeaders: params.customHeaders,
          userMessage: params.userMessage,
          assistantMessage: params.assistantMessage,
          roleTitle: params.roleTitle,
          autoLearnMode: mode,
          autoLearnMessageTypes: types,
        }),
      });
      if (!res.ok) return [];
      const data = (await res.json()) as {
        memories?: Array<{ content: string; category: string; importance: number }>;
      };
      return Array.isArray(data.memories) ? data.memories : [];
    } catch {
      return [];
    }
  }

  const promptText = [
    `Analiza esta interacción entre el usuario y el Agente Pi (rol activo: ${params.roleTitle || 'General'}).`,
    mode === 'aggressive'
      ? `Modo agresivo: extrae hasta ${maxItems} hechos, preferencias, decisiones técnicas, código o contexto útil aunque sean sutiles.`
      : `Modo selectivo: extrae máximo ${maxItems} aprendizajes duraderos y útiles. Si es efímero, devuelve {"memories": []}.`,
    `Categorías permitidas: ${effectiveCats.join('|')}.`,
    `Devuelve exclusivamente un JSON con formato {"memories": [{"content": "...", "category": "${effectiveCats[0]}", "importance": 1..5}]}.`,
    includeUser ? `Usuario: ${params.userMessage}` : '',
    includeAssistant ? `Pi: ${params.assistantMessage.slice(0, 1400)}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  try {
    const isV1 = cleanUrl.endsWith('/v1');
    const endpoint = isV1 ? `${cleanUrl}/chat/completions` : `${cleanUrl}/api/chat`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: buildOllamaRequestHeaders(true),
      body: JSON.stringify({
        model,
        stream: false,
        ...(isV1 ? {} : { format: 'json' }),
        messages: [{ role: 'user', content: promptText }],
      }),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      message?: { content?: string };
      choices?: Array<{ message?: { content?: string } }>;
    };
    const raw = (
      data.message?.content ??
      data.choices?.[0]?.message?.content ??
      '{}'
    ).trim();
    const parsed = JSON.parse(raw) as
      | { memories?: Array<{ content: string; category: string; importance: number }> }
      | Array<{ content: string; category: string; importance: number }>;
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.memories)
        ? parsed.memories
        : [];
    return list
      .filter(
        (m) =>
          typeof m?.content === 'string' &&
          m.content.trim().length > 5 &&
          effectiveCats.includes(String(m.category || '').toLowerCase()),
      )
      .slice(0, maxItems);
  } catch {
    return [];
  }
}

export interface WebserviceProbeResult {
  ok: boolean;
  endpoint: string;
  latencyMs: number;
  models: Array<{ name: string }>;
  proxyActive?: boolean;
  hasApiKey?: boolean;
  secretSource?: string;
  error?: string;
}

export async function probeWebserviceHost(params: {
  baseUrl: string;
  platform: WebservicePlatform;
  proxyEnabled?: boolean;
  proxyUrl?: string;
  secretEnvVar?: string;
  customPath?: string;
  customHeaderName?: string;
  customHeaderValue?: string;
  customHeaders?: ProxyAuthHeader[];
}): Promise<WebserviceProbeResult> {
  const cleanUrl = (params.baseUrl || '').trim().replace(/\/+$/, '');
  const startedAt = performance.now();
  try {
    const res = await apiFetch('/api/connector/probe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        baseUrl: cleanUrl,
        platform: params.platform,
        proxyEnabled: Boolean(params.proxyEnabled),
        proxyUrl: params.proxyEnabled ? params.proxyUrl?.trim() || undefined : undefined,
        secretEnvVar: params.secretEnvVar?.trim() || undefined,
        customPath: params.customPath?.trim() || undefined,
        customHeaderName: params.customHeaderName,
        customHeaderValue: params.customHeaderValue,
        customHeaders: params.customHeaders,
      }),
    });
    return (await res.json()) as WebserviceProbeResult;
  } catch (err) {
    return {
      ok: false,
      endpoint: cleanUrl,
      latencyMs: Math.max(1, Math.round(performance.now() - startedAt)),
      models: [],
      error:
        err instanceof Error
          ? err.message
          : 'No se pudo consultar el webservice externo.',
    };
  }
}

export async function streamWebserviceChat(params: {
  baseUrl: string;
  platform: WebservicePlatform;
  model: string;
  proxyEnabled?: boolean;
  proxyUrl?: string;
  secretEnvVar?: string;
  customPath?: string;
  customHeaderName?: string;
  customHeaderValue?: string;
  customHeaders?: ProxyAuthHeader[];
  roleConfig: { title: string; instructions: string; tone?: string; groupParticipants?: string[] };
  memories: Array<{ content: string; category: string; pinned?: boolean }>;
  userNotes?: string;
  responseStyle: ResponseStyle;
  language: string;
  messages: Array<{
    role: 'user' | 'assistant';
    content: string;
    attachments?: ChatAttachment[];
  }>;
  signal?: AbortSignal;
  onDelta: (delta: string) => void;
}): Promise<{ model: string }> {
  const cleanUrl = (params.baseUrl || '').trim().replace(/\/+$/, '');
  const model = (params.model || '').trim();

  const response = await apiFetch('/api/connector/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: params.signal,
    body: JSON.stringify({
      baseUrl: cleanUrl,
      platform: params.platform,
      model,
      proxyEnabled: Boolean(params.proxyEnabled),
      proxyUrl: params.proxyEnabled ? params.proxyUrl?.trim() || undefined : undefined,
      secretEnvVar: params.secretEnvVar?.trim() || undefined,
      customPath: params.customPath?.trim() || undefined,
      customHeaderName: params.customHeaderName,
      customHeaderValue: params.customHeaderValue,
      customHeaders: params.customHeaders,
      messages: params.messages,
      roleConfig: params.roleConfig,
      memories: params.memories,
      userNotes: params.userNotes,
      responseStyle: params.responseStyle,
      language: params.language,
    }),
  });

  if (!response.ok || !response.body) {
    const errText = await response.text().catch(() => '');
    let parsedErr = errText;
    try {
      const parsed = JSON.parse(errText) as { error?: string };
      if (parsed.error) parsedErr = parsed.error;
    } catch {
      // keep raw
    }
    throw new Error(parsedErr || 'Error al consumir el webservice externo.');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let modelUsed = `ws/${model}`;

  const handleSseBlock = (block: string) => {
    const dataLines = block
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trim())
      .filter(Boolean);

    for (const jsonStr of dataLines) {
      const payload = JSON.parse(jsonStr) as {
        delta?: string;
        done?: boolean;
        model?: string;
        error?: string;
      };
      if (payload.error) throw new Error(payload.error);
      if (payload.delta) params.onDelta(payload.delta);
      if (payload.model) modelUsed = payload.model;
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const blocks = buffer.split(/\r?\n\r?\n/);
    buffer = blocks.pop() ?? '';
    for (const block of blocks) {
      if (block.trim()) handleSseBlock(block);
    }
  }

  if (buffer.trim()) {
    handleSseBlock(buffer);
  }

  return { model: modelUsed };
}

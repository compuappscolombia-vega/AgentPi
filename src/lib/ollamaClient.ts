import type { ResponseStyle } from '../types/pi';

export function normalizeOllamaUrl(url?: string): string {
  const trimmed = (url || 'http://localhost:11434').trim().replace(/\/+$/, '');
  return trimmed || 'http://localhost:11434';
}

export function buildClientSystemInstruction(params: {
  roleTitle: string;
  roleInstructions: string;
  roleTone?: string;
  responseStyle: ResponseStyle;
  language: string;
  memories: Array<{ content: string; category: string; pinned?: boolean }>;
  userNotes?: string;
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
    `Aislamiento estricto de rol: En una misma sesión pueden convivir varios roles independientes. Cumple EXCLUSIVAMENTE el rol "${roleTitle}" sin mezclar instrucciones, memoria de personaje ni contexto de otros roles.`,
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
        ? `No se pudo conectar desde el navegador a Ollama (${baseUrl}). Ejecuta Ollama con OLLAMA_ORIGINS="*" (ej. OLLAMA_ORIGINS=* ollama serve) o abre Agent localmente en http://localhost:3000.`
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
}

export interface OllamaProbeResult {
  ok: boolean;
  endpoint: string;
  latencyMs: number;
  version?: string;
  models: OllamaModelInfo[];
  error?: string;
}

export async function probeOllamaHost(
  baseUrl: string,
  externalSignal?: AbortSignal,
): Promise<OllamaProbeResult> {
  const cleanUrl = normalizeOllamaUrl(baseUrl);
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort);
  const timer = window.setTimeout(() => controller.abort(), 5000);
  const startedAt = performance.now();

  try {
    const [tagsRes, versionRes] = await Promise.allSettled([
      fetch(`${cleanUrl}/api/tags`, {
        method: 'GET',
        signal: controller.signal,
      }),
      fetch(`${cleanUrl}/api/version`, {
        method: 'GET',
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
        details?: {
          parameter_size?: string;
          quantization_level?: string;
          family?: string;
        };
      }>;
    };

    const seen = new Set<string>();
    const models: OllamaModelInfo[] = [];
    for (const m of data.models || []) {
      const name = (m.name || m.model || '').trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      models.push({
        name,
        sizeBytes: typeof m.size === 'number' ? m.size : undefined,
        parameterSize: m.details?.parameter_size,
        quantization: m.details?.quantization_level,
        family: m.details?.family,
        modifiedAt: m.modified_at,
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
    };
  } catch (err) {
    const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
    if ((err as Error).name === 'AbortError') {
      return {
        ok: false,
        endpoint: cleanUrl,
        latencyMs,
        models: [],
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
  systemInstruction: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  signal: AbortSignal;
  onDelta: (delta: string) => void;
}): Promise<{ model: string }> {
  const cleanUrl = normalizeOllamaUrl(params.baseUrl);
  const model = params.model.trim() || 'llama3.2';

  let response: Response;
  try {
    response = await fetch(`${cleanUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: params.signal,
      body: JSON.stringify({
        model,
        stream: true,
        messages: [
          { role: 'system', content: params.systemInstruction },
          ...params.messages.map((m) => ({
            role: m.role,
            content: m.content,
          })),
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
    const chunk = JSON.parse(trimmed) as {
      error?: string;
      message?: { content?: string };
      done?: boolean;
    };
    if (chunk.error) {
      throw new Error(chunk.error);
    }
    const delta = chunk.message?.content;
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
  userMessage: string;
  assistantMessage: string;
  roleTitle: string;
}): Promise<Array<{ content: string; category: string; importance: number }>> {
  const cleanUrl = normalizeOllamaUrl(params.baseUrl);
  const model = params.model.trim() || 'llama3.2';

  const promptText = [
    `Analiza esta interacción entre el usuario y el Agente Pi (rol activo: ${params.roleTitle || 'General'}).`,
    'Devuelve exclusivamente un JSON con formato {"memories": [{"content": "...", "category": "preferencias|conocimiento|proyectos|adaptacion", "importance": 1..5}]}.',
    'Si no hay aprendizajes duraderos o preferencias útiles, devuelve {"memories": []}.',
    `Usuario: ${params.userMessage}`,
    `Pi: ${params.assistantMessage.slice(0, 1200)}`,
  ].join('\n\n');

  try {
    const res = await fetch(`${cleanUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        format: 'json',
        messages: [{ role: 'user', content: promptText }],
      }),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { message?: { content?: string } };
    const raw = (data.message?.content || '{}').trim();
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
          m.content.trim().length > 5,
      )
      .slice(0, 3);
  } catch {
    return [];
  }
}

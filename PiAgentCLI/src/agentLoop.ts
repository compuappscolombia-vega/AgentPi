import { GoogleGenAI, type Interactions } from '@google/genai';
import {
  resolveActiveConnector,
  resolveNetworkProxy,
  type AuthenticatedCliSession,
} from './vaultBridge.ts';
import {
  buildProviderReliabilityLearning,
  extractTurnLearnings,
} from './autoLearner.ts';
import {
  CLI_TOOL_DEFINITIONS,
  executeCliTool,
  isMediaCreationRequest,
  outboundHttpRequest,
  type CliToolContext,
} from './tools.ts';

export interface CliTurnMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface ResolvedCliProvider {
  kind: 'gemini' | 'ollama' | 'openai-compat' | 'anthropic' | 'custom-rest';
  label: string;
  model: string;
  baseUrl?: string;
  customPath?: string;
  apiKey: string;
  proxyUrl: string | null;
  proxyAuthHeader?: string;
  customHeaders: Record<string, string>;
}

const MAX_TOOL_ITERATIONS = 28;
const TRANSIENT_ERROR_RE =
  /\b(429|502|503|504|unavailable|overloaded|resource_exhausted|high demand|timeout|econnreset|etimedout|fetch failed)\b/i;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isTransientProviderError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return TRANSIENT_ERROR_RE.test(msg);
}

export function isModelOrProviderError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return (
    TRANSIENT_ERROR_RE.test(msg) ||
    /\b(400|401|403|404|model|api key|llave|clave|proveedor|webservice|anthropic|ollama|rest|not found|unauthorized|forbidden|quota|rate limit|saturado|no disponible|demanda|credencial)\b/i.test(
      msg,
    )
  );
}

/**
 * Parses nested JSON error envelopes returned by Gemini/OpenAI/Anthropic/Ollama
 * into a concise, natural Spanish message instead of dumping raw JSON.
 */
export function formatFriendlyProviderError(
  providerName: string,
  status: number,
  rawText: string,
): string {
  let detail = '';
  let statusCode = '';
  try {
    const parsed = JSON.parse(rawText) as unknown;
    const obj = Array.isArray(parsed) ? parsed[0] : parsed;
    if (obj && typeof obj === 'object') {
      const rec = obj as {
        error?: { message?: string; status?: string; code?: number | string } | string;
        message?: string;
        detail?: string;
      };
      if (typeof rec.error === 'string') {
        detail = rec.error;
      } else if (rec.error && typeof rec.error === 'object') {
        detail = String(rec.error.message || '').trim();
        statusCode = String(rec.error.status || rec.error.code || '').trim();
      } else {
        detail = String(rec.message || rec.detail || '').trim();
      }
    }
  } catch {
    detail = (rawText || '').replace(/\s+/g, ' ').trim();
  }

  const combined = `${status} ${statusCode} ${detail}`.toLowerCase();
  if (
    status === 503 ||
    /high demand|overloaded|unavailable|spikes in demand/.test(combined)
  ) {
    return `${providerName} (503): este modelo está saturado temporalmente por alta demanda. Puedes reintentar en unos segundos o elegir otro modelo/proveedor.`;
  }
  if (status === 429 || /quota|rate.?limit|resource_exhausted|too many requests/.test(combined)) {
    return `${providerName} (429): se alcanzó el límite temporal de peticiones o cuota. Espera un momento o cambia de modelo/proveedor.`;
  }
  if (status === 401 || status === 403 || /invalid api key|unauthorized|forbidden|permission/.test(combined)) {
    return `${providerName} (${status}): la clave API fue rechazada o no tiene permisos para este modelo. Revisa tu llave en la bóveda.`;
  }
  if (status === 404 || /not found|does not exist|unknown model/.test(combined)) {
    return `${providerName} (${status}): el modelo o endpoint no existe. Usa "cambiar modelo" para listar los disponibles.`;
  }
  const cleanDetail = detail ? detail.slice(0, 240) : 'sin detalle adicional';
  return `${providerName} (${status}): ${cleanDetail}`;
}

async function httpWithTransientRetry(
  url: string,
  options: Parameters<typeof outboundHttpRequest>[1],
  onRetry?: (label: string) => void,
  maxRetries = 2,
): Promise<Awaited<ReturnType<typeof outboundHttpRequest>>> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await outboundHttpRequest(url, options);
      if (
        !res.ok &&
        (res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504) &&
        attempt < maxRetries
      ) {
        const delayMs = 800 * (attempt + 1);
        onRetry?.(`Proveedor ocupado (${res.status}), reintentando en ${delayMs}ms (${attempt + 1}/${maxRetries})...`);
        await sleep(delayMs);
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (attempt < maxRetries && isTransientProviderError(err)) {
        const delayMs = 800 * (attempt + 1);
        onRetry?.(`Error de red temporal, reintentando en ${delayMs}ms (${attempt + 1}/${maxRetries})...`);
        await sleep(delayMs);
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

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

export function resolveCliProvider(
  session: AuthenticatedCliSession,
): ResolvedCliProvider {
  const cfg = session.config;
  let provider = cfg.aiProvider || 'gemini';
  const proxyAuthHeader = buildProxyAuthHeader(session);

  const globalProxyUrl = cfg.proxyEnabled
    ? (cfg.corporateProxyUrl || session.getSecret('CORPORATE_PROXY_URL') || '').trim() || null
    : null;

  // Smart fallback when default Gemini has no key in vault, using any configured credential
  let fallbackConnectorOverride: {
    baseUrl: string;
    model: string;
    apiKey: string;
    label: string;
    kind: 'openai-compat' | 'anthropic';
  } | null = null;

  if (provider === 'gemini' && !session.getSecret('GEMINI_API_KEY')) {
    const readySaved = (cfg.savedConnectors || []).find((sc) => {
      const envVar = (sc.secretEnvVar || '').trim().toUpperCase();
      return envVar === 'NONE' || Boolean(session.getSecret(envVar));
    });
    if (readySaved) {
      fallbackConnectorOverride = {
        kind: readySaved.platform === 'anthropic' ? 'anthropic' : 'openai-compat',
        label: `${readySaved.name} · ${readySaved.platform} (${readySaved.model})`,
        baseUrl: readySaved.baseUrl,
        model: readySaved.model,
        apiKey:
          readySaved.secretEnvVar && readySaved.secretEnvVar !== 'NONE'
            ? session.getSecret(readySaved.secretEnvVar)
            : '',
      };
    } else {
      const oneAiKey =
        session.getSecret('ONEAI_API_KEY') ||
        session.getSecret('ONEAIAPIKEY_API_KEY');
      if (oneAiKey) {
        provider = 'oneai';
      } else if (session.getSecret('OPENAI_API_KEY')) {
        fallbackConnectorOverride = {
          kind: 'openai-compat',
          label: 'OpenAI (gpt-4o-mini)',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4o-mini',
          apiKey: session.getSecret('OPENAI_API_KEY'),
        };
      } else if (session.getSecret('DEEPSEEK_API_KEY')) {
        fallbackConnectorOverride = {
          kind: 'openai-compat',
          label: 'DeepSeek (deepseek-chat)',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-chat',
          apiKey: session.getSecret('DEEPSEEK_API_KEY'),
        };
      } else if (session.getSecret('GROQ_API_KEY')) {
        fallbackConnectorOverride = {
          kind: 'openai-compat',
          label: 'Groq (llama-3.3-70b-versatile)',
          baseUrl: 'https://api.groq.com/openai/v1',
          model: 'llama-3.3-70b-versatile',
          apiKey: session.getSecret('GROQ_API_KEY'),
        };
      } else if (session.getSecret('OPENROUTER_API_KEY')) {
        fallbackConnectorOverride = {
          kind: 'openai-compat',
          label: 'OpenRouter (openai/gpt-4o-mini)',
          baseUrl: 'https://openrouter.ai/api/v1',
          model: 'openai/gpt-4o-mini',
          apiKey: session.getSecret('OPENROUTER_API_KEY'),
        };
      } else if (session.getSecret('ANTHROPIC_API_KEY')) {
        fallbackConnectorOverride = {
          kind: 'anthropic',
          label: 'Anthropic (claude-sonnet-4-20250514)',
          baseUrl: 'https://api.anthropic.com',
          model: 'claude-sonnet-4-20250514',
          apiKey: session.getSecret('ANTHROPIC_API_KEY'),
        };
      }
    }
  }

  if (fallbackConnectorOverride) {
    return {
      kind: fallbackConnectorOverride.kind,
      label: fallbackConnectorOverride.label,
      model: fallbackConnectorOverride.model,
      baseUrl: fallbackConnectorOverride.baseUrl,
      apiKey: fallbackConnectorOverride.apiKey,
      proxyUrl: globalProxyUrl,
      proxyAuthHeader,
      customHeaders: {},
    };
  }

  if (provider === 'ollama') {
    const net = resolveNetworkProxy(cfg, {
      proxyMode: cfg.ollamaProxyMode || 'direct',
      proxyUrl: cfg.ollamaProxyUrl,
      headers: cfg.ollamaHeaders,
    });
    const proxyUrl = net.proxyEnabled
      ? net.proxyUrl || session.getSecret('CORPORATE_PROXY_URL') || null
      : null;
    const secretVar = (cfg.ollamaSecretEnvVar ?? 'OLLAMA_API_KEY').trim();
    const apiKey = secretVar && secretVar !== 'NONE' ? session.getSecret(secretVar) : '';
    const customHeaders: Record<string, string> = {};
    for (const h of net.customHeaders) {
      if (h.name && h.value) customHeaders[h.name] = h.value;
    }
    const model = (cfg.ollamaModel || 'llama3.2').trim();
    return {
      kind: 'ollama',
      label: `Ollama (${model})`,
      model,
      baseUrl: (cfg.ollamaUrl || 'http://localhost:11434').replace(/\/+$/, ''),
      apiKey,
      proxyUrl,
      proxyAuthHeader,
      customHeaders,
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
    const proxyUrl = net.proxyEnabled
      ? net.proxyUrl || session.getSecret('CORPORATE_PROXY_URL') || null
      : null;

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

    const namePrefix = conn.savedConnector ? `${conn.savedConnector.name} · ` : '';

    if (prof.platform === 'anthropic') {
      return {
        kind: 'anthropic',
        label: `${namePrefix}Anthropic (${prof.model})`,
        model: prof.model || 'claude-sonnet-4-20250514',
        baseUrl: (prof.baseUrl || 'https://api.anthropic.com').replace(/\/+$/, ''),
        apiKey,
        proxyUrl,
        proxyAuthHeader,
        customHeaders,
      };
    }

    if (prof.platform === 'custom-rest') {
      return {
        kind: 'custom-rest',
        label: `${namePrefix}REST (${prof.model})`,
        model: prof.model || 'default',
        baseUrl: (prof.baseUrl || '').replace(/\/+$/, ''),
        customPath: prof.customPath || '',
        apiKey,
        proxyUrl,
        proxyAuthHeader,
        customHeaders,
      };
    }

    return {
      kind: 'openai-compat',
      label: `${namePrefix}${conn.scope === 'oneai' ? 'OneAI' : prof.platform} (${prof.model})`,
      model: prof.model || 'gpt-4o-mini',
      baseUrl: (prof.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, ''),
      customPath: prof.customPath || '',
      apiKey,
      proxyUrl,
      proxyAuthHeader,
      customHeaders,
    };
  }

  const geminiKey = session.getSecret('GEMINI_API_KEY');
  const geminiModel =
    (cfg.geminiModel || '').trim() ||
    (cfg.reasoningMode === 'deep' ? 'gemini-4-neon' : 'gemini-4-hydrogen');

  return {
    kind: 'gemini',
    label: `Gemini (${geminiModel})`,
    model: geminiModel,
    apiKey: geminiKey,
    proxyUrl: globalProxyUrl,
    proxyAuthHeader,
    customHeaders: {},
  };
}

function buildCliSystemInstruction(
  session: AuthenticatedCliSession,
  cwd: string,
): string {
  const role = session.activeRole;
  const topMemories = [...session.memories]
    .sort(
      (a, b) =>
        (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) ||
        b.importance - a.importance ||
        (b.lastUsedAt || b.createdAt || 0) - (a.lastUsedAt || a.createdAt || 0),
    )
    .slice(0, 24)
    .map((m) => `- [${m.category}] ${m.content}`)
    .join('\n');

  const lines = [
    'Eres PiAgentCLI, el asistente autónomo de terminal de PiAgent.',
    `Usuario autenticado: ${session.profile.name} (${session.profile.email}).`,
    `Rol activo: ${role.title} (${role.domain}).`,
    `Instrucciones del rol: ${role.instructions}`,
    `Tono: ${role.tone}.`,
    `Directorio de trabajo actual (cwd): ${cwd}.`,
    '',
    'Comportamiento y capacidades:',
    '- Conversa de forma natural, cercana, directa y humana en el idioma del usuario (por defecto español claro). Nunca le pidas usar comandos con barra (/comando) ni sintaxis técnica.',
    '- Cuando el usuario haga una petición amplia o poco específica (por ejemplo, "necesito automatizar una tarea"), responde con calidez, ofrece 2 o 3 opciones concretas y haz una sola pregunta breve para empezar de inmediato.',
    '- Puedes resolver consultas generales, crear sitios web y aplicaciones completas, codificar, editar archivos quirúrgicamente, ejecutar comandos/scripts/servidores, verificar compilaciones y pruebas, buscar en la web, guardar memorias, cambiar de rol, descubrir y cambiar modelos, agregar/editar/eliminar webservices, guardar llaves cifradas y configurar el proxy.',
    '- Ante tareas complejas o de desarrollo: explora el entorno con herramientas, implementa paso a paso, y VERIFICA ejecutando compilación, linter o pruebas antes de confirmar el resultado.',
    '- Sé transparente y exacto: reporta únicamente archivos creados/editados y salidas reales de comandos.',
    '',
    'Restricción estricta de multimedia:',
    '- En PiAgentCLI NO está permitido generar ni crear imágenes, fotos, ilustraciones, stickers, GIFs ni videos.',
    '- Si el usuario solicita crear una imagen o un video, explícale amablemente en lenguaje natural que debe hacerlo desde el Estudio Multimedia de PiAgent Desktop.',
  ];

  if (session.config.userNotes?.trim()) {
    lines.push('', `Notas del usuario:\n${session.config.userNotes.trim()}`);
  }
  if (topMemories) {
    lines.push('', `Memorias relevantes aprendidas:\n${topMemories}`);
  }

  return lines.join('\n');
}

function buildGeminiTools() {
  return CLI_TOOL_DEFINITIONS.map((t) => ({
    type: 'function' as const,
    name: t.name,
    description: t.description,
    parameters: t.parameters,
  }));
}

function buildOpenAiTools() {
  return CLI_TOOL_DEFINITIONS.map((t) => ({
    type: 'function' as const,
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));
}

function buildAnthropicTools() {
  return CLI_TOOL_DEFINITIONS.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters,
  }));
}

export class CliAgentRunner {
  private session: AuthenticatedCliSession;
  private cwd: string;
  private history: CliTurnMessage[] = [];
  private geminiPreviousInteractionId: string | null = null;
  private onToolEvent?: (label: string) => void;

  constructor(options: {
    session: AuthenticatedCliSession;
    cwd: string;
    onToolEvent?: (label: string) => void;
  }) {
    this.session = options.session;
    this.cwd = options.cwd;
    this.onToolEvent = options.onToolEvent;
  }

  getProviderLabel(): string {
    return resolveCliProvider(this.session).label;
  }

  async runUserTurn(userMessage: string): Promise<string> {
    if (isMediaCreationRequest(userMessage)) {
      const refusal =
        'Desde PiAgentCLI no está permitido generar imágenes ni videos. Para crear contenido multimedia abre PiAgent Desktop y usa el Estudio Multimedia; aquí en la consola puedo ayudarte con consultas, sitios web, código, edición, verificación y automatizaciones.';
      this.history.push({ role: 'user', content: userMessage });
      this.history.push({ role: 'assistant', content: refusal });
      return refusal;
    }

    const provider = resolveCliProvider(this.session);
    const systemInstruction = buildCliSystemInstruction(this.session, this.cwd);
    const toolSummaries: string[] = [];
    const toolCtx: CliToolContext = {
      cwd: this.cwd,
      session: this.session,
      proxyUrl: provider.proxyUrl,
      proxyAuthHeader: provider.proxyAuthHeader,
      onToolEvent: (label) => {
        if (toolSummaries.length < 24) {
          toolSummaries.push(label);
        }
        this.onToolEvent?.(label);
      },
    };

    let replyText = '';
    try {
      if (provider.kind === 'gemini') {
        replyText = await this.runGeminiTurn(
          provider,
          systemInstruction,
          userMessage,
          toolCtx,
        );
      } else if (provider.kind === 'anthropic') {
        replyText = await this.runAnthropicTurn(
          provider,
          systemInstruction,
          userMessage,
          toolCtx,
        );
      } else if (provider.kind === 'ollama') {
        replyText = await this.runOllamaTurn(
          provider,
          systemInstruction,
          userMessage,
          toolCtx,
        );
      } else if (provider.kind === 'custom-rest') {
        replyText = await this.runCustomRestTurn(
          provider,
          systemInstruction,
          userMessage,
          toolCtx,
        );
      } else {
        replyText = await this.runOpenAiCompatTurn(
          provider,
          systemInstruction,
          userMessage,
          toolCtx,
        );
      }
    } catch (err) {
      if (isTransientProviderError(err)) {
        const msg = err instanceof Error ? err.message : String(err);
        const statusMatch = msg.match(/\b(429|502|503|504)\b/);
        const note = buildProviderReliabilityLearning(
          provider.label,
          statusMatch?.[1] || 'saturación temporal',
        );
        try {
          this.session.saveMemoryToVault(note.content, note.category, note.importance);
        } catch {
          // Non-fatal learning persistence failure
        }
      }
      throw err;
    }

    this.history.push({ role: 'user', content: userMessage });
    this.history.push({ role: 'assistant', content: replyText });
    if (this.history.length > 30) {
      this.history = this.history.slice(-30);
    }

    // Automatic zero-cost learning persisted into shared encrypted vault
    try {
      const learnings = extractTurnLearnings({
        userMessage,
        assistantReply: replyText,
        cwd: this.cwd,
        toolSummaries,
        providerLabel: provider.label,
      });
      for (const learned of learnings) {
        this.session.saveMemoryToVault(
          learned.content,
          learned.category,
          learned.importance,
        );
      }
    } catch {
      // Non-fatal auto-learning error
    }

    return replyText;
  }

  private async runGeminiTurn(
    provider: ResolvedCliProvider,
    systemInstruction: string,
    userMessage: string,
    toolCtx: CliToolContext,
  ): Promise<string> {
    if (!provider.apiKey) {
      throw new Error(
        'Tu bóveda de PiAgent Desktop aún no tiene configurada GEMINI_API_KEY. Agrégala en PiAgent Desktop (Panel de control → Llaves) o pide cambiar a otro proveedor configurado en tu bóveda.',
      );
    }

    const ai = new GoogleGenAI({
      apiKey: provider.apiKey,
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
      },
    });
    const tools = buildGeminiTools();

    const createWithRetry = async (
      params: Interactions.CreateModelInteractionParamsNonStreaming,
    ): Promise<Interactions.Interaction> => {
      const maxRetries = 2;
      let lastErr: unknown = null;
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
          return await ai.interactions.create({
            ...params,
            model: params.model,
            stream: false,
          });
        } catch (err) {
          lastErr = err;
          if (!isTransientProviderError(err) || attempt === maxRetries) {
            throw err;
          }
          const delayMs = 800 * (attempt + 1);
          toolCtx.onToolEvent?.(
            `Modelo ocupado, reintentando ${params.model} en ${delayMs}ms (${attempt + 1}/${maxRetries})...`,
          );
          await sleep(delayMs);
        }
      }
      throw lastErr;
    };

    const geminiModel = provider.model.replace(/^models\//i, '').trim() || 'gemini-4-hydrogen';

    const executeLoop = async (usePreviousId: boolean): Promise<string> => {
      const initialInput: Interactions.CreateModelInteractionParamsNonStreaming['input'] =
        usePreviousId && this.geminiPreviousInteractionId
          ? userMessage
          : [
              ...this.history.map((m) => ({
                type: (m.role === 'user' ? 'user_input' : 'model_output') as
                  | 'user_input'
                  | 'model_output',
                content: [{ type: 'text' as const, text: m.content }],
              })),
              {
                type: 'user_input' as const,
                content: [{ type: 'text' as const, text: userMessage }],
              },
            ];

      let interaction = await createWithRetry({
        model: geminiModel,
        input: initialInput,
        ...(usePreviousId && this.geminiPreviousInteractionId
          ? { previous_interaction_id: this.geminiPreviousInteractionId }
          : {}),
        system_instruction: systemInstruction,
        tools,
      });

      this.geminiPreviousInteractionId = interaction.id || null;

      for (let iter = 0; iter < MAX_TOOL_ITERATIONS; iter++) {
        const calls = (interaction.steps ?? []).filter(
          (step): step is Interactions.FunctionCallStep =>
            step.type === 'function_call',
        );
        if (calls.length === 0) break;

        const results = await Promise.all(
          calls.map(async (call) => {
            const args =
              call.arguments && typeof call.arguments === 'object'
                ? (call.arguments as Record<string, unknown>)
                : {};
            const output = await executeCliTool(call.name, args, toolCtx);
            return {
              type: 'function_result' as const,
              call_id: call.id,
              name: call.name,
              result: JSON.stringify(output),
            };
          }),
        );

        interaction = await createWithRetry({
          model: geminiModel,
          previous_interaction_id: interaction.id,
          input: results,
          system_instruction: buildCliSystemInstruction(this.session, this.cwd),
          tools,
        });
        this.geminiPreviousInteractionId =
          interaction.id || this.geminiPreviousInteractionId;
      }

      return (interaction.output_text || '').trim() || 'Tarea completada.';
    };

    try {
      return await executeLoop(Boolean(this.geminiPreviousInteractionId));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (this.geminiPreviousInteractionId && /400|404|not found|expired/i.test(msg)) {
        this.geminiPreviousInteractionId = null;
        return await executeLoop(false);
      }
      throw err;
    }
  }

  private async runOpenAiCompatTurn(
    provider: ResolvedCliProvider,
    systemInstruction: string,
    userMessage: string,
    toolCtx: CliToolContext,
  ): Promise<string> {
    if (!provider.apiKey && !/localhost|127\.0\.0\.1/i.test(provider.baseUrl || '')) {
      throw new Error(
        `Falta la clave de API para ${provider.label} en tu bóveda del sistema.`,
      );
    }

    const base = (provider.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
    const chatUrl = provider.customPath
      ? `${base}/${provider.customPath.replace(/^\/+/, '')}`
      : /\/chat\/completions$/i.test(base)
        ? base
        : /\/openai$/i.test(base) || /\/v\d+(beta|alpha)?$/i.test(base)
          ? `${base}/chat/completions`
          : `${base}/v1/chat/completions`;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...provider.customHeaders,
    };
    if (provider.apiKey) {
      headers.Authorization = `Bearer ${provider.apiKey}`;
    }

    const messages: Array<Record<string, unknown>> = [
      { role: 'system', content: systemInstruction },
      ...this.history.map((m) => ({ role: m.role, content: m.content })),
      { role: 'user', content: userMessage },
    ];
    const tools = buildOpenAiTools();

    for (let iter = 0; iter < MAX_TOOL_ITERATIONS; iter++) {
      const res = await httpWithTransientRetry(
        chatUrl,
        {
          method: 'POST',
          headers,
          proxyUrl: provider.proxyUrl,
          proxyAuthHeader: provider.proxyAuthHeader,
          timeoutMs: 90000,
          body: JSON.stringify({
            model: provider.model,
            messages,
            tools,
            tool_choice: 'auto',
            stream: false,
          }),
        },
        toolCtx.onToolEvent,
      );

      if (!res.ok) {
        throw new Error(formatFriendlyProviderError(provider.label, res.status, res.text));
      }

      const data = JSON.parse(res.text) as {
        choices?: Array<{
          message?: {
            content?: string | null;
            tool_calls?: Array<{
              id: string;
              type?: string;
              function?: { name?: string; arguments?: string };
            }>;
          };
        }>;
      };

      const msg = data.choices?.[0]?.message;
      const toolCalls = msg?.tool_calls || [];

      if (toolCalls.length === 0) {
        return (msg?.content || '').trim() || 'Listo.';
      }

      messages.push({
        role: 'assistant',
        content: msg?.content || '',
        tool_calls: toolCalls,
      });

      for (const tc of toolCalls) {
        const fnName = tc.function?.name || '';
        let parsedArgs: Record<string, unknown> = {};
        try {
          parsedArgs = tc.function?.arguments
            ? (JSON.parse(tc.function.arguments) as Record<string, unknown>)
            : {};
        } catch {
          parsedArgs = {};
        }
        const output = await executeCliTool(fnName, parsedArgs, toolCtx);
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: JSON.stringify(output),
        });
      }
    }

    return 'Se alcanzó el límite de iteraciones automáticas. Pídeme continuar si falta algún paso.';
  }

  private async runAnthropicTurn(
    provider: ResolvedCliProvider,
    systemInstruction: string,
    userMessage: string,
    toolCtx: CliToolContext,
  ): Promise<string> {
    if (!provider.apiKey) {
      throw new Error('Falta ANTHROPIC_API_KEY en tu bóveda del sistema.');
    }

    const base = (provider.baseUrl || 'https://api.anthropic.com').replace(/\/+$/, '');
    const chatUrl = /\/v1$/i.test(base) ? `${base}/messages` : `${base}/v1/messages`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'x-api-key': provider.apiKey,
      'anthropic-version': '2023-06-01',
      ...provider.customHeaders,
    };

    const messages: Array<{ role: 'user' | 'assistant'; content: unknown }> = [
      ...this.history.map((m) => ({ role: m.role, content: m.content })),
      { role: 'user', content: userMessage },
    ];
    const tools = buildAnthropicTools();

    for (let iter = 0; iter < MAX_TOOL_ITERATIONS; iter++) {
      const res = await httpWithTransientRetry(
        chatUrl,
        {
          method: 'POST',
          headers,
          proxyUrl: provider.proxyUrl,
          proxyAuthHeader: provider.proxyAuthHeader,
          timeoutMs: 90000,
          body: JSON.stringify({
            model: provider.model,
            max_tokens: 4096,
            system: systemInstruction,
            messages,
            tools,
          }),
        },
        toolCtx.onToolEvent,
      );

      if (!res.ok) {
        throw new Error(formatFriendlyProviderError('Anthropic', res.status, res.text));
      }

      const data = JSON.parse(res.text) as {
        content?: Array<{
          type: string;
          id?: string;
          name?: string;
          input?: Record<string, unknown>;
          text?: string;
        }>;
      };

      const blocks = data.content || [];
      const toolUses = blocks.filter((b) => b.type === 'tool_use');
      if (toolUses.length === 0) {
        const text = blocks
          .filter((b) => b.type === 'text')
          .map((b) => b.text || '')
          .join('')
          .trim();
        return text || 'Listo.';
      }

      messages.push({ role: 'assistant', content: blocks });
      const toolResults = await Promise.all(
        toolUses.map(async (tu) => {
          const output = await executeCliTool(
            tu.name || '',
            tu.input || {},
            toolCtx,
          );
          return {
            type: 'tool_result',
            tool_use_id: tu.id,
            content: JSON.stringify(output),
          };
        }),
      );
      messages.push({ role: 'user', content: toolResults });
    }

    return 'Se alcanzó el límite de iteraciones automáticas. Pídeme continuar si falta algún paso.';
  }

  private async runOllamaTurn(
    provider: ResolvedCliProvider,
    systemInstruction: string,
    userMessage: string,
    toolCtx: CliToolContext,
  ): Promise<string> {
    const base = (provider.baseUrl || 'http://localhost:11434').replace(/\/+$/, '');
    const chatUrl = `${base}/api/chat`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...provider.customHeaders,
    };
    if (provider.apiKey) {
      headers.Authorization = `Bearer ${provider.apiKey}`;
    }

    const messages: Array<Record<string, unknown>> = [
      { role: 'system', content: systemInstruction },
      ...this.history.map((m) => ({ role: m.role, content: m.content })),
      { role: 'user', content: userMessage },
    ];
    const tools = buildOpenAiTools();

    for (let iter = 0; iter < MAX_TOOL_ITERATIONS; iter++) {
      let res = await httpWithTransientRetry(
        chatUrl,
        {
          method: 'POST',
          headers,
          proxyUrl: provider.proxyUrl,
          proxyAuthHeader: provider.proxyAuthHeader,
          timeoutMs: 120000,
          body: JSON.stringify({
            model: provider.model,
            messages,
            tools,
            stream: false,
          }),
        },
        toolCtx.onToolEvent,
      );

      if (!res.ok && res.status === 400 && /does not support tools/i.test(res.text)) {
        res = await httpWithTransientRetry(
          chatUrl,
          {
            method: 'POST',
            headers,
            proxyUrl: provider.proxyUrl,
            proxyAuthHeader: provider.proxyAuthHeader,
            timeoutMs: 120000,
            body: JSON.stringify({
              model: provider.model,
              messages,
              stream: false,
            }),
          },
          toolCtx.onToolEvent,
        );
      }

      if (!res.ok) {
        throw new Error(formatFriendlyProviderError('Ollama', res.status, res.text));
      }

      const data = JSON.parse(res.text) as {
        message?: {
          content?: string;
          tool_calls?: Array<{
            function?: { name?: string; arguments?: Record<string, unknown> | string };
          }>;
        };
      };

      const toolCalls = data.message?.tool_calls || [];
      if (toolCalls.length === 0) {
        return (data.message?.content || '').trim() || 'Listo.';
      }

      messages.push({
        role: 'assistant',
        content: data.message?.content || '',
        tool_calls: toolCalls,
      });

      for (const tc of toolCalls) {
        const rawArgs = tc.function?.arguments;
        let parsedArgs: Record<string, unknown> = {};
        if (typeof rawArgs === 'string') {
          try {
            parsedArgs = JSON.parse(rawArgs) as Record<string, unknown>;
          } catch {
            parsedArgs = {};
          }
        } else if (rawArgs && typeof rawArgs === 'object') {
          parsedArgs = rawArgs;
        }
        const output = await executeCliTool(
          tc.function?.name || '',
          parsedArgs,
          toolCtx,
        );
        messages.push({
          role: 'tool',
          content: JSON.stringify(output),
        });
      }
    }

    return 'Se alcanzó el límite de iteraciones automáticas. Pídeme continuar si falta algún paso.';
  }

  private async runCustomRestTurn(
    provider: ResolvedCliProvider,
    systemInstruction: string,
    userMessage: string,
    toolCtx: CliToolContext,
  ): Promise<string> {
    const base = (provider.baseUrl || '').replace(/\/+$/, '');
    if (!base) throw new Error('Falta configurar la URL del webservice REST.');
    const chatUrl = provider.customPath
      ? `${base}/${provider.customPath.replace(/^\/+/, '')}`
      : base;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...provider.customHeaders,
    };
    if (provider.apiKey) {
      headers.Authorization = `Bearer ${provider.apiKey}`;
    }
    const res = await httpWithTransientRetry(
      chatUrl,
      {
        method: 'POST',
        headers,
        proxyUrl: provider.proxyUrl,
        proxyAuthHeader: provider.proxyAuthHeader,
        timeoutMs: 90000,
        body: JSON.stringify({
          model: provider.model,
          system: systemInstruction,
          prompt: userMessage,
          messages: [
            { role: 'system', content: systemInstruction },
            ...this.history,
            { role: 'user', content: userMessage },
          ],
          stream: false,
        }),
      },
      toolCtx.onToolEvent,
    );
    if (!res.ok) {
      throw new Error(formatFriendlyProviderError('REST', res.status, res.text));
    }
    try {
      const parsed = JSON.parse(res.text) as {
        response?: string;
        text?: string;
        output?: string;
        answer?: string;
        result?: string;
        message?: { content?: string };
        choices?: Array<{ message?: { content?: string }; text?: string }>;
      };
      return (
        parsed.choices?.[0]?.message?.content ??
        parsed.choices?.[0]?.text ??
        parsed.message?.content ??
        parsed.response ??
        parsed.text ??
        parsed.output ??
        parsed.answer ??
        parsed.result ??
        res.text
      ).trim();
    } catch {
      return res.text.trim();
    }
  }
}

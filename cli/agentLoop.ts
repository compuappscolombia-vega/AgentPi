import { GoogleGenAI } from '@google/genai';
import {
  getEffectiveChatConnector,
  getEffectiveOllamaConfig,
  resolveConnectorNetworkConfig,
} from '../src/lib/connectorIsolation.ts';
import type { AuthenticatedCliSession } from './systemVaultAuth.ts';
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

const MAX_TOOL_ITERATIONS = 24;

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
  const provider = cfg.aiProvider || 'gemini';
  const proxyAuthHeader = buildProxyAuthHeader(session);

  if (provider === 'ollama') {
    const ol = getEffectiveOllamaConfig(cfg);
    const net = resolveConnectorNetworkConfig(cfg, {
      proxyMode: ol.proxyMode,
      proxyUrl: ol.proxyUrl,
      headers: ol.headers,
    });
    const proxyUrl =
      net.proxyEnabled
        ? net.proxyUrl || session.getSecret('CORPORATE_PROXY_URL') || null
        : null;
    const apiKey =
      ol.secretEnvVar && ol.secretEnvVar !== 'NONE'
        ? session.getSecret(ol.secretEnvVar)
        : '';
    const customHeaders: Record<string, string> = {};
    for (const h of net.customHeaders) {
      if (h.name && h.value) customHeaders[h.name] = h.value;
    }
    return {
      kind: 'ollama',
      label: `Ollama (${ol.model})`,
      model: ol.model || 'llama3.2',
      baseUrl: (ol.baseUrl || 'http://localhost:11434').replace(/\/+$/, ''),
      apiKey,
      proxyUrl,
      proxyAuthHeader,
      customHeaders,
    };
  }

  if (provider === 'oneai' || provider === 'webservice') {
    const conn = getEffectiveChatConnector(cfg);
    const prof = conn.profile;
    const net = resolveConnectorNetworkConfig(cfg, {
      proxyMode: prof.proxyMode,
      proxyUrl: prof.proxyUrl,
      headers: prof.headers,
    });
    const proxyUrl =
      net.proxyEnabled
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

    const platform = prof.platform;
    if (platform === 'anthropic') {
      return {
        kind: 'anthropic',
        label: `Anthropic (${prof.model})`,
        model: prof.model || 'claude-sonnet-4-20250514',
        baseUrl: (prof.baseUrl || 'https://api.anthropic.com').replace(/\/+$/, ''),
        apiKey,
        proxyUrl,
        proxyAuthHeader,
        customHeaders,
      };
    }

    if (platform === 'custom-rest') {
      return {
        kind: 'custom-rest',
        label: `REST (${prof.model})`,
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
      label: `${conn.scope === 'oneai' ? 'OneAI' : platform} (${prof.model})`,
      model: prof.model || 'gpt-4o-mini',
      baseUrl: (prof.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, ''),
      customPath: prof.customPath || '',
      apiKey,
      proxyUrl,
      proxyAuthHeader,
      customHeaders,
    };
  }

  // Default: Gemini from user's system vault
  const geminiKey = session.getSecret('GEMINI_API_KEY');
  const globalProxyUrl = cfg.proxyEnabled
    ? (cfg.corporateProxyUrl || session.getSecret('CORPORATE_PROXY_URL') || '').trim() || null
    : null;
  const geminiModel =
    cfg.reasoningMode === 'deep' ? 'gemini-4-neon' : 'gemini-4-hydrogen';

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
    .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.importance - a.importance)
    .slice(0, 12)
    .map((m) => `- [${m.category}] ${m.content}`)
    .join('\n');

  const lines = [
    `Eres PiAgentCLI, el asistente autónomo de línea de comandos de PiAgent.`,
    `Usuario autenticado: ${session.profile.name} (${session.profile.email}).`,
    `Rol activo: ${role.title} (${role.domain}).`,
    `Instrucciones del rol: ${role.instructions}`,
    `Tono: ${role.tone}.`,
    `Directorio de trabajo actual (cwd): ${cwd}.`,
    '',
    'Capacidades y comportamiento:',
    '- Conversa de forma natural, humana y directa en el idioma del usuario. Nunca exijas ni inventes comandos con barra (/comando) ni flags.',
    '- Tienes herramientas reales sobre el sistema de archivos y terminal: leer archivos, crear archivos, editar código quirúrgicamente, borrar archivos, buscar texto/archivos, ejecutar comandos de compilación/pruebas/git/scripts, consultar la web y guardar memorias.',
    '- Para tareas complejas o automáticas, ejecuta los pasos necesarios autónomamente usando herramientas: primero explora/lee lo necesario, luego implementa o edita, y finalmente VERIFICA ejecutando el compilador, linter o pruebas antes de confirmar el resultado.',
    '- Sé honesto y preciso: reporta únicamente archivos, comandos y salidas reales que hayas observado.',
    '',
    'Restricción estricta de multimedia:',
    '- En PiAgentCLI NO se pueden crear ni generar imágenes, ilustraciones, fotos, stickers, GIFs ni videos.',
    '- Si el usuario pide crear o generar una imagen o un video, recházalo amablemente en lenguaje natural explicando que esa función solo está disponible en el Estudio Multimedia de PiAgent Desktop.',
  ];

  if (session.config.userNotes?.trim()) {
    lines.push('', `Notas permanentes del usuario:\n${session.config.userNotes.trim()}`);
  }
  if (topMemories) {
    lines.push('', `Memorias relevantes de la bóveda:\n${topMemories}`);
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
        'Desde PiAgentCLI no está disponible la creación de imágenes ni videos. Para generar contenido multimedia abre PiAgent Desktop y usa el Estudio Multimedia; aquí en la terminal puedo ayudarte con código, edición de archivos, verificación y tareas automáticas.';
      this.history.push({ role: 'user', content: userMessage });
      this.history.push({ role: 'assistant', content: refusal });
      return refusal;
    }

    const provider = resolveCliProvider(this.session);
    const systemInstruction = buildCliSystemInstruction(this.session, this.cwd);
    const toolCtx: CliToolContext = {
      cwd: this.cwd,
      session: this.session,
      proxyUrl: provider.proxyUrl,
      proxyAuthHeader: provider.proxyAuthHeader,
      onToolEvent: this.onToolEvent,
    };

    let replyText = '';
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
    } else {
      replyText = await this.runOpenAiCompatTurn(
        provider,
        systemInstruction,
        userMessage,
        toolCtx,
      );
    }

    this.history.push({ role: 'user', content: userMessage });
    this.history.push({ role: 'assistant', content: replyText });
    if (this.history.length > 30) {
      this.history = this.history.slice(-30);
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
        'Tu bóveda de PiAgent no tiene configurada GEMINI_API_KEY. Agrégala en PiAgent Desktop (Panel de control → Llaves) o configura otro proveedor como Ollama/OpenAI/OneAI.',
      );
    }

    const ai = new GoogleGenAI({
      apiKey: provider.apiKey,
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
      },
    });
    const tools = buildGeminiTools();

    const executeLoop = async (
      usePreviousId: boolean,
    ): Promise<string> => {
      const initialInput =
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

      let interaction = await ai.interactions.create({
        model: provider.model,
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
          (step): step is Extract<typeof step, { type: 'function_call' }> =>
            step.type === 'function_call',
        );
        if (calls.length === 0) {
          break;
        }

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

        interaction = await ai.interactions.create({
          model: provider.model,
          previous_interaction_id: interaction.id,
          input: results,
          system_instruction: buildCliSystemInstruction(this.session, this.cwd),
          tools,
        });
        this.geminiPreviousInteractionId = interaction.id || this.geminiPreviousInteractionId;
      }

      const out = (interaction.output_text || '').trim();
      return out || 'Tarea completada.';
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
      : /\/v\d+$/i.test(base)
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
      const res = await outboundHttpRequest(chatUrl, {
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
      });

      if (!res.ok) {
        throw new Error(`El proveedor (${res.status}) respondió: ${res.text.slice(0, 400)}`);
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
      const res = await outboundHttpRequest(chatUrl, {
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
      });

      if (!res.ok) {
        throw new Error(`Anthropic (${res.status}): ${res.text.slice(0, 400)}`);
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
      let res = await outboundHttpRequest(chatUrl, {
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
      });

      // Fallback for Ollama models that don't support native tool calling
      if (!res.ok && res.status === 400 && /does not support tools/i.test(res.text)) {
        res = await outboundHttpRequest(chatUrl, {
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
        });
      }

      if (!res.ok) {
        throw new Error(`Ollama (${res.status}): ${res.text.slice(0, 400)}`);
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
        const parsedArgs =
          typeof rawArgs === 'string'
            ? (JSON.parse(rawArgs) as Record<string, unknown>)
            : rawArgs || {};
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
}

import {
  MCP_SERVER_CATALOG,
  buildMcpArgsFromPromptStudio,
  callMcpTool,
  classifyMcpToolEndpoint,
  connectMcpServer,
  type McpCallResult,
  type McpConnectResult,
  type McpExtractedAsset,
  type McpToolDefinition,
} from './mcpClient';
import { runSingleModelCompletion } from './webAgentEngine';
import type {
  AgentRole,
  ChatAttachment,
  GeneratedMediaItem,
  McpServerProfile,
  PiControlConfig,
  WebAgentLogStep,
} from '../types/pi';

function stripDiacritics(input: string): string {
  return input.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

const GENERIC_ALIAS_WORDS = new Set([
  'mcp',
  'oficial',
  'official',
  'servidor',
  'server',
  'ai',
  'ia',
  'http',
  'https',
  'sse',
  'stdio',
  'local',
  'remoto',
  'remote',
  'oauth',
  'puente',
  'directo',
  'api',
  'key',
  'run',
  'serve',
]);

export function buildMcpMentionAlias(srv: Pick<McpServerProfile, 'name' | 'serverUrl' | 'command'>): string {
  const rawName = stripDiacritics((srv.name || '').trim());
  const words = rawName
    .split(/[\s·\-_/(),:[\]]+/)
    .map((w) => w.replace(/[^A-Za-z0-9]/g, ''))
    .filter(Boolean);

  const meaningful = words.filter((w) => !GENERIC_ALIAS_WORDS.has(w.toLowerCase()));
  const chosenWords = meaningful.length > 0 ? meaningful : words;

  if (chosenWords.length > 0) {
    // e.g. "Google Flow" -> "GoogleFlow", "Frameo" -> "Frameo", "Manto" -> "Manto"
    const joined = chosenWords
      .slice(0, 2)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join('');
    if (joined.length >= 2) return joined.slice(0, 26);
  }

  // Fallback to URL hostname
  const target = (srv.serverUrl || srv.command || '').trim();
  if (/^https?:\/\//i.test(target)) {
    try {
      const host = new URL(target).hostname.replace(/^www\./, '').replace(/^mcp\./, '');
      const firstPart = host.split('.')[0]?.replace(/[^A-Za-z0-9]/g, '') || 'MCP';
      return firstPart.charAt(0).toUpperCase() + firstPart.slice(1);
    } catch {
      // ignore
    }
  }

  return 'MCPServer';
}

function normalizeToken(value: string): string {
  return stripDiacritics(value).toLowerCase().replace(/[^a-z0-9]/g, '');
}

export interface McpMentionCandidate {
  server: McpServerProfile;
  alias: string;
  normalizedAlias: string;
}

export function getMcpMentionCandidates(
  savedServers: McpServerProfile[],
  query = '',
): McpMentionCandidate[] {
  const usedAliases = new Map<string, number>();
  const all = savedServers.map((server) => {
    const baseAlias = buildMcpMentionAlias(server);
    const key = baseAlias.toLowerCase();
    const count = (usedAliases.get(key) || 0) + 1;
    usedAliases.set(key, count);
    const alias = count > 1 ? `${baseAlias}${count}` : baseAlias;
    return {
      server,
      alias,
      normalizedAlias: normalizeToken(alias),
    };
  });

  const cleanQuery = normalizeToken(query);
  if (!cleanQuery) return all;

  return all.filter((item) => {
    const normName = normalizeToken(item.server.name);
    const normTarget = normalizeToken(item.server.command || item.server.serverUrl);
    return (
      item.normalizedAlias.includes(cleanQuery) ||
      normName.includes(cleanQuery) ||
      normTarget.includes(cleanQuery)
    );
  });
}

export function extractAtMentionQueryAtCursor(
  text: string,
  cursorPos?: number,
): { query: string; startIndex: number; endIndex: number } | null {
  const pos = typeof cursorPos === 'number' ? cursorPos : text.length;
  const before = text.slice(0, pos);
  const match = /(?:^|[\s([{"'])@([A-Za-zÀ-ÿ0-9._-]*)$/.exec(before);
  if (!match) return null;
  const tokenWithAt = `@${match[1]}`;
  const startIndex = before.lastIndexOf(tokenWithAt);
  if (startIndex < 0) return null;
  return {
    query: match[1],
    startIndex,
    endIndex: pos,
  };
}

export interface ResolvedMcpMentions {
  matched: Array<{ server: McpServerProfile; alias: string; rawMention: string }>;
  unmatched: string[];
  cleanPrompt: string;
}

export function resolveMcpMentionsInText(
  text: string,
  savedServers: McpServerProfile[],
): ResolvedMcpMentions {
  const candidates = getMcpMentionCandidates(savedServers);
  const mentionRegex = /(^|[\s([{"'])@([A-Za-zÀ-ÿ0-9._-]{2,36})/g;

  const matched: Array<{ server: McpServerProfile; alias: string; rawMention: string }> = [];
  const matchedIds = new Set<string>();
  const unmatched: string[] = [];
  const rawMatchedTokens: string[] = [];

  let m: RegExpExecArray | null;
  while ((m = mentionRegex.exec(text)) !== null) {
    const rawToken = m[2];
    const norm = normalizeToken(rawToken);
    if (!norm) continue;

    // 1. Exact alias or exact server normalized name
    let found =
      candidates.find((c) => c.normalizedAlias === norm) ||
      candidates.find((c) => normalizeToken(c.server.name) === norm);

    // 2. Prefix match on alias or words inside server name
    if (!found) {
      found =
        candidates.find((c) => c.normalizedAlias.startsWith(norm) || norm.startsWith(c.normalizedAlias)) ||
        candidates.find((c) =>
          stripDiacritics(c.server.name)
            .toLowerCase()
            .split(/[\s·\-_/(),:[\]]+/)
            .some((w) => {
              const nw = normalizeToken(w);
              return nw.length >= 3 && (nw === norm || nw.startsWith(norm) || norm.startsWith(nw));
            }),
        );
    }

    // 3. Substring match against server name or URL/command
    if (!found && norm.length >= 3) {
      found = candidates.find((c) => {
        const hay = `${normalizeToken(c.server.name)} ${normalizeToken(c.server.serverUrl)} ${normalizeToken(c.server.command || '')}`;
        return hay.includes(norm);
      });
    }

    if (found) {
      rawMatchedTokens.push(`@${rawToken}`);
      if (!matchedIds.has(found.server.id)) {
        matchedIds.add(found.server.id);
        matched.push({
          server: found.server,
          alias: found.alias,
          rawMention: `@${rawToken}`,
        });
      }
    } else {
      // Only treat as potential unmatched MCP if user has saved servers or it matches a known catalog word
      const looksCatalog = MCP_SERVER_CATALOG.some((cat) =>
        normalizeToken(cat.name + cat.id + cat.serverUrl).includes(norm),
      );
      if (savedServers.length > 0 || looksCatalog) {
        unmatched.push(`@${rawToken}`);
      }
    }
  }

  let cleanPrompt = text;
  for (const tok of rawMatchedTokens) {
    cleanPrompt = cleanPrompt.replace(tok, ' ');
  }
  cleanPrompt = cleanPrompt.replace(/\s+/g, ' ').trim();

  return {
    matched,
    unmatched: Array.from(new Set(unmatched)),
    cleanPrompt,
  };
}

function pickFallbackMcpTool(
  tools: McpToolDefinition[],
  prompt: string,
): { tool: McpToolDefinition; args: Record<string, unknown> } {
  const lower = stripDiacritics(prompt).toLowerCase();
  const wantsVideo = /\b(video|animacion|clip|pelicula|veo|kling|sora|runway|luma|mp4)\b/.test(lower);
  const wantsImage = /\b(imagen|foto|ilustracion|dibujo|dise[nñ]a|genera|crea|poster|logo|avatar|render)\b/.test(lower);
  const wantsAudio = /\b(audio|voz|musica|sonido|song|tts)\b/.test(lower);
  const wantsSearch = /\b(busca|search|lista|models|modelos|whoami|info|estado|status|explore)\b/.test(lower);

  const promptWords = lower
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);

  let bestTool = tools[0];
  let bestScore = -1;

  for (const tool of tools) {
    const meta = classifyMcpToolEndpoint(tool);
    const hay = stripDiacritics(`${tool.name} ${tool.description || ''}`).toLowerCase();
    let score = 0;

    if (wantsVideo && meta.kind === 'video') score += 50;
    if (wantsImage && meta.kind === 'image') score += 45;
    if (wantsAudio && meta.kind === 'audio') score += 45;
    if (wantsSearch && (meta.kind === 'search' || meta.kind === 'utility')) score += 40;

    if (!wantsVideo && !wantsImage && !wantsAudio && meta.promptFieldKey) {
      score += 18;
    }

    for (const w of promptWords) {
      if (hay.includes(w)) score += 10;
    }

    if (score > bestScore) {
      bestScore = score;
      bestTool = tool;
    }
  }

  const aspectMatch = /\b(16:9|9:16|4:3|3:4|1:1)\b/.exec(prompt)?.[1];
  const args = buildMcpArgsFromPromptStudio({
    tool: bestTool,
    prompt: prompt || 'Ejecutar herramienta solicitada',
    aspectRatio: aspectMatch,
  });

  return { tool: bestTool, args };
}

function tryParseToolPlanJson(
  raw: string,
  tools: McpToolDefinition[],
): { tool: McpToolDefinition; args: Record<string, unknown>; reason?: string } | null {
  const cleaned = raw
    .replace(/^[\s\S]*?```(?:json)?/i, '')
    .replace(/```[\s\S]*$/i, '')
    .trim();
  const jsonSlice = cleaned.startsWith('{')
    ? cleaned
    : raw.match(/\{[\s\S]*\}/)?.[0] || '';
  if (!jsonSlice) return null;

  try {
    const parsed = JSON.parse(jsonSlice) as {
      toolName?: string;
      tool?: string;
      name?: string;
      arguments?: Record<string, unknown>;
      args?: Record<string, unknown>;
      reason?: string;
    };
    const requestedName = String(parsed.toolName || parsed.tool || parsed.name || '').trim();
    if (!requestedName) return null;
    const matchedTool =
      tools.find((t) => t.name === requestedName) ||
      tools.find((t) => t.name.toLowerCase() === requestedName.toLowerCase());
    if (!matchedTool) return null;

    const rawArgs =
      parsed.arguments && typeof parsed.arguments === 'object'
        ? parsed.arguments
        : parsed.args && typeof parsed.args === 'object'
          ? parsed.args
          : {};
    return {
      tool: matchedTool,
      args: rawArgs,
      reason: typeof parsed.reason === 'string' ? parsed.reason : undefined,
    };
  } catch {
    return null;
  }
}

function buildProxyPayloadForServer(config: PiControlConfig, srv: McpServerProfile) {
  const inheritProxy = srv.transport !== 'stdio' && srv.useCorporateProxy !== false;
  return {
    proxyEnabled: inheritProxy ? Boolean(config.proxyEnabled) : false,
    proxyUrl:
      inheritProxy && config.proxyEnabled
        ? (config.corporateProxyUrl || '').trim() || undefined
        : undefined,
    customHeaderName: inheritProxy ? config.webserviceHeaderName : undefined,
    customHeaderValue: inheritProxy ? config.webserviceHeaderValue : undefined,
    customHeaders: inheritProxy ? config.proxyAuthHeaders : undefined,
  };
}

function assetToAttachment(
  asset: McpExtractedAsset,
  serverAlias: string,
  toolName: string,
  index: number,
): ChatAttachment | null {
  const safeName = asset.name || `${serverAlias}-${toolName}-${index + 1}`;
  if (asset.kind === 'image' || asset.kind === 'gif') {
    const isDataUrl = asset.dataUrl.startsWith('data:');
    const base64Data = isDataUrl ? asset.dataUrl.split(',')[1] : undefined;
    const sizeBytes = base64Data
      ? Math.ceil((base64Data.length * 3) / 4)
      : asset.dataUrl.length;
    return {
      id: `mcp_att_${Date.now()}_${index}`,
      name: `${safeName}.${asset.kind === 'gif' ? 'gif' : 'png'}`,
      mimeType: asset.mimeType || 'image/png',
      sizeBytes,
      kind: 'image',
      previewDataUrl: asset.dataUrl,
      ...(base64Data ? { base64Data } : {}),
      previewMeta: `MCP @${serverAlias} · ${toolName}`,
    };
  }
  return null;
}

function assetToGalleryItem(
  asset: McpExtractedAsset,
  server: McpServerProfile,
  toolName: string,
  prompt: string,
  latencyMs: number,
  index: number,
): GeneratedMediaItem {
  return {
    id: `mcp_media_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 6)}`,
    kind:
      asset.kind === 'video'
        ? 'video'
        : asset.kind === 'gif'
          ? 'gif'
          : 'image',
    title: asset.name || `${server.name} · ${toolName}`,
    prompt: `[MCP @${server.name} · ${toolName}] ${prompt.slice(0, 140)}`,
    engineLabel: `MCP @${server.name} · ${toolName} (${latencyMs} ms)`,
    dataUrl: asset.dataUrl,
    mimeType: asset.mimeType || 'image/png',
    createdAt: Date.now(),
  };
}

export interface McpChatExecutionItem {
  server: McpServerProfile;
  alias: string;
  toolName: string;
  argumentsUsed: Record<string, unknown>;
  latencyMs: number;
  callResult: McpCallResult;
  connectResult?: McpConnectResult;
}

export interface McpChatOrchestrationOutcome {
  invoked: boolean;
  executions: McpChatExecutionItem[];
  unmatchedMentions: string[];
  contextBlock: string;
  attachments: ChatAttachment[];
  galleryItems: GeneratedMediaItem[];
  errors: string[];
}

export async function executeMcpChatMentions(params: {
  prompt: string;
  config: PiControlConfig;
  activeRole: AgentRole;
  savedServers: McpServerProfile[];
  signal?: AbortSignal;
  onStepUpdate?: (step: WebAgentLogStep) => void;
  onUpdateServerTelemetry?: (id: string, patch: Partial<McpServerProfile>) => void;
}): Promise<McpChatOrchestrationOutcome> {
  const {
    prompt,
    config,
    activeRole,
    savedServers,
    signal,
    onStepUpdate,
    onUpdateServerTelemetry,
  } = params;

  const resolved = resolveMcpMentionsInText(prompt, savedServers);
  if (resolved.matched.length === 0 && resolved.unmatched.length === 0) {
    return {
      invoked: false,
      executions: [],
      unmatchedMentions: [],
      contextBlock: '',
      attachments: [],
      galleryItems: [],
      errors: [],
    };
  }

  const executions: McpChatExecutionItem[] = [];
  const attachments: ChatAttachment[] = [];
  const galleryItems: GeneratedMediaItem[] = [];
  const errors: string[] = [];

  for (const item of resolved.matched) {
    const { server, alias } = item;
    const stepId = `mcp_${server.id}`;
    onStepUpdate?.({
      id: stepId,
      phase: 'execute',
      title: `Conectando @${alias}`,
      status: 'running',
      detail: server.name,
    });

    const target = (server.command || server.serverUrl).trim();
    const proxyPayload = buildProxyPayloadForServer(config, server);

    const connRes = await connectMcpServer({
      serverUrl: target,
      ...(server.transport === 'stdio' ? { command: target } : {}),
      transport: server.transport,
      authMode: server.transport === 'stdio' ? 'none' : server.authMode || 'none',
      secretEnvVar: server.secretEnvVar || 'NONE',
      ...proxyPayload,
    });

    const now = Date.now();
    if (!connRes.ok) {
      const errMsg = connRes.requiresOAuth
        ? `@${alias} (${server.name}) requiere autorización OAuth en Estudio → Servidores MCP.`
        : connRes.error || `No se pudo conectar con @${alias} (${server.name}).`;
      errors.push(errMsg);
      onUpdateServerTelemetry?.(server.id, {
        lastStatus: 'inactive',
        lastCheckedAt: now,
        lastLatencyMs: connRes.latencyMs,
        lastError: errMsg,
      });
      onStepUpdate?.({
        id: stepId,
        phase: 'execute',
        title: `Error en @${alias}`,
        status: 'error',
        detail: errMsg,
      });
      continue;
    }

    onUpdateServerTelemetry?.(server.id, {
      lastStatus: 'active',
      lastCheckedAt: now,
      validatedAt: now,
      lastLatencyMs: connRes.latencyMs,
      lastError: '',
      lastServerInfo: connRes.serverInfo?.name || server.lastServerInfo || '',
      lastToolsCount: connRes.tools.length,
    });

    if (connRes.tools.length === 0) {
      const noToolsErr = `@${alias} (${server.name}) respondió activo (${connRes.latencyMs || 0} ms) pero no expuso herramientas ejecutables.`;
      errors.push(noToolsErr);
      onStepUpdate?.({
        id: stepId,
        phase: 'execute',
        title: `@${alias} sin herramientas`,
        status: 'error',
        detail: noToolsErr,
      });
      continue;
    }

    onStepUpdate?.({
      id: stepId,
      phase: 'execute',
      title: `Planificando herramienta en @${alias}`,
      status: 'running',
      detail: `${connRes.tools.length} herramientas disponibles`,
    });

    // Plan optimal MCP tool + arguments using LLM with deterministic fallback
    const manifest = connRes.tools.slice(0, 35).map((t) => ({
      name: t.name,
      description: (t.description || '').slice(0, 180),
      required: t.inputSchema?.required || [],
      parameters: Object.entries(t.inputSchema?.properties || {}).map(([k, p]) => ({
        key: k,
        type: Array.isArray(p.type) ? p.type[0] : p.type || 'string',
        description: (p.description || '').slice(0, 90),
        ...(Array.isArray(p.enum) && p.enum.length > 0 ? { enum: p.enum.slice(0, 8) } : {}),
        ...(p.default !== undefined ? { default: p.default } : {}),
      })),
    }));

    const effectiveTask = resolved.cleanPrompt || prompt;
    let selectedPlan: { tool: McpToolDefinition; args: Record<string, unknown> } | null = null;

    if (connRes.tools.length === 1) {
      const onlyTool = connRes.tools[0];
      const propKeys = Object.keys(onlyTool.inputSchema?.properties || {});
      if (propKeys.length === 0) {
        selectedPlan = { tool: onlyTool, args: {} };
      }
    }

    if (!selectedPlan) {
      try {
        const plannerPrompt = [
          `El usuario invocó al conector MCP "@${alias}" (${server.name}).`,
          `Solicitud del usuario: ${effectiveTask}`,
          '',
          'Herramientas MCP disponibles y sus parámetros:',
          JSON.stringify(manifest, null, 2).slice(0, 12000),
          '',
          'Elige la herramienta MÁS adecuada y construye los argumentos JSON exactos respetando required y enum.',
          'Responde ÚNICAMENTE con JSON válido sin markdown:',
          '{"toolName":"nombre_exacto","arguments":{},"reason":"breve motivo"}',
        ].join('\n');

        const rawPlan = await runSingleModelCompletion({
          config,
          activeRole,
          systemPromptOverride:
            'Eres un orquestador exacto de herramientas Model Context Protocol (MCP). Devuelve solo un objeto JSON válido con toolName y arguments.',
          userPrompt: plannerPrompt,
          signal,
        });

        const parsed = tryParseToolPlanJson(rawPlan, connRes.tools);
        if (parsed) {
          // Ensure schema defaults / prompt fill if planner left prompt empty
          const filledArgs = buildMcpArgsFromPromptStudio({
            tool: parsed.tool,
            prompt: effectiveTask,
            baseArgs: parsed.args,
          });
          selectedPlan = {
            tool: parsed.tool,
            args: Object.keys(parsed.args).length > 0 ? { ...filledArgs, ...parsed.args } : filledArgs,
          };
        }
      } catch {
        // Fallback to deterministic schema mapper below
      }
    }

    if (!selectedPlan) {
      selectedPlan = pickFallbackMcpTool(connRes.tools, effectiveTask);
    }

    onStepUpdate?.({
      id: stepId,
      phase: 'execute',
      title: `Ejecutando @${alias} · ${selectedPlan.tool.name}`,
      status: 'running',
      detail: `${Object.keys(selectedPlan.args).length} parámetro(s)`,
    });

    const t0 = performance.now();
    const callRes = await callMcpTool({
      serverUrl: target,
      ...(server.transport === 'stdio' ? { command: target } : {}),
      transport: connRes.transportUsed || server.transport,
      sessionId: connRes.sessionId,
      authMode: server.transport === 'stdio' ? 'none' : server.authMode || 'none',
      secretEnvVar: server.secretEnvVar || 'NONE',
      toolName: selectedPlan.tool.name,
      argumentsObj: selectedPlan.args,
      ...proxyPayload,
    });
    const execLatency = callRes.latencyMs ?? Math.round(performance.now() - t0);

    executions.push({
      server,
      alias,
      toolName: selectedPlan.tool.name,
      argumentsUsed: selectedPlan.args,
      latencyMs: execLatency,
      callResult: callRes,
      connectResult: connRes,
    });

    if (callRes.ok) {
      onStepUpdate?.({
        id: stepId,
        phase: 'execute',
        title: `@${alias} · ${selectedPlan.tool.name}`,
        status: 'done',
        detail: `${execLatency} ms · ${callRes.assets.length} multimedia`,
      });
      callRes.assets.forEach((asset, idx) => {
        const att = assetToAttachment(asset, alias, selectedPlan!.tool.name, idx);
        if (att) attachments.push(att);
        galleryItems.push(
          assetToGalleryItem(asset, server, selectedPlan!.tool.name, effectiveTask, execLatency, idx),
        );
      });
    } else {
      const callErr = callRes.error || `Error ejecutando ${selectedPlan.tool.name} en @${alias}.`;
      errors.push(callErr);
      onStepUpdate?.({
        id: stepId,
        phase: 'execute',
        title: `Fallo en @${alias}`,
        status: 'error',
        detail: callErr,
      });
    }
  }

  const contextLines: string[] = [];
  if (executions.length > 0) {
    contextLines.push('[RESULTADOS REALES EJECUTADOS POR CONECTORES MCP INVOCADOS CON @]');
    for (const ex of executions) {
      contextLines.push(
        `### Conector @${ex.alias} (${ex.server.name}) · Herramienta: \`${ex.toolName}\` · Latencia: ${ex.latencyMs} ms · Estado: ${ex.callResult.ok ? 'ÉXITO' : 'ERROR'}`,
      );
      contextLines.push(`Argumentos enviados: ${JSON.stringify(ex.argumentsUsed)}`);
      if (ex.callResult.ok) {
        if (ex.callResult.textOutputs.length > 0) {
          contextLines.push(`Salida MCP:\n${ex.callResult.textOutputs.join('\n').slice(0, 6500)}`);
        }
        if (ex.callResult.assets.length > 0) {
          contextLines.push(
            `Recursos multimedia generados (${ex.callResult.assets.length}): ${ex.callResult.assets
              .map((a, idx) => `${a.kind.toUpperCase()} #${idx + 1}${a.sourceUrl ? ` (${a.sourceUrl})` : ''}`)
              .join(', ')} (ya guardados en la Galería / adjuntados en pantalla).`,
          );
        }
      } else if (ex.callResult.error) {
        contextLines.push(`Error devuelto por MCP: ${ex.callResult.error}`);
      }
      contextLines.push('');
    }
  }

  if (resolved.unmatched.length > 0) {
    const availableList = getMcpMentionCandidates(savedServers)
      .map((c) => `@${c.alias} (${c.server.name})`)
      .join(', ');
    contextLines.push(
      `[AVISO DE MENCIONES @ NO ENCONTRADAS]: ${resolved.unmatched.join(', ')}. Servidores MCP registrados actualmente: ${availableList || 'ninguno (regístralos en Estudio → Servidores MCP)'}.`,
    );
  }

  return {
    invoked: resolved.matched.length > 0 || resolved.unmatched.length > 0,
    executions,
    unmatchedMentions: resolved.unmatched,
    contextBlock: contextLines.join('\n'),
    attachments,
    galleryItems,
    errors,
  };
}

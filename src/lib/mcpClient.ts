import { apiFetch } from './activeUserSession';
import type {
  McpServerProfile,
  McpTransportType,
  MediaAuthMode,
  ProxyAuthHeader,
} from '../types/pi';

export interface McpJsonSchemaProperty {
  type?: string | string[];
  description?: string;
  default?: unknown;
  enum?: unknown[];
  minimum?: number;
  maximum?: number;
}

export interface McpToolDefinition {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: {
    type?: string;
    properties?: Record<string, McpJsonSchemaProperty>;
    required?: string[];
  };
}

export interface McpResourceDefinition {
  uri: string;
  name?: string;
  description?: string;
  mimeType?: string;
}

export interface McpServerPreset {
  id: string;
  name: string;
  serverUrl: string;
  transport: McpTransportType;
  authMode: MediaAuthMode;
  secretEnvVar: string;
  category: 'remote' | 'local' | 'custom';
  description: string;
}

export const MCP_SERVER_CATALOG: McpServerPreset[] = [
  {
    id: 'frameo-mcp-official',
    name: 'Frameo AI MCP Oficial (HTTP · OAuth)',
    serverUrl: 'https://mcp.frameo.ai/mcp',
    transport: 'streamable-http',
    authMode: 'bearer',
    secretEnvVar: 'FRAMEO_API_KEY',
    category: 'remote',
    description:
      'Servidor MCP oficial de Frameo AI (gemini mcp add --transport http frameo https://mcp.frameo.ai/mcp). Soporta OAuth 2.1 PKCE o token Bearer.',
  },
  {
    id: 'frameo-mcp',
    name: 'Frameo AI MCP (Puente Directo API Key)',
    serverUrl: 'builtin://frameo',
    transport: 'streamable-http',
    authMode: 'bearer',
    secretEnvVar: 'FRAMEO_API_KEY',
    category: 'remote',
    description:
      'Puente MCP directo contra https://api.frameo.ai/v1 usando tu FRAMEO_API_KEY de Settings > Secrets. Descubre modelos, skills y tools sin quemar valores.',
  },
  {
    id: 'gflow-mcp-http',
    name: 'Google Flow MCP · HTTP (gflow serve /mcp)',
    serverUrl: 'http://127.0.0.1:8000/mcp',
    transport: 'streamable-http',
    authMode: 'bearer',
    secretEnvVar: 'GFLOW_CLI_DAEMON_TOKEN',
    category: 'local',
    description:
      'Servidor MCP de ffroliva/gflow-cli (Veo 3.1, Omni, Imagen y Nano Banana). Conecta a gflow serve local o vía túnel HTTPS usando GFLOW_CLI_DAEMON_TOKEN.',
  },
  {
    id: 'gflow-mcp-stdio',
    name: 'Google Flow MCP · Stdio (gflow mcp run)',
    serverUrl: 'gflow mcp run',
    transport: 'stdio',
    authMode: 'none',
    secretEnvVar: 'NONE',
    category: 'local',
    description:
      'Ejecuta gflow-cli directamente por Stdio (requiere gflow-cli en el servidor y sesión previa con gflow auth login --browser chrome).',
  },
  {
    id: 'gflow-mcp-stdio-uvx',
    name: 'Google Flow MCP · Stdio (uvx gflow-cli)',
    serverUrl: 'uvx gflow-cli mcp run',
    transport: 'stdio',
    authMode: 'none',
    secretEnvVar: 'NONE',
    category: 'local',
    description:
      'Lanza ffroliva/gflow-cli vía uvx sin instalación global (soporta --no-spend para herramientas sin consumo de créditos).',
  },
  {
    id: 'hf-mcp',
    name: 'Hugging Face MCP Oficial',
    serverUrl: 'https://huggingface.co/mcp',
    transport: 'streamable-http',
    authMode: 'bearer',
    secretEnvVar: 'HF_TOKEN',
    category: 'remote',
    description:
      'Conector MCP oficial de Hugging Face para explorar y ejecutar Spaces multimedia e inferencia.',
  },
  {
    id: 'local-mcp-stdio',
    name: 'MCP Local Stdio (npx / Node)',
    serverUrl: 'npx -y @modelcontextprotocol/server-everything',
    transport: 'stdio',
    authMode: 'none',
    secretEnvVar: 'NONE',
    category: 'local',
    description:
      'Ejecuta servidores MCP locales por entrada/salida estándar (npx, uvx, node, python3 o gflow) sin puerto HTTP.',
  },
  {
    id: 'local-mcp-8080',
    name: 'MCP Multimedia Local (Puerto 8080)',
    serverUrl: 'http://127.0.0.1:8080/mcp',
    transport: 'auto',
    authMode: 'none',
    secretEnvVar: 'NONE',
    category: 'local',
    description:
      'Conecta servidores MCP locales (ComfyUI MCP, Blender MCP, FFmpeg MCP o Docker MCP Gateway).',
  },
  {
    id: 'local-mcp-sse',
    name: 'MCP Local SSE (Puerto 3001/sse)',
    serverUrl: 'http://127.0.0.1:3001/sse',
    transport: 'sse',
    authMode: 'none',
    secretEnvVar: 'NONE',
    category: 'local',
    description:
      'Compatible con servidores MCP clásicos que exponen transporte HTTP + SSE (/sse).',
  },
  {
    id: 'custom-mcp',
    name: 'Servidor MCP Remoto Personalizado',
    serverUrl: 'https://tu-servidor-mcp.com/mcp',
    transport: 'auto',
    authMode: 'bearer',
    secretEnvVar: 'WEBSERVICE_API_KEY',
    category: 'custom',
    description:
      'Conecta cualquier plataforma externa (fal, Replicate, Runway, Luma, PixVerse o gateway propio) vía protocolo MCP.',
  },
];

export interface McpConnectResult {
  ok: boolean;
  serverUrl: string;
  transportUsed?: 'streamable-http' | 'sse' | 'stdio';
  sessionId?: string;
  protocolVersion?: string;
  serverInfo?: {
    name?: string;
    version?: string;
  };
  tools: McpToolDefinition[];
  resources: McpResourceDefinition[];
  latencyMs?: number;
  requiresOAuth?: boolean;
  resourceMetadataUrl?: string;
  oauthConnected?: boolean;
  error?: string;
}

export interface McpExtractedAsset {
  kind: 'image' | 'video' | 'gif' | 'audio';
  mimeType: string;
  dataUrl: string;
  sourceUrl?: string;
  name?: string;
}

export interface McpCallResult {
  ok: boolean;
  toolName: string;
  isError?: boolean;
  textOutputs: string[];
  assets: McpExtractedAsset[];
  rawContent?: unknown[];
  latencyMs?: number;
  requiresOAuth?: boolean;
  resourceMetadataUrl?: string;
  error?: string;
}

const ALLOWED_STDIO_EXECUTABLES = new Set([
  'npx',
  'node',
  'uvx',
  'uv',
  'python',
  'python3',
  'deno',
  'bun',
  'docker',
  'gflow',
  'gflow-cli',
]);

export function isGoogleFlowMcpTarget(rawTarget: string, serverName = ''): boolean {
  const target = (rawTarget || '').trim().toLowerCase();
  const label = (serverName || '').trim().toLowerCase();
  if (!target && !label) return false;
  if (/(?:^|\b)(?:gflow|gflow-cli)(?:\b|$)/.test(target)) return true;
  if (/google\s*flow|gflow/.test(label)) return true;
  if (/:8000\/(?:mcp|sse)(?:$|\?)/.test(target)) return true;
  return false;
}

export interface ParsedMcpCliCommand {
  name: string;
  transport: McpTransportType;
  serverUrl: string;
  command?: string;
  authMode: MediaAuthMode;
  secretEnvVar: string;
}

export function parseMcpCliCommand(rawInput: string): ParsedMcpCliCommand | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;
  // Matches: gemini mcp add ..., claude mcp add ..., codex mcp add ..., mcp add ...
  const prefixMatch = /^(?:(?:gemini|claude|codex|cursor|npx)\s+)?mcp\s+add\s+(.+)$/i.exec(
    trimmed,
  );
  if (!prefixMatch) return null;

  const rest = prefixMatch[1].trim();
  const tokens: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < rest.length; i++) {
    const ch = rest[i];
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur) {
        tokens.push(cur);
        cur = '';
      }
    } else {
      cur += ch;
    }
  }
  if (cur) tokens.push(cur);
  if (tokens.length < 2) return null;

  let transport: McpTransportType = 'auto';
  let sawBearerHeader = false;
  const positional: string[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === '--') {
      positional.push(...tokens.slice(i + 1));
      break;
    }
    if (t === '--transport' || t === '-t') {
      const val = (tokens[i + 1] || '').toLowerCase();
      i++;
      if (val === 'http' || val === 'streamable-http' || val === 'streamable_http') {
        transport = 'streamable-http';
      } else if (val === 'sse') {
        transport = 'sse';
      } else if (val === 'stdio') {
        transport = 'stdio';
      }
      continue;
    }
    if (t.startsWith('--transport=')) {
      const val = t.slice('--transport='.length).toLowerCase();
      if (val === 'http' || val === 'streamable-http' || val === 'streamable_http') {
        transport = 'streamable-http';
      } else if (val === 'sse') {
        transport = 'sse';
      } else if (val === 'stdio') {
        transport = 'stdio';
      }
      continue;
    }
    if (t === '--header' || t === '-H') {
      const hdrVal = (tokens[i + 1] || '').toLowerCase();
      if (hdrVal.includes('authorization') || hdrVal.includes('bearer')) {
        sawBearerHeader = true;
      }
      i++;
      continue;
    }
    if (t === '--scope' || t === '-s' || t === '--env' || t === '-e') {
      i++;
      continue;
    }
    if (t.startsWith('-')) {
      continue;
    }
    positional.push(t);
  }

  if (positional.length < 2) return null;
  const name = positional[0];
  const targetTokens = positional.slice(1);
  const targetJoined = targetTokens.join(' ').trim();
  if (!name || !targetJoined) return null;

  if (/^https?:\/\//i.test(targetJoined)) {
    const finalTransport =
      transport === 'auto'
        ? targetJoined.toLowerCase().includes('/sse')
          ? 'sse'
          : 'streamable-http'
        : transport;
    const isFrameo = /(?:^|\.)frameo\.ai$/i.test((() => {
      try {
        return new URL(targetJoined).hostname;
      } catch {
        return '';
      }
    })());
    const isGflow = !isFrameo && isGoogleFlowMcpTarget(targetJoined, name);
    return {
      name,
      transport: finalTransport,
      serverUrl: targetJoined.replace(/\/+$/, ''),
      authMode: isFrameo || isGflow || sawBearerHeader ? 'bearer' : 'none',
      secretEnvVar: isFrameo
        ? 'FRAMEO_API_KEY'
        : isGflow
          ? 'GFLOW_CLI_DAEMON_TOKEN'
          : 'NONE',
    };
  }

  return {
    name,
    transport: 'stdio',
    serverUrl: targetJoined,
    command: targetJoined,
    authMode: 'none',
    secretEnvVar: 'NONE',
  };
}

export function validateMcpInputClient(
  rawInput: string,
  transport: McpTransportType = 'auto',
): {
  valid: boolean;
  message?: string;
  hint?: string;
} {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      valid: false,
      message:
        transport === 'stdio'
          ? 'Ingresa el comando para iniciar el servidor MCP (ej. gflow mcp run, uvx gflow-cli mcp run o npx -y ...).'
          : 'Ingresa la URL del servidor MCP.',
    };
  }

  const parsedCli = parseMcpCliCommand(trimmed);
  if (parsedCli) {
    return {
      valid: true,
      hint: `Comando CLI detectado: "${parsedCli.name}" (${parsedCli.transport}) → ${parsedCli.serverUrl}`,
    };
  }

  if (transport === 'stdio') {
    if (/^https?:\/\//i.test(trimmed)) {
      return {
        valid: false,
        message:
          'Parece una URL web. Cambia el Tipo a SSE o Streamable HTTP, o escribe un comando Stdio (gflow, uvx, npx, node, python3).',
      };
    }
    if (/[;&|`$><\r\n]/.test(trimmed)) {
      return {
        valid: false,
        message: 'No uses operadores de shell (;, |, &, `, $, >) en el comando Stdio.',
      };
    }
    const firstToken = trimmed.split(/\s+/)[0] || '';
    const baseName = firstToken.split(/[\\/]/).pop()?.toLowerCase() || '';
    if (!ALLOWED_STDIO_EXECUTABLES.has(baseName)) {
      return {
        valid: false,
        message: `Ejecutable "${baseName || firstToken}" no permitido. Usa: gflow, gflow-cli, uvx, uv, npx, node, python3, deno, bun o docker.`,
      };
    }
    return {
      valid: true,
      hint: `Comando Stdio válido (${baseName}) listo para probar.`,
    };
  }

  if (/^(npx|node|uvx|uv|python3?|deno|bun|docker|gflow(?:-cli)?)\s+/i.test(trimmed)) {
    return {
      valid: false,
      message: 'Parece un comando local. Cambia el Tipo a Stdio para ejecutarlo.',
    };
  }

  const lowerTrimmed = trimmed.toLowerCase().replace(/\/+$/, '');
  if (
    lowerTrimmed === 'builtin://frameo' ||
    lowerTrimmed === 'frameo://mcp' ||
    lowerTrimmed === '/api/mcp/frameo'
  ) {
    return {
      valid: true,
      hint: 'Puente MCP integrado de Frameo AI (usa FRAMEO_API_KEY desde Settings > Secrets).',
    };
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { valid: false, message: 'La URL MCP debe comenzar con http://, https:// o builtin://frameo.' };
    }
    if (parsed.username || parsed.password) {
      return { valid: false, message: 'No incluyas credenciales en la URL.' };
    }
    return { valid: true };
  } catch {
    return { valid: false, message: 'URL MCP no válida (ej. http://127.0.0.1:8000/mcp, https://servidor.com/mcp o builtin://frameo).' };
  }
}

export function validateMcpUrlClient(rawUrl: string): {
  valid: boolean;
  message?: string;
} {
  return validateMcpInputClient(rawUrl, 'auto');
}

export async function connectMcpServer(params: {
  serverUrl: string;
  command?: string;
  transport: McpTransportType;
  authMode?: MediaAuthMode;
  secretEnvVar?: string;
  proxyEnabled?: boolean;
  proxyUrl?: string;
  customHeaderName?: string;
  customHeaderValue?: string;
  customHeaders?: ProxyAuthHeader[];
}): Promise<McpConnectResult> {
  const res = await apiFetch('/api/mcp/connect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return (await res.json()) as McpConnectResult;
}

export async function callMcpTool(params: {
  serverUrl: string;
  command?: string;
  transport: McpTransportType;
  sessionId?: string;
  toolName: string;
  argumentsObj: Record<string, unknown>;
  authMode?: MediaAuthMode;
  secretEnvVar?: string;
  proxyEnabled?: boolean;
  proxyUrl?: string;
  customHeaderName?: string;
  customHeaderValue?: string;
  customHeaders?: ProxyAuthHeader[];
}): Promise<McpCallResult> {
  const res = await apiFetch('/api/mcp/call', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return (await res.json()) as McpCallResult;
}

export async function startMcpOAuth(params: {
  serverUrl: string;
  resourceMetadataUrl?: string;
  proxyEnabled?: boolean;
  proxyUrl?: string;
  customHeaderName?: string;
  customHeaderValue?: string;
  customHeaders?: ProxyAuthHeader[];
}): Promise<{
  ok: boolean;
  authUrl?: string;
  redirectUri?: string;
  serverUrl?: string;
  scopes?: string[];
  error?: string;
}> {
  const res = await apiFetch('/api/mcp/oauth/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...params,
      appOrigin: window.location.origin,
    }),
  });
  return (await res.json()) as {
    ok: boolean;
    authUrl?: string;
    redirectUri?: string;
    serverUrl?: string;
    scopes?: string[];
    error?: string;
  };
}

export async function getMcpOAuthStatus(serverUrl: string): Promise<{
  ok: boolean;
  connected: boolean;
  expiresAt?: number;
}> {
  const res = await apiFetch(
    `/api/mcp/oauth/status?serverUrl=${encodeURIComponent(serverUrl)}`,
  );
  return (await res.json()) as {
    ok: boolean;
    connected: boolean;
    expiresAt?: number;
  };
}

export async function logoutMcpOAuth(serverUrl: string): Promise<void> {
  await apiFetch('/api/mcp/oauth/logout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ serverUrl }),
  });
}

export function createMcpServerProfile(input: {
  name: string;
  serverUrl: string;
  command?: string;
  transport: McpTransportType;
  authMode?: MediaAuthMode;
  secretEnvVar?: string;
  useCorporateProxy?: boolean;
  validatedAt?: number;
  lastServerInfo?: string;
  lastToolsCount?: number;
  lastStatus?: 'active' | 'inactive';
  lastCheckedAt?: number;
  lastLatencyMs?: number;
  lastError?: string;
  lastTools?: Array<{ name: string; description?: string; paramCount?: number }>;
}): McpServerProfile {
  const cleanTarget =
    input.transport === 'stdio'
      ? (input.command || input.serverUrl).trim()
      : input.serverUrl.trim().replace(/\/+$/, '');
  return {
    id: `mcp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: input.name.trim() || 'Servidor MCP',
    serverUrl: cleanTarget,
    ...(input.transport === 'stdio' ? { command: cleanTarget } : {}),
    transport: input.transport,
    authMode: input.authMode || 'none',
    secretEnvVar: input.secretEnvVar || 'NONE',
    useCorporateProxy: input.transport === 'stdio' ? false : Boolean(input.useCorporateProxy),
    validatedAt: input.validatedAt,
    lastServerInfo: input.lastServerInfo,
    lastToolsCount: input.lastToolsCount,
    lastStatus: input.lastStatus,
    lastCheckedAt: input.lastCheckedAt,
    lastLatencyMs: input.lastLatencyMs,
    lastError: input.lastError,
    lastTools: input.lastTools,
    createdAt: Date.now(),
  };
}

export function buildDefaultArgsFromToolSchema(
  tool: McpToolDefinition | null | undefined,
): Record<string, unknown> {
  if (!tool?.inputSchema?.properties) return {};
  const defaults: Record<string, unknown> = {};
  for (const [key, prop] of Object.entries(tool.inputSchema.properties)) {
    if (prop.default !== undefined) {
      defaults[key] = prop.default;
      continue;
    }
    if (Array.isArray(prop.enum) && prop.enum.length > 0) {
      defaults[key] = prop.enum[0];
      continue;
    }
    const isRequired = Boolean(tool.inputSchema?.required?.includes(key));
    if (Array.isArray(prop.type) && prop.type.includes('null') && !isRequired) {
      defaults[key] = null;
      continue;
    }
    const primaryType = Array.isArray(prop.type) ? prop.type[0] : prop.type;
    if (primaryType === 'boolean') defaults[key] = false;
    else if (primaryType === 'number' || primaryType === 'integer') {
      defaults[key] = prop.minimum ?? 1;
    } else if (primaryType === 'array') defaults[key] = [];
    else if (primaryType === 'object') defaults[key] = {};
    else defaults[key] = '';
  }
  return defaults;
}

const mcpSpanishCache = new Map<string, string>();

export function getCachedSpanishText(original?: string): string {
  if (!original) return '';
  return mcpSpanishCache.get(original) || original;
}

export async function translateMcpTextsToSpanish(
  texts: Array<string | undefined | null>,
): Promise<Record<string, string>> {
  const uniqueMissing: string[] = [];
  const result: Record<string, string> = {};

  for (const raw of texts) {
    const clean = typeof raw === 'string' ? raw.trim() : '';
    if (!clean) continue;
    const cached = mcpSpanishCache.get(clean);
    if (cached) {
      result[clean] = cached;
      continue;
    }
    if (!uniqueMissing.includes(clean)) {
      uniqueMissing.push(clean);
    }
  }

  if (uniqueMissing.length === 0) {
    return result;
  }

  try {
    const batch = uniqueMissing.slice(0, 25);
    const res = await apiFetch('/api/mcp/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ texts: batch }),
    });
    if (!res.ok) {
      return result;
    }
    const data = (await res.json()) as {
      ok?: boolean;
      translations?: string[];
    };
    if (Array.isArray(data.translations)) {
      batch.forEach((orig, idx) => {
        const translated = data.translations?.[idx];
        if (typeof translated === 'string' && translated.trim()) {
          mcpSpanishCache.set(orig, translated);
          result[orig] = translated;
        }
      });
    }
  } catch {
    // Graceful offline / fallback: keep originals
  }

  return result;
}

export function formatMcpResponseOutputs(outputs: string[]): {
  formattedText: string;
  isJson: boolean;
  fileExtension: 'json' | 'txt';
} {
  const nonEmpty = outputs.map((s) => s.trim()).filter(Boolean);
  if (nonEmpty.length === 0) {
    return { formattedText: '', isJson: false, fileExtension: 'txt' };
  }

  if (nonEmpty.length === 1) {
    try {
      const parsed = JSON.parse(nonEmpty[0]) as unknown;
      return {
        formattedText: JSON.stringify(parsed, null, 2),
        isJson: true,
        fileExtension: 'json',
      };
    } catch {
      return {
        formattedText: nonEmpty[0],
        isJson: false,
        fileExtension: 'txt',
      };
    }
  }

  const parsedBlocks: unknown[] = [];
  let allJson = true;
  for (const block of nonEmpty) {
    try {
      parsedBlocks.push(JSON.parse(block));
    } catch {
      allJson = false;
      break;
    }
  }

  if (allJson) {
    return {
      formattedText: JSON.stringify(parsedBlocks, null, 2),
      isJson: true,
      fileExtension: 'json',
    };
  }

  return {
    formattedText: nonEmpty.join('\n\n'),
    isJson: false,
    fileExtension: 'txt',
  };
}

export type McpEndpointMediaKind =
  | 'image'
  | 'video'
  | 'sticker'
  | 'gif'
  | 'audio'
  | 'search'
  | 'utility';

export interface McpDiscoveredModelInfo {
  id: string;
  name?: string;
  kind?: 'image' | 'video' | 'audio' | 'all';
  description?: string;
  resolutions?: string[];
  durations?: number[];
  aspectRatios?: string[];
  supportsAudio?: boolean;
}

export interface McpGraphicalEndpointMeta {
  tool: McpToolDefinition;
  kind: McpEndpointMediaKind;
  isMediaGenerator: boolean;
  displayTitle: string;
  badgeLabel: string;
  summary: string;
  supportsPrompt: boolean;
  supportsNegativePrompt: boolean;
  supportsAspectRatio: boolean;
  aspectRatioOptions: string[];
  supportsDuration: boolean;
  supportsReferenceImage: boolean;
  supportsModel: boolean;
  modelOptions: string[];
  defaultModel?: string;
  supportsResolution: boolean;
  resolutionOptions: string[];
  defaultResolution?: string;
  supportsAudioToggle: boolean;
  promptFieldKey?: string;
  negativePromptFieldKey?: string;
  aspectRatioFieldKey?: string;
  widthFieldKey?: string;
  heightFieldKey?: string;
  durationFieldKey?: string;
  referenceImageFieldKey?: string;
  modelFieldKey?: string;
  resolutionFieldKey?: string;
  audioFieldKey?: string;
  paramCount: number;
}

const FRIENDLY_MCP_TOOL_TITLES: Array<[RegExp, string]> = [
  [/^(?:t2v|text[_-]?to[_-]?video|generate[_-]?video|create[_-]?video|make[_-]?video)$/i, 'Texto a Video'],
  [/^(?:i2v|img2vid|image[_-]?to[_-]?video)$/i, 'Imagen a Video'],
  [/^(?:t2i|text[_-]?to[_-]?image|generate[_-]?image|create[_-]?image|make[_-]?image|draw|paint)$/i, 'Texto a Imagen'],
  [/^(?:i2i|img2img|image[_-]?to[_-]?image|edit[_-]?image)$/i, 'Editar / Transformar Imagen'],
  [/whoami/i, 'Estado de Cuenta / Sesión'],
  [/space[_-]?search|search[_-]?spaces/i, 'Buscar Spaces Multimedia'],
  [/model[_-]?search|list[_-]?models|get[_-]?models/i, 'Explorar Modelos'],
  [/sticker/i, 'Generar Sticker'],
  [/\bgif\b/i, 'Generar GIF Animado'],
];

function formatMcpFriendlyName(tool: McpToolDefinition): string {
  if (tool.title?.trim()) return tool.title.trim();
  const clean = tool.name.trim();
  for (const [pattern, label] of FRIENDLY_MCP_TOOL_TITLES) {
    if (pattern.test(clean)) return label;
  }
  return clean
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function classifyMcpToolEndpoint(tool: McpToolDefinition): McpGraphicalEndpointMeta {
  const props = tool.inputSchema?.properties || {};
  const entries = Object.entries(props);
  const haystack = `${tool.name} ${tool.title || ''} ${tool.description || ''}`.toLowerCase();

  let promptFieldKey: string | undefined;
  let negativePromptFieldKey: string | undefined;
  let aspectRatioFieldKey: string | undefined;
  let widthFieldKey: string | undefined;
  let heightFieldKey: string | undefined;
  let durationFieldKey: string | undefined;
  let referenceImageFieldKey: string | undefined;
  let modelFieldKey: string | undefined;
  let resolutionFieldKey: string | undefined;
  let audioFieldKey: string | undefined;

  for (const [key, prop] of entries) {
    const k = `${key} ${prop.description || ''}`.toLowerCase();
    const pType = Array.isArray(prop.type) ? prop.type[0] : prop.type || 'string';

    if (!negativePromptFieldKey && /negative|avoid|exclude|neg_prompt/i.test(key)) {
      negativePromptFieldKey = key;
      continue;
    }
    if (
      !modelFieldKey &&
      (pType === 'string' || !prop.type) &&
      /^(?:model|model_id|model_name|engine|checkpoint|model_slug|generator)$/i.test(key)
    ) {
      modelFieldKey = key;
      continue;
    }
    if (
      !resolutionFieldKey &&
      (pType === 'string' || !prop.type) &&
      /^(?:resolution|res|quality|output_quality)$/i.test(key)
    ) {
      resolutionFieldKey = key;
      continue;
    }
    if (
      !audioFieldKey &&
      pType === 'boolean' &&
      /^(?:generate_audio|with_audio|audio|enable_audio|include_audio)$/i.test(key)
    ) {
      audioFieldKey = key;
      continue;
    }
    if (
      !promptFieldKey &&
      (pType === 'string' || !prop.type) &&
      /^(?:prompt|text|query|description|input|instruction|script|caption|message|topic|subject|scene)$/i.test(
        key,
      )
    ) {
      promptFieldKey = key;
      continue;
    }
    if (
      !promptFieldKey &&
      (pType === 'string' || !prop.type) &&
      /(?:prompt|text_input|search_query|user_prompt)/i.test(key)
    ) {
      promptFieldKey = key;
      continue;
    }
    if (!aspectRatioFieldKey && /(?:aspect_ratio|aspect|ratio|\bsize\b|dimensions)/i.test(key)) {
      aspectRatioFieldKey = key;
      continue;
    }
    if (!widthFieldKey && /^width$/i.test(key)) {
      widthFieldKey = key;
      continue;
    }
    if (!heightFieldKey && /^height$/i.test(key)) {
      heightFieldKey = key;
      continue;
    }
    if (!durationFieldKey && /(?:duration|seconds|secs|length|clip_len)/i.test(key)) {
      durationFieldKey = key;
      continue;
    }
    if (
      !referenceImageFieldKey &&
      /(?:image_url|input_image|init_image|start_image|reference_image|source_image|^image$|^img$)/i.test(
        key,
      )
    ) {
      referenceImageFieldKey = key;
      continue;
    }
    void k;
  }

  // Fallback prompt field: first required string parameter without enum
  if (!promptFieldKey) {
    const required = tool.inputSchema?.required || [];
    const fallbackReq = entries.find(([key, prop]) => {
      const pType = Array.isArray(prop.type) ? prop.type[0] : prop.type || 'string';
      return (
        key !== modelFieldKey &&
        key !== resolutionFieldKey &&
        required.includes(key) &&
        pType === 'string' &&
        !Array.isArray(prop.enum)
      );
    });
    if (fallbackReq) {
      promptFieldKey = fallbackReq[0];
    } else {
      const firstStr = entries.find(([key, prop]) => {
        const pType = Array.isArray(prop.type) ? prop.type[0] : prop.type || 'string';
        return (
          key !== modelFieldKey &&
          key !== resolutionFieldKey &&
          pType === 'string' &&
          !Array.isArray(prop.enum)
        );
      });
      if (firstStr) promptFieldKey = firstStr[0];
    }
  }

  let kind: McpEndpointMediaKind = 'utility';
  if (/sticker|die.?cut|cutout/i.test(haystack)) {
    kind = 'sticker';
  } else if (/\bgif\b|animated.?gif/i.test(haystack)) {
    kind = 'gif';
  } else if (
    /(?:video|veo|sora|kling|runway|luma|wan|animate|movie|clip|t2v|i2v|mp4)/i.test(haystack)
  ) {
    kind = 'video';
  } else if (
    /(?:audio|speech|tts|music|voice|sound|song|narration)/i.test(haystack) &&
    !/generate_audio|supports_audio/.test(haystack)
  ) {
    kind = 'audio';
  } else if (
    /(?:image|img|photo|flux|imagen|nano.?banana|draw|paint|render|picture|sdxl|dalle|t2i|i2i|art|portrait|illustration)/i.test(
      haystack,
    )
  ) {
    kind = 'image';
  } else if (/(?:search|find|list|whoami|info|status|health|auth|get_|fetch|lookup)/i.test(haystack)) {
    kind = 'search';
  } else if (promptFieldKey) {
    kind = 'image';
  }

  const badgeMap: Record<McpEndpointMediaKind, string> = {
    image: 'Imagen',
    video: 'Video',
    sticker: 'Sticker',
    gif: 'GIF',
    audio: 'Audio',
    search: 'Consulta',
    utility: 'Endpoint',
  };

  let aspectRatioOptions = ['1:1', '16:9', '9:16', '4:3', '3:4'];
  if (aspectRatioFieldKey && Array.isArray(props[aspectRatioFieldKey]?.enum)) {
    const enums = (props[aspectRatioFieldKey]?.enum || []).map((v) => String(v));
    if (enums.length > 0) aspectRatioOptions = enums;
  }

  const modelProp = modelFieldKey ? props[modelFieldKey] : undefined;
  const modelOptions = Array.isArray(modelProp?.enum)
    ? Array.from(new Set(modelProp.enum.map((v) => String(v).trim()).filter(Boolean)))
    : [];
  const defaultModel =
    modelProp?.default !== undefined && String(modelProp.default).trim()
      ? String(modelProp.default).trim()
      : modelOptions[0];

  const resProp = resolutionFieldKey ? props[resolutionFieldKey] : undefined;
  const resolutionOptions = Array.isArray(resProp?.enum)
    ? Array.from(new Set(resProp.enum.map((v) => String(v).trim()).filter(Boolean)))
    : [];
  const defaultResolution =
    resProp?.default !== undefined && String(resProp.default).trim()
      ? String(resProp.default).trim()
      : resolutionOptions[0];

  const isMediaGenerator =
    kind === 'image' || kind === 'video' || kind === 'sticker' || kind === 'gif' || kind === 'audio';

  return {
    tool,
    kind,
    isMediaGenerator,
    displayTitle: formatMcpFriendlyName(tool),
    badgeLabel: badgeMap[kind],
    summary: tool.description?.trim() || '',
    supportsPrompt: Boolean(promptFieldKey),
    supportsNegativePrompt: Boolean(negativePromptFieldKey),
    supportsAspectRatio: Boolean(aspectRatioFieldKey || (widthFieldKey && heightFieldKey)),
    aspectRatioOptions,
    supportsDuration: Boolean(durationFieldKey),
    supportsReferenceImage: Boolean(referenceImageFieldKey),
    supportsModel: Boolean(modelFieldKey),
    modelOptions,
    defaultModel,
    supportsResolution: Boolean(resolutionFieldKey),
    resolutionOptions,
    defaultResolution,
    supportsAudioToggle: Boolean(audioFieldKey),
    promptFieldKey,
    negativePromptFieldKey,
    aspectRatioFieldKey,
    widthFieldKey,
    heightFieldKey,
    durationFieldKey,
    referenceImageFieldKey,
    modelFieldKey,
    resolutionFieldKey,
    audioFieldKey,
    paramCount: entries.length,
  };
}

export function extractMcpDiscoveredModels(
  outputs: string[],
  serverUrl = '',
  serverName = '',
): McpDiscoveredModelInfo[] {
  const discovered: McpDiscoveredModelInfo[] = [];
  const seen = new Set<string>();

  const pushModel = (raw: unknown) => {
    if (typeof raw === 'string') {
      const id = raw.trim();
      if (!id || seen.has(id)) return;
      seen.add(id);
      const lower = id.toLowerCase();
      const kind: McpDiscoveredModelInfo['kind'] =
        /(?:veo|sora|kling|runway|luma|wan|video|t2v|i2v|movie)/i.test(lower)
          ? 'video'
          : /(?:audio|tts|music|speech)/i.test(lower)
            ? 'audio'
            : /(?:imagen|flux|nano|dall|sdxl|image|photo)/i.test(lower)
              ? 'image'
              : 'all';
      discovered.push({ id, name: id, kind });
      return;
    }

    if (!raw || typeof raw !== 'object') return;
    const obj = raw as Record<string, unknown>;
    const id = String(obj.id || obj.model || obj.slug || obj.name || '').trim();
    if (!id || seen.has(id)) return;
    seen.add(id);

    const rawType = String(obj.type || obj.kind || obj.modality || obj.output_type || '').toLowerCase();
    const idLower = id.toLowerCase();
    let kind: McpDiscoveredModelInfo['kind'] = 'all';
    if (/video|t2v|i2v/.test(rawType) || /(?:veo|sora|kling|runway|luma|wan|video)/i.test(idLower)) {
      kind = 'video';
    } else if (/audio|speech|music/.test(rawType)) {
      kind = 'audio';
    } else if (/image|t2i|i2i/.test(rawType) || /(?:imagen|flux|nano|dall|sdxl|image)/i.test(idLower)) {
      kind = 'image';
    }

    const resolutions = Array.isArray(obj.resolutions)
      ? obj.resolutions.map((v) => String(v).trim()).filter(Boolean)
      : undefined;
    const aspectRatios = Array.isArray(obj.aspect_ratios)
      ? obj.aspect_ratios.map((v) => String(v).trim()).filter(Boolean)
      : undefined;
    const durations = Array.isArray(obj.durations)
      ? obj.durations.map((v) => Number(v)).filter((n) => Number.isFinite(n) && n > 0)
      : undefined;

    discovered.push({
      id,
      name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : id,
      kind,
      description: typeof obj.description === 'string' ? obj.description : undefined,
      resolutions: resolutions && resolutions.length > 0 ? resolutions : undefined,
      aspectRatios: aspectRatios && aspectRatios.length > 0 ? aspectRatios : undefined,
      durations: durations && durations.length > 0 ? durations : undefined,
      supportsAudio: typeof obj.supports_audio === 'boolean' ? obj.supports_audio : undefined,
    });
  };

  for (const text of outputs) {
    const clean = text.trim();
    if (!clean) continue;
    try {
      const parsed = JSON.parse(clean) as unknown;
      if (Array.isArray(parsed)) {
        parsed.forEach(pushModel);
      } else if (parsed && typeof parsed === 'object') {
        const record = parsed as Record<string, unknown>;
        if (Array.isArray(record.models)) record.models.forEach(pushModel);
        if (Array.isArray(record.data)) record.data.forEach(pushModel);
        if (Array.isArray(record.items)) record.items.forEach(pushModel);
      }
    } catch {
      // Non-JSON text output
    }
  }

  if (discovered.length === 0 && isGoogleFlowMcpTarget(serverUrl, serverName)) {
    return [
      { id: 'veo-3.1-fast', name: 'Veo 3.1 Fast (Video)', kind: 'video' },
      { id: 'veo-3.1-quality', name: 'Veo 3.1 Quality (Video)', kind: 'video' },
      { id: 'imagen-4', name: 'Imagen 4 (Imagen)', kind: 'image' },
      { id: 'nano-banana-pro', name: 'Nano Banana Pro (Imagen)', kind: 'image' },
    ];
  }

  return discovered;
}

export function sortMcpToolsForStudio(tools: McpToolDefinition[]): McpGraphicalEndpointMeta[] {
  const rank: Record<McpEndpointMediaKind, number> = {
    image: 0,
    video: 1,
    sticker: 2,
    gif: 3,
    audio: 4,
    search: 5,
    utility: 6,
  };
  return tools
    .map(classifyMcpToolEndpoint)
    .sort((a, b) => {
      const diff = rank[a.kind] - rank[b.kind];
      if (diff !== 0) return diff;
      return a.displayTitle.localeCompare(b.displayTitle);
    });
}

function ratioToDimensions(ratio: string): { width: number; height: number } {
  switch (ratio) {
    case '16:9':
      return { width: 1344, height: 768 };
    case '9:16':
      return { width: 768, height: 1344 };
    case '4:3':
      return { width: 1152, height: 896 };
    case '3:4':
      return { width: 896, height: 1152 };
    default:
      return { width: 1024, height: 1024 };
  }
}

export function buildMcpArgsFromPromptStudio(params: {
  tool: McpToolDefinition;
  prompt: string;
  negativePrompt?: string;
  aspectRatio?: string;
  durationSec?: number;
  referenceImageUrl?: string;
  model?: string;
  resolution?: string;
  generateAudio?: boolean;
  baseArgs?: Record<string, unknown>;
}): Record<string, unknown> {
  const {
    tool,
    prompt,
    negativePrompt,
    aspectRatio,
    durationSec,
    referenceImageUrl,
    model,
    resolution,
    generateAudio,
    baseArgs,
  } = params;
  const meta = classifyMcpToolEndpoint(tool);
  const props = tool.inputSchema?.properties || {};
  const defaults = buildDefaultArgsFromToolSchema(tool);
  const merged: Record<string, unknown> = { ...defaults, ...(baseArgs || {}) };

  const cleanPrompt = prompt.trim();
  if (meta.promptFieldKey && cleanPrompt) {
    merged[meta.promptFieldKey] = cleanPrompt;
  }

  if (meta.modelFieldKey) {
    const cleanModel = (model || '').trim();
    if (cleanModel) {
      merged[meta.modelFieldKey] = cleanModel;
    } else if (!merged[meta.modelFieldKey] && meta.defaultModel) {
      merged[meta.modelFieldKey] = meta.defaultModel;
    }
  }

  if (meta.resolutionFieldKey) {
    const cleanRes = (resolution || '').trim();
    if (cleanRes) {
      merged[meta.resolutionFieldKey] = cleanRes;
    } else if (!merged[meta.resolutionFieldKey] && meta.defaultResolution) {
      merged[meta.resolutionFieldKey] = meta.defaultResolution;
    }
  }

  if (meta.audioFieldKey && typeof generateAudio === 'boolean') {
    merged[meta.audioFieldKey] = generateAudio;
  }

  if (meta.negativePromptFieldKey && negativePrompt?.trim()) {
    merged[meta.negativePromptFieldKey] = negativePrompt.trim();
  }

  if (aspectRatio && aspectRatio !== 'auto') {
    const dims = ratioToDimensions(aspectRatio);
    if (meta.aspectRatioFieldKey) {
      const prop = props[meta.aspectRatioFieldKey];
      const expectsPixelSize =
        /size|dimension/i.test(meta.aspectRatioFieldKey) ||
        (Array.isArray(prop?.enum) && prop.enum.some((v) => /^\d+x\d+$/i.test(String(v))));
      if (expectsPixelSize) {
        const targetStr = `${dims.width}x${dims.height}`;
        if (Array.isArray(prop?.enum) && prop.enum.length > 0) {
          const enumStrs = prop.enum.map(String);
          merged[meta.aspectRatioFieldKey] = enumStrs.includes(targetStr)
            ? targetStr
            : aspectRatio === '16:9'
              ? enumStrs.find((s) => {
                  const [w, h] = s.split('x').map(Number);
                  return w > h;
                }) || enumStrs[0]
              : aspectRatio === '9:16'
                ? enumStrs.find((s) => {
                    const [w, h] = s.split('x').map(Number);
                    return h > w;
                  }) || enumStrs[0]
                : enumStrs[0];
        } else {
          merged[meta.aspectRatioFieldKey] = targetStr;
        }
      } else if (Array.isArray(prop?.enum) && prop.enum.length > 0) {
        const enumStrs = prop.enum.map(String);
        merged[meta.aspectRatioFieldKey] = enumStrs.includes(aspectRatio)
          ? aspectRatio
          : enumStrs[0];
      } else {
        merged[meta.aspectRatioFieldKey] = aspectRatio;
      }
    }
    if (meta.widthFieldKey) merged[meta.widthFieldKey] = dims.width;
    if (meta.heightFieldKey) merged[meta.heightFieldKey] = dims.height;
  }

  if (meta.durationFieldKey && typeof durationSec === 'number' && Number.isFinite(durationSec)) {
    const prop = props[meta.durationFieldKey];
    let val = durationSec;
    if (typeof prop?.minimum === 'number') val = Math.max(prop.minimum, val);
    if (typeof prop?.maximum === 'number') val = Math.min(prop.maximum, val);
    merged[meta.durationFieldKey] = val;
  }

  if (meta.referenceImageFieldKey && referenceImageUrl?.trim()) {
    merged[meta.referenceImageFieldKey] = referenceImageUrl.trim();
  }

  // Ensure any required enum/scalar parameter has a non-empty fallback value
  const requiredSet = new Set(tool.inputSchema?.required || []);
  for (const reqKey of requiredSet) {
    const cur = merged[reqKey];
    if (cur === undefined || cur === null || cur === '') {
      const p = props[reqKey];
      if (p?.default !== undefined) {
        merged[reqKey] = p.default;
      } else if (Array.isArray(p?.enum) && p.enum.length > 0) {
        merged[reqKey] = p.enum[0];
      }
    }
  }

  // Omit blank optional values that are not required
  const cleaned: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(merged)) {
    if ((v === '' || v === null) && !requiredSet.has(k)) continue;
    cleaned[k] = v;
  }
  return cleaned;
}

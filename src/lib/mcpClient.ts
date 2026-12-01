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
      'Ejecuta servidores MCP locales por entrada/salida estándar (npx, uvx, node o python3) sin puerto HTTP.',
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
]);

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
          ? 'Ingresa el comando para iniciar el servidor MCP (ej. npx -y @modelcontextprotocol/server-everything).'
          : 'Ingresa la URL del servidor MCP.',
    };
  }

  if (transport === 'stdio') {
    if (/^https?:\/\//i.test(trimmed)) {
      return {
        valid: false,
        message:
          'Parece una URL web. Cambia el Tipo a SSE o Streamable HTTP, o escribe un comando Stdio (npx, node, uvx, python3).',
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
        message: `Ejecutable "${baseName || firstToken}" no permitido. Usa: npx, node, uvx, uv, python3, deno, bun o docker.`,
      };
    }
    return {
      valid: true,
      hint: `Comando Stdio válido (${baseName}) listo para probar.`,
    };
  }

  if (/^(npx|node|uvx|uv|python3?|deno|bun|docker)\s+/i.test(trimmed)) {
    return {
      valid: false,
      message: 'Parece un comando local. Cambia el Tipo a Stdio para ejecutarlo.',
    };
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { valid: false, message: 'La URL MCP debe comenzar con http:// o https://.' };
    }
    if (parsed.username || parsed.password) {
      return { valid: false, message: 'No incluyas credenciales en la URL.' };
    }
    return { valid: true };
  } catch {
    return { valid: false, message: 'URL MCP no válida (ej. https://servidor.com/mcp).' };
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
  const res = await fetch('/api/mcp/connect', {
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
  const res = await fetch('/api/mcp/call', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return (await res.json()) as McpCallResult;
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

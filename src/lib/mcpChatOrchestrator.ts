import {
  MCP_SERVER_CATALOG,
  buildMcpArgsFromPromptStudio,
  callMcpTool,
  classifyMcpToolEndpoint,
  connectMcpServer,
  readMcpResource,
  type McpCallResult,
  type McpConnectResult,
  type McpExtractedAsset,
  type McpJsonSchemaProperty,
  type McpResourceReadResult,
  type McpToolDefinition,
} from './mcpClient';
import {
  detectMcpWorkflowIntent,
  resolveMcpBrand,
  type McpBrandProfile,
} from './mcpBrandRegistry';
import {
  clearCachedMcpSessionForServer,
  getCachedMcpConnection,
  getCachedMcpContextIds,
  mergeCachedMcpContextIds,
  setCachedMcpConnection,
  setCachedMcpSessionId,
} from './mcpSessionStore';
import { runSingleModelCompletion } from './webAgentEngine';
import type {
  AgentRole,
  ChatAttachment,
  GeneratedMediaItem,
  McpServerProfile,
  PiControlConfig,
  WebAgentLogStep,
} from '../types/pi';

const MCP_MANIFEST_CACHE_TTL_MS = 30 * 60_000;
const MCP_CONTEXT_CACHE_TTL_MS = 60 * 60_000;

interface CachedMcpConnectEntry {
  cachedAt: number;
  result: McpConnectResult;
}

interface CachedMcpContextEntry {
  cachedAt: number;
  contextIds: Record<string, unknown>;
}

const mcpManifestCache = new Map<string, CachedMcpConnectEntry>();
const mcpContextCache = new Map<string, CachedMcpContextEntry>();

function buildMcpCacheKey(server: McpServerProfile): string {
  const target = (server.command || server.serverUrl).trim().toLowerCase();
  return `${server.transport}|${target}|${server.authMode || 'none'}|${server.secretEnvVar || 'NONE'}`;
}

export function invalidateMcpOrchestratorCache(server?: McpServerProfile): void {
  if (!server) {
    mcpManifestCache.clear();
    mcpContextCache.clear();
    return;
  }
  const key = buildMcpCacheKey(server);
  mcpManifestCache.delete(key);
  mcpContextCache.delete(key);
  clearCachedMcpSessionForServer(server.id);
}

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

function normalizeToken(value: string): string {
  return stripDiacritics(value).toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isMantoOrFrameoServer(
  srv: Pick<McpServerProfile, 'name' | 'serverUrl' | 'command' | 'lastServerInfo'>,
): boolean {
  const hay = `${srv.name || ''} ${srv.serverUrl || ''} ${srv.command || ''} ${srv.lastServerInfo || ''}`.toLowerCase();
  return hay.includes('manto') || hay.includes('frameo');
}

export function buildMcpMentionAlias(
  srv: Pick<McpServerProfile, 'name' | 'serverUrl' | 'command' | 'lastServerInfo'>,
): string {
  const infoLower = stripDiacritics((srv.lastServerInfo || '').trim()).toLowerCase();
  const rawName = stripDiacritics((srv.name || '').trim());

  // Manto (formerly Frameo): prefer @Manto when serverInfo identifies Manto or user named it Manto
  if (infoLower === 'manto' || /\bmanto\b/.test(infoLower) || /\bmanto\b/i.test(rawName)) {
    return 'Manto';
  }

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

export interface McpMentionCandidate {
  server: McpServerProfile;
  alias: string;
  normalizedAlias: string;
  altNormalizedAliases: string[];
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

    const altSet = new Set<string>([normalizeToken(alias)]);
    if (server.lastServerInfo) {
      const infoTok = normalizeToken(server.lastServerInfo);
      if (infoTok.length >= 2) altSet.add(infoTok);
    }
    if (isMantoOrFrameoServer(server)) {
      altSet.add('manto');
      altSet.add('frameo');
    }

    return {
      server,
      alias,
      normalizedAlias: normalizeToken(alias),
      altNormalizedAliases: Array.from(altSet),
    };
  });

  const cleanQuery = normalizeToken(query);
  if (!cleanQuery) return all;

  return all.filter((item) => {
    const normName = normalizeToken(item.server.name);
    const normTarget = normalizeToken(item.server.command || item.server.serverUrl);
    const normInfo = normalizeToken(item.server.lastServerInfo || '');
    return (
      item.normalizedAlias.includes(cleanQuery) ||
      item.altNormalizedAliases.some((a) => a.includes(cleanQuery)) ||
      normName.includes(cleanQuery) ||
      normTarget.includes(cleanQuery) ||
      normInfo.includes(cleanQuery)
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

    // 1. Exact alias (including Manto <-> Frameo dual alias) or exact normalized name
    let found =
      candidates.find(
        (c) => c.normalizedAlias === norm || c.altNormalizedAliases.includes(norm),
      ) ||
      candidates.find((c) => normalizeToken(c.server.name) === norm);

    // 2. Prefix match on alias, alt aliases, or words inside server name
    if (!found) {
      found =
        candidates.find(
          (c) =>
            c.normalizedAlias.startsWith(norm) ||
            norm.startsWith(c.normalizedAlias) ||
            c.altNormalizedAliases.some((a) => a.startsWith(norm) || norm.startsWith(a)),
        ) ||
        candidates.find((c) =>
          stripDiacritics(`${c.server.name} ${c.server.lastServerInfo || ''}`)
            .toLowerCase()
            .split(/[\s·\-_/(),:[\]]+/)
            .some((w) => {
              const nw = normalizeToken(w);
              return nw.length >= 3 && (nw === norm || nw.startsWith(norm) || norm.startsWith(nw));
            }),
        );
    }

    // 3. Substring match against server name, lastServerInfo, or URL/command
    if (!found && norm.length >= 3) {
      found = candidates.find((c) => {
        const hay = `${normalizeToken(c.server.name)} ${normalizeToken(c.server.lastServerInfo || '')} ${normalizeToken(c.server.serverUrl)} ${normalizeToken(c.server.command || '')}`;
        return hay.includes(norm);
      });
    }

    if (found) {
      rawMatchedTokens.push(`@${rawToken}`);
      if (!matchedIds.has(found.server.id)) {
        matchedIds.add(found.server.id);
        matched.push({
          server: found.server,
          alias: norm === 'manto' ? 'Manto' : found.alias,
          rawMention: `@${rawToken}`,
        });
      }
    } else {
      const looksCatalog =
        norm === 'manto' ||
        norm === 'frameo' ||
        MCP_SERVER_CATALOG.some((cat) =>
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

export interface AutoMcpResolution extends ResolvedMcpMentions {
  autoSelected: boolean;
  reason?: string;
}

const MCP_BRAND_KEYWORDS: Array<{ tokens: string[]; matchServer: RegExp }> = [
  { tokens: ['manto', 'frameo'], matchServer: /manto|frameo/i },
  { tokens: ['google flow', 'gflow', 'veo'], matchServer: /flow|gflow|veo/i },
  { tokens: ['hugging face', 'huggingface', 'hf'], matchServer: /hugging|hf/i },
  { tokens: ['comfyui', 'comfy'], matchServer: /comfy/i },
  { tokens: ['runway'], matchServer: /runway/i },
  { tokens: ['luma'], matchServer: /luma/i },
  { tokens: ['kling'], matchServer: /kling/i },
  { tokens: ['fal'], matchServer: /\bfal\b/i },
  { tokens: ['replicate'], matchServer: /replicate/i },
  { tokens: ['suno'], matchServer: /suno/i },
  { tokens: ['elevenlabs'], matchServer: /elevenlabs/i },
];

/**
 * Resolves connected MCP servers either from explicit `@mention`s OR automatically
 * when the user references an MCP brand (Manto, Google Flow, ComfyUI, etc.) or asks
 * directly to generate/create/render multimedia content (image, video, reel, story,
 * microdrama, gif, sticker, audio).
 */
export function resolveAutoMcpTargets(
  text: string,
  savedServers: McpServerProfile[],
): AutoMcpResolution {
  const explicit = resolveMcpMentionsInText(text, savedServers);
  if (explicit.matched.length > 0 || explicit.unmatched.length > 0) {
    return { ...explicit, autoSelected: false };
  }
  if (!savedServers || savedServers.length === 0) {
    return { matched: [], unmatched: [], cleanPrompt: text.trim(), autoSelected: false };
  }

  const lower = stripDiacritics(text || '').toLowerCase();
  const candidates = getMcpMentionCandidates(savedServers);

  // Skip auto-invocation for pure code/CLI/question requests with no media creation intent
  const isPureCodeOrCli =
    /\b(revisa este codigo|refactoriza|compila|ejecuta cli|npm |git |clone |repositorio|github)\b/.test(lower) &&
    !/\b(genera|crea|renderiza|dibuja|anima|produce)\b.*\b(imagen|foto|video|reel|historia|microdrama|gif|sticker|audio)\b/.test(lower);
  if (isPureCodeOrCli) {
    return { matched: [], unmatched: [], cleanPrompt: text.trim(), autoSelected: false };
  }

  const serverHay = (srv: McpServerProfile) =>
    `${srv.name || ''} ${srv.lastServerInfo || ''} ${srv.serverUrl || ''} ${srv.command || ''}`;

  const sortPreferred = (list: McpMentionCandidate[]) =>
    [...list].sort((a, b) => {
      const score = (s: McpServerProfile) =>
        (s.lastStatus === 'active' ? 10 : s.lastStatus === 'inactive' ? -2 : 0) +
        ((s.lastToolsCount || 0) > 0 ? 4 : 0);
      return score(b.server) - score(a.server);
    });

  // 1) Check brand/server name mentioned naturally without `@`
  for (const rule of MCP_BRAND_KEYWORDS) {
    const mentioned = rule.tokens.some((tok) => {
      const escaped = tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`\\b${escaped}\\b`, 'i').test(lower);
    });
    if (!mentioned) continue;
    const matching = sortPreferred(
      candidates.filter((c) => rule.matchServer.test(serverHay(c.server))),
    );
    if (matching.length > 0) {
      return {
        matched: [
          {
            server: matching[0].server,
            alias: matching[0].alias,
            rawMention: rule.tokens[0],
          },
        ],
        unmatched: [],
        cleanPrompt: text.trim(),
        autoSelected: true,
        reason: `Detectado conector ${matching[0].server.name} en tu solicitud.`,
      };
    }
  }

  // Also check literal server alias/name match (min 4 chars) for custom MCPs
  for (const cand of sortPreferred(candidates)) {
    const cleanName = stripDiacritics(cand.server.name || '').toLowerCase().trim();
    const aliasLower = stripDiacritics(cand.alias || '').toLowerCase().trim();
    if (
      (aliasLower.length >= 4 && new RegExp(`\\b${aliasLower.replace(/[^a-z0-9]/g, '')}\\b`, 'i').test(lower)) ||
      (cleanName.length >= 5 && lower.includes(cleanName))
    ) {
      return {
        matched: [
          {
            server: cand.server,
            alias: cand.alias,
            rawMention: cand.alias,
          },
        ],
        unmatched: [],
        cleanPrompt: text.trim(),
        autoSelected: true,
        reason: `Detectado MCP ${cand.server.name}.`,
      };
    }
  }

  // 2) Detect explicit media generation request (image, video, reel, story, microdrama, gif, sticker, audio)
  const workflow = detectMcpWorkflowIntent(text);
  const hasCreationVerb =
    /\b(genera|generar|crea|crear|haz|hazme|hacer|renderiza|renderizar|produce|producir|dibuja|dibujar|anima|animar|disena|disenar|elabora|construye|generate|create|make|render|animate)\b/.test(
      lower,
    );
  const wantsVideo =
    /\b(video|videos|reel|reels|short|shorts|tiktok|clip|microdrama|historia animada|animacion|mp4|webm|escena animada)\b/.test(
      lower,
    );
  const wantsImage =
    /\b(imagen|imagenes|foto|fotos|ilustracion|poster|portada|logo|avatar|banner|sticker|gif|render|dibujo|image|picture|photo)\b/.test(
      lower,
    );
  const wantsAudio =
    /\b(audio|cancion|musica|jingle|voz en off|narracion|efecto de sonido|song|sound)\b/.test(
      lower,
    );

  if (workflow || (hasCreationVerb && (wantsVideo || wantsImage || wantsAudio))) {
    const scoredCandidates = candidates
      .map((cand) => {
        const hay = serverHay(cand.server).toLowerCase();
        let score = 0;
        if (cand.server.lastStatus === 'active') score += 12;
        if ((cand.server.lastToolsCount || 0) > 0) score += 5;
        if (wantsVideo && /manto|frameo|flow|gflow|veo|runway|luma|kling|video|reel|studio/.test(hay)) score += 15;
        if (wantsImage && /manto|frameo|flow|gflow|comfy|hugging|fal|replicate|image|imagen|art|studio/.test(hay)) score += 12;
        if (wantsAudio && /suno|elevenlabs|audio|music|voice|sound/.test(hay)) score += 15;
        if (/manto|frameo|flow|gflow/.test(hay)) score += 4;
        return { cand, score };
      })
      .sort((a, b) => b.score - a.score);

    const best = scoredCandidates[0];
    if (best && best.score >= 5) {
      return {
        matched: [
          {
            server: best.cand.server,
            alias: best.cand.alias,
            rawMention: `@${best.cand.alias}`,
          },
        ],
        unmatched: [],
        cleanPrompt: text.trim(),
        autoSelected: true,
        reason: `Auto-selección de ${best.cand.server.name} para generación multimedia.`,
      };
    }
  }

  return { matched: [], unmatched: [], cleanPrompt: text.trim(), autoSelected: false };
}

function pickFallbackMcpTool(
  tools: McpToolDefinition[],
  prompt: string,
  extraContextArgs: Record<string, unknown> = {},
): { tool: McpToolDefinition; args: Record<string, unknown> } {
  const lower = stripDiacritics(prompt).toLowerCase();
  const workflow = detectMcpWorkflowIntent(prompt);
  const wantsVideo =
    workflow?.kind === 'video' ||
    workflow?.kind === 'reel' ||
    workflow?.kind === 'microdrama' ||
    workflow?.kind === 'story' ||
    /\b(video|animacion|clip|pelicula|reel|reels|tiktok|short|shorts|microdrama|historia|story|veo|kling|sora|runway|luma|mp4|second|seconds|seg)\b/.test(
      lower,
    );
  const wantsImage =
    workflow?.kind === 'image' ||
    /\b(imagen|image|foto|photo|ilustracion|dibujo|dise[nñ]a|genera|crea|poster|logo|avatar|render|picture|portada)\b/.test(
      lower,
    );
  const wantsAudio = /\b(audio|voz|musica|sonido|song|tts|narracion)\b/.test(lower);
  const wantsSearch = /\b(busca|search|lista|models|modelos|whoami|info|estado|status|explore|skills|proyectos)\b/.test(
    lower,
  );

  const promptWords = lower
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);

  let bestTool = tools[0];
  let bestScore = -1;

  for (const tool of tools) {
    const meta = classifyMcpToolEndpoint(tool);
    const hay = stripDiacritics(`${tool.name} ${tool.description || ''}`).toLowerCase();
    let score = 0;

    if (workflow?.kind === 'microdrama' && /drama|story|scene|storyboard|script|video/.test(hay)) {
      score += 55;
    } else if (workflow?.kind === 'reel' && /reel|short|vertical|video/.test(hay)) {
      score += 55;
    } else if (workflow?.kind === 'story' && /story|historia|carousel|carrusel|video|image/.test(hay)) {
      score += 50;
    }
    if (wantsVideo && meta.kind === 'video') score += 50;
    if (wantsImage && meta.kind === 'image') score += 45;
    if (wantsAudio && meta.kind === 'audio') score += 45;
    if (wantsSearch && (meta.kind === 'search' || meta.kind === 'utility')) score += 40;

    if (!wantsVideo && !wantsImage && !wantsAudio && meta.promptFieldKey) {
      score += 18;
    }

    if (meta.isMediaGenerator && /^(?:generate|create|make|render)/i.test(tool.name)) {
      score += 12;
    }

    for (const w of promptWords) {
      if (hay.includes(w)) score += 10;
    }

    if (score > bestScore) {
      bestScore = score;
      bestTool = tool;
    }
  }

  const aspectMatch =
    /\b(16:9|9:16|4:3|3:4|1:1)\b/.exec(prompt)?.[1] || workflow?.aspectRatio;
  const durMatch = /\b(\d{1,2})[- ]?(?:second|seconds|sec|secs|segundo|segundos|s)\b/i.exec(prompt);
  const args = buildMcpArgsFromPromptStudio({
    tool: bestTool,
    prompt: prompt || 'Ejecutar herramienta solicitada',
    aspectRatio: aspectMatch,
    durationSec: durMatch ? Number(durMatch[1]) : workflow?.defaultDurationSec,
    baseArgs: extraContextArgs,
  });

  return { tool: bestTool, args };
}

function findDeterministicPollTool(
  tools: McpToolDefinition[],
  lastToolName: string,
): McpToolDefinition | null {
  if (/poll[_-]?home/i.test(lastToolName)) {
    return tools.find((t) => /^poll[_-]?home$/i.test(t.name)) || null;
  }
  return (
    tools.find((t) => /^poll[_-]?home$/i.test(t.name)) ||
    tools.find((t) =>
      /^(?:poll|check|status|get)[_-]?(?:job|generation|task|render|video|media|status)/i.test(
        t.name,
      ),
    ) ||
    tools.find((t) => /^poll_/i.test(t.name)) ||
    null
  );
}

type OrchestratorPlannedAction =
  | { action: 'call_tool'; tool: McpToolDefinition; args: Record<string, unknown>; reason?: string }
  | { action: 'read_resource'; uri: string; reason?: string }
  | { action: 'done'; summary?: string };

function tryParseOrchestratorStepJson(
  raw: string,
  tools: McpToolDefinition[],
): OrchestratorPlannedAction | null {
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
      action?: string;
      toolName?: string;
      tool?: string;
      name?: string;
      arguments?: Record<string, unknown>;
      args?: Record<string, unknown>;
      uri?: string;
      summary?: string;
      reason?: string;
    };

    const actionType = String(parsed.action || '').trim().toLowerCase();
    if (actionType === 'done' || actionType === 'finish' || actionType === 'complete') {
      return {
        action: 'done',
        summary: typeof parsed.summary === 'string' ? parsed.summary : parsed.reason,
      };
    }

    if (actionType === 'read_resource' && typeof parsed.uri === 'string' && parsed.uri.trim()) {
      return {
        action: 'read_resource',
        uri: parsed.uri.trim(),
        reason: typeof parsed.reason === 'string' ? parsed.reason : undefined,
      };
    }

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
      action: 'call_tool',
      tool: matchedTool,
      args: rawArgs,
      reason: typeof parsed.reason === 'string' ? parsed.reason : undefined,
    };
  } catch {
    return null;
  }
}

function summarizeSchemaPropCompact(prop: McpJsonSchemaProperty, depth = 0): Record<string, unknown> {
  const pType = Array.isArray(prop.type) ? prop.type[0] : prop.type || 'string';
  const out: Record<string, unknown> = {
    type: pType,
    ...(prop.description ? { desc: prop.description.slice(0, 80) } : {}),
    ...(Array.isArray(prop.enum) && prop.enum.length > 0 ? { enum: prop.enum.slice(0, 10) } : {}),
    ...(prop.default !== undefined ? { default: prop.default } : {}),
  };

  if (depth < 2) {
    if (pType === 'array' && prop.items) {
      if (prop.items.properties) {
        const nested: Record<string, unknown> = {};
        for (const [nk, np] of Object.entries(prop.items.properties).slice(0, 12)) {
          nested[nk] = summarizeSchemaPropCompact(np, depth + 1);
        }
        out.items = {
          type: 'object',
          ...(prop.items.required ? { required: prop.items.required } : {}),
          properties: nested,
        };
      } else {
        out.itemsType = Array.isArray(prop.items.type) ? prop.items.type[0] : prop.items.type || 'any';
      }
    } else if (pType === 'object' && prop.properties) {
      const nested: Record<string, unknown> = {};
      for (const [nk, np] of Object.entries(prop.properties).slice(0, 12)) {
        nested[nk] = summarizeSchemaPropCompact(np, depth + 1);
      }
      if (prop.required) out.required = prop.required;
      out.properties = nested;
    }
  }
  return out;
}

function prioritizeToolsForPlanner(tools: McpToolDefinition[]): McpToolDefinition[] {
  const scoreTool = (t: McpToolDefinition) => {
    const n = t.name.toLowerCase();
    if (/^(?:show_home|poll_home|list_models|list_skills|open_project|create_project|list_projects|whoami)/.test(n)) {
      return 3;
    }
    if (/^(?:generate|create|make|render|frameo_generate)/.test(n)) {
      return 2;
    }
    if (/^(?:poll|get_|fetch_|edit|upscale|animate)/.test(n)) {
      return 1;
    }
    return 0;
  };
  return [...tools].sort((a, b) => scoreTool(b) - scoreTool(a));
}

function buildCompactPlannerManifest(tools: McpToolDefinition[]): string {
  const prioritized = prioritizeToolsForPlanner(tools).slice(0, 80);
  const manifest = prioritized.map((t) => {
    const params: Record<string, unknown> = {};
    for (const [k, p] of Object.entries(t.inputSchema?.properties || {}).slice(0, 14)) {
      params[k] = summarizeSchemaPropCompact(p, 0);
    }
    return {
      name: t.name,
      desc: (t.description || '').slice(0, 160),
      required: t.inputSchema?.required || [],
      params,
    };
  });
  return JSON.stringify(manifest, null, 1).slice(0, 22000);
}

interface OrchestratorStepHistoryItem {
  step: number;
  action: 'call_tool' | 'read_resource';
  target: string;
  args?: Record<string, unknown>;
  ok: boolean;
  output: string;
  assetsCount: number;
  error?: string;
}

function extractContextIdsFromHistory(history: OrchestratorStepHistoryItem[]): Record<string, unknown> {
  const discovered: Record<string, unknown> = {};
  for (const h of history) {
    if (!h.ok || !h.output) continue;
    try {
      const parsed = JSON.parse(h.output) as unknown;
      const walk = (node: unknown, depth = 0) => {
        if (!node || typeof node !== 'object' || depth > 5) return;
        if (Array.isArray(node)) {
          if (node.length > 0) walk(node[0], depth + 1);
          return;
        }
        const rec = node as Record<string, unknown>;
        if (!discovered.project_id && typeof rec.project_id === 'string' && rec.project_id.trim()) {
          discovered.project_id = rec.project_id.trim();
        }
        if (
          !discovered.project_id &&
          Array.isArray(rec.projects) &&
          rec.projects[0] &&
          typeof rec.projects[0] === 'object'
        ) {
          const p0 = rec.projects[0] as Record<string, unknown>;
          const pid = p0.project_id || p0.id;
          if (typeof pid === 'string' && pid.trim()) discovered.project_id = pid.trim();
        }
        if (!discovered.model && typeof rec.model_id === 'string' && rec.model_id.trim()) {
          discovered.model = rec.model_id.trim();
        }
        for (const idKey of ['job_id', 'task_id', 'generation_id', 'render_id', 'request_id']) {
          if (!discovered[idKey] && typeof rec[idKey] === 'string' && (rec[idKey] as string).trim()) {
            discovered[idKey] = (rec[idKey] as string).trim();
          }
        }
        for (const v of Object.values(rec)) {
          if (v && typeof v === 'object') walk(v, depth + 1);
        }
      };
      walk(parsed);
    } catch {
      const projMatch = /"project_id"\s*:\s*"([^"]+)"/.exec(h.output);
      if (projMatch?.[1] && !discovered.project_id) {
        discovered.project_id = projMatch[1];
      }
      const jobMatch = /"(job_id|task_id|generation_id|render_id)"\s*:\s*"([^"]+)"/.exec(h.output);
      if (jobMatch?.[1] && jobMatch?.[2] && !discovered[jobMatch[1]]) {
        discovered[jobMatch[1]] = jobMatch[2];
      }
    }
  }
  return discovered;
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
  const safeName = (asset.name || `${serverAlias}-${toolName}-${index + 1}`)
    .replace(/\.(png|jpg|jpeg|webp|gif|mp4|webm|mov)$/i, '');
  if (asset.kind === 'image' || asset.kind === 'gif') {
    const isDataUrl = asset.dataUrl.startsWith('data:');
    const base64Data = isDataUrl ? asset.dataUrl.split(',')[1] : undefined;
    const sizeBytes = base64Data
      ? Math.ceil((base64Data.length * 3) / 4)
      : asset.dataUrl.length;
    return {
      id: `mcp_att_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 5)}`,
      name: `${safeName}.${asset.kind === 'gif' ? 'gif' : 'png'}`,
      mimeType: asset.mimeType || 'image/png',
      sizeBytes,
      kind: 'image',
      previewDataUrl: asset.dataUrl || asset.sourceUrl,
      ...(base64Data ? { base64Data } : {}),
      previewMeta: `MCP @${serverAlias} · ${toolName}`,
    };
  }
  if (asset.kind === 'video') {
    const url = asset.dataUrl || asset.sourceUrl || '';
    const isDataUrl = url.startsWith('data:');
    const base64Data = isDataUrl ? url.split(',')[1] : undefined;
    const sizeBytes = base64Data ? Math.ceil((base64Data.length * 3) / 4) : url.length;
    const ext = asset.mimeType?.includes('webm')
      ? 'webm'
      : asset.mimeType?.includes('quicktime')
        ? 'mov'
        : 'mp4';
    return {
      id: `mcp_vid_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 5)}`,
      name: `${safeName}.${ext}`,
      mimeType: asset.mimeType || 'video/mp4',
      sizeBytes,
      kind: 'video',
      previewDataUrl: url,
      ...(asset.sourceUrl ? { previewObjectUrl: asset.sourceUrl } : {}),
      previewMeta: `MCP @${serverAlias} · ${toolName}`,
    };
  }
  if (asset.kind === 'audio') {
    const url = asset.dataUrl || asset.sourceUrl || '';
    const isDataUrl = url.startsWith('data:');
    const base64Data = isDataUrl ? url.split(',')[1] : undefined;
    const sizeBytes = base64Data ? Math.ceil((base64Data.length * 3) / 4) : url.length;
    const ext = asset.mimeType?.includes('wav')
      ? 'wav'
      : asset.mimeType?.includes('ogg')
        ? 'ogg'
        : 'mp3';
    return {
      id: `mcp_aud_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 5)}`,
      name: `${safeName}.${ext}`,
      mimeType: asset.mimeType || 'audio/mpeg',
      sizeBytes,
      kind: 'text',
      previewDataUrl: url,
      ...(asset.sourceUrl ? { previewObjectUrl: asset.sourceUrl } : {}),
      previewMeta: `AUDIO · MCP @${serverAlias} · ${toolName}`,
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
    dataUrl: asset.dataUrl || asset.sourceUrl || '',
    sourceUrl: asset.sourceUrl,
    mimeType: asset.mimeType || (asset.kind === 'video' ? 'video/mp4' : 'image/png'),
    createdAt: Date.now(),
  };
}

export interface McpChatExecutionItem {
  server: McpServerProfile;
  alias: string;
  brand: McpBrandProfile;
  workflowKind?: string;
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
  autoResolve?: boolean;
  signal?: AbortSignal;
  onStepUpdate?: (step: WebAgentLogStep) => void;
  onUpdateServerTelemetry?: (id: string, patch: Partial<McpServerProfile>) => void;
}): Promise<McpChatOrchestrationOutcome> {
  const {
    prompt,
    config,
    activeRole,
    savedServers,
    autoResolve = true,
    signal,
    onStepUpdate,
    onUpdateServerTelemetry,
  } = params;

  const resolved = autoResolve
    ? resolveAutoMcpTargets(prompt, savedServers)
    : resolveMcpMentionsInText(prompt, savedServers);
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
  const resourceReadsLog: Array<{ alias: string; serverName: string; result: McpResourceReadResult }> = [];

  for (const item of resolved.matched) {
    const { server, alias } = item;
    const brand = resolveMcpBrand(server);
    const cacheKey = buildMcpCacheKey(server);
    const effectiveTaskPreview = resolved.cleanPrompt || prompt;
    const detectedWorkflow = detectMcpWorkflowIntent(effectiveTaskPreview);
    const stepId = `mcp_${server.id}`;

    const emitBrandStep = (patch: Omit<WebAgentLogStep, 'id' | 'phase'>) => {
      onStepUpdate?.({
        id: stepId,
        phase: 'execute',
        brandId: brand.id,
        brandLabel: brand.displayName,
        brandColor: brand.accentHex,
        brandAlias: alias,
        workflowKind: detectedWorkflow?.kind,
        ...patch,
      });
    };

    const storedConn = getCachedMcpConnection(server.id);
    const cachedConn = mcpManifestCache.get(cacheKey);
    const hasFreshCache =
      (Boolean(cachedConn) &&
        Date.now() - (cachedConn?.cachedAt || 0) < MCP_MANIFEST_CACHE_TTL_MS &&
        Boolean(cachedConn?.result.ok)) ||
      Boolean(storedConn?.ok);

    emitBrandStep({
      title: hasFreshCache
        ? `${brand.displayName} preparando ${detectedWorkflow?.label.toLowerCase() || 'proceso'}...`
        : `Conectando con ${brand.displayName} (@${alias})`,
      status: 'running',
      detail: hasFreshCache ? 'Sesión persistida activa' : server.name,
    });

    const target = (server.command || server.serverUrl).trim();
    const proxyPayload = buildProxyPayloadForServer(config, server);

    const connRes: McpConnectResult =
      hasFreshCache && cachedConn?.result.ok
        ? cachedConn.result
        : hasFreshCache && storedConn?.ok
          ? storedConn
          : await connectMcpServer({
              serverUrl: target,
              ...(server.transport === 'stdio' ? { command: target } : {}),
              transport: server.transport,
              authMode: server.transport === 'stdio' ? 'none' : server.authMode || 'none',
              secretEnvVar: server.secretEnvVar || 'NONE',
              ...proxyPayload,
            });

    if (connRes.ok) {
      mcpManifestCache.set(cacheKey, { cachedAt: Date.now(), result: connRes });
      setCachedMcpConnection(server.id, connRes);
    }

    const now = Date.now();
    if (!connRes.ok) {
      mcpManifestCache.delete(cacheKey);
      if (connRes.requiresOAuth) {
        clearCachedMcpSessionForServer(server.id);
      }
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
      emitBrandStep({
        title: `Error en ${brand.displayName}`,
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

    const effectiveTask = resolved.cleanPrompt || prompt;
    const manifestJson = buildCompactPlannerManifest(connRes.tools);
    const cachedCtx = mcpContextCache.get(cacheKey);
    const storedCtxIds = getCachedMcpContextIds(cacheKey);
    const seededContextIds: Record<string, unknown> = {
      ...storedCtxIds,
      ...(cachedCtx && Date.now() - cachedCtx.cachedAt < MCP_CONTEXT_CACHE_TTL_MS
        ? cachedCtx.contextIds
        : {}),
    };
    const resourcesSummary =
      connRes.resources.length > 0
        ? JSON.stringify(
            connRes.resources.slice(0, 20).map((r) => ({
              uri: r.uri,
              name: r.name,
              description: (r.description || '').slice(0, 100),
            })),
          )
        : '[]';

    let activeSessionId = connRes.sessionId;
    const activeTransport = connRes.transportUsed || server.transport;
    const stepHistory: OrchestratorStepHistoryItem[] = [];
    const seenSignatures = new Set<string>();
    const MAX_STEPS = 6;

    for (let stepIdx = 1; stepIdx <= MAX_STEPS; stepIdx++) {
      if (signal?.aborted) break;

      emitBrandStep({
        title: `${brand.displayName} ejecutando${detectedWorkflow ? ` ${detectedWorkflow.shortLabel}` : ''} (paso ${stepIdx}/${MAX_STEPS})`,
        status: 'running',
        detail:
          stepHistory.length > 0
            ? `Último: ${stepHistory[stepHistory.length - 1].target}`
            : `${connRes.tools.length} herramientas · ${connRes.resources.length} recursos`,
      });

      let planned: OrchestratorPlannedAction | null = null;

      if (connRes.tools.length === 1 && stepIdx === 1) {
        const onlyTool = connRes.tools[0];
        const propKeys = Object.keys(onlyTool.inputSchema?.properties || {});
        if (propKeys.length === 0) {
          planned = { action: 'call_tool', tool: onlyTool, args: {} };
        }
      }

      // Fast deterministic route for image/video generation so chat never stalls waiting for redundant LLM planning
      if (!planned && detectedWorkflow && stepIdx <= 2) {
        const discoveredNow = {
          ...seededContextIds,
          ...extractContextIdsFromHistory(stepHistory),
        };
        const candidateGen = pickFallbackMcpTool(connRes.tools, effectiveTask, discoveredNow);
        const candidateMeta = classifyMcpToolEndpoint(candidateGen.tool);
        const wantsVideoLike =
          detectedWorkflow.kind === 'video' ||
          detectedWorkflow.kind === 'reel' ||
          detectedWorkflow.kind === 'microdrama' ||
          detectedWorkflow.kind === 'story';
        const kindMatches =
          (wantsVideoLike && candidateMeta.kind === 'video') ||
          (detectedWorkflow.kind === 'image' && candidateMeta.kind === 'image');
        const needsProjectId =
          Boolean(
            candidateGen.tool.inputSchema?.required?.includes('project_id') ||
              candidateGen.tool.inputSchema?.properties?.project_id,
          ) && !discoveredNow.project_id;
        const showHomeTool = connRes.tools.find((t) => /^show_home$/i.test(t.name));
        const alreadyRanHome = stepHistory.some((h) => /^show_home$/i.test(h.target));

        if (kindMatches && needsProjectId && showHomeTool && !alreadyRanHome) {
          planned = {
            action: 'call_tool',
            tool: showHomeTool,
            args: {},
            reason: 'Obtener proyecto y modelos activos antes de generar.',
          };
        } else if (kindMatches && !needsProjectId) {
          planned = {
            action: 'call_tool',
            tool: candidateGen.tool,
            args: candidateGen.args,
            reason: `Ejecución directa rápida de ${detectedWorkflow.label}.`,
          };
        }
      }

      if (!planned) {
        try {
          const historyText =
            stepHistory.length === 0
              ? 'Ningún paso ejecutado todavía.'
              : stepHistory
                  .map(
                    (h) =>
                      `Paso ${h.step} [${h.action}: ${h.target}] -> ${h.ok ? 'OK' : 'ERROR'} (${h.assetsCount} multimedia)${h.args ? ` | args=${JSON.stringify(h.args)}` : ''}\nResultado: ${(h.error || h.output || '(vacío)').slice(0, 1400)}`,
                  )
                  .join('\n---\n');

          const cachedIdsText =
            Object.keys(seededContextIds).length > 0
              ? `CONTEXTO PREVIO EN CACHÉ PARA ${brand.displayName}: ${JSON.stringify(seededContextIds)}`
              : '';
          const workflowHint = detectedWorkflow
            ? `TIPO DE FLUJO DETECTADO: ${detectedWorkflow.label} (${detectedWorkflow.guidanceHint}${detectedWorkflow.aspectRatio ? ` · proporción recomendada ${detectedWorkflow.aspectRatio}` : ''}${detectedWorkflow.defaultDurationSec ? ` · duración sugerida ${detectedWorkflow.defaultDurationSec}s` : ''}).`
            : '';

          const plannerPrompt = [
            `Actúas como el ejecutor nativo de "${brand.displayName}" (@${alias}${connRes.serverInfo?.name ? ` · serverInfo: ${connRes.serverInfo.name}` : ''}).`,
            `Solicitud original del usuario: ${effectiveTask}`,
            workflowHint,
            cachedIdsText,
            '',
            'HISTORIAL DE PASOS YA EJECUTADOS EN ESTA SESIÓN:',
            historyText,
            '',
            'RECURSOS EXPUESTOS (resources/list):',
            resourcesSummary,
            '',
            'HERRAMIENTAS MCP DISPONIBLES (tools/list con parámetros y esquemas anidados):',
            manifestJson,
            '',
            'REGLAS OBLIGATORIAS DE ORDEN Y EJECUCIÓN:',
            '1. Ejecuta las herramientas EXACTAMENTE como las indica el propio servidor MCP (ej. en Manto/Frameo usa `show_home` si aún no tienes `project_id` o `model`; si ya aparece en el contexto previo en caché o historial, úsalo directamente para ahorrar tiempo).',
            '2. Si el usuario pide Reel, Historia o Microdrama, prioriza proporción 9:16 y estructura clara por escenas/guion cuando el esquema lo permita.',
            '3. Respeta estrictamente `required`, tipos y objetos/arreglos anidados (ej. `images: [{ prompt, ... }]`). NO inventes IDs falsos.',
            '4. Si un paso anterior dio error de parámetros o falta de contexto, corrige usando herramientas de consulta o ajustando los argumentos.',
            '5. Si la solicitud ya se completó satisfactoriamente (especialmente si ya obtuviste la respuesta final o los archivos multimedia generados), responde {"action":"done","summary":"resumen breve"}.',
            '',
            'Responde ÚNICAMENTE con ONE JSON válido sin markdown:',
            '{"action":"call_tool","toolName":"nombre_exacto","arguments":{},"reason":"motivo"}',
            'O bien {"action":"read_resource","uri":"uri_exacta","reason":"motivo"}',
            'O bien {"action":"done","summary":"completado"}',
          ]
            .filter(Boolean)
            .join('\n');

          const rawPlan = await runSingleModelCompletion({
            config,
            activeRole,
            systemPromptOverride:
              'Eres un orquestador autónomo paso a paso para servidores Model Context Protocol (MCP). Respetas estrictamente las dependencias previas entre herramientas y respondes siempre con un único objeto JSON válido.',
            userPrompt: plannerPrompt,
            signal,
          });

          planned = tryParseOrchestratorStepJson(rawPlan, connRes.tools);
        } catch {
          // Deterministic multi-step fallback below
        }
      }

      // Deterministic multi-step fallback if LLM didn't return a valid plan
      if (!planned) {
        if (stepHistory.length > 0 && stepHistory[stepHistory.length - 1].ok) {
          const prev = stepHistory[stepHistory.length - 1];
          const prevMeta = connRes.tools.find((t) => t.name === prev.target);
          if (prevMeta && classifyMcpToolEndpoint(prevMeta).isMediaGenerator) {
            planned = { action: 'done', summary: 'Ejecución MCP completada.' };
          }
        }

        if (!planned) {
          const extractedIds = extractContextIdsFromHistory(stepHistory);
          const candidateGen = pickFallbackMcpTool(connRes.tools, effectiveTask, extractedIds);
          const needsProjectId =
            (candidateGen.tool.inputSchema?.required?.includes('project_id') ||
              Boolean(candidateGen.tool.inputSchema?.properties?.project_id)) &&
            !extractedIds.project_id;
          const showHomeTool = connRes.tools.find((t) => /^show_home$/i.test(t.name));
          const alreadyRanHome = stepHistory.some((h) => /^show_home$/i.test(h.target));

          if (stepIdx === 1 && needsProjectId && showHomeTool && !alreadyRanHome) {
            planned = {
              action: 'call_tool',
              tool: showHomeTool,
              args: {},
              reason: 'Obtener proyecto activo y modelos antes de generar.',
            };
          } else {
            planned = {
              action: 'call_tool',
              tool: candidateGen.tool,
              args: candidateGen.args,
            };
          }
        }
      }

      if (planned.action === 'done') {
        break;
      }

      if (planned.action === 'read_resource') {
        const sig = `res:${planned.uri}`;
        if (seenSignatures.has(sig)) break;
        seenSignatures.add(sig);

        onStepUpdate?.({
          id: stepId,
          phase: 'execute',
          title: `Leyendo recurso · @${alias}`,
          status: 'running',
          detail: planned.uri,
        });

        const resRead = await readMcpResource({
          serverUrl: target,
          ...(server.transport === 'stdio' ? { command: target } : {}),
          transport: activeTransport,
          sessionId: activeSessionId,
          uri: planned.uri,
          authMode: server.transport === 'stdio' ? 'none' : server.authMode || 'none',
          secretEnvVar: server.secretEnvVar || 'NONE',
          ...proxyPayload,
        });
        if (resRead.sessionId) activeSessionId = resRead.sessionId;
        resourceReadsLog.push({ alias, serverName: server.name, result: resRead });

        const outStr = resRead.textOutputs.join('\n');
        stepHistory.push({
          step: stepIdx,
          action: 'read_resource',
          target: planned.uri,
          ok: resRead.ok,
          output: outStr,
          assetsCount: resRead.assets.length,
          error: resRead.error,
        });

        resRead.assets.forEach((asset, idx) => {
          const att = assetToAttachment(asset, alias, planned.uri, idx);
          if (att) attachments.push(att);
          galleryItems.push(
            assetToGalleryItem(asset, server, planned.uri, effectiveTask, resRead.latencyMs || 0, idx),
          );
        });

        if (resRead.requiresOAuth) {
          errors.push(resRead.error || `@${alias} requiere autorización OAuth.`);
          break;
        }
        continue;
      }

      // action === 'call_tool'
      const plannedTool = planned.tool;
      const meta = classifyMcpToolEndpoint(plannedTool);
      let finalArgs = planned.args;
      if (meta.isMediaGenerator || Object.keys(finalArgs).length === 0) {
        const filled = buildMcpArgsFromPromptStudio({
          tool: plannedTool,
          prompt: effectiveTask,
          baseArgs: finalArgs,
        });
        finalArgs =
          Object.keys(finalArgs).length > 0 ? { ...filled, ...finalArgs } : filled;
      }

      const sig = `tool:${plannedTool.name}:${JSON.stringify(finalArgs)}`;
      if (seenSignatures.has(sig)) break;
      seenSignatures.add(sig);

      emitBrandStep({
        title: `${brand.displayName} · ${plannedTool.name}`,
        status: 'running',
        detail: `${Object.keys(finalArgs).length} parámetro(s)`,
      });

      const t0 = performance.now();
      let callRes = await callMcpTool({
        serverUrl: target,
        ...(server.transport === 'stdio' ? { command: target } : {}),
        transport: activeTransport,
        sessionId: activeSessionId,
        authMode: server.transport === 'stdio' ? 'none' : server.authMode || 'none',
        secretEnvVar: server.secretEnvVar || 'NONE',
        toolName: plannedTool.name,
        argumentsObj: finalArgs,
        ...proxyPayload,
      });
      if (callRes.sessionId) {
        activeSessionId = callRes.sessionId;
        setCachedMcpSessionId(server.id, callRes.sessionId);
      }
      let execLatency = callRes.latencyMs ?? Math.round(performance.now() - t0);

      executions.push({
        server,
        alias,
        brand,
        workflowKind: detectedWorkflow?.kind,
        toolName: plannedTool.name,
        argumentsUsed: finalArgs,
        latencyMs: execLatency,
        callResult: callRes,
        connectResult: connRes,
      });

      let outputText = callRes.textOutputs.join('\n');
      stepHistory.push({
        step: stepIdx,
        action: 'call_tool',
        target: plannedTool.name,
        args: finalArgs,
        ok: callRes.ok && !callRes.isError,
        output: outputText,
        assetsCount: callRes.assets.length,
        error: callRes.error,
      });

      // Cache discovered project_id / model / job IDs across turns & tab switches
      const newlyDiscovered = extractContextIdsFromHistory(stepHistory);
      if (Object.keys(newlyDiscovered).length > 0) {
        const mergedCtx = { ...seededContextIds, ...newlyDiscovered };
        mcpContextCache.set(cacheKey, {
          cachedAt: Date.now(),
          contextIds: mergedCtx,
        });
        mergeCachedMcpContextIds(cacheKey, newlyDiscovered);
      }

      if (callRes.ok) {
        callRes.assets.forEach((asset, idx) => {
          const att = assetToAttachment(asset, alias, plannedTool.name, idx);
          if (att) attachments.push(att);
          galleryItems.push(
            assetToGalleryItem(asset, server, plannedTool.name, effectiveTask, execLatency, idx),
          );
        });
      } else {
        const callErr = callRes.error || `Error ejecutando ${plannedTool.name} en @${alias}.`;
        errors.push(callErr);
        if (callRes.requiresOAuth) {
          mcpManifestCache.delete(cacheKey);
          clearCachedMcpSessionForServer(server.id);
          break;
        }
      }

      // Smart deterministic polling (supports longer video generation + job/task/project IDs)
      if (
        callRes.ok &&
        !callRes.isError &&
        callRes.assets.length === 0 &&
        /pending|queued|processing|running|generating|in_progress|in_queue|rendering|started|submitted|en cola|procesando|generando/i.test(outputText)
      ) {
        const pollTool = findDeterministicPollTool(connRes.tools, plannedTool.name);
        if (pollTool) {
          const mergedIds = { ...seededContextIds, ...newlyDiscovered };
          const pollArgs: Record<string, unknown> = {};
          const pollProps = pollTool.inputSchema?.properties || {};
          for (const key of ['project_id', 'job_id', 'task_id', 'generation_id', 'render_id', 'request_id']) {
            if (key in pollProps && mergedIds[key]) {
              pollArgs[key] = mergedIds[key];
            }
          }
          const isVideoFlow =
            meta.kind === 'video' ||
            detectedWorkflow?.kind === 'video' ||
            detectedWorkflow?.kind === 'reel' ||
            detectedWorkflow?.kind === 'microdrama';
          const maxPolls = isVideoFlow ? 16 : 8;

          for (let p = 1; p <= maxPolls; p++) {
            if (signal?.aborted) break;
            emitBrandStep({
              title: `${brand.displayName} ${isVideoFlow ? 'generando video' : 'procesando'} (${p}/${maxPolls})...`,
              status: 'running',
              detail: pollTool.name,
            });
            const waitMs = p <= 2 ? 2500 : isVideoFlow ? 4000 : 3000;
            await new Promise<void>((resolve) => {
              const t = window.setTimeout(resolve, waitMs);
              signal?.addEventListener('abort', () => {
                window.clearTimeout(t);
                resolve();
              }, { once: true });
            });
            if (signal?.aborted) break;
            const pollRes = await callMcpTool({
              serverUrl: target,
              ...(server.transport === 'stdio' ? { command: target } : {}),
              transport: activeTransport,
              sessionId: activeSessionId,
              authMode: server.transport === 'stdio' ? 'none' : server.authMode || 'none',
              secretEnvVar: server.secretEnvVar || 'NONE',
              toolName: pollTool.name,
              argumentsObj: pollArgs,
              ...proxyPayload,
            });
            if (pollRes.sessionId) {
              activeSessionId = pollRes.sessionId;
              setCachedMcpSessionId(server.id, pollRes.sessionId);
            }
            if (!pollRes.ok) break;
            callRes = pollRes;
            execLatency = pollRes.latencyMs ?? 0;
            outputText = pollRes.textOutputs.join('\n');
            executions.push({
              server,
              alias,
              brand,
              workflowKind: detectedWorkflow?.kind,
              toolName: pollTool.name,
              argumentsUsed: pollArgs,
              latencyMs: execLatency,
              callResult: pollRes,
              connectResult: connRes,
            });
            if (pollRes.assets.length > 0) {
              pollRes.assets.forEach((asset, idx) => {
                const att = assetToAttachment(asset, alias, pollTool.name, idx);
                if (att) attachments.push(att);
                galleryItems.push(
                  assetToGalleryItem(asset, server, pollTool.name, effectiveTask, execLatency, idx),
                );
              });
              stepHistory.push({
                step: stepIdx,
                action: 'call_tool',
                target: pollTool.name,
                args: pollArgs,
                ok: true,
                output: outputText,
                assetsCount: pollRes.assets.length,
              });
              break;
            }
            if (/failed|error|cancelled|canceled/i.test(outputText) && !/pending|queued|processing|running|generating|rendering|in_progress/i.test(outputText)) {
              break;
            }
            if (!/pending|queued|processing|running|generating|in_progress|in_queue|rendering|started|submitted|en cola|procesando|generando/i.test(outputText)) {
              break;
            }
          }
        }
      }

      // If this step already returned media assets directly and is clearly terminal, finish cleanly
      if (
        callRes.ok &&
        !callRes.isError &&
        callRes.assets.length > 0 &&
        (meta.isMediaGenerator || !/pending|queued|processing|running/i.test(outputText))
      ) {
        break;
      }
    }

    const totalAssetsForServer = stepHistory.reduce((acc, s) => acc + s.assetsCount, 0);
    const anyOk = stepHistory.some((s) => s.ok);
    const totalLatency = executions
      .filter((ex) => ex.server.id === server.id)
      .reduce((acc, ex) => acc + ex.latencyMs, 0);

    emitBrandStep({
      title: anyOk
        ? `${brand.displayName} completó (${stepHistory.length} paso${stepHistory.length === 1 ? '' : 's'})`
        : `Fallo en ${brand.displayName}`,
      status: anyOk ? 'done' : 'error',
      detail: `${totalLatency} ms · ${totalAssetsForServer} multimedia`,
    });
  }

  const contextLines: string[] = [];
  if (executions.length > 0 || resourceReadsLog.length > 0) {
    contextLines.push('[RESULTADOS REALES EJECUTADOS POR CONECTORES MCP INVOCADOS CON @]');
    executions.forEach((ex, idx) => {
      contextLines.push(
        `### Paso ${idx + 1} · Conector @${ex.alias} (${ex.server.name}) · Herramienta: \`${ex.toolName}\` · Latencia: ${ex.latencyMs} ms · Estado: ${ex.callResult.ok && !ex.callResult.isError ? 'ÉXITO' : 'ERROR'}`,
      );
      contextLines.push(`Argumentos enviados: ${JSON.stringify(ex.argumentsUsed)}`);
      if (ex.callResult.ok) {
        if (ex.callResult.textOutputs.length > 0) {
          contextLines.push(`Salida MCP:\n${ex.callResult.textOutputs.join('\n').slice(0, 5000)}`);
        }
        if (ex.callResult.assets.length > 0) {
          contextLines.push(
            `Recursos multimedia generados (${ex.callResult.assets.length}): ${ex.callResult.assets
              .map((a, aIdx) => `${a.kind.toUpperCase()} #${aIdx + 1}${a.sourceUrl ? ` (${a.sourceUrl})` : ''}`)
              .join(', ')} (ya guardados en la Galería / adjuntados en pantalla).`,
          );
        }
      } else if (ex.callResult.error) {
        contextLines.push(`Error devuelto por MCP: ${ex.callResult.error}`);
      }
      contextLines.push('');
    });

    resourceReadsLog.forEach((rr, idx) => {
      contextLines.push(
        `### Recurso MCP #${idx + 1} · @${rr.alias} (${rr.serverName}) · URI: \`${rr.result.uri}\` · Estado: ${rr.result.ok ? 'ÉXITO' : 'ERROR'}`,
      );
      if (rr.result.textOutputs.length > 0) {
        contextLines.push(`Contenido del recurso:\n${rr.result.textOutputs.join('\n').slice(0, 4000)}`);
      } else if (rr.result.error) {
        contextLines.push(`Error leyendo recurso: ${rr.result.error}`);
      }
      contextLines.push('');
    });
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

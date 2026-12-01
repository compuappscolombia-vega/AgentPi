import {
  ONEAI_PRESET,
  normalizeOllamaUrl,
  streamOllamaChat,
  streamWebserviceChat,
} from './ollamaClient';
import type {
  AgentRole,
  ChatAttachment,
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
          ((a.textContent && a.textContent.trim().length >= 25) || Boolean(a.base64Data)),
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
  const res = await fetch('/api/pi/web/search', {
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
  const res = await fetch('/api/pi/web/browse', {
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
  const res = await fetch('/api/pi/web/execute-integration', {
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
  const activeProxyUrl = config.proxyEnabled
    ? (config.corporateProxyUrl || '').trim() || undefined
    : undefined;

  if (provider === 'webservice' || provider === 'oneai') {
    const useOneAi = provider === 'oneai';
    const wsPlatform = useOneAi ? 'oneai' : config.webservicePlatform || 'openai-compat';
    const wsBaseUrl = useOneAi
      ? config.webserviceUrl && config.webserviceUrl.includes('oneaiapikey.com')
        ? config.webserviceUrl
        : ONEAI_PRESET.baseUrl
      : config.webserviceUrl || 'http://localhost:1234/v1';
    const wsModel = useOneAi
      ? config.webservicePlatform === 'oneai' && config.webserviceModel
        ? config.webserviceModel
        : ONEAI_PRESET.defaultModel
      : config.webserviceModel || 'gpt-4o-mini';

    let out = '';
    await streamWebserviceChat({
      baseUrl: wsBaseUrl,
      platform: wsPlatform,
      model: wsModel,
      proxyEnabled: Boolean(config.proxyEnabled),
      proxyUrl: activeProxyUrl,
      secretEnvVar: config.webserviceSecretEnvVar,
      customPath: config.webserviceCustomPath,
      customHeaderName: config.webserviceHeaderName,
      customHeaderValue: config.webserviceHeaderValue,
      customHeaders: config.proxyAuthHeaders,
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
    let out = '';
    await streamOllamaChat({
      baseUrl: normalizeOllamaUrl(config.ollamaUrl),
      model: (config.ollamaModel || 'llama3.2').trim(),
      connectionMode: config.ollamaConnectionMode || 'auto',
      proxyUrl: activeProxyUrl,
      customHeaderName: config.webserviceHeaderName,
      customHeaderValue: config.webserviceHeaderValue,
      customHeaders: config.proxyAuthHeaders,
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
  const response = await fetch('/api/pi/stream', {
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

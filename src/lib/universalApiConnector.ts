import { apiFetch } from './activeUserSession';
import type {
  ApiConnectorProfile,
  ChatAttachment,
  ResponseStyle,
  WebservicePlatform,
} from '../types/pi';

export interface PlatformCatalogItem {
  id: string;
  label: string;
  platform: WebservicePlatform;
  defaultUrl: string;
  defaultModel: string;
  recommendedEnvVar: string;
  description: string;
}

export const UNIVERSAL_PLATFORM_CATALOG: PlatformCatalogItem[] = [
  {
    id: 'oneai-openai',
    label: 'One AI (OpenAI)',
    platform: 'oneai',
    defaultUrl: 'https://api.oneaiapikey.com/v1',
    defaultModel: 'dealignai-deepseek-v4.1-flash-uncensored-fp8:free',
    recommendedEnvVar: 'ONEAI_API_KEY',
    description:
      'One AI compatible con OpenAI (/v1/chat/completions). Soporta DeepSeek v4.1 Flash Uncensored.',
  },
  {
    id: 'oneai-anthropic',
    label: 'One AI (Anthropic)',
    platform: 'anthropic',
    defaultUrl: 'https://api.oneaiapikey.com',
    defaultModel: 'dealignai-deepseek-v4.1-flash-uncensored-fp8:free',
    recommendedEnvVar: 'ONEAI_API_KEY',
    description:
      'One AI usando protocolo Anthropic (/v1/messages) con URL base https://api.oneaiapikey.com.',
  },
  {
    id: 'openai-compat',
    label: 'OpenAI / OpenRouter',
    platform: 'openai-compat',
    defaultUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    recommendedEnvVar: 'OPENAI_API_KEY',
    description:
      'Cualquier API OpenAI-compatible (OpenAI, OpenRouter, Groq, Together, DeepSeek, vLLM, LiteLLM).',
  },
  {
    id: 'anthropic-native',
    label: 'Anthropic Claude',
    platform: 'anthropic',
    defaultUrl: 'https://api.anthropic.com',
    defaultModel: 'claude-sonnet-4-20250514',
    recommendedEnvVar: 'ANTHROPIC_API_KEY',
    description:
      'Endpoint nativo de Anthropic Messages API (/v1/messages) o gateways compatibles.',
  },
  {
    id: 'gemini-openai',
    label: 'Google Gemini (API)',
    platform: 'openai-compat',
    defaultUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-flash',
    recommendedEnvVar: 'GEMINI_API_KEY',
    description:
      'Modelos Gemini consumidos vía WebService OpenAI-compatible usando GEMINI_API_KEY.',
  },
  {
    id: 'groq',
    label: 'Groq Cloud',
    platform: 'openai-compat',
    defaultUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    recommendedEnvVar: 'GROQ_API_KEY',
    description: 'Inferencia ultrarrápida compatible con OpenAI en Groq.',
  },
  {
    id: 'lmstudio',
    label: 'LM Studio',
    platform: 'lmstudio',
    defaultUrl: 'http://localhost:1234/v1',
    defaultModel: 'local-model',
    recommendedEnvVar: 'WEBSERVICE_API_KEY',
    description: 'Servidor local de LM Studio (/v1/chat/completions).',
  },
  {
    id: 'openwebui',
    label: 'Open WebUI',
    platform: 'openwebui',
    defaultUrl: 'http://localhost:3000',
    defaultModel: 'llama3.2',
    recommendedEnvVar: 'WEBSERVICE_API_KEY',
    description: 'Instancia propia o corporativa de Open WebUI.',
  },
  {
    id: 'custom-rest',
    label: 'Web / REST API',
    platform: 'custom-rest',
    defaultUrl: 'https://api.miempresa.com/v1/agent',
    defaultModel: 'default',
    recommendedEnvVar: 'WEBSERVICE_API_KEY',
    description:
      'Consume cualquier webservice REST, webhook o backend propio ({ model, system, prompt, messages }).',
  },
];

export interface ConfiguredWebserviceModelEntry {
  id: string;
  label: string;
  providerBadge: string;
  platform: WebservicePlatform;
  baseUrl: string;
  model: string;
  secretEnvVar: string;
}

export const CONFIGURED_WEBSERVICE_MODELS: ConfiguredWebserviceModelEntry[] = [
  {
    id: 'ws-oneai-deepseek-v4',
    label: 'DeepSeek v4.1 Flash Uncensored',
    providerBadge: 'One AI',
    platform: 'oneai',
    baseUrl: 'https://api.oneaiapikey.com/v1',
    model: 'dealignai-deepseek-v4.1-flash-uncensored-fp8:free',
    secretEnvVar: 'ONEAI_API_KEY',
  },
  {
    id: 'ws-deepseek-chat',
    label: 'DeepSeek Chat (V3)',
    providerBadge: 'DeepSeek',
    platform: 'openai-compat',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    secretEnvVar: 'WEBSERVICE_API_KEY',
  },
  {
    id: 'ws-deepseek-reasoner',
    label: 'DeepSeek Reasoner (R1)',
    providerBadge: 'DeepSeek',
    platform: 'openai-compat',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-reasoner',
    secretEnvVar: 'WEBSERVICE_API_KEY',
  },
  {
    id: 'ws-gemini-flash',
    label: 'Gemini 2.5 Flash',
    providerBadge: 'Google Gemini',
    platform: 'openai-compat',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-2.5-flash',
    secretEnvVar: 'GEMINI_API_KEY',
  },
  {
    id: 'ws-gemini-pro',
    label: 'Gemini 2.5 Pro',
    providerBadge: 'Google Gemini',
    platform: 'openai-compat',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-2.5-pro',
    secretEnvVar: 'GEMINI_API_KEY',
  },
  {
    id: 'ws-openai-4o-mini',
    label: 'GPT-4o Mini',
    providerBadge: 'OpenAI',
    platform: 'openai-compat',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    secretEnvVar: 'OPENAI_API_KEY',
  },
  {
    id: 'ws-anthropic-sonnet',
    label: 'Claude Sonnet 4',
    providerBadge: 'Anthropic',
    platform: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    model: 'claude-sonnet-4-20250514',
    secretEnvVar: 'ANTHROPIC_API_KEY',
  },
  {
    id: 'ws-groq-llama70b',
    label: 'Llama 3.3 70B Versatile',
    providerBadge: 'Groq',
    platform: 'openai-compat',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'llama-3.3-70b-versatile',
    secretEnvVar: 'GROQ_API_KEY',
  },
  {
    id: 'ws-groq-llama8b',
    label: 'Llama 3.1 8B Instant',
    providerBadge: 'Groq',
    platform: 'openai-compat',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'llama-3.1-8b-instant',
    secretEnvVar: 'GROQ_API_KEY',
  },
  {
    id: 'ws-groq-llama4-scout',
    label: 'Llama 4 Scout 17B',
    providerBadge: 'Groq',
    platform: 'openai-compat',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'meta-llama/llama-4-scout-17b-16e-instruct',
    secretEnvVar: 'GROQ_API_KEY',
  },
  {
    id: 'ws-groq-qwen3-32b',
    label: 'Qwen3 32B',
    providerBadge: 'Groq',
    platform: 'openai-compat',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'qwen/qwen3-32b',
    secretEnvVar: 'GROQ_API_KEY',
  },
];

export const SECRET_ENV_VAR_SUGGESTIONS = [
  'ONEAI_API_KEY',
  'ONEAIAPIKEY_API_KEY',
  'GROQ_API_KEY',
  'WEBSERVICE_API_KEY',
  'GEMINI_API_KEY',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'DEEPSEEK_API_KEY',
  'OPENROUTER_API_KEY',
  'API_KEY',
  'OLLAMA_API_KEY',
] as const;

export function buildConnectorCodeSnippet(params: {
  tab: 'curl' | 'js' | 'python';
  platform: WebservicePlatform;
  baseUrl: string;
  model: string;
  secretEnvVar?: string;
  customPath?: string;
}): string {
  const cleanUrl = (params.baseUrl || 'https://api.oneaiapikey.com/v1').trim().replace(/\/+$/, '');
  const model = (params.model || 'dealignai-deepseek-v4.1-flash-uncensored-fp8:free').trim();
  const envVar = (
    params.secretEnvVar?.trim() ||
    (params.platform === 'oneai'
      ? 'ONEAI_API_KEY'
      : params.platform === 'anthropic'
        ? 'ANTHROPIC_API_KEY'
        : 'WEBSERVICE_API_KEY')
  ).trim();

  if (params.platform === 'anthropic') {
    const messagesUrl = cleanUrl.endsWith('/v1/messages')
      ? cleanUrl
      : cleanUrl.endsWith('/v1')
        ? `${cleanUrl}/messages`
        : `${cleanUrl}/v1/messages`;

    if (params.tab === 'curl') {
      return `curl ${messagesUrl} \\\n  -H "x-api-key: $${envVar}" \\\n  -H "Authorization: Bearer $${envVar}" \\\n  -H "anthropic-version: 2023-06-01" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${model}","max_tokens":1024,"stream":true,"messages":[{"role":"user","content":"Hola"}]}'`;
    }
    if (params.tab === 'js') {
      return `const res = await fetch("${messagesUrl}", {\n  method: "POST",\n  headers: {\n    "Content-Type": "application/json",\n    "x-api-key": process.env.${envVar} || "",\n    "Authorization": \`Bearer \${process.env.${envVar} || ""}\`,\n    "anthropic-version": "2023-06-01"\n  },\n  body: JSON.stringify({\n    model: "${model}",\n    max_tokens: 1024,\n    messages: [{ role: "user", content: "Hola" }]\n  })\n});\nconsole.log(await res.json());`;
    }
    return `import os, requests\n\nr = requests.post(\n    "${messagesUrl}",\n    headers={\n        "x-api-key": os.getenv("${envVar}", ""),\n        "Authorization": f"Bearer {os.getenv('${envVar}', '')}",\n        "anthropic-version": "2023-06-01",\n    },\n    json={"model": "${model}", "max_tokens": 1024, "messages": [{"role": "user", "content": "Hola"}]},\n)\nprint(r.json())`;
  }

  if (params.platform === 'custom-rest') {
    const restUrl = params.customPath
      ? `${cleanUrl}/${params.customPath.replace(/^\/+/, '')}`
      : cleanUrl;
    if (params.tab === 'curl') {
      return `curl ${restUrl} \\\n  -H "Authorization: Bearer $${envVar}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${model}","prompt":"Hola","messages":[{"role":"user","content":"Hola"}]}'`;
    }
    if (params.tab === 'js') {
      return `const res = await fetch("${restUrl}", {\n  method: "POST",\n  headers: {\n    "Content-Type": "application/json",\n    "Authorization": \`Bearer \${process.env.${envVar} || ""}\`\n  },\n  body: JSON.stringify({\n    model: "${model}",\n    prompt: "Hola",\n    messages: [{ role: "user", content: "Hola" }]\n  })\n});\nconsole.log(await res.json());`;
    }
    return `import os, requests\n\nr = requests.post(\n    "${restUrl}",\n    headers={"Authorization": f"Bearer {os.getenv('${envVar}', '')}"},\n    json={"model": "${model}", "prompt": "Hola", "messages": [{"role": "user", "content": "Hola"}]},\n)\nprint(r.json())`;
  }

  // OpenAI-compatible (One AI, OpenAI, Groq, LM Studio, Open WebUI, etc.)
  const baseWithV1 = cleanUrl.endsWith('/chat/completions')
    ? cleanUrl.replace(/\/chat\/completions$/, '')
    : cleanUrl.endsWith('/v1')
      ? cleanUrl
      : `${cleanUrl}/v1`;
  const chatUrl = `${baseWithV1}/chat/completions`;

  if (params.tab === 'curl') {
    return `curl ${chatUrl} \\\n  -H "Authorization: Bearer $${envVar}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${model}","stream":true,"messages":[{"role":"user","content":"Hola"}]}'`;
  }
  if (params.tab === 'js') {
    return `const res = await fetch("${chatUrl}", {\n  method: "POST",\n  headers: {\n    "Content-Type": "application/json",\n    "Authorization": \`Bearer \${process.env.${envVar} || ""}\`\n  },\n  body: JSON.stringify({\n    model: "${model}",\n    stream: false,\n    messages: [{ role: "user", content: "Hola" }]\n  })\n});\nconsole.log(await res.json());`;
  }
  return `import os\nfrom openai import OpenAI\n\nclient = OpenAI(\n    base_url="${baseWithV1}",\n    api_key=os.getenv("${envVar}", ""),\n)\nr = client.chat.completions.create(\n    model="${model}",\n    messages=[{"role": "user", "content": "Hola"}],\n)\nprint(r.choices[0].message.content)`;
}

export interface UniversalApiRequest {
  baseUrl: string;
  platform: WebservicePlatform;
  model: string;
  proxyEnabled?: boolean;
  proxyUrl?: string;
  secretEnvVar?: string;
  customPath?: string;
  customHeaderName?: string;
  customHeaderValue?: string;
  roleConfig: { title: string; instructions: string; tone?: string };
  memories: Array<{ content: string; category: string; pinned?: boolean }>;
  userNotes?: string;
  responseStyle: ResponseStyle;
  language: string;
  messages: Array<{
    role: 'user' | 'assistant';
    content: string;
    attachments?: ChatAttachment[];
  }>;
  signal: AbortSignal;
  onDelta: (delta: string) => void;
}

export async function probeUniversalConnector(params: {
  baseUrl: string;
  platform: WebservicePlatform;
  proxyEnabled?: boolean;
  proxyUrl?: string;
  secretEnvVar?: string;
  customPath?: string;
  customHeaderName?: string;
  customHeaderValue?: string;
}) {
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
      }),
    });
    return (await res.json()) as {
      ok: boolean;
      endpoint: string;
      latencyMs: number;
      models: Array<{ name: string }>;
      proxyActive?: boolean;
      hasApiKey?: boolean;
      secretSource?: string;
      error?: string;
    };
  } catch (err) {
    return {
      ok: false,
      endpoint: cleanUrl,
      latencyMs: Math.max(1, Math.round(performance.now() - startedAt)),
      models: [],
      error:
        err instanceof Error
          ? err.message
          : 'No se pudo consultar la plataforma o webservice.',
    };
  }
}

export async function consumeUniversalApiStream(
  params: UniversalApiRequest,
): Promise<{ model: string }> {
  const cleanUrl = (params.baseUrl || '').trim().replace(/\/+$/, '');
  const model = params.model.trim() || 'default';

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
    throw new Error(parsedErr || 'Error al consumir la API externa.');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let modelUsed = `${params.platform}/${model}`;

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

export function createConnectorProfile(input: {
  name: string;
  platform: WebservicePlatform;
  baseUrl: string;
  model: string;
  secretEnvVar?: string;
  customPath?: string;
  discoveredModels?: string[];
  proxyMode?: ApiConnectorProfile['proxyMode'];
  proxyUrl?: string;
  headers?: ApiConnectorProfile['headers'];
}): ApiConnectorProfile {
  return {
    id: `conn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: input.name.trim() || input.model.trim() || 'Plataforma personalizada',
    platform: input.platform,
    baseUrl: input.baseUrl.trim().replace(/\/+$/, ''),
    model: input.model.trim() || 'default',
    secretEnvVar: input.secretEnvVar?.trim() || undefined,
    customPath: input.customPath?.trim() || undefined,
    discoveredModels: Array.isArray(input.discoveredModels)
      ? input.discoveredModels.slice(0, 60)
      : undefined,
    proxyMode: input.proxyMode || 'inherit',
    proxyUrl: input.proxyUrl?.trim() || undefined,
    headers: Array.isArray(input.headers) ? input.headers : undefined,
    createdAt: Date.now(),
  };
}

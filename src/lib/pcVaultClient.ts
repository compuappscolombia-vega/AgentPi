import type { PiLocalSnapshot } from '../types/pi';
import {
  apiFetch,
  deleteBrowserUserSecret,
  getActiveUserScope,
  setBrowserUserSecret,
} from './activeUserSession';

export interface VaultSecretStatus {
  name: string;
  configured: boolean;
  source: 'vault' | 'browser' | 'env' | 'none';
  maskedPreview: string;
  updatedAt: number | null;
}

export interface PcVaultInfoResponse {
  ok: boolean;
  authenticated?: boolean;
  userScope?: string | null;
  isLocalClient: boolean;
  vaultWritable: boolean;
  encryption: 'AES-256-GCM';
  usingOsKeychain: boolean;
  isDesktopApp: boolean;
  dataDir: string | null;
  secretsFile: string | null;
  workspaceFile: string | null;
  secretCount: number;
  updatedAt: number | null;
  secrets: VaultSecretStatus[];
  localEnvImportCandidates?: string[];
}

export interface KnownVaultSecretSpec {
  name: string;
  label: string;
  provider: string;
  placeholder: string;
  helper: string;
}

export const KNOWN_VAULT_SECRETS: KnownVaultSecretSpec[] = [
  {
    name: 'GEMINI_API_KEY',
    label: 'Google Gemini API Key',
    provider: 'Motor principal + Estudio + Web',
    placeholder: 'AIzaSy...',
    helper: 'Habilita chat principal Gemini, generación de imagen, TTS, Live y análisis web.',
  },
  {
    name: 'FRAMEO_API_KEY',
    label: 'Frameo AI API Key',
    provider: 'Frameo Studio & MCP',
    placeholder: 'frm_... o ID de proyecto Frameo',
    helper: 'Autentica generación de video/imagen en api.frameo.ai y mcp.frameo.ai.',
  },
  {
    name: 'GFLOW_CLI_DAEMON_TOKEN',
    label: 'Google Flow Daemon Token',
    provider: 'Google Flow MCP (gflow-cli)',
    placeholder: 'Token de gflow-cli daemon',
    helper: 'Autoriza la conexión al daemon local de ffroliva/gflow-cli.',
  },
  {
    name: 'ONEAI_API_KEY',
    label: 'One AI API Key',
    provider: 'Conector One AI',
    placeholder: 'sk-...',
    helper: 'Usada exclusivamente por el conector aislado One AI.',
  },
  {
    name: 'OPENAI_API_KEY',
    label: 'OpenAI API Key',
    provider: 'OpenAI / GPT',
    placeholder: 'sk-proj-...',
    helper: 'Para modelos GPT y endpoints compatibles con OpenAI.',
  },
  {
    name: 'ANTHROPIC_API_KEY',
    label: 'Anthropic API Key',
    provider: 'Claude / Anthropic',
    placeholder: 'sk-ant-...',
    helper: 'Para modelos Claude en el conector Webservice.',
  },
  {
    name: 'DEEPSEEK_API_KEY',
    label: 'DeepSeek API Key',
    provider: 'DeepSeek',
    placeholder: 'sk-...',
    helper: 'Para api.deepseek.com.',
  },
  {
    name: 'OPENROUTER_API_KEY',
    label: 'OpenRouter API Key',
    provider: 'OpenRouter',
    placeholder: 'sk-or-...',
    helper: 'Acceso unificado multi-modelo vía openrouter.ai.',
  },
  {
    name: 'GROQ_API_KEY',
    label: 'Groq API Key',
    provider: 'Groq Cloud',
    placeholder: 'gsk_...',
    helper: 'Inferencia ultrarrápida en api.groq.com.',
  },
  {
    name: 'OLLAMA_API_KEY',
    label: 'Ollama Cloud / Remote Key',
    provider: 'Ollama Remoto',
    placeholder: 'Bearer token opcional',
    helper: 'Sólo requerida para endpoints Ollama protegidos o nube.',
  },
  {
    name: 'HF_TOKEN',
    label: 'Hugging Face Token',
    provider: 'Hugging Face',
    placeholder: 'hf_...',
    helper: 'Inferencia de modelos e imágenes en Hugging Face.',
  },
  {
    name: 'FAL_KEY',
    label: 'Fal.ai API Key',
    provider: 'Fal.ai',
    placeholder: 'key_id:key_secret',
    helper: 'Para generación multimedia vía Fal.ai.',
  },
  {
    name: 'REPLICATE_API_TOKEN',
    label: 'Replicate API Token',
    provider: 'Replicate',
    placeholder: 'r8_...',
    helper: 'Para modelos multimedia alojados en Replicate.',
  },
  {
    name: 'WEBSERVICE_API_KEY',
    label: 'Webservice Genérico API Key',
    provider: 'REST / LocalAI / vLLM',
    placeholder: 'sk-...',
    helper: 'Credencial por defecto para APIs compatibles personalizadas.',
  },
  {
    name: 'PROXY_AUTH_TOKEN',
    label: 'Proxy Corporativo Auth Token',
    provider: 'Red / Proxy',
    placeholder: 'Basic ... o Bearer ...',
    helper: 'Se envía en Proxy-Authorization cuando usas proxy HTTP/HTTPS.',
  },
  {
    name: 'CORPORATE_PROXY_URL',
    label: 'Proxy Corporativo URL',
    provider: 'Red / Proxy',
    placeholder: 'http://proxy.empresa.local:8080',
    helper: 'URL base HTTP/HTTPS del proxy corporativo en tu PC.',
  },
];

export async function fetchPcVaultInfo(): Promise<PcVaultInfoResponse> {
  const res = await apiFetch('/api/vault/info', { cache: 'no-store' });
  const data = (await res.json()) as PcVaultInfoResponse & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

export async function savePcVaultSecret(
  name: string,
  value: string,
  options?: { isLocalVaultWritable?: boolean },
): Promise<{ ok: boolean; status: VaultSecretStatus; secretCount?: number }> {
  const browserSaved = await setBrowserUserSecret(name, value);
  if (!browserSaved.ok) {
    throw new Error(browserSaved.error);
  }

  // In Cloud/remote mode, secrets stay encrypted inside the user's own browser vault (AES-256-GCM)
  if (options?.isLocalVaultWritable === false) {
    return {
      ok: true,
      status: {
        name: browserSaved.name,
        configured: true,
        source: 'browser',
        maskedPreview:
          browserSaved.name === 'CORPORATE_PROXY_URL'
            ? value.trim()
            : `${value.trim().slice(0, 3)}••••${value.trim().slice(-4)}`,
        updatedAt: Date.now(),
      },
    };
  }

  const res = await apiFetch('/api/vault/secrets', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, value }),
  });
  const data = (await res.json()) as {
    ok?: boolean;
    status?: VaultSecretStatus;
    secretCount?: number;
    error?: string;
  };
  if (res.status === 403) {
    return {
      ok: true,
      status: {
        name: browserSaved.name,
        configured: true,
        source: 'browser',
        maskedPreview:
          browserSaved.name === 'CORPORATE_PROXY_URL'
            ? value.trim()
            : `${value.trim().slice(0, 3)}••••${value.trim().slice(-4)}`,
        updatedAt: Date.now(),
      },
    };
  }
  if (!res.ok || !data.ok || !data.status) {
    throw new Error(data.error || `No se pudo guardar ${name} (HTTP ${res.status})`);
  }
  return {
    ok: true,
    status: data.status,
    secretCount: data.secretCount,
  };
}

export async function deletePcVaultSecret(
  name: string,
  options?: { isLocalVaultWritable?: boolean },
): Promise<void> {
  await deleteBrowserUserSecret(name);
  if (options?.isLocalVaultWritable === false) {
    return;
  }
  const res = await apiFetch(`/api/vault/secrets/${encodeURIComponent(name)}`, {
    method: 'DELETE',
  });
  if (res.status === 403) {
    return;
  }
  const data = (await res.json()) as { ok?: boolean; error?: string };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `No se pudo eliminar ${name} (HTTP ${res.status})`);
  }
}

export async function importLocalEnvSecretsToUserVault(): Promise<string[]> {
  const res = await apiFetch('/api/vault/import-env', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  const data = (await res.json()) as {
    ok?: boolean;
    importedNames?: string[];
    error?: string;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'No se pudieron importar las variables locales.');
  }
  return data.importedNames || [];
}

export async function fetchPcWorkspaceSnapshot(
  scopeId?: string | null,
): Promise<{
  available: boolean;
  snapshot: PiLocalSnapshot | null;
  updatedAt: number | null;
}> {
  if (!scopeId || !getActiveUserScope()) {
    return { available: false, snapshot: null, updatedAt: null };
  }
  const scope = `user_${scopeId}`;
  try {
    const res = await apiFetch(
      `/api/vault/workspace?scope=${encodeURIComponent(scope)}`,
      { cache: 'no-store' },
    );
    if (!res.ok) {
      return { available: false, snapshot: null, updatedAt: null };
    }
    const data = (await res.json()) as {
      ok?: boolean;
      snapshot?: PiLocalSnapshot | null;
      updatedAt?: number | null;
    };
    return {
      available: Boolean(data.ok),
      snapshot: data.snapshot ?? null,
      updatedAt: data.updatedAt ?? null,
    };
  } catch {
    return { available: false, snapshot: null, updatedAt: null };
  }
}

export async function savePcWorkspaceSnapshot(
  scopeId: string | null | undefined,
  snapshot: PiLocalSnapshot,
  options?: {
    keepalive?: boolean;
    replaceMemories?: boolean;
    removedMemoryIds?: string[];
  },
): Promise<boolean> {
  if (!scopeId || !getActiveUserScope()) {
    return false;
  }
  const scope = `user_${scopeId}`;
  try {
    const res = await apiFetch('/api/vault/workspace', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scope,
        snapshot,
        ...(options?.replaceMemories ? { replaceMemories: true } : {}),
        ...(options?.removedMemoryIds?.length ? { removedMemoryIds: options.removedMemoryIds } : {}),
      }),
      ...(options?.keepalive ? { keepalive: true } : {}),
    });
    return res.ok;
  } catch {
    return false;
  }
}

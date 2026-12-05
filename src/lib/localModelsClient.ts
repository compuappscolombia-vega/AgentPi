import { apiFetch } from './activeUserSession';
import type {
  LocalModelActivationResult,
  LocalModelEntry,
  LocalModelScanResult,
  LocalModelSource,
} from '../types/pi';

export async function scanPcLocalModels(
  customDirs: string[] = [],
): Promise<LocalModelScanResult> {
  try {
    const res = await apiFetch('/api/local-models/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customDirs }),
    });
    const data = (await res.json()) as LocalModelScanResult;
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        scannedAt: Date.now(),
        scannedDirs: [],
        invalidDirs: [],
        runtimes: [],
        models: [],
        managedServer: { running: false },
        error:
          data?.error ||
          'No se pudo escanear modelos locales (requiere sesión iniciada y ejecución local en PC).',
      };
    }
    return data;
  } catch (err) {
    return {
      ok: false,
      scannedAt: Date.now(),
      scannedDirs: [],
      invalidDirs: [],
      runtimes: [],
      models: [],
      managedServer: { running: false },
      error:
        err instanceof Error
          ? err.message
          : 'Error de red consultando modelos locales.',
    };
  }
}

export async function inspectLocalGgufFile(filePath: string): Promise<{
  ok: boolean;
  model?: LocalModelEntry;
  error?: string;
}> {
  try {
    const res = await apiFetch('/api/local-models/inspect-file', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filePath }),
    });
    const data = (await res.json()) as {
      ok: boolean;
      model?: LocalModelEntry;
      error?: string;
    };
    return data;
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'No se pudo leer la cabecera GGUF del archivo.',
    };
  }
}

export async function activatePcLocalModel(params: {
  source: LocalModelSource;
  filePath?: string;
  modelName?: string;
  liveBaseUrl?: string;
  preferredRunner?: 'auto' | 'llama-server' | 'ollama';
}): Promise<LocalModelActivationResult> {
  try {
    const res = await apiFetch('/api/local-models/activate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    const data = (await res.json()) as LocalModelActivationResult;
    return data;
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'No se pudo activar el modelo local seleccionado.',
    };
  }
}

export async function stopManagedLocalModelServer(): Promise<{
  ok: boolean;
  stopped?: boolean;
}> {
  try {
    const res = await apiFetch('/api/local-models/stop', {
      method: 'POST',
    });
    return (await res.json()) as { ok: boolean; stopped?: boolean };
  } catch {
    return { ok: false };
  }
}

import { apiFetch } from './activeUserSession';
import type {
  LocalModelActivationResult,
  LocalModelEntry,
  LocalModelScanResult,
  LocalModelSource,
  LocalRuntimeStatus,
} from '../types/pi';

const GGUF_FILE_TYPES: Record<number, string> = {
  0: 'F32',
  1: 'F16',
  2: 'Q4_0',
  3: 'Q4_1',
  7: 'Q8_0',
  8: 'Q5_0',
  9: 'Q5_1',
  10: 'Q2_K',
  11: 'Q3_K_S',
  12: 'Q3_K_M',
  13: 'Q3_K_L',
  14: 'Q4_K_S',
  15: 'Q4_K_M',
  16: 'Q5_K_S',
  17: 'Q5_K_M',
  18: 'Q6_K',
  19: 'IQ2_XXS',
  20: 'IQ2_XS',
  21: 'IQ3_XXS',
  22: 'IQ1_S',
  23: 'IQ4_NL',
  24: 'IQ3_S',
  25: 'IQ2_S',
  26: 'IQ4_XS',
  32: 'IQ1_M',
  33: 'BF16',
};

export function isLocalPcHost(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.piDesktop?.isDesktopApp) return true;
  const host = (window.location.hostname || '').toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

async function safeParseJsonResponse<T>(
  res: Response,
): Promise<{ ok: boolean; data?: T; isHtml?: boolean; rawError?: string }> {
  const text = await res.text();
  const trimmed = text.trim();
  if (!trimmed) {
    return { ok: false, rawError: `Respuesta vacía (HTTP ${res.status})` };
  }
  if (trimmed.startsWith('<') || trimmed.toLowerCase().startsWith('<!doctype')) {
    return {
      ok: false,
      isHtml: true,
      rawError: `El servidor devolvió HTML en lugar de JSON (HTTP ${res.status}).`,
    };
  }
  try {
    const parsed = JSON.parse(trimmed) as T;
    return { ok: true, data: parsed };
  } catch (err) {
    return {
      ok: false,
      rawError: err instanceof Error ? err.message : 'JSON inválido del servidor.',
    };
  }
}

async function fetchLoopbackJson(
  url: string,
  timeoutMs = 1100,
): Promise<{ ok: boolean; data?: unknown }> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return { ok: false };
    const parsed = await safeParseJsonResponse<unknown>(res);
    return parsed.ok ? { ok: true, data: parsed.data } : { ok: false };
  } catch {
    return { ok: false };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function probeLoopbackRuntimesFromBrowser(): Promise<{
  runtimes: LocalRuntimeStatus[];
  models: LocalModelEntry[];
}> {
  const [ollamaRes, ollamaVerRes, lmStudioRes, llamaRes, koboldRes] =
    await Promise.all([
      fetchLoopbackJson('http://localhost:11434/api/tags'),
      fetchLoopbackJson('http://localhost:11434/api/version'),
      fetchLoopbackJson('http://localhost:1234/v1/models'),
      fetchLoopbackJson('http://localhost:8080/v1/models'),
      fetchLoopbackJson('http://localhost:5001/v1/models'),
    ]);

  const models: LocalModelEntry[] = [];

  let ollamaCount = 0;
  if (
    ollamaRes.ok &&
    Array.isArray((ollamaRes.data as { models?: unknown[] })?.models)
  ) {
    const list = (ollamaRes.data as {
      models: Array<{
        name: string;
        size?: number;
        details?: {
          family?: string;
          parameter_size?: string;
          quantization_level?: string;
        };
      }>;
    }).models;
    for (const m of list) {
      if (!m?.name) continue;
      if (typeof m.size === 'number' && m.size > 0 && m.size < 5 * 1024 * 1024) {
        continue;
      }
      ollamaCount += 1;
      models.push({
        id: `ollama-live:${m.name}`,
        name: m.name,
        displayName: m.name,
        source: 'ollama-live',
        runtimeLabel: 'Ollama activo (:11434)',
        sizeBytes: typeof m.size === 'number' ? m.size : undefined,
        architecture: m.details?.family,
        parameterSize: m.details?.parameter_size,
        quantization: m.details?.quantization_level,
        ollamaTag: m.name,
        liveBaseUrl: 'http://127.0.0.1:11434',
        canActivateDirectly: true,
      });
    }
  }

  const pushOpenAiModels = (
    payload: unknown,
    baseUrl: string,
    label: string,
    source: LocalModelSource,
  ): number => {
    const arr = (payload as { data?: Array<{ id?: string }> })?.data;
    if (!Array.isArray(arr)) return 0;
    let count = 0;
    for (const m of arr) {
      if (!m?.id) continue;
      count += 1;
      models.push({
        id: `${source}:${baseUrl}:${m.id}`,
        name: m.id,
        displayName: m.id,
        source,
        runtimeLabel: label,
        liveBaseUrl: baseUrl,
        canActivateDirectly: true,
      });
    }
    return count;
  };

  const lmCount = lmStudioRes.ok
    ? pushOpenAiModels(
        lmStudioRes.data,
        'http://localhost:1234/v1',
        'LM Studio activo (:1234)',
        'lmstudio-live',
      )
    : 0;
  const llamaCount = llamaRes.ok
    ? pushOpenAiModels(
        llamaRes.data,
        'http://localhost:8080/v1',
        'llama-server (:8080)',
        'llama-server-live',
      )
    : 0;
  const koboldCount = koboldRes.ok
    ? pushOpenAiModels(
        koboldRes.data,
        'http://localhost:5001/v1',
        'KoboldCpp (:5001)',
        'koboldcpp-live',
      )
    : 0;

  const runtimes: LocalRuntimeStatus[] = [
    {
      id: 'ollama',
      label: 'Ollama',
      baseUrl: 'http://localhost:11434',
      online: ollamaRes.ok,
      executableFound: ollamaRes.ok,
      modelsCount: ollamaCount,
      version:
        typeof (ollamaVerRes.data as { version?: string })?.version === 'string'
          ? (ollamaVerRes.data as { version: string }).version
          : undefined,
    },
    {
      id: 'lmstudio',
      label: 'LM Studio',
      baseUrl: 'http://localhost:1234/v1',
      online: lmStudioRes.ok,
      executableFound: lmStudioRes.ok,
      modelsCount: lmCount,
    },
    {
      id: 'llama-server',
      label: 'llama.cpp Server',
      baseUrl: 'http://localhost:8080/v1',
      online: llamaRes.ok,
      executableFound: llamaRes.ok,
      modelsCount: llamaCount,
    },
    {
      id: 'koboldcpp',
      label: 'KoboldCpp',
      baseUrl: 'http://localhost:5001/v1',
      online: koboldRes.ok,
      executableFound: koboldRes.ok,
      modelsCount: koboldCount,
    },
  ];

  return { runtimes, models };
}

function inferQuantFromName(name: string): string | undefined {
  const m = name.match(
    /(?:^|[-_.])(I?Q[1-8](?:_[01K]+(?:_[SML]|_X[SML])?)?|BF16|F16|F32)(?=$|[-_.])/i,
  );
  return m ? m[1].toUpperCase() : undefined;
}

function inferParamsFromName(name: string): string | undefined {
  const m = name.match(/(?:^|[-_.])(\d+(?:\.\d+)?[BM])(?=$|[-_.])/i);
  return m ? m[1].toUpperCase() : undefined;
}

function browserGgufSkip(
  view: DataView,
  offset: number,
  vtype: number,
  depth = 0,
): number {
  if (depth > 4 || offset < 0 || offset >= view.byteLength) return -1;
  switch (vtype) {
    case 0:
    case 1:
    case 7:
      return offset + 1 <= view.byteLength ? offset + 1 : -1;
    case 2:
    case 3:
      return offset + 2 <= view.byteLength ? offset + 2 : -1;
    case 4:
    case 5:
    case 6:
      return offset + 4 <= view.byteLength ? offset + 4 : -1;
    case 10:
    case 11:
    case 12:
      return offset + 8 <= view.byteLength ? offset + 8 : -1;
    case 8: {
      if (offset + 8 > view.byteLength) return -1;
      const len = Number(view.getBigUint64(offset, true));
      if (!Number.isFinite(len) || len < 0 || len > 65536) return -1;
      const end = offset + 8 + len;
      return end <= view.byteLength ? end : -1;
    }
    case 9: {
      if (offset + 12 > view.byteLength) return -1;
      const elemType = view.getUint32(offset, true);
      const count = Number(view.getBigUint64(offset + 4, true));
      if (!Number.isFinite(count) || count < 0 || count > 256) return -1;
      let cursor = offset + 12;
      for (let i = 0; i < count; i++) {
        cursor = browserGgufSkip(view, cursor, elemType, depth + 1);
        if (cursor < 0) return -1;
      }
      return cursor;
    }
    default:
      return -1;
  }
}

export async function parseBrowserModelFile(
  file: File,
  relativePath?: string,
): Promise<LocalModelEntry | null> {
  const lower = file.name.toLowerCase();
  const displayPath = relativePath || file.name;

  if (lower.endsWith('.gguf')) {
    const shardMatch = lower.match(/-(\d{5})-of-(\d{5})\.gguf$/);
    if (shardMatch && shardMatch[1] !== '00001') return null;

    const buf = await file.slice(0, 131072).arrayBuffer();
    if (buf.byteLength < 24) return null;
    const view = new DataView(buf);
    const bytes = new Uint8Array(buf);
    const decoder = new TextDecoder();
    if (
      bytes[0] !== 0x47 ||
      bytes[1] !== 0x47 ||
      bytes[2] !== 0x55 ||
      bytes[3] !== 0x46
    ) {
      return null;
    }

    const kvCount = Number(view.getBigUint64(16, true));
    let cursor = 24;
    let architecture: string | undefined;
    let modelName: string | undefined;
    let quantization: string | undefined;
    let sizeLabel: string | undefined;

    const maxKvs = Math.min(Number.isFinite(kvCount) ? kvCount : 0, 96);
    for (let i = 0; i < maxKvs; i++) {
      if (cursor + 8 > bytes.byteLength) break;
      const keyLen = Number(view.getBigUint64(cursor, true));
      cursor += 8;
      if (
        !Number.isFinite(keyLen) ||
        keyLen < 0 ||
        keyLen > 512 ||
        cursor + keyLen + 4 > bytes.byteLength
      ) {
        break;
      }
      const key = decoder.decode(bytes.subarray(cursor, cursor + keyLen));
      cursor += keyLen;
      const vtype = view.getUint32(cursor, true);
      cursor += 4;

      if (vtype === 8 && cursor + 8 <= bytes.byteLength) {
        const valLen = Number(view.getBigUint64(cursor, true));
        if (
          Number.isFinite(valLen) &&
          valLen >= 0 &&
          valLen <= 1024 &&
          cursor + 8 + valLen <= bytes.byteLength
        ) {
          const valStr = decoder
            .decode(bytes.subarray(cursor + 8, cursor + 8 + valLen))
            .trim();
          if (key === 'general.architecture' && valStr) architecture = valStr;
          else if (key === 'general.name' && valStr) modelName = valStr;
          else if (key === 'general.size_label' && valStr) sizeLabel = valStr;
        }
      } else if ((vtype === 4 || vtype === 5) && cursor + 4 <= bytes.byteLength) {
        const intVal = view.getUint32(cursor, true);
        if (key === 'general.file_type' && GGUF_FILE_TYPES[intVal]) {
          quantization = GGUF_FILE_TYPES[intVal];
        }
      }

      const next = browserGgufSkip(view, cursor, vtype);
      if (next < 0) break;
      cursor = next;
      if (architecture && modelName && quantization && sizeLabel) break;
    }

    const baseName = file.name.replace(/\.gguf$/i, '');
    return {
      id: `browser-gguf:${displayPath}:${file.size}`,
      name: baseName,
      displayName: modelName || baseName,
      source: 'gguf',
      runtimeLabel: 'Navegador / Archivo local (.gguf)',
      filePath: displayPath,
      directoryLabel: 'Selección local',
      sizeBytes: file.size,
      architecture,
      quantization: quantization || inferQuantFromName(baseName),
      parameterSize: sizeLabel || inferParamsFromName(baseName),
      canActivateDirectly: false,
      modifiedAt: file.lastModified,
    };
  }

  if (lower.endsWith('.safetensors') && file.size >= 20 * 1024 * 1024) {
    const baseName = file.name.replace(/\.safetensors$/i, '');
    return {
      id: `browser-safetensors:${displayPath}:${file.size}`,
      name: baseName,
      displayName: baseName,
      source: 'safetensors',
      runtimeLabel: 'Archivo local (.safetensors)',
      filePath: displayPath,
      directoryLabel: 'Selección local',
      sizeBytes: file.size,
      quantization: inferQuantFromName(baseName),
      parameterSize: inferParamsFromName(baseName),
      canActivateDirectly: false,
      modifiedAt: file.lastModified,
    };
  }

  return null;
}

export async function scanBrowserDirectoryHandle(
  rootHandle: FileSystemDirectoryHandle,
  maxFiles = 5000,
): Promise<LocalModelEntry[]> {
  const found: LocalModelEntry[] = [];
  let visited = 0;

  const walk = async (
    handle: FileSystemDirectoryHandle,
    prefix: string,
    depth: number,
  ) => {
    if (depth > 5 || visited >= maxFiles) return;
    for await (const entry of handle.values()) {
      if (visited >= maxFiles) break;
      visited += 1;
      const name = String(entry.name || '');
      if (entry.kind === 'directory') {
        const lower = name.toLowerCase();
        if (
          lower === 'node_modules' ||
          lower === '.git' ||
          lower === 'windows' ||
          lower === 'program files' ||
          lower === '$recycle.bin' ||
          lower === 'system volume information'
        ) {
          continue;
        }
        await walk(
          entry as FileSystemDirectoryHandle,
          prefix ? `${prefix}/${name}` : name,
          depth + 1,
        );
      } else if (entry.kind === 'file') {
        const lower = name.toLowerCase();
        if (!lower.endsWith('.gguf') && !lower.endsWith('.safetensors')) {
          continue;
        }
        try {
          const file = await (entry as FileSystemFileHandle).getFile();
          const parsed = await parseBrowserModelFile(
            file,
            prefix ? `${prefix}/${name}` : name,
          );
          if (parsed) found.push(parsed);
        } catch {
          // ignore unreadable entry
        }
      }
    }
  };

  await walk(rootHandle, rootHandle.name || '', 0);
  return found;
}

export async function scanPcLocalModels(
  customDirs: string[] = [],
): Promise<LocalModelScanResult & { remotePreviewMode?: boolean }> {
  const localHost = isLocalPcHost();

  try {
    const res = await apiFetch('/api/local-models/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customDirs }),
    });
    const parsed = await safeParseJsonResponse<LocalModelScanResult>(res);

    if (parsed.ok && parsed.data?.ok) {
      return parsed.data;
    }

    // Remote cloud preview (or non-local host): scan localhost runtimes directly from browser
    if (!localHost || res.status === 403 || parsed.isHtml) {
      const browserProbe = await probeLoopbackRuntimesFromBrowser();
      return {
        ok: true,
        remotePreviewMode: !localHost,
        scannedAt: Date.now(),
        scannedDirs: [],
        invalidDirs: [],
        runtimes: browserProbe.runtimes,
        models: browserProbe.models,
        managedServer: { running: false },
        error: parsed.isHtml && localHost
          ? 'Reinicia el servidor local de PiAgent para activar la ruta /api/local-models/scan.'
          : undefined,
      };
    }

    return {
      ok: false,
      scannedAt: Date.now(),
      scannedDirs: [],
      invalidDirs: [],
      runtimes: [],
      models: [],
      managedServer: { running: false },
      error:
        parsed.data?.error ||
        parsed.rawError ||
        'No se pudo escanear modelos locales en tu PC.',
    };
  } catch (err) {
    if (!localHost) {
      const browserProbe = await probeLoopbackRuntimesFromBrowser();
      return {
        ok: true,
        remotePreviewMode: true,
        scannedAt: Date.now(),
        scannedDirs: [],
        invalidDirs: [],
        runtimes: browserProbe.runtimes,
        models: browserProbe.models,
        managedServer: { running: false },
      };
    }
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
    const parsed = await safeParseJsonResponse<{
      ok: boolean;
      model?: LocalModelEntry;
      error?: string;
    }>(res);
    if (!parsed.ok) {
      return { ok: false, error: parsed.rawError || 'Respuesta inválida del servidor.' };
    }
    return parsed.data!;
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
  if (params.source === 'safetensors') {
    return {
      ok: false,
      error:
        'Archivo .safetensors detectado. Para chatear directamente en PiAgent usa un archivo .gguf (o cárgalo en LM Studio / ComfyUI y conéctalo por puerto local).',
    };
  }

  // In remote cloud preview, live loopback runtimes can still be activated directly in the browser!
  if (
    !isLocalPcHost() &&
    (params.source === 'ollama-live' ||
      params.source === 'lmstudio-live' ||
      params.source === 'llama-server-live' ||
      params.source === 'koboldcpp-live')
  ) {
    if (params.source === 'ollama-live') {
      return {
        ok: true,
        provider: 'ollama',
        baseUrl: params.liveBaseUrl || 'http://localhost:11434',
        model: params.modelName || 'llama3.2',
        runner: 'ollama',
        message: `Modelo ${params.modelName} activado desde Ollama en tu navegador.`,
      };
    }
    return {
      ok: true,
      provider: 'webservice',
      platform: params.source === 'lmstudio-live' ? 'lmstudio' : 'openai-compat',
      baseUrl: params.liveBaseUrl || 'http://localhost:1234/v1',
      model: params.modelName || 'local-model',
      runner: params.source,
      message: `Conectado a ${params.modelName} (${params.liveBaseUrl}).`,
    };
  }

  if (!isLocalPcHost() && params.source === 'gguf') {
    return {
      ok: false,
      error:
        'Están viendo la Vista Previa en la Nube. Para ejecutar un archivo .gguf directo desde tu disco C:/ o D:/ con 1 clic, abre PiAgent PC (.exe) o ejecútalo en localhost; también puedes cargarlo en Ollama/LM Studio local y pulsar "Escanear PC".',
    };
  }

  try {
    const res = await apiFetch('/api/local-models/activate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    const parsed = await safeParseJsonResponse<LocalModelActivationResult>(res);
    if (!parsed.ok) {
      return {
        ok: false,
        error: parsed.rawError || 'El servidor local no devolvió una respuesta JSON válida.',
      };
    }
    return parsed.data!;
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
    const parsed = await safeParseJsonResponse<{ ok: boolean; stopped?: boolean }>(res);
    return parsed.data || { ok: false };
  } catch {
    return { ok: false };
  }
}

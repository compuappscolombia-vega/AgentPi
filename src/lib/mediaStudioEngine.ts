import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import { apiFetch } from './activeUserSession';
import type {
  GeneratedMediaItem,
  MediaAuthMode,
  MediaConnectorProfile,
  MediaEngineType,
  MediaKind,
  ProxyAuthHeader,
} from '../types/pi';

export interface MediaEnginePreset {
  engine: MediaEngineType;
  label: string;
  badge: string;
  supportsKinds: MediaKind[];
  defaultUrl: string;
  defaultModel: string;
  defaultSecretEnvVar: string;
  defaultAuthMode: MediaAuthMode;
  defaultBodyTemplate?: string;
  description: string;
}

export const MEDIA_ENGINE_CATALOG: MediaEnginePreset[] = [
  {
    engine: 'frameo',
    label: 'Frameo AI (Dinámico · Todos los Modelos)',
    badge: 'API · MCP',
    supportsKinds: ['video', 'image', 'sticker', 'gif'],
    defaultUrl: 'https://api.frameo.ai/v1',
    defaultModel: '',
    defaultSecretEnvVar: 'FRAMEO_API_KEY',
    defaultAuthMode: 'bearer',
    description:
      'Conecta con https://api.frameo.ai/v1 usando FRAMEO_API_KEY y carga dinámicamente todos los modelos, skills, resoluciones y herramientas de tu cuenta sin ningún modelo quemado.',
  },
  {
    engine: 'pollinations',
    label: 'Pollinations.ai (Gratis · Sin API Key)',
    badge: 'Sin API',
    supportsKinds: ['image', 'sticker'],
    defaultUrl: 'https://image.pollinations.ai',
    defaultModel: 'flux',
    defaultSecretEnvVar: 'NONE',
    defaultAuthMode: 'none',
    description:
      'Generación abierta y gratuita sin clave obligatoria. Soporta flux, turbo, flux-realism, flux-anime o cualquier modelo compatible.',
  },
  {
    engine: 'perchance-bridge',
    label: 'Estudio Bridge · Perchance Gratis (Playwright)',
    badge: 'Local · Gratis',
    supportsKinds: ['image', 'sticker', 'gif'],
    defaultUrl: 'http://127.0.0.1:8787',
    defaultModel: 'perchance-playwright',
    defaultSecretEnvVar: 'NONE',
    defaultAuthMode: 'none',
    description:
      'Conecta con src/tools/estudio-bridge.mjs (Playwright + Chromium local) para generar imágenes, stickers y GIFs gratis desde tu generador Perchance sin API key.',
  },
  {
    engine: 'gradio',
    label: 'Puente Gradio / HF Space (Sin API · Ligero)',
    badge: 'Sin API',
    supportsKinds: ['image', 'sticker', 'gif', 'video'],
    defaultUrl: 'https://black-forest-labs-flux-1-schnell.hf.space',
    defaultModel: '/infer',
    defaultSecretEnvVar: 'NONE',
    defaultAuthMode: 'none',
    description:
      'Conecta directamente a la API de cualquier Space de Hugging Face o servidor Gradio sin cargar la web pesada en el navegador.',
  },
  {
    engine: 'oneai',
    label: 'One AI Media (ONEAI_API_KEY)',
    badge: 'API',
    supportsKinds: ['image', 'sticker', 'video'],
    defaultUrl: 'https://api.oneaiapikey.com/v1',
    defaultModel: 'flux-1-schnell',
    defaultSecretEnvVar: 'ONEAI_API_KEY',
    defaultAuthMode: 'bearer',
    description:
      'Usa tu clave ONEAI_API_KEY en Settings > Secrets para generar imágenes o videos con cualquier modelo multimedia disponible en One AI.',
  },
  {
    engine: 'huggingface',
    label: 'Hugging Face Inference (Flux / Wan / SDXL)',
    badge: 'API',
    supportsKinds: ['image', 'sticker', 'video'],
    defaultUrl: '',
    defaultModel: 'black-forest-labs/FLUX.1-schnell',
    defaultSecretEnvVar: 'HF_TOKEN',
    defaultAuthMode: 'bearer',
    description:
      'Ejecuta cualquier modelo público o privado de Hugging Face por su ID exacto (imagen o text-to-video).',
  },
  {
    engine: 'fal',
    label: 'fal.ai (Flux / Kling / Luma / Wan)',
    badge: 'API',
    supportsKinds: ['image', 'sticker', 'video'],
    defaultUrl: '',
    defaultModel: 'fal-ai/wan-t2v',
    defaultSecretEnvVar: 'FAL_KEY',
    defaultAuthMode: 'key',
    description:
      'Conecta cualquier endpoint de fal.run para imágenes, stickers o videos de última generación usando FAL_KEY.',
  },
  {
    engine: 'replicate',
    label: 'Replicate Predictions (Cualquier Modelo)',
    badge: 'API',
    supportsKinds: ['image', 'sticker', 'gif', 'video'],
    defaultUrl: 'https://api.replicate.com/v1/predictions',
    defaultModel: 'black-forest-labs/flux-schnell',
    defaultSecretEnvVar: 'REPLICATE_API_TOKEN',
    defaultAuthMode: 'bearer',
    description:
      'Lanza predicciones en Replicate por nombre o versión con seguimiento automático hasta obtener la imagen, GIF o video.',
  },
  {
    engine: 'openai-media',
    label: 'OpenAI-Compatible (/images y /videos)',
    badge: 'API',
    supportsKinds: ['image', 'sticker', 'video'],
    defaultUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-image-1',
    defaultSecretEnvVar: 'OPENAI_API_KEY',
    defaultAuthMode: 'bearer',
    description:
      'Compatible con OpenAI, Together, Fireworks, xAI o gateways personalizados con soporte de generación multimedia.',
  },
  {
    engine: 'a1111',
    label: 'Automatic1111 / Forge Local',
    badge: 'Local',
    supportsKinds: ['image', 'sticker'],
    defaultUrl: 'http://127.0.0.1:7860/sdapi/v1/txt2img',
    defaultModel: 'sd_xl_base_1.0',
    defaultSecretEnvVar: 'NONE',
    defaultAuthMode: 'none',
    description:
      'Conecta con tu WebUI local de Stable Diffusion (Automatic1111 / Forge) sin límites ni API keys externas.',
  },
  {
    engine: 'comfyui',
    label: 'ComfyUI Local (Workflow JSON)',
    badge: 'Local',
    supportsKinds: ['image', 'sticker', 'gif', 'video'],
    defaultUrl: 'http://127.0.0.1:8188/prompt',
    defaultModel: 'workflow-api',
    defaultSecretEnvVar: 'NONE',
    defaultAuthMode: 'none',
    defaultBodyTemplate:
      '{\n  "3": {\n    "inputs": { "text": "{{prompt}}", "seed": "{{seed}}" }\n  }\n}',
    description:
      'Envía tu workflow JSON en modo API a ComfyUI local y recupera automáticamente la imagen o animación generada.',
  },
  {
    engine: 'custom-rest',
    label: 'API REST / JSON Manual (Cualquier Plataforma)',
    badge: 'Manual',
    supportsKinds: ['image', 'sticker', 'gif', 'video'],
    defaultUrl: 'https://api.miplataforma.com/v1/generate',
    defaultModel: 'default',
    defaultSecretEnvVar: 'WEBSERVICE_API_KEY',
    defaultAuthMode: 'bearer',
    defaultBodyTemplate:
      '{\n  "model": "{{model}}",\n  "prompt": "{{prompt}}",\n  "negative_prompt": "{{negativePrompt}}",\n  "aspect_ratio": "{{aspectRatio}}",\n  "width": "{{width}}",\n  "height": "{{height}}",\n  "duration": "{{duration}}"\n}',
    description:
      'Control manual total: define URL POST, URL de polling opcional, plantilla JSON con variables y ruta de extracción.',
  },
];

export const MEDIA_SECRET_SUGGESTIONS = [
  'NONE',
  'GFLOW_CLI_DAEMON_TOKEN',
  'GFLOW_DAEMON_TOKEN',
  'FRAMEO_API_KEY',
  'ONEAI_API_KEY',
  'HF_TOKEN',
  'FAL_KEY',
  'REPLICATE_API_TOKEN',
  'OPENAI_API_KEY',
  'RUNWAY_API_KEY',
  'LUMA_API_KEY',
  'STABILITY_API_KEY',
  'POLLINATIONS_API_KEY',
  'WEBSERVICE_API_KEY',
] as const;

export interface WebPlatformCatalogItem {
  id: string;
  name: string;
  url: string;
  category: 'video' | 'image' | 'local' | 'gradio';
  gradioSpaceUrl?: string;
  note: string;
}

export const WEB_PLATFORM_CATALOG: WebPlatformCatalogItem[] = [
  {
    id: 'perchance',
    name: 'Perchance AI Generator',
    url: 'https://perchance.org/ai-text-to-image-generator',
    category: 'image',
    note: 'Gratuito sin registro; suele permitir uso directo dentro del visor integrado.',
  },
  {
    id: 'hf-flux',
    name: 'FLUX.1 Schnell (HF Space)',
    url: 'https://black-forest-labs-flux-1-schnell.hf.space',
    gradioSpaceUrl: 'https://black-forest-labs-flux-1-schnell.hf.space',
    category: 'gradio',
    note: 'Space de Hugging Face; usable en visor integrado o mediante Puente Ligero sin cargar la web pesada.',
  },
  {
    id: 'hf-ltx-video',
    name: 'LTX-Video Distilled (HF Space · Video)',
    url: 'https://lightricks-ltx-video-distilled.hf.space',
    gradioSpaceUrl: 'https://lightricks-ltx-video-distilled.hf.space',
    category: 'gradio',
    note: 'Generación de video gratuita en HF Space (Text-to-Video e Image-to-Video); ideal con Puente Ligero.',
  },
  {
    id: 'hf-wan',
    name: 'Wan 2.1 Video (HF Space)',
    url: 'https://fffiloni-wan2-1.hf.space',
    gradioSpaceUrl: 'https://fffiloni-wan2-1.hf.space',
    category: 'gradio',
    note: 'Generación de video gratuita en HF Space con modelo Wan 2.1 mediante Puente Ligero.',
  },
  {
    id: 'local-comfy',
    name: 'ComfyUI Local (Puerto 8188)',
    url: 'http://127.0.0.1:8188',
    category: 'local',
    note: 'Tu instancia local de ComfyUI para flujos ilimitados de video, imagen, GIF y stickers.',
  },
  {
    id: 'local-a1111',
    name: 'Automatic1111 / Forge Local (7860)',
    url: 'http://127.0.0.1:7860',
    category: 'local',
    note: 'Interfaz local de Stable Diffusion con acceso completo sin restricciones.',
  },
  {
    id: 'kling',
    name: 'Kling AI (Video e Imagen)',
    url: 'https://app.klingai.com/global/',
    category: 'video',
    note: 'Plataforma comercial de video. Si bloquea iframe para login, ábrela en pestaña dedicada y trae el resultado aquí.',
  },
  {
    id: 'runway',
    name: 'Runway ML Studio',
    url: 'https://app.runwayml.com/',
    category: 'video',
    note: 'Gen-3 / Gen-4 Video. Por seguridad de cookies, suele requerir pestaña externa para iniciar sesión.',
  },
  {
    id: 'luma',
    name: 'Luma Dream Machine',
    url: 'https://lumalabs.ai/dream-machine',
    category: 'video',
    note: 'Generación de video y keyframe animation.',
  },
  {
    id: 'hailuo',
    name: 'Hailuo AI (MiniMax Video)',
    url: 'https://hailuoai.video/',
    category: 'video',
    note: 'Motor de video cinematográfico web.',
  },
  {
    id: 'ideogram',
    name: 'Ideogram',
    url: 'https://ideogram.ai/',
    category: 'image',
    note: 'Excelente para tipografía, logos y stickers.',
  },
];

export async function checkEstudioBridgeHealth(endpointUrl?: string): Promise<{
  ok: boolean;
  mode?: string;
  generator?: string;
  endpoint?: string;
  error?: string;
}> {
  const res = await apiFetch('/api/media/estudio-bridge/health', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpointUrl: endpointUrl?.trim() || undefined }),
  });
  return (await res.json()) as {
    ok: boolean;
    mode?: string;
    generator?: string;
    endpoint?: string;
    error?: string;
  };
}

export async function generateMediaViaBackend(params: {
  engine: MediaEngineType;
  kind: MediaKind;
  prompt: string;
  negativePrompt?: string;
  endpointUrl?: string;
  model?: string;
  aspectRatio?: string;
  durationSec?: number;
  frames?: number;
  resolution?: string;
  generateAudio?: boolean;
  seed?: number;
  secretEnvVar?: string;
  authMode?: MediaAuthMode;
  bodyTemplate?: string;
  outputPathHint?: string;
  imageInputDataUrl?: string;
  proxyEnabled?: boolean;
  proxyUrl?: string;
  customHeaderName?: string;
  customHeaderValue?: string;
  customHeaders?: ProxyAuthHeader[];
}): Promise<{
  ok: boolean;
  status?: 'completed' | 'processing';
  jobId?: string;
  pollUrl?: string;
  kind?: string;
  mimeType?: string;
  dataUrl?: string;
  sourceUrl?: string;
  width?: number;
  height?: number;
  engineLabel?: string;
  secretSource?: string;
  error?: string;
}> {
  const res = await apiFetch('/api/media/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return (await res.json()) as {
    ok: boolean;
    status?: 'completed' | 'processing';
    jobId?: string;
    pollUrl?: string;
    kind?: string;
    mimeType?: string;
    dataUrl?: string;
    sourceUrl?: string;
    width?: number;
    height?: number;
    engineLabel?: string;
    secretSource?: string;
    error?: string;
  };
}

export interface FrameoModelInfo {
  id: string;
  name?: string;
  description?: string;
  type?: string;
  durations?: number[];
  resolutions?: string[];
  aspect_ratios?: string[];
  supports_audio?: boolean;
  supports_image_input?: boolean;
  skills?: string[];
  tools?: string[];
  raw?: Record<string, unknown>;
}

export async function fetchFrameoModelsViaBackend(params: {
  baseUrl?: string;
  secretEnvVar?: string;
  proxyEnabled?: boolean;
  proxyUrl?: string;
  customHeaderName?: string;
  customHeaderValue?: string;
  customHeaders?: ProxyAuthHeader[];
}): Promise<{
  ok: boolean;
  baseUrl?: string;
  models: FrameoModelInfo[];
  skills?: unknown[];
  tools?: unknown[];
  raw?: unknown;
  secretSource?: string;
  error?: string;
}> {
  const res = await apiFetch('/api/media/frameo/models', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return (await res.json()) as {
    ok: boolean;
    baseUrl?: string;
    models: FrameoModelInfo[];
    skills?: unknown[];
    tools?: unknown[];
    raw?: unknown;
    secretSource?: string;
    error?: string;
  };
}

export async function pollMediaJobViaBackend(params: {
  engine: MediaEngineType;
  kind: MediaKind;
  pollUrl: string;
  secretEnvVar?: string;
  authMode?: MediaAuthMode;
  outputPathHint?: string;
  proxyEnabled?: boolean;
  proxyUrl?: string;
  customHeaderName?: string;
  customHeaderValue?: string;
  customHeaders?: ProxyAuthHeader[];
}): Promise<{
  ok: boolean;
  status?: string;
  mimeType?: string;
  dataUrl?: string;
  sourceUrl?: string;
  error?: string;
}> {
  const res = await apiFetch('/api/media/poll', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return (await res.json()) as {
    ok: boolean;
    status?: string;
    mimeType?: string;
    dataUrl?: string;
    sourceUrl?: string;
    error?: string;
  };
}

export interface GradioSpacePreset {
  id: string;
  label: string;
  kind: 'image' | 'video';
  spaceUrl: string;
  fnName: string;
  note: string;
}

export const GRADIO_SPACE_PRESETS: GradioSpacePreset[] = [
  {
    id: 'ltx-video-distilled',
    label: 'LTX-Video Distilled (Video)',
    kind: 'video',
    spaceUrl: 'https://lightricks-ltx-video-distilled.hf.space',
    fnName: '/text_to_video',
    note: 'Genera video real MP4 (Text-to-Video / Image-to-Video).',
  },
  {
    id: 'wan-2-1',
    label: 'Wan 2.1 (Video)',
    kind: 'video',
    spaceUrl: 'https://fffiloni-wan2-1.hf.space',
    fnName: '/infer',
    note: 'Texto a video con Wan 2.1.',
  },
  {
    id: 'flux-1-schnell',
    label: 'FLUX.1 Schnell (Imagen)',
    kind: 'image',
    spaceUrl: 'https://black-forest-labs-flux-1-schnell.hf.space',
    fnName: '/infer',
    note: 'Solo imágenes rápidas (no genera video).',
  },
];

export interface GradioEndpointInfo {
  name: string;
  outputKind?: 'video' | 'image' | 'other';
  returnComponents?: string[];
  parameters: Array<{
    name: string;
    label?: string;
    type: string;
    enumValues?: string[];
    hasDefault: boolean;
    defaultValue?: unknown;
  }>;
}

export async function inspectGradioSpace(
  spaceUrl: string,
  secretEnvVar?: string,
): Promise<{
  ok: boolean;
  spaceUrl?: string;
  endpoints?: GradioEndpointInfo[];
  error?: string;
}> {
  const res = await apiFetch('/api/media/gradio', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'inspect', spaceUrl, secretEnvVar }),
  });
  return (await res.json()) as {
    ok: boolean;
    spaceUrl?: string;
    endpoints?: GradioEndpointInfo[];
    error?: string;
  };
}

export async function runGradioSpace(params: {
  spaceUrl: string;
  fnName?: string;
  inputs: unknown[];
  secretEnvVar?: string;
  kind?: MediaKind;
}): Promise<{
  ok: boolean;
  kind?: string;
  mimeType?: string;
  dataUrl?: string;
  sourceUrl?: string;
  engineLabel?: string;
  error?: string;
}> {
  const res = await apiFetch('/api/media/gradio', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'run', ...params }),
  });
  return (await res.json()) as {
    ok: boolean;
    kind?: string;
    mimeType?: string;
    dataUrl?: string;
    sourceUrl?: string;
    engineLabel?: string;
    error?: string;
  };
}

export async function inspectExternalWebPlatform(url: string): Promise<{
  ok: boolean;
  url?: string;
  finalUrl?: string;
  embeddable?: boolean;
  isGradio?: boolean;
  gradioEndpoints?: number;
  reason?: string;
  error?: string;
}> {
  const res = await apiFetch('/api/media/inspect-web', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  });
  return (await res.json()) as {
    ok: boolean;
    url?: string;
    finalUrl?: string;
    embeddable?: boolean;
    isGradio?: boolean;
    gradioEndpoints?: number;
    reason?: string;
    error?: string;
  };
}

export async function importMediaUrlViaBackend(
  url: string,
  kind: MediaKind = 'image',
): Promise<{
  ok: boolean;
  mimeType?: string;
  dataUrl?: string;
  sourceUrl?: string;
  error?: string;
}> {
  const res = await apiFetch('/api/media/proxy-asset', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, kind }),
  });
  return (await res.json()) as {
    ok: boolean;
    mimeType?: string;
    dataUrl?: string;
    sourceUrl?: string;
    error?: string;
  };
}

export function createMediaConnectorProfile(input: {
  name: string;
  engine: MediaEngineType;
  kind: MediaKind;
  endpointUrl: string;
  pollUrlTemplate?: string;
  model: string;
  secretEnvVar?: string;
  authMode?: MediaAuthMode;
  bodyTemplate?: string;
  outputPathHint?: string;
  gradioFnName?: string;
}): MediaConnectorProfile {
  return {
    id: `mconn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: input.name.trim() || input.model.trim() || input.engine,
    engine: input.engine,
    kind: input.kind,
    endpointUrl: input.endpointUrl.trim(),
    pollUrlTemplate: input.pollUrlTemplate?.trim() || undefined,
    model: input.model.trim() || 'default',
    secretEnvVar: input.secretEnvVar?.trim() || undefined,
    authMode: input.authMode,
    bodyTemplate: input.bodyTemplate?.trim() || undefined,
    outputPathHint: input.outputPathHint?.trim() || undefined,
    gradioFnName: input.gradioFnName?.trim() || undefined,
    createdAt: Date.now(),
  };
}

export function createMediaGalleryItem(
  partial: Omit<GeneratedMediaItem, 'id' | 'createdAt'>,
): GeneratedMediaItem {
  return {
    ...partial,
    id: `media_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    createdAt: Date.now(),
  };
}

// ============================================================================
// Client-Side Manual Sticker, GIF & Storyboard Video Studio (100% Local)
// ============================================================================

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('No se pudo cargar la imagen para procesar.'));
    img.src = src;
  });
}

export interface StickerProcessOptions {
  removeBackground: boolean;
  tolerance: number; // 0..120
  bgColorHex?: string; // if omitted, samples image corners automatically
  borderSize: number; // 0..24
  borderColorHex: string;
  shape: 'free' | 'circle' | 'rounded' | 'hex';
  captionText?: string;
  format: 'image/png' | 'image/webp';
  size?: number;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export async function processImageToSticker(
  sourceDataUrl: string,
  opts: StickerProcessOptions,
): Promise<{ dataUrl: string; mimeType: string; width: number; height: number }> {
  const img = await loadHtmlImage(sourceDataUrl);
  const size = opts.size || 512;
  const pad = Math.max(12, opts.borderSize + 8);
  const innerSize = size - pad * 2;

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = size;
  srcCanvas.height = size;
  const sCtx = srcCanvas.getContext('2d');
  if (!sCtx) throw new Error('Canvas no disponible.');

  // Optional shape mask before drawing
  sCtx.save();
  if (opts.shape === 'circle') {
    sCtx.beginPath();
    sCtx.arc(size / 2, size / 2, innerSize / 2, 0, Math.PI * 2);
    sCtx.clip();
  } else if (opts.shape === 'rounded') {
    const r = Math.round(innerSize * 0.16);
    sCtx.beginPath();
    sCtx.roundRect(pad, pad, innerSize, innerSize, r);
    sCtx.clip();
  } else if (opts.shape === 'hex') {
    const cx = size / 2;
    const cy = size / 2;
    const rad = innerSize / 2;
    sCtx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i - Math.PI / 6;
      const px = cx + rad * Math.cos(a);
      const py = cy + rad * Math.sin(a);
      if (i === 0) sCtx.moveTo(px, py);
      else sCtx.lineTo(px, py);
    }
    sCtx.closePath();
    sCtx.clip();
  }

  const scale = Math.min(innerSize / (img.width || 1), innerSize / (img.height || 1));
  const dw = Math.round(img.width * scale);
  const dh = Math.round(img.height * scale);
  const dx = Math.round((size - dw) / 2);
  const dy = Math.round((size - dh) / 2);
  sCtx.drawImage(img, dx, dy, dw, dh);
  sCtx.restore();

  if (opts.removeBackground) {
    const imgData = sCtx.getImageData(0, 0, size, size);
    const data = imgData.data;

    let keyR = 255;
    let keyG = 255;
    let keyB = 255;
    if (opts.bgColorHex) {
      [keyR, keyG, keyB] = hexToRgb(opts.bgColorHex);
    } else {
      // Sample top-left & top-right corners of the drawn content area
      const sx = Math.min(size - 1, Math.max(0, dx + 2));
      const sy = Math.min(size - 1, Math.max(0, dy + 2));
      const idx = (sy * size + sx) * 4;
      if (data[idx + 3] > 20) {
        keyR = data[idx];
        keyG = data[idx + 1];
        keyB = data[idx + 2];
      }
    }

    const tol = Math.max(4, opts.tolerance);
    const softBand = tol + 18;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) continue;
      const dr = data[i] - keyR;
      const dg = data[i + 1] - keyG;
      const db = data[i + 2] - keyB;
      const dist = Math.sqrt(dr * dr + dg * dg + db * db);
      if (dist <= tol) {
        data[i + 3] = 0;
      } else if (dist < softBand) {
        const alphaRatio = (dist - tol) / (softBand - tol);
        data[i + 3] = Math.round(data[i + 3] * alphaRatio);
      }
    }
    sCtx.putImageData(imgData, 0, 0);
  }

  const outCanvas = document.createElement('canvas');
  outCanvas.width = size;
  outCanvas.height = size;
  const oCtx = outCanvas.getContext('2d');
  if (!oCtx) throw new Error('Canvas de salida no disponible.');

  // Die-cut silhouette outline
  if (opts.borderSize > 0) {
    const silCanvas = document.createElement('canvas');
    silCanvas.width = size;
    silCanvas.height = size;
    const silCtx = silCanvas.getContext('2d');
    if (silCtx) {
      silCtx.drawImage(srcCanvas, 0, 0);
      silCtx.globalCompositeOperation = 'source-in';
      silCtx.fillStyle = opts.borderColorHex || '#ffffff';
      silCtx.fillRect(0, 0, size, size);

      oCtx.save();
      oCtx.shadowColor = 'rgba(15, 23, 42, 0.25)';
      oCtx.shadowBlur = 10;
      oCtx.shadowOffsetY = 4;
      const steps = 20;
      const r = opts.borderSize;
      for (let i = 0; i < steps; i++) {
        const angle = (i / steps) * Math.PI * 2;
        oCtx.drawImage(silCanvas, Math.cos(angle) * r, Math.sin(angle) * r);
      }
      oCtx.restore();
    }
  }

  oCtx.drawImage(srcCanvas, 0, 0);

  if (opts.captionText?.trim()) {
    const label = opts.captionText.trim().slice(0, 28);
    oCtx.save();
    oCtx.font = '800 34px "Outfit", system-ui, sans-serif';
    oCtx.textAlign = 'center';
    oCtx.textBaseline = 'bottom';
    oCtx.lineWidth = 7;
    oCtx.strokeStyle = '#0f172a';
    oCtx.strokeText(label, size / 2, size - 14);
    oCtx.fillStyle = '#ffffff';
    oCtx.fillText(label, size / 2, size - 14);
    oCtx.restore();
  }

  const dataUrl = outCanvas.toDataURL(opts.format, 0.94);
  return { dataUrl, mimeType: opts.format, width: size, height: size };
}

export type GifMotionEffect =
  | 'sequence'
  | 'zoom-in'
  | 'pan-lr'
  | 'float'
  | 'pulse'
  | 'spin'
  | 'glitch';

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export async function encodeImagesToGif(
  imageUrls: string[],
  opts: {
    effect: GifMotionEffect;
    width?: number;
    fps?: number;
    durationSec?: number;
    captionText?: string;
  },
): Promise<{ dataUrl: string; width: number; height: number; frameCount: number }> {
  if (imageUrls.length === 0) {
    throw new Error('Selecciona o genera al menos una imagen para crear el GIF.');
  }
  const imgs = await Promise.all(imageUrls.map(loadHtmlImage));
  const width = Math.min(640, Math.max(180, opts.width || 384));
  const ratio = (imgs[0].height || 1) / (imgs[0].width || 1);
  const height = Math.max(120, Math.round(width * Math.min(1.5, Math.max(0.5, ratio))));
  const fps = Math.min(24, Math.max(4, opts.fps || 12));
  const duration = Math.min(8, Math.max(1, opts.durationSec || 2.5));
  const totalFrames =
    opts.effect === 'sequence' && imgs.length > 1
      ? imgs.length
      : Math.max(8, Math.round(fps * duration));
  const delayMs =
    opts.effect === 'sequence' && imgs.length > 1
      ? Math.round(1000 / Math.max(1, fps / 2))
      : Math.round(1000 / fps);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas no disponible para GIF.');

  const gif = GIFEncoder();

  for (let f = 0; f < totalFrames; f++) {
    const t = totalFrames > 1 ? f / (totalFrames - 1) : 0;
    const rad = t * Math.PI * 2;
    const img =
      opts.effect === 'sequence' && imgs.length > 1
        ? imgs[f % imgs.length]
        : imgs[Math.floor(t * imgs.length) % imgs.length];

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, width, height);

    ctx.save();
    const coverScale = Math.max(width / (img.width || 1), height / (img.height || 1));
    const baseW = img.width * coverScale;
    const baseH = img.height * coverScale;

    if (opts.effect === 'zoom-in') {
      const z = 1 + t * 0.28;
      ctx.translate(width / 2, height / 2);
      ctx.scale(z, z);
      ctx.drawImage(img, -baseW / 2, -baseH / 2, baseW, baseH);
    } else if (opts.effect === 'pan-lr') {
      const z = 1.24;
      const offsetX = (Math.sin(rad) * 0.5) * (baseW * (z - 1));
      ctx.translate(width / 2 + offsetX, height / 2);
      ctx.scale(z, z);
      ctx.drawImage(img, -baseW / 2, -baseH / 2, baseW, baseH);
    } else if (opts.effect === 'float') {
      const oy = Math.sin(rad) * 14;
      ctx.translate(width / 2, height / 2 + oy);
      ctx.scale(1.08, 1.08);
      ctx.drawImage(img, -baseW / 2, -baseH / 2, baseW, baseH);
    } else if (opts.effect === 'pulse') {
      const z = 1.05 + Math.sin(rad * 2) * 0.08;
      ctx.translate(width / 2, height / 2);
      ctx.scale(z, z);
      ctx.drawImage(img, -baseW / 2, -baseH / 2, baseW, baseH);
    } else if (opts.effect === 'spin') {
      ctx.translate(width / 2, height / 2);
      ctx.rotate(rad);
      ctx.scale(0.85, 0.85);
      ctx.drawImage(img, -baseW / 2, -baseH / 2, baseW, baseH);
    } else if (opts.effect === 'glitch') {
      const jx = Math.sin(f * 3.7) * 6;
      const jy = Math.cos(f * 2.3) * 3;
      ctx.drawImage(img, (width - baseW) / 2 + jx, (height - baseH) / 2 + jy, baseW, baseH);
      if (f % 3 === 0) {
        ctx.fillStyle = 'rgba(34, 211, 238, 0.14)';
        ctx.fillRect(0, ((f * 37) % height), width, 12);
      }
    } else {
      ctx.drawImage(img, (width - baseW) / 2, (height - baseH) / 2, baseW, baseH);
    }
    ctx.restore();

    if (opts.captionText?.trim()) {
      ctx.save();
      ctx.font = `700 ${Math.max(16, Math.round(width * 0.065))}px "Outfit", system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.85)';
      ctx.strokeText(opts.captionText.trim().slice(0, 32), width / 2, height - 14);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(opts.captionText.trim().slice(0, 32), width / 2, height - 14);
      ctx.restore();
    }

    const rgba = ctx.getImageData(0, 0, width, height).data;
    const palette = quantize(rgba, 256);
    const index = applyPalette(rgba, palette);
    gif.writeFrame(index, width, height, { palette, delay: delayMs, repeat: 0 });
  }

  gif.finish();
  const base64 = uint8ToBase64(gif.bytes());
  return {
    dataUrl: `data:image/gif;base64,${base64}`,
    width,
    height,
    frameCount: totalFrames,
  };
}

export async function encodeVideoToGif(
  videoUrl: string,
  opts: {
    startSec?: number;
    durationSec?: number;
    fps?: number;
    width?: number;
  },
): Promise<{ dataUrl: string; width: number; height: number; frameCount: number }> {
  const video = document.createElement('video');
  video.crossOrigin = 'anonymous';
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = videoUrl;

  await new Promise<void>((resolve, reject) => {
    video.onloadedmetadata = () => resolve();
    video.onerror = () => reject(new Error('No se pudo cargar el video para convertir a GIF.'));
  });

  const width = Math.min(560, Math.max(180, opts.width || 360));
  const aspect = (video.videoHeight || 9) / (video.videoWidth || 16);
  const height = Math.max(120, Math.round(width * aspect));
  const fps = Math.min(18, Math.max(5, opts.fps || 10));
  const videoDuration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 4;
  const start = Math.min(Math.max(0, opts.startSec || 0), Math.max(0, videoDuration - 0.5));
  const clipLen = Math.min(8, Math.max(0.5, opts.durationSec || Math.min(4, videoDuration - start)));
  const totalFrames = Math.max(5, Math.round(clipLen * fps));
  const delayMs = Math.round(1000 / fps);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas no disponible para Video → GIF.');

  const gif = GIFEncoder();

  for (let i = 0; i < totalFrames; i++) {
    const targetTime = Math.min(videoDuration - 0.02, start + (i / fps));
    await new Promise<void>((resolve) => {
      const done = () => {
        video.removeEventListener('seeked', done);
        resolve();
      };
      video.addEventListener('seeked', done);
      video.currentTime = targetTime;
    });
    ctx.drawImage(video, 0, 0, width, height);
    const rgba = ctx.getImageData(0, 0, width, height).data;
    const palette = quantize(rgba, 256);
    const index = applyPalette(rgba, palette);
    gif.writeFrame(index, width, height, { palette, delay: delayMs, repeat: 0 });
  }

  gif.finish();
  return {
    dataUrl: `data:image/gif;base64,${uint8ToBase64(gif.bytes())}`,
    width,
    height,
    frameCount: totalFrames,
  };
}

export async function renderStoryboardToVideo(
  slides: Array<{ imageUrl: string; caption?: string; durationSec?: number }>,
  opts: {
    width?: number;
    height?: number;
    fps?: number;
    motion?: 'ken-burns' | 'pan' | 'static';
  },
): Promise<{ dataUrl: string; mimeType: string; width: number; height: number }> {
  if (slides.length === 0) {
    throw new Error('Añade al menos una imagen para renderizar el video.');
  }
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('Tu navegador no soporta MediaRecorder para renderizar video local.');
  }

  const loaded = await Promise.all(
    slides.map(async (s) => ({
      img: await loadHtmlImage(s.imageUrl),
      caption: s.caption || '',
      durationMs: Math.min(8000, Math.max(1200, (s.durationSec || 2.5) * 1000)),
    })),
  );

  const width = opts.width || 960;
  const height = opts.height || 540;
  const fps = opts.fps || 30;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas no disponible para renderizar video.');

  const preferredMimes = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  const mimeType = preferredMimes.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm';

  const stream = canvas.captureStream(fps);
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 2_500_000 });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const recordingDone = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
    recorder.onerror = () => reject(new Error('Error al codificar el video local.'));
  });

  recorder.start(100);

  const totalDuration = loaded.reduce((acc, s) => acc + s.durationMs, 0);
  const startTs = performance.now();

  await new Promise<void>((resolve) => {
    const drawFrame = () => {
      const elapsed = performance.now() - startTs;
      let acc = 0;
      let activeSlide = loaded[loaded.length - 1];
      let localT = 1;
      for (const s of loaded) {
        if (elapsed <= acc + s.durationMs) {
          activeSlide = s;
          localT = Math.min(1, Math.max(0, (elapsed - acc) / s.durationMs));
          break;
        }
        acc += s.durationMs;
      }

      ctx.fillStyle = '#020617';
      ctx.fillRect(0, 0, width, height);

      const { img, caption } = activeSlide;
      const coverScale = Math.max(width / (img.width || 1), height / (img.height || 1));
      const baseW = img.width * coverScale;
      const baseH = img.height * coverScale;

      ctx.save();
      if (opts.motion === 'pan') {
        const z = 1.18;
        const shiftX = (localT - 0.5) * (baseW * (z - 1));
        ctx.translate(width / 2 - shiftX, height / 2);
        ctx.scale(z, z);
        ctx.drawImage(img, -baseW / 2, -baseH / 2, baseW, baseH);
      } else if (opts.motion === 'static') {
        ctx.drawImage(img, (width - baseW) / 2, (height - baseH) / 2, baseW, baseH);
      } else {
        const z = 1 + localT * 0.16;
        ctx.translate(width / 2, height / 2);
        ctx.scale(z, z);
        ctx.drawImage(img, -baseW / 2, -baseH / 2, baseW, baseH);
      }
      ctx.restore();

      if (caption.trim()) {
        ctx.save();
        ctx.fillStyle = 'rgba(2, 6, 23, 0.68)';
        ctx.fillRect(0, height - 68, width, 68);
        ctx.font = '600 24px "Plus Jakarta Sans", system-ui, sans-serif';
        ctx.fillStyle = '#f8fafc';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(caption.trim().slice(0, 68), width / 2, height - 34);
        ctx.restore();
      }

      if (elapsed < totalDuration) {
        requestAnimationFrame(drawFrame);
      } else {
        resolve();
      }
    };
    requestAnimationFrame(drawFrame);
  });

  recorder.stop();
  const blob = await recordingDone;
  stream.getTracks().forEach((t) => t.stop());

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('No se pudo leer el video renderizado.'));
    reader.readAsDataURL(blob);
  });

  return { dataUrl, mimeType, width, height };
}

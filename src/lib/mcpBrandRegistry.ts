import type { McpServerProfile } from '../types/pi';

export type McpBrandIconKind =
  | 'manto'
  | 'gflow'
  | 'huggingface'
  | 'runway'
  | 'luma'
  | 'kling'
  | 'figma'
  | 'github'
  | 'notion'
  | 'slack'
  | 'comfyui'
  | 'blender'
  | 'generic';

export type McpCreativeWorkflowKind =
  | 'image'
  | 'video'
  | 'reel'
  | 'story'
  | 'microdrama'
  | 'audio'
  | 'search'
  | 'utility';

export interface McpBrandProfile {
  id: string;
  displayName: string;
  shortCode: string;
  iconKind: McpBrandIconKind;
  accentHex: string;
  badgeBgClass: string;
  badgeBorderClass: string;
  badgeTextClass: string;
  executorTagline: string;
}

const KNOWN_MCP_BRANDS: Array<{
  match: RegExp;
  profile: McpBrandProfile;
}> = [
  {
    match: /\bmanto\b|\bframeo\b|frameo\.ai/i,
    profile: {
      id: 'manto',
      displayName: 'Manto',
      shortCode: 'M',
      iconKind: 'manto',
      accentHex: '#0ea5e9',
      badgeBgClass: 'bg-sky-500/15 dark:bg-sky-500/20',
      badgeBorderClass: 'border-sky-500/40',
      badgeTextClass: 'text-sky-700 dark:text-sky-300',
      executorTagline: 'Manto ejecuta su propio flujo creativo (proyectos, modelos, reels, historias y microdramas).',
    },
  },
  {
    match: /gflow|google\s*flow|:8000\/(?:mcp|sse)/i,
    profile: {
      id: 'gflow',
      displayName: 'Google Flow',
      shortCode: 'GF',
      iconKind: 'gflow',
      accentHex: '#4285f4',
      badgeBgClass: 'bg-blue-500/15 dark:bg-blue-500/20',
      badgeBorderClass: 'border-blue-500/40',
      badgeTextClass: 'text-blue-700 dark:text-blue-300',
      executorTagline: 'Google Flow orquesta Veo 3.1, Imagen y Nano Banana de forma nativa.',
    },
  },
  {
    match: /huggingface|hf\.co|\bhf\b/i,
    profile: {
      id: 'huggingface',
      displayName: 'Hugging Face',
      shortCode: 'HF',
      iconKind: 'huggingface',
      accentHex: '#eab308',
      badgeBgClass: 'bg-amber-500/15 dark:bg-amber-500/20',
      badgeBorderClass: 'border-amber-500/40',
      badgeTextClass: 'text-amber-800 dark:text-amber-300',
      executorTagline: 'Hugging Face selecciona y ejecuta sus Spaces y modelos multimedia.',
    },
  },
  {
    match: /runway/i,
    profile: {
      id: 'runway',
      displayName: 'Runway',
      shortCode: 'RW',
      iconKind: 'runway',
      accentHex: '#a855f7',
      badgeBgClass: 'bg-purple-500/15 dark:bg-purple-500/20',
      badgeBorderClass: 'border-purple-500/40',
      badgeTextClass: 'text-purple-700 dark:text-purple-300',
      executorTagline: 'Runway gestiona directamente la generación cinematográfica de video.',
    },
  },
  {
    match: /\bluma\b/i,
    profile: {
      id: 'luma',
      displayName: 'Luma',
      shortCode: 'LM',
      iconKind: 'luma',
      accentHex: '#14b8a6',
      badgeBgClass: 'bg-teal-500/15 dark:bg-teal-500/20',
      badgeBorderClass: 'border-teal-500/40',
      badgeTextClass: 'text-teal-700 dark:text-teal-300',
      executorTagline: 'Luma coordina sus herramientas de video, cámara y keyframes.',
    },
  },
  {
    match: /\bkling\b/i,
    profile: {
      id: 'kling',
      displayName: 'Kling',
      shortCode: 'KL',
      iconKind: 'kling',
      accentHex: '#10b981',
      badgeBgClass: 'bg-emerald-500/15 dark:bg-emerald-500/20',
      badgeBorderClass: 'border-emerald-500/40',
      badgeTextClass: 'text-emerald-700 dark:text-emerald-300',
      executorTagline: 'Kling ejecuta clips, reels y animaciones con sus propios parámetros.',
    },
  },
  {
    match: /comfyui/i,
    profile: {
      id: 'comfyui',
      displayName: 'ComfyUI',
      shortCode: 'CU',
      iconKind: 'comfyui',
      accentHex: '#6366f1',
      badgeBgClass: 'bg-indigo-500/15 dark:bg-indigo-500/20',
      badgeBorderClass: 'border-indigo-500/40',
      badgeTextClass: 'text-indigo-700 dark:text-indigo-300',
      executorTagline: 'ComfyUI ejecuta sus grafos y nodos de imagen/video automáticamente.',
    },
  },
  {
    match: /figma/i,
    profile: {
      id: 'figma',
      displayName: 'Figma',
      shortCode: 'FG',
      iconKind: 'figma',
      accentHex: '#f43f5e',
      badgeBgClass: 'bg-rose-500/15 dark:bg-rose-500/20',
      badgeBorderClass: 'border-rose-500/40',
      badgeTextClass: 'text-rose-700 dark:text-rose-300',
      executorTagline: 'Figma lee y sincroniza diseños, frames y componentes.',
    },
  },
  {
    match: /github/i,
    profile: {
      id: 'github',
      displayName: 'GitHub',
      shortCode: 'GH',
      iconKind: 'github',
      accentHex: '#71717a',
      badgeBgClass: 'bg-slate-500/15 dark:bg-slate-500/20',
      badgeBorderClass: 'border-slate-500/40',
      badgeTextClass: 'text-slate-700 dark:text-slate-300',
      executorTagline: 'GitHub ejecuta operaciones sobre repositorios, PRs e issues.',
    },
  },
  {
    match: /notion/i,
    profile: {
      id: 'notion',
      displayName: 'Notion',
      shortCode: 'NT',
      iconKind: 'notion',
      accentHex: '#64748b',
      badgeBgClass: 'bg-slate-500/15 dark:bg-slate-500/20',
      badgeBorderClass: 'border-slate-500/40',
      badgeTextClass: 'text-slate-700 dark:text-slate-200',
      executorTagline: 'Notion administra páginas, bases de datos y documentos.',
    },
  },
  {
    match: /slack/i,
    profile: {
      id: 'slack',
      displayName: 'Slack',
      shortCode: 'SL',
      iconKind: 'slack',
      accentHex: '#d946ef',
      badgeBgClass: 'bg-fuchsia-500/15 dark:bg-fuchsia-500/20',
      badgeBorderClass: 'border-fuchsia-500/40',
      badgeTextClass: 'text-fuchsia-700 dark:text-fuchsia-300',
      executorTagline: 'Slack gestiona canales, mensajes y flujos del equipo.',
    },
  },
  {
    match: /blender/i,
    profile: {
      id: 'blender',
      displayName: 'Blender',
      shortCode: 'BL',
      iconKind: 'blender',
      accentHex: '#f97316',
      badgeBgClass: 'bg-orange-500/15 dark:bg-orange-500/20',
      badgeBorderClass: 'border-orange-500/40',
      badgeTextClass: 'text-orange-700 dark:text-orange-300',
      executorTagline: 'Blender ejecuta escenas 3D, cámaras y renders por MCP.',
    },
  },
];

const FALLBACK_PALETTES: Array<{
  accentHex: string;
  badgeBgClass: string;
  badgeBorderClass: string;
  badgeTextClass: string;
}> = [
  {
    accentHex: '#06b6d4',
    badgeBgClass: 'bg-cyan-500/15 dark:bg-cyan-500/20',
    badgeBorderClass: 'border-cyan-500/40',
    badgeTextClass: 'text-cyan-700 dark:text-cyan-300',
  },
  {
    accentHex: '#6366f1',
    badgeBgClass: 'bg-indigo-500/15 dark:bg-indigo-500/20',
    badgeBorderClass: 'border-indigo-500/40',
    badgeTextClass: 'text-indigo-700 dark:text-indigo-300',
  },
  {
    accentHex: '#10b981',
    badgeBgClass: 'bg-emerald-500/15 dark:bg-emerald-500/20',
    badgeBorderClass: 'border-emerald-500/40',
    badgeTextClass: 'text-emerald-700 dark:text-emerald-300',
  },
  {
    accentHex: '#f59e0b',
    badgeBgClass: 'bg-amber-500/15 dark:bg-amber-500/20',
    badgeBorderClass: 'border-amber-500/40',
    badgeTextClass: 'text-amber-700 dark:text-amber-300',
  },
];

function hashString(input: string): number {
  let h = 0;
  for (let i = 0; i < input.length; i++) {
    h = (h * 31 + input.charCodeAt(i)) >>> 0;
  }
  return h;
}

export function resolveMcpBrand(
  serverOrHint:
    | Pick<McpServerProfile, 'name' | 'serverUrl' | 'command' | 'lastServerInfo'>
    | string,
): McpBrandProfile {
  const hay =
    typeof serverOrHint === 'string'
      ? serverOrHint
      : `${serverOrHint.lastServerInfo || ''} ${serverOrHint.name || ''} ${serverOrHint.serverUrl || ''} ${serverOrHint.command || ''}`;

  for (const entry of KNOWN_MCP_BRANDS) {
    if (entry.match.test(hay)) {
      return entry.profile;
    }
  }

  const labelSource =
    typeof serverOrHint === 'string'
      ? serverOrHint.trim()
      : (serverOrHint.lastServerInfo || serverOrHint.name || 'MCP').trim();
  const cleanWords = labelSource
    .replace(/[^A-Za-z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const shortCode =
    cleanWords.length >= 2
      ? `${cleanWords[0][0]}${cleanWords[1][0]}`.toUpperCase()
      : (cleanWords[0] || 'MC').slice(0, 2).toUpperCase();
  const displayName = (cleanWords.slice(0, 2).join(' ') || 'Conector MCP').trim();
  const palette = FALLBACK_PALETTES[hashString(hay.toLowerCase()) % FALLBACK_PALETTES.length];

  return {
    id: `custom-${displayName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    displayName,
    shortCode,
    iconKind: 'generic',
    accentHex: palette.accentHex,
    badgeBgClass: palette.badgeBgClass,
    badgeBorderClass: palette.badgeBorderClass,
    badgeTextClass: palette.badgeTextClass,
    executorTagline: `${displayName} ejecuta sus propias herramientas MCP automáticamente según tu solicitud.`,
  };
}

export function resolveMcpBrandById(brandId?: string, fallbackLabel?: string): McpBrandProfile {
  if (brandId) {
    const exact = KNOWN_MCP_BRANDS.find((b) => b.profile.id === brandId);
    if (exact) return exact.profile;
  }
  return resolveMcpBrand(fallbackLabel || brandId || 'MCP');
}

export interface McpCreativeWorkflowSpec {
  kind: McpCreativeWorkflowKind;
  label: string;
  shortLabel: string;
  aspectRatio?: string;
  defaultDurationSec?: number;
  promptPlaceholder: string;
  guidanceHint: string;
  samplePrompt: string;
}

export const MCP_CREATIVE_WORKFLOWS: McpCreativeWorkflowSpec[] = [
  {
    kind: 'image',
    label: 'Imagen',
    shortLabel: 'Imagen',
    aspectRatio: '1:1',
    promptPlaceholder: 'Describe la imagen que quieres crear...',
    guidanceHint: 'Generación directa de imagen con el modelo ideal del MCP.',
    samplePrompt: 'Crea una imagen fotorrealista de un estudio futurista minimalista con iluminación cálida natural',
  },
  {
    kind: 'video',
    label: 'Video',
    shortLabel: 'Video',
    aspectRatio: '16:9',
    defaultDurationSec: 5,
    promptPlaceholder: 'Describe la toma de video, cámara y acción...',
    guidanceHint: 'Generación de clip horizontal cinematográfico (16:9).',
    samplePrompt: 'Genera un video cinematográfico de una ciudad costera al atardecer con movimiento suave de cámara aérea',
  },
  {
    kind: 'reel',
    label: 'Reel 9:16',
    shortLabel: 'Reel',
    aspectRatio: '9:16',
    defaultDurationSec: 8,
    promptPlaceholder: 'Describe tu Reel vertical para redes (gancho, ritmo, estilo)...',
    guidanceHint: 'Formato vertical 9:16 optimizado para Reels, TikTok y Shorts.',
    samplePrompt: 'Crea un Reel vertical 9:16 dinámico mostrando la preparación de un café artesanal en cámara lenta',
  },
  {
    kind: 'story',
    label: 'Historia 9:16',
    shortLabel: 'Historia',
    aspectRatio: '9:16',
    defaultDurationSec: 6,
    promptPlaceholder: 'Describe la historia visual vertical o secuencia...',
    guidanceHint: 'Formato vertical 9:16 narrativo ideal para Historias de Instagram o WhatsApp.',
    samplePrompt: 'Crea una Historia vertical 9:16 anunciando el lanzamiento de una nueva colección tecnológica',
  },
  {
    kind: 'microdrama',
    label: 'Microdrama',
    shortLabel: 'Microdrama',
    aspectRatio: '9:16',
    defaultDurationSec: 10,
    promptPlaceholder: 'Describe personajes, conflicto, giro dramático y escenas...',
    guidanceHint: 'Flujo narrativo vertical por escenas con continuidad visual y tensión dramática.',
    samplePrompt: 'Crea un microdrama vertical de 3 escenas: un mensajero encuentra una carta misteriosa en un café lluvioso, giro inesperado al abrirla',
  },
];

export function detectMcpWorkflowIntent(prompt: string): McpCreativeWorkflowSpec | null {
  const norm = prompt
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  if (/\b(microdrama|micro\s*drama|telenovela|miniserie|cortometraje|drama\s+vertical|escenas?\b|guion\s+de\s+video|capitulo|episodio)\b/.test(norm)) {
    return MCP_CREATIVE_WORKFLOWS.find((w) => w.kind === 'microdrama') || null;
  }
  if (/\b(reel|reels|tiktok|short|shorts|video\s+vertical|9:16)\b/.test(norm) && !/\bhistoria|story|stories\b/.test(norm)) {
    return MCP_CREATIVE_WORKFLOWS.find((w) => w.kind === 'reel') || null;
  }
  if (/\b(historia|historias|story|stories|estado\s+de\s+whatsapp|carrusel)\b/.test(norm)) {
    return MCP_CREATIVE_WORKFLOWS.find((w) => w.kind === 'story') || null;
  }
  if (/\b(video|animacion|clip|pelicula|veo|kling|sora|runway|luma|mp4|toma\s+cinematografica)\b/.test(norm)) {
    return MCP_CREATIVE_WORKFLOWS.find((w) => w.kind === 'video') || null;
  }
  if (/\b(imagen|image|foto|photo|ilustracion|dibujo|poster|logo|avatar|portada|render|miniatura|thumbnail)\b/.test(norm)) {
    return MCP_CREATIVE_WORKFLOWS.find((w) => w.kind === 'image') || null;
  }
  return null;
}

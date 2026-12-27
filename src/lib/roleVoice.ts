import type { AgentRole, PiVoicePresetId } from '../types/pi';

export type OpenAiVoiceId = 'alloy' | 'echo' | 'fable' | 'onyx' | 'nova' | 'shimmer';

export interface RoleVoiceProfile {
  geminiVoice: PiVoicePresetId;
  openaiVoice: OpenAiVoiceId;
  label: string;
  description: string;
  pitchOffset: number;
  rateOffset: number;
  browserSlotIndex: number;
}

export const PI_VOICE_CATALOG: Record<PiVoicePresetId, RoleVoiceProfile> = {
  Charon: {
    geminiVoice: 'Charon',
    openaiVoice: 'onyx',
    label: 'Charon · Ejecutiva Profunda',
    description: 'Voz masculina grave, serena y con autoridad directiva.',
    pitchOffset: 0.92,
    rateOffset: 0.97,
    browserSlotIndex: 0,
  },
  Fenrir: {
    geminiVoice: 'Fenrir',
    openaiVoice: 'echo',
    label: 'Fenrir · Analítica Firme',
    description: 'Voz firme, enfocada y precisa para arquitectura y auditoría.',
    pitchOffset: 0.95,
    rateOffset: 1.0,
    browserSlotIndex: 1,
  },
  Puck: {
    geminiVoice: 'Puck',
    openaiVoice: 'fable',
    label: 'Puck · Dinámica Ágil',
    description: 'Voz expresiva, ágil y cercana para desarrollo e innovación.',
    pitchOffset: 1.04,
    rateOffset: 1.03,
    browserSlotIndex: 2,
  },
  Kore: {
    geminiVoice: 'Kore',
    openaiVoice: 'nova',
    label: 'Kore · Cálida Elocuente',
    description: 'Voz femenina clara, natural y cálida para síntesis y estrategia.',
    pitchOffset: 1.02,
    rateOffset: 0.99,
    browserSlotIndex: 3,
  },
  Zephyr: {
    geminiVoice: 'Zephyr',
    openaiVoice: 'shimmer',
    label: 'Zephyr · Fluida Natural',
    description: 'Voz luminosa, equilibrada y conversacional.',
    pitchOffset: 1.06,
    rateOffset: 1.01,
    browserSlotIndex: 4,
  },
};

export const PI_VOICE_IDS: PiVoicePresetId[] = ['Charon', 'Fenrir', 'Puck', 'Kore', 'Zephyr'];

function stableHash(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export function resolveRoleVoiceProfile(
  role?: Pick<AgentRole, 'id' | 'title' | 'voiceId'> | null,
  fallbackName?: string,
): RoleVoiceProfile {
  if (role?.voiceId && PI_VOICE_CATALOG[role.voiceId]) {
    return PI_VOICE_CATALOG[role.voiceId];
  }

  const id = (role?.id || '').toLowerCase();
  const title = (role?.title || fallbackName || '').toLowerCase();
  const combined = `${id} ${title}`.trim();

  if (id === 'director-general-piagent' || /director\s*general|supervisor/.test(combined)) {
    return PI_VOICE_CATALOG.Charon;
  }
  if (id === 'boardroom-pentester' || /pentester|ciberseguridad|seguridad|security|auditor/.test(combined)) {
    return PI_VOICE_CATALOG.Fenrir;
  }
  if (id === 'boardroom-desarrollador' || id === 'pi-architect' || /desarrollador|arquitect|developer|software|ingenier/.test(combined)) {
    return PI_VOICE_CATALOG.Puck;
  }
  if (id === 'boardroom-estratega-comercial' || id === 'pi-strategist' || /estratega|comercial|financier|negocio|ventas|marketing/.test(combined)) {
    return PI_VOICE_CATALOG.Kore;
  }
  if (id === 'boardroom-prompt-engineer' || id === 'pi-polyglot' || /prompt|pol[ií]glota|editor|comunicador|ux|dise[nñ]/.test(combined)) {
    return PI_VOICE_CATALOG.Zephyr;
  }
  if (id === 'pi-scientist' || /matem[aá]tic|cient[ií]fic|f[ií]sic|datos|data/.test(combined)) {
    return PI_VOICE_CATALOG.Fenrir;
  }
  if (id === 'pi-universal' || /universal/.test(combined)) {
    return PI_VOICE_CATALOG.Kore;
  }

  const seed = combined || 'piagent-default';
  const picked = PI_VOICE_IDS[stableHash(seed) % PI_VOICE_IDS.length];
  return PI_VOICE_CATALOG[picked];
}

export function mapGeminiVoiceToOpenAi(voiceName?: string): OpenAiVoiceId {
  if (voiceName && voiceName in PI_VOICE_CATALOG) {
    return PI_VOICE_CATALOG[voiceName as PiVoicePresetId].openaiVoice;
  }
  return 'nova';
}

import type { MemoryCategory } from './types.ts';

export interface LearnedCandidate {
  content: string;
  category: MemoryCategory;
  importance: number;
}

export interface TurnLearningContext {
  userMessage: string;
  assistantReply: string;
  cwd: string;
  toolSummaries: string[];
  providerLabel: string;
}

const PREFERENCE_PATTERNS: RegExp[] = [
  /\b(prefiero|siempre usa|no uses|evita usar|recuerda que|mi estilo es|me gusta que|responde siempre|en espa[nñ]ol|en ingl[eé]s|usa siempre|trabajamos con|mi proyecto usa|uso windows|uso linux|uso mac)\b/i,
];

const PROJECT_PATTERNS: RegExp[] = [
  /\b(mi proyecto|estoy construyendo|estamos desarrollando|el sistema es|la app es|el repo|la carpeta|mi empresa|mi negocio|se llama)\b/i,
];

function cleanSnippet(text: string, maxLen = 220): string {
  const normalized = (text || '').replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLen) return normalized;
  return `${normalized.slice(0, maxLen - 1).trim()}…`;
}

/**
 * Local zero-cost auto-learner that extracts durable preferences, project facts,
 * solved technical workflows, and verified tool outcomes to persist in the shared vault.
 */
export function extractTurnLearnings(ctx: TurnLearningContext): LearnedCandidate[] {
  const candidates: LearnedCandidate[] = [];
  const msg = (ctx.userMessage || '').trim();
  if (!msg || msg.length < 12) return candidates;

  // Skip ephemeral greetings or local menu words
  if (/^(hola|buenas|ok|gracias|si|sí|no|listo|dale|vale|salir|ayuda|config)$/i.test(msg)) {
    return candidates;
  }

  // 1. User preferences / explicit persistent instructions
  if (PREFERENCE_PATTERNS.some((re) => re.test(msg))) {
    candidates.push({
      content: `Preferencia del usuario: ${cleanSnippet(msg, 220)}`,
      category: 'preferencias',
      importance: 4,
    });
  } else if (PROJECT_PATTERNS.some((re) => re.test(msg))) {
    candidates.push({
      content: `Contexto de proyecto: ${cleanSnippet(msg, 220)}`,
      category: 'proyectos',
      importance: 3,
    });
  }

  // 2. Durable technical process learnings from executed tools
  const meaningfulTools = ctx.toolSummaries.filter(
    (s) =>
      /Editando|Escribiendo|Ejecutando|Eliminando|Rol cambiado|Modelo cambiado|Webservice|Credencial|Proxy|Buscando en web/i.test(
        s,
      ),
  );
  if (meaningfulTools.length > 0) {
    const compactTools = Array.from(new Set(meaningfulTools)).slice(0, 4).join('; ');
    const folderName = ctx.cwd.split(/[\\/]/).filter(Boolean).pop() || ctx.cwd;
    candidates.push({
      content: `Proceso CLI en "${folderName}": ante "${cleanSnippet(msg, 110)}" se ejecutó [${cleanSnippet(compactTools, 160)}].`,
      category: 'tecnico',
      importance: 3,
    });
  }

  // 3. Solution patterns when the reply references errors resolved or clear steps
  if (
    /\b(solucionado|resuelto|corregido|compila sin errores|verificad[oa]|funciona correctamente|listo para usar)\b/i.test(
      ctx.assistantReply,
    ) &&
    meaningfulTools.length > 0
  ) {
    candidates.push({
      content: `Solución verificada (${ctx.providerLabel}): ${cleanSnippet(msg, 110)} → ${cleanSnippet(ctx.assistantReply, 170)}`,
      category: 'conocimiento',
      importance: 4,
    });
  }

  return candidates.slice(0, 2);
}

/**
 * Records a lightweight reliability note when a model/provider returns transient 503/429 errors.
 */
export function buildProviderReliabilityLearning(
  providerLabel: string,
  statusOrKind: string,
): LearnedCandidate {
  return {
    content: `Fiabilidad de proveedor: ${cleanSnippet(providerLabel, 100)} presentó "${cleanSnippet(statusOrKind, 60)}" (preferir alternar de modelo o proveedor si persiste).`,
    category: 'adaptacion',
    importance: 2,
  };
}

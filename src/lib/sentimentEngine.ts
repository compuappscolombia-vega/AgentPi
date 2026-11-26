export type MessageSentiment =
  | 'positivo'
  | 'analitico'
  | 'empatico'
  | 'urgente'
  | 'critico'
  | 'neutral';

export interface SentimentMeta {
  id: MessageSentiment;
  label: string;
  description: string;
}

export const SENTIMENT_META: Record<MessageSentiment, SentimentMeta> = {
  positivo: {
    id: 'positivo',
    label: 'Positivo',
    description: 'Tono entusiasta, constructivo o de logro',
  },
  analitico: {
    id: 'analitico',
    label: 'Analítico',
    description: 'Tono técnico, lógico o estructurado',
  },
  empatico: {
    id: 'empatico',
    label: 'Cercano',
    description: 'Tono comprensivo, amable o reflexivo',
  },
  urgente: {
    id: 'urgente',
    label: 'Urgente',
    description: 'Tono de alerta, prioridad o precaución',
  },
  critico: {
    id: 'critico',
    label: 'Crítico',
    description: 'Tono de desacuerdo, frustración o falla',
  },
  neutral: {
    id: 'neutral',
    label: 'Neutral',
    description: 'Tono informativo equilibrado',
  },
};

const POSITIVE_TERMS = [
  'excelente', 'genial', 'perfecto', 'gracias', 'logrado', 'exito', 'maravilla',
  'fantastico', 'feliz', 'alegre', 'encanta', 'optimista', 'buenisimo', 'brillante',
  'great', 'awesome', 'excellent', 'thanks', 'thank', 'happy', 'love', 'wonderful',
  'success', 'perfect', 'brilliant', 'super', 'merci', 'parfait', 'obrigado', 'otimo',
];

const URGENT_TERMS = [
  'urgente', 'rapido', 'inmediato', 'ya', 'peligro', 'cuidado', 'alerta', 'advertencia',
  'riesgo', 'atencion', 'critico', 'emergencia', 'bloqueado', 'plazo', 'vence',
  'urgent', 'asap', 'immediately', 'warning', 'alert', 'risk', 'danger', 'deadline',
  'critical', 'caution', 'importante', 'prioridad',
];

const CRITICAL_TERMS = [
  'error', 'fallo', 'falla', 'mal', 'terrible', 'horrible', 'odio', 'frustrado',
  'imposible', 'roto', 'no funciona', 'problema', 'queja', 'molesto', 'peor', 'nunca',
  'fail', 'failed', 'broken', 'wrong', 'bad', 'hate', 'frustrated', 'issue', 'bug',
  'crash', 'cannot', 'unable', 'disappointed', 'terrible',
];

const EMPATHETIC_TERMS = [
  'entiendo', 'comprendo', 'lamento', 'apoyo', 'animo', 'tranquilo', 'calma', 'acompaño',
  'siento', 'paciencia', 'bienvenido', 'con gusto', 'encantado', 'ayudarte', 'cuidate',
  'understand', 'sorry', 'support', 'gladly', 'welcome', 'happy to help', 'care',
  'feeling', 'hope', 'gentle', 'empathy', 'reflexion', 'agradezco',
];

const ANALYTICAL_TERMS = [
  'arquitectura', 'algoritmo', 'datos', 'funcion', 'codigo', 'modelo', 'matriz',
  'sistema', 'metrica', 'latencia', 'estrategia', 'analisis', 'hipotesis', 'paso',
  'estructura', 'comparativa', 'formula', 'rendimiento', 'variable', 'protocolo',
  'architecture', 'algorithm', 'data', 'function', 'code', 'system', 'metric',
  'strategy', 'analysis', 'hypothesis', 'step', 'performance', 'benchmark',
];

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export function detectMessageSentiment(text: string): MessageSentiment {
  const clean = text.trim();
  if (!clean) return 'neutral';

  const norm = normalize(clean);
  const scores: Record<Exclude<MessageSentiment, 'neutral'>, number> = {
    positivo: 0,
    analitico: 0,
    empatico: 0,
    urgente: 0,
    critico: 0,
  };

  for (const term of POSITIVE_TERMS) {
    if (norm.includes(term)) scores.positivo += 1.4;
  }
  for (const term of URGENT_TERMS) {
    if (norm.includes(term)) scores.urgente += 1.6;
  }
  for (const term of CRITICAL_TERMS) {
    if (norm.includes(term)) scores.critico += 1.5;
  }
  for (const term of EMPATHETIC_TERMS) {
    if (norm.includes(term)) scores.empatico += 1.4;
  }
  for (const term of ANALYTICAL_TERMS) {
    if (norm.includes(term)) scores.analitico += 1.1;
  }

  // Structural cues
  if (/```/.test(clean) || /^\s*(\d+\.|-|\*)\s+/m.test(clean)) {
    scores.analitico += 1.3;
  }
  if (/!{2,}/.test(clean)) {
    scores.urgente += 1.0;
  } else if (/!/.test(clean) && scores.critico === 0 && scores.urgente === 0) {
    scores.positivo += 0.6;
  }

  let best: MessageSentiment = 'neutral';
  let topScore = 1.0; // Threshold to avoid noisy false positives

  (Object.keys(scores) as Array<Exclude<MessageSentiment, 'neutral'>>).forEach((key) => {
    if (scores[key] > topScore) {
      topScore = scores[key];
      best = key;
    }
  });

  return best;
}

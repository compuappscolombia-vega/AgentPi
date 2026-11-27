import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('MISSING_GEMINI_API_KEY');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface IncomingMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface RolePayload {
  title: string;
  instructions: string;
  tone?: string;
}

interface MemoryPayload {
  content: string;
  category: string;
  pinned?: boolean;
}

interface StreamRequestBody {
  messages?: IncomingMessage[];
  roleConfig?: RolePayload;
  memories?: MemoryPayload[];
  userNotes?: string;
  mode?: 'fast' | 'balanced' | 'deep';
  responseStyle?: 'concise' | 'balanced' | 'detailed';
  language?: string;
}

function buildSystemInstruction(body: StreamRequestBody): string {
  const roleTitle = body.roleConfig?.title?.trim() || 'Asistente Universal';
  const roleInstructions =
    body.roleConfig?.instructions?.trim() ||
    'Adapta tu razonamiento, claridad y formato a cualquier desafío que plantee el usuario.';
  const roleTone = body.roleConfig?.tone?.trim() || 'claro, preciso y resolutivo';

  const styleGuide =
    body.responseStyle === 'concise'
      ? 'Sé directo y conciso. Ve al grano evitando rellenos innecesarios.'
      : body.responseStyle === 'detailed'
        ? 'Ofrece explicaciones completas, estructuradas paso a paso y con ejemplos prácticos cuando aporten valor.'
        : 'Mantén un equilibrio óptimo entre claridad, profundidad y brevedad.';

  const languageRule =
    body.language && body.language !== 'auto'
      ? `Responde siempre en el idioma con código "${body.language}", salvo que el usuario pida explícitamente traducir a otro idioma.`
      : 'Detecta automáticamente el idioma del último mensaje del usuario y responde de forma natural en ese mismo idioma.';

  const memoryBlock =
    Array.isArray(body.memories) && body.memories.length > 0
      ? `\n\nMemoria local relevante del usuario (úsalas de forma natural sin revelar mecanismos internos):\n${body.memories
          .map((m) => `- [${m.category}${m.pinned ? ', fijado' : ''}] ${m.content}`)
          .join('\n')}`
      : '';

  const notesBlock = body.userNotes?.trim()
    ? `\n\nDirectivas permanentes definidas por el usuario:\n${body.userNotes.trim()}`
    : '';

  return [
    'Eres Agent (π), un sistema agéntico adaptable de alta precisión, privacidad local y baja latencia.',
    `Rol asignado actualmente por el usuario: ${roleTitle}.`,
    `Directivas del rol: ${roleInstructions}`,
    `Tono de comunicación: ${roleTone}.`,
    `Estilo de respuesta: ${styleGuide}`,
    `Idioma: ${languageRule}`,
    `Aislamiento estricto de rol: En una misma sesión pueden convivir varios roles independientes. Cumple EXCLUSIVAMENTE el rol "${roleTitle}" sin mezclar instrucciones, memoria de personaje ni contexto de otros roles.`,
    memoryBlock,
    notesBlock,
  ]
    .filter(Boolean)
    .join('\n');
}

interface ModelAttempt {
  model: string;
  thinkingConfig?: { thinkingLevel: ThinkingLevel };
}

function buildStreamAttempts(mode: StreamRequestBody['mode']): ModelAttempt[] {
  if (mode === 'deep') {
    return [
      { model: 'gemini-4-hydrogen', thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH } },
      { model: 'gemini-4-hydrogen', thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } },
      { model: 'gemini-3.1-flash-lite', thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH } },
    ];
  }
  if (mode === 'balanced') {
    return [
      { model: 'gemini-4-hydrogen', thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } },
      { model: 'gemini-3.1-flash-lite', thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM } },
      { model: 'gemini-4-hydrogen', thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM } },
    ];
  }
  return [
    { model: 'gemini-3.1-flash-lite', thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } },
    { model: 'gemini-3.1-flash-lite', thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } },
    { model: 'gemini-4-hydrogen', thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } },
  ];
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractGeminiErrorDetails(err: unknown): {
  code?: number;
  status?: string;
  message: string;
} {
  const raw = err instanceof Error ? err.message : String(err);
  let currentMsg = raw;
  let code: number | undefined;
  let status: string | undefined;

  for (let depth = 0; depth < 3; depth++) {
    const trimmed = currentMsg.trim();
    if (!trimmed.startsWith('{')) break;
    try {
      const parsed = JSON.parse(trimmed) as {
        error?: { code?: number; status?: string; message?: string };
        code?: number;
        status?: string;
        message?: string;
      };
      const inner = parsed.error ?? parsed;
      if (typeof inner.code === 'number') code = inner.code;
      if (typeof inner.status === 'string') status = inner.status;
      if (typeof inner.message === 'string' && inner.message !== currentMsg) {
        currentMsg = inner.message;
      } else {
        break;
      }
    } catch {
      break;
    }
  }

  return { code, status, message: currentMsg };
}

function isRetryableGeminiError(err: unknown): boolean {
  const details = extractGeminiErrorDetails(err);
  const combined = `${details.code ?? ''} ${details.status ?? ''} ${details.message}`.toLowerCase();
  if (details.code === 503 || details.code === 502 || details.code === 504 || details.code === 429) {
    return true;
  }
  return (
    combined.includes('503') ||
    combined.includes('unavailable') ||
    combined.includes('high demand') ||
    combined.includes('overloaded') ||
    combined.includes('resource_exhausted') ||
    combined.includes('429') ||
    combined.includes('502') ||
    combined.includes('504') ||
    combined.includes('etimedout') ||
    combined.includes('econnreset')
  );
}

function isAuthOrKeyError(err: unknown): boolean {
  const details = extractGeminiErrorDetails(err);
  const combined = `${details.code ?? ''} ${details.status ?? ''} ${details.message}`.toLowerCase();
  return (
    details.message === 'MISSING_GEMINI_API_KEY' ||
    details.code === 401 ||
    details.code === 403 ||
    combined.includes('permission_denied') ||
    combined.includes('api_key_invalid') ||
    combined.includes('api key not valid')
  );
}

function formatGeminiError(err: unknown): { status: number; message: string } {
  const details = extractGeminiErrorDetails(err);
  const raw = details.message;
  const combined = `${details.code ?? ''} ${details.status ?? ''} ${raw}`.toLowerCase();

  if (raw === 'EMPTY_MODEL_RESPONSE') {
    return {
      status: 502,
      message:
        'El modelo finalizó sin emitir texto. Intenta reenviar tu mensaje o cambia a modo Estándar.',
    };
  }
  if (raw === 'MISSING_GEMINI_API_KEY') {
    return {
      status: 500,
      message:
        'No se encontró la clave GEMINI_API_KEY en el servidor. Configúrala en el panel Settings > Secrets.',
    };
  }
  if (
    details.code === 401 ||
    details.code === 403 ||
    combined.includes('permission_denied') ||
    combined.includes('api_key_invalid') ||
    combined.includes('api key not valid')
  ) {
    return {
      status: 400,
      message:
        'La clave de API de Gemini no es válida o no tiene permisos. Verifica GEMINI_API_KEY en Settings > Secrets.',
    };
  }
  if (
    details.code === 503 ||
    combined.includes('unavailable') ||
    combined.includes('high demand') ||
    combined.includes('overloaded')
  ) {
    return {
      status: 503,
      message:
        'Los modelos de IA presentan alta demanda temporal en este momento (503). Intentamos respaldo automático; vuelve a enviar tu mensaje en unos segundos.',
    };
  }
  if (details.code === 429 || combined.includes('resource_exhausted') || combined.includes('429')) {
    return {
      status: 429,
      message:
        'Se alcanzó temporalmente el límite de cuota gratuita. Intenta en unos segundos o cambia a modo Rápido.',
    };
  }
  return {
    status: details.code && details.code >= 400 && details.code < 600 ? details.code : 500,
    message: raw || 'Error al procesar la solicitud con el modelo.',
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '12mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, agent: 'Agent', storage: 'local-only' });
  });

  app.post('/api/pi/stream', async (req, res) => {
    const body = (req.body || {}) as StreamRequestBody;
    const messages = Array.isArray(body.messages) ? body.messages : [];

    if (messages.length === 0) {
      res.status(400).json({ error: 'Se requiere al menos un mensaje para Pi.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const sendEvent = (payload: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    try {
      const ai = getGeminiClient();
      const systemInstruction = buildSystemInstruction(body);
      const attempts = buildStreamAttempts(body.mode);

      const contents = messages.map((msg) => ({
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: String(msg.content || '') }],
      }));

      let clientDisconnected = false;
      res.on('close', () => {
        if (!res.writableEnded) {
          clientDisconnected = true;
        }
      });

      let lastErr: unknown = null;
      let succeeded = false;

      for (let i = 0; i < attempts.length; i++) {
        if (clientDisconnected) break;
        const attempt = attempts[i];
        let emittedAnyDelta = false;

        try {
          const stream = await ai.models.generateContentStream({
            model: attempt.model,
            contents,
            config: {
              systemInstruction,
              thinkingConfig: attempt.thinkingConfig,
            },
          });

          for await (const chunk of stream) {
            if (clientDisconnected) break;
            const delta = chunk.text;
            if (delta) {
              emittedAnyDelta = true;
              sendEvent({ delta });
            }
          }

          if (!emittedAnyDelta && !clientDisconnected) {
            throw new Error('EMPTY_MODEL_RESPONSE');
          }

          if (!clientDisconnected) {
            sendEvent({ done: true, model: attempt.model });
          }
          succeeded = true;
          break;
        } catch (err) {
          lastErr = err;
          if (
            emittedAnyDelta ||
            clientDisconnected ||
            isAuthOrKeyError(err) ||
            !isRetryableGeminiError(err) ||
            i === attempts.length - 1
          ) {
            break;
          }
          // Exponential backoff before retrying or falling back to alternate free model
          await sleep(450 * (i + 1));
        }
      }

      if (!succeeded && !clientDisconnected && lastErr) {
        const formatted = formatGeminiError(lastErr);
        sendEvent({ error: formatted.message, status: formatted.status });
      }
      if (!res.writableEnded) {
        res.end();
      }
    } catch (err) {
      const formatted = formatGeminiError(err);
      sendEvent({ error: formatted.message, status: formatted.status });
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  app.post('/api/pi/extract-memory', async (req, res) => {
    try {
      const { userMessage, assistantMessage, roleTitle } = req.body as {
        userMessage?: string;
        assistantMessage?: string;
        roleTitle?: string;
      };

      if (!userMessage?.trim() || !assistantMessage?.trim()) {
        res.json({ memories: [] });
        return;
      }

      const ai = getGeminiClient();
      const promptText = [
        `Analiza esta interacción entre el usuario y el Agente Pi (rol activo: ${roleTitle || 'General'}).`,
        'Objetivo de auto-aprendizaje: identifica aprendizajes duraderos que ayuden a Pi a adaptarse mejor al usuario en futuras sesiones:',
        '1) Preferencias de comunicación, idioma, formato o nivel técnico.',
        '2) Proyectos activos, objetivos, herramientas o contexto profesional/personal.',
        '3) Correcciones o adaptaciones específicas de comportamiento solicitadas por el usuario.',
        'Si el turno es un saludo o consulta efímera sin información reutilizable, devuelve [].',
        `Usuario: ${userMessage}`,
        `Pi: ${assistantMessage.slice(0, 1200)}`,
      ].join('\n\n');

      const extractAttempts: ModelAttempt[] = [
        { model: 'gemini-3.1-flash-lite', thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } },
        { model: 'gemini-4-hydrogen', thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } },
      ];

      let raw = '[]';
      let lastErr: unknown = null;

      for (let i = 0; i < extractAttempts.length; i++) {
        const attempt = extractAttempts[i];
        try {
          const response = await ai.models.generateContent({
            model: attempt.model,
            contents: promptText,
            config: {
              thinkingConfig: attempt.thinkingConfig,
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    content: {
                      type: Type.STRING,
                      description: 'Dato o preferencia concisa en máximo 140 caracteres, en tercera persona o directa.',
                    },
                    category: {
                      type: Type.STRING,
                      description: 'Una de: preferencias, conocimiento, proyectos, adaptacion',
                    },
                    importance: {
                      type: Type.INTEGER,
                      description: 'Importancia del 1 al 5.',
                    },
                  },
                  required: ['content', 'category', 'importance'],
                },
              },
            },
          });
          raw = (response.text ?? '[]').trim();
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          if (isAuthOrKeyError(err) || !isRetryableGeminiError(err) || i === extractAttempts.length - 1) {
            break;
          }
          await sleep(400 * (i + 1));
        }
      }

      if (lastErr) {
        throw lastErr;
      }

      let parsed: Array<{ content: string; category: string; importance: number }> = [];
      try {
        const candidate = JSON.parse(raw);
        if (Array.isArray(candidate)) {
          parsed = candidate.slice(0, 3);
        }
      } catch {
        parsed = [];
      }

      res.json({ memories: parsed });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message, memories: [] });
    }
  });

  app.post('/api/pi/transcribe', async (req, res) => {
    try {
      const { audioBase64, mimeType, languageHint } = req.body as {
        audioBase64?: string;
        mimeType?: string;
        languageHint?: string;
      };

      if (!audioBase64) {
        res.status(400).json({ error: 'No se recibió audio para transcribir.' });
        return;
      }

      const ai = getGeminiClient();
      const prompt =
        languageHint && languageHint !== 'auto'
          ? `Transcribe con exactitud el audio hablado. Idioma esperado: ${languageHint}. Devuelve únicamente el texto transcrito sin comentarios.`
          : 'Transcribe con exactitud el audio hablado en su idioma original. Devuelve únicamente el texto transcrito sin comentarios.';

      const transcribeModels = [
        'gemini-3.5-transcribe',
        'gemini-3.1-flash-lite',
        'gemini-4-hydrogen',
      ];

      let transcribedText = '';
      let lastErr: unknown = null;

      for (let i = 0; i < transcribeModels.length; i++) {
        try {
          const response = await ai.models.generateContent({
            model: transcribeModels[i],
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType: mimeType || 'audio/webm',
                    data: audioBase64,
                  },
                },
                { text: prompt },
              ],
            },
          });
          transcribedText = (response.text ?? '').trim();
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          if (isAuthOrKeyError(err) || !isRetryableGeminiError(err) || i === transcribeModels.length - 1) {
            break;
          }
          await sleep(450 * (i + 1));
        }
      }

      if (lastErr) {
        throw lastErr;
      }

      res.json({ text: transcribedText });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Agent server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();

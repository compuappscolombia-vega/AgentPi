import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'path';
import tls from 'node:tls';
import { fileURLToPath } from 'url';
import zlib from 'node:zlib';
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

interface IncomingAttachment {
  name?: string;
  mimeType?: string;
  kind?: 'image' | 'pdf' | 'text' | 'csv';
  base64Data?: string;
  textContent?: string;
  previewMeta?: string;
}

interface IncomingMessage {
  role: 'user' | 'assistant';
  content: string;
  attachments?: IncomingAttachment[];
}

const ALLOWED_INLINE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'application/pdf',
]);

function extractPdfTextFallback(base64Data?: string): string {
  if (!base64Data || base64Data.length > 16_000_000) return '';
  try {
    const buf = Buffer.from(base64Data, 'base64');
    const chunks: string[] = [];
    const decodePdfString = (s: string) =>
      s
        .replace(/\\n/g, '\n')
        .replace(/\\r/g, '\r')
        .replace(/\\t/g, '\t')
        .replace(/\\\(/g, '(')
        .replace(/\\\)/g, ')')
        .replace(/\\\\/g, '\\');

    const collectTextOperators = (src: string) => {
      const litRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*(?:Tj|'|")/g;
      let m: RegExpExecArray | null;
      while ((m = litRegex.exec(src)) !== null) {
        const cleaned = decodePdfString(m[1]).trim();
        if (cleaned) chunks.push(cleaned);
      }
      const arrRegex = /\[((?:[^[\]]|\([^)]*\))*)\]\s*TJ/g;
      while ((m = arrRegex.exec(src)) !== null) {
        const inner = m[1];
        const partRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
        let pm: RegExpExecArray | null;
        let line = '';
        while ((pm = partRegex.exec(inner)) !== null) {
          line += decodePdfString(pm[1]);
        }
        if (line.trim()) chunks.push(line.trim());
      }
    };

    const latin = buf.toString('latin1');
    const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
    let sm: RegExpExecArray | null;
    let scannedStreams = 0;
    while ((sm = streamRegex.exec(latin)) !== null && scannedStreams < 80) {
      scannedStreams++;
      const rawStream = Buffer.from(sm[1], 'latin1');
      let textSource = '';
      try {
        textSource = zlib.inflateSync(rawStream).toString('latin1');
      } catch {
        textSource = rawStream.toString('latin1');
      }
      if (textSource.includes('Tj') || textSource.includes('TJ')) {
        collectTextOperators(textSource);
      }
      if (chunks.join(' ').length > 24000) break;
    }

    if (chunks.length === 0) {
      collectTextOperators(latin);
    }

    return chunks.join(' ').replace(/\s+/g, ' ').trim().slice(0, 24000);
  } catch {
    return '';
  }
}

function buildTextAndImagePayloadFromAttachments(msg: IncomingMessage): {
  text: string;
  images: Array<{ mimeType: string; base64Data: string }>;
} {
  const baseText = String(msg.content || '');
  const attachments = Array.isArray(msg.attachments) ? msg.attachments.slice(0, 5) : [];
  if (attachments.length === 0) {
    return { text: baseText, images: [] };
  }

  const extraBlocks: string[] = [];
  const images: Array<{ mimeType: string; base64Data: string }> = [];

  for (const att of attachments) {
    const safeName = String(att.name || 'archivo').slice(0, 180);
    const kind = att.kind || 'text';
    const mime = String(att.mimeType || '').toLowerCase();

    if (
      kind === 'image' &&
      att.base64Data &&
      att.base64Data.length <= 16_000_000 &&
      ALLOWED_INLINE_MIMES.has(mime) &&
      mime.startsWith('image/')
    ) {
      images.push({ mimeType: mime, base64Data: att.base64Data });
      extraBlocks.push(`[Imagen adjunta: ${safeName}]`);
    } else if ((kind === 'text' || kind === 'csv') && att.textContent) {
      extraBlocks.push(
        `[Archivo adjunto: ${safeName} (${kind.toUpperCase()}${att.previewMeta ? ` · ${att.previewMeta}` : ''})]\n\`\`\`\n${String(att.textContent).slice(0, 120000)}\n\`\`\``,
      );
    } else if (kind === 'pdf') {
      const extracted = extractPdfTextFallback(att.base64Data);
      if (extracted) {
        extraBlocks.push(
          `[Documento PDF adjunto: ${safeName}]\nContenido extraído:\n\`\`\`\n${extracted}\n\`\`\``,
        );
      } else {
        extraBlocks.push(
          `[Documento PDF adjunto: ${safeName}${att.previewMeta ? ` (${att.previewMeta})` : ''} — PDF escaneado o sin capa de texto extraíble directamente en este motor; para análisis visual completo de PDFs usa el motor Gemini]`,
        );
      }
    }
  }

  const combinedText = [
    ...extraBlocks,
    baseText || 'Analiza los archivos adjuntos.',
  ]
    .filter(Boolean)
    .join('\n\n');

  return { text: combinedText, images };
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
    'Formato de código: Cuando generes código de programación, scripts, consultas SQL, configuraciones JSON/YAML o comandos de terminal, colócalo siempre en bloques Markdown con triple acento grave y su lenguaje (ej. ```python) separados del texto explicativo.',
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
  app.use(express.json({ limit: '30mb' }));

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

      const contents = messages.map((msg) => {
        const parts: Array<
          { text: string } | { inlineData: { mimeType: string; data: string } }
        > = [];
        const attachments = Array.isArray(msg.attachments)
          ? msg.attachments.slice(0, 5)
          : [];

        for (const att of attachments) {
          const safeName = String(att.name || 'archivo').slice(0, 180);
          const mime = String(att.mimeType || '').toLowerCase();
          if (
            (att.kind === 'image' || att.kind === 'pdf') &&
            att.base64Data &&
            att.base64Data.length <= 16_000_000 &&
            ALLOWED_INLINE_MIMES.has(mime)
          ) {
            parts.push({
              inlineData: {
                mimeType: mime,
                data: att.base64Data,
              },
            });
            parts.push({
              text: `[Archivo adjunto ${att.kind === 'pdf' ? 'PDF' : 'imagen'}: ${safeName}]`,
            });
          } else if ((att.kind === 'text' || att.kind === 'csv') && att.textContent) {
            parts.push({
              text: `[Archivo adjunto: ${safeName} (${att.kind.toUpperCase()}${att.previewMeta ? ` · ${att.previewMeta}` : ''})]\n\`\`\`\n${String(att.textContent).slice(0, 120000)}\n\`\`\``,
            });
          } else if (att.kind === 'pdf') {
            parts.push({
              text: `[Documento PDF adjunto previamente en el historial: ${safeName}]`,
            });
          }
        }

        const textContent = String(msg.content || '').trim();
        if (textContent || parts.length === 0) {
          parts.push({
            text:
              textContent ||
              (attachments.length > 0 ? 'Analiza los archivos adjuntos.' : ''),
          });
        }

        return {
          role: msg.role === 'assistant' ? 'model' : 'user',
          parts,
        };
      });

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
                      description: 'Una de: preferencias, conocimiento, tecnico, proyectos, adaptacion',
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

  function isBlockedMetadataHost(host: string): boolean {
    const h = host.toLowerCase().replace(/^\[|\]$/g, '');
    return (
      h === 'metadata.google.internal' ||
      h === 'metadata' ||
      h === '169.254.169.254' ||
      h.startsWith('169.254.') ||
      h === '0.0.0.0' ||
      h === '::'
    );
  }

  function isPrivateOrLoopbackIpOrHost(host: string): boolean {
    const h = host.toLowerCase().replace(/^\[|\]$/g, '');
    if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.local')) {
      return true;
    }
    if (net.isIPv4(h)) {
      const parts = h.split('.').map(Number);
      if (parts[0] === 127 || parts[0] === 10 || parts[0] === 0) return true;
      if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
      if (parts[0] === 192 && parts[1] === 168) return true;
      if (parts[0] === 169 && parts[1] === 254) return true;
    }
    if (net.isIPv6(h)) {
      if (h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80:')) {
        return true;
      }
    }
    return false;
  }

  function validateOutboundUrl(
    rawUrl: string | undefined,
    fallbackUrl: string,
    allowLocalNetwork: boolean,
  ):
    | { ok: true; url: string; parsed: URL; isV1: boolean; isLoopback: boolean }
    | { ok: false; error: string } {
    const candidate = (rawUrl || fallbackUrl).trim().replace(/\/+$/, '');
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { ok: false, error: 'La URL debe usar protocolo http:// o https://.' };
      }
      if (parsed.username || parsed.password) {
        return { ok: false, error: 'No incluyas credenciales directamente en la URL.' };
      }
      if (isBlockedMetadataHost(parsed.hostname)) {
        return { ok: false, error: 'Host de destino bloqueado por política de seguridad.' };
      }
      const isPrivate = isPrivateOrLoopbackIpOrHost(parsed.hostname);
      if (isPrivate && !allowLocalNetwork) {
        return {
          ok: false,
          error:
            'El servidor en la nube no puede alcanzar hosts locales/privados. Ejecuta Agent en local (npm run dev), usa un túnel HTTPS público o el modo Navegador.',
        };
      }
      const host = parsed.hostname.toLowerCase();
      const isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '::1';
      const isV1 = parsed.pathname.replace(/\/+$/, '').endsWith('/v1');
      return { ok: true, url: candidate, parsed, isV1, isLoopback };
    } catch {
      return { ok: false, error: 'URL de endpoint no válida.' };
    }
  }

  function resolveProxyUrl(
    rawProxyUrl: string | undefined,
    allowLocalNetwork: boolean,
  ): { ok: true; url: string | null } | { ok: false; error: string } {
    const candidate = (
      rawProxyUrl ||
      process.env.CORPORATE_PROXY_URL ||
      process.env.HTTPS_PROXY ||
      process.env.HTTP_PROXY ||
      ''
    )
      .trim()
      .replace(/\/+$/, '');

    if (!candidate) return { ok: true, url: null };

    const check = validateOutboundUrl(candidate, candidate, allowLocalNetwork);
    if (!check.ok) {
      return { ok: false, error: `Proxy corporativo inválido: ${check.error}` };
    }
    return { ok: true, url: check.url };
  }

  function sanitizeCustomHeader(
    headerName?: string,
    headerValue?: string,
  ): Record<string, string> {
    const cleanName = (headerName || '').trim();
    const cleanVal = (headerValue || '').replace(/[\r\n]/g, '').trim();
    if (!cleanName || !cleanVal) return {};
    if (!/^[a-zA-Z0-9-]+$/.test(cleanName)) return {};
    const lower = cleanName.toLowerCase();
    if (
      lower === 'host' ||
      lower === 'cookie' ||
      lower === 'authorization' ||
      lower === 'content-length' ||
      lower === 'transfer-encoding' ||
      lower === 'connection'
    ) {
      return {};
    }
    return { [cleanName]: cleanVal.slice(0, 300) };
  }

  function buildOllamaHeaders(
    includeContentType = true,
    customHeader?: Record<string, string>,
  ): Record<string, string> {
    const headers: Record<string, string> = { ...(customHeader || {}) };
    if (includeContentType) {
      headers['Content-Type'] = 'application/json';
    }
    const apiKey = process.env.OLLAMA_API_KEY?.trim();
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }
    return headers;
  }

  function buildWebserviceHeaders(
    includeContentType = true,
    customHeader?: Record<string, string>,
  ): Record<string, string> {
    const headers: Record<string, string> = { ...(customHeader || {}) };
    if (includeContentType) {
      headers['Content-Type'] = 'application/json';
    }
    const apiKey = (
      process.env.WEBSERVICE_API_KEY ||
      process.env.OLLAMA_API_KEY ||
      ''
    ).trim();
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }
    return headers;
  }

  function isRequestLocal(req: express.Request): boolean {
    const host = (req.hostname || req.headers.host || '').toLowerCase();
    return host.startsWith('localhost') || host.startsWith('127.0.0.1');
  }

  interface OutboundResponse {
    ok: boolean;
    status: number;
    body: ReadableStream<Uint8Array> | null;
    text: () => Promise<string>;
    json: <T = unknown>() => Promise<T>;
  }

  async function outboundRequest(
    targetUrl: string,
    options: {
      method?: 'GET' | 'POST';
      headers?: Record<string, string>;
      body?: string;
      signal?: AbortSignal;
      proxyUrl?: string | null;
    },
  ): Promise<OutboundResponse> {
    const proxyUrl = options.proxyUrl?.trim();
    if (!proxyUrl) {
      const res = await fetch(targetUrl, {
        method: options.method || 'GET',
        headers: options.headers,
        body: options.body,
        signal: options.signal,
      });
      return {
        ok: res.ok,
        status: res.status,
        body: res.body,
        text: () => res.text(),
        json: <T = unknown>() => res.json() as Promise<T>,
      };
    }

    const parsedTarget = new URL(targetUrl);
    const parsedProxy = new URL(proxyUrl);
    const proxyPort =
      Number(parsedProxy.port) || (parsedProxy.protocol === 'https:' ? 443 : 80);
    const targetPort =
      Number(parsedTarget.port) || (parsedTarget.protocol === 'https:' ? 443 : 80);

    const openProxyStream = async (): Promise<http.IncomingMessage> => {
      if (parsedTarget.protocol === 'http:') {
        return new Promise((resolve, reject) => {
          const client = parsedProxy.protocol === 'https:' ? https : http;
          const reqOpts: http.RequestOptions = {
            host: parsedProxy.hostname,
            port: proxyPort,
            method: options.method || 'GET',
            path: targetUrl,
            headers: {
              ...(options.headers || {}),
              Host: parsedTarget.host,
            },
          };
          const req = client.request(reqOpts, (res) => resolve(res));
          const onAbort = () => req.destroy(new Error('AbortError'));
          if (options.signal?.aborted) {
            onAbort();
            return;
          }
          options.signal?.addEventListener('abort', onAbort, { once: true });
          req.on('error', reject);
          req.on('close', () => options.signal?.removeEventListener('abort', onAbort));
          if (options.body) req.write(options.body);
          req.end();
        });
      }

      // HTTPS target over HTTP/HTTPS CONNECT tunnel
      const tunnelSocket = await new Promise<net.Socket>((resolve, reject) => {
        const client = parsedProxy.protocol === 'https:' ? https : http;
        const connectReq = client.request({
          host: parsedProxy.hostname,
          port: proxyPort,
          method: 'CONNECT',
          path: `${parsedTarget.hostname}:${targetPort}`,
          headers: {
            Host: `${parsedTarget.hostname}:${targetPort}`,
          },
        });
        const onAbort = () => connectReq.destroy(new Error('AbortError'));
        if (options.signal?.aborted) {
          onAbort();
          return;
        }
        options.signal?.addEventListener('abort', onAbort, { once: true });
        connectReq.on('connect', (connectRes, socket) => {
          options.signal?.removeEventListener('abort', onAbort);
          if (connectRes.statusCode !== 200) {
            socket.destroy();
            reject(
              new Error(
                `El proxy corporativo rechazó el túnel CONNECT (${connectRes.statusCode}).`,
              ),
            );
            return;
          }
          resolve(socket);
        });
        connectReq.on('error', (err) => {
          options.signal?.removeEventListener('abort', onAbort);
          reject(err);
        });
        connectReq.end();
      });

      return new Promise((resolve, reject) => {
        const req = https.request(
          {
            hostname: parsedTarget.hostname,
            port: targetPort,
            path: `${parsedTarget.pathname}${parsedTarget.search}`,
            method: options.method || 'GET',
            headers: {
              ...(options.headers || {}),
              Host: parsedTarget.host,
            },
            createConnection: () =>
              tls.connect({
                socket: tunnelSocket,
                servername: parsedTarget.hostname,
              }),
          },
          (res) => resolve(res),
        );
        const onAbort = () => req.destroy(new Error('AbortError'));
        if (options.signal?.aborted) {
          onAbort();
          return;
        }
        options.signal?.addEventListener('abort', onAbort, { once: true });
        req.on('error', (err) => {
          tunnelSocket.destroy();
          reject(err);
        });
        req.on('close', () => options.signal?.removeEventListener('abort', onAbort));
        if (options.body) req.write(options.body);
        req.end();
      });
    };

    const incoming = await openProxyStream();
    const status = incoming.statusCode || 500;
    const ok = status >= 200 && status < 300;

    const webStream = new ReadableStream<Uint8Array>({
      start(controller) {
        incoming.on('data', (chunk: Buffer) => {
          controller.enqueue(new Uint8Array(chunk));
        });
        incoming.on('end', () => controller.close());
        incoming.on('error', (err) => controller.error(err));
      },
      cancel() {
        incoming.destroy();
      },
    });

    const readAllText = async (): Promise<string> => {
      const reader = webStream.getReader();
      const decoder = new TextDecoder();
      let acc = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        acc += decoder.decode(value, { stream: true });
      }
      acc += decoder.decode();
      return acc;
    };

    return {
      ok,
      status,
      body: webStream,
      text: readAllText,
      json: async <T = unknown>() => JSON.parse(await readAllText()) as T,
    };
  }

  app.post('/api/ollama/probe', async (req, res) => {
    const body = (req.body || {}) as {
      baseUrl?: string;
      proxyUrl?: string;
      customHeaderName?: string;
      customHeaderValue?: string;
    };
    const allowLocal = isRequestLocal(req);
    const target = validateOutboundUrl(
      body.baseUrl,
      process.env.OLLAMA_BASE_URL || 'http://localhost:11434',
      allowLocal,
    );
    const proxyResolved = resolveProxyUrl(body.proxyUrl, allowLocal);
    const hasApiKey = Boolean(process.env.OLLAMA_API_KEY?.trim());

    if (!target.ok) {
      res.status(400).json({
        ok: false,
        endpoint: body.baseUrl || '',
        latencyMs: 0,
        models: [],
        via: 'server-proxy',
        hasApiKey,
        error: target.error,
      });
      return;
    }

    if (!proxyResolved.ok) {
      res.status(400).json({
        ok: false,
        endpoint: target.url,
        latencyMs: 0,
        models: [],
        via: 'server-proxy',
        hasApiKey,
        error: proxyResolved.error,
      });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const startedAt = Date.now();
    const customHdr = sanitizeCustomHeader(body.customHeaderName, body.customHeaderValue);

    try {
      const headers = buildOllamaHeaders(false, customHdr);
      if (target.isV1) {
        const modelsRes = await outboundRequest(`${target.url}/models`, {
          method: 'GET',
          headers,
          signal: controller.signal,
          proxyUrl: proxyResolved.url,
        });
        const latencyMs = Math.max(1, Date.now() - startedAt);
        if (!modelsRes.ok) {
          throw new Error(`El endpoint OpenAI-compatible respondió ${modelsRes.status}.`);
        }
        const payload = await modelsRes.json<{ data?: Array<{ id?: string }> }>();
        const models = (payload.data || [])
          .map((m) => (m.id || '').trim())
          .filter(Boolean)
          .map((name) => ({ name }));
        res.json({
          ok: true,
          endpoint: target.url,
          latencyMs,
          models,
          via: 'server-proxy',
          proxyActive: Boolean(proxyResolved.url),
          hasApiKey,
        });
        return;
      }

      const [tagsRes, versionRes] = await Promise.allSettled([
        outboundRequest(`${target.url}/api/tags`, {
          method: 'GET',
          headers,
          signal: controller.signal,
          proxyUrl: proxyResolved.url,
        }),
        outboundRequest(`${target.url}/api/version`, {
          method: 'GET',
          headers,
          signal: controller.signal,
          proxyUrl: proxyResolved.url,
        }),
      ]);

      const latencyMs = Math.max(1, Date.now() - startedAt);
      if (tagsRes.status === 'rejected') {
        throw tagsRes.reason;
      }
      if (!tagsRes.value.ok) {
        throw new Error(`Ollama respondió con estado ${tagsRes.value.status}.`);
      }

      const tagsData = await tagsRes.value.json<{
        models?: Array<{
          name?: string;
          model?: string;
          size?: number;
          modified_at?: string;
          remote_host?: string;
          remote_model?: string;
          details?: {
            parameter_size?: string;
            quantization_level?: string;
            family?: string;
          };
        }>;
      }>();

      const isCloudEndpoint = target.url.toLowerCase().includes('ollama.com');
      const seen = new Set<string>();
      const models = [];
      for (const m of tagsData.models || []) {
        const name = (m.name || m.model || '').trim();
        if (!name || seen.has(name)) continue;
        seen.add(name);
        const isCloudPaid = Boolean(
          isCloudEndpoint ||
            m.remote_host ||
            m.remote_model ||
            /(:|-)cloud$/i.test(name),
        );
        models.push({
          name,
          sizeBytes: typeof m.size === 'number' ? m.size : undefined,
          parameterSize: m.details?.parameter_size,
          quantization: m.details?.quantization_level,
          family: m.details?.family,
          modifiedAt: m.modified_at,
          isCloudPaid,
        });
      }

      let version: string | undefined;
      if (versionRes.status === 'fulfilled' && versionRes.value.ok) {
        try {
          const vData = await versionRes.value.json<{ version?: string }>();
          if (vData.version) version = vData.version;
        } catch {
          // ignore
        }
      }

      res.json({
        ok: true,
        endpoint: target.url,
        latencyMs,
        version,
        models,
        via: 'server-proxy',
        proxyActive: Boolean(proxyResolved.url),
        hasApiKey,
      });
    } catch (err) {
      const latencyMs = Math.max(1, Date.now() - startedAt);
      const rawMsg = err instanceof Error ? err.message : String(err);
      let friendly = rawMsg;

      if ((err as Error).name === 'AbortError' || rawMsg === 'AbortError') {
        friendly = `Tiempo de espera agotado al consultar Ollama en ${target.url}.`;
      } else if (target.isLoopback && !allowLocal) {
        friendly =
          'El servidor de esta vista previa corre en la nube y no puede ver tu localhost:11434 directamente. Usa modo "Navegador" con OLLAMA_ORIGINS="*", expón un túnel HTTPS hacia Ollama o ejecuta la app en tu PC (npm run dev).';
      }

      res.json({
        ok: false,
        endpoint: target.url,
        latencyMs,
        models: [],
        via: 'server-proxy',
        proxyActive: Boolean(proxyResolved.url),
        hasApiKey,
        error: friendly,
      });
    } finally {
      clearTimeout(timer);
    }
  });

  app.post('/api/ollama/chat', async (req, res) => {
    const body = (req.body || {}) as StreamRequestBody & {
      baseUrl?: string;
      model?: string;
      proxyUrl?: string;
      customHeaderName?: string;
      customHeaderValue?: string;
    };
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const allowLocal = isRequestLocal(req);
    const target = validateOutboundUrl(
      body.baseUrl,
      process.env.OLLAMA_BASE_URL || 'http://localhost:11434',
      allowLocal,
    );
    const proxyResolved = resolveProxyUrl(body.proxyUrl, allowLocal);
    const model = (body.model || 'llama3.2').trim() || 'llama3.2';

    if (messages.length === 0) {
      res.status(400).json({ error: 'Se requiere al menos un mensaje para Ollama.' });
      return;
    }
    if (!target.ok) {
      res.status(400).json({ error: target.error });
      return;
    }
    if (!proxyResolved.ok) {
      res.status(400).json({ error: proxyResolved.error });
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

    const upstreamAbort = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        upstreamAbort.abort();
      }
    });

    try {
      const systemInstruction = buildSystemInstruction(body);
      const chatMessages = [
        { role: 'system', content: systemInstruction },
        ...messages.map((m) => {
          const role = m.role === 'assistant' ? 'assistant' : 'user';
          const built = buildTextAndImagePayloadFromAttachments(m);
          if (target.isV1 && built.images.length > 0) {
            return {
              role,
              content: [
                { type: 'text', text: built.text },
                ...built.images.map((img) => ({
                  type: 'image_url',
                  image_url: { url: `data:${img.mimeType};base64,${img.base64Data}` },
                })),
              ],
            };
          }
          return {
            role,
            content: built.text,
            ...(built.images.length > 0
              ? { images: built.images.map((img) => img.base64Data) }
              : {}),
          };
        }),
      ];

      const endpoint = target.isV1
        ? `${target.url}/chat/completions`
        : `${target.url}/api/chat`;
      const customHdr = sanitizeCustomHeader(body.customHeaderName, body.customHeaderValue);

      const upstreamRes = await outboundRequest(endpoint, {
        method: 'POST',
        headers: buildOllamaHeaders(true, customHdr),
        signal: upstreamAbort.signal,
        proxyUrl: proxyResolved.url,
        body: JSON.stringify({
          model,
          stream: true,
          messages: chatMessages,
        }),
      });

      if (!upstreamRes.ok || !upstreamRes.body) {
        const errText = await upstreamRes.text().catch(() => '');
        let parsedErr = errText;
        try {
          const parsed = JSON.parse(errText) as { error?: string | { message?: string } };
          if (typeof parsed.error === 'string') parsedErr = parsed.error;
          else if (parsed.error?.message) parsedErr = parsed.error.message;
        } catch {
          // keep raw
        }
        throw new Error(parsedErr || `Ollama respondió con estado ${upstreamRes.status}.`);
      }

      const reader = upstreamRes.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let emittedAny = false;

      const processChunkLine = (rawLine: string) => {
        const trimmed = rawLine.trim();
        if (!trimmed) return;
        const jsonPart = trimmed.startsWith('data:')
          ? trimmed.slice(5).trim()
          : trimmed;
        if (!jsonPart || jsonPart === '[DONE]') return;

        const parsed = JSON.parse(jsonPart) as {
          error?: string | { message?: string };
          message?: { content?: string };
          choices?: Array<{ delta?: { content?: string } }>;
        };
        if (parsed.error) {
          const msg =
            typeof parsed.error === 'string'
              ? parsed.error
              : parsed.error.message || 'Error en Ollama.';
          throw new Error(msg);
        }
        const delta =
          parsed.message?.content ?? parsed.choices?.[0]?.delta?.content ?? '';
        if (delta) {
          emittedAny = true;
          sendEvent({ delta });
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          processChunkLine(line);
        }
      }

      if (buffer.trim()) {
        processChunkLine(buffer);
      }

      if (!emittedAny && !upstreamAbort.signal.aborted) {
        throw new Error('Ollama finalizó sin devolver contenido.');
      }

      if (!upstreamAbort.signal.aborted) {
        sendEvent({ done: true, model: `ollama/${model}` });
      }
      if (!res.writableEnded) res.end();
    } catch (err) {
      if (!upstreamAbort.signal.aborted) {
        const msg =
          target.isLoopback && !allowLocal
            ? 'No se pudo alcanzar tu localhost:11434 desde el servidor en la nube. Cambia a modo "Navegador" (con OLLAMA_ORIGINS="*"), usa un túnel HTTPS o ejecuta Agent localmente.'
            : err instanceof Error
              ? err.message
              : 'Error al consultar Ollama.';
        sendEvent({ error: msg });
      }
      if (!res.writableEnded) res.end();
    }
  });

  app.post('/api/ollama/extract-memory', async (req, res) => {
    try {
      const {
        baseUrl,
        model,
        proxyUrl,
        customHeaderName,
        customHeaderValue,
        userMessage,
        assistantMessage,
        roleTitle,
      } = req.body as {
        baseUrl?: string;
        model?: string;
        proxyUrl?: string;
        customHeaderName?: string;
        customHeaderValue?: string;
        userMessage?: string;
        assistantMessage?: string;
        roleTitle?: string;
      };
      if (!userMessage?.trim() || !assistantMessage?.trim()) {
        res.json({ memories: [] });
        return;
      }
      const allowLocal = isRequestLocal(req);
      const target = validateOutboundUrl(
        baseUrl,
        process.env.OLLAMA_BASE_URL || 'http://localhost:11434',
        allowLocal,
      );
      const proxyResolved = resolveProxyUrl(proxyUrl, allowLocal);
      if (!target.ok || !proxyResolved.ok) {
        res.json({ memories: [] });
        return;
      }
      const safeModel = (model || 'llama3.2').trim() || 'llama3.2';
      const promptText = [
        `Analiza esta interacción entre el usuario y el Agente Pi (rol activo: ${roleTitle || 'General'}).`,
        'Devuelve exclusivamente un JSON con formato {"memories": [{"content": "...", "category": "preferencias|conocimiento|tecnico|proyectos|adaptacion", "importance": 1..5}]}.',
        'Si no hay aprendizajes duraderos o preferencias útiles, devuelve {"memories": []}.',
        `Usuario: ${userMessage}`,
        `Pi: ${assistantMessage.slice(0, 1200)}`,
      ].join('\n\n');

      const endpoint = target.isV1
        ? `${target.url}/chat/completions`
        : `${target.url}/api/chat`;
      const customHdr = sanitizeCustomHeader(customHeaderName, customHeaderValue);

      const upstreamRes = await outboundRequest(endpoint, {
        method: 'POST',
        headers: buildOllamaHeaders(true, customHdr),
        proxyUrl: proxyResolved.url,
        body: JSON.stringify({
          model: safeModel,
          stream: false,
          ...(target.isV1 ? {} : { format: 'json' }),
          messages: [{ role: 'user', content: promptText }],
        }),
      });

      if (!upstreamRes.ok) {
        res.json({ memories: [] });
        return;
      }

      const data = await upstreamRes.json<{
        message?: { content?: string };
        choices?: Array<{ message?: { content?: string } }>;
      }>();
      const raw = (
        data.message?.content ??
        data.choices?.[0]?.message?.content ??
        '{}'
      ).trim();
      const parsed = JSON.parse(raw) as
        | { memories?: Array<{ content: string; category: string; importance: number }> }
        | Array<{ content: string; category: string; importance: number }>;
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.memories)
          ? parsed.memories
          : [];
      res.json({
        memories: list
          .filter((m) => typeof m?.content === 'string' && m.content.trim().length > 5)
          .slice(0, 3),
      });
    } catch {
      res.json({ memories: [] });
    }
  });

  // External Webservice & Multi-Platform Connector (/api/webservice/*)
  app.post('/api/webservice/probe', async (req, res) => {
    const body = (req.body || {}) as {
      baseUrl?: string;
      platform?: string;
      proxyUrl?: string;
      customHeaderName?: string;
      customHeaderValue?: string;
    };
    const allowLocal = isRequestLocal(req);
    const target = validateOutboundUrl(
      body.baseUrl,
      'http://localhost:1234/v1',
      allowLocal,
    );
    const proxyResolved = resolveProxyUrl(body.proxyUrl, allowLocal);
    const hasApiKey = Boolean(
      (process.env.WEBSERVICE_API_KEY || process.env.OLLAMA_API_KEY || '').trim(),
    );

    if (!target.ok) {
      res.status(400).json({
        ok: false,
        endpoint: body.baseUrl || '',
        latencyMs: 0,
        models: [],
        proxyActive: false,
        hasApiKey,
        error: target.error,
      });
      return;
    }
    if (!proxyResolved.ok) {
      res.status(400).json({
        ok: false,
        endpoint: target.url,
        latencyMs: 0,
        models: [],
        proxyActive: false,
        hasApiKey,
        error: proxyResolved.error,
      });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const startedAt = Date.now();
    const customHdr = sanitizeCustomHeader(body.customHeaderName, body.customHeaderValue);
    const platform = body.platform || 'openai-compat';

    try {
      const headers = buildWebserviceHeaders(false, customHdr);
      if (platform === 'custom-rest') {
        const probeRes = await outboundRequest(target.url, {
          method: 'GET',
          headers,
          signal: controller.signal,
          proxyUrl: proxyResolved.url,
        }).catch(async () =>
          outboundRequest(target.url, {
            method: 'POST',
            headers: buildWebserviceHeaders(true, customHdr),
            signal: controller.signal,
            proxyUrl: proxyResolved.url,
            body: JSON.stringify({ ping: true }),
          }),
        );
        const latencyMs = Math.max(1, Date.now() - startedAt);
        if (probeRes.status >= 500) {
          throw new Error(`El webservice REST respondió con estado ${probeRes.status}.`);
        }
        res.json({
          ok: true,
          endpoint: target.url,
          latencyMs,
          models: [],
          proxyActive: Boolean(proxyResolved.url),
          hasApiKey,
        });
        return;
      }

      const modelsEndpoint = target.url.endsWith('/models')
        ? target.url
        : target.url.endsWith('/v1')
          ? `${target.url}/models`
          : `${target.url}/v1/models`;

      const modelsRes = await outboundRequest(modelsEndpoint, {
        method: 'GET',
        headers,
        signal: controller.signal,
        proxyUrl: proxyResolved.url,
      });
      const latencyMs = Math.max(1, Date.now() - startedAt);
      if (!modelsRes.ok) {
        throw new Error(`El webservice respondió con estado ${modelsRes.status}.`);
      }

      const payload = await modelsRes.json<{
        data?: Array<{ id?: string; name?: string }>;
        models?: Array<{ id?: string; name?: string }>;
      }>();
      const rawList = payload.data || payload.models || [];
      const seen = new Set<string>();
      const models: Array<{ name: string }> = [];
      for (const item of rawList) {
        const name = (item.id || item.name || '').trim();
        if (!name || seen.has(name)) continue;
        seen.add(name);
        models.push({ name });
      }

      res.json({
        ok: true,
        endpoint: target.url,
        latencyMs,
        models,
        proxyActive: Boolean(proxyResolved.url),
        hasApiKey,
      });
    } catch (err) {
      const latencyMs = Math.max(1, Date.now() - startedAt);
      const rawMsg = err instanceof Error ? err.message : String(err);
      res.json({
        ok: false,
        endpoint: target.url,
        latencyMs,
        models: [],
        proxyActive: Boolean(proxyResolved.url),
        hasApiKey,
        error:
          rawMsg === 'AbortError' || (err as Error).name === 'AbortError'
            ? `Tiempo de espera agotado al consultar ${target.url}.`
            : rawMsg,
      });
    } finally {
      clearTimeout(timer);
    }
  });

  app.post('/api/webservice/chat', async (req, res) => {
    const body = (req.body || {}) as StreamRequestBody & {
      baseUrl?: string;
      platform?: string;
      model?: string;
      proxyUrl?: string;
      customHeaderName?: string;
      customHeaderValue?: string;
    };
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const allowLocal = isRequestLocal(req);
    const target = validateOutboundUrl(
      body.baseUrl,
      'http://localhost:1234/v1',
      allowLocal,
    );
    const proxyResolved = resolveProxyUrl(body.proxyUrl, allowLocal);
    const platform = body.platform || 'openai-compat';
    const model = (body.model || 'gpt-4o-mini').trim() || 'gpt-4o-mini';

    if (messages.length === 0) {
      res.status(400).json({ error: 'Se requiere al menos un mensaje.' });
      return;
    }
    if (!target.ok) {
      res.status(400).json({ error: target.error });
      return;
    }
    if (!proxyResolved.ok) {
      res.status(400).json({ error: proxyResolved.error });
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

    const upstreamAbort = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        upstreamAbort.abort();
      }
    });

    try {
      const systemInstruction = buildSystemInstruction(body);
      const chatMessages = [
        { role: 'system', content: systemInstruction },
        ...messages.map((m) => {
          const role = m.role === 'assistant' ? 'assistant' : 'user';
          const built = buildTextAndImagePayloadFromAttachments(m);
          if (platform !== 'custom-rest' && built.images.length > 0) {
            return {
              role,
              content: [
                { type: 'text', text: built.text },
                ...built.images.map((img) => ({
                  type: 'image_url',
                  image_url: { url: `data:${img.mimeType};base64,${img.base64Data}` },
                })),
              ],
            };
          }
          return {
            role,
            content: built.text,
          };
        }),
      ];
      const customHdr = sanitizeCustomHeader(body.customHeaderName, body.customHeaderValue);

      if (platform === 'custom-rest') {
        const lastUserText = messages[messages.length - 1]?.content || '';
        const upstreamRes = await outboundRequest(target.url, {
          method: 'POST',
          headers: buildWebserviceHeaders(true, customHdr),
          signal: upstreamAbort.signal,
          proxyUrl: proxyResolved.url,
          body: JSON.stringify({
            model,
            system: systemInstruction,
            prompt: lastUserText,
            messages: chatMessages,
            stream: false,
          }),
        });
        const rawText = await upstreamRes.text();
        if (!upstreamRes.ok) {
          throw new Error(
            rawText || `El webservice REST respondió con estado ${upstreamRes.status}.`,
          );
        }
        let extracted = rawText;
        try {
          const parsed = JSON.parse(rawText) as {
            response?: string;
            text?: string;
            content?: string;
            output?: string;
            answer?: string;
            message?: { content?: string };
            choices?: Array<{ message?: { content?: string }; text?: string }>;
            data?: { text?: string; content?: string; response?: string };
          };
          extracted =
            parsed.choices?.[0]?.message?.content ??
            parsed.choices?.[0]?.text ??
            parsed.message?.content ??
            parsed.response ??
            parsed.text ??
            parsed.content ??
            parsed.output ??
            parsed.answer ??
            parsed.data?.response ??
            parsed.data?.text ??
            parsed.data?.content ??
            rawText;
        } catch {
          // plain text response
        }
        if (!String(extracted).trim()) {
          throw new Error('El webservice REST devolvió una respuesta vacía.');
        }
        sendEvent({ delta: String(extracted) });
        sendEvent({ done: true, model: `ws/${model}` });
        if (!res.writableEnded) res.end();
        return;
      }

      const chatEndpoint = target.url.endsWith('/chat/completions')
        ? target.url
        : platform === 'openwebui' && !target.url.endsWith('/v1')
          ? `${target.url}/api/chat/completions`
          : target.url.endsWith('/v1')
            ? `${target.url}/chat/completions`
            : `${target.url}/v1/chat/completions`;

      const upstreamRes = await outboundRequest(chatEndpoint, {
        method: 'POST',
        headers: buildWebserviceHeaders(true, customHdr),
        signal: upstreamAbort.signal,
        proxyUrl: proxyResolved.url,
        body: JSON.stringify({
          model,
          stream: true,
          messages: chatMessages,
        }),
      });

      if (!upstreamRes.ok || !upstreamRes.body) {
        const errText = await upstreamRes.text().catch(() => '');
        throw new Error(
          errText || `El webservice respondió con estado ${upstreamRes.status}.`,
        );
      }

      const reader = upstreamRes.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let emittedAny = false;

      const processLine = (rawLine: string) => {
        const trimmed = rawLine.trim();
        if (!trimmed) return;
        const jsonPart = trimmed.startsWith('data:')
          ? trimmed.slice(5).trim()
          : trimmed;
        if (!jsonPart || jsonPart === '[DONE]') return;

        const parsed = JSON.parse(jsonPart) as {
          error?: string | { message?: string };
          message?: { content?: string };
          choices?: Array<{
            delta?: { content?: string };
            message?: { content?: string };
          }>;
          response?: string;
          text?: string;
        };
        if (parsed.error) {
          throw new Error(
            typeof parsed.error === 'string'
              ? parsed.error
              : parsed.error.message || 'Error en el webservice externo.',
          );
        }
        const delta =
          parsed.choices?.[0]?.delta?.content ??
          parsed.choices?.[0]?.message?.content ??
          parsed.message?.content ??
          parsed.response ??
          parsed.text ??
          '';
        if (delta) {
          emittedAny = true;
          sendEvent({ delta });
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          processLine(line);
        }
      }
      if (buffer.trim()) {
        processLine(buffer);
      }

      if (!emittedAny && !upstreamAbort.signal.aborted) {
        throw new Error('El webservice finalizó sin devolver texto.');
      }

      if (!upstreamAbort.signal.aborted) {
        sendEvent({ done: true, model: `ws/${model}` });
      }
      if (!res.writableEnded) res.end();
    } catch (err) {
      if (!upstreamAbort.signal.aborted) {
        sendEvent({
          error:
            err instanceof Error
              ? err.message
              : 'Error al consumir el webservice externo.',
        });
      }
      if (!res.writableEnded) res.end();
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

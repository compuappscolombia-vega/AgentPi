import 'dotenv/config';
import { spawn } from 'node:child_process';
import dns from 'node:dns/promises';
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
    options?: { targetUrl?: string; proxyEnabled?: boolean },
  ): { ok: true; url: string | null } | { ok: false; error: string } {
    if (options?.proxyEnabled === false) {
      return { ok: true, url: null };
    }
    const explicit = (rawProxyUrl || '').trim().replace(/\/+$/, '');
    const fromEnv =
      options?.proxyEnabled === true
        ? (
            process.env.CORPORATE_PROXY_URL ||
            process.env.HTTPS_PROXY ||
            process.env.HTTP_PROXY ||
            ''
          )
            .trim()
            .replace(/\/+$/, '')
        : '';

    const candidate = explicit || fromEnv;
    if (!candidate) return { ok: true, url: null };

    const check = validateOutboundUrl(candidate, candidate, allowLocalNetwork);
    if (!check.ok) {
      return { ok: false, error: `Proxy corporativo inválido: ${check.error}` };
    }

    // Prevent API endpoints accidentally set as proxy URL from triggering HTTP CONNECT 404 errors
    const pathLower = check.parsed.pathname.replace(/\/+$/, '').toLowerCase();
    const looksLikeApiEndpoint =
      pathLower.endsWith('/v1') ||
      pathLower.includes('/chat') ||
      pathLower.includes('/messages') ||
      pathLower.includes('/api/');
    let sameTargetHost = false;
    if (options?.targetUrl) {
      try {
        sameTargetHost =
          new URL(options.targetUrl).hostname.toLowerCase() ===
          check.parsed.hostname.toLowerCase();
      } catch {
        sameTargetHost = false;
      }
    }
    if (looksLikeApiEndpoint || sameTargetHost) {
      if (explicit) {
        return {
          ok: false,
          error:
            'La URL ingresada en Proxy corporativo parece un endpoint de API, no un servidor proxy HTTP/HTTPS.',
        };
      }
      return { ok: true, url: null };
    }

    return { ok: true, url: check.url };
  }

  interface DynamicHeaderInput {
    name?: string;
    value?: string;
    isSecretRef?: boolean;
    secretEnvVar?: string;
    secretPrefix?: string;
    enabled?: boolean;
  }

  const SAFE_SECRET_ENV_REGEX =
    /^(API_KEY|GEMINI_API_KEY|OLLAMA_API_KEY|WEBSERVICE_API_KEY|ONEAI_API_KEY|ONEAIAPIKEY_API_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY|HF_TOKEN|HUGGINGFACE_API_KEY|FAL_KEY|REPLICATE_API_TOKEN|RUNWAY_API_KEY|LUMA_API_KEY|STABILITY_API_KEY|POLLINATIONS_API_KEY|PROXY_AUTH_TOKEN|CORPORATE_PROXY_AUTH|[A-Z][A-Z0-9_]{1,48}_(API_KEY|TOKEN|KEY|SECRET))$/;

  const RESERVED_HOP_BY_HOP_HEADERS = new Set([
    'host',
    'cookie',
    'content-length',
    'transfer-encoding',
    'connection',
    'keep-alive',
    'upgrade',
  ]);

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
      RESERVED_HOP_BY_HOP_HEADERS.has(lower) ||
      lower === 'authorization' ||
      lower === 'proxy-authorization' ||
      lower === 'x-api-key'
    ) {
      return {};
    }
    return { [cleanName]: cleanVal.slice(0, 500) };
  }

  function resolveDynamicHeaders(
    legacyName?: string,
    legacyValue?: string,
    dynamicList?: DynamicHeaderInput[],
  ): {
    requestHeaders: Record<string, string>;
    proxyAuthHeader?: string;
    activeHeaderNames: string[];
    unresolvedSecrets: string[];
  } {
    const requestHeaders: Record<string, string> = {
      ...sanitizeCustomHeader(legacyName, legacyValue),
    };
    let proxyAuthHeader: string | undefined;
    const unresolvedSecrets: string[] = [];

    const envProxyAuth = (
      process.env.PROXY_AUTH_TOKEN ||
      process.env.CORPORATE_PROXY_AUTH ||
      ''
    ).trim();
    if (envProxyAuth) {
      proxyAuthHeader = /^Basic |^Bearer /i.test(envProxyAuth)
        ? envProxyAuth
        : `Bearer ${envProxyAuth}`;
    }

    if (Array.isArray(dynamicList)) {
      for (const item of dynamicList.slice(0, 20)) {
        if (!item || item.enabled === false) continue;
        const cleanName = (item.name || '').trim();
        if (!cleanName || !/^[a-zA-Z0-9-]+$/.test(cleanName)) continue;
        const lower = cleanName.toLowerCase();
        if (RESERVED_HOP_BY_HOP_HEADERS.has(lower)) continue;

        let resolvedValue = '';
        if (item.isSecretRef) {
          const envName = (item.secretEnvVar || '').trim().toUpperCase();
          if (envName && SAFE_SECRET_ENV_REGEX.test(envName)) {
            const secretVal = (process.env[envName] || '').replace(/[\r\n]/g, '').trim();
            if (secretVal) {
              const prefix = (item.secretPrefix ?? '').replace(/[\r\n]/g, '');
              resolvedValue = prefix ? `${prefix}${secretVal}` : secretVal;
            } else {
              unresolvedSecrets.push(envName);
            }
          } else if (envName) {
            unresolvedSecrets.push(envName);
          }
        } else {
          resolvedValue = (item.value || '').replace(/[\r\n]/g, '').trim();
        }

        if (!resolvedValue) continue;
        const bounded = resolvedValue.slice(0, 1200);
        if (lower === 'proxy-authorization') {
          proxyAuthHeader = bounded;
        } else {
          requestHeaders[cleanName] = bounded;
        }
      }
    }

    const activeHeaderNames = [
      ...Object.keys(requestHeaders),
      ...(proxyAuthHeader ? ['Proxy-Authorization'] : []),
    ];

    return {
      requestHeaders,
      proxyAuthHeader,
      activeHeaderNames,
      unresolvedSecrets,
    };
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
    if (apiKey && !headers.Authorization && !headers.authorization) {
      headers.Authorization = `Bearer ${apiKey}`;
    }
    return headers;
  }

  function resolveWebserviceApiKey(
    isOneAi = false,
    requestedEnvVar?: string,
    platform?: string,
  ): { key: string; source?: string } {
    const cleanEnvName = (requestedEnvVar || '').trim().toUpperCase();
    if (cleanEnvName && SAFE_SECRET_ENV_REGEX.test(cleanEnvName)) {
      const val = (process.env[cleanEnvName] || '').trim();
      if (val) return { key: val, source: cleanEnvName };
    }

    const candidates: string[] = isOneAi
      ? ['ONEAI_API_KEY', 'ONEAIAPIKEY_API_KEY', 'WEBSERVICE_API_KEY', 'API_KEY']
      : platform === 'anthropic'
        ? [
            'ANTHROPIC_API_KEY',
            'ONEAI_API_KEY',
            'ONEAIAPIKEY_API_KEY',
            'WEBSERVICE_API_KEY',
            'API_KEY',
          ]
        : [
            'WEBSERVICE_API_KEY',
            'ONEAI_API_KEY',
            'ONEAIAPIKEY_API_KEY',
            'OPENAI_API_KEY',
            'ANTHROPIC_API_KEY',
            'API_KEY',
            'OLLAMA_API_KEY',
          ];

    for (const envName of candidates) {
      const val = (process.env[envName] || '').trim();
      if (val) return { key: val, source: envName };
    }
    return { key: '' };
  }

  function buildWebserviceHeaders(
    includeContentType = true,
    customHeader?: Record<string, string>,
    isOneAi = false,
    requestedEnvVar?: string,
    platform?: string,
  ): Record<string, string> {
    const headers: Record<string, string> = { ...(customHeader || {}) };
    if (includeContentType) {
      headers['Content-Type'] = 'application/json';
    }
    const { key } = resolveWebserviceApiKey(isOneAi, requestedEnvVar, platform);
    if (platform === 'anthropic') {
      headers['anthropic-version'] = '2023-06-01';
      if (key) {
        if (!headers['x-api-key'] && !headers['X-API-Key']) {
          headers['x-api-key'] = key;
        }
        if (!headers.Authorization && !headers.authorization) {
          headers.Authorization = `Bearer ${key}`;
        }
      }
      return headers;
    }
    if (key && !headers.Authorization && !headers.authorization) {
      headers.Authorization = `Bearer ${key}`;
    }
    return headers;
  }

  function resolveApiEndpoints(
    rawUrl: string,
    platform: string,
    customPath?: string,
  ): { modelsUrl: string; chatUrl: string } {
    let base = rawUrl.trim().replace(/\/+$/, '');
    // Strip action suffixes if user pasted full endpoint instead of base URL
    base = base
      .replace(/\/chat\/completions$/i, '')
      .replace(/\/v1\/messages$/i, '')
      .replace(/\/messages$/i, '')
      .replace(/\/models$/i, '');

    if (platform === 'custom-rest') {
      const joined = customPath
        ? `${base}/${customPath.trim().replace(/^\/+/, '')}`
        : rawUrl.trim().replace(/\/+$/, '');
      return { modelsUrl: joined, chatUrl: joined };
    }

    if (platform === 'anthropic') {
      const baseWithV1 = base.endsWith('/v1') ? base : `${base}/v1`;
      return {
        modelsUrl: `${baseWithV1}/models`,
        chatUrl: `${baseWithV1}/messages`,
      };
    }

    if (platform === 'openwebui' && !base.endsWith('/v1')) {
      return {
        modelsUrl: `${base}/api/models`,
        chatUrl: `${base}/api/chat/completions`,
      };
    }

    const baseWithV1 = /\/(v\d+(?:alpha|beta)?|openai)$/i.test(base) ? base : `${base}/v1`;
    return {
      modelsUrl: `${baseWithV1}/models`,
      chatUrl: `${baseWithV1}/chat/completions`,
    };
  }

  function isRequestLocal(req: express.Request): boolean {
    const host = (req.hostname || req.headers.host || '').toLowerCase();
    return host.startsWith('localhost') || host.startsWith('127.0.0.1');
  }

  interface OutboundResponse {
    ok: boolean;
    status: number;
    contentType?: string;
    headers?: Record<string, string>;
    body: ReadableStream<Uint8Array> | null;
    text: () => Promise<string>;
    json: <T = unknown>() => Promise<T>;
  }

  async function outboundRequest(
    targetUrl: string,
    options: {
      method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
      headers?: Record<string, string>;
      body?: string;
      signal?: AbortSignal;
      proxyUrl?: string | null;
      proxyAuthHeader?: string;
      redirect?: 'follow' | 'manual';
    },
  ): Promise<OutboundResponse> {
    const proxyUrl = options.proxyUrl?.trim();
    if (!proxyUrl) {
      const res = await fetch(targetUrl, {
        method: options.method || 'GET',
        headers: options.headers,
        body: options.body,
        signal: options.signal,
        redirect: options.redirect || 'follow',
      });
      const responseHeaders: Record<string, string> = {};
      res.headers.forEach((v, k) => {
        responseHeaders[k.toLowerCase()] = v;
      });
      return {
        ok: res.ok,
        status: res.status,
        contentType: res.headers.get('content-type') || undefined,
        headers: responseHeaders,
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
              ...(options.proxyAuthHeader
                ? { 'Proxy-Authorization': options.proxyAuthHeader }
                : {}),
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
            ...(options.proxyAuthHeader
              ? { 'Proxy-Authorization': options.proxyAuthHeader }
              : {}),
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

    const rawCt = incoming.headers['content-type'];
    const contentType = Array.isArray(rawCt) ? rawCt.join('; ') : rawCt;
    const responseHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(incoming.headers)) {
      if (typeof v === 'string') responseHeaders[k.toLowerCase()] = v;
      else if (Array.isArray(v)) responseHeaders[k.toLowerCase()] = v.join('; ');
    }

    return {
      ok,
      status,
      contentType,
      headers: responseHeaders,
      body: webStream,
      text: readAllText,
      json: async <T = unknown>() => JSON.parse(await readAllText()) as T,
    };
  }

  // Real-time proxy & dynamic auth header validation endpoint
  app.post('/api/proxy/validate', async (req, res) => {
    const body = (req.body || {}) as {
      proxyEnabled?: boolean;
      proxyUrl?: string;
      customHeaderName?: string;
      customHeaderValue?: string;
      customHeaders?: DynamicHeaderInput[];
    };
    const allowLocal = isRequestLocal(req);
    const resolvedHeaders = resolveDynamicHeaders(
      body.customHeaderName,
      body.customHeaderValue,
      body.customHeaders,
    );

    const proxyResolved = resolveProxyUrl(body.proxyUrl, allowLocal, {
      proxyEnabled: body.proxyEnabled !== false,
    });

    if (!proxyResolved.ok) {
      res.status(400).json({
        ok: false,
        reachable: false,
        activeHeaderNames: resolvedHeaders.activeHeaderNames,
        unresolvedSecrets: resolvedHeaders.unresolvedSecrets,
        message: proxyResolved.error,
      });
      return;
    }

    if (!proxyResolved.url) {
      res.json({
        ok: true,
        reachable: true,
        activeHeaderNames: resolvedHeaders.activeHeaderNames,
        unresolvedSecrets: resolvedHeaders.unresolvedSecrets,
        message:
          resolvedHeaders.unresolvedSecrets.length > 0
            ? `Conexión directa lista, pero faltan variables en Settings > Secrets: ${resolvedHeaders.unresolvedSecrets.join(', ')}.`
            : 'Conexión directa validada (sin proxy corporativo activo).',
      });
      return;
    }

    const parsedProxy = new URL(proxyResolved.url);
    const proxyPort =
      Number(parsedProxy.port) || (parsedProxy.protocol === 'https:' ? 443 : 80);
    const startedAt = Date.now();

    const probeResult = await new Promise<{ reachable: boolean; err?: string }>((resolve) => {
      const sock = net.connect({
        host: parsedProxy.hostname,
        port: proxyPort,
      });
      const timeoutId = setTimeout(() => {
        sock.destroy();
        resolve({ reachable: false, err: 'Tiempo de espera agotado (2.5s) conectando al proxy.' });
      }, 2500);
      sock.on('connect', () => {
        clearTimeout(timeoutId);
        sock.destroy();
        resolve({ reachable: true });
      });
      sock.on('error', (err) => {
        clearTimeout(timeoutId);
        resolve({ reachable: false, err: err.message });
      });
    });

    const latencyMs = Math.max(1, Date.now() - startedAt);
    res.json({
      ok: probeResult.reachable && resolvedHeaders.unresolvedSecrets.length === 0,
      reachable: probeResult.reachable,
      latencyMs,
      resolvedUrl: proxyResolved.url,
      activeHeaderNames: resolvedHeaders.activeHeaderNames,
      unresolvedSecrets: resolvedHeaders.unresolvedSecrets,
      message: probeResult.reachable
        ? resolvedHeaders.unresolvedSecrets.length > 0
          ? `Proxy accesible (${latencyMs} ms), pero faltan secretos: ${resolvedHeaders.unresolvedSecrets.join(', ')}.`
          : `Proxy corporativo accesible en ${parsedProxy.hostname}:${proxyPort} (${latencyMs} ms).`
        : `URL válida, pero no se pudo alcanzar ${parsedProxy.hostname}:${proxyPort}: ${probeResult.err || 'sin respuesta'}.`,
    });
  });

  app.post('/api/ollama/probe', async (req, res) => {
    const body = (req.body || {}) as {
      baseUrl?: string;
      proxyEnabled?: boolean;
      proxyUrl?: string;
      customHeaderName?: string;
      customHeaderValue?: string;
      customHeaders?: DynamicHeaderInput[];
    };
    const allowLocal = isRequestLocal(req);
    const target = validateOutboundUrl(
      body.baseUrl,
      process.env.OLLAMA_BASE_URL || 'http://localhost:11434',
      allowLocal,
    );
    const proxyResolved = resolveProxyUrl(body.proxyUrl, allowLocal, {
      targetUrl: target.ok ? target.url : undefined,
      proxyEnabled:
        typeof body.proxyEnabled === 'boolean'
          ? body.proxyEnabled
          : Boolean(body.proxyUrl?.trim()),
    });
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
    const resolvedHdrs = resolveDynamicHeaders(
      body.customHeaderName,
      body.customHeaderValue,
      body.customHeaders,
    );

    try {
      const headers = buildOllamaHeaders(false, resolvedHdrs.requestHeaders);
      if (target.isV1) {
        const modelsRes = await outboundRequest(`${target.url}/models`, {
          method: 'GET',
          headers,
          signal: controller.signal,
          proxyUrl: proxyResolved.url,
          proxyAuthHeader: resolvedHdrs.proxyAuthHeader,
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
          proxyAuthHeader: resolvedHdrs.proxyAuthHeader,
        }),
        outboundRequest(`${target.url}/api/version`, {
          method: 'GET',
          headers,
          signal: controller.signal,
          proxyUrl: proxyResolved.url,
          proxyAuthHeader: resolvedHdrs.proxyAuthHeader,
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
      proxyEnabled?: boolean;
      proxyUrl?: string;
      customHeaderName?: string;
      customHeaderValue?: string;
      customHeaders?: DynamicHeaderInput[];
    };
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const allowLocal = isRequestLocal(req);
    const target = validateOutboundUrl(
      body.baseUrl,
      process.env.OLLAMA_BASE_URL || 'http://localhost:11434',
      allowLocal,
    );
    const proxyResolved = resolveProxyUrl(body.proxyUrl, allowLocal, {
      targetUrl: target.ok ? target.url : undefined,
      proxyEnabled:
        typeof body.proxyEnabled === 'boolean'
          ? body.proxyEnabled
          : Boolean(body.proxyUrl?.trim()),
    });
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
      const resolvedHdrs = resolveDynamicHeaders(
        body.customHeaderName,
        body.customHeaderValue,
        body.customHeaders,
      );

      const upstreamRes = await outboundRequest(endpoint, {
        method: 'POST',
        headers: buildOllamaHeaders(true, resolvedHdrs.requestHeaders),
        signal: upstreamAbort.signal,
        proxyUrl: proxyResolved.url,
        proxyAuthHeader: resolvedHdrs.proxyAuthHeader,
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
        customHeaders,
        userMessage,
        assistantMessage,
        roleTitle,
      } = req.body as {
        baseUrl?: string;
        model?: string;
        proxyUrl?: string;
        customHeaderName?: string;
        customHeaderValue?: string;
        customHeaders?: DynamicHeaderInput[];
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
      const resolvedHdrs = resolveDynamicHeaders(
        customHeaderName,
        customHeaderValue,
        customHeaders,
      );

      const upstreamRes = await outboundRequest(endpoint, {
        method: 'POST',
        headers: buildOllamaHeaders(true, resolvedHdrs.requestHeaders),
        proxyUrl: proxyResolved.url,
        proxyAuthHeader: resolvedHdrs.proxyAuthHeader,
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

  // Universal External API, Webservice & Multi-Platform Connector (/api/webservice/* & /api/connector/*)
  const handleConnectorProbe = async (req: express.Request, res: express.Response) => {
    const body = (req.body || {}) as {
      baseUrl?: string;
      platform?: string;
      proxyEnabled?: boolean;
      proxyUrl?: string;
      secretEnvVar?: string;
      customPath?: string;
      customHeaderName?: string;
      customHeaderValue?: string;
      customHeaders?: DynamicHeaderInput[];
    };
    const allowLocal = isRequestLocal(req);
    const target = validateOutboundUrl(
      body.baseUrl,
      'https://api.oneaiapikey.com/v1',
      allowLocal,
    );
    const proxyResolved = resolveProxyUrl(body.proxyUrl, allowLocal, {
      targetUrl: target.ok ? target.url : undefined,
      proxyEnabled:
        typeof body.proxyEnabled === 'boolean'
          ? body.proxyEnabled
          : Boolean(body.proxyUrl?.trim()),
    });
    const platform = body.platform || 'openai-compat';
    const isOneAi =
      platform === 'oneai' ||
      (target.ok && target.url.toLowerCase().includes('oneaiapikey.com'));
    const keyInfo = resolveWebserviceApiKey(isOneAi, body.secretEnvVar, platform);
    const hasApiKey = Boolean(keyInfo.key);

    if (!target.ok) {
      res.status(400).json({
        ok: false,
        endpoint: body.baseUrl || '',
        latencyMs: 0,
        models: [],
        proxyActive: false,
        hasApiKey,
        secretSource: keyInfo.source,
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
        secretSource: keyInfo.source,
        error: proxyResolved.error,
      });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const startedAt = Date.now();
    const resolvedHdrs = resolveDynamicHeaders(
      body.customHeaderName,
      body.customHeaderValue,
      body.customHeaders,
    );
    const customHdr = resolvedHdrs.requestHeaders;
    const endpoints = resolveApiEndpoints(target.url, platform, body.customPath);

    try {
      const headers = buildWebserviceHeaders(
        false,
        customHdr,
        isOneAi,
        body.secretEnvVar,
        platform,
      );

      if (platform === 'custom-rest') {
        const probeRes = await outboundRequest(endpoints.chatUrl, {
          method: 'GET',
          headers,
          signal: controller.signal,
          proxyUrl: proxyResolved.url,
          proxyAuthHeader: resolvedHdrs.proxyAuthHeader,
        }).catch(async () =>
          outboundRequest(endpoints.chatUrl, {
            method: 'POST',
            headers: buildWebserviceHeaders(
              true,
              customHdr,
              isOneAi,
              body.secretEnvVar,
              platform,
            ),
            signal: controller.signal,
            proxyUrl: proxyResolved.url,
            proxyAuthHeader: resolvedHdrs.proxyAuthHeader,
            body: JSON.stringify({ ping: true }),
          }),
        );
        const latencyMs = Math.max(1, Date.now() - startedAt);
        if (probeRes.status >= 500) {
          throw new Error(`El webservice REST respondió con estado ${probeRes.status}.`);
        }
        res.json({
          ok: true,
          endpoint: endpoints.chatUrl,
          latencyMs,
          models: [],
          proxyActive: Boolean(proxyResolved.url),
          hasApiKey,
          secretSource: keyInfo.source,
        });
        return;
      }

      const modelsRes = await outboundRequest(endpoints.modelsUrl, {
        method: 'GET',
        headers,
        signal: controller.signal,
        proxyUrl: proxyResolved.url,
        proxyAuthHeader: resolvedHdrs.proxyAuthHeader,
      });
      const latencyMs = Math.max(1, Date.now() - startedAt);

      if (modelsRes.status === 401 || modelsRes.status === 403) {
        throw new Error(
          hasApiKey
            ? `Autenticación rechazada (${modelsRes.status}) usando ${keyInfo.source || 'clave del servidor'}. Verifica el valor de la clave en Settings > Secrets.`
            : isOneAi
              ? 'Falta configurar ONEAI_API_KEY (o ONEAIAPIKEY_API_KEY / WEBSERVICE_API_KEY) en Settings > Secrets.'
              : 'El endpoint requiere autenticación. Configura tu clave API en Settings > Secrets.',
        );
      }

      // If /models isn't exposed (404/405), verify the chat/messages endpoint directly with an empty payload (0 tokens)
      if (modelsRes.status === 404 || modelsRes.status === 405) {
        const chatCheckRes = await outboundRequest(endpoints.chatUrl, {
          method: 'POST',
          headers: buildWebserviceHeaders(
            true,
            customHdr,
            isOneAi,
            body.secretEnvVar,
            platform,
          ),
          signal: controller.signal,
          proxyUrl: proxyResolved.url,
          proxyAuthHeader: resolvedHdrs.proxyAuthHeader,
          body: '{}',
        });
        if (chatCheckRes.status === 401 || chatCheckRes.status === 403) {
          throw new Error(
            hasApiKey
              ? `Autenticación rechazada (${chatCheckRes.status}) en ${endpoints.chatUrl}. Verifica tu clave en Settings > Secrets.`
              : 'Falta configurar la clave API en Settings > Secrets para autenticar este endpoint.',
          );
        }
        if (chatCheckRes.status === 404) {
          throw new Error(
            `No se encontró el endpoint (${endpoints.chatUrl} devolvió 404). Revisa la URL base.`,
          );
        }
        res.json({
          ok: true,
          endpoint: endpoints.chatUrl,
          latencyMs: Math.max(1, Date.now() - startedAt),
          models: isOneAi
            ? [{ name: 'dealignai-deepseek-v4.1-flash-uncensored-fp8:free' }]
            : [],
          proxyActive: Boolean(proxyResolved.url),
          hasApiKey,
          secretSource: keyInfo.source,
        });
        return;
      }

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
      if (
        isOneAi &&
        !seen.has('dealignai-deepseek-v4.1-flash-uncensored-fp8:free')
      ) {
        models.unshift({ name: 'dealignai-deepseek-v4.1-flash-uncensored-fp8:free' });
      }

      res.json({
        ok: true,
        endpoint: endpoints.modelsUrl,
        latencyMs,
        models,
        proxyActive: Boolean(proxyResolved.url),
        hasApiKey,
        secretSource: keyInfo.source,
      });
    } catch (err) {
      const latencyMs = Math.max(1, Date.now() - startedAt);
      const rawMsg = err instanceof Error ? err.message : String(err);
      res.json({
        ok: false,
        endpoint: endpoints.modelsUrl,
        latencyMs,
        models: [],
        proxyActive: Boolean(proxyResolved.url),
        hasApiKey,
        secretSource: keyInfo.source,
        error:
          rawMsg === 'AbortError' || (err as Error).name === 'AbortError'
            ? `Tiempo de espera agotado al consultar ${target.url}.`
            : rawMsg,
      });
    } finally {
      clearTimeout(timer);
    }
  };

  const handleConnectorChat = async (req: express.Request, res: express.Response) => {
    const body = (req.body || {}) as StreamRequestBody & {
      baseUrl?: string;
      platform?: string;
      model?: string;
      proxyEnabled?: boolean;
      proxyUrl?: string;
      secretEnvVar?: string;
      customPath?: string;
      customHeaderName?: string;
      customHeaderValue?: string;
      customHeaders?: DynamicHeaderInput[];
    };
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const allowLocal = isRequestLocal(req);
    const target = validateOutboundUrl(
      body.baseUrl,
      'https://api.oneaiapikey.com/v1',
      allowLocal,
    );
    const proxyResolved = resolveProxyUrl(body.proxyUrl, allowLocal, {
      targetUrl: target.ok ? target.url : undefined,
      proxyEnabled:
        typeof body.proxyEnabled === 'boolean'
          ? body.proxyEnabled
          : Boolean(body.proxyUrl?.trim()),
    });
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
      const isOneAi =
        platform === 'oneai' || target.url.toLowerCase().includes('oneaiapikey.com');
      const keyInfo = resolveWebserviceApiKey(isOneAi, body.secretEnvVar, platform);
      const resolvedHdrs = resolveDynamicHeaders(
        body.customHeaderName,
        body.customHeaderValue,
        body.customHeaders,
      );
      const customHdr = resolvedHdrs.requestHeaders;
      const hasCustomAuth = Boolean(
        customHdr.Authorization ||
          customHdr.authorization ||
          customHdr['x-api-key'] ||
          customHdr['X-API-Key'],
      );
      if (isOneAi && !keyInfo.key && !hasCustomAuth) {
        throw new Error(
          'Falta configurar ONEAI_API_KEY (o ONEAIAPIKEY_API_KEY / WEBSERVICE_API_KEY) en Settings > Secrets.',
        );
      }

      const systemInstruction = buildSystemInstruction(body);
      const textOnlyMessages = [
        { role: 'system', content: systemInstruction },
        ...messages.map((m) => ({
          role: m.role === 'assistant' ? 'assistant' : 'user',
          content: buildTextAndImagePayloadFromAttachments(m).text,
        })),
      ];
      let hasImagePayloads = false;
      const chatMessages = [
        { role: 'system', content: systemInstruction },
        ...messages.map((m) => {
          const role = m.role === 'assistant' ? 'assistant' : 'user';
          const built = buildTextAndImagePayloadFromAttachments(m);
          if (platform !== 'custom-rest' && built.images.length > 0) {
            hasImagePayloads = true;
            if (platform === 'anthropic') {
              return {
                role,
                content: [
                  ...built.images.map((img) => ({
                    type: 'image',
                    source: {
                      type: 'base64',
                      media_type: img.mimeType,
                      data: img.base64Data,
                    },
                  })),
                  { type: 'text', text: built.text },
                ],
              };
            }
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
      const endpoints = resolveApiEndpoints(target.url, platform, body.customPath);
      const headers = buildWebserviceHeaders(
        true,
        customHdr,
        isOneAi,
        body.secretEnvVar,
        platform,
      );

      if (platform === 'custom-rest') {
        const lastUserText = messages[messages.length - 1]?.content || '';
        const upstreamRes = await outboundRequest(endpoints.chatUrl, {
          method: 'POST',
          headers,
          signal: upstreamAbort.signal,
          proxyUrl: proxyResolved.url,
          proxyAuthHeader: resolvedHdrs.proxyAuthHeader,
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
            content?: string | Array<{ text?: string }>;
            output?: string;
            answer?: string;
            result?: string;
            message?: { content?: string };
            choices?: Array<{ message?: { content?: string }; text?: string }>;
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
            data?: { text?: string; content?: string; response?: string; result?: string };
          };
          const anthropicText = Array.isArray(parsed.content)
            ? parsed.content.map((c) => c.text || '').join('')
            : parsed.content;
          extracted =
            parsed.choices?.[0]?.message?.content ??
            parsed.choices?.[0]?.text ??
            parsed.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') ??
            parsed.message?.content ??
            parsed.response ??
            parsed.text ??
            anthropicText ??
            parsed.output ??
            parsed.answer ??
            parsed.result ??
            parsed.data?.response ??
            parsed.data?.text ??
            parsed.data?.content ??
            parsed.data?.result ??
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

      if (platform === 'anthropic') {
        const anthropicMsgs = chatMessages.slice(1);
        const anthropicTextMsgs = textOnlyMessages.slice(1);
        let upstreamRes = await outboundRequest(endpoints.chatUrl, {
          method: 'POST',
          headers,
          signal: upstreamAbort.signal,
          proxyUrl: proxyResolved.url,
          proxyAuthHeader: resolvedHdrs.proxyAuthHeader,
          body: JSON.stringify({
            model,
            max_tokens: 4096,
            stream: true,
            system: systemInstruction,
            messages: anthropicMsgs,
          }),
        });

        if (
          !upstreamRes.ok &&
          hasImagePayloads &&
          (upstreamRes.status === 400 || upstreamRes.status === 422)
        ) {
          upstreamRes = await outboundRequest(endpoints.chatUrl, {
            method: 'POST',
            headers,
            signal: upstreamAbort.signal,
            proxyUrl: proxyResolved.url,
            proxyAuthHeader: resolvedHdrs.proxyAuthHeader,
            body: JSON.stringify({
              model,
              max_tokens: 4096,
              stream: true,
              system: systemInstruction,
              messages: anthropicTextMsgs,
            }),
          });
        }

        if (!upstreamRes.ok || !upstreamRes.body) {
          const errText = await upstreamRes.text().catch(() => '');
          let cleanErr = errText;
          try {
            const parsedErr = JSON.parse(errText) as {
              error?: string | { message?: string };
              message?: string;
            };
            cleanErr =
              (typeof parsedErr.error === 'string'
                ? parsedErr.error
                : parsedErr.error?.message) ||
              parsedErr.message ||
              errText;
          } catch {
            // keep raw
          }
          throw new Error(
            cleanErr || `El endpoint Anthropic respondió con estado ${upstreamRes.status}.`,
          );
        }

        if (upstreamRes.contentType?.toLowerCase().includes('application/json')) {
          const rawJson = await upstreamRes.text();
          const parsed = JSON.parse(rawJson) as {
            content?: Array<{ type?: string; text?: string }>;
            error?: { message?: string };
          };
          if (parsed.error?.message) throw new Error(parsed.error.message);
          const fullText = (parsed.content || []).map((c) => c.text || '').join('');
          if (!fullText.trim()) throw new Error('El endpoint Anthropic devolvió texto vacío.');
          sendEvent({ delta: fullText });
          sendEvent({ done: true, model: `anthropic/${model}` });
          if (!res.writableEnded) res.end();
          return;
        }

        const reader = upstreamRes.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let emittedAny = false;

        const processAnthropicLine = (rawLine: string) => {
          const trimmed = rawLine.trim();
          if (!trimmed || trimmed.startsWith(':') || /^(event|id|retry):/i.test(trimmed)) {
            return;
          }
          const jsonPart = trimmed.startsWith('data:') ? trimmed.slice(5).trim() : trimmed;
          if (!jsonPart || jsonPart === '[DONE]') return;
          const parsed = JSON.parse(jsonPart) as {
            type?: string;
            error?: { message?: string };
            delta?: { type?: string; text?: string; content?: string };
            content_block?: { text?: string };
          };
          if (parsed.error?.message) throw new Error(parsed.error.message);
          const textDelta =
            parsed.delta?.text ?? parsed.delta?.content ?? parsed.content_block?.text ?? '';
          if (textDelta) {
            emittedAny = true;
            sendEvent({ delta: textDelta });
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            processAnthropicLine(line);
          }
        }
        if (buffer.trim()) processAnthropicLine(buffer);

        if (!emittedAny && !upstreamAbort.signal.aborted) {
          throw new Error('El endpoint Anthropic finalizó sin devolver texto.');
        }
        if (!upstreamAbort.signal.aborted) {
          sendEvent({ done: true, model: `anthropic/${model}` });
        }
        if (!res.writableEnded) res.end();
        return;
      }

      let upstreamRes = await outboundRequest(endpoints.chatUrl, {
        method: 'POST',
        headers,
        signal: upstreamAbort.signal,
        proxyUrl: proxyResolved.url,
        proxyAuthHeader: resolvedHdrs.proxyAuthHeader,
        body: JSON.stringify({
          model,
          stream: true,
          messages: chatMessages,
        }),
      });

      // Fallback for text-only models (e.g. DeepSeek) when conversation history contains image_url blocks
      if (
        !upstreamRes.ok &&
        hasImagePayloads &&
        (upstreamRes.status === 400 || upstreamRes.status === 422)
      ) {
        upstreamRes = await outboundRequest(endpoints.chatUrl, {
          method: 'POST',
          headers,
          signal: upstreamAbort.signal,
          proxyUrl: proxyResolved.url,
          proxyAuthHeader: resolvedHdrs.proxyAuthHeader,
          body: JSON.stringify({
            model,
            stream: true,
            messages: textOnlyMessages,
          }),
        });
      }

      if (!upstreamRes.ok || !upstreamRes.body) {
        const errText = await upstreamRes.text().catch(() => '');
        let cleanErr = errText;
        try {
          const parsedErr = JSON.parse(errText) as {
            error?: string | { message?: string };
            message?: string;
          };
          cleanErr =
            (typeof parsedErr.error === 'string'
              ? parsedErr.error
              : parsedErr.error?.message) ||
            parsedErr.message ||
            errText;
        } catch {
          // keep raw text
        }
        if (upstreamRes.status === 401 || upstreamRes.status === 403) {
          throw new Error(
            isOneAi
              ? `Autenticación rechazada por One AI (${upstreamRes.status}). Verifica tu clave en Settings > Secrets.`
              : `Autenticación rechazada por el webservice (${upstreamRes.status}).`,
          );
        }
        throw new Error(
          cleanErr || `El webservice respondió con estado ${upstreamRes.status}.`,
        );
      }

      if (upstreamRes.contentType?.toLowerCase().includes('application/json')) {
        const rawJson = await upstreamRes.text();
        const parsed = JSON.parse(rawJson) as {
          error?: string | { message?: string };
          message?: { content?: string };
          choices?: Array<{
            message?: { content?: string; reasoning_content?: string };
            text?: string;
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
        const fullText =
          parsed.choices?.[0]?.message?.content ??
          parsed.choices?.[0]?.text ??
          parsed.message?.content ??
          parsed.response ??
          parsed.text ??
          parsed.choices?.[0]?.message?.reasoning_content ??
          '';
        if (!fullText.trim()) {
          throw new Error('El webservice finalizó sin devolver texto.');
        }
        sendEvent({ delta: fullText });
        sendEvent({ done: true, model: `${isOneAi ? 'oneai' : 'ws'}/${model}` });
        if (!res.writableEnded) res.end();
        return;
      }

      const reader = upstreamRes.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let emittedAny = false;
      let reasoningFallback = '';

      const processLine = (rawLine: string) => {
        const trimmed = rawLine.trim();
        if (!trimmed) return;
        // Skip SSE comments (: keepalive) and metadata lines
        if (trimmed.startsWith(':') || /^(event|id|retry):/i.test(trimmed)) return;
        const jsonPart = trimmed.startsWith('data:')
          ? trimmed.slice(5).trim()
          : trimmed;
        if (!jsonPart || jsonPart === '[DONE]') return;

        const parsed = JSON.parse(jsonPart) as {
          error?: string | { message?: string };
          message?: { content?: string };
          choices?: Array<{
            delta?: { content?: string; reasoning_content?: string };
            message?: { content?: string; reasoning_content?: string };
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
        const reasoningDelta =
          parsed.choices?.[0]?.delta?.reasoning_content ??
          parsed.choices?.[0]?.message?.reasoning_content ??
          '';
        if (reasoningDelta) {
          reasoningFallback += reasoningDelta;
        }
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

      if (!emittedAny && reasoningFallback.trim() && !upstreamAbort.signal.aborted) {
        emittedAny = true;
        sendEvent({ delta: reasoningFallback });
      }

      if (!emittedAny && !upstreamAbort.signal.aborted) {
        throw new Error('El webservice finalizó sin devolver texto.');
      }

      if (!upstreamAbort.signal.aborted) {
        sendEvent({ done: true, model: `${isOneAi ? 'oneai' : 'ws'}/${model}` });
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
  };

  app.post('/api/webservice/probe', handleConnectorProbe);
  app.post('/api/connector/probe', handleConnectorProbe);
  app.post('/api/webservice/chat', handleConnectorChat);
  app.post('/api/connector/chat', handleConnectorChat);

  // ============================================================================
  // Universal Multimedia Generation, Gradio No-API Bridge & Web Inspector
  // ============================================================================
  async function readOutboundBuffer(
    res: OutboundResponse,
    maxBytes = 25_000_000,
  ): Promise<Buffer> {
    if (!res.body) {
      const txt = await res.text();
      return Buffer.from(txt, 'utf8');
    }
    const reader = res.body.getReader();
    const chunks: Buffer[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          throw new Error(
            `El archivo multimedia excede el límite de ${Math.round(maxBytes / (1024 * 1024))} MB.`,
          );
        }
        chunks.push(Buffer.from(value));
      }
    }
    return Buffer.concat(chunks);
  }

  function resolveMediaSecret(
    requestedEnvVar?: string,
    fallbacks: string[] = ['WEBSERVICE_API_KEY', 'API_KEY'],
  ): { key: string; source?: string } {
    const clean = (requestedEnvVar || '').trim().toUpperCase();
    if (clean === 'NONE') return { key: '' };
    if (clean && SAFE_SECRET_ENV_REGEX.test(clean)) {
      const v = (process.env[clean] || '').trim();
      if (v) return { key: v, source: clean };
    }
    for (const candidate of fallbacks) {
      const v = (process.env[candidate] || '').trim();
      if (v) return { key: v, source: candidate };
    }
    return { key: '' };
  }

  function buildMediaAuthHeaders(
    secretKey: string,
    authMode: string | undefined,
    customHdr: Record<string, string>,
    includeJson = true,
  ): Record<string, string> {
    const headers: Record<string, string> = { ...customHdr };
    if (includeJson) headers['Content-Type'] = 'application/json';
    if (!secretKey || authMode === 'none') return headers;
    if (authMode === 'x-api-key') {
      headers['x-api-key'] = secretKey;
    } else if (authMode === 'key') {
      headers.Authorization = `Key ${secretKey}`;
    } else if (authMode === 'token') {
      headers.Authorization = `Token ${secretKey}`;
    } else {
      headers.Authorization = `Bearer ${secretKey}`;
    }
    return headers;
  }

  function inferMimeFromKind(kind: string, contentType?: string): string {
    const clean = (contentType || '').split(';')[0].trim().toLowerCase();
    if (clean.startsWith('image/') || clean.startsWith('video/')) return clean;
    if (kind === 'video') return 'video/mp4';
    if (kind === 'gif') return 'image/gif';
    return 'image/png';
  }

  async function downloadMediaToDataUrl(
    mediaUrl: string,
    allowLocal: boolean,
    proxyUrl: string | null,
    headers: Record<string, string>,
    fallbackKind: string,
    signal?: AbortSignal,
  ): Promise<{ dataUrl: string; mimeType: string }> {
    if (mediaUrl.startsWith('data:image/') || mediaUrl.startsWith('data:video/')) {
      const semi = mediaUrl.indexOf(';');
      const mimeType = semi > 5 ? mediaUrl.slice(5, semi) : inferMimeFromKind(fallbackKind);
      return { dataUrl: mediaUrl, mimeType };
    }
    const checked = validateOutboundUrl(mediaUrl, mediaUrl, allowLocal);
    if (!checked.ok) {
      throw new Error(`URL de resultado bloqueada: ${checked.error}`);
    }
    const assetRes = await outboundRequest(checked.url, {
      method: 'GET',
      headers,
      signal,
      proxyUrl,
    });
    if (!assetRes.ok) {
      throw new Error(`No se pudo descargar el resultado multimedia (${assetRes.status}).`);
    }
    const mimeType = inferMimeFromKind(fallbackKind, assetRes.contentType);
    const buf = await readOutboundBuffer(assetRes, 25_000_000);
    return {
      dataUrl: `data:${mimeType};base64,${buf.toString('base64')}`,
      mimeType,
    };
  }

  function readJsonPath(obj: unknown, dotPath?: string): unknown {
    if (!dotPath || !obj || typeof obj !== 'object') return undefined;
    const clean = dotPath.trim().replace(/^data\./, '');
    const parts = dotPath
      .trim()
      .replace(/\[(\d+)\]/g, '.$1')
      .split('.')
      .filter(Boolean);
    let cur: unknown = obj;
    for (const p of parts) {
      if (cur && typeof cur === 'object' && p in (cur as Record<string, unknown>)) {
        cur = (cur as Record<string, unknown>)[p];
      } else {
        cur = undefined;
        break;
      }
    }
    if (cur !== undefined) return cur;
    if (clean !== dotPath) return readJsonPath(obj, clean);
    return undefined;
  }

  function extractMediaSignalDeep(
    payload: unknown,
    hintPath?: string,
  ): {
    mediaUrl?: string;
    b64?: string;
    pollUrl?: string;
    jobId?: string;
    status?: string;
    error?: string;
  } {
    if (!payload) return {};
    if (typeof payload === 'string') {
      if (/^https?:\/\//i.test(payload) || payload.startsWith('data:image/') || payload.startsWith('data:video/')) {
        return { mediaUrl: payload };
      }
      return {};
    }
    if (typeof payload !== 'object') return {};

    if (hintPath) {
      const hinted = readJsonPath(payload, hintPath);
      if (typeof hinted === 'string' && hinted.trim()) {
        if (/^https?:\/\//i.test(hinted) || hinted.startsWith('data:')) {
          return { mediaUrl: hinted.trim() };
        }
        return { b64: hinted.trim() };
      }
    }

    const rec = payload as Record<string, unknown>;
    const status = typeof rec.status === 'string' ? rec.status.toLowerCase() : undefined;
    const jobId = typeof rec.id === 'string' ? rec.id : undefined;
    const urlsObj = rec.urls && typeof rec.urls === 'object' ? (rec.urls as Record<string, unknown>) : undefined;
    const pollUrl =
      (typeof urlsObj?.get === 'string' ? urlsObj.get : undefined) ||
      (typeof rec.status_url === 'string' ? rec.status_url : undefined) ||
      (typeof rec.response_url === 'string' ? rec.response_url : undefined) ||
      (typeof rec.poll_url === 'string' ? rec.poll_url : undefined);

    if (typeof rec.error === 'string' && rec.error) return { error: rec.error, status };
    if (rec.error && typeof rec.error === 'object' && typeof (rec.error as { message?: string }).message === 'string') {
      return { error: (rec.error as { message: string }).message, status };
    }

    let foundUrl: string | undefined;
    let foundB64: string | undefined;

    const visit = (node: unknown, depth: number) => {
      if (depth > 6 || foundUrl || foundB64 || !node) return;
      if (typeof node === 'string') {
        const s = node.trim();
        if (s.startsWith('data:image/') || s.startsWith('data:video/')) {
          foundUrl = s;
        } else if (
          /^https?:\/\/.+/i.test(s) &&
          !s.includes('/predictions/') &&
          !s.includes('/requests/')
        ) {
          if (
            /\.(png|jpg|jpeg|webp|gif|mp4|webm|mov)(\?|$)/i.test(s) ||
            s.includes('replicate.delivery') ||
            s.includes('fal.media') ||
            s.includes('oaidalleapiprodscus') ||
            s.includes('pollinations.ai') ||
            s.includes('/file=')
          ) {
            foundUrl = s;
          }
        }
        return;
      }
      if (Array.isArray(node)) {
        for (const item of node.slice(0, 12)) visit(item, depth + 1);
        return;
      }
      if (typeof node === 'object') {
        const obj = node as Record<string, unknown>;
        for (const key of ['b64_json', 'base64', 'image_base64', 'video_base64']) {
          if (typeof obj[key] === 'string' && (obj[key] as string).length > 100) {
            foundB64 = obj[key] as string;
            return;
          }
        }
        for (const key of ['video_url', 'image_url', 'gif_url', 'url', 'output', 'video', 'image', 'images', 'data', 'artifacts', 'result']) {
          if (key in obj) visit(obj[key], depth + 1);
          if (foundUrl || foundB64) return;
        }
        for (const val of Object.values(obj)) {
          visit(val, depth + 1);
          if (foundUrl || foundB64) return;
        }
      }
    };

    visit(payload, 0);
    return { mediaUrl: foundUrl, b64: foundB64, pollUrl, jobId, status };
  }

  function renderJsonTemplateSafe(
    templateStr: string,
    vars: Record<string, string | number>,
  ): Record<string, unknown> {
    const parsed = JSON.parse(templateStr) as unknown;
    const substitute = (node: unknown): unknown => {
      if (typeof node === 'string') {
        const exactMatch = node.match(/^\{\{([a-zA-Z0-9_]+)\}\}$/);
        if (exactMatch && exactMatch[1] in vars) {
          return vars[exactMatch[1]];
        }
        return node.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (_m, k: string) =>
          k in vars ? String(vars[k]) : '',
        );
      }
      if (Array.isArray(node)) return node.map(substitute);
      if (node && typeof node === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
          out[k] = substitute(v);
        }
        return out;
      }
      return node;
    };
    return substitute(parsed) as Record<string, unknown>;
  }

  function aspectToDimensions(aspect: string): { width: number; height: number; sizeStr: string } {
    if (aspect === '16:9') return { width: 1024, height: 576, sizeStr: '1792x1024' };
    if (aspect === '9:16') return { width: 576, height: 1024, sizeStr: '1024x1792' };
    if (aspect === '4:3') return { width: 1024, height: 768, sizeStr: '1024x1024' };
    if (aspect === '3:4') return { width: 768, height: 1024, sizeStr: '1024x1024' };
    return { width: 1024, height: 1024, sizeStr: '1024x1024' };
  }

  app.post('/api/media/generate', async (req, res) => {
    const body = (req.body || {}) as {
      engine?: string;
      kind?: string;
      prompt?: string;
      negativePrompt?: string;
      endpointUrl?: string;
      model?: string;
      aspectRatio?: string;
      durationSec?: number;
      seed?: number;
      secretEnvVar?: string;
      authMode?: string;
      bodyTemplate?: string;
      outputPathHint?: string;
      imageInputDataUrl?: string;
      proxyEnabled?: boolean;
      proxyUrl?: string;
      customHeaderName?: string;
      customHeaderValue?: string;
      customHeaders?: DynamicHeaderInput[];
    };

    const engine = (body.engine || 'pollinations').trim();
    const kind = (body.kind || 'image').trim();
    const prompt = (body.prompt || '').trim();
    if (!prompt) {
      res.status(400).json({ ok: false, error: 'Escribe un prompt o descripción para generar.' });
      return;
    }

    const allowLocal = isRequestLocal(req);
    const dims = aspectToDimensions(body.aspectRatio || '1:1');
    const seed = Number.isFinite(body.seed) ? Number(body.seed) : Math.floor(Math.random() * 999999);
    const resolvedHdrs = resolveDynamicHeaders(
      body.customHeaderName,
      body.customHeaderValue,
      body.customHeaders,
    );
    const customHdr = resolvedHdrs.requestHeaders;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90000);

    try {
      if (engine === 'pollinations') {
        const model = (body.model || 'flux').trim() || 'flux';
        const effectivePrompt =
          kind === 'sticker'
            ? `${prompt}, isolated die-cut sticker art, solid clean white background, crisp bold vector outline`
            : prompt;
        const pollUrl = new URL(
          `https://image.pollinations.ai/prompt/${encodeURIComponent(effectivePrompt)}`,
        );
        pollUrl.searchParams.set('model', model);
        pollUrl.searchParams.set('width', String(dims.width));
        pollUrl.searchParams.set('height', String(dims.height));
        pollUrl.searchParams.set('seed', String(seed));
        pollUrl.searchParams.set('nologo', 'true');
        if (body.negativePrompt?.trim()) {
          pollUrl.searchParams.set('negative', body.negativePrompt.trim());
        }

        const proxyResolved = resolveProxyUrl(body.proxyUrl, allowLocal, {
          targetUrl: pollUrl.toString(),
          proxyEnabled: Boolean(body.proxyEnabled),
        });
        if (!proxyResolved.ok) {
          res.status(400).json({ ok: false, error: proxyResolved.error });
          return;
        }

        const secret = resolveMediaSecret(body.secretEnvVar, ['POLLINATIONS_API_KEY']);
        const headers = buildMediaAuthHeaders(secret.key, secret.key ? 'bearer' : 'none', customHdr, false);
        const upstreamRes = await outboundRequest(pollUrl.toString(), {
          method: 'GET',
          headers,
          signal: controller.signal,
          proxyUrl: proxyResolved.url,
          proxyAuthHeader: resolvedHdrs.proxyAuthHeader,
        });
        if (!upstreamRes.ok) {
          const errTxt = await upstreamRes.text().catch(() => '');
          throw new Error(
            errTxt || `Pollinations respondió con estado ${upstreamRes.status}.`,
          );
        }
        const mimeType = inferMimeFromKind('image', upstreamRes.contentType || 'image/jpeg');
        const buf = await readOutboundBuffer(upstreamRes, 20_000_000);
        res.json({
          ok: true,
          status: 'completed',
          kind,
          mimeType,
          dataUrl: `data:${mimeType};base64,${buf.toString('base64')}`,
          width: dims.width,
          height: dims.height,
          engineLabel: `Pollinations (${model})`,
        });
        return;
      }

      const defaultEndpointByEngine: Record<string, string> = {
        oneai:
          kind === 'video'
            ? 'https://api.oneaiapikey.com/v1/videos/generations'
            : 'https://api.oneaiapikey.com/v1/images/generations',
        huggingface: `https://router.huggingface.co/hf-inference/models/${(body.model || 'black-forest-labs/FLUX.1-schnell').trim()}`,
        fal: `https://fal.run/${(body.model || (kind === 'video' ? 'fal-ai/wan-t2v' : 'fal-ai/flux/schnell')).trim().replace(/^\/+/, '')}`,
        replicate: 'https://api.replicate.com/v1/predictions',
        'openai-media':
          kind === 'video'
            ? 'https://api.openai.com/v1/videos/generations'
            : 'https://api.openai.com/v1/images/generations',
        a1111: 'http://127.0.0.1:7860/sdapi/v1/txt2img',
        comfyui: 'http://127.0.0.1:8188/prompt',
        'custom-rest': 'https://api.ejemplo.com/v1/generate',
      };

      let targetEndpoint = (body.endpointUrl || '').trim() || defaultEndpointByEngine[engine] || '';
      if (engine === 'openai-media' && !/\/(images|videos)\/generations$/i.test(targetEndpoint)) {
        const cleanBase = targetEndpoint.replace(/\/+$/, '');
        const withV1 = cleanBase.endsWith('/v1') ? cleanBase : `${cleanBase}/v1`;
        targetEndpoint = `${withV1}/${kind === 'video' ? 'videos' : 'images'}/generations`;
      }
      if (engine === 'oneai' && !/\/(images|videos)\/generations$/i.test(targetEndpoint)) {
        const cleanBase = targetEndpoint.replace(/\/+$/, '');
        const withV1 = cleanBase.endsWith('/v1') ? cleanBase : `${cleanBase}/v1`;
        targetEndpoint = `${withV1}/${kind === 'video' ? 'videos' : 'images'}/generations`;
      }
      if (engine === 'a1111' && !targetEndpoint.includes('/sdapi/')) {
        targetEndpoint = `${targetEndpoint.replace(/\/+$/, '')}/sdapi/v1/txt2img`;
      }
      if (engine === 'comfyui' && !targetEndpoint.endsWith('/prompt')) {
        targetEndpoint = `${targetEndpoint.replace(/\/+$/, '')}/prompt`;
      }

      const target = validateOutboundUrl(targetEndpoint, targetEndpoint, allowLocal);
      if (!target.ok) {
        res.status(400).json({ ok: false, error: target.error });
        return;
      }

      const proxyResolved = resolveProxyUrl(body.proxyUrl, allowLocal, {
        targetUrl: target.url,
        proxyEnabled: Boolean(body.proxyEnabled),
      });
      if (!proxyResolved.ok) {
        res.status(400).json({ ok: false, error: proxyResolved.error });
        return;
      }

      const fallbackSecretsByEngine: Record<string, string[]> = {
        oneai: ['ONEAI_API_KEY', 'ONEAIAPIKEY_API_KEY', 'WEBSERVICE_API_KEY'],
        huggingface: ['HF_TOKEN', 'HUGGINGFACE_API_KEY', 'WEBSERVICE_API_KEY'],
        fal: ['FAL_KEY', 'WEBSERVICE_API_KEY'],
        replicate: ['REPLICATE_API_TOKEN', 'WEBSERVICE_API_KEY'],
        'openai-media': ['OPENAI_API_KEY', 'ONEAI_API_KEY', 'WEBSERVICE_API_KEY'],
        a1111: [],
        comfyui: [],
        'custom-rest': ['WEBSERVICE_API_KEY', 'API_KEY', 'ONEAI_API_KEY'],
      };

      const resolvedSecret = resolveMediaSecret(
        body.secretEnvVar,
        fallbackSecretsByEngine[engine] || ['WEBSERVICE_API_KEY'],
      );
      const authMode =
        body.authMode ||
        (engine === 'fal' ? 'key' : engine === 'a1111' || engine === 'comfyui' ? 'none' : 'bearer');
      const headers = buildMediaAuthHeaders(resolvedSecret.key, authMode, customHdr, true);
      const model = (body.model || '').trim();
      const effectivePrompt =
        kind === 'sticker'
          ? `${prompt}, isolated die-cut sticker art, clean white background, crisp outline`
          : prompt;

      let requestPayload: Record<string, unknown>;
      if (engine === 'custom-rest' && body.bodyTemplate?.trim()) {
        requestPayload = renderJsonTemplateSafe(body.bodyTemplate, {
          prompt: effectivePrompt,
          negativePrompt: body.negativePrompt?.trim() || '',
          model: model || 'default',
          width: dims.width,
          height: dims.height,
          aspectRatio: body.aspectRatio || '1:1',
          duration: Number(body.durationSec || 5),
          seed,
          imageUrl: body.imageInputDataUrl || '',
        });
      } else if (engine === 'huggingface') {
        requestPayload = {
          inputs: effectivePrompt,
          parameters: {
            ...(body.negativePrompt?.trim() ? { negative_prompt: body.negativePrompt.trim() } : {}),
            width: dims.width,
            height: dims.height,
          },
        };
      } else if (engine === 'fal') {
        requestPayload = {
          prompt: effectivePrompt,
          ...(body.negativePrompt?.trim() ? { negative_prompt: body.negativePrompt.trim() } : {}),
          ...(kind === 'video'
            ? { aspect_ratio: body.aspectRatio || '16:9', duration: String(body.durationSec || 5) }
            : { image_size: { width: dims.width, height: dims.height } }),
          ...(body.imageInputDataUrl ? { image_url: body.imageInputDataUrl } : {}),
        };
      } else if (engine === 'replicate') {
        requestPayload = {
          ...(model.includes(':') ? { version: model.split(':').pop() } : { model }),
          input: {
            prompt: effectivePrompt,
            ...(body.negativePrompt?.trim() ? { negative_prompt: body.negativePrompt.trim() } : {}),
            aspect_ratio: body.aspectRatio || '1:1',
            ...(body.imageInputDataUrl ? { image: body.imageInputDataUrl } : {}),
          },
        };
      } else if (engine === 'a1111') {
        requestPayload = {
          prompt: effectivePrompt,
          negative_prompt: body.negativePrompt?.trim() || '',
          width: dims.width,
          height: dims.height,
          steps: 24,
          seed,
        };
      } else if (engine === 'comfyui') {
        if (!body.bodyTemplate?.trim()) {
          throw new Error('ComfyUI requiere la plantilla JSON del workflow API en el campo de plantilla.');
        }
        requestPayload = {
          prompt: renderJsonTemplateSafe(body.bodyTemplate, {
            prompt: effectivePrompt,
            negativePrompt: body.negativePrompt?.trim() || '',
            model: model || 'default',
            width: dims.width,
            height: dims.height,
            seed,
          }),
        };
      } else {
        requestPayload = {
          ...(model ? { model } : {}),
          prompt: effectivePrompt,
          ...(kind === 'video'
            ? { aspect_ratio: body.aspectRatio || '16:9', duration: Number(body.durationSec || 5) }
            : { size: dims.sizeStr, n: 1, response_format: 'b64_json' }),
        };
      }

      const upstreamRes = await outboundRequest(target.url, {
        method: 'POST',
        headers,
        body: JSON.stringify(requestPayload),
        signal: controller.signal,
        proxyUrl: proxyResolved.url,
        proxyAuthHeader: resolvedHdrs.proxyAuthHeader,
      });

      const ct = (upstreamRes.contentType || '').toLowerCase();
      if (!upstreamRes.ok) {
        const errText = await upstreamRes.text().catch(() => '');
        let cleanErr = errText;
        try {
          const parsedErr = JSON.parse(errText) as { error?: string | { message?: string }; detail?: string; message?: string };
          cleanErr =
            (typeof parsedErr.error === 'string' ? parsedErr.error : parsedErr.error?.message) ||
            parsedErr.detail ||
            parsedErr.message ||
            errText;
        } catch {
          // keep raw
        }
        throw new Error(
          cleanErr || `La plataforma respondió con estado ${upstreamRes.status}.`,
        );
      }

      // Direct binary image/video response (e.g. HuggingFace Inference)
      if (ct.startsWith('image/') || ct.startsWith('video/')) {
        const mimeType = inferMimeFromKind(kind, ct);
        const buf = await readOutboundBuffer(upstreamRes, 25_000_000);
        res.json({
          ok: true,
          status: 'completed',
          kind,
          mimeType,
          dataUrl: `data:${mimeType};base64,${buf.toString('base64')}`,
          width: dims.width,
          height: dims.height,
          engineLabel: `${engine}${model ? ` (${model})` : ''}`,
          secretSource: resolvedSecret.source,
        });
        return;
      }

      const rawText = await upstreamRes.text();
      const jsonPayload = JSON.parse(rawText) as Record<string, unknown>;

      if (engine === 'comfyui' && typeof jsonPayload.prompt_id === 'string') {
        const baseOrigin = `${target.parsed.protocol}//${target.parsed.host}`;
        res.json({
          ok: true,
          status: 'processing',
          jobId: jsonPayload.prompt_id,
          pollUrl: `${baseOrigin}/history/${jsonPayload.prompt_id}`,
          engineLabel: 'ComfyUI Local',
        });
        return;
      }

      const signal = extractMediaSignalDeep(jsonPayload, body.outputPathHint);
      if (signal.error) {
        throw new Error(signal.error);
      }

      if (signal.b64) {
        const mimeType = inferMimeFromKind(kind);
        res.json({
          ok: true,
          status: 'completed',
          kind,
          mimeType,
          dataUrl: signal.b64.startsWith('data:')
            ? signal.b64
            : `data:${mimeType};base64,${signal.b64}`,
          width: dims.width,
          height: dims.height,
          engineLabel: `${engine}${model ? ` (${model})` : ''}`,
          secretSource: resolvedSecret.source,
        });
        return;
      }

      if (signal.mediaUrl) {
        const downloaded = await downloadMediaToDataUrl(
          signal.mediaUrl,
          allowLocal,
          proxyResolved.url,
          buildMediaAuthHeaders(resolvedSecret.key, authMode, customHdr, false),
          kind,
          controller.signal,
        );
        res.json({
          ok: true,
          status: 'completed',
          kind,
          mimeType: downloaded.mimeType,
          dataUrl: downloaded.dataUrl,
          sourceUrl: signal.mediaUrl,
          width: dims.width,
          height: dims.height,
          engineLabel: `${engine}${model ? ` (${model})` : ''}`,
          secretSource: resolvedSecret.source,
        });
        return;
      }

      if (signal.pollUrl) {
        res.json({
          ok: true,
          status: 'processing',
          jobId: signal.jobId,
          pollUrl: signal.pollUrl,
          engineLabel: `${engine}${model ? ` (${model})` : ''}`,
          secretSource: resolvedSecret.source,
        });
        return;
      }

      throw new Error(
        'La API respondió correctamente pero no devolvió imagen, video ni URL de seguimiento reconocible. Ajusta el campo Ruta JSON de salida.',
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(400).json({
        ok: false,
        error: msg === 'AbortError' ? 'Tiempo de espera agotado al generar multimedia.' : msg,
      });
    } finally {
      clearTimeout(timer);
    }
  });

  app.post('/api/media/poll', async (req, res) => {
    const body = (req.body || {}) as {
      engine?: string;
      kind?: string;
      pollUrl?: string;
      secretEnvVar?: string;
      authMode?: string;
      outputPathHint?: string;
      proxyEnabled?: boolean;
      proxyUrl?: string;
      customHeaderName?: string;
      customHeaderValue?: string;
      customHeaders?: DynamicHeaderInput[];
    };
    const allowLocal = isRequestLocal(req);
    const kind = (body.kind || 'video').trim();
    const target = validateOutboundUrl(body.pollUrl, '', allowLocal);
    if (!target.ok) {
      res.status(400).json({ ok: false, error: target.error });
      return;
    }
    const proxyResolved = resolveProxyUrl(body.proxyUrl, allowLocal, {
      targetUrl: target.url,
      proxyEnabled: Boolean(body.proxyEnabled),
    });
    if (!proxyResolved.ok) {
      res.status(400).json({ ok: false, error: proxyResolved.error });
      return;
    }

    const secret = resolveMediaSecret(body.secretEnvVar, [
      'REPLICATE_API_TOKEN',
      'FAL_KEY',
      'RUNWAY_API_KEY',
      'LUMA_API_KEY',
      'WEBSERVICE_API_KEY',
    ]);
    const resolvedHdrs = resolveDynamicHeaders(
      body.customHeaderName,
      body.customHeaderValue,
      body.customHeaders,
    );
    const headers = buildMediaAuthHeaders(
      secret.key,
      body.authMode || (body.engine === 'fal' ? 'key' : 'bearer'),
      resolvedHdrs.requestHeaders,
      false,
    );

    try {
      const pollRes = await outboundRequest(target.url, {
        method: 'GET',
        headers,
        proxyUrl: proxyResolved.url,
        proxyAuthHeader: resolvedHdrs.proxyAuthHeader,
      });
      if (!pollRes.ok) {
        throw new Error(`Error al consultar progreso (${pollRes.status}).`);
      }
      const payload = await pollRes.json<Record<string, unknown>>();

      if (body.engine === 'comfyui') {
        const firstEntry = Object.values(payload)[0] as
          | { outputs?: Record<string, { images?: Array<{ filename: string; subfolder?: string; type?: string }> }> }
          | undefined;
        const outputs = firstEntry?.outputs ? Object.values(firstEntry.outputs) : [];
        const img = outputs.flatMap((o) => o.images || [])[0];
        if (!img?.filename) {
          res.json({ ok: true, status: 'processing' });
          return;
        }
        const baseOrigin = `${target.parsed.protocol}//${target.parsed.host}`;
        const viewUrl = `${baseOrigin}/view?filename=${encodeURIComponent(img.filename)}&subfolder=${encodeURIComponent(img.subfolder || '')}&type=${encodeURIComponent(img.type || 'output')}`;
        const downloaded = await downloadMediaToDataUrl(
          viewUrl,
          allowLocal,
          proxyResolved.url,
          {},
          kind,
        );
        res.json({
          ok: true,
          status: 'completed',
          mimeType: downloaded.mimeType,
          dataUrl: downloaded.dataUrl,
          sourceUrl: viewUrl,
        });
        return;
      }

      const signal = extractMediaSignalDeep(payload, body.outputPathHint);
      if (signal.error || signal.status === 'failed' || signal.status === 'canceled') {
        throw new Error(signal.error || 'La generación falló en la plataforma externa.');
      }
      if (signal.b64) {
        const mimeType = inferMimeFromKind(kind);
        res.json({
          ok: true,
          status: 'completed',
          mimeType,
          dataUrl: signal.b64.startsWith('data:') ? signal.b64 : `data:${mimeType};base64,${signal.b64}`,
        });
        return;
      }
      if (signal.mediaUrl) {
        const downloaded = await downloadMediaToDataUrl(
          signal.mediaUrl,
          allowLocal,
          proxyResolved.url,
          headers,
          kind,
        );
        res.json({
          ok: true,
          status: 'completed',
          mimeType: downloaded.mimeType,
          dataUrl: downloaded.dataUrl,
          sourceUrl: signal.mediaUrl,
        });
        return;
      }
      res.json({ ok: true, status: signal.status || 'processing' });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Error consultando el estado del trabajo.',
      });
    }
  });

  app.post('/api/media/gradio', async (req, res) => {
    const body = (req.body || {}) as {
      action?: 'inspect' | 'run';
      spaceUrl?: string;
      fnName?: string;
      inputs?: unknown[];
      secretEnvVar?: string;
      kind?: string;
    };

    const allowLocal = isRequestLocal(req);
    let normalizedSpaceUrl = (body.spaceUrl || '').trim().replace(/\/+$/, '');
    // Convert https://huggingface.co/spaces/owner/name -> https://owner-name.hf.space
    const hfMatch = normalizedSpaceUrl.match(
      /^https?:\/\/huggingface\.co\/spaces\/([^/]+)\/([^/?#]+)/i,
    );
    if (hfMatch) {
      const owner = hfMatch[1].toLowerCase().replace(/[^a-z0-9-]/g, '-');
      const space = hfMatch[2].toLowerCase().replace(/[^a-z0-9-]/g, '-');
      normalizedSpaceUrl = `https://${owner}-${space}.hf.space`;
    }

    const target = validateOutboundUrl(normalizedSpaceUrl, '', allowLocal);
    if (!target.ok) {
      res.status(400).json({ ok: false, error: target.error });
      return;
    }

    const secret = resolveMediaSecret(body.secretEnvVar, ['HF_TOKEN', 'HUGGINGFACE_API_KEY']);
    const authHeaders = buildMediaAuthHeaders(
      secret.key,
      secret.key ? 'bearer' : 'none',
      {},
      true,
    );

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90000);

    try {
      const fetchInfo = async () => {
        for (const infoPath of ['/gradio_api/info', '/info']) {
          const r = await fetch(`${target.url}${infoPath}`, {
            headers: buildMediaAuthHeaders(secret.key, secret.key ? 'bearer' : 'none', {}, false),
            signal: controller.signal,
          }).catch(() => null);
          if (r && r.ok) {
            return {
              prefix: infoPath === '/gradio_api/info' ? '/gradio_api' : '',
              info: (await r.json()) as {
                named_endpoints?: Record<
                  string,
                  {
                    parameters?: Array<{
                      parameter_name?: string;
                      label?: string;
                      parameter_has_default?: boolean;
                      parameter_default?: unknown;
                      type?: { type?: string };
                    }>;
                  }
                >;
              },
            };
          }
        }
        return null;
      };

      const infoResult = await fetchInfo();
      if (body.action === 'inspect') {
        if (!infoResult) {
          throw new Error(
            'No se pudo leer /gradio_api/info del Space. Verifica que el Space esté activo (Running) y sea público o tenga HF_TOKEN.',
          );
        }
        const endpoints = Object.entries(infoResult.info.named_endpoints || {}).map(
          ([name, spec]) => ({
            name,
            parameters: (spec.parameters || []).map((p) => ({
              name: p.parameter_name || p.label || 'param',
              type: p.type?.type || 'any',
              hasDefault: Boolean(p.parameter_has_default),
              defaultValue: p.parameter_default,
            })),
          }),
        );
        res.json({
          ok: true,
          spaceUrl: target.url,
          apiPrefix: infoResult.prefix,
          endpoints,
        });
        return;
      }

      const apiPrefix = infoResult?.prefix ?? '/gradio_api';
      const namedEntries = Object.entries(infoResult?.info.named_endpoints || {});
      const chosenName =
        (body.fnName || '').trim() ||
        namedEntries.find(([n]) => /infer|generate|predict|txt2/i.test(n))?.[0] ||
        namedEntries[0]?.[0] ||
        '/predict';
      const cleanFn = chosenName.replace(/^\/+/, '');
      const dataArray = Array.isArray(body.inputs) ? body.inputs : [];

      const callRes = await fetch(`${target.url}${apiPrefix}/call/${cleanFn}`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ data: dataArray }),
        signal: controller.signal,
      });

      if (!callRes.ok) {
        const errTxt = await callRes.text().catch(() => '');
        throw new Error(errTxt || `Gradio devolvió estado ${callRes.status}.`);
      }

      const callData = (await callRes.json()) as { event_id?: string };
      if (!callData.event_id) {
        throw new Error('Gradio no devolvió event_id para seguir el trabajo.');
      }

      const sseRes = await fetch(
        `${target.url}${apiPrefix}/call/${cleanFn}/${encodeURIComponent(callData.event_id)}`,
        {
          headers: buildMediaAuthHeaders(secret.key, secret.key ? 'bearer' : 'none', {}, false),
          signal: controller.signal,
        },
      );
      if (!sseRes.ok || !sseRes.body) {
        throw new Error(`No se pudo leer el resultado de Gradio (${sseRes.status}).`);
      }

      const sseText = await sseRes.text();
      const events = sseText.split(/\r?\n\r?\n/);
      let completePayload: unknown = null;
      let gradioError: string | null = null;

      for (const blk of events) {
        const lines = blk.split(/\r?\n/);
        const ev = lines.find((l) => l.startsWith('event:'))?.slice(6).trim();
        const dt = lines
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim())
          .join('\n');
        if (ev === 'error' && dt) {
          gradioError = dt;
        } else if (ev === 'complete' && dt) {
          completePayload = JSON.parse(dt);
        }
      }

      if (gradioError) {
        throw new Error(`El Space de Gradio reportó un error: ${gradioError}`);
      }
      if (!completePayload) {
        throw new Error('El Space finalizó sin emitir un resultado multimedia completo.');
      }

      // Find relative /file= or full url inside Gradio response
      let resolvedFileUrl: string | undefined;
      const walkGradio = (node: unknown, depth: number) => {
        if (depth > 6 || resolvedFileUrl || !node) return;
        if (typeof node === 'string') {
          if (/^https?:\/\//i.test(node) || node.startsWith('data:')) {
            resolvedFileUrl = node;
          } else if (node.startsWith('/')) {
            resolvedFileUrl = `${target.url}${node}`;
          }
          return;
        }
        if (Array.isArray(node)) {
          for (const item of node) walkGradio(item, depth + 1);
          return;
        }
        if (typeof node === 'object') {
          const rec = node as Record<string, unknown>;
          if (typeof rec.url === 'string' && rec.url) {
            resolvedFileUrl = rec.url.startsWith('/') ? `${target.url}${rec.url}` : rec.url;
            return;
          }
          if (typeof rec.path === 'string' && rec.path) {
            resolvedFileUrl = rec.path.startsWith('http')
              ? rec.path
              : `${target.url}${apiPrefix}/file=${rec.path.replace(/^\/+/, '')}`;
            return;
          }
          if (rec.video && typeof rec.video === 'object') {
            walkGradio(rec.video, depth + 1);
            return;
          }
          for (const v of Object.values(rec)) walkGradio(v, depth + 1);
        }
      };

      walkGradio(completePayload, 0);
      if (!resolvedFileUrl) {
        throw new Error('El Space respondió pero no incluyó archivo de imagen o video.');
      }

      const downloaded = await downloadMediaToDataUrl(
        resolvedFileUrl,
        allowLocal,
        null,
        buildMediaAuthHeaders(secret.key, secret.key ? 'bearer' : 'none', {}, false),
        body.kind || 'image',
        controller.signal,
      );

      res.json({
        ok: true,
        status: 'completed',
        kind: downloaded.mimeType.startsWith('video/') ? 'video' : body.kind || 'image',
        mimeType: downloaded.mimeType,
        dataUrl: downloaded.dataUrl,
        sourceUrl: resolvedFileUrl,
        spaceUrl: target.url,
        engineLabel: `Gradio Space (${chosenName})`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(400).json({
        ok: false,
        error: msg === 'AbortError' ? 'Tiempo de espera agotado ejecutando el Space de Gradio.' : msg,
      });
    } finally {
      clearTimeout(timer);
    }
  });

  app.post('/api/media/inspect-web', async (req, res) => {
    const body = (req.body || {}) as { url?: string };
    const allowLocal = isRequestLocal(req);
    const target = validateOutboundUrl(body.url, '', allowLocal);
    if (!target.ok) {
      res.status(400).json({ ok: false, error: target.error });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      let currentUrl = target.url;
      let probe: Response | null = null;
      for (let hop = 0; hop < 4; hop++) {
        const hopCheck = validateOutboundUrl(currentUrl, currentUrl, allowLocal);
        if (!hopCheck.ok) {
          throw new Error(hopCheck.error);
        }
        const r = await fetch(hopCheck.url, {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
        });
        if (r.status >= 300 && r.status < 400) {
          const loc = r.headers.get('location');
          if (!loc) {
            probe = r;
            break;
          }
          currentUrl = new URL(loc, hopCheck.url).toString();
          continue;
        }
        probe = r;
        break;
      }
      if (!probe) {
        throw new Error('Demasiadas redirecciones al inspeccionar el sitio.');
      }
      const finalCheck = validateOutboundUrl(currentUrl, target.url, allowLocal);
      if (!finalCheck.ok) {
        throw new Error(finalCheck.error);
      }

      const xfo = (probe.headers.get('x-frame-options') || '').toUpperCase();
      const csp = (probe.headers.get('content-security-policy') || '').toLowerCase();
      const blocksByXfo = xfo.includes('DENY') || xfo.includes('SAMEORIGIN');
      const frameAncestorsMatch = csp.match(/frame-ancestors\s+([^;]+)/);
      let blocksByCsp = false;
      if (frameAncestorsMatch) {
        const directive = frameAncestorsMatch[1].trim();
        if (directive === "'none'" || directive === "'self'") {
          blocksByCsp = true;
        }
      }

      const isHf =
        finalCheck.parsed.hostname.endsWith('.hf.space') ||
        target.url.toLowerCase().includes('huggingface.co/spaces/');
      let gradioEndpoints = 0;
      if (isHf || target.isLoopback) {
        const gRes = await fetch(`${target.url}/gradio_api/info`, {
          signal: controller.signal,
        }).catch(() => null);
        if (gRes && gRes.ok) {
          const gJson = (await gRes.json().catch(() => null)) as {
            named_endpoints?: Record<string, unknown>;
          } | null;
          gradioEndpoints = Object.keys(gJson?.named_endpoints || {}).length;
        }
      }

      const embeddable = !blocksByXfo && !blocksByCsp;
      res.json({
        ok: true,
        url: target.url,
        finalUrl: finalCheck.url,
        status: probe.status,
        embeddable,
        isGradio: isHf || gradioEndpoints > 0,
        gradioEndpoints,
        reason: embeddable
          ? 'La plataforma permite incrustación directa dentro de PiAgent.'
          : 'Este proveedor bloquea iframes externos por seguridad de inicio de sesión (X-Frame-Options / CSP). Usa el Puente Ligero API o ábrelo en pestaña dedicada conservando la captura en PiAgent.',
      });
    } catch (err) {
      res.json({
        ok: true,
        url: target.url,
        finalUrl: target.url,
        embeddable: target.isLoopback,
        isGradio: target.url.includes('.hf.space'),
        gradioEndpoints: 0,
        reason: target.isLoopback
          ? 'Host local listo para incrustación o puente directo.'
          : err instanceof Error
            ? `No se pudieron leer las cabeceras (${err.message}); puedes intentar cargarlo en el visor o abrirlo externamente.`
            : 'No se pudo inspeccionar el sitio.',
      });
    } finally {
      clearTimeout(timer);
    }
  });

  app.post('/api/media/proxy-asset', async (req, res) => {
    const body = (req.body || {}) as { url?: string; kind?: string };
    const allowLocal = isRequestLocal(req);
    const target = validateOutboundUrl(body.url, '', allowLocal);
    if (!target.ok) {
      res.status(400).json({ ok: false, error: target.error });
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
      const result = await downloadMediaToDataUrl(
        target.url,
        allowLocal,
        null,
        {},
        body.kind || 'image',
        controller.signal,
      );
      res.json({
        ok: true,
        mimeType: result.mimeType,
        dataUrl: result.dataUrl,
        sourceUrl: target.url,
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'No se pudo importar el recurso multimedia.',
      });
    } finally {
      clearTimeout(timer);
    }
  });

  // ============================================================================
  // MCP (Model Context Protocol) Bridge for External Multimedia Platforms
  // Supports Streamable HTTP (2025-03-26) and Legacy SSE (/sse) Transports
  // ============================================================================
  interface McpJsonRpcResponse {
    jsonrpc?: string;
    id?: number | string | null;
    result?: Record<string, unknown>;
    error?: { code?: number; message?: string; data?: unknown };
  }

  function parseSseMessages(rawText: string): McpJsonRpcResponse[] {
    const out: McpJsonRpcResponse[] = [];
    const blocks = rawText.split(/\r?\n\r?\n/);
    for (const blk of blocks) {
      const dataStr = blk
        .split(/\r?\n/)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .join('\n')
        .trim();
      if (!dataStr || dataStr === '[DONE]') continue;
      try {
        out.push(JSON.parse(dataStr) as McpJsonRpcResponse);
      } catch {
        // skip non-JSON SSE events
      }
    }
    return out;
  }

  async function mcpStreamableRpc(params: {
    url: string;
    headers: Record<string, string>;
    proxyUrl: string | null;
    proxyAuthHeader?: string;
    sessionId?: string;
    method: string;
    rpcId?: number;
    rpcParams?: Record<string, unknown>;
    isNotification?: boolean;
    signal: AbortSignal;
  }): Promise<{ payload: McpJsonRpcResponse | null; sessionId?: string }> {
    const reqHeaders: Record<string, string> = {
      ...params.headers,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };
    if (params.sessionId) {
      reqHeaders['Mcp-Session-Id'] = params.sessionId;
    }
    const bodyObj: Record<string, unknown> = {
      jsonrpc: '2.0',
      method: params.method,
      ...(params.rpcParams !== undefined ? { params: params.rpcParams } : {}),
    };
    if (!params.isNotification && params.rpcId !== undefined) {
      bodyObj.id = params.rpcId;
    }

    const res = await outboundRequest(params.url, {
      method: 'POST',
      headers: reqHeaders,
      body: JSON.stringify(bodyObj),
      signal: params.signal,
      proxyUrl: params.proxyUrl,
      proxyAuthHeader: params.proxyAuthHeader,
    });

    const returnedSession = res.headers?.['mcp-session-id'] || params.sessionId;
    if (!res.ok) {
      const errTxt = await res.text().catch(() => '');
      const statusErr = new Error(
        errTxt || `El servidor MCP devolvió estado ${res.status}.`,
      ) as Error & { status?: number };
      statusErr.status = res.status;
      throw statusErr;
    }

    if (params.isNotification || res.status === 202 || res.status === 204) {
      return { payload: null, sessionId: returnedSession };
    }

    const rawText = await res.text();
    if (!rawText.trim()) {
      return { payload: null, sessionId: returnedSession };
    }
    const ct = (res.contentType || '').toLowerCase();
    if (ct.includes('text/event-stream') || rawText.trimStart().startsWith('event:') || rawText.trimStart().startsWith('data:')) {
      const msgs = parseSseMessages(rawText);
      const matched =
        msgs.find((m) => m.id === params.rpcId) || msgs[msgs.length - 1] || null;
      return { payload: matched, sessionId: returnedSession };
    }
    return {
      payload: JSON.parse(rawText) as McpJsonRpcResponse,
      sessionId: returnedSession,
    };
  }

  async function mcpLegacySseSession<T>(params: {
    sseUrl: string;
    baseOrigin: string;
    allowLocal: boolean;
    headers: Record<string, string>;
    proxyUrl: string | null;
    proxyAuthHeader?: string;
    signal: AbortSignal;
    run: (
      sendRpc: (
        method: string,
        rpcParams?: Record<string, unknown>,
        isNotification?: boolean,
      ) => Promise<McpJsonRpcResponse | null>,
    ) => Promise<T>;
  }): Promise<T> {
    const sseRes = await outboundRequest(params.sseUrl, {
      method: 'GET',
      headers: {
        ...params.headers,
        Accept: 'text/event-stream',
      },
      signal: params.signal,
      proxyUrl: params.proxyUrl,
      proxyAuthHeader: params.proxyAuthHeader,
    });
    if (!sseRes.ok || !sseRes.body) {
      throw new Error(`No se pudo abrir flujo MCP SSE (${sseRes.status}).`);
    }

    const reader = sseRes.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let endpointResolved: string | null = null;
    let resolveEndpoint!: (url: string) => void;
    let rejectEndpoint!: (err: Error) => void;
    const endpointPromise = new Promise<string>((res, rej) => {
      resolveEndpoint = res;
      rejectEndpoint = rej;
    });
    const pending = new Map<
      number,
      { resolve: (v: McpJsonRpcResponse) => void; reject: (e: Error) => void }
    >();
    let nextId = 1;
    let closed = false;

    const pump = (async () => {
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split(/\r?\n\r?\n/);
          buffer = blocks.pop() ?? '';
          for (const blk of blocks) {
            const lines = blk.split(/\r?\n/);
            const evType =
              lines.find((l) => l.startsWith('event:'))?.slice(6).trim() || 'message';
            const dataStr = lines
              .filter((l) => l.startsWith('data:'))
              .map((l) => l.slice(5).trim())
              .join('\n')
              .trim();
            if (!dataStr) continue;
            if (evType === 'endpoint' && !endpointResolved) {
              try {
                const candidateUrl = new URL(dataStr, params.sseUrl).toString();
                const checked = validateOutboundUrl(
                  candidateUrl,
                  candidateUrl,
                  params.allowLocal,
                );
                if (!checked.ok) {
                  throw new Error(`Endpoint SSE MCP bloqueado: ${checked.error}`);
                }
                const candOrigin = `${checked.parsed.protocol}//${checked.parsed.host}`;
                if (candOrigin !== params.baseOrigin) {
                  throw new Error('Endpoint SSE MCP fuera del origen del servidor.');
                }
                endpointResolved = checked.url;
                resolveEndpoint(checked.url);
              } catch (err) {
                rejectEndpoint(err instanceof Error ? err : new Error(String(err)));
              }
            } else {
              try {
                const msg = JSON.parse(dataStr) as McpJsonRpcResponse;
                if (typeof msg.id === 'number' && pending.has(msg.id)) {
                  const waiter = pending.get(msg.id)!;
                  pending.delete(msg.id);
                  waiter.resolve(msg);
                }
              } catch {
                // ignore keepalive / non-json
              }
            }
          }
        }
      } catch (err) {
        if (!closed) {
          if (!endpointResolved) {
            rejectEndpoint(err instanceof Error ? err : new Error(String(err)));
          }
          for (const w of pending.values()) {
            w.reject(err instanceof Error ? err : new Error(String(err)));
          }
          pending.clear();
        }
      }
    })();

    const postEndpoint = await endpointPromise;

    try {
      const sendRpc = async (
        method: string,
        rpcParams?: Record<string, unknown>,
        isNotification = false,
      ): Promise<McpJsonRpcResponse | null> => {
        const rpcId = isNotification ? undefined : nextId++;
        const payloadObj: Record<string, unknown> = {
          jsonrpc: '2.0',
          method,
          ...(rpcParams !== undefined ? { params: rpcParams } : {}),
          ...(rpcId !== undefined ? { id: rpcId } : {}),
        };

        let waiterPromise: Promise<McpJsonRpcResponse> | null = null;
        if (rpcId !== undefined) {
          waiterPromise = new Promise<McpJsonRpcResponse>((res, rej) => {
            pending.set(rpcId, { resolve: res, reject: rej });
          });
        }

        const postRes = await outboundRequest(postEndpoint, {
          method: 'POST',
          headers: { ...params.headers, 'Content-Type': 'application/json' },
          body: JSON.stringify(payloadObj),
          signal: params.signal,
          proxyUrl: params.proxyUrl,
          proxyAuthHeader: params.proxyAuthHeader,
        });
        if (!postRes.ok) {
          if (rpcId !== undefined) pending.delete(rpcId);
          const errTxt = await postRes.text().catch(() => '');
          throw new Error(errTxt || `Error POST MCP SSE (${postRes.status}).`);
        }

        if (!waiterPromise) return null;

        // Some SSE servers also reply inline in POST body
        const raw = await postRes.text().catch(() => '');
        if (raw.trim().startsWith('{')) {
          try {
            const inline = JSON.parse(raw) as McpJsonRpcResponse;
            if (inline.id === rpcId || inline.result || inline.error) {
              pending.delete(rpcId!);
              return inline;
            }
          } catch {
            // await SSE event instead
          }
        }

        return await waiterPromise;
      };

      return await params.run(sendRpc);
    } finally {
      closed = true;
      await reader.cancel().catch(() => {});
      void pump;
    }
  }

  const ALLOWED_MCP_STDIO_EXECUTABLES = new Set([
    'npx',
    'node',
    'uvx',
    'uv',
    'python',
    'python3',
    'deno',
    'bun',
    'docker',
  ]);

  function tokenizeStdioCommand(rawCommand: string): {
    ok: true;
    exe: string;
    args: string[];
  } | { ok: false; error: string } {
    const trimmed = (rawCommand || '').trim();
    if (!trimmed) {
      return { ok: false, error: 'Falta el comando para iniciar el servidor MCP Stdio.' };
    }
    if (trimmed.length > 400) {
      return { ok: false, error: 'El comando Stdio excede la longitud máxima permitida.' };
    }
    if (/[;&|`$><\r\n]/.test(trimmed)) {
      return {
        ok: false,
        error: 'Comando rechazado: no se permiten operadores de shell (;, |, &, `, $, >).',
      };
    }

    const tokens: string[] = [];
    let current = '';
    let quoteChar: '"' | "'" | null = null;
    for (let i = 0; i < trimmed.length; i++) {
      const ch = trimmed[i];
      if (quoteChar) {
        if (ch === quoteChar) {
          quoteChar = null;
        } else {
          current += ch;
        }
      } else if (ch === '"' || ch === "'") {
        quoteChar = ch;
      } else if (/\s/.test(ch)) {
        if (current) {
          tokens.push(current);
          current = '';
        }
      } else {
        current += ch;
      }
    }
    if (quoteChar) {
      return { ok: false, error: 'Comillas sin cerrar en el comando Stdio.' };
    }
    if (current) tokens.push(current);
    if (tokens.length === 0) {
      return { ok: false, error: 'Comando Stdio vacío.' };
    }

    const rawExe = tokens[0];
    const baseExe = path.basename(rawExe).toLowerCase();
    if (!ALLOWED_MCP_STDIO_EXECUTABLES.has(baseExe)) {
      return {
        ok: false,
        error: `Ejecutable "${baseExe}" no permitido para MCP Stdio. Usa npx, node, uvx, uv, python3, deno, bun o docker.`,
      };
    }
    const args = tokens.slice(1);
    return { ok: true, exe: rawExe, args };
  }

  function buildSafeStdioEnv(secretEnvVar?: string): Record<string, string> {
    const safeEnv: Record<string, string> = {};
    for (const key of ['PATH', 'HOME', 'TMPDIR', 'TEMP', 'LANG', 'LC_ALL', 'NODE_ENV']) {
      const val = process.env[key];
      if (val) safeEnv[key] = val;
    }
    const cleanSecret = (secretEnvVar || '').trim().toUpperCase();
    if (cleanSecret && SAFE_SECRET_ENV_REGEX.test(cleanSecret) && process.env[cleanSecret]) {
      safeEnv[cleanSecret] = process.env[cleanSecret]!;
    }
    return safeEnv;
  }

  async function mcpStdioSession<T>(params: {
    command: string;
    allowLocal: boolean;
    secretEnvVar?: string;
    signal: AbortSignal;
    run: (
      sendRpc: (
        method: string,
        rpcParams?: Record<string, unknown>,
        isNotification?: boolean,
      ) => Promise<McpJsonRpcResponse | null>,
    ) => Promise<T>;
  }): Promise<T> {
    const parsed = tokenizeStdioCommand(params.command);
    if (!parsed.ok) {
      throw new Error(parsed.error);
    }

    // Enforce strict flag hygiene on non-loopback requests
    if (!params.allowLocal) {
      if (parsed.exe.includes('/') || parsed.exe.includes('\\')) {
        throw new Error('En acceso remoto usa el nombre del binario (ej. npx, node, uvx) sin rutas absolutas.');
      }
      const forbiddenEval = parsed.args.some((a) =>
        /^(-e|--eval|-c|--command|-i|--interactive)$/i.test(a.trim()),
      );
      if (forbiddenEval) {
        throw new Error('Los flags de evaluación inline (-e / -c) están restringidos para comandos MCP remotos.');
      }
    }

    const child = spawn(parsed.exe, parsed.args, {
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: buildSafeStdioEnv(params.secretEnvVar),
    });

    const pending = new Map<
      number,
      { resolve: (v: McpJsonRpcResponse) => void; reject: (e: Error) => void }
    >();
    let nextId = 1;
    let closed = false;
    let stdoutBuf = '';
    const stderrChunks: string[] = [];

    const failAll = (err: Error) => {
      for (const w of pending.values()) {
        w.reject(err);
      }
      pending.clear();
    };

    const onAbort = () => {
      failAll(new Error('Tiempo de espera agotado ejecutando servidor MCP Stdio.'));
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
    };
    params.signal.addEventListener('abort', onAbort, { once: true });

    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderrChunks.length < 24) {
        stderrChunks.push(chunk.toString('utf8').slice(0, 600));
      }
    });

    child.on('error', (err) => {
      const msg =
        (err as NodeJS.ErrnoException).code === 'ENOENT'
          ? `No se encontró el ejecutable "${parsed.exe}" en el entorno del servidor.`
          : `Error iniciando proceso MCP Stdio: ${err.message}`;
      failAll(new Error(msg));
    });

    child.on('close', (code) => {
      if (!closed && pending.size > 0) {
        const stderrTail = stderrChunks.join('').trim();
        failAll(
          new Error(
            stderrTail
              ? `El proceso MCP Stdio finalizó (código ${code ?? 'N/A'}): ${stderrTail.slice(0, 260)}`
              : `El proceso MCP Stdio finalizó inesperadamente (código ${code ?? 'N/A'}).`,
          ),
        );
      }
    });

    const handleJsonMessage = (rawJson: string) => {
      try {
        const msg = JSON.parse(rawJson) as McpJsonRpcResponse;
        if (typeof msg.id === 'number' && pending.has(msg.id)) {
          const waiter = pending.get(msg.id)!;
          pending.delete(msg.id);
          waiter.resolve(msg);
        }
      } catch {
        // Ignore non-JSON stdout diagnostics emitted by some servers
      }
    };

    child.stdout?.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf8');
      if (stdoutBuf.length > 8 * 1024 * 1024) {
        stdoutBuf = stdoutBuf.slice(-1024 * 1024);
      }
      // Parse both LSP Content-Length framing and standard newline-delimited JSON-RPC
      while (stdoutBuf.length > 0) {
        const trimmedStart = stdoutBuf.trimStart();
        if (trimmedStart.startsWith('Content-Length:')) {
          const headerEnd = stdoutBuf.indexOf('\r\n\r\n');
          if (headerEnd === -1) break;
          const headerBlock = stdoutBuf.slice(0, headerEnd);
          const match = /Content-Length:\s*(\d+)/i.exec(headerBlock);
          const len = match ? Number(match[1]) : 0;
          const bodyStart = headerEnd + 4;
          if (stdoutBuf.length < bodyStart + len) break;
          const payload = stdoutBuf.slice(bodyStart, bodyStart + len);
          stdoutBuf = stdoutBuf.slice(bodyStart + len);
          handleJsonMessage(payload);
          continue;
        }
        const nlIdx = stdoutBuf.indexOf('\n');
        if (nlIdx === -1) break;
        const line = stdoutBuf.slice(0, nlIdx).trim();
        stdoutBuf = stdoutBuf.slice(nlIdx + 1);
        if (line.startsWith('{')) {
          handleJsonMessage(line);
        }
      }
    });

    try {
      const sendRpc = async (
        method: string,
        rpcParams?: Record<string, unknown>,
        isNotification = false,
      ): Promise<McpJsonRpcResponse | null> => {
        if (!child.stdin || child.killed) {
          throw new Error('El canal stdin del servidor MCP Stdio no está disponible.');
        }
        const rpcId = isNotification ? undefined : nextId++;
        const payloadObj: Record<string, unknown> = {
          jsonrpc: '2.0',
          method,
          ...(rpcParams !== undefined ? { params: rpcParams } : {}),
          ...(rpcId !== undefined ? { id: rpcId } : {}),
        };

        let waiterPromise: Promise<McpJsonRpcResponse> | null = null;
        if (rpcId !== undefined) {
          waiterPromise = new Promise<McpJsonRpcResponse>((res, rej) => {
            pending.set(rpcId, { resolve: res, reject: rej });
          });
        }

        child.stdin.write(`${JSON.stringify(payloadObj)}\n`);
        if (!waiterPromise) return null;
        return await waiterPromise;
      };

      return await params.run(sendRpc);
    } finally {
      closed = true;
      params.signal.removeEventListener('abort', onAbort);
      try {
        child.stdin?.end();
      } catch {
        // ignore
      }
      if (!child.killed) {
        try {
          child.kill('SIGTERM');
          setTimeout(() => {
            try {
              if (!child.killed) child.kill('SIGKILL');
            } catch {
              // ignore
            }
          }, 300);
        } catch {
          // ignore
        }
      }
    }
  }

  function buildMcpAuthAndHeaders(body: {
    authMode?: string;
    secretEnvVar?: string;
    customHeaderName?: string;
    customHeaderValue?: string;
    customHeaders?: DynamicHeaderInput[];
  }): { headers: Record<string, string>; proxyAuthHeader?: string } {
    const resolvedHdrs = resolveDynamicHeaders(
      body.customHeaderName,
      body.customHeaderValue,
      body.customHeaders,
    );
    const secret = resolveMediaSecret(body.secretEnvVar, [
      'HF_TOKEN',
      'WEBSERVICE_API_KEY',
      'ONEAI_API_KEY',
      'API_KEY',
    ]);
    const headers = buildMediaAuthHeaders(
      secret.key,
      body.authMode || (secret.key ? 'bearer' : 'none'),
      resolvedHdrs.requestHeaders,
      false,
    );
    return { headers, proxyAuthHeader: resolvedHdrs.proxyAuthHeader };
  }

  app.post('/api/mcp/connect', async (req, res) => {
    const body = (req.body || {}) as {
      serverUrl?: string;
      command?: string;
      transport?: 'auto' | 'streamable-http' | 'sse' | 'stdio';
      authMode?: string;
      secretEnvVar?: string;
      proxyEnabled?: boolean;
      proxyUrl?: string;
      customHeaderName?: string;
      customHeaderValue?: string;
      customHeaders?: DynamicHeaderInput[];
    };

    const allowLocal = isRequestLocal(req);
    const transportPref = body.transport || 'auto';

    if (transportPref === 'stdio') {
      const cmd = (body.command || body.serverUrl || '').trim();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 20000);
      const startedAt = Date.now();
      try {
        const result = await mcpStdioSession({
          command: cmd,
          allowLocal,
          secretEnvVar: body.secretEnvVar,
          signal: controller.signal,
          run: async (sendRpc) => {
            const initRes = await sendRpc('initialize', {
              protocolVersion: '2025-03-26',
              capabilities: {},
              clientInfo: { name: 'PiAgent Studio', version: '1.0.0' },
            });
            if (initRes?.error) {
              throw new Error(initRes.error.message || 'MCP Stdio initialize falló.');
            }
            await sendRpc('notifications/initialized', undefined, true).catch(() => {});
            const toolsRes = await sendRpc('tools/list');
            const resourcesRes = await sendRpc('resources/list').catch(() => null);
            const initResult = (initRes?.result || {}) as {
              protocolVersion?: string;
              serverInfo?: { name?: string; version?: string };
            };
            return {
              ok: true,
              serverUrl: cmd,
              transportUsed: 'stdio' as const,
              protocolVersion: initResult.protocolVersion || '2025-03-26',
              serverInfo: initResult.serverInfo,
              tools: Array.isArray(toolsRes?.result?.tools)
                ? (toolsRes?.result?.tools as unknown[])
                : [],
              resources: Array.isArray(resourcesRes?.result?.resources)
                ? (resourcesRes?.result?.resources as unknown[])
                : [],
              latencyMs: Math.max(1, Date.now() - startedAt),
            };
          },
        });
        res.json(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        res.status(400).json({
          ok: false,
          serverUrl: cmd,
          tools: [],
          resources: [],
          error: msg,
        });
      } finally {
        clearTimeout(timer);
      }
      return;
    }

    const target = validateOutboundUrl(body.serverUrl, '', allowLocal);
    if (!target.ok) {
      res.status(400).json({ ok: false, tools: [], resources: [], error: target.error });
      return;
    }
    const proxyResolved = resolveProxyUrl(body.proxyUrl, allowLocal, {
      targetUrl: target.url,
      proxyEnabled: Boolean(body.proxyEnabled),
    });
    if (!proxyResolved.ok) {
      res.status(400).json({ ok: false, tools: [], resources: [], error: proxyResolved.error });
      return;
    }

    const { headers, proxyAuthHeader } = buildMcpAuthAndHeaders(body);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    const startedAt = Date.now();

    const initParams = {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'PiAgent Studio', version: '1.0.0' },
    };

    try {
      const tryStreamable = async () => {
        const initRes = await mcpStreamableRpc({
          url: target.url,
          headers,
          proxyUrl: proxyResolved.url,
          proxyAuthHeader,
          method: 'initialize',
          rpcId: 1,
          rpcParams: initParams,
          signal: controller.signal,
        });
        if (initRes.payload?.error) {
          throw new Error(initRes.payload.error.message || 'MCP initialize falló.');
        }
        const sessionId = initRes.sessionId;
        await mcpStreamableRpc({
          url: target.url,
          headers,
          proxyUrl: proxyResolved.url,
          proxyAuthHeader,
          sessionId,
          method: 'notifications/initialized',
          isNotification: true,
          signal: controller.signal,
        }).catch(() => {});

        const toolsRes = await mcpStreamableRpc({
          url: target.url,
          headers,
          proxyUrl: proxyResolved.url,
          proxyAuthHeader,
          sessionId,
          method: 'tools/list',
          rpcId: 2,
          signal: controller.signal,
        });
        const resourcesRes = await mcpStreamableRpc({
          url: target.url,
          headers,
          proxyUrl: proxyResolved.url,
          proxyAuthHeader,
          sessionId,
          method: 'resources/list',
          rpcId: 3,
          signal: controller.signal,
        }).catch(() => ({ payload: null }));

        const initResult = (initRes.payload?.result || {}) as {
          protocolVersion?: string;
          serverInfo?: { name?: string; version?: string };
        };
        const tools = Array.isArray(toolsRes.payload?.result?.tools)
          ? (toolsRes.payload?.result?.tools as unknown[])
          : [];
        const resources = Array.isArray(resourcesRes.payload?.result?.resources)
          ? (resourcesRes.payload?.result?.resources as unknown[])
          : [];

        return {
          ok: true,
          serverUrl: target.url,
          transportUsed: 'streamable-http' as const,
          sessionId,
          protocolVersion: initResult.protocolVersion || '2025-03-26',
          serverInfo: initResult.serverInfo,
          tools,
          resources,
          latencyMs: Math.max(1, Date.now() - startedAt),
        };
      };

      const trySse = async () => {
        const baseOrigin = `${target.parsed.protocol}//${target.parsed.host}`;
        return await mcpLegacySseSession({
          sseUrl: target.url,
          baseOrigin,
          allowLocal,
          headers,
          proxyUrl: proxyResolved.url,
          proxyAuthHeader,
          signal: controller.signal,
          run: async (sendRpc) => {
            const initRes = await sendRpc('initialize', initParams);
            if (initRes?.error) {
              throw new Error(initRes.error.message || 'MCP SSE initialize falló.');
            }
            await sendRpc('notifications/initialized', undefined, true).catch(() => {});
            const toolsRes = await sendRpc('tools/list');
            const resourcesRes = await sendRpc('resources/list').catch(() => null);
            const initResult = (initRes?.result || {}) as {
              protocolVersion?: string;
              serverInfo?: { name?: string; version?: string };
            };
            return {
              ok: true,
              serverUrl: target.url,
              transportUsed: 'sse' as const,
              protocolVersion: initResult.protocolVersion || '2024-11-05',
              serverInfo: initResult.serverInfo,
              tools: Array.isArray(toolsRes?.result?.tools)
                ? (toolsRes?.result?.tools as unknown[])
                : [],
              resources: Array.isArray(resourcesRes?.result?.resources)
                ? (resourcesRes?.result?.resources as unknown[])
                : [],
              latencyMs: Math.max(1, Date.now() - startedAt),
            };
          },
        });
      };

      if (transportPref === 'sse') {
        res.json(await trySse());
        return;
      }
      if (transportPref === 'streamable-http') {
        res.json(await tryStreamable());
        return;
      }

      // Auto mode: prefer SSE directly when path ends in /sse, otherwise Streamable HTTP with SSE fallback
      if (target.parsed.pathname.toLowerCase().endsWith('/sse')) {
        res.json(await trySse());
        return;
      }
      try {
        res.json(await tryStreamable());
      } catch (streamErr) {
        const st = (streamErr as { status?: number }).status;
        if (st === 405 || st === 404 || st === 400 || st === 406) {
          res.json(await trySse());
        } else {
          throw streamErr;
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(400).json({
        ok: false,
        serverUrl: target.url,
        tools: [],
        resources: [],
        error:
          msg === 'AbortError' || (err as Error).name === 'AbortError'
            ? `Tiempo de espera agotado conectando al servidor MCP (${target.url}).`
            : msg,
      });
    } finally {
      clearTimeout(timer);
    }
  });

  app.post('/api/mcp/call', async (req, res) => {
    const body = (req.body || {}) as {
      serverUrl?: string;
      command?: string;
      transport?: 'auto' | 'streamable-http' | 'sse' | 'stdio';
      sessionId?: string;
      toolName?: string;
      argumentsObj?: Record<string, unknown>;
      authMode?: string;
      secretEnvVar?: string;
      proxyEnabled?: boolean;
      proxyUrl?: string;
      customHeaderName?: string;
      customHeaderValue?: string;
      customHeaders?: DynamicHeaderInput[];
    };

    const toolName = (body.toolName || '').trim();
    if (!toolName) {
      res.status(400).json({ ok: false, toolName: '', textOutputs: [], assets: [], error: 'Falta el nombre de la herramienta MCP.' });
      return;
    }

    const allowLocal = isRequestLocal(req);
    const transportPref = body.transport || 'auto';
    const toolArgs = body.argumentsObj && typeof body.argumentsObj === 'object' ? body.argumentsObj : {};

    let target: { ok: true; url: string; parsed: URL } | { ok: false; error: string };
    let proxyResolved: { ok: true; url: string | null } | { ok: false; error: string };
    let headers: Record<string, string> = {};
    let proxyAuthHeader: string | undefined;

    if (transportPref === 'stdio') {
      target = { ok: true, url: (body.command || body.serverUrl || '').trim(), parsed: new URL('http://localhost') };
      proxyResolved = { ok: true, url: null };
    } else {
      target = validateOutboundUrl(body.serverUrl, '', allowLocal);
      if (!target.ok) {
        res.status(400).json({ ok: false, toolName, textOutputs: [], assets: [], error: target.error });
        return;
      }
      proxyResolved = resolveProxyUrl(body.proxyUrl, allowLocal, {
        targetUrl: target.url,
        proxyEnabled: Boolean(body.proxyEnabled),
      });
      if (!proxyResolved.ok) {
        res.status(400).json({ ok: false, toolName, textOutputs: [], assets: [], error: proxyResolved.error });
        return;
      }
      const built = buildMcpAuthAndHeaders(body);
      headers = built.headers;
      proxyAuthHeader = built.proxyAuthHeader;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90000);
    const startedAt = Date.now();

    try {
      let rpcResult: McpJsonRpcResponse | null = null;
      const runStreamableCall = async () => {
        let activeSession = body.sessionId;
        try {
          const callRes = await mcpStreamableRpc({
            url: target.url,
            headers,
            proxyUrl: proxyResolved.url,
            proxyAuthHeader,
            sessionId: activeSession,
            method: 'tools/call',
            rpcId: 10,
            rpcParams: { name: toolName, arguments: toolArgs },
            signal: controller.signal,
          });
          return callRes.payload;
        } catch (err) {
          const st = (err as { status?: number }).status;
          if (st === 400 || st === 404) {
            // Re-initialize fresh session if expired
            const initRes = await mcpStreamableRpc({
              url: target.url,
              headers,
              proxyUrl: proxyResolved.url,
              proxyAuthHeader,
              method: 'initialize',
              rpcId: 9,
              rpcParams: {
                protocolVersion: '2025-03-26',
                capabilities: {},
                clientInfo: { name: 'PiAgent Studio', version: '1.0.0' },
              },
              signal: controller.signal,
            });
            activeSession = initRes.sessionId;
            await mcpStreamableRpc({
              url: target.url,
              headers,
              proxyUrl: proxyResolved.url,
              proxyAuthHeader,
              sessionId: activeSession,
              method: 'notifications/initialized',
              isNotification: true,
              signal: controller.signal,
            }).catch(() => {});
            const retryRes = await mcpStreamableRpc({
              url: target.url,
              headers,
              proxyUrl: proxyResolved.url,
              proxyAuthHeader,
              sessionId: activeSession,
              method: 'tools/call',
              rpcId: 11,
              rpcParams: { name: toolName, arguments: toolArgs },
              signal: controller.signal,
            });
            return retryRes.payload;
          }
          throw err;
        }
      };

      const runSseCall = async () => {
        const baseOrigin = `${target.parsed.protocol}//${target.parsed.host}`;
        return await mcpLegacySseSession({
          sseUrl: target.url,
          baseOrigin,
          allowLocal,
          headers,
          proxyUrl: proxyResolved.url,
          proxyAuthHeader,
          signal: controller.signal,
          run: async (sendRpc) => {
            await sendRpc('initialize', {
              protocolVersion: '2024-11-05',
              capabilities: {},
              clientInfo: { name: 'PiAgent Studio', version: '1.0.0' },
            });
            await sendRpc('notifications/initialized', undefined, true).catch(() => {});
            return await sendRpc('tools/call', { name: toolName, arguments: toolArgs });
          },
        });
      };

      if (transportPref === 'stdio') {
        rpcResult = await mcpStdioSession({
          command: target.url,
          allowLocal,
          secretEnvVar: body.secretEnvVar,
          signal: controller.signal,
          run: async (sendRpc) => {
            await sendRpc('initialize', {
              protocolVersion: '2025-03-26',
              capabilities: {},
              clientInfo: { name: 'PiAgent Studio', version: '1.0.0' },
            });
            await sendRpc('notifications/initialized', undefined, true).catch(() => {});
            return await sendRpc('tools/call', { name: toolName, arguments: toolArgs });
          },
        });
      } else if (transportPref === 'sse' || (transportPref === 'auto' && target.parsed.pathname.toLowerCase().endsWith('/sse'))) {
        rpcResult = await runSseCall();
      } else {
        rpcResult = await runStreamableCall();
      }

      if (rpcResult?.error) {
        throw new Error(rpcResult.error.message || 'La herramienta MCP devolvió un error.');
      }

      const resultObj = (rpcResult?.result || {}) as {
        content?: Array<{
          type?: string;
          text?: string;
          data?: string;
          mimeType?: string;
          uri?: string;
          name?: string;
          resource?: { uri?: string; mimeType?: string; blob?: string; text?: string };
        }>;
        isError?: boolean;
      };

      const rawItems = Array.isArray(resultObj.content) ? resultObj.content : [];
      const textOutputs: string[] = [];
      const assets: Array<{
        kind: 'image' | 'video' | 'gif' | 'audio';
        mimeType: string;
        dataUrl: string;
        sourceUrl?: string;
        name?: string;
      }> = [];

      const pushAssetFromUrlOrData = async (
        candidateUrl: string,
        hintMime?: string,
        label?: string,
      ) => {
        if (candidateUrl.startsWith('data:')) {
          const semi = candidateUrl.indexOf(';');
          const mime = semi > 5 ? candidateUrl.slice(5, semi) : hintMime || 'image/png';
          assets.push({
            kind: mime.startsWith('video/') ? 'video' : mime === 'image/gif' ? 'gif' : 'image',
            mimeType: mime,
            dataUrl: candidateUrl,
            name: label,
          });
          return;
        }
        try {
          const dl = await downloadMediaToDataUrl(
            candidateUrl,
            allowLocal,
            proxyResolved.url,
            headers,
            hintMime?.startsWith('video/') ? 'video' : 'image',
            controller.signal,
          );
          assets.push({
            kind: dl.mimeType.startsWith('video/')
              ? 'video'
              : dl.mimeType === 'image/gif'
                ? 'gif'
                : 'image',
            mimeType: dl.mimeType,
            dataUrl: dl.dataUrl,
            sourceUrl: candidateUrl,
            name: label,
          });
        } catch {
          // If download fails, preserve URL in textOutputs
          textOutputs.push(candidateUrl);
        }
      };

      for (const item of rawItems) {
        if (!item || typeof item !== 'object') continue;
        if (item.type === 'image' && item.data) {
          const mime = (item.mimeType || 'image/png').toLowerCase();
          assets.push({
            kind: mime === 'image/gif' ? 'gif' : 'image',
            mimeType: mime,
            dataUrl: item.data.startsWith('data:') ? item.data : `data:${mime};base64,${item.data}`,
            name: item.name || toolName,
          });
        } else if (item.type === 'resource' && item.resource) {
          const rMime = (item.resource.mimeType || '').toLowerCase();
          if (item.resource.blob && (rMime.startsWith('image/') || rMime.startsWith('video/'))) {
            assets.push({
              kind: rMime.startsWith('video/') ? 'video' : rMime === 'image/gif' ? 'gif' : 'image',
              mimeType: rMime,
              dataUrl: `data:${rMime};base64,${item.resource.blob}`,
              sourceUrl: item.resource.uri,
              name: item.name || toolName,
            });
          } else if (item.resource.uri && /^https?:\/\//i.test(item.resource.uri)) {
            await pushAssetFromUrlOrData(item.resource.uri, rMime, item.name);
          } else if (item.resource.text) {
            textOutputs.push(item.resource.text);
          }
        } else if (item.type === 'resource_link' && item.uri) {
          if (/^https?:\/\//i.test(item.uri)) {
            await pushAssetFromUrlOrData(item.uri, item.mimeType, item.name);
          } else {
            textOutputs.push(item.uri);
          }
        } else if (item.type === 'text' && item.text) {
          textOutputs.push(item.text);
          // Inspect text or JSON text for embedded media URLs
          try {
            const parsedText = JSON.parse(item.text) as unknown;
            const sig = extractMediaSignalDeep(parsedText);
            if (sig.b64) {
              assets.push({
                kind: 'image',
                mimeType: 'image/png',
                dataUrl: sig.b64.startsWith('data:') ? sig.b64 : `data:image/png;base64,${sig.b64}`,
                name: toolName,
              });
            } else if (sig.mediaUrl) {
              await pushAssetFromUrlOrData(sig.mediaUrl, undefined, toolName);
            }
          } catch {
            const urlMatches = item.text.match(/https?:\/\/[^\s"'<>)]+/gi) || [];
            for (const u of urlMatches.slice(0, 3)) {
              if (/\.(png|jpg|jpeg|webp|gif|mp4|webm|mov)(\?|$)/i.test(u) || u.includes('fal.media') || u.includes('replicate.delivery') || u.includes('/file=')) {
                await pushAssetFromUrlOrData(u, undefined, toolName);
              }
            }
          }
        }
      }

      res.json({
        ok: true,
        toolName,
        isError: Boolean(resultObj.isError),
        textOutputs,
        assets,
        rawContent: rawItems,
        latencyMs: Math.max(1, Date.now() - startedAt),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(400).json({
        ok: false,
        toolName,
        textOutputs: [],
        assets: [],
        error:
          msg === 'AbortError' || (err as Error).name === 'AbortError'
            ? `Tiempo de espera agotado ejecutando tool MCP "${toolName}".`
            : msg,
      });
    } finally {
      clearTimeout(timer);
    }
  });

  // ============================================================================
  // PiAgent Web Browsing, Research Learning & Doc-Gated Integration Execution
  // ============================================================================
  async function assertPublicOutboundUrl(
    rawUrl: string,
  ): Promise<{ ok: true; url: string; parsed: URL } | { ok: false; error: string }> {
    const baseCheck = validateOutboundUrl(rawUrl, rawUrl, false);
    if (!baseCheck.ok) {
      return { ok: false, error: baseCheck.error };
    }
    const host = baseCheck.parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (net.isIP(host)) {
      if (isPrivateOrLoopbackIpOrHost(host) || isBlockedMetadataHost(host)) {
        return { ok: false, error: 'Dirección IP privada o reservada no permitida.' };
      }
      return { ok: true, url: baseCheck.url, parsed: baseCheck.parsed };
    }
    try {
      const records = await dns.lookup(host, { all: true });
      if (!records.length) {
        return { ok: false, error: `No se pudo resolver el dominio ${host}.` };
      }
      for (const rec of records) {
        if (isPrivateOrLoopbackIpOrHost(rec.address) || isBlockedMetadataHost(rec.address)) {
          return {
            ok: false,
            error: `El dominio ${host} resuelve a una IP interna o reservada no permitida.`,
          };
        }
      }
      return { ok: true, url: baseCheck.url, parsed: baseCheck.parsed };
    } catch {
      return { ok: false, error: `Error al resolver DNS para ${host}.` };
    }
  }

  async function safePublicRequest(
    initialUrl: string,
    options: {
      method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
      headers?: Record<string, string>;
      body?: string;
      signal?: AbortSignal;
      proxyUrl?: string | null;
      proxyAuthHeader?: string;
    },
  ): Promise<{ response: OutboundResponse; finalUrl: string }> {
    let currentUrl = initialUrl;
    for (let hop = 0; hop < 4; hop++) {
      const check = await assertPublicOutboundUrl(currentUrl);
      if (!check.ok) {
        throw new Error(check.error);
      }
      const res = await outboundRequest(check.url, {
        ...options,
        redirect: 'manual',
      });
      if (
        res.status >= 300 &&
        res.status < 400 &&
        res.headers?.location
      ) {
        const nextResolved = new URL(res.headers.location, check.url).toString();
        currentUrl = nextResolved;
        continue;
      }
      return { response: res, finalUrl: check.url };
    }
    throw new Error('Demasiadas redirecciones al navegar la URL de destino.');
  }

  function decodeHtmlEntities(input: string): string {
    return input
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&nbsp;/g, ' ');
  }

  function extractReadableWebContent(
    rawBody: string,
    contentType: string,
    finalUrl: string,
  ): {
    title: string;
    textContent: string;
    codeSnippets: string[];
    detectedEndpoints: string[];
    links: Array<{ text: string; url: string }>;
  } {
    const lowerType = contentType.toLowerCase();
    const isJsonOrYaml =
      lowerType.includes('json') ||
      lowerType.includes('yaml') ||
      lowerType.includes('text/plain') ||
      lowerType.includes('markdown') ||
      finalUrl.toLowerCase().endsWith('.json') ||
      finalUrl.toLowerCase().endsWith('.md');

    const codeSnippets: string[] = [];
    const links: Array<{ text: string; url: string }> = [];
    const endpointsSet = new Set<string>();

    if (isJsonOrYaml || !rawBody.includes('<')) {
      const trimmed = rawBody.trim().slice(0, 18000);
      const urlMatches = trimmed.match(/https?:\/\/[^\s"'<>`)]+/gi) || [];
      for (const u of urlMatches.slice(0, 15)) {
        endpointsSet.add(u);
      }
      const pathMatches = trimmed.match(/\/(?:v\d+|api)\/[a-zA-Z0-9_./{}:-]+/g) || [];
      for (const p of pathMatches.slice(0, 15)) {
        endpointsSet.add(p);
      }
      return {
        title: finalUrl,
        textContent: trimmed,
        codeSnippets: trimmed.length > 0 ? [trimmed.slice(0, 3000)] : [],
        detectedEndpoints: Array.from(endpointsSet).slice(0, 15),
        links: [],
      };
    }

    const titleMatch = rawBody.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = titleMatch
      ? decodeHtmlEntities(titleMatch[1].replace(/\s+/g, ' ').trim()).slice(0, 180)
      : finalUrl;

    // Extract code blocks before stripping HTML tags
    const preMatches = rawBody.matchAll(/<pre[^>]*>([\s\S]*?)<\/pre>/gi);
    for (const m of preMatches) {
      const cleanCode = decodeHtmlEntities(m[1].replace(/<[^>]+>/g, ''))
        .trim()
        .slice(0, 2400);
      if (cleanCode.length >= 12) {
        codeSnippets.push(cleanCode);
      }
      if (codeSnippets.length >= 8) break;
    }

    // Extract useful documentation links
    const linkMatches = rawBody.matchAll(
      /<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi,
    );
    const seenUrls = new Set<string>();
    for (const lm of linkMatches) {
      const rawHref = decodeHtmlEntities(lm[1].trim());
      const label = decodeHtmlEntities(lm[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
      if (!rawHref || rawHref.startsWith('javascript:') || rawHref.startsWith('mailto:')) {
        continue;
      }
      try {
        const resolved = new URL(rawHref, finalUrl);
        if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue;
        const urlStr = resolved.toString();
        if (!seenUrls.has(urlStr)) {
          seenUrls.add(urlStr);
          links.push({ text: (label || urlStr).slice(0, 90), url: urlStr });
        }
      } catch {
        // ignore invalid href
      }
      if (links.length >= 20) break;
    }

    const cleanedHtml = rawBody
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
      .replace(/<\/(p|div|li|h[1-6]|tr|section|article|pre|blockquote)>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' ');

    const textContent = decodeHtmlEntities(cleanedHtml)
      .split('\n')
      .map((line) => line.replace(/[ \t]+/g, ' ').trim())
      .filter(Boolean)
      .join('\n')
      .slice(0, 18000);

    const apiMatches = textContent.match(/https?:\/\/[^\s"'<>`)]+/gi) || [];
    for (const u of apiMatches.slice(0, 15)) {
      endpointsSet.add(u);
    }
    const routeMatches =
      textContent.match(/\b(?:GET|POST|PUT|PATCH|DELETE)\s+\/[a-zA-Z0-9_./{}:-]+/g) || [];
    for (const r of routeMatches.slice(0, 15)) {
      endpointsSet.add(r);
    }

    return {
      title,
      textContent,
      codeSnippets,
      detectedEndpoints: Array.from(endpointsSet).slice(0, 15),
      links,
    };
  }

  app.post('/api/pi/web/search', async (req, res) => {
    const body = (req.body || {}) as {
      query?: string;
      maxResults?: number;
      proxyEnabled?: boolean;
      proxyUrl?: string;
      customHeaders?: DynamicHeaderInput[];
    };
    const query = String(body.query || '').trim();
    if (!query) {
      res.status(400).json({ ok: false, error: 'Ingresa un término de búsqueda web.' });
      return;
    }
    const maxResults = Math.min(8, Math.max(1, Number(body.maxResults || 5)));

    const proxyResolved = resolveProxyUrl(body.proxyUrl, false, {
      proxyEnabled: body.proxyEnabled,
    });
    if (!proxyResolved.ok) {
      res.status(400).json({ ok: false, error: proxyResolved.error });
      return;
    }

    const { proxyAuthHeader } = resolveDynamicHeaders(
      undefined,
      undefined,
      body.customHeaders,
    );

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 14000);

    try {
      const results: Array<{ title: string; url: string; snippet: string }> = [];
      const ddgUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
      try {
        const { response } = await safePublicRequest(ddgUrl, {
          method: 'GET',
          headers: {
            'User-Agent':
              'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            Accept: 'text/html,application/xhtml+xml',
            'Accept-Language': 'es,en;q=0.9',
          },
          signal: controller.signal,
          proxyUrl: proxyResolved.url,
          proxyAuthHeader,
        });
        if (response.ok) {
          const html = await response.text();
          const blockRegex =
            /<a[^>]+class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:<a[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>|<div[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/div>)?/gi;
          let match: RegExpExecArray | null;
          while ((match = blockRegex.exec(html)) !== null && results.length < maxResults) {
            let rawHref = decodeHtmlEntities(match[1].trim());
            if (rawHref.startsWith('//')) rawHref = `https:${rawHref}`;
            try {
              const parsedHref = new URL(rawHref);
              if (parsedHref.hostname.includes('duckduckgo.com') && parsedHref.searchParams.get('uddg')) {
                rawHref = parsedHref.searchParams.get('uddg') || rawHref;
              }
            } catch {
              // keep rawHref
            }
            if (!/^https?:\/\//i.test(rawHref)) continue;
            const title = decodeHtmlEntities(
              match[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(),
            );
            const snippet = decodeHtmlEntities(
              (match[3] || match[4] || '')
                .replace(/<[^>]+>/g, '')
                .replace(/\s+/g, ' ')
                .trim(),
            );
            if (title) {
              results.push({ title, url: rawHref, snippet });
            }
          }
        }
      } catch {
        // Fallback below
      }

      // Wikipedia API fallback if DuckDuckGo returns empty or blocks headless HTML
      if (results.length === 0) {
        const wikiUrl = `https://es.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&format=json&srlimit=${maxResults}`;
        try {
          const { response: wikiRes } = await safePublicRequest(wikiUrl, {
            method: 'GET',
            headers: { Accept: 'application/json' },
            signal: controller.signal,
            proxyUrl: proxyResolved.url,
            proxyAuthHeader,
          });
          if (wikiRes.ok) {
            const wData = (await wikiRes.json()) as {
              query?: { search?: Array<{ title?: string; snippet?: string; pageid?: number }> };
            };
            for (const item of wData.query?.search || []) {
              if (!item.title) continue;
              results.push({
                title: item.title,
                url: `https://es.wikipedia.org/wiki/${encodeURIComponent(item.title.replace(/ /g, '_'))}`,
                snippet: decodeHtmlEntities((item.snippet || '').replace(/<[^>]+>/g, '')),
              });
            }
          }
        } catch {
          // ignore fallback error
        }
      }

      res.json({ ok: true, query, results });
    } catch (err) {
      res.status(400).json({
        ok: false,
        query,
        results: [],
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      clearTimeout(timer);
    }
  });

  app.post('/api/pi/web/browse', async (req, res) => {
    const body = (req.body || {}) as {
      url?: string;
      proxyEnabled?: boolean;
      proxyUrl?: string;
      customHeaders?: DynamicHeaderInput[];
    };
    const rawUrl = String(body.url || '').trim();
    if (!rawUrl) {
      res.status(400).json({ ok: false, error: 'Se requiere una URL válida para navegar.' });
      return;
    }

    const proxyResolved = resolveProxyUrl(body.proxyUrl, false, {
      targetUrl: rawUrl,
      proxyEnabled: body.proxyEnabled,
    });
    if (!proxyResolved.ok) {
      res.status(400).json({ ok: false, error: proxyResolved.error });
      return;
    }

    const { requestHeaders, proxyAuthHeader } = resolveDynamicHeaders(
      undefined,
      undefined,
      body.customHeaders,
    );

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 16000);
    const startedAt = Date.now();

    try {
      const { response, finalUrl } = await safePublicRequest(rawUrl, {
        method: 'GET',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (compatible; PiAgentResearcher/1.0; +https://piagent.local)',
          Accept: 'text/html,application/json,text/plain,text/markdown,*/*;q=0.8',
          ...requestHeaders,
        },
        signal: controller.signal,
        proxyUrl: proxyResolved.url,
        proxyAuthHeader,
      });

      const rawText = (await response.text()).slice(0, 180_000);
      const contentType = response.contentType || 'text/html';
      const extracted = extractReadableWebContent(rawText, contentType, finalUrl);

      res.json({
        ok: response.ok,
        url: rawUrl,
        finalUrl,
        title: extracted.title,
        contentType,
        textContent: extracted.textContent,
        codeSnippets: extracted.codeSnippets,
        detectedEndpoints: extracted.detectedEndpoints,
        links: extracted.links,
        latencyMs: Math.max(1, Date.now() - startedAt),
        ...(response.ok ? {} : { error: `HTTP ${response.status} al leer ${finalUrl}` }),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(400).json({
        ok: false,
        url: rawUrl,
        finalUrl: rawUrl,
        title: rawUrl,
        contentType: 'text/plain',
        textContent: '',
        codeSnippets: [],
        detectedEndpoints: [],
        links: [],
        error:
          msg === 'AbortError' || (err as Error).name === 'AbortError'
            ? 'Tiempo de espera agotado al navegar la página.'
            : msg,
      });
    } finally {
      clearTimeout(timer);
    }
  });

  app.post('/api/pi/web/execute-integration', async (req, res) => {
    const body = (req.body || {}) as {
      method?: string;
      url?: string;
      headers?: Record<string, string>;
      queryParams?: Record<string, string | number | boolean>;
      body?: unknown;
      secretEnvVar?: string;
      authHeaderName?: string;
      authPrefix?: string;
      docVerified?: boolean;
      docSource?: string;
      proxyEnabled?: boolean;
      proxyUrl?: string;
      customHeaders?: DynamicHeaderInput[];
    };

    if (
      body.docVerified !== true ||
      typeof body.docSource !== 'string' ||
      body.docSource.trim().length < 10
    ) {
      res.status(400).json({
        ok: false,
        status: 400,
        statusText: 'DOCUMENTATION_REQUIRED',
        latencyMs: 0,
        requestSummary: {
          method: String(body.method || 'GET'),
          url: String(body.url || ''),
          headerNames: [],
          docSource: '',
        },
        responseHeaders: {},
        responseBody: null,
        rawText: '',
        error:
          'Bloqueado: PiAgent solo puede ejecutar integraciones por sí mismo si se proporciona previamente la documentación del sistema a integrar.',
      });
      return;
    }

    const method = String(body.method || 'GET').trim().toUpperCase();
    const ALLOWED_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
    if (!ALLOWED_METHODS.has(method)) {
      res.status(400).json({ ok: false, error: `Método HTTP no permitido: ${method}` });
      return;
    }

    const rawUrl = String(body.url || '').trim();
    if (!rawUrl) {
      res.status(400).json({ ok: false, error: 'Falta la URL del endpoint a integrar.' });
      return;
    }

    let finalTargetUrl = rawUrl;
    try {
      const parsed = new URL(rawUrl);
      if (body.queryParams && typeof body.queryParams === 'object') {
        for (const [k, v] of Object.entries(body.queryParams)) {
          if (k && v !== undefined && v !== null) {
            parsed.searchParams.set(String(k), String(v));
          }
        }
      }
      finalTargetUrl = parsed.toString();
    } catch {
      res.status(400).json({ ok: false, error: 'URL de integración inválida.' });
      return;
    }

    const proxyResolved = resolveProxyUrl(body.proxyUrl, false, {
      targetUrl: finalTargetUrl,
      proxyEnabled: body.proxyEnabled,
    });
    if (!proxyResolved.ok) {
      res.status(400).json({ ok: false, error: proxyResolved.error });
      return;
    }

    const { requestHeaders: dynamicHeaders, proxyAuthHeader } = resolveDynamicHeaders(
      undefined,
      undefined,
      body.customHeaders,
    );

    const outgoingHeaders: Record<string, string> = { ...dynamicHeaders };
    if (body.headers && typeof body.headers === 'object') {
      for (const [k, v] of Object.entries(body.headers)) {
        const cleanName = String(k || '').trim();
        const cleanVal = String(v ?? '').replace(/[\r\n]/g, '').trim();
        if (!cleanName || !cleanVal || !/^[a-zA-Z0-9-]+$/.test(cleanName)) continue;
        if (RESERVED_HOP_BY_HOP_HEADERS.has(cleanName.toLowerCase())) continue;
        outgoingHeaders[cleanName] = cleanVal.slice(0, 1200);
      }
    }

    const cleanEnvName = (body.secretEnvVar || '').trim().toUpperCase();
    if (cleanEnvName) {
      if (!SAFE_SECRET_ENV_REGEX.test(cleanEnvName)) {
        res.status(400).json({
          ok: false,
          error: `Nombre de secreto no permitido: ${cleanEnvName}`,
        });
        return;
      }
      const secretVal = (process.env[cleanEnvName] || '').trim();
      if (secretVal) {
        const headerName =
          body.authHeaderName && /^[a-zA-Z0-9-]+$/.test(body.authHeaderName.trim())
            ? body.authHeaderName.trim()
            : 'Authorization';
        const prefix = body.authPrefix ?? (headerName.toLowerCase() === 'authorization' ? 'Bearer ' : '');
        outgoingHeaders[headerName] = `${prefix}${secretVal}`;
      }
    }

    let serializedBody: string | undefined;
    if (method !== 'GET' && body.body !== undefined && body.body !== null) {
      if (typeof body.body === 'string') {
        serializedBody = body.body;
      } else {
        serializedBody = JSON.stringify(body.body);
        if (!outgoingHeaders['Content-Type'] && !outgoingHeaders['content-type']) {
          outgoingHeaders['Content-Type'] = 'application/json';
        }
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 18000);
    const startedAt = Date.now();

    try {
      const { response, finalUrl } = await safePublicRequest(finalTargetUrl, {
        method: method as 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
        headers: outgoingHeaders,
        body: serializedBody,
        signal: controller.signal,
        proxyUrl: proxyResolved.url,
        proxyAuthHeader,
      });

      const rawText = (await response.text()).slice(0, 32_000);
      let parsedBody: unknown = rawText;
      try {
        parsedBody = JSON.parse(rawText);
      } catch {
        // Keep text body if non-JSON
      }

      const safeRespHeaders: Record<string, string> = {};
      if (response.headers) {
        for (const [k, v] of Object.entries(response.headers)) {
          if (k === 'set-cookie') continue;
          safeRespHeaders[k] = v.slice(0, 300);
        }
      }

      res.json({
        ok: response.ok,
        status: response.status,
        statusText: response.ok ? 'OK' : `HTTP ${response.status}`,
        latencyMs: Math.max(1, Date.now() - startedAt),
        requestSummary: {
          method,
          url: finalUrl,
          headerNames: Object.keys(outgoingHeaders),
          docSource: body.docSource.slice(0, 240),
        },
        responseHeaders: safeRespHeaders,
        responseBody: parsedBody,
        rawText,
        ...(response.ok ? {} : { error: `El endpoint respondió con HTTP ${response.status}` }),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(400).json({
        ok: false,
        status: 0,
        statusText: 'ERROR',
        latencyMs: Math.max(1, Date.now() - startedAt),
        requestSummary: {
          method,
          url: finalTargetUrl,
          headerNames: Object.keys(outgoingHeaders),
          docSource: body.docSource.slice(0, 240),
        },
        responseHeaders: {},
        responseBody: null,
        rawText: '',
        error:
          msg === 'AbortError' || (err as Error).name === 'AbortError'
            ? 'Tiempo de espera agotado ejecutando la integración.'
            : msg,
      });
    } finally {
      clearTimeout(timer);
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

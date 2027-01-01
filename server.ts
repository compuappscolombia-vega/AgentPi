import dotenv from 'dotenv';
import { AsyncLocalStorage } from 'node:async_hooks';
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import express from 'express';
import fs from 'fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'path';
import tls from 'node:tls';
import { fileURLToPath } from 'url';
import zlib from 'node:zlib';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { PIAGENT_VERSION } from './src/lib/appVersion.ts';
import {
  deleteVaultSecret,
  getLocalEnvImportCandidates,
  getScopedVaultSecret,
  getVaultSummary,
  importLocalEnvToUserVault,
  initPcVault,
  listVaultSecretsStatus,
  normalizeAuthenticatedUserScope,
  readLocalAccountsState,
  readLocalWorkspaceSnapshot,
  SAFE_VAULT_KEY_REGEX,
  setVaultSecret,
  syncPersistedVersionState,
  writeLocalAccountsState,
  writeLocalWorkspaceSnapshot,
} from './server/pcVault.ts';
import {
  attachTunnelHeadersFromRequest,
  registerSessionTunnelRoutes,
} from './server/sessionTunnel.ts';
import { registerAssetBridgeRoutes } from './server/assetBridge.ts';
import { registerProjectZipExportRoutes } from './server/projectZipExport.ts';
import { registerBoardroomCliRoutes } from './server/boardroomCliBridge.ts';
import { registerSilentAuditorRoutes } from './server/silentAuditor.ts';
import { registerGitHubSecurityRoutes } from './server/githubSecurityLab.ts';
import { registerVisionAssistantRoutes } from './server/visionAssistant.ts';
import {
  activateLocalModel,
  readGgufHeaderSummary,
  scanLocalModelsOnPc,
  stopManagedLlamaServer,
  validateGgufFilePath,
  type LocalModelActivationRequest,
} from './server/localModelsReader.ts';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
const localEnvFile = path.resolve(process.cwd(), '.env.local');
const HAS_LOCAL_ENV_FILE = fs.existsSync(localEnvFile);
if (HAS_LOCAL_ENV_FILE) {
  dotenv.config({ path: localEnvFile, override: true });
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

interface PiRequestVaultContext {
  userScope: string | null;
  reqSecrets: Record<string, string>;
}

const piRequestVaultContext = new AsyncLocalStorage<PiRequestVaultContext>();

function parseUserSecretsHeader(rawHeader: string | undefined): Record<string, string> {
  const out = Object.create(null) as Record<string, string>;
  if (!rawHeader || typeof rawHeader !== 'string') return out;
  const trimmed = rawHeader.trim();
  if (!trimmed || trimmed.length > 65536) return out;
  try {
    const decoded = Buffer.from(trimmed, 'base64').toString('utf8');
    const parsed = JSON.parse(decoded) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return out;
    let count = 0;
    for (const [k, v] of Object.entries(parsed)) {
      if (count >= 40) break;
      const upper = k.trim().toUpperCase();
      if (!SAFE_VAULT_KEY_REGEX.test(upper)) continue;
      if (typeof v !== 'string') continue;
      const cleanVal = v.replace(/[\r\n]/g, '').trim();
      if (!cleanVal || cleanVal.length > 4096) continue;
      out[upper] = cleanVal;
      count++;
    }
  } catch {
    // Ignore malformed client secrets header
  }
  return out;
}

function getActiveRequestScope(): string | null {
  return piRequestVaultContext.getStore()?.userScope || null;
}

function resolveUserSecretValue(envName: string): string {
  const ctx = piRequestVaultContext.getStore();
  if (!ctx?.userScope) return '';
  return getScopedVaultSecret(ctx.userScope, envName, ctx.reqSecrets);
}

function requireAuthScope(_req: express.Request, res: express.Response): string | null {
  const scope = getActiveRequestScope();
  if (!scope) {
    res.status(401).json({
      ok: false,
      authRequired: true,
      error:
        'Debes iniciar sesión o registrarte en PiAgent para ejecutar trabajos o usar conectores privados.',
    });
    return null;
  }
  return scope;
}

function getGeminiClient(allowTranslatePlatformFallback = false): GoogleGenAI {
  const userKey = resolveUserSecretValue('GEMINI_API_KEY');
  const apiKey =
    userKey ||
    (allowTranslatePlatformFallback && !HAS_LOCAL_ENV_FILE
      ? (process.env.GEMINI_API_KEY || '').trim()
      : '');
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

function getGeminiTtsClient(): GoogleGenAI | null {
  const userKey = resolveUserSecretValue('GEMINI_API_KEY');
  const apiKey = userKey || (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function buildPcm16MonoWavBuffer(pcmBuffer: Buffer, sampleRate = 24000): Buffer {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmBuffer.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcmBuffer.length, 40);
  return Buffer.concat([header, pcmBuffer]);
}

interface IncomingAttachment {
  name?: string;
  mimeType?: string;
  kind?: 'image' | 'pdf' | 'text' | 'csv' | 'zip';
  base64Data?: string;
  serverFileId?: string;
  textContent?: string;
  previewMeta?: string;
}

interface IncomingMessage {
  role: 'user' | 'assistant';
  content: string;
  attachments?: IncomingAttachment[];
}

interface UploadedPdfRecord {
  id: string;
  userScope: string | null;
  filePath: string;
  fileName: string;
  sizeBytes: number;
  extractedText: string;
  createdAt: number;
  geminiFile?: {
    uri: string;
    name: string;
    mimeType: string;
  };
}

const PDF_UPLOAD_DIR = path.join(os.tmpdir(), 'piagent-pdfs');
const PDF_TTL_MS = 6 * 60 * 60 * 1000;
const uploadedPdfRegistry = new Map<string, UploadedPdfRecord>();

function ensurePdfUploadDir() {
  try {
    fs.mkdirSync(PDF_UPLOAD_DIR, { recursive: true });
  } catch {
    // ignore
  }
}

function cleanupExpiredUploadedPdfs() {
  const now = Date.now();
  for (const [id, rec] of uploadedPdfRegistry.entries()) {
    if (now - rec.createdAt > PDF_TTL_MS) {
      uploadedPdfRegistry.delete(id);
      try {
        if (fs.existsSync(rec.filePath)) fs.unlinkSync(rec.filePath);
      } catch {
        // ignore
      }
    }
  }
}

const pdfCleanupTimer = setInterval(cleanupExpiredUploadedPdfs, 30 * 60 * 1000);
pdfCleanupTimer.unref?.();

const ALLOWED_INLINE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'application/pdf',
]);

function extractPdfTextFromBuffer(buf: Buffer, maxChars = 48_000, maxStreams = 160): string {
  try {
    const chunks: string[] = [];
    let accumulatedLen = 0;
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
      while ((m = litRegex.exec(src)) !== null && accumulatedLen < maxChars) {
        const cleaned = decodePdfString(m[1]).trim();
        if (cleaned) {
          chunks.push(cleaned);
          accumulatedLen += cleaned.length + 1;
        }
      }
      const arrRegex = /\[((?:[^[\]]|\([^)]*\))*)\]\s*TJ/g;
      while ((m = arrRegex.exec(src)) !== null && accumulatedLen < maxChars) {
        const inner = m[1];
        const partRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
        let pm: RegExpExecArray | null;
        let line = '';
        while ((pm = partRegex.exec(inner)) !== null) {
          line += decodePdfString(pm[1]);
        }
        const trimmedLine = line.trim();
        if (trimmedLine) {
          chunks.push(trimmedLine);
          accumulatedLen += trimmedLine.length + 1;
        }
      }
    };

    const latin = buf.toString('latin1');
    const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
    let sm: RegExpExecArray | null;
    let scannedStreams = 0;
    while ((sm = streamRegex.exec(latin)) !== null && scannedStreams < maxStreams) {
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
      if (accumulatedLen >= maxChars) break;
    }

    if (chunks.length === 0) {
      collectTextOperators(latin);
    }

    return chunks.join(' ').replace(/\s+/g, ' ').trim().slice(0, maxChars);
  } catch {
    return '';
  }
}

function extractPdfTextFallback(base64Data?: string): string {
  if (!base64Data) return '';
  try {
    // Decode up to ~32 MB of the PDF buffer for text extraction without rejecting larger PDFs
    const maxB64Len = Math.min(base64Data.length, 44_000_000);
    const sliceLen = maxB64Len - (maxB64Len % 4);
    const buf = Buffer.from(base64Data.slice(0, sliceLen), 'base64');
    return extractPdfTextFromBuffer(buf, 32_000, 120);
  } catch {
    return '';
  }
}

function extractPdfTextFromFile(filePath: string): string {
  try {
    const stat = fs.statSync(filePath);
    const maxScanBytes = Math.min(stat.size, 64 * 1024 * 1024);
    if (maxScanBytes <= 0) return '';
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(maxScanBytes);
    fs.readSync(fd, buf, 0, maxScanBytes, 0);
    fs.closeSync(fd);
    return extractPdfTextFromBuffer(buf, 48_000, 220);
  } catch {
    return '';
  }
}

function getScopedUploadedPdf(fileId?: string): UploadedPdfRecord | null {
  if (!fileId || typeof fileId !== 'string') return null;
  const rec = uploadedPdfRegistry.get(fileId);
  if (!rec) return null;
  const activeScope = piRequestVaultContext.getStore()?.userScope || null;
  if (rec.userScope && activeScope && rec.userScope !== activeScope) return null;
  if (!fs.existsSync(rec.filePath)) {
    uploadedPdfRegistry.delete(fileId);
    return null;
  }
  return rec;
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
    } else if ((kind === 'text' || kind === 'csv' || kind === 'zip') && att.textContent) {
      extraBlocks.push(
        `[Archivo adjunto: ${safeName} (${kind.toUpperCase()}${att.previewMeta ? ` · ${att.previewMeta}` : ''})]\n${kind === 'zip' ? String(att.textContent).slice(0, 120000) : `\`\`\`\n${String(att.textContent).slice(0, 120000)}\n\`\`\``}`,
      );
    } else if (kind === 'pdf') {
      const uploadedRec = getScopedUploadedPdf(att.serverFileId);
      const extracted =
        (att.textContent && att.textContent.trim()) ||
        (uploadedRec?.extractedText && uploadedRec.extractedText.trim()) ||
        extractPdfTextFallback(att.base64Data);
      if (extracted) {
        extraBlocks.push(
          `[Documento PDF adjunto: ${safeName}${att.previewMeta ? ` (${att.previewMeta})` : ''}]\nContenido extraído:\n\`\`\`\n${extracted.slice(0, 48_000)}\n\`\`\``,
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
  groupParticipants?: string[];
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
    'Formato de código y proyectos ZIP: Cuando generes código fuente, scripts, configuraciones o actualices archivos de un proyecto .zip, coloca cada archivo completo en su propio bloque Markdown (```lenguaje) indicando SIEMPRE la ruta relativa exacta inmediatamente antes del bloque (ej. `**Archivo:** \`src/App.tsx\``) o en la primera línea (`// filepath: src/App.tsx`) para que el empaquetador automático de PiAgent genere el .zip actualizado manteniendo la estructura intacta.',
    'Documentación entregable en PDF: Cuando el usuario solicite documentación de procesos, especificaciones, arquitectura, actas o manuales en PDF, redacta el documento completo con encabezados Markdown claros (#, ##, ###), listas, tablas y bloques técnicos; el usuario podrá descargarlo directamente en PDF con un clic.',
    Array.isArray(body.roleConfig?.groupParticipants) &&
    body.roleConfig.groupParticipants.length >= 2
      ? `Mesa grupal interactiva activa: Participan el usuario y los roles [${body.roleConfig.groupParticipants.join(', ')}]. Cumple EXCLUSIVAMENTE tu rol "${roleTitle}" (no hables en nombre de otro rol ni adoptes su personalidad), pero SÍ responde al usuario e interactúa directamente con lo que acaban de decir los otros roles sobre el tema.`
      : `Aislamiento estricto de rol: En una misma sesión pueden convivir varios roles independientes. Cumple EXCLUSIVAMENTE el rol "${roleTitle}" sin mezclar instrucciones, memoria de personaje ni contexto de otros roles.`,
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
      status: 400,
      message:
        'Tu cuenta aún no tiene configurada GEMINI_API_KEY en tu bóveda privada. Abre Panel de control → Llaves para añadir tu clave (o selecciona Ollama Local / Groq / Webservice).',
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
        'Tu clave de API de Gemini no es válida o no tiene permisos. Verifica GEMINI_API_KEY en Panel de control → Llaves.',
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
  const vaultSummary = initPcVault();
  const persistedVersionState = syncPersistedVersionState(PIAGENT_VERSION);
  const app = express();
  app.use(express.json({ limit: '50mb' }));

  const PUBLIC_API_PATHS = new Set([
    '/api/health',
    '/api/system/version',
    '/api/system/check-update',
    '/api/connectors/available',
    '/api/vault/info',
    '/api/mcp/oauth/callback',
    '/api/asset-bridge/health',
  ]);

  app.use('/api', (req, res, next) => {
    const userScope = normalizeAuthenticatedUserScope(req.header('x-pi-user-scope'));
    const reqSecrets = userScope
      ? parseUserSecretsHeader(req.header('x-pi-user-secrets'))
      : Object.create(null);

    piRequestVaultContext.run({ userScope, reqSecrets }, () => {
      const cleanPath = req.path.replace(/\/+$/, '') || '/';
      const fullApiPath = `/api${cleanPath === '/' ? '' : cleanPath}`;
      const isPublicAssetBridgePlayback =
        req.method === 'GET' &&
        (fullApiPath.startsWith('/api/asset-bridge/video/') ||
          fullApiPath.startsWith('/api/asset-bridge/status/'));
      if (PUBLIC_API_PATHS.has(fullApiPath) || isPublicAssetBridgePlayback) {
        next();
        return;
      }
      if (!requireAuthScope(req, res)) {
        return;
      }
      if (userScope && !fullApiPath.startsWith('/api/session-tunnel/')) {
        const tunnelStatus = attachTunnelHeadersFromRequest(userScope, req, res);
        if (!tunnelStatus.allowed) {
          res.status(429).json({
            ok: false,
            limitExceeded: true,
            error:
              'No es permitido tener 3 o más sesiones abiertas simultáneamente con la misma cuenta.',
            peerSessionIds: tunnelStatus.peerSessionIds,
            revision: tunnelStatus.revision,
          });
          return;
        }
      }
      next();
    });
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      agent: 'Agent',
      version: persistedVersionState.version,
      buildVersion: PIAGENT_VERSION,
      storage: 'local-only',
      desktopApp: vaultSummary.isDesktopApp,
      vaultInitialized: vaultSummary.initialized,
    });
  });

  registerSessionTunnelRoutes(app, requireAuthScope);
  registerAssetBridgeRoutes(app, requireAuthScope);
  registerProjectZipExportRoutes(app, requireAuthScope);
  registerBoardroomCliRoutes(app, requireAuthScope);
  registerSilentAuditorRoutes(app, requireAuthScope);
  registerGitHubSecurityRoutes(app, requireAuthScope);
  registerVisionAssistantRoutes(app, requireAuthScope);

  app.get('/api/system/version', (_req, res) => {
    const latestState = syncPersistedVersionState(PIAGENT_VERSION);
    res.json({
      ok: true,
      version: latestState.version,
      buildVersion: PIAGENT_VERSION,
      highestVersion: latestState.highestVersion,
      previousVersion: latestState.previousVersion,
      displayVersion: latestState.displayVersion,
      desktopApp: vaultSummary.isDesktopApp,
    });
  });

  const DEFAULT_GITHUB_RELEASE_API =
    'https://api.github.com/repos/compuappscolombia-vega/AgentPi/releases/latest';
  const DEFAULT_GITHUB_TAGS_API =
    'https://api.github.com/repos/compuappscolombia-vega/AgentPi/tags?per_page=1';
  const DEFAULT_GITHUB_REPO_URL =
    'https://github.com/compuappscolombia-vega/AgentPi';
  const UPDATE_CHECK_CACHE_TTL_MS = 5 * 60 * 1000;

  interface CachedUpdateResult {
    key: string;
    expiresAt: number;
    payload: {
      ok: boolean;
      currentVersion: string;
      latestVersion: string | null;
      updateAvailable: boolean;
      releaseUrl: string;
      downloadUrl: string;
      notes: string;
      sourceUrl: string;
      canAutoApplyLocal: boolean;
      checkedAt: string;
      message: string;
    };
  }
  let updateCheckCache: CachedUpdateResult | null = null;

  const isLocalGitCheckout = (): boolean => {
    try {
      return !vaultSummary.isDesktopApp && fs.existsSync(path.join(process.cwd(), '.git'));
    } catch {
      return false;
    }
  };

  const isStrictLoopbackRequest = (req: express.Request): boolean => {
    const rawIp = String(req.socket?.remoteAddress || req.ip || '').trim().toLowerCase();
    const ipOk =
      rawIp === '127.0.0.1' || rawIp === '::1' || rawIp === '::ffff:127.0.0.1';
    const rawHost = String(req.header('host') || '').trim().toLowerCase();
    const hostWithoutPort = rawHost.startsWith('[')
      ? rawHost.slice(1, rawHost.indexOf(']') > 0 ? rawHost.indexOf(']') : rawHost.length)
      : rawHost.split(':')[0];
    const hostOk =
      hostWithoutPort === 'localhost' ||
      hostWithoutPort === '127.0.0.1' ||
      hostWithoutPort === '::1';
    return ipOk && hostOk;
  };

  const compareSemverStr = (a: string, b: string): number => {
    const parse = (raw: string) => {
      const m = String(raw || '').trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)/);
      return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
    };
    const [a1, a2, a3] = parse(a);
    const [b1, b2, b3] = parse(b);
    if (a1 !== b1) return a1 - b1;
    if (a2 !== b2) return a2 - b2;
    return a3 - b3;
  };

  const readSavedUpdateFeedUrl = (): string => {
    const envFeed = (process.env.PIAGENT_UPDATE_URL || '').trim();
    if (envFeed) return envFeed;
    try {
      const cfgPath = path.join(vaultSummary.dataDir, 'update-config.json');
      if (fs.existsSync(cfgPath)) {
        const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { feedUrl?: string };
        if (typeof parsed?.feedUrl === 'string' && parsed.feedUrl.trim()) {
          return parsed.feedUrl.trim();
        }
      }
    } catch {
      // ignore invalid update-config.json
    }
    return '';
  };

  app.get('/api/system/check-update', async (req, res) => {
    const rawQueryUrl = typeof req.query.feedUrl === 'string' ? req.query.feedUrl.trim() : '';
    const forceRefresh = req.query.force === '1' || req.query.force === 'true';
    const configuredUrl = rawQueryUrl || readSavedUpdateFeedUrl();
    const targetUrl = configuredUrl || DEFAULT_GITHUB_RELEASE_API;
    const isDefaultGithub = !configuredUrl;
    const canAutoApplyLocal = isLocalGitCheckout();

    let parsedTarget: URL;
    try {
      parsedTarget = new URL(targetUrl);
    } catch {
      res.status(400).json({ ok: false, error: 'URL de canal de actualización inválida.' });
      return;
    }

    const hostname = parsedTarget.hostname.toLowerCase();
    const isLoopback = hostname === 'localhost' || hostname === '127.0.0.1';
    if (parsedTarget.protocol !== 'https:' && !(parsedTarget.protocol === 'http:' && isLoopback)) {
      res.status(400).json({ ok: false, error: 'El canal de actualización remoto debe usar HTTPS.' });
      return;
    }
    if (!isLoopback && isPrivateOrLoopbackIpOrHost(hostname)) {
      res.status(400).json({ ok: false, error: 'No se permiten direcciones IP privadas para actualizaciones.' });
      return;
    }

    const cacheKey = parsedTarget.toString();
    if (!forceRefresh && updateCheckCache && updateCheckCache.key === cacheKey && Date.now() < updateCheckCache.expiresAt) {
      res.json({
        ...updateCheckCache.payload,
        canAutoApplyLocal,
        cached: true,
      });
      return;
    }

    const safeHttp = (u: string) => (/^https:\/\//i.test(u) ? u : '');
    const checkedAt = new Date().toISOString();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const upstream = await fetch(parsedTarget.toString(), {
        signal: controller.signal,
        headers: {
          Accept: 'application/json, text/plain, */*',
          'User-Agent': `PiAgent/${PIAGENT_VERSION}`,
        },
      });

      if (!upstream.ok) {
        // If the default GitHub repo has tags but no formal Release yet, check latest tag
        if (isDefaultGithub && upstream.status === 404) {
          try {
            const tagsRes = await fetch(DEFAULT_GITHUB_TAGS_API, {
              signal: controller.signal,
              headers: {
                Accept: 'application/vnd.github+json',
                'User-Agent': `PiAgent/${PIAGENT_VERSION}`,
              },
            });
            if (tagsRes.ok) {
              const tags = (await tagsRes.json()) as Array<{ name?: string }>;
              const firstTag = Array.isArray(tags) ? String(tags[0]?.name || '').trim() : '';
              const tagVersion = firstTag.replace(/^v/i, '');
              if (tagVersion && /^\d+\.\d+\.\d+/.test(tagVersion)) {
                const updateAvailable = compareSemverStr(tagVersion, PIAGENT_VERSION) > 0;
                const payload = {
                  ok: true,
                  currentVersion: PIAGENT_VERSION,
                  latestVersion: tagVersion,
                  updateAvailable,
                  releaseUrl: safeHttp(`${DEFAULT_GITHUB_REPO_URL}/releases/tag/${encodeURIComponent(firstTag)}`),
                  downloadUrl: '',
                  notes: '',
                  sourceUrl: DEFAULT_GITHUB_TAGS_API,
                  canAutoApplyLocal,
                  checkedAt,
                  message: updateAvailable
                    ? `Nueva versión v${tagVersion} detectada en el repositorio (tienes v${PIAGENT_VERSION}).`
                    : `PiAgent v${PIAGENT_VERSION} está al día.`,
                };
                updateCheckCache = {
                  key: cacheKey,
                  expiresAt: Date.now() + UPDATE_CHECK_CACHE_TTL_MS,
                  payload,
                };
                res.json({ ...payload, cached: false });
                return;
              }
            }
          } catch {
            // Fall through to standard 404 message below
          }
        }

        res.json({
          ok: false,
          currentVersion: PIAGENT_VERSION,
          latestVersion: null,
          updateAvailable: false,
          releaseUrl: '',
          downloadUrl: '',
          notes: '',
          sourceUrl: parsedTarget.toString(),
          canAutoApplyLocal,
          checkedAt,
          cached: false,
          message:
            upstream.status === 404
              ? 'Aún no hay una versión publicada en el canal remoto configurado.'
              : `El servidor de actualizaciones respondió HTTP ${upstream.status}.`,
        });
        return;
      }

      const rawText = await upstream.text();
      let latestVersion = '';
      let releaseUrl = '';
      let downloadUrl = '';
      let notes = '';

      if (/\.ya?ml$/i.test(parsedTarget.pathname)) {
        const verMatch = rawText.match(/^version:\s*['"]?([^\s'"]+)/m);
        if (verMatch?.[1]) latestVersion = verMatch[1].trim();
        const pathMatch = rawText.match(/^path:\s*['"]?([^\r\n'"]+)/m);
        if (pathMatch?.[1]) {
          downloadUrl = new URL(pathMatch[1].trim(), parsedTarget).toString();
        }
      } else {
        try {
          const json = JSON.parse(rawText) as {
            tag_name?: string;
            version?: string;
            html_url?: string;
            releaseUrl?: string;
            downloadUrl?: string;
            body?: string;
            notes?: string;
            assets?: Array<{ name?: string; browser_download_url?: string }>;
          };
          latestVersion = String(json.version || json.tag_name || '').trim().replace(/^v/i, '');
          releaseUrl = String(json.html_url || json.releaseUrl || '').trim();
          downloadUrl = String(json.downloadUrl || '').trim();
          notes = String(json.notes || json.body || '').trim().slice(0, 400);
          if (!downloadUrl && Array.isArray(json.assets)) {
            const exeAsset = json.assets.find(
              (a) =>
                typeof a?.name === 'string' &&
                /\.exe$/i.test(a.name) &&
                !/blockmap/i.test(a.name) &&
                a.browser_download_url,
            );
            if (exeAsset?.browser_download_url) {
              downloadUrl = exeAsset.browser_download_url;
            }
          }
        } catch {
          const verMatch = rawText.match(/\b(\d+\.\d+\.\d+)\b/);
          if (verMatch?.[1]) latestVersion = verMatch[1];
        }
      }

      const updateAvailable =
        Boolean(latestVersion) && compareSemverStr(latestVersion, PIAGENT_VERSION) > 0;

      const payload = {
        ok: true,
        currentVersion: PIAGENT_VERSION,
        latestVersion: latestVersion || PIAGENT_VERSION,
        updateAvailable,
        releaseUrl: safeHttp(releaseUrl),
        downloadUrl: safeHttp(downloadUrl),
        notes,
        sourceUrl: parsedTarget.toString(),
        canAutoApplyLocal,
        checkedAt,
        message: updateAvailable
          ? `Nueva versión v${latestVersion} disponible (tienes v${PIAGENT_VERSION}).`
          : `PiAgent v${PIAGENT_VERSION} está al día.`,
      };

      updateCheckCache = {
        key: cacheKey,
        expiresAt: Date.now() + UPDATE_CHECK_CACHE_TTL_MS,
        payload,
      };

      res.json({ ...payload, cached: false });
    } catch (err) {
      res.json({
        ok: false,
        currentVersion: PIAGENT_VERSION,
        latestVersion: null,
        updateAvailable: false,
        releaseUrl: '',
        downloadUrl: '',
        notes: '',
        sourceUrl: parsedTarget.toString(),
        canAutoApplyLocal,
        checkedAt,
        cached: false,
        message:
          err instanceof Error && err.name === 'AbortError'
            ? 'Tiempo de espera agotado consultando el canal de actualizaciones.'
            : 'No se pudo consultar el canal de actualizaciones en este momento.',
      });
    } finally {
      clearTimeout(timer);
    }
  });

  app.post('/api/system/apply-update', (req, res) => {
    // Reject cross-origin requests and non-loopback callers
    const originHeader = String(req.header('origin') || '').trim();
    const expectedHost = String(req.header('x-forwarded-host') || req.header('host') || '').trim().toLowerCase();
    const requestedWith = String(req.header('x-requested-with') || '').trim();
    if (originHeader) {
      try {
        if (new URL(originHeader).host.toLowerCase() !== expectedHost && !requestedWith) {
          res.status(403).json({ ok: false, error: 'Origen no autorizado para aplicar actualizaciones.' });
          return;
        }
      } catch {
        res.status(403).json({ ok: false, error: 'Cabecera Origin inválida.' });
        return;
      }
    } else if (!requestedWith) {
      res.status(403).json({ ok: false, error: 'Falta cabecera de verificación para aplicar actualizaciones.' });
      return;
    }

    if (!isStrictLoopbackRequest(req)) {
      res.status(403).json({
        ok: false,
        error: 'La actualización directa de repositorio solo está disponible en instalaciones locales (localhost).',
      });
      return;
    }

    if (vaultSummary.isDesktopApp) {
      res.status(400).json({
        ok: false,
        error: 'La app de escritorio instalada debe actualizarse mediante el actualizador integrado.',
      });
      return;
    }

    const cwd = process.cwd();
    if (!fs.existsSync(path.join(cwd, '.git'))) {
      res.status(400).json({
        ok: false,
        error: 'Esta carpeta no es un repositorio Git. Ejecuta ACTUALIZAR-PIAGENT.bat o descarga el nuevo instalador .exe.',
      });
      return;
    }

    const previousVersion = PIAGENT_VERSION;
    const nonInteractiveGitEnv = {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GCM_INTERACTIVE: 'never',
      GIT_ASKPASS: 'echo',
    };
    try {
      const statusOut = execFileSync('git', ['status', '--porcelain'], {
        cwd,
        env: nonInteractiveGitEnv,
        encoding: 'utf8',
        timeout: 10000,
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim();
      if (statusOut) {
        res.status(409).json({
          ok: false,
          error: 'Hay cambios locales sin guardar en la carpeta. Ejecuta ACTUALIZAR-PIAGENT.bat o guarda tus cambios antes de actualizar.',
        });
        return;
      }

      const pullOut = execFileSync(
        'git',
        ['-c', 'credential.interactive=never', 'pull', '--ff-only'],
        {
          cwd,
          env: nonInteractiveGitEnv,
          encoding: 'utf8',
          timeout: 20000,
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      ).trim();

      const alreadyUpToDate = /already up to date|ya está actualizado/i.test(pullOut);

      const checkScript = path.join(cwd, 'electron', 'build-win-exe.mjs');
      let depsWarning = '';
      if (fs.existsSync(checkScript)) {
        try {
          execFileSync(process.execPath, [checkScript, '--check-build-deps'], {
            cwd,
            encoding: 'utf8',
            timeout: 20000,
            stdio: ['ignore', 'pipe', 'pipe'],
          });
        } catch {
          depsWarning = ' Algunas dependencias cambiaron; si notas errores ejecuta ACTUALIZAR-PIAGENT.bat.';
        }
      }

      let updatedVersion = previousVersion;
      try {
        const pkg = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8')) as { version?: string };
        if (typeof pkg.version === 'string' && pkg.version.trim()) {
          updatedVersion = pkg.version.trim();
        }
      } catch {
        // keep previousVersion
      }

      updateCheckCache = null;

      res.json({
        ok: true,
        updated: !alreadyUpToDate,
        reloadRequired: !alreadyUpToDate,
        previousVersion,
        currentVersion: updatedVersion,
        message: alreadyUpToDate
          ? `PiAgent v${updatedVersion} ya está en la última versión del repositorio.`
          : `Actualización aplicada (v${previousVersion} → v${updatedVersion}). Reinicia el servidor local o recarga para aplicar todos los cambios.${depsWarning}`,
      });
    } catch (err) {
      const stderr =
        err && typeof err === 'object' && 'stderr' in err
          ? String((err as { stderr?: Buffer | string }).stderr || '').trim().slice(0, 260)
          : '';
      const isAuthIssue = /could not read username|authentication failed|permission denied|terminal prompts disabled|invalid username or token|repository not found|\b401\b|\b403\b/i.test(stderr);
      const isTimeout = Boolean(err && typeof err === 'object' && 'killed' in err && (err as { killed?: boolean }).killed);
      res.status(isAuthIssue ? 401 : 500).json({
        ok: false,
        error: isAuthIssue
          ? 'El repositorio de GitHub es privado o requiere inicio de sesión en Git. Actualiza copiando la carpeta completa nueva o ejecutando ACTUALIZAR-PIAGENT.bat.'
          : isTimeout
            ? 'Git tardó demasiado en responder (posible solicitud de inicio de sesión). Actualiza localmente copiando la carpeta nueva y ejecutando ACTUALIZAR-PIAGENT.bat.'
            : stderr
              ? `No se pudo actualizar desde Git: ${stderr}`
              : 'No se pudo completar git pull. Verifica tu conexión o usa ACTUALIZAR-PIAGENT.bat.',
      });
    }
  });

  app.post('/api/files/upload-pdf', (req, res) => {
    ensurePdfUploadDir();
    const rawHeaderName = String(req.header('x-file-name') || 'documento.pdf');
    let decodedName = rawHeaderName;
    try {
      decodedName = decodeURIComponent(rawHeaderName);
    } catch {
      // keep raw
    }
    const safeName = decodedName.replace(/[^\w.\-\s()áéíóúÁÉÍÓÚñÑ]/g, '_').slice(0, 180) || 'documento.pdf';
    const fileId = `pdf_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
    const filePath = path.join(PDF_UPLOAD_DIR, `${fileId}.pdf`);
    const userScope = piRequestVaultContext.getStore()?.userScope || null;

    let sizeBytes = 0;
    let settled = false;
    const writeStream = fs.createWriteStream(filePath);

    const failUpload = (err: unknown) => {
      if (settled) return;
      settled = true;
      try {
        writeStream.destroy();
      } catch {
        // ignore
      }
      try {
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      } catch {
        // ignore
      }
      if (!res.headersSent) {
        res.status(500).json({
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'Error al recibir el archivo PDF en el servidor.',
        });
      }
    };

    req.on('data', (chunk: Buffer) => {
      sizeBytes += chunk.length;
    });
    req.on('aborted', () => failUpload(new Error('Carga del PDF cancelada.')));
    req.on('error', failUpload);
    writeStream.on('error', failUpload);

    writeStream.on('finish', () => {
      if (settled) return;
      settled = true;
      if (sizeBytes === 0) {
        try {
          if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
        } catch {
          // ignore
        }
        res.status(400).json({ ok: false, error: 'El archivo PDF está vacío.' });
        return;
      }

      const extractedText = extractPdfTextFromFile(filePath);
      const record: UploadedPdfRecord = {
        id: fileId,
        userScope,
        filePath,
        fileName: safeName,
        sizeBytes,
        extractedText,
        createdAt: Date.now(),
      };
      uploadedPdfRegistry.set(fileId, record);

      res.json({
        ok: true,
        fileId,
        fileName: safeName,
        sizeBytes,
        extractedText: extractedText.slice(0, 32_000),
      });
    });

    req.pipe(writeStream);
  });

  app.get('/api/files/pdf/:id', (req, res) => {
    const rec = getScopedUploadedPdf(req.params.id);
    if (!rec) {
      res.status(404).json({ ok: false, error: 'PDF no encontrado o expirado.' });
      return;
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${rec.fileName}"`);
    res.sendFile(rec.filePath);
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

      const ensureGeminiPdfFile = async (rec: UploadedPdfRecord) => {
        if (rec.geminiFile?.uri) return rec.geminiFile;
        const uploaded = await ai.files.upload({
          file: rec.filePath,
          config: {
            mimeType: 'application/pdf',
            displayName: rec.fileName,
          },
        });
        let fileInfo = uploaded;
        const fileName = fileInfo.name;
        let attemptsLeft = 24;
        while (fileName && fileInfo.state === 'PROCESSING' && attemptsLeft > 0) {
          attemptsLeft--;
          await new Promise((resolve) => setTimeout(resolve, 2500));
          fileInfo = await ai.files.get({ name: fileName });
        }
        if (fileInfo.state === 'FAILED') {
          throw new Error(`Gemini no pudo procesar el PDF "${rec.fileName}".`);
        }
        if (!fileInfo.uri) {
          throw new Error(`Gemini no devolvió URI para el PDF "${rec.fileName}".`);
        }
        rec.geminiFile = {
          uri: fileInfo.uri,
          name: fileInfo.name || '',
          mimeType: fileInfo.mimeType || 'application/pdf',
        };
        return rec.geminiFile;
      };

      const contents = [];
      for (const msg of messages) {
        const parts: Array<
          | { text: string }
          | { inlineData: { mimeType: string; data: string } }
          | { fileData: { fileUri: string; mimeType: string } }
        > = [];
        const attachments = Array.isArray(msg.attachments)
          ? msg.attachments.slice(0, 5)
          : [];

        for (const att of attachments) {
          const safeName = String(att.name || 'archivo').slice(0, 180);
          const mime = String(att.mimeType || '').toLowerCase();

          if (att.kind === 'pdf' && att.serverFileId) {
            const uploadedRec = getScopedUploadedPdf(att.serverFileId);
            if (uploadedRec) {
              try {
                const geminiFile = await ensureGeminiPdfFile(uploadedRec);
                parts.push({
                  fileData: {
                    fileUri: geminiFile.uri,
                    mimeType: geminiFile.mimeType || 'application/pdf',
                  },
                });
                parts.push({
                  text: `[Archivo adjunto PDF: ${safeName}${att.previewMeta ? ` · ${att.previewMeta}` : ''}]`,
                });
              } catch {
                if (uploadedRec.extractedText) {
                  parts.push({
                    text: `[Documento PDF adjunto: ${safeName}${att.previewMeta ? ` (${att.previewMeta})` : ''}]\nContenido extraído:\n\`\`\`\n${uploadedRec.extractedText}\n\`\`\``,
                  });
                } else {
                  parts.push({
                    text: `[Documento PDF adjunto: ${safeName}${att.previewMeta ? ` (${att.previewMeta})` : ''} — no se pudo cargar mediante Files API]`,
                  });
                }
              }
            } else if (att.textContent) {
              parts.push({
                text: `[Documento PDF adjunto: ${safeName}]\nContenido extraído:\n\`\`\`\n${String(att.textContent).slice(0, 48_000)}\n\`\`\``,
              });
            } else {
              parts.push({
                text: `[Documento PDF adjunto previamente en el historial: ${safeName}]`,
              });
            }
          } else if (
            att.kind === 'pdf' &&
            att.base64Data &&
            ALLOWED_INLINE_MIMES.has(mime)
          ) {
            if (att.base64Data.length <= 20_000_000) {
              parts.push({
                inlineData: {
                  mimeType: mime,
                  data: att.base64Data,
                },
              });
              parts.push({
                text: `[Archivo adjunto PDF: ${safeName}]`,
              });
            } else {
              ensurePdfUploadDir();
              const tmpId = `pdf_b64_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
              const tmpPath = path.join(PDF_UPLOAD_DIR, `${tmpId}.pdf`);
              const rawBuf = Buffer.from(att.base64Data, 'base64');
              fs.writeFileSync(tmpPath, rawBuf);
              const rec: UploadedPdfRecord = {
                id: tmpId,
                userScope: piRequestVaultContext.getStore()?.userScope || null,
                filePath: tmpPath,
                fileName: safeName,
                sizeBytes: rawBuf.length,
                extractedText: extractPdfTextFromBuffer(rawBuf, 48_000, 220),
                createdAt: Date.now(),
              };
              uploadedPdfRegistry.set(tmpId, rec);
              try {
                const geminiFile = await ensureGeminiPdfFile(rec);
                parts.push({
                  fileData: {
                    fileUri: geminiFile.uri,
                    mimeType: geminiFile.mimeType || 'application/pdf',
                  },
                });
                parts.push({
                  text: `[Archivo adjunto PDF: ${safeName}]`,
                });
              } catch {
                parts.push({
                  text: rec.extractedText
                    ? `[Documento PDF adjunto: ${safeName}]\nContenido extraído:\n\`\`\`\n${rec.extractedText}\n\`\`\``
                    : `[Documento PDF adjunto: ${safeName} — sin capa de texto extraíble]`,
                });
              }
            }
          } else if (
            att.kind === 'image' &&
            att.base64Data &&
            att.base64Data.length <= 20_000_000 &&
            ALLOWED_INLINE_MIMES.has(mime)
          ) {
            parts.push({
              inlineData: {
                mimeType: mime,
                data: att.base64Data,
              },
            });
            parts.push({
              text: `[Archivo adjunto imagen: ${safeName}]`,
            });
          } else if ((att.kind === 'text' || att.kind === 'csv' || att.kind === 'zip') && att.textContent) {
            parts.push({
              text: `[Archivo adjunto: ${safeName} (${att.kind.toUpperCase()}${att.previewMeta ? ` · ${att.previewMeta}` : ''})]\n${att.kind === 'zip' ? String(att.textContent).slice(0, 120000) : `\`\`\`\n${String(att.textContent).slice(0, 120000)}\n\`\`\``}`,
            });
          } else if (att.kind === 'pdf') {
            parts.push({
              text: att.textContent
                ? `[Documento PDF adjunto: ${safeName}]\nContenido extraído:\n\`\`\`\n${String(att.textContent).slice(0, 48_000)}\n\`\`\``
                : `[Documento PDF adjunto previamente en el historial: ${safeName}]`,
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

        contents.push({
          role: msg.role === 'assistant' ? 'model' : 'user',
          parts,
        });
      }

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
      const {
        userMessage,
        assistantMessage,
        roleTitle,
        autoLearnMode,
        autoLearnMessageTypes,
      } = req.body as {
        userMessage?: string;
        assistantMessage?: string;
        roleTitle?: string;
        autoLearnMode?: 'aggressive' | 'selective' | 'disabled';
        autoLearnMessageTypes?: string[];
      };

      if (autoLearnMode === 'disabled') {
        res.json({ memories: [] });
        return;
      }

      if (!userMessage?.trim() || !assistantMessage?.trim()) {
        res.json({ memories: [] });
        return;
      }

      const mode = autoLearnMode || 'selective';
      const maxItems = mode === 'aggressive' ? 5 : 3;
      const types =
        Array.isArray(autoLearnMessageTypes) && autoLearnMessageTypes.length > 0
          ? autoLearnMessageTypes
          : ['preferencias', 'conocimiento', 'proyectos', 'tecnico', 'adaptacion', 'usuario'];
      const allowedCats = ['preferencias', 'conocimiento', 'tecnico', 'proyectos', 'adaptacion'].filter((c) =>
        types.includes(c),
      );
      const effectiveCats =
        allowedCats.length > 0
          ? allowedCats
          : ['preferencias', 'conocimiento', 'tecnico', 'proyectos', 'adaptacion'];
      const includeUser = types.includes('usuario') || types.includes('codigo');
      const includeAssistant = types.includes('asistente') || mode === 'aggressive';

      const ai = getGeminiClient();
      const promptText = [
        `Analiza esta interacción entre el usuario y el Agente Pi (rol activo: ${roleTitle || 'General'}).`,
        mode === 'aggressive'
          ? `Objetivo de auto-aprendizaje AGRESIVO: extrae hasta ${maxItems} aprendizajes útiles (preferencias, arquitectura, código, objetivos o decisiones aunque parezcan detalles menores).`
          : `Objetivo de auto-aprendizaje SELECTIVO: identifica máximo ${maxItems} aprendizajes duraderos clave. Si el turno es un saludo o consulta efímera, devuelve [].`,
        `Categorías permitidas exclusivamente: ${effectiveCats.join(', ')}.`,
        includeUser ? `Usuario: ${userMessage}` : '',
        includeAssistant ? `Pi: ${assistantMessage.slice(0, 1400)}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');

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
                      description: `Una de: ${effectiveCats.join(', ')}`,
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
          parsed = candidate
            .filter(
              (m) =>
                typeof m?.content === 'string' &&
                m.content.trim().length > 4 &&
                effectiveCats.includes(String(m.category || '').toLowerCase()),
            )
            .slice(0, maxItems);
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
      const { audioBase64, mimeType, languageHint } = (req.body || {}) as {
        audioBase64?: string;
        mimeType?: string;
        languageHint?: string;
      };

      if (!audioBase64 || typeof audioBase64 !== 'string') {
        res.status(400).json({ error: 'No se recibió audio para transcribir.' });
        return;
      }

      const cleanMime = (mimeType || 'audio/webm').split(';')[0].trim() || 'audio/webm';
      const prompt =
        languageHint && languageHint !== 'auto'
          ? `Transcribe con exactitud el audio hablado. Idioma esperado: ${languageHint}. Devuelve únicamente el texto transcrito sin comentarios ni comillas.`
          : 'Transcribe con exactitud el audio hablado en su idioma original. Devuelve únicamente el texto transcrito sin comentarios ni comillas.';

      const geminiKey =
        resolveUserSecretValue('GEMINI_API_KEY') ||
        (process.env.GEMINI_API_KEY || '').trim();

      let lastErr: unknown = null;

      if (geminiKey) {
        const ai = new GoogleGenAI({
          apiKey: geminiKey,
          httpOptions: {
            headers: {
              'User-Agent': 'aistudio-build',
            },
          },
        });

        const transcribeModels = [
          'gemini-3.5-transcribe',
          'gemini-4-hydrogen',
          'gemini-3.5-flash-lite',
        ];

        for (let i = 0; i < transcribeModels.length; i++) {
          try {
            const response = await ai.models.generateContent({
              model: transcribeModels[i],
              contents: {
                parts: [
                  {
                    inlineData: {
                      mimeType: cleanMime,
                      data: audioBase64,
                    },
                  },
                  { text: prompt },
                ],
              },
            });
            const textOut = (response.text ?? '').trim();
            res.json({ text: textOut });
            return;
          } catch (err) {
            lastErr = err;
            if (isAuthOrKeyError(err)) {
              break;
            }
            if (i < transcribeModels.length - 1 && isRetryableGeminiError(err)) {
              await sleep(350 * (i + 1));
            }
          }
        }
      }

      // Fallback to Groq Whisper or OpenAI Whisper if user has those keys configured
      const groqKey =
        resolveUserSecretValue('GROQ_API_KEY') ||
        (process.env.GROQ_API_KEY || '').trim();
      const openaiKey =
        resolveUserSecretValue('OPENAI_API_KEY') ||
        (process.env.OPENAI_API_KEY || '').trim();

      const whisperTargets: Array<{
        url: string;
        key: string;
        model: string;
      }> = [];
      if (groqKey) {
        whisperTargets.push({
          url: 'https://api.groq.com/openai/v1/audio/transcriptions',
          key: groqKey,
          model: 'whisper-large-v3-turbo',
        });
      }
      if (openaiKey) {
        whisperTargets.push({
          url: 'https://api.openai.com/v1/audio/transcriptions',
          key: openaiKey,
          model: 'whisper-1',
        });
      }

      if (whisperTargets.length > 0) {
        const audioBuffer = Buffer.from(audioBase64, 'base64');
        const ext = cleanMime.includes('ogg')
          ? 'ogg'
          : cleanMime.includes('mp4') || cleanMime.includes('m4a')
            ? 'm4a'
            : cleanMime.includes('wav')
              ? 'wav'
              : 'webm';
        const shortLang =
          languageHint && languageHint !== 'auto'
            ? languageHint.split('-')[0].toLowerCase()
            : '';

        for (const target of whisperTargets) {
          try {
            const formData = new FormData();
            formData.append(
              'file',
              new Blob([audioBuffer], { type: cleanMime }),
              `dictation.${ext}`,
            );
            formData.append('model', target.model);
            if (shortLang) {
              formData.append('language', shortLang);
            }
            const wResp = await fetch(target.url, {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${target.key}`,
              },
              body: formData,
            });
            if (wResp.ok) {
              const wData = (await wResp.json()) as { text?: string };
              res.json({ text: (wData.text || '').trim() });
              return;
            }
            const wErrTxt = await wResp.text().catch(() => '');
            lastErr = new Error(wErrTxt || `Whisper HTTP ${wResp.status}`);
          } catch (wErr) {
            lastErr = wErr;
          }
        }
      }

      if (lastErr) {
        throw lastErr;
      }

      res.status(400).json({
        error:
          'No hay clave GEMINI_API_KEY, GROQ_API_KEY u OPENAI_API_KEY configurada para transcribir audio sin reconocimiento del navegador.',
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/pi/tts', async (req, res) => {
    try {
      const { text, language, voiceName } = (req.body || {}) as {
        text?: string;
        language?: string;
        voiceName?: string;
      };

      const rawText = typeof text === 'string' ? text.trim() : '';
      if (!rawText) {
        res.status(400).json({ ok: false, error: 'No se recibió texto para locutar.' });
        return;
      }

      const cleanedSpeech = rawText
        .replace(/```[\s\S]*?```/g, ' bloque de código. ')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/https?:\/\/[^\s]+/gi, ' enlace web ')
        .replace(/[#*_>~|]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 2200);

      if (!cleanedSpeech) {
        res.json({ ok: false, fallbackToBrowser: true, reason: 'Texto vacío tras limpiar formato.' });
        return;
      }

      const allowedVoices = new Set(['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr']);
      const chosenVoice =
        voiceName && allowedVoices.has(voiceName)
          ? voiceName
          : language && language.startsWith('en')
            ? 'Zephyr'
            : 'Kore';

      const ttsAi = getGeminiTtsClient();
      if (ttsAi) {
        try {
          const ttsConfig: Record<string, unknown> = {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: chosenVoice,
                },
              },
            },
            speechMetadata: {
              style:
                'Speak with a warm, natural, expressive, human conversational cadence, smooth breathing pauses, and clear natural intonation—never robotic.',
            },
          };

          const response = await ttsAi.models.generateContent({
            model: 'gemini-3.8-flash-lite-tts',
            contents: [{ parts: [{ text: cleanedSpeech }] }],
            config: ttsConfig as never,
          });

          const parts = response.candidates?.[0]?.content?.parts || [];
          const audioPart = parts.find((p) => p?.inlineData?.data);
          if (audioPart?.inlineData?.data) {
            let finalMime = audioPart.inlineData.mimeType || 'audio/wav';
            let finalB64 = audioPart.inlineData.data;
            if (/audio\/(l16|pcm)/i.test(finalMime)) {
              const rateMatch = /rate=(\d+)/i.exec(finalMime);
              const sampleRate = rateMatch ? Number(rateMatch[1]) || 24000 : 24000;
              const wavBuf = buildPcm16MonoWavBuffer(Buffer.from(finalB64, 'base64'), sampleRate);
              finalMime = 'audio/wav';
              finalB64 = wavBuf.toString('base64');
            }
            res.json({
              ok: true,
              provider: 'gemini-tts',
              voiceName: chosenVoice,
              mimeType: finalMime,
              audioBase64: finalB64,
            });
            return;
          }
        } catch (geminiTtsErr) {
          console.warn(
            '[pi-tts] Gemini TTS fallback:',
            geminiTtsErr instanceof Error ? geminiTtsErr.message : String(geminiTtsErr),
          );
        }
      }

      const openAiKey =
        resolveUserSecretValue('OPENAI_API_KEY') || (process.env.OPENAI_API_KEY || '').trim();
      if (openAiKey) {
        const openAiVoiceMap: Record<string, string> = {
          Charon: 'onyx',
          Fenrir: 'echo',
          Puck: 'fable',
          Kore: 'nova',
          Zephyr: 'shimmer',
        };
        const chosenOpenAiVoice = openAiVoiceMap[chosenVoice] || 'nova';
        try {
          const oaRes = await fetch('https://api.openai.com/v1/audio/speech', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${openAiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              model: 'tts-1',
              voice: chosenOpenAiVoice,
              input: cleanedSpeech,
              response_format: 'mp3',
            }),
          });
          if (oaRes.ok) {
            const audioBuf = Buffer.from(await oaRes.arrayBuffer());
            res.json({
              ok: true,
              provider: 'openai-tts',
              voiceName: chosenOpenAiVoice,
              mimeType: 'audio/mpeg',
              audioBase64: audioBuf.toString('base64'),
            });
            return;
          }
        } catch (oaErr) {
          console.warn(
            '[pi-tts] OpenAI TTS fallback:',
            oaErr instanceof Error ? oaErr.message : String(oaErr),
          );
        }
      }

      res.json({
        ok: false,
        fallbackToBrowser: true,
        reason: 'Usando motor de voz natural del sistema.',
      });
    } catch (err) {
      res.json({
        ok: false,
        fallbackToBrowser: true,
        reason: err instanceof Error ? err.message : 'TTS neuronal no disponible.',
      });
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
        ? (resolveUserSecretValue('CORPORATE_PROXY_URL') || '')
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

  const SAFE_SECRET_ENV_REGEX = SAFE_VAULT_KEY_REGEX;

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
      resolveUserSecretValue('PROXY_AUTH_TOKEN') ||
      resolveUserSecretValue('CORPORATE_PROXY_AUTH') ||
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
            const secretVal = resolveUserSecretValue(envName)
              .replace(/[\r\n]/g, '')
              .trim();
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

  function normalizeOllamaTargetBase(rawUrl: string | undefined, fallbackUrl: string): string {
    const clean = (rawUrl || fallbackUrl).trim().replace(/\/+$/, '');
    if (!clean) return fallbackUrl;
    if (/\/v\d+$/i.test(clean)) return clean;
    return clean.replace(/\/api(?:\/(?:tags|chat|version|generate))?$/i, '') || clean;
  }

  function resolveOllamaApiKey(requestedEnvVar?: string): {
    key: string;
    source?: string;
    missingRequestedEnvVar?: string;
  } {
    const cleanEnvName = (requestedEnvVar || '').trim().toUpperCase();
    if (cleanEnvName === 'NONE') return { key: '' };
    if (cleanEnvName && cleanEnvName !== 'AUTO') {
      if (SAFE_SECRET_ENV_REGEX.test(cleanEnvName)) {
        const val = resolveUserSecretValue(cleanEnvName);
        if (val) return { key: val, source: cleanEnvName };
        return { key: '', missingRequestedEnvVar: cleanEnvName };
      }
      return { key: '', missingRequestedEnvVar: cleanEnvName };
    }
    const defaultVal = resolveUserSecretValue('OLLAMA_API_KEY');
    return defaultVal ? { key: defaultVal, source: 'OLLAMA_API_KEY' } : { key: '' };
  }

  function buildOllamaHeaders(
    includeContentType = true,
    customHeader?: Record<string, string>,
    requestedEnvVar?: string,
  ): Record<string, string> {
    const headers: Record<string, string> = { ...(customHeader || {}) };
    if (includeContentType) {
      headers['Content-Type'] = 'application/json';
    }
    const { key } = resolveOllamaApiKey(requestedEnvVar);
    if (key && !headers.Authorization && !headers.authorization) {
      headers.Authorization = `Bearer ${key}`;
    }
    return headers;
  }

  function resolveWebserviceApiKey(
    isOneAi = false,
    requestedEnvVar?: string,
    platform?: string,
    targetUrl?: string,
  ): { key: string; source?: string; missingRequestedEnvVar?: string } {
    const cleanEnvName = (requestedEnvVar || '').trim().toUpperCase();
    if (cleanEnvName === 'NONE') {
      return { key: '' };
    }
    if (cleanEnvName && cleanEnvName !== 'AUTO') {
      if (SAFE_SECRET_ENV_REGEX.test(cleanEnvName)) {
        const val = resolveUserSecretValue(cleanEnvName);
        if (val) return { key: val, source: cleanEnvName };
      }
      // Strict isolation: do NOT fall back to another provider's secret
      return { key: '', missingRequestedEnvVar: cleanEnvName };
    }

    const hostLower = (() => {
      try {
        return targetUrl ? new URL(targetUrl).hostname.toLowerCase() : '';
      } catch {
        return (targetUrl || '').toLowerCase();
      }
    })();

    let candidates: string[];
    if (isOneAi || hostLower.includes('oneaiapikey.com')) {
      candidates = ['ONEAI_API_KEY', 'ONEAIAPIKEY_API_KEY'];
    } else if (hostLower.includes('api.openai.com')) {
      candidates = ['OPENAI_API_KEY'];
    } else if (hostLower.includes('api.anthropic.com') || platform === 'anthropic') {
      candidates = ['ANTHROPIC_API_KEY'];
    } else if (hostLower.includes('generativelanguage.googleapis.com')) {
      candidates = ['GEMINI_API_KEY'];
    } else if (hostLower.includes('api.groq.com')) {
      candidates = ['GROQ_API_KEY', 'WEBSERVICE_API_KEY'];
    } else if (hostLower.includes('api.deepseek.com')) {
      candidates = ['DEEPSEEK_API_KEY', 'WEBSERVICE_API_KEY'];
    } else if (hostLower.includes('openrouter.ai')) {
      candidates = ['OPENROUTER_API_KEY', 'WEBSERVICE_API_KEY'];
    } else {
      candidates = ['WEBSERVICE_API_KEY', 'API_KEY'];
    }

    for (const envName of candidates) {
      const val = resolveUserSecretValue(envName);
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
    targetUrl?: string,
  ): Record<string, string> {
    const headers: Record<string, string> = { ...(customHeader || {}) };
    if (includeContentType) {
      headers['Content-Type'] = 'application/json';
    }
    const { key } = resolveWebserviceApiKey(isOneAi, requestedEnvVar, platform, targetUrl);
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

    const baseWithV1 = /\/(v\d+(?:alpha|beta)?(?:\/openai)?|openai\/v\d+)$/i.test(base)
      ? base
      : `${base}/v1`;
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
      secretEnvVar?: string;
      proxyEnabled?: boolean;
      proxyUrl?: string;
      customHeaderName?: string;
      customHeaderValue?: string;
      customHeaders?: DynamicHeaderInput[];
    };
    const allowLocal = isRequestLocal(req);
    const normalizedBase = normalizeOllamaTargetBase(
      body.baseUrl,
      process.env.OLLAMA_BASE_URL || 'http://localhost:11434',
    );
    const target = validateOutboundUrl(
      normalizedBase,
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
    const ollamaKeyInfo = resolveOllamaApiKey(body.secretEnvVar);
    const hasApiKey = Boolean(ollamaKeyInfo.key);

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
      const headers = buildOllamaHeaders(false, resolvedHdrs.requestHeaders, body.secretEnvVar);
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
      secretEnvVar?: string;
      proxyEnabled?: boolean;
      proxyUrl?: string;
      customHeaderName?: string;
      customHeaderValue?: string;
      customHeaders?: DynamicHeaderInput[];
    };
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const allowLocal = isRequestLocal(req);
    const normalizedBase = normalizeOllamaTargetBase(
      body.baseUrl,
      process.env.OLLAMA_BASE_URL || 'http://localhost:11434',
    );
    const target = validateOutboundUrl(
      normalizedBase,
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
        headers: buildOllamaHeaders(true, resolvedHdrs.requestHeaders, body.secretEnvVar),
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
        if (upstreamRes.status === 404 || /not[_\s-]?found|no endpoints/i.test(parsedErr)) {
          throw new Error(
            `${parsedErr || 'Endpoint o modelo no encontrado (404)'} — Verifica el endpoint (${endpoint}) y el modelo "${model}" en el panel de Ollama.`,
          );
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
        secretEnvVar,
        proxyUrl,
        customHeaderName,
        customHeaderValue,
        customHeaders,
        userMessage,
        assistantMessage,
        roleTitle,
        autoLearnMode,
        autoLearnMessageTypes,
      } = req.body as {
        baseUrl?: string;
        model?: string;
        secretEnvVar?: string;
        proxyUrl?: string;
        customHeaderName?: string;
        customHeaderValue?: string;
        customHeaders?: DynamicHeaderInput[];
        userMessage?: string;
        assistantMessage?: string;
        roleTitle?: string;
        autoLearnMode?: 'aggressive' | 'selective' | 'disabled';
        autoLearnMessageTypes?: string[];
      };
      if (autoLearnMode === 'disabled') {
        res.json({ memories: [] });
        return;
      }
      if (!userMessage?.trim() || !assistantMessage?.trim()) {
        res.json({ memories: [] });
        return;
      }
      const mode = autoLearnMode || 'selective';
      const maxItems = mode === 'aggressive' ? 5 : 3;
      const types =
        Array.isArray(autoLearnMessageTypes) && autoLearnMessageTypes.length > 0
          ? autoLearnMessageTypes
          : ['preferencias', 'conocimiento', 'proyectos', 'tecnico', 'adaptacion', 'usuario'];
      const allowedCats = ['preferencias', 'conocimiento', 'tecnico', 'proyectos', 'adaptacion'].filter((c) =>
        types.includes(c),
      );
      const effectiveCats =
        allowedCats.length > 0
          ? allowedCats
          : ['preferencias', 'conocimiento', 'tecnico', 'proyectos', 'adaptacion'];
      const includeUser = types.includes('usuario') || types.includes('codigo');
      const includeAssistant = types.includes('asistente') || mode === 'aggressive';

      const allowLocal = isRequestLocal(req);
      const normalizedBase = normalizeOllamaTargetBase(
        baseUrl,
        process.env.OLLAMA_BASE_URL || 'http://localhost:11434',
      );
      const target = validateOutboundUrl(
        normalizedBase,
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
        mode === 'aggressive'
          ? `Modo agresivo: extrae hasta ${maxItems} hechos, preferencias, código o contexto útil.`
          : `Modo selectivo: extrae máximo ${maxItems} aprendizajes duraderos. Si no hay, devuelve {"memories": []}.`,
        `Devuelve exclusivamente un JSON con formato {"memories": [{"content": "...", "category": "${effectiveCats.join('|')}", "importance": 1..5}]}.`,
        includeUser ? `Usuario: ${userMessage}` : '',
        includeAssistant ? `Pi: ${assistantMessage.slice(0, 1400)}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');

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
        headers: buildOllamaHeaders(true, resolvedHdrs.requestHeaders, secretEnvVar),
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
          .filter(
            (m) =>
              typeof m?.content === 'string' &&
              m.content.trim().length > 5 &&
              effectiveCats.includes(String(m.category || '').toLowerCase()),
          )
          .slice(0, maxItems),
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
    const keyInfo = resolveWebserviceApiKey(
      isOneAi,
      body.secretEnvVar,
      platform,
      target.ok ? target.url : body.baseUrl,
    );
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
        target.url,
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
              target.url,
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
            : keyInfo.missingRequestedEnvVar
              ? `Falta configurar ${keyInfo.missingRequestedEnvVar} en Settings > Secrets para este conector.`
              : isOneAi
                ? 'Falta configurar ONEAI_API_KEY (o ONEAIAPIKEY_API_KEY) en Settings > Secrets.'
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
            target.url,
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
          models: [],
          proxyActive: Boolean(proxyResolved.url),
          hasApiKey,
          secretSource: keyInfo.source,
        });
        return;
      }

      if (!modelsRes.ok) {
        throw new Error(`El webservice respondió con estado ${modelsRes.status}.`);
      }

      const payload = await modelsRes.json<
        | Array<{ id?: string; name?: string }>
        | {
            data?: Array<{ id?: string; name?: string }>;
            models?: Array<{ id?: string; name?: string }>;
          }
      >();
      const rawList = Array.isArray(payload)
        ? payload
        : payload.data || payload.models || [];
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
    const model = (body.model || (platform === 'custom-rest' ? 'default' : '')).trim();

    if (messages.length === 0) {
      res.status(400).json({ error: 'Se requiere al menos un mensaje.' });
      return;
    }
    if (!target.ok) {
      res.status(400).json({ error: target.error });
      return;
    }
    if (!model) {
      res.status(400).json({
        error:
          'Este conector no tiene un modelo seleccionado. Abre Proxy/API, pulsa "Probar" / "Sincronizar" y elige un modelo disponible.',
      });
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
      const keyInfo = resolveWebserviceApiKey(
        isOneAi,
        body.secretEnvVar,
        platform,
        target.url,
      );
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
      if (keyInfo.missingRequestedEnvVar && !hasCustomAuth) {
        throw new Error(
          `La variable ${keyInfo.missingRequestedEnvVar} asignada a este conector no está configurada en Settings > Secrets.`,
        );
      }
      if (isOneAi && !keyInfo.key && !hasCustomAuth) {
        throw new Error(
          'Falta configurar ONEAI_API_KEY (o ONEAIAPIKEY_API_KEY) en Settings > Secrets.',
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
        target.url,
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
          if (
            upstreamRes.status === 404 ||
            /no endpoints found|not[_\s-]?found|model.*does not exist/i.test(cleanErr)
          ) {
            throw new Error(
              `${cleanErr || `HTTP ${upstreamRes.status}`} — Endpoint: ${endpoints.chatUrl} · Modelo: "${model}". Sincroniza los modelos reales de este conector en Proxy/API.`,
            );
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
              ? `Autenticación rechazada por One AI (${upstreamRes.status}). Verifica tu clave ${keyInfo.source || 'ONEAI_API_KEY'} en Settings > Secrets.`
              : `Autenticación rechazada por ${endpoints.chatUrl} (${upstreamRes.status}) usando ${keyInfo.source || 'clave del conector'}.`,
          );
        }
        if (
          upstreamRes.status === 404 ||
          /no endpoints found|not[_\s-]?found|model.*does not exist/i.test(cleanErr)
        ) {
          throw new Error(
            `${cleanErr || `HTTP ${upstreamRes.status}`} — Endpoint: ${endpoints.chatUrl} · Modelo: "${model}". Sincroniza los modelos reales de este conector en Proxy/API.`,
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
          const msg =
            typeof parsed.error === 'string'
              ? parsed.error
              : parsed.error.message || 'Error en el webservice externo.';
          throw new Error(
            /no endpoints found|not[_\s-]?found|model.*does not exist/i.test(msg)
              ? `${msg} — Endpoint: ${endpoints.chatUrl} · Modelo: "${model}". Sincroniza los modelos reales de este conector en Proxy/API.`
              : msg,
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
          const msg =
            typeof parsed.error === 'string'
              ? parsed.error
              : parsed.error.message || 'Error en el webservice externo.';
          throw new Error(
            /no endpoints found|not[_\s-]?found|model.*does not exist/i.test(msg)
              ? `${msg} — Endpoint: ${endpoints.chatUrl} · Modelo: "${model}". Sincroniza los modelos reales de este conector en Proxy/API.`
              : msg,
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
    if (clean && clean !== 'AUTO') {
      if (SAFE_SECRET_ENV_REGEX.test(clean)) {
        const v = resolveUserSecretValue(clean);
        if (v) return { key: v, source: clean };
      }
      // Support gflow-cli's documented alias pair without leaking other providers' secrets
      if (clean === 'GFLOW_CLI_DAEMON_TOKEN' || clean === 'GFLOW_DAEMON_TOKEN') {
        const alias =
          clean === 'GFLOW_CLI_DAEMON_TOKEN' ? 'GFLOW_DAEMON_TOKEN' : 'GFLOW_CLI_DAEMON_TOKEN';
        const vAlias = resolveUserSecretValue(alias);
        if (vAlias) return { key: vAlias, source: alias };
      }
      // Strict per-connector isolation: never fall back to another connector's secret
      return { key: '' };
    }
    for (const candidate of fallbacks) {
      const v = resolveUserSecretValue(candidate);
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
    options?: { allowStreamFallback?: boolean },
  ): Promise<{ dataUrl: string; mimeType: string; streamed?: boolean }> {
    if (mediaUrl.startsWith('data:image/') || mediaUrl.startsWith('data:video/')) {
      const semi = mediaUrl.indexOf(';');
      const mimeType = semi > 5 ? mediaUrl.slice(5, semi) : inferMimeFromKind(fallbackKind);
      return { dataUrl: mediaUrl, mimeType };
    }
    const checked = allowLocal
      ? validateOutboundUrl(mediaUrl, mediaUrl, true)
      : await assertPublicOutboundUrl(mediaUrl);
    if (!checked.ok) {
      throw new Error(`URL de resultado bloqueada: ${checked.error}`);
    }
    try {
      let assetRes = await outboundRequest(checked.url, {
        method: 'GET',
        headers,
        signal,
        proxyUrl,
      });
      if (!assetRes.ok && (assetRes.status === 400 || assetRes.status === 403) && (headers.Authorization || headers['x-api-key'])) {
        const strippedHeaders = { ...headers };
        delete strippedHeaders.Authorization;
        delete strippedHeaders['x-api-key'];
        assetRes = await outboundRequest(checked.url, {
          method: 'GET',
          headers: strippedHeaders,
          signal,
          proxyUrl,
        });
      }
      if (!assetRes.ok) {
        if (options?.allowStreamFallback) {
          return {
            dataUrl: checked.url,
            mimeType: inferMimeFromKind(fallbackKind),
            streamed: true,
          };
        }
        throw new Error(`No se pudo descargar el resultado multimedia (${assetRes.status}).`);
      }
      const mimeType = inferMimeFromKind(fallbackKind, assetRes.contentType);
      const maxBytes = mimeType.startsWith('video/') || fallbackKind === 'video' ? 45_000_000 : 25_000_000;
      const buf = await readOutboundBuffer(assetRes, maxBytes);
      return {
        dataUrl: `data:${mimeType};base64,${buf.toString('base64')}`,
        mimeType,
      };
    } catch (err) {
      if (options?.allowStreamFallback) {
        const guessedMime = /\.(webm)(\?|$)/i.test(checked.url)
          ? 'video/webm'
          : /\.(mov)(\?|$)/i.test(checked.url)
            ? 'video/quicktime'
            : /\.(gif)(\?|$)/i.test(checked.url)
              ? 'image/gif'
              : /\.(png|jpg|jpeg|webp)(\?|$)/i.test(checked.url)
                ? 'image/png'
                : inferMimeFromKind(fallbackKind);
        return {
          dataUrl: checked.url,
          mimeType: guessedMime,
          streamed: true,
        };
      }
      throw err;
    }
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
    if (rec.error && typeof rec.error === 'object') {
      const errObj = rec.error as { code?: string; message?: string };
      if (typeof errObj.message === 'string' && errObj.message) {
        return {
          error: errObj.code ? `${errObj.code}: ${errObj.message}` : errObj.message,
          status,
        };
      }
    }

    let foundUrl: string | undefined;
    let foundB64: string | undefined;

    if (Array.isArray(rec.outputs) && rec.outputs.length > 0) {
      for (const outItem of rec.outputs) {
        if (
          outItem &&
          typeof outItem === 'object' &&
          typeof (outItem as { url?: unknown }).url === 'string'
        ) {
          const candidate = String((outItem as { url: string }).url).trim();
          if (/^https?:\/\//i.test(candidate) || candidate.startsWith('data:')) {
            foundUrl = candidate;
            break;
          }
        }
      }
    }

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
            s.includes('frameo.ai') ||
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
        for (const key of ['video_url', 'image_url', 'gif_url', 'url', 'outputs', 'output', 'video', 'image', 'images', 'data', 'artifacts', 'result']) {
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

  const FRAMEO_API_BASE = 'https://api.frameo.ai/v1';

  function sanitizeFrameoGenerationId(rawId: unknown): string {
    const clean = typeof rawId === 'string' ? rawId.trim() : '';
    if (!clean || !/^[a-zA-Z0-9_-]{1,128}$/.test(clean)) {
      throw new Error(
        'El ID de generación de Frameo no es válido (solo caracteres alfanuméricos, guiones y guiones bajos).',
      );
    }
    return clean;
  }

  function resolveFrameoBaseUrl(
    rawUrl: string | undefined,
    allowLocal: boolean,
  ): { ok: true; baseUrl: string } | { ok: false; error: string } {
    const raw = (rawUrl || FRAMEO_API_BASE).trim().replace(/\/+$/, '');
    let candidate = raw || FRAMEO_API_BASE;
    candidate = candidate.replace(/\/(generations|models)(\/.*)?$/i, '');
    if (!candidate.endsWith('/v1')) {
      candidate = `${candidate.replace(/\/+$/, '')}/v1`;
    }
    const checked = validateOutboundUrl(candidate, FRAMEO_API_BASE, allowLocal);
    if (!checked.ok) return { ok: false, error: checked.error };
    return { ok: true, baseUrl: checked.url };
  }

  function buildFrameoGenerationBody(params: {
    model?: string;
    prompt: string;
    kind?: string;
    durationSeconds?: number;
    resolution?: string;
    aspectRatio?: string;
    generateAudio?: boolean;
    imageUrl?: string;
    extraParams?: Record<string, unknown>;
    allowLocal: boolean;
  }): Record<string, unknown> {
    const cleanPrompt = params.prompt.trim();
    if (!cleanPrompt) {
      throw new Error('Escribe un prompt para generar con Frameo AI.');
    }
    const model = (params.model || '').trim();
    if (!model) {
      throw new Error(
        'Debes elegir o escribir un modelo disponible de Frameo (consúltalos con /v1/models o frameo_list_models).',
      );
    }

    const payload: Record<string, unknown> = {
      model,
      prompt: cleanPrompt,
    };

    const durationRaw = params.durationSeconds;
    if (typeof durationRaw === 'number' && Number.isFinite(durationRaw) && durationRaw > 0) {
      payload.duration_seconds = Math.min(120, Math.max(1, Math.round(durationRaw)));
    }

    const resolution = (params.resolution || '').trim();
    if (resolution) {
      payload.resolution = resolution;
    }

    const aspectRatio = (params.aspectRatio || '').trim();
    if (aspectRatio) {
      payload.aspect_ratio = aspectRatio;
    }

    if (typeof params.generateAudio === 'boolean') {
      payload.generate_audio = params.generateAudio;
    }

    const imgUrl = (params.imageUrl || '').trim();
    if (imgUrl) {
      if (imgUrl.startsWith('data:')) {
        throw new Error(
          'Frameo requiere una URL pública https:// para imágenes de entrada (Uploads/URL), no base64 local.',
        );
      }
      const checkedImg = validateOutboundUrl(imgUrl, '', params.allowLocal);
      if (!checkedImg.ok) {
        throw new Error(`URL de imagen de entrada no válida: ${checkedImg.error}`);
      }
      payload.image_url = checkedImg.url;
    }

    if (params.extraParams && typeof params.extraParams === 'object' && !Array.isArray(params.extraParams)) {
      for (const [k, v] of Object.entries(params.extraParams)) {
        if (k && v !== undefined && !(k in payload)) {
          payload[k] = v;
        }
      }
    }

    return payload;
  }

  async function callFrameoApi<T = Record<string, unknown>>(params: {
    path: string;
    method: 'GET' | 'POST';
    baseUrl?: string;
    body?: Record<string, unknown>;
    idempotencyKey?: string;
    secretEnvVar?: string;
    allowLocal: boolean;
    proxyEnabled?: boolean;
    proxyUrl?: string;
    customHeaders?: Record<string, string>;
    proxyAuthHeader?: string;
    signal?: AbortSignal;
  }): Promise<{ data: T; baseUrl: string; secretSource?: string }> {
    const resolvedBase = resolveFrameoBaseUrl(params.baseUrl, params.allowLocal);
    if (!resolvedBase.ok) {
      throw new Error(resolvedBase.error);
    }
    const cleanPath = params.path.startsWith('/') ? params.path : `/${params.path}`;
    const fullUrl = `${resolvedBase.baseUrl}${cleanPath}`;
    const secret = resolveMediaSecret(params.secretEnvVar || 'FRAMEO_API_KEY', [
      'FRAMEO_API_KEY',
    ]);
    if (!secret.key) {
      throw new Error(
        'Falta FRAMEO_API_KEY en Settings > Secrets (o archivo .env). Agrega tu API key de Frameo para conectar con https://api.frameo.ai/v1.',
      );
    }
    const proxyResolved = resolveProxyUrl(params.proxyUrl, params.allowLocal, {
      targetUrl: fullUrl,
      proxyEnabled: Boolean(params.proxyEnabled),
    });
    if (!proxyResolved.ok) {
      throw new Error(proxyResolved.error);
    }

    const headers: Record<string, string> = {
      ...(params.customHeaders || {}),
      Authorization: `Bearer ${secret.key}`,
      'Content-Type': 'application/json',
    };
    if (params.method === 'POST') {
      headers['Idempotency-Key'] = (params.idempotencyKey || '').trim() || crypto.randomUUID();
    }

    const upstreamRes = await outboundRequest(fullUrl, {
      method: params.method,
      headers,
      ...(params.body ? { body: JSON.stringify(params.body) } : {}),
      signal: params.signal,
      proxyUrl: proxyResolved.url,
      proxyAuthHeader: params.proxyAuthHeader,
    });

    const rawText = await upstreamRes.text().catch(() => '');
    let parsed: Record<string, unknown> = {};
    if (rawText) {
      try {
        parsed = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        parsed = { rawText };
      }
    }

    if (!upstreamRes.ok) {
      const errObj =
        parsed.error && typeof parsed.error === 'object'
          ? (parsed.error as { code?: string; message?: string })
          : null;
      const errMsg =
        (errObj?.message
          ? errObj.code
            ? `${errObj.code}: ${errObj.message}`
            : errObj.message
          : typeof parsed.error === 'string'
            ? parsed.error
            : typeof parsed.message === 'string'
              ? parsed.message
              : rawText) || `Frameo AI respondió con estado ${upstreamRes.status}.`;
      throw new Error(errMsg);
    }

    return {
      data: parsed as T,
      baseUrl: resolvedBase.baseUrl,
      secretSource: secret.source,
    };
  }

  interface NormalizedFrameoModel {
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

  function toStringArrayField(val: unknown): string[] {
    if (!Array.isArray(val)) return [];
    const out: string[] = [];
    for (const item of val) {
      if (typeof item === 'string' && item.trim()) {
        out.push(item.trim());
      } else if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>;
        const label =
          (typeof rec.name === 'string' && rec.name) ||
          (typeof rec.id === 'string' && rec.id) ||
          (typeof rec.slug === 'string' && rec.slug) ||
          (typeof rec.title === 'string' && rec.title);
        if (label) out.push(label.trim());
      }
    }
    return out;
  }

  function normalizeFrameoCatalog(raw: unknown): {
    models: NormalizedFrameoModel[];
    skills: unknown[];
    tools: unknown[];
  } {
    const normalizeEntry = (entry: unknown, fallbackId?: string): NormalizedFrameoModel | null => {
      if (typeof entry === 'string' && entry.trim()) {
        return { id: entry.trim(), name: entry.trim() };
      }
      if (!entry || typeof entry !== 'object') return null;
      const rec = entry as Record<string, unknown>;
      const id =
        (typeof rec.id === 'string' && rec.id.trim()) ||
        (typeof rec.model === 'string' && rec.model.trim()) ||
        (typeof rec.slug === 'string' && rec.slug.trim()) ||
        (fallbackId && fallbackId.trim()) ||
        '';
      if (!id) return null;

      const durSource = Array.isArray(rec.durations)
        ? rec.durations
        : Array.isArray(rec.duration_seconds)
          ? rec.duration_seconds
          : Array.isArray(rec.supported_durations)
            ? rec.supported_durations
            : [];
      const durations = durSource
        .map((d) => Number(d))
        .filter((d) => Number.isFinite(d) && d > 0);

      const resolutions = toStringArrayField(
        rec.resolutions ?? rec.supported_resolutions,
      );
      const aspect_ratios = toStringArrayField(
        rec.aspect_ratios ?? rec.supported_aspect_ratios,
      );
      const skills = [
        ...toStringArrayField(rec.skills),
        ...toStringArrayField(rec.capabilities),
        ...toStringArrayField(rec.features),
        ...toStringArrayField(rec.tags),
      ].filter((v, idx, arr) => arr.indexOf(v) === idx);
      const tools = [
        ...toStringArrayField(rec.tools),
        ...toStringArrayField(rec.endpoints),
        ...toStringArrayField(rec.actions),
      ].filter((v, idx, arr) => arr.indexOf(v) === idx);

      const inputImagesRaw =
        rec.input_images ??
        rec.supports_image_input ??
        rec.image_input ??
        rec.image_to_video;
      const supports_image_input =
        typeof inputImagesRaw === 'boolean'
          ? inputImagesRaw
          : typeof inputImagesRaw === 'number'
            ? inputImagesRaw > 0
            : Array.isArray(inputImagesRaw)
              ? inputImagesRaw.length > 0
              : Boolean(inputImagesRaw);

      const audioRaw = rec.supports_audio ?? rec.generate_audio ?? rec.audio;
      const supports_audio = typeof audioRaw === 'boolean' ? audioRaw : Boolean(audioRaw);

      return {
        id,
        name:
          (typeof rec.name === 'string' && rec.name.trim()) ||
          (typeof rec.title === 'string' && rec.title.trim()) ||
          (typeof rec.label === 'string' && rec.label.trim()) ||
          id,
        description:
          (typeof rec.description === 'string' && rec.description.trim()) ||
          (typeof rec.summary === 'string' && rec.summary.trim()) ||
          undefined,
        type:
          (typeof rec.type === 'string' && rec.type.trim()) ||
          (typeof rec.kind === 'string' && rec.kind.trim()) ||
          (typeof rec.modality === 'string' && rec.modality.trim()) ||
          (typeof rec.category === 'string' && rec.category.trim()) ||
          undefined,
        ...(durations.length > 0 ? { durations } : {}),
        ...(resolutions.length > 0 ? { resolutions } : {}),
        ...(aspect_ratios.length > 0 ? { aspect_ratios } : {}),
        ...(audioRaw !== undefined ? { supports_audio } : {}),
        ...(inputImagesRaw !== undefined ? { supports_image_input } : {}),
        ...(skills.length > 0 ? { skills } : {}),
        ...(tools.length > 0 ? { tools } : {}),
        raw: rec,
      };
    };

    const models: NormalizedFrameoModel[] = [];
    let skills: unknown[] = [];
    let tools: unknown[] = [];

    if (Array.isArray(raw)) {
      for (const item of raw) {
        const norm = normalizeEntry(item);
        if (norm) models.push(norm);
      }
    } else if (raw && typeof raw === 'object') {
      const obj = raw as Record<string, unknown>;
      if (Array.isArray(obj.skills)) skills = obj.skills;
      else if (Array.isArray(obj.capabilities)) skills = obj.capabilities;
      if (Array.isArray(obj.tools)) tools = obj.tools;

      const listCandidate =
        (Array.isArray(obj.models) && obj.models) ||
        (Array.isArray(obj.data) && obj.data) ||
        (Array.isArray(obj.items) && obj.items) ||
        (Array.isArray(obj.results) && obj.results) ||
        null;

      if (listCandidate) {
        for (const item of listCandidate) {
          const norm = normalizeEntry(item);
          if (norm) models.push(norm);
        }
      } else {
        for (const [k, v] of Object.entries(obj)) {
          if (k === 'skills' || k === 'tools' || k === 'capabilities' || k === 'error') continue;
          const norm = normalizeEntry(v, k);
          if (norm) models.push(norm);
        }
      }
    }

    return { models, skills, tools };
  }

  async function fetchFrameoCatalog(params: {
    baseUrl?: string;
    secretEnvVar?: string;
    allowLocal: boolean;
    proxyEnabled?: boolean;
    proxyUrl?: string;
    customHeaders?: Record<string, string>;
    proxyAuthHeader?: string;
    signal?: AbortSignal;
  }): Promise<{
    baseUrl: string;
    models: NormalizedFrameoModel[];
    skills: unknown[];
    tools: unknown[];
    raw: unknown;
    secretSource?: string;
  }> {
    const result = await callFrameoApi<unknown>({
      path: '/models',
      method: 'GET',
      baseUrl: params.baseUrl,
      secretEnvVar: params.secretEnvVar,
      allowLocal: params.allowLocal,
      proxyEnabled: params.proxyEnabled,
      proxyUrl: params.proxyUrl,
      customHeaders: params.customHeaders,
      proxyAuthHeader: params.proxyAuthHeader,
      signal: params.signal,
    });
    const normalized = normalizeFrameoCatalog(result.data);
    return {
      baseUrl: result.baseUrl,
      models: normalized.models,
      skills: normalized.skills,
      tools: normalized.tools,
      raw: result.data,
      secretSource: result.secretSource,
    };
  }

  app.post('/api/media/frameo/models', async (req, res) => {
    const body = (req.body || {}) as {
      baseUrl?: string;
      secretEnvVar?: string;
      proxyEnabled?: boolean;
      proxyUrl?: string;
      customHeaderName?: string;
      customHeaderValue?: string;
      customHeaders?: DynamicHeaderInput[];
    };
    const allowLocal = isRequestLocal(req);
    const resolvedHdrs = resolveDynamicHeaders(
      body.customHeaderName,
      body.customHeaderValue,
      body.customHeaders,
    );
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const catalog = await fetchFrameoCatalog({
        baseUrl: body.baseUrl,
        secretEnvVar: body.secretEnvVar,
        allowLocal,
        proxyEnabled: body.proxyEnabled,
        proxyUrl: body.proxyUrl,
        customHeaders: resolvedHdrs.requestHeaders,
        proxyAuthHeader: resolvedHdrs.proxyAuthHeader,
        signal: controller.signal,
      });

      res.json({
        ok: true,
        baseUrl: catalog.baseUrl,
        models: catalog.models,
        skills: catalog.skills,
        tools: catalog.tools,
        raw: catalog.raw,
        secretSource: catalog.secretSource,
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        models: [],
        skills: [],
        tools: [],
        error: err instanceof Error ? err.message : 'No se pudieron consultar los modelos de Frameo AI.',
      });
    } finally {
      clearTimeout(timer);
    }
  });

  app.post('/api/media/estudio-bridge/health', async (req, res) => {
    if (!requireAuthScope(req, res)) return;
    if (!isRequestLocal(req)) {
      res.status(403).json({
        ok: false,
        error: 'Estudio Bridge solo se puede consultar desde localhost en este equipo.',
      });
      return;
    }
    const body = (req.body || {}) as { endpointUrl?: string };
    const rawUrl = (body.endpointUrl || 'http://127.0.0.1:8787').trim().replace(/\/+$/, '');
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      res.status(400).json({ ok: false, error: 'URL de Estudio Bridge inválida.' });
      return;
    }
    if (
      !['http:', 'https:'].includes(parsed.protocol) ||
      !['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname.toLowerCase())
    ) {
      res.status(403).json({
        ok: false,
        error: 'Por seguridad, Estudio Bridge solo permite direcciones locales (127.0.0.1 / localhost).',
      });
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const targetHealth = `${parsed.origin}/health`;
      const upstreamRes = await fetch(targetHealth, { signal: controller.signal });
      if (!upstreamRes.ok) {
        throw new Error(`El bridge respondió HTTP ${upstreamRes.status}`);
      }
      const data = (await upstreamRes.json()) as {
        ok?: boolean;
        mode?: string;
        generator?: string;
      };
      res.json({
        ok: Boolean(data.ok),
        mode: data.mode || 'estudio-bridge',
        generator: data.generator || '',
        endpoint: parsed.origin,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        endpoint: parsed.origin,
        error:
          err instanceof Error
            ? `No responde Estudio Bridge en ${parsed.origin}: ${err.message}. Ejecuta "node estudio-bridge.mjs --rest --headed" dentro de src/tools.`
            : 'No se pudo conectar con Estudio Bridge.',
      });
    } finally {
      clearTimeout(timer);
    }
  });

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
      frames?: number;
      resolution?: string;
      generateAudio?: boolean;
      idempotencyKey?: string;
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
    const timer = setTimeout(
      () => controller.abort(),
      engine === 'perchance-bridge' ? 185000 : kind === 'video' || engine === 'frameo' ? 180000 : 120000,
    );

    try {
      if (engine === 'perchance-bridge') {
        if (!requireAuthScope(req, res)) return;
        if (!allowLocal) {
          throw new Error(
            'Estudio Bridge (Playwright local) solo está disponible cuando ejecutas PiAgent localmente en este PC.',
          );
        }
        const rawBridgeUrl = (body.endpointUrl || 'http://127.0.0.1:8787')
          .trim()
          .replace(/\/+$/, '');
        let parsedBridge: URL;
        try {
          parsedBridge = new URL(rawBridgeUrl);
        } catch {
          throw new Error('URL de Estudio Bridge inválida.');
        }
        if (
          !['http:', 'https:'].includes(parsedBridge.protocol) ||
          !['127.0.0.1', 'localhost', '::1'].includes(parsedBridge.hostname.toLowerCase())
        ) {
          throw new Error(
            'Por seguridad, Estudio Bridge solo permite conexiones locales (127.0.0.1 / localhost).',
          );
        }
        const bridgeTipo =
          kind === 'gif' ? 'gif' : kind === 'sticker' ? 'sticker' : kind === 'image' ? 'imagen' : '';
        if (!bridgeTipo) {
          throw new Error(
            'Estudio Bridge soporta Imagen, Sticker y GIF (para Video usa Frameo o un motor externo).',
          );
        }
        const allowedResolutions = ['512x512', '512x768', '768x512', '768x768'];
        const safeResolution = allowedResolutions.includes(body.resolution || '')
          ? body.resolution!
          : '512x512';
        const safeFrames = Number.isFinite(body.frames)
          ? Math.min(12, Math.max(2, Math.round(Number(body.frames))))
          : 4;

        const bridgeRes = await fetch(`${parsedBridge.origin}/estudio`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            tipo: bridgeTipo,
            prompt,
            resolution: safeResolution,
            frames: safeFrames,
            seed,
          }),
        });
        const bridgeJson = (await bridgeRes.json()) as {
          ok?: boolean;
          tipo?: string;
          dataUrl?: string;
          error?: string;
        };
        if (!bridgeRes.ok || !bridgeJson.ok || !bridgeJson.dataUrl) {
          throw new Error(
            bridgeJson.error ||
              `Estudio Bridge respondió con error HTTP ${bridgeRes.status}.`,
          );
        }
        if (!bridgeJson.dataUrl.startsWith('data:image/')) {
          throw new Error('Estudio Bridge no devolvió una imagen válida (data:image/).');
        }
        const mimeMatch = /^data:(image\/[a-z0-9.+-]+);base64,/i.exec(bridgeJson.dataUrl);
        const mimeType =
          mimeMatch?.[1]?.toLowerCase() ||
          (bridgeTipo === 'gif'
            ? 'image/gif'
            : bridgeTipo === 'sticker'
              ? 'image/png'
              : 'image/jpeg');
        const [rw, rh] = safeResolution.split('x').map((n) => Number(n) || 512);
        res.json({
          ok: true,
          status: 'completed',
          kind,
          mimeType,
          dataUrl: bridgeJson.dataUrl,
          width: rw,
          height: rh,
          engineLabel: 'Estudio Bridge (Perchance Playwright)',
        });
        return;
      }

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
        frameo: 'https://api.frameo.ai/v1/generations',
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
      if (engine === 'frameo' && !/\/generations$/i.test(targetEndpoint)) {
        const cleanBase = targetEndpoint.replace(/\/+$/, '');
        const withV1 = cleanBase.endsWith('/v1') ? cleanBase : `${cleanBase}/v1`;
        targetEndpoint = `${withV1}/generations`;
      }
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
        frameo: ['FRAMEO_API_KEY'],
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
      if (engine === 'frameo' && !resolvedSecret.key) {
        res.status(400).json({
          ok: false,
          error:
            'Falta FRAMEO_API_KEY en Settings > Secrets (o archivo .env). Agrega tu clave de Frameo AI para usar https://api.frameo.ai/v1.',
        });
        return;
      }
      const authMode =
        body.authMode ||
        (engine === 'fal' ? 'key' : engine === 'a1111' || engine === 'comfyui' ? 'none' : 'bearer');
      const headers = buildMediaAuthHeaders(resolvedSecret.key, authMode, customHdr, true);
      if (engine === 'frameo') {
        headers['Idempotency-Key'] = (body.idempotencyKey || '').trim() || crypto.randomUUID();
      }
      const model = (body.model || '').trim();
      const effectivePrompt =
        kind === 'sticker'
          ? `${prompt}, isolated die-cut sticker art, clean white background, crisp outline`
          : prompt;

      let requestPayload: Record<string, unknown>;
      if (engine === 'frameo') {
        requestPayload = buildFrameoGenerationBody({
          model,
          prompt: effectivePrompt,
          kind,
          durationSeconds: body.durationSec,
          resolution: body.resolution,
          aspectRatio: body.aspectRatio,
          generateAudio: body.generateAudio,
          imageUrl: body.imageInputDataUrl,
          allowLocal,
        });
      } else if (engine === 'custom-rest' && body.bodyTemplate?.trim()) {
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
        const isGptImageModel = /^gpt-image/i.test(model);
        const gptImageSize =
          body.aspectRatio === '16:9'
            ? '1536x1024'
            : body.aspectRatio === '9:16'
              ? '1024x1536'
              : '1024x1024';
        requestPayload = {
          ...(model ? { model } : {}),
          prompt: effectivePrompt,
          ...(kind === 'video'
            ? { aspect_ratio: body.aspectRatio || '16:9', duration: Number(body.durationSec || 5) }
            : isGptImageModel
              ? { size: gptImageSize, n: 1 }
              : { size: dims.sizeStr, n: 1, response_format: 'b64_json' }),
        };
      }

      let upstreamRes = await outboundRequest(target.url, {
        method: 'POST',
        headers,
        body: JSON.stringify(requestPayload),
        signal: controller.signal,
        proxyUrl: proxyResolved.url,
        proxyAuthHeader: resolvedHdrs.proxyAuthHeader,
      });

      if (!upstreamRes.ok && 'response_format' in requestPayload) {
        const peekErr = await upstreamRes.text().catch(() => '');
        if (/unknown parameter.*response_format/i.test(peekErr)) {
          const { response_format: _ignored, ...retryPayload } = requestPayload;
          upstreamRes = await outboundRequest(target.url, {
            method: 'POST',
            headers,
            body: JSON.stringify(retryPayload),
            signal: controller.signal,
            proxyUrl: proxyResolved.url,
            proxyAuthHeader: resolvedHdrs.proxyAuthHeader,
          });
        } else {
          let cleanErr = peekErr;
          try {
            const parsedErr = JSON.parse(peekErr) as { error?: string | { message?: string }; detail?: string; message?: string };
            cleanErr =
              (typeof parsedErr.error === 'string' ? parsedErr.error : parsedErr.error?.message) ||
              parsedErr.detail ||
              parsedErr.message ||
              peekErr;
          } catch {
            // keep raw
          }
          throw new Error(
            cleanErr || `La plataforma respondió con estado ${upstreamRes.status}.`,
          );
        }
      }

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
        const buf = await readOutboundBuffer(
          upstreamRes,
          mimeType.startsWith('video/') || kind === 'video' ? 45_000_000 : 25_000_000,
        );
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

      if (engine === 'frameo' && typeof jsonPayload.id === 'string' && !signal.mediaUrl && !signal.b64) {
        const cleanId = sanitizeFrameoGenerationId(jsonPayload.id);
        const frameoGenBase = target.url.replace(/\/generations$/i, '/generations');
        res.json({
          ok: true,
          status: 'processing',
          jobId: cleanId,
          pollUrl: `${frameoGenBase}/${cleanId}`,
          engineLabel: `Frameo AI (${model})`,
          secretSource: resolvedSecret.source,
        });
        return;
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
          { allowStreamFallback: kind === 'video' },
        );
        res.json({
          ok: true,
          status: 'completed',
          kind,
          mimeType: downloaded.mimeType,
          dataUrl: downloaded.dataUrl || signal.mediaUrl,
          sourceUrl: signal.mediaUrl,
          ...(downloaded.streamed ? { streamed: true } : {}),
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
      'FRAMEO_API_KEY',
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
          undefined,
          { allowStreamFallback: kind === 'video' },
        );
        res.json({
          ok: true,
          status: 'completed',
          mimeType: downloaded.mimeType,
          dataUrl: downloaded.dataUrl || signal.mediaUrl,
          sourceUrl: signal.mediaUrl,
          ...(downloaded.streamed ? { streamed: true } : {}),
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
    const timer = setTimeout(() => controller.abort(), body.kind === 'video' ? 180_000 : 90_000);

    try {
      type GradioEndpointSpec = {
        parameters?: Array<{
          parameter_name?: string;
          label?: string;
          parameter_has_default?: boolean;
          parameter_default?: unknown;
          type?: { type?: string; enum?: unknown[] };
        }>;
        returns?: Array<{
          label?: string;
          component?: string;
        }>;
      };

      const detectGradioOutputKind = (
        spec?: GradioEndpointSpec,
      ): { outputKind: 'video' | 'image' | 'other'; returnComponents: string[] } => {
        const comps = (spec?.returns || [])
          .map((r) => (typeof r.component === 'string' ? r.component.trim() : ''))
          .filter(Boolean);
        if (comps.some((c) => /video/i.test(c))) {
          return { outputKind: 'video', returnComponents: comps };
        }
        if (comps.some((c) => /image|gallery/i.test(c))) {
          return { outputKind: 'image', returnComponents: comps };
        }
        return { outputKind: 'other', returnComponents: comps };
      };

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
                named_endpoints?: Record<string, GradioEndpointSpec>;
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
          ([name, spec]) => {
            const { outputKind, returnComponents } = detectGradioOutputKind(spec);
            return {
              name,
              outputKind,
              returnComponents,
              parameters: (spec.parameters || []).map((p) => ({
                name: p.parameter_name || p.label || 'param',
                label: p.label || p.parameter_name || undefined,
                type: p.type?.type || 'any',
                enumValues: Array.isArray(p.type?.enum)
                  ? p.type!.enum!.map((v) => String(v))
                  : undefined,
                hasDefault: Boolean(p.parameter_has_default),
                defaultValue: p.parameter_default,
              })),
            };
          },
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
      const namedMap = infoResult?.info.named_endpoints || {};
      const namedEntries = Object.entries(namedMap);
      const requestedFn = (body.fnName || '').trim();
      const requestedFnMatches =
        requestedFn &&
        (namedEntries.length === 0 ||
          Boolean(namedMap[requestedFn]) ||
          Boolean(namedMap[`/${requestedFn.replace(/^\/+/, '')}`]));

      let chosenName = requestedFnMatches ? requestedFn : '';
      if (!chosenName) {
        if (body.kind === 'video') {
          chosenName =
            namedEntries.find(
              ([n, spec]) =>
                detectGradioOutputKind(spec).outputKind === 'video' &&
                /text_to_video|t2v|video|infer|generate|predict/i.test(n),
            )?.[0] ||
            namedEntries.find(([, spec]) => detectGradioOutputKind(spec).outputKind === 'video')?.[0] ||
            namedEntries.find(([n]) => /text_to_video|t2v|video|infer|generate|predict/i.test(n))?.[0] ||
            namedEntries[0]?.[0] ||
            '/predict';
        } else {
          chosenName =
            namedEntries.find(([n]) => /infer|generate|predict|txt2/i.test(n))?.[0] ||
            namedEntries[0]?.[0] ||
            '/predict';
        }
      }
      const normalizedChosenKey = chosenName.startsWith('/') ? chosenName : `/${chosenName}`;
      const chosenSpec = namedMap[chosenName] || namedMap[normalizedChosenKey];
      if (body.kind === 'video' && chosenSpec) {
        const outMeta = detectGradioOutputKind(chosenSpec);
        if (outMeta.outputKind === 'image') {
          throw new Error(
            `El Space conectado (${target.url} → ${chosenName}) solo genera imágenes (${outMeta.returnComponents.join(', ') || 'Image'}), no videos. Cambia a un Space de Video en Puente Gradio (ej. LTX-Video Distilled o Wan 2.1).`,
          );
        }
      }

      const cleanFn = chosenName.replace(/^\/+/, '');
      const dataArray = Array.isArray(body.inputs) ? body.inputs : [];

      const extractGradioErrorText = (raw: string): string | null => {
        const trimmed = raw.trim();
        if (!trimmed || trimmed === 'null' || trimmed === 'undefined') return null;
        try {
          const parsed = JSON.parse(trimmed) as unknown;
          if (parsed === null || parsed === undefined) return null;
          if (typeof parsed === 'string') return parsed.trim() || null;
          if (typeof parsed === 'object') {
            const rec = parsed as Record<string, unknown>;
            const title = typeof rec.title === 'string' ? rec.title.trim() : '';
            const msg =
              (typeof rec.error === 'string' && rec.error.trim()) ||
              (typeof rec.message === 'string' && rec.message.trim()) ||
              (typeof rec.detail === 'string' && rec.detail.trim()) ||
              '';
            if (msg && title && !msg.toLowerCase().includes(title.toLowerCase())) {
              return `${title}: ${msg}`;
            }
            if (msg) return msg;
            if (title) return title;
          }
        } catch {
          // plain text error
        }
        return trimmed;
      };

      const formatGradioError = (detail: string | null): string => {
        if (!detail) {
          return 'El Space de Gradio devolvió un error interno vacío (data: null). En Spaces públicos con ZeroGPU de Hugging Face esto ocurre cuando se agota la cuota gratuita anónima de GPU o el Space rechaza la cola sin token. Configura y selecciona HF_TOKEN en "Secret Env Var", o usa otro Space / Pollinations.ai / Frameo.';
        }
        if (/zerogpu|gpu quota|runs limit|exceeded.*quota/i.test(detail)) {
          return `Cuota gratuita de ZeroGPU agotada en este Space de Hugging Face (${detail}). Selecciona HF_TOKEN en "Secret Env Var" (con tu token en Settings > Secrets), espera el reinicio de cuota o cambia a Pollinations.ai / Frameo.`;
        }
        return `El Space de Gradio reportó un error: ${detail}`;
      };

      const tryGradioQueueFallback = async (): Promise<{
        completePayload?: unknown;
        errorDetail?: string | null;
      }> => {
        const cfgRes = await fetch(`${target.url}/config`, {
          headers: buildMediaAuthHeaders(secret.key, secret.key ? 'bearer' : 'none', {}, false),
          signal: controller.signal,
        }).catch(() => null);
        if (!cfgRes || !cfgRes.ok) return {};
        const cfg = (await cfgRes.json().catch(() => null)) as {
          dependencies?: Array<{ id?: number; api_name?: string | null }>;
        } | null;
        const deps = cfg?.dependencies || [];
        let fnIndex = deps.findIndex(
          (d) => typeof d.api_name === 'string' && d.api_name.replace(/^\/+/, '') === cleanFn,
        );
        if (fnIndex < 0) return {};
        const depId = typeof deps[fnIndex]?.id === 'number' ? deps[fnIndex].id! : fnIndex;
        const sessionHash = `pi_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

        const joinRes = await fetch(`${target.url}${apiPrefix}/queue/join`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            data: dataArray,
            fn_index: depId,
            session_hash: sessionHash,
          }),
          signal: controller.signal,
        }).catch(() => null);
        if (!joinRes || !joinRes.ok) {
          const joinErr = joinRes ? await joinRes.text().catch(() => '') : '';
          return { errorDetail: extractGradioErrorText(joinErr) };
        }

        const queueSseRes = await fetch(
          `${target.url}${apiPrefix}/queue/data?session_hash=${encodeURIComponent(sessionHash)}`,
          {
            headers: buildMediaAuthHeaders(secret.key, secret.key ? 'bearer' : 'none', {}, false),
            signal: controller.signal,
          },
        ).catch(() => null);
        if (!queueSseRes || !queueSseRes.ok) return {};

        const queueText = await queueSseRes.text().catch(() => '');
        for (const line of queueText.split(/\r?\n/)) {
          if (!line.startsWith('data:')) continue;
          const rawJson = line.slice(5).trim();
          if (!rawJson) continue;
          try {
            const msg = JSON.parse(rawJson) as {
              msg?: string;
              success?: boolean;
              title?: string;
              output?: {
                data?: unknown;
                error?: string;
                title?: string;
              };
            };
            if (msg.msg === 'process_completed') {
              if (msg.success && msg.output?.data !== undefined) {
                return { completePayload: msg.output.data };
              }
              const errMsg =
                msg.output?.error ||
                msg.output?.title ||
                msg.title ||
                '';
              const title = msg.output?.title || msg.title || '';
              const combined =
                errMsg && title && !errMsg.toLowerCase().includes(title.toLowerCase())
                  ? `${title}: ${errMsg}`
                  : errMsg || title || null;
              return { errorDetail: combined };
            }
          } catch {
            // ignore non-JSON heartbeat lines
          }
        }
        return {};
      };

      const callRes = await fetch(`${target.url}${apiPrefix}/call/${cleanFn}`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ data: dataArray }),
        signal: controller.signal,
      });

      if (!callRes.ok) {
        const errTxt = await callRes.text().catch(() => '');
        const parsedErr = extractGradioErrorText(errTxt);
        throw new Error(parsedErr || `Gradio devolvió estado ${callRes.status}.`);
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
      let hasGradioErrorEvent = false;
      let gradioErrorDetail: string | null = null;

      for (const blk of events) {
        const lines = blk.split(/\r?\n/);
        const ev = lines.find((l) => l.startsWith('event:'))?.slice(6).trim();
        const dt = lines
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim())
          .join('\n');
        if (ev === 'error') {
          hasGradioErrorEvent = true;
          gradioErrorDetail = extractGradioErrorText(dt);
        } else if (ev === 'complete' && dt) {
          completePayload = JSON.parse(dt);
        }
      }

      if (hasGradioErrorEvent && !gradioErrorDetail) {
        const fallback = await tryGradioQueueFallback();
        if (fallback.completePayload !== undefined) {
          completePayload = fallback.completePayload;
          hasGradioErrorEvent = false;
        } else if (fallback.errorDetail) {
          gradioErrorDetail = fallback.errorDetail;
        }
      }

      if (hasGradioErrorEvent) {
        throw new Error(formatGradioError(gradioErrorDetail));
      }
      if (!completePayload) {
        throw new Error('El Space finalizó sin emitir un resultado multimedia completo.');
      }

      // Find relative /file= or full url inside Gradio response, prioritizing video when requested
      interface GradioCandidate {
        url: string;
        isVideo: boolean;
        isImage: boolean;
      }
      const candidates: GradioCandidate[] = [];
      const urlHasVideoExt = (u: string) => /\.(mp4|webm|mov|m4v|mkv)(?:$|\?|#)/i.test(u);
      const urlHasImageExt = (u: string) => /\.(png|jpe?g|webp|bmp|avif)(?:$|\?|#)/i.test(u);

      const walkGradio = (node: unknown, depth: number, hintVideo = false, hintImage = false) => {
        if (depth > 6 || !node) return;
        if (typeof node === 'string') {
          let resolved: string | null = null;
          if (/^https?:\/\//i.test(node) || node.startsWith('data:')) {
            resolved = node;
          } else if (node.startsWith('/')) {
            resolved = `${target.url}${node}`;
          }
          if (resolved) {
            candidates.push({
              url: resolved,
              isVideo: hintVideo || urlHasVideoExt(resolved) || resolved.startsWith('data:video/'),
              isImage: hintImage || urlHasImageExt(resolved) || resolved.startsWith('data:image/'),
            });
          }
          return;
        }
        if (Array.isArray(node)) {
          for (const item of node) walkGradio(item, depth + 1, hintVideo, hintImage);
          return;
        }
        if (typeof node === 'object') {
          const rec = node as Record<string, unknown>;
          const mimeStr = typeof rec.mime_type === 'string' ? rec.mime_type.toLowerCase() : '';
          const nextVideo = hintVideo || mimeStr.startsWith('video/');
          const nextImage = hintImage || mimeStr.startsWith('image/');

          if (typeof rec.url === 'string' && rec.url) {
            const fullUrl = rec.url.startsWith('/') ? `${target.url}${rec.url}` : rec.url;
            candidates.push({
              url: fullUrl,
              isVideo: nextVideo || urlHasVideoExt(fullUrl) || fullUrl.startsWith('data:video/'),
              isImage: nextImage || urlHasImageExt(fullUrl) || fullUrl.startsWith('data:image/'),
            });
            return;
          }
          if (typeof rec.path === 'string' && rec.path) {
            const fullUrl = rec.path.startsWith('http')
              ? rec.path
              : `${target.url}${apiPrefix}/file=${rec.path.replace(/^\/+/, '')}`;
            candidates.push({
              url: fullUrl,
              isVideo: nextVideo || urlHasVideoExt(fullUrl),
              isImage: nextImage || urlHasImageExt(fullUrl),
            });
            return;
          }
          if (rec.video && typeof rec.video === 'object') {
            walkGradio(rec.video, depth + 1, true, false);
          }
          for (const [k, v] of Object.entries(rec)) {
            if (k === 'video') continue;
            const kVideo = nextVideo || /video/i.test(k);
            const kImage = nextImage || /image|thumb|preview/i.test(k);
            walkGradio(v, depth + 1, kVideo, kImage);
          }
        }
      };

      walkGradio(completePayload, 0);
      const resolvedFileUrl =
        body.kind === 'video'
          ? (candidates.find((c) => c.isVideo) ||
              candidates.find((c) => !c.isImage) ||
              candidates[0])?.url
          : (candidates.find((c) => !c.isVideo) || candidates[0])?.url;
      if (!resolvedFileUrl) {
        throw new Error('El Space respondió pero no incluyó archivo de imagen o video.');
      }

      const fallbackDownloadKind = urlHasImageExt(resolvedFileUrl)
        ? 'image'
        : urlHasVideoExt(resolvedFileUrl)
          ? 'video'
          : body.kind || 'image';

      const downloaded = await downloadMediaToDataUrl(
        resolvedFileUrl,
        allowLocal,
        null,
        buildMediaAuthHeaders(secret.key, secret.key ? 'bearer' : 'none', {}, false),
        fallbackDownloadKind,
        controller.signal,
      );

      if (body.kind === 'video' && !downloaded.mimeType.startsWith('video/')) {
        throw new Error(
          `El Space de Gradio devolvió una imagen (${downloaded.mimeType}) en lugar de un video. Selecciona un Space de Video real (como LTX-Video Distilled o Wan 2.1) en Puente Gradio.`,
        );
      }

      const resolvedKind = downloaded.mimeType.startsWith('video/')
        ? 'video'
        : downloaded.mimeType === 'image/gif'
          ? 'gif'
          : 'image';

      res.json({
        ok: true,
        status: 'completed',
        kind: resolvedKind,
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
      ) as Error & { status?: number; wwwAuthenticate?: string };
      statusErr.status = res.status;
      statusErr.wwwAuthenticate = res.headers?.['www-authenticate'];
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
    'gflow',
    'gflow-cli',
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
    const baseExeNoExt = baseExe.replace(/\.(exe|cmd|bat)$/i, '');
    if (!ALLOWED_MCP_STDIO_EXECUTABLES.has(baseExeNoExt)) {
      return {
        ok: false,
        error: `Ejecutable "${baseExe}" no permitido para MCP Stdio. Usa gflow, gflow-cli, uvx, uv, npx, node, python3, deno, bun o docker.`,
      };
    }
    const args = tokens.slice(1);
    return { ok: true, exe: rawExe, args };
  }

  function getAugmentedWindowsStdioPath(basePath: string | undefined): string {
    if (process.platform !== 'win32') return basePath || '';
    const extraDirs: string[] = [];
    const userProfile = process.env.USERPROFILE || os.homedir();
    const appData = process.env.APPDATA;
    const localAppData = process.env.LOCALAPPDATA;

    if (userProfile) {
      extraDirs.push(
        path.join(userProfile, '.local', 'bin'),
        path.join(userProfile, '.cargo', 'bin'),
        path.join(userProfile, 'AppData', 'Local', 'Microsoft', 'WinGet', 'Links'),
      );
    }
    if (appData) {
      extraDirs.push(path.join(appData, 'npm'));
      const pyAppData = path.join(appData, 'Python');
      if (fs.existsSync(pyAppData)) {
        try {
          for (const entry of fs.readdirSync(pyAppData)) {
            if (/^Python\d+/i.test(entry)) {
              extraDirs.push(path.join(pyAppData, entry, 'Scripts'));
            }
          }
        } catch {
          // ignore
        }
      }
    }
    if (localAppData) {
      const pyPrograms = path.join(localAppData, 'Programs', 'Python');
      if (fs.existsSync(pyPrograms)) {
        try {
          for (const entry of fs.readdirSync(pyPrograms)) {
            if (/^Python\d+/i.test(entry)) {
              extraDirs.push(
                path.join(pyPrograms, entry),
                path.join(pyPrograms, entry, 'Scripts'),
              );
            }
          }
        } catch {
          // ignore
        }
      }
    }

    const parts = (basePath || '')
      .split(path.delimiter)
      .map((p) => p.trim())
      .filter(Boolean);
    const seen = new Set(parts.map((p) => p.toLowerCase()));
    for (const dir of extraDirs) {
      if (!seen.has(dir.toLowerCase()) && fs.existsSync(dir)) {
        parts.push(dir);
        seen.add(dir.toLowerCase());
      }
    }
    return parts.join(path.delimiter);
  }

  function resolveWindowsStdioExecutable(
    rawExe: string,
    pathEnv: string,
  ): { command: string; needsCmdShell: boolean } {
    if (process.platform !== 'win32') {
      return { command: rawExe, needsCmdShell: false };
    }
    const candidates: string[] = [];
    if (/\.(exe|cmd|bat)$/i.test(rawExe)) {
      candidates.push(rawExe);
    } else {
      candidates.push(`${rawExe}.exe`, `${rawExe}.cmd`, `${rawExe}.bat`, rawExe);
    }

    if (rawExe.includes('/') || rawExe.includes('\\')) {
      for (const cand of candidates) {
        if (fs.existsSync(cand)) {
          return {
            command: cand,
            needsCmdShell: /\.(cmd|bat)$/i.test(cand),
          };
        }
      }
      return {
        command: rawExe,
        needsCmdShell: /\.(cmd|bat)$/i.test(rawExe),
      };
    }

    const dirs = pathEnv
      .split(path.delimiter)
      .map((d) => d.trim())
      .filter(Boolean);
    for (const dir of dirs) {
      for (const cand of candidates) {
        const full = path.join(dir, cand);
        try {
          if (fs.existsSync(full) && fs.statSync(full).isFile()) {
            return {
              command: full,
              needsCmdShell: /\.(cmd|bat)$/i.test(full),
            };
          }
        } catch {
          // ignore
        }
      }
    }
    return {
      command: rawExe,
      needsCmdShell: /\.(cmd|bat)$/i.test(rawExe),
    };
  }

  function buildSafeStdioEnv(
    secretEnvVar?: string,
    isGflowCommand = false,
  ): Record<string, string> {
    const safeEnv: Record<string, string> = {};
    for (const key of [
      'PATH',
      'HOME',
      'TMPDIR',
      'TEMP',
      'TMP',
      'LANG',
      'LC_ALL',
      'NODE_ENV',
      'XDG_CONFIG_HOME',
      'XDG_DATA_HOME',
      'XDG_CACHE_HOME',
      'USERPROFILE',
      'APPDATA',
      'LOCALAPPDATA',
      'SYSTEMROOT',
      'ComSpec',
    ]) {
      const val = process.env[key];
      if (val) safeEnv[key] = val;
    }
    if (process.platform === 'win32') {
      safeEnv.PATH = getAugmentedWindowsStdioPath(safeEnv.PATH);
    }
    if (isGflowCommand) {
      const gflowSecretKeys = new Set([
        'GFLOW_CLI_LLM_API_KEY',
        'GFLOW_CLI_GEMINI_TTS_API_KEY',
        'GFLOW_CLI_DAEMON_TOKEN',
        'GFLOW_DAEMON_TOKEN',
      ]);
      for (const gKey of [
        'GFLOW_CLI_HOME',
        'GFLOW_CLI_OUTPUT_DIR',
        'GFLOW_CLI_PROFILE',
        'GFLOW_CLI_PROJECT',
        'GFLOW_CLI_BROWSER_VISIBILITY',
        'GFLOW_CLI_BROWSER_PROXY',
        'GFLOW_CLI_UI_MODE',
        'GFLOW_CLI_STORAGE_URI',
        'GFLOW_CLI_MAX_CREDITS',
        'GFLOW_CLI_WIRE_READS',
        'GFLOW_CLI_FLOW_HOST',
        'GFLOW_CLI_EXIT_CODES',
        'GFLOW_MCP_NO_SPEND',
        'GFLOW_CLI_LLM_BASE_URL',
        'GFLOW_CLI_LLM_API_KEY',
        'GFLOW_CLI_GEMINI_TTS_API_KEY',
        'GFLOW_CLI_DAEMON_TOKEN',
        'GFLOW_DAEMON_TOKEN',
      ]) {
        const val = gflowSecretKeys.has(gKey)
          ? resolveUserSecretValue(gKey)
          : process.env[gKey];
        if (val) safeEnv[gKey] = val;
      }
    }
    const cleanSecret = (secretEnvVar || '').trim().toUpperCase();
    if (cleanSecret && SAFE_SECRET_ENV_REGEX.test(cleanSecret)) {
      const scopedVal = resolveUserSecretValue(cleanSecret);
      if (scopedVal) {
        safeEnv[cleanSecret] = scopedVal;
      }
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

    const baseExe = path.basename(parsed.exe).toLowerCase().replace(/\.(exe|cmd|bat)$/i, '');
    const isGflowCmd =
      baseExe === 'gflow' ||
      baseExe === 'gflow-cli' ||
      parsed.args.some((a) => /(?:^|\/|\\)gflow(?:-cli)?$/i.test(a.trim()));

    const stdioEnv = buildSafeStdioEnv(params.secretEnvVar, isGflowCmd);
    const resolvedWin = resolveWindowsStdioExecutable(
      parsed.exe,
      stdioEnv.PATH || '',
    );

    const child = spawn(resolvedWin.command, parsed.args, {
      shell: resolvedWin.needsCmdShell,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: stdioEnv,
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
      let msg: string;
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        msg = isGflowCmd
          ? `No se encontró "${parsed.exe}" en el entorno del PC. Instala gflow-cli ("uv tool install --from git+https://github.com/ffroliva/gflow-cli gflow-cli") e inicia sesión con Chrome ("gflow auth login --browser chrome"), o arranca "gflow serve --host 127.0.0.1 --port 8000" y conéctalo como Streamable HTTP en http://127.0.0.1:8000/mcp.`
          : `No se encontró el ejecutable "${parsed.exe}" en el entorno del sistema.`;
      } else {
        msg = `Error iniciando proceso MCP Stdio: ${err.message}`;
      }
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
      if (child.exitCode === null && child.signalCode === null) {
        try {
          child.kill('SIGTERM');
          const killTimer = setTimeout(() => {
            try {
              if (child.exitCode === null && child.signalCode === null) {
                child.kill('SIGKILL');
              }
            } catch {
              // ignore
            }
          }, 300);
          killTimer.unref?.();
        } catch {
          // ignore
        }
      }
    }
  }

  interface StoredMcpOAuthToken {
    accessToken: string;
    refreshToken?: string;
    expiresAt?: number;
    tokenEndpoint: string;
    clientId: string;
    serverUrl: string;
    scope?: string;
  }

  interface PendingMcpOAuthState {
    state: string;
    userScope: string;
    serverUrl: string;
    codeVerifier: string;
    redirectUri: string;
    tokenEndpoint: string;
    clientId: string;
    scope?: string;
    expiresAt: number;
    proxyUrl: string | null;
    proxyAuthHeader?: string;
  }

  const mcpOAuthTokens = new Map<string, StoredMcpOAuthToken>();
  const pendingMcpOAuth = new Map<string, PendingMcpOAuthState>();
  const mcpRegisteredClients = new Map<string, string>();

  function normalizeMcpServerKey(rawUrl: string): string {
    try {
      const u = new URL(rawUrl.trim());
      const cleanPath = u.pathname.replace(/\/+$/, '') || '';
      return `${u.protocol.toLowerCase()}//${u.host.toLowerCase()}${cleanPath}${u.search}`;
    } catch {
      return rawUrl.trim().replace(/\/+$/, '');
    }
  }

  function scopedMcpTokenKey(userScope: string, rawUrl: string): string {
    return `${userScope}::${normalizeMcpServerKey(rawUrl)}`;
  }

  function parseWwwAuthenticateResourceMetadata(headerVal?: string): string | undefined {
    if (!headerVal) return undefined;
    const match = /resource_metadata="([^"]+)"/i.exec(headerVal);
    return match?.[1];
  }

  function resolveMcpAppRedirectUri(req: express.Request, appOrigin?: string): string {
    const envAppUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
    if (envAppUrl) {
      return `${envAppUrl}/api/mcp/oauth/callback`;
    }
    const cleanOrigin = (appOrigin || '').trim().replace(/\/+$/, '');
    if (cleanOrigin) {
      try {
        const u = new URL(cleanOrigin);
        if (u.protocol === 'http:' || u.protocol === 'https:') {
          return `${u.origin}/api/mcp/oauth/callback`;
        }
      } catch {
        // ignore invalid appOrigin
      }
    }
    const proto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim() || req.protocol || 'http';
    const host = (req.headers['x-forwarded-host'] as string | undefined)?.split(',')[0]?.trim() || req.get('host') || `127.0.0.1:${PORT}`;
    return `${proto}://${host}/api/mcp/oauth/callback`;
  }

  function escapeHtmlText(val: string): string {
    return val
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  async function discoverMcpOAuthMetadata(params: {
    serverUrl: string;
    resourceMetadataUrl?: string;
    allowLocal: boolean;
    proxyUrl: string | null;
    proxyAuthHeader?: string;
    signal: AbortSignal;
  }): Promise<{
    resource: string;
    authServer: string;
    authorizationEndpoint: string;
    tokenEndpoint: string;
    registrationEndpoint?: string;
    scopes: string[];
  }> {
    const parsedTarget = new URL(params.serverUrl);
    const targetOrigin = parsedTarget.origin;
    const targetPath = parsedTarget.pathname.replace(/\/+$/, '');

    const candidateResourceUrls: string[] = [];
    if (params.resourceMetadataUrl) {
      candidateResourceUrls.push(params.resourceMetadataUrl);
    }
    if (targetPath && targetPath !== '/') {
      candidateResourceUrls.push(`${targetOrigin}/.well-known/oauth-protected-resource${targetPath}`);
    }
    candidateResourceUrls.push(`${targetOrigin}/.well-known/oauth-protected-resource`);

    let resourceMeta: {
      resource?: string;
      authorization_servers?: string[];
      scopes_supported?: string[];
    } | null = null;

    for (const candidate of candidateResourceUrls) {
      const checked = validateOutboundUrl(candidate, '', params.allowLocal);
      if (!checked.ok) continue;
      try {
        const res = await outboundRequest(checked.url, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: params.signal,
          proxyUrl: params.proxyUrl,
          proxyAuthHeader: params.proxyAuthHeader,
        });
        if (res.ok) {
          resourceMeta = (await res.json()) as {
            resource?: string;
            authorization_servers?: string[];
            scopes_supported?: string[];
          };
          break;
        }
      } catch {
        // try next candidate
      }
    }

    const authServerBase = (
      resourceMeta?.authorization_servers?.[0] || targetOrigin
    )
      .trim()
      .replace(/\/+$/, '');
    const checkedAuthBase = validateOutboundUrl(authServerBase, '', params.allowLocal);
    if (!checkedAuthBase.ok) {
      throw new Error(`Servidor de autorización OAuth inválido: ${checkedAuthBase.error}`);
    }

    const asMetaUrl = `${checkedAuthBase.parsed.origin}/.well-known/oauth-authorization-server`;
    const checkedAsMeta = validateOutboundUrl(asMetaUrl, '', params.allowLocal);
    if (!checkedAsMeta.ok) {
      throw new Error(`Metadatos OAuth inválidos: ${checkedAsMeta.error}`);
    }

    const asRes = await outboundRequest(checkedAsMeta.url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: params.signal,
      proxyUrl: params.proxyUrl,
      proxyAuthHeader: params.proxyAuthHeader,
    });
    if (!asRes.ok) {
      throw new Error(
        `El servidor MCP no expuso configuración OAuth en ${checkedAsMeta.url} (HTTP ${asRes.status}).`,
      );
    }
    const asMeta = (await asRes.json()) as {
      authorization_endpoint?: string;
      token_endpoint?: string;
      registration_endpoint?: string;
      scopes_supported?: string[];
    };

    if (!asMeta.authorization_endpoint || !asMeta.token_endpoint) {
      throw new Error('Metadatos OAuth incompletos (faltan authorization_endpoint o token_endpoint).');
    }

    const checkedAuthEp = validateOutboundUrl(asMeta.authorization_endpoint, '', params.allowLocal);
    const checkedTokenEp = validateOutboundUrl(asMeta.token_endpoint, '', params.allowLocal);
    if (!checkedAuthEp.ok || !checkedTokenEp.ok) {
      throw new Error('Los endpoints OAuth devueltos por el servidor MCP no son válidos.');
    }

    const scopes = Array.isArray(resourceMeta?.scopes_supported) && resourceMeta.scopes_supported.length > 0
      ? resourceMeta.scopes_supported
      : Array.isArray(asMeta.scopes_supported)
        ? asMeta.scopes_supported
        : [];

    return {
      resource: resourceMeta?.resource || params.serverUrl,
      authServer: checkedAuthBase.parsed.origin,
      authorizationEndpoint: checkedAuthEp.url,
      tokenEndpoint: checkedTokenEp.url,
      registrationEndpoint: asMeta.registration_endpoint,
      scopes,
    };
  }

  async function getValidMcpOAuthToken(params: {
    serverUrl: string;
    allowLocal: boolean;
    proxyUrl: string | null;
    proxyAuthHeader?: string;
    signal?: AbortSignal;
  }): Promise<string | null> {
    const activeScope = getActiveRequestScope();
    if (!activeScope) return null;
    const key = scopedMcpTokenKey(activeScope, params.serverUrl);
    const stored = mcpOAuthTokens.get(key);
    if (!stored) return null;

    const isExpiring = Boolean(stored.expiresAt && Date.now() >= stored.expiresAt - 30_000);
    if (!isExpiring) {
      return stored.accessToken;
    }

    if (!stored.refreshToken) {
      mcpOAuthTokens.delete(key);
      return null;
    }

    const checkedTokenEp = validateOutboundUrl(stored.tokenEndpoint, '', params.allowLocal);
    if (!checkedTokenEp.ok) {
      return null;
    }

    try {
      const form = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: stored.refreshToken,
        client_id: stored.clientId,
      });
      const res = await outboundRequest(checkedTokenEp.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: form.toString(),
        signal: params.signal,
        proxyUrl: params.proxyUrl,
        proxyAuthHeader: params.proxyAuthHeader,
      });
      if (!res.ok) {
        mcpOAuthTokens.delete(key);
        return null;
      }
      const tokenData = (await res.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
      };
      if (!tokenData.access_token) {
        mcpOAuthTokens.delete(key);
        return null;
      }
      mcpOAuthTokens.set(key, {
        ...stored,
        accessToken: tokenData.access_token,
        refreshToken: tokenData.refresh_token || stored.refreshToken,
        expiresAt:
          typeof tokenData.expires_in === 'number'
            ? Date.now() + tokenData.expires_in * 1000
            : stored.expiresAt,
      });
      return tokenData.access_token;
    } catch {
      return null;
    }
  }

  function buildMcpAuthAndHeaders(body: {
    serverUrl?: string;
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
    const isFrameoHost = /(?:^|\.)frameo\.ai$/i.test((() => {
      try {
        return body.serverUrl ? new URL(body.serverUrl).hostname : '';
      } catch {
        return '';
      }
    })());

    const explicitEnv = (body.secretEnvVar || '').trim().toUpperCase();
    const secret = isFrameoHost
      ? resolveMediaSecret(explicitEnv || 'FRAMEO_API_KEY', ['FRAMEO_API_KEY'])
      : explicitEnv
        ? resolveMediaSecret(explicitEnv, [])
        : resolveMediaSecret(undefined, [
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

  const FRAMEO_MCP_SERVER_INFO = {
    name: 'Frameo AI MCP Server',
    version: '1.0.0',
  };

  function buildDynamicFrameoMcpCatalog(discoveredModels: NormalizedFrameoModel[] = []) {
    const modelIds = discoveredModels.map((m) => m.id).filter(Boolean);
    const allResolutions = Array.from(
      new Set(discoveredModels.flatMap((m) => m.resolutions || [])),
    );
    const allAspects = Array.from(
      new Set(discoveredModels.flatMap((m) => m.aspect_ratios || [])),
    );
    const modelsHint =
      modelIds.length > 0
        ? `Modelos detectados en tu workspace: ${modelIds.join(', ')}.`
        : 'Usa frameo_list_models (GET /v1/models) para ver todos los modelos activos y sus capacidades.';

    const modelProp: Record<string, unknown> = {
      type: 'string',
      description: `ID exacto del modelo Frameo elegido por el usuario. ${modelsHint}`,
      ...(modelIds.length > 0 ? { enum: modelIds } : {}),
    };
    const resolutionProp: Record<string, unknown> = {
      type: 'string',
      description:
        allResolutions.length > 0
          ? `Resolución aceptada por el modelo (${allResolutions.join(', ')}). Opcional.`
          : 'Resolución opcional según el modelo elegido en /v1/models.',
      ...(allResolutions.length > 0 ? { enum: allResolutions } : {}),
    };
    const aspectProp: Record<string, unknown> = {
      type: 'string',
      description:
        allAspects.length > 0
          ? `Proporción aceptada (${allAspects.join(', ')}). Opcional.`
          : 'Relación de aspecto opcional según el modelo elegido en /v1/models.',
      ...(allAspects.length > 0 ? { enum: allAspects } : {}),
    };

    const tools = [
      {
        name: 'frameo_list_models',
        title: 'Frameo AI · Listar Todos los Modelos, Skills y Capacidades',
        description:
          'Consulta en vivo GET /v1/models en Frameo AI (https://api.frameo.ai/v1) y devuelve todos los modelos disponibles, duraciones, resoluciones, proporciones, imágenes de entrada, skills y herramientas.',
        inputSchema: {
          type: 'object',
          properties: {
            base_url: {
              type: 'string',
              description: 'Opcional. Base URL de Frameo (por defecto https://api.frameo.ai/v1).',
            },
          },
        },
      },
      {
        name: 'frameo_generate_media',
        title: 'Frameo AI · Iniciar Generación (Cualquier Modelo)',
        description: `Lanza POST /v1/generations con Idempotency-Key usando el modelo elegido por el usuario. ${modelsHint}`,
        inputSchema: {
          type: 'object',
          required: ['model', 'prompt'],
          properties: {
            model: modelProp,
            prompt: {
              type: 'string',
              description: 'Descripción creativa de la escena, video o imagen.',
            },
            duration_seconds: {
              type: 'integer',
              description: 'Duración opcional en segundos (según acepte el modelo seleccionado).',
              minimum: 1,
              maximum: 120,
            },
            resolution: resolutionProp,
            aspect_ratio: aspectProp,
            generate_audio: {
              type: 'boolean',
              description: 'Opcional. Generar audio sincronizado si el modelo lo soporta.',
            },
            image_url: {
              type: 'string',
              description: 'Opcional. URL pública https:// de imagen de entrada.',
            },
            extra_params: {
              type: 'object',
              description: 'Opcional. Parámetros JSON adicionales soportados por el modelo elegido (ej. draft, webhook_url, etc.).',
            },
            idempotency_key: {
              type: 'string',
              description: 'Opcional. Clave UUID de idempotencia (se genera automáticamente si se omite).',
            },
          },
        },
      },
      {
        name: 'frameo_get_generation',
        title: 'Frameo AI · Consultar Estado / Descargar Resultado',
        description:
          'Consulta GET /v1/generations/{id}. Si el estado es succeeded, devuelve los enlaces outputs[].url para descargar y guardar en PiAgent.',
        inputSchema: {
          type: 'object',
          required: ['generation_id'],
          properties: {
            generation_id: {
              type: 'string',
              description: 'ID de generación devuelto por frameo_generate_media.',
            },
          },
        },
      },
      {
        name: 'frameo_generate_and_wait',
        title: 'Frameo AI · Generar y Esperar Resultado (Cualquier Modelo)',
        description: `Ejecuta POST /v1/generations y realiza polling automático sobre GET /v1/generations/{id} hasta obtener succeeded. ${modelsHint}`,
        inputSchema: {
          type: 'object',
          required: ['model', 'prompt'],
          properties: {
            model: modelProp,
            prompt: {
              type: 'string',
              description: 'Prompt creativo completo para generar video o imagen en Frameo AI.',
            },
            duration_seconds: {
              type: 'integer',
              description: 'Duración opcional en segundos (según acepte el modelo).',
              minimum: 1,
              maximum: 120,
            },
            resolution: resolutionProp,
            aspect_ratio: aspectProp,
            generate_audio: {
              type: 'boolean',
              description: 'Opcional. Incluir audio generado si el modelo lo soporta.',
            },
            image_url: {
              type: 'string',
              description: 'Opcional. URL pública https:// de imagen de referencia.',
            },
            extra_params: {
              type: 'object',
              description: 'Opcional. Parámetros JSON adicionales aceptados por el modelo.',
            },
          },
        },
      },
    ];

    const resources = [
      {
        uri: 'frameo://models',
        name: `Frameo AI · Catálogo vivo (/v1/models)${modelIds.length ? ` (${modelIds.length})` : ''}`,
        description: 'Listado dinámico en vivo de todos los modelos, skills y herramientas disponibles en Frameo.',
        mimeType: 'application/json',
      },
      ...discoveredModels.map((m) => ({
        uri: `frameo://models/${m.id}`,
        name: `${m.name || m.id}${m.type ? ` · ${m.type}` : ''}`,
        description: [
          m.description,
          m.resolutions?.length ? `Res: ${m.resolutions.join('/')}` : '',
          m.durations?.length ? `Dur: ${m.durations.join('/')}s` : '',
          m.aspect_ratios?.length ? `AR: ${m.aspect_ratios.join(',')}` : '',
          m.skills?.length ? `Skills: ${m.skills.join(',')}` : '',
        ]
          .filter(Boolean)
          .join(' · '),
        mimeType: 'application/json',
      })),
    ];

    return { tools, resources };
  }

  async function resolveLiveFrameoMcpCatalog(params: {
    secretEnvVar?: string;
    allowLocal: boolean;
    proxyEnabled?: boolean;
    proxyUrl?: string;
    customHeaders?: Record<string, string>;
    proxyAuthHeader?: string;
  }) {
    const secret = resolveMediaSecret(params.secretEnvVar || 'FRAMEO_API_KEY', ['FRAMEO_API_KEY']);
    if (!secret.key) {
      return {
        hasKey: false,
        discovered: null,
        discoveryError: undefined as string | undefined,
        ...buildDynamicFrameoMcpCatalog([]),
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const discovered = await fetchFrameoCatalog({
        secretEnvVar: params.secretEnvVar || 'FRAMEO_API_KEY',
        allowLocal: params.allowLocal,
        proxyEnabled: params.proxyEnabled,
        proxyUrl: params.proxyUrl,
        customHeaders: params.customHeaders,
        proxyAuthHeader: params.proxyAuthHeader,
        signal: controller.signal,
      });
      return {
        hasKey: true,
        discovered,
        discoveryError: undefined as string | undefined,
        ...buildDynamicFrameoMcpCatalog(discovered.models),
      };
    } catch (err) {
      return {
        hasKey: true,
        discovered: null,
        discoveryError: err instanceof Error ? err.message : 'No se pudo consultar /v1/models.',
        ...buildDynamicFrameoMcpCatalog([]),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  function isBuiltinFrameoMcpUrl(raw?: string): boolean {
    const clean = (raw || '').trim().toLowerCase().replace(/\/+$/, '');
    return (
      clean === 'builtin://frameo' ||
      clean === 'frameo://mcp' ||
      clean === '/api/mcp/frameo' ||
      clean.endsWith('/api/mcp/frameo')
    );
  }

  function extractFrameoOutputs(
    gen: Record<string, unknown>,
    fallbackKind?: 'image' | 'video',
  ): Array<{ url: string; mimeType?: string }> {
    if (!Array.isArray(gen.outputs)) return [];
    const inferredDefaultMime =
      fallbackKind === 'image' ||
      String(gen.type || gen.kind || gen.modality || '').toLowerCase().includes('image')
        ? 'image/png'
        : 'video/mp4';
    const out: Array<{ url: string; mimeType?: string }> = [];
    for (const item of gen.outputs) {
      if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>;
        if (typeof rec.url === 'string' && /^https?:\/\//i.test(rec.url.trim())) {
          const url = rec.url.trim();
          const mimeType =
            typeof rec.mime_type === 'string'
              ? rec.mime_type
              : typeof rec.content_type === 'string'
                ? rec.content_type
                : /\.(png|jpg|jpeg|webp)(\?|$)/i.test(url)
                  ? 'image/png'
                  : /\.gif(\?|$)/i.test(url)
                    ? 'image/gif'
                    : /\.(mp4|webm|mov)(\?|$)/i.test(url)
                      ? 'video/mp4'
                      : inferredDefaultMime;
          out.push({ url, mimeType });
        }
      }
    }
    return out;
  }

  async function executeBuiltinFrameoMcpTool(params: {
    toolName: string;
    argumentsObj: Record<string, unknown>;
    secretEnvVar?: string;
    allowLocal: boolean;
    proxyEnabled?: boolean;
    proxyUrl?: string;
    customHeaders?: Record<string, string>;
    proxyAuthHeader?: string;
    signal?: AbortSignal;
  }): Promise<{
    content: Array<{ type: string; text?: string; uri?: string; mimeType?: string; name?: string }>;
    isError?: boolean;
  }> {
    const args = params.argumentsObj || {};
    const baseUrl = typeof args.base_url === 'string' ? args.base_url : undefined;

    if (params.toolName === 'frameo_list_models') {
      const catalog = await fetchFrameoCatalog({
        baseUrl,
        secretEnvVar: params.secretEnvVar || 'FRAMEO_API_KEY',
        allowLocal: params.allowLocal,
        proxyEnabled: params.proxyEnabled,
        proxyUrl: params.proxyUrl,
        customHeaders: params.customHeaders,
        proxyAuthHeader: params.proxyAuthHeader,
        signal: params.signal,
      });
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                baseUrl: catalog.baseUrl,
                totalModels: catalog.models.length,
                models: catalog.models,
                skills: catalog.skills,
                tools: catalog.tools,
                raw: catalog.raw,
              },
              null,
              2,
            ),
          },
        ],
      };
    }

    if (params.toolName === 'frameo_get_generation') {
      const genId = sanitizeFrameoGenerationId(args.generation_id ?? args.id);
      const apiRes = await callFrameoApi<Record<string, unknown>>({
        path: `/generations/${genId}`,
        method: 'GET',
        baseUrl,
        secretEnvVar: params.secretEnvVar || 'FRAMEO_API_KEY',
        allowLocal: params.allowLocal,
        proxyEnabled: params.proxyEnabled,
        proxyUrl: params.proxyUrl,
        customHeaders: params.customHeaders,
        proxyAuthHeader: params.proxyAuthHeader,
        signal: params.signal,
      });
      const outputs = extractFrameoOutputs(apiRes.data);
      const content: Array<{ type: string; text?: string; uri?: string; mimeType?: string; name?: string }> = [
        {
          type: 'text',
          text: JSON.stringify(apiRes.data, null, 2),
        },
      ];
      for (let i = 0; i < outputs.length; i++) {
        content.push({
          type: 'resource_link',
          uri: outputs[i].url,
          mimeType: outputs[i].mimeType,
          name: `frameo_${genId}_${i + 1}`,
        });
      }
      return { content };
    }

    if (params.toolName === 'frameo_generate_media' || params.toolName === 'frameo_generate_and_wait') {
      const payload = buildFrameoGenerationBody({
        model: typeof args.model === 'string' ? args.model : '',
        prompt: typeof args.prompt === 'string' ? args.prompt : '',
        durationSeconds:
          typeof args.duration_seconds === 'number'
            ? args.duration_seconds
            : typeof args.duration_seconds === 'string' && args.duration_seconds
              ? Number(args.duration_seconds)
              : undefined,
        resolution: typeof args.resolution === 'string' ? args.resolution : undefined,
        aspectRatio: typeof args.aspect_ratio === 'string' ? args.aspect_ratio : undefined,
        generateAudio:
          typeof args.generate_audio === 'boolean' ? args.generate_audio : undefined,
        imageUrl: typeof args.image_url === 'string' ? args.image_url : undefined,
        extraParams:
          args.extra_params && typeof args.extra_params === 'object' && !Array.isArray(args.extra_params)
            ? (args.extra_params as Record<string, unknown>)
            : undefined,
        allowLocal: params.allowLocal,
      });

      const created = await callFrameoApi<Record<string, unknown>>({
        path: '/generations',
        method: 'POST',
        baseUrl,
        body: payload,
        idempotencyKey: typeof args.idempotency_key === 'string' ? args.idempotency_key : undefined,
        secretEnvVar: params.secretEnvVar || 'FRAMEO_API_KEY',
        allowLocal: params.allowLocal,
        proxyEnabled: params.proxyEnabled,
        proxyUrl: params.proxyUrl,
        customHeaders: params.customHeaders,
        proxyAuthHeader: params.proxyAuthHeader,
        signal: params.signal,
      });

      let latest = created.data;
      const genId = typeof latest.id === 'string' ? sanitizeFrameoGenerationId(latest.id) : '';

      if (params.toolName === 'frameo_generate_and_wait' && genId) {
        let status = typeof latest.status === 'string' ? latest.status.toLowerCase() : '';
        for (let attempt = 0; attempt < 28 && (status === 'queued' || status === 'running' || status === 'processing'); attempt++) {
          if (params.signal?.aborted) break;
          await new Promise<void>((resolve) => {
            const t = setTimeout(resolve, 4000);
            params.signal?.addEventListener(
              'abort',
              () => {
                clearTimeout(t);
                resolve();
              },
              { once: true },
            );
          });
          if (params.signal?.aborted) break;
          const polled = await callFrameoApi<Record<string, unknown>>({
            path: `/generations/${genId}`,
            method: 'GET',
            baseUrl,
            secretEnvVar: params.secretEnvVar || 'FRAMEO_API_KEY',
            allowLocal: params.allowLocal,
            proxyEnabled: params.proxyEnabled,
            proxyUrl: params.proxyUrl,
            customHeaders: params.customHeaders,
            proxyAuthHeader: params.proxyAuthHeader,
            signal: params.signal,
          });
          latest = polled.data;
          status = typeof latest.status === 'string' ? latest.status.toLowerCase() : '';
        }
        if (status === 'failed' || status === 'canceled') {
          const errSig = extractMediaSignalDeep(latest);
          throw new Error(errSig.error || `Generación Frameo terminó con estado ${status}.`);
        }
      }

      const modelHint = String(args.model || latest.model || '').toLowerCase();
      const inferredKind: 'image' | 'video' | undefined =
        /(imagen|flux|dall|sdxl|nano.?banana|image|photo)/i.test(modelHint)
          ? 'image'
          : /(veo|sora|kling|luma|runway|wan|video|reel)/i.test(modelHint)
            ? 'video'
            : undefined;
      const outputs = extractFrameoOutputs(latest, inferredKind);
      const content: Array<{ type: string; text?: string; uri?: string; mimeType?: string; name?: string }> = [
        {
          type: 'text',
          text: JSON.stringify(latest, null, 2),
        },
      ];
      for (let i = 0; i < outputs.length; i++) {
        content.push({
          type: 'resource_link',
          uri: outputs[i].url,
          mimeType: outputs[i].mimeType,
          name: `frameo_${genId || 'output'}_${i + 1}`,
        });
      }
      return { content };
    }

    throw new Error(`Herramienta MCP desconocida en Frameo: "${params.toolName}".`);
  }

  // Standard MCP Streamable HTTP JSON-RPC 2.0 endpoint for Frameo AI
  app.post('/api/mcp/frameo', async (req, res) => {
    const rpc = (req.body || {}) as {
      jsonrpc?: string;
      id?: string | number | null;
      method?: string;
      params?: Record<string, unknown>;
    };
    const method = (rpc.method || '').trim();
    const rpcId = rpc.id ?? null;

    if (method === 'notifications/initialized') {
      res.status(204).end();
      return;
    }

    if (method === 'initialize') {
      res.setHeader('Mcp-Session-Id', `frameo-${crypto.randomUUID()}`);
      res.json({
        jsonrpc: '2.0',
        id: rpcId,
        result: {
          protocolVersion: '2025-03-26',
          capabilities: { tools: { listChanged: true }, resources: { listChanged: true } },
          serverInfo: FRAMEO_MCP_SERVER_INFO,
        },
      });
      return;
    }

    if (method === 'tools/list') {
      const liveCatalog = await resolveLiveFrameoMcpCatalog({
        allowLocal: isRequestLocal(req),
      });
      res.json({
        jsonrpc: '2.0',
        id: rpcId,
        result: { tools: liveCatalog.tools },
      });
      return;
    }

    if (method === 'resources/list') {
      const liveCatalog = await resolveLiveFrameoMcpCatalog({
        allowLocal: isRequestLocal(req),
      });
      res.json({
        jsonrpc: '2.0',
        id: rpcId,
        result: { resources: liveCatalog.resources },
      });
      return;
    }

    if (method === 'tools/call') {
      const p = (rpc.params || {}) as { name?: string; arguments?: Record<string, unknown> };
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 180000);
      try {
        const result = await executeBuiltinFrameoMcpTool({
          toolName: String(p.name || ''),
          argumentsObj: p.arguments || {},
          allowLocal: isRequestLocal(req),
          signal: controller.signal,
        });
        res.json({ jsonrpc: '2.0', id: rpcId, result });
      } catch (err) {
        res.json({
          jsonrpc: '2.0',
          id: rpcId,
          error: {
            code: -32000,
            message: err instanceof Error ? err.message : 'Error ejecutando tool Frameo MCP.',
          },
        });
      } finally {
        clearTimeout(timer);
      }
      return;
    }

    res.status(400).json({
      jsonrpc: '2.0',
      id: rpcId,
      error: { code: -32601, message: `Método MCP no soportado: ${method}` },
    });
  });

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

    if (isBuiltinFrameoMcpUrl(body.serverUrl)) {
      const startedAt = Date.now();
      const resolvedHdrs = resolveDynamicHeaders(
        body.customHeaderName,
        body.customHeaderValue,
        body.customHeaders,
      );
      const liveCatalog = await resolveLiveFrameoMcpCatalog({
        secretEnvVar: body.secretEnvVar || 'FRAMEO_API_KEY',
        allowLocal,
        proxyEnabled: Boolean(body.proxyEnabled),
        proxyUrl: body.proxyUrl,
        customHeaders: resolvedHdrs.requestHeaders,
        proxyAuthHeader: resolvedHdrs.proxyAuthHeader,
      });
      const countLabel = liveCatalog.discovered
        ? ` (${liveCatalog.discovered.models.length} modelos)`
        : '';
      res.json({
        ok: true,
        serverUrl: (body.serverUrl || 'builtin://frameo').trim(),
        transportUsed: 'streamable-http',
        sessionId: `frameo-builtin-${crypto.randomUUID()}`,
        protocolVersion: '2025-03-26',
        serverInfo: {
          name: !liveCatalog.hasKey
            ? `${FRAMEO_MCP_SERVER_INFO.name} (Falta FRAMEO_API_KEY)`
            : liveCatalog.discoveryError
              ? `${FRAMEO_MCP_SERVER_INFO.name} (Error consultando /v1/models: ${liveCatalog.discoveryError})`
              : `${FRAMEO_MCP_SERVER_INFO.name}${countLabel}`,
          version: FRAMEO_MCP_SERVER_INFO.version,
        },
        tools: liveCatalog.tools,
        resources: liveCatalog.resources,
        latencyMs: Math.max(1, Date.now() - startedAt),
      });
      return;
    }

    if (transportPref === 'stdio') {
      const cmd = (body.command || body.serverUrl || '').trim();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 30000);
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

    const oauthToken = await getValidMcpOAuthToken({
      serverUrl: target.url,
      allowLocal,
      proxyUrl: proxyResolved.url,
      proxyAuthHeader,
      signal: controller.signal,
    });
    if (oauthToken) {
      headers.Authorization = `Bearer ${oauthToken}`;
    }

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
          oauthConnected: Boolean(oauthToken),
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
              oauthConnected: Boolean(oauthToken),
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
      const statusErr = err as Error & { status?: number; wwwAuthenticate?: string };
      const msg = err instanceof Error ? err.message : String(err);
      if (statusErr.status === 401) {
        const resourceMetadataUrl = parseWwwAuthenticateResourceMetadata(
          statusErr.wwwAuthenticate,
        );
        const secretHint = (body.secretEnvVar || '').trim().toUpperCase();
        const isGflowAuth =
          secretHint === 'GFLOW_CLI_DAEMON_TOKEN' ||
          secretHint === 'GFLOW_DAEMON_TOKEN' ||
          (statusErr.wwwAuthenticate || '').toLowerCase().includes('realm="gflow"');
        res.status(401).json({
          ok: false,
          requiresOAuth: !isGflowAuth,
          oauthConnected: false,
          serverUrl: target.url,
          ...(resourceMetadataUrl ? { resourceMetadataUrl } : {}),
          tools: [],
          resources: [],
          error: isGflowAuth
            ? `El daemon de Google Flow (${target.url}) rechazó la petición con HTTP 401. Configura GFLOW_CLI_DAEMON_TOKEN (o GFLOW_DAEMON_TOKEN) en Settings > Secrets con el mismo token usado al iniciar "gflow serve".`
            : `El servidor MCP (${target.url}) requiere autenticación OAuth 2.1 o Bearer válido (HTTP 401). Pulsa "Iniciar sesión OAuth" para autorizar tu cuenta.`,
        });
        return;
      }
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
    const isBuiltinFrameo = isBuiltinFrameoMcpUrl(body.serverUrl);

    let target: { ok: true; url: string; parsed: URL } | { ok: false; error: string };
    let proxyResolved: { ok: true; url: string | null } | { ok: false; error: string };
    let headers: Record<string, string> = {};
    let proxyAuthHeader: string | undefined;

    if (isBuiltinFrameo) {
      target = { ok: true, url: (body.serverUrl || 'builtin://frameo').trim(), parsed: new URL(FRAMEO_API_BASE) };
      proxyResolved = resolveProxyUrl(body.proxyUrl, allowLocal, {
        targetUrl: FRAMEO_API_BASE,
        proxyEnabled: Boolean(body.proxyEnabled),
      });
      if (!proxyResolved.ok) {
        res.status(400).json({ ok: false, toolName, textOutputs: [], assets: [], error: proxyResolved.error });
        return;
      }
      const built = buildMcpAuthAndHeaders({
        ...body,
        secretEnvVar: body.secretEnvVar || 'FRAMEO_API_KEY',
      });
      headers = built.headers;
      proxyAuthHeader = built.proxyAuthHeader;
    } else if (transportPref === 'stdio') {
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
    const timer = setTimeout(() => controller.abort(), 180000);
    const startedAt = Date.now();

    if (!isBuiltinFrameo && transportPref !== 'stdio') {
      const oauthToken = await getValidMcpOAuthToken({
        serverUrl: target.url,
        allowLocal,
        proxyUrl: proxyResolved.url,
        proxyAuthHeader,
        signal: controller.signal,
      });
      if (oauthToken) {
        headers.Authorization = `Bearer ${oauthToken}`;
      }
    }

    try {
      let rpcResult: McpJsonRpcResponse | null = null;
      let latestSessionId = body.sessionId;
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
          if (callRes.sessionId) latestSessionId = callRes.sessionId;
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
            latestSessionId = activeSession;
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
            if (retryRes.sessionId) latestSessionId = retryRes.sessionId;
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

      if (isBuiltinFrameo) {
        const resolvedHdrs = resolveDynamicHeaders(
          body.customHeaderName,
          body.customHeaderValue,
          body.customHeaders,
        );
        const frameoRes = await executeBuiltinFrameoMcpTool({
          toolName,
          argumentsObj: toolArgs,
          secretEnvVar: body.secretEnvVar || 'FRAMEO_API_KEY',
          allowLocal,
          proxyEnabled: Boolean(body.proxyEnabled),
          proxyUrl: body.proxyUrl,
          customHeaders: resolvedHdrs.requestHeaders,
          proxyAuthHeader: resolvedHdrs.proxyAuthHeader,
          signal: controller.signal,
        });
        rpcResult = { jsonrpc: '2.0', id: 10, result: frameoRes };
      } else if (transportPref === 'stdio') {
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
        structuredContent?: Record<string, unknown>;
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

      const LOCAL_MEDIA_MIME_BY_EXT: Record<string, { kind: 'image' | 'video' | 'gif' | 'audio'; mime: string }> = {
        '.png': { kind: 'image', mime: 'image/png' },
        '.jpg': { kind: 'image', mime: 'image/jpeg' },
        '.jpeg': { kind: 'image', mime: 'image/jpeg' },
        '.webp': { kind: 'image', mime: 'image/webp' },
        '.gif': { kind: 'gif', mime: 'image/gif' },
        '.mp4': { kind: 'video', mime: 'video/mp4' },
        '.webm': { kind: 'video', mime: 'video/webm' },
        '.mov': { kind: 'video', mime: 'video/quicktime' },
        '.mp3': { kind: 'audio', mime: 'audio/mpeg' },
        '.wav': { kind: 'audio', mime: 'audio/wav' },
      };

      const tryPushConfinedLocalMedia = (candidatePath: string, label?: string) => {
        if (!allowLocal || !candidatePath || !path.isAbsolute(candidatePath)) return;
        try {
          const baseCandidate = (
            process.env.GFLOW_CLI_OUTPUT_DIR ||
            path.join(os.homedir(), 'Downloads', 'gflow-cli')
          ).trim();
          const resolvedBase = fs.realpathSync(baseCandidate);
          const resolvedFile = fs.realpathSync(candidatePath);
          if (
            resolvedFile !== resolvedBase &&
            !resolvedFile.startsWith(resolvedBase + path.sep)
          ) {
            return;
          }
          const ext = path.extname(resolvedFile).toLowerCase();
          const mediaSpec = LOCAL_MEDIA_MIME_BY_EXT[ext];
          if (!mediaSpec) return;
          const stat = fs.statSync(resolvedFile);
          if (!stat.isFile() || stat.size <= 0 || stat.size > 25 * 1024 * 1024) return;
          const buf = fs.readFileSync(resolvedFile);
          assets.push({
            kind: mediaSpec.kind,
            mimeType: mediaSpec.mime,
            dataUrl: `data:${mediaSpec.mime};base64,${buf.toString('base64')}`,
            name: label || path.basename(resolvedFile),
          });
        } catch {
          // Ignore nonexistent or out-of-scope paths safely
        }
      };

      const pushAssetFromUrlOrData = async (
        candidateUrl: string,
        hintMime?: string,
        label?: string,
      ) => {
        if (candidateUrl.startsWith('data:')) {
          const semi = candidateUrl.indexOf(';');
          const mime = semi > 5 ? candidateUrl.slice(5, semi) : hintMime || 'image/png';
          assets.push({
            kind: mime.startsWith('video/')
              ? 'video'
              : mime.startsWith('audio/')
                ? 'audio'
                : mime === 'image/gif'
                  ? 'gif'
                  : 'image',
            mimeType: mime,
            dataUrl: candidateUrl,
            name: label,
          });
          return;
        }
        try {
          const inferredHint =
            hintMime?.startsWith('video/') || /\.(mp4|webm|mov)(\?|$)/i.test(candidateUrl)
              ? 'video'
              : hintMime === 'image/gif' || /\.gif(\?|$)/i.test(candidateUrl)
                ? 'gif'
                : 'image';
          const dl = await downloadMediaToDataUrl(
            candidateUrl,
            allowLocal,
            proxyResolved.url,
            headers,
            inferredHint,
            controller.signal,
            { allowStreamFallback: true },
          );
          assets.push({
            kind: dl.mimeType.startsWith('video/')
              ? 'video'
              : dl.mimeType.startsWith('audio/')
                ? 'audio'
                : dl.mimeType === 'image/gif'
                  ? 'gif'
                  : 'image',
            mimeType: dl.mimeType,
            dataUrl: dl.dataUrl || candidateUrl,
            sourceUrl: candidateUrl,
            name: label,
          });
        } catch {
          // If URL check itself fails (e.g. non-public or blocked), keep URL in textOutputs
          textOutputs.push(candidateUrl);
        }
      };

      const seenAssetKeys = new Set<string>();
      const inspectStructuredPayload = async (obj: unknown) => {
        if (!obj || typeof obj !== 'object') return;
        const collectUrls = async (node: unknown, depth = 0, hint?: string) => {
          if (!node || depth > 5 || assets.length >= 8) return;
          if (typeof node === 'string') {
            const s = node.trim();
            if (!s) return;
            const looksMediaUrl =
              s.startsWith('data:image/') ||
              s.startsWith('data:video/') ||
              (/^https?:\/\//i.test(s) &&
                (/\.(png|jpg|jpeg|webp|gif|mp4|webm|mov)(\?|$)/i.test(s) ||
                  s.includes('fal.media') ||
                  s.includes('replicate.delivery') ||
                  s.includes('frameo.ai') ||
                  s.includes('/file=') ||
                  hint === 'video_url' ||
                  hint === 'image_url' ||
                  hint === 'gif_url' ||
                  hint === 'signed_url' ||
                  hint === 'download_url'));
            if (looksMediaUrl && !seenAssetKeys.has(s)) {
              seenAssetKeys.add(s);
              const inferredMime =
                hint === 'video_url' || /\.(mp4|webm|mov)(\?|$)/i.test(s)
                  ? 'video/mp4'
                  : hint === 'gif_url' || /\.gif(\?|$)/i.test(s)
                    ? 'image/gif'
                    : undefined;
              await pushAssetFromUrlOrData(s, inferredMime, toolName);
            }
            return;
          }
          if (Array.isArray(node)) {
            for (const item of node.slice(0, 8)) {
              await collectUrls(item, depth + 1, hint);
            }
            return;
          }
          if (typeof node === 'object') {
            const r = node as Record<string, unknown>;
            const rMime = typeof r.mime_type === 'string'
              ? r.mime_type
              : typeof r.mimeType === 'string'
                ? r.mimeType
                : undefined;
            for (const k of ['video_base64', 'image_base64', 'b64_json', 'base64']) {
              const v = r[k];
              if (typeof v === 'string' && v.length > 100 && !seenAssetKeys.has(v.slice(0, 64))) {
                seenAssetKeys.add(v.slice(0, 64));
                const isVid = k === 'video_base64' || (rMime || '').startsWith('video/');
                const mime = rMime || (isVid ? 'video/mp4' : 'image/png');
                assets.push({
                  kind: isVid ? 'video' : mime === 'image/gif' ? 'gif' : 'image',
                  mimeType: mime,
                  dataUrl: v.startsWith('data:') ? v : `data:${mime};base64,${v}`,
                  name: toolName,
                });
              }
            }
            for (const k of ['video_url', 'videoUrl', 'image_url', 'imageUrl', 'gif_url', 'media_url', 'artifact_url', 'file_url', 'preview_url', 'signed_url', 'download_url', 'downloadUrl', 'url', 'videos', 'images', 'outputs', 'output', 'media', 'assets', 'artifacts', 'results', 'result', 'data']) {
              if (k in r) await collectUrls(r[k], depth + 1, k);
            }
          }
        };

        await collectUrls(obj, 0);

        if (assets.length === 0) {
          const sig = extractMediaSignalDeep(obj);
          if (sig.b64) {
            assets.push({
              kind: 'image',
              mimeType: 'image/png',
              dataUrl: sig.b64.startsWith('data:') ? sig.b64 : `data:image/png;base64,${sig.b64}`,
              name: toolName,
            });
          } else if (sig.mediaUrl) {
            const isVid = /\.(mp4|webm|mov)(\?|$)/i.test(sig.mediaUrl);
            await pushAssetFromUrlOrData(sig.mediaUrl, isVid ? 'video/mp4' : undefined, toolName);
          }
        }
        const rec = obj as Record<string, unknown>;
        if (Array.isArray(rec.files)) {
          for (const f of rec.files.slice(0, 6)) {
            if (typeof f === 'string') tryPushConfinedLocalMedia(f, toolName);
          }
        }
        if (typeof rec.path === 'string') {
          tryPushConfinedLocalMedia(rec.path, toolName);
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
        } else if (item.type === 'video' && item.data) {
          const mime = (item.mimeType || 'video/mp4').toLowerCase();
          assets.push({
            kind: 'video',
            mimeType: mime,
            dataUrl: item.data.startsWith('data:') ? item.data : `data:${mime};base64,${item.data}`,
            name: item.name || toolName,
          });
        } else if (item.type === 'audio' && item.data) {
          const mime = (item.mimeType || 'audio/mpeg').toLowerCase();
          assets.push({
            kind: 'audio',
            mimeType: mime,
            dataUrl: item.data.startsWith('data:') ? item.data : `data:${mime};base64,${item.data}`,
            name: item.name || toolName,
          });
        } else if (item.type === 'resource' && item.resource) {
          const rMime = (item.resource.mimeType || '').toLowerCase();
          if (
            item.resource.blob &&
            (rMime.startsWith('image/') || rMime.startsWith('video/') || rMime.startsWith('audio/'))
          ) {
            assets.push({
              kind: rMime.startsWith('video/')
                ? 'video'
                : rMime.startsWith('audio/')
                  ? 'audio'
                  : rMime === 'image/gif'
                    ? 'gif'
                    : 'image',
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
          // Inspect text or JSON text for embedded media URLs or confined local Flow output paths
          try {
            const parsedText = JSON.parse(item.text) as unknown;
            await inspectStructuredPayload(parsedText);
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

      if (resultObj.structuredContent && typeof resultObj.structuredContent === 'object') {
        if (textOutputs.length === 0) {
          textOutputs.push(JSON.stringify(resultObj.structuredContent, null, 2));
        }
        if (assets.length === 0) {
          await inspectStructuredPayload(resultObj.structuredContent);
        }
      }

      res.json({
        ok: true,
        toolName,
        ...(latestSessionId ? { sessionId: latestSessionId } : {}),
        isError: Boolean(resultObj.isError),
        textOutputs,
        assets,
        rawContent: rawItems,
        latencyMs: Math.max(1, Date.now() - startedAt),
      });
    } catch (err) {
      const statusErr = err as Error & { status?: number; wwwAuthenticate?: string };
      const msg = err instanceof Error ? err.message : String(err);
      if (statusErr.status === 401) {
        const resourceMetadataUrl = parseWwwAuthenticateResourceMetadata(
          statusErr.wwwAuthenticate,
        );
        const secretHint = (body.secretEnvVar || '').trim().toUpperCase();
        const isGflowAuth =
          secretHint === 'GFLOW_CLI_DAEMON_TOKEN' ||
          secretHint === 'GFLOW_DAEMON_TOKEN' ||
          (statusErr.wwwAuthenticate || '').toLowerCase().includes('realm="gflow"');
        res.status(401).json({
          ok: false,
          requiresOAuth: !isGflowAuth,
          ...(resourceMetadataUrl ? { resourceMetadataUrl } : {}),
          toolName,
          textOutputs: [],
          assets: [],
          error: isGflowAuth
            ? `El daemon de Google Flow (${target.url}) rechazó la petición con HTTP 401. Configura GFLOW_CLI_DAEMON_TOKEN (o GFLOW_DAEMON_TOKEN) en Settings > Secrets.`
            : `Tu sesión OAuth o token Bearer expiró en ${target.url} (HTTP 401). Vuelve a iniciar sesión OAuth para ejecutar "${toolName}".`,
        });
        return;
      }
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

  app.post('/api/mcp/resource', async (req, res) => {
    const body = (req.body || {}) as {
      serverUrl?: string;
      command?: string;
      transport?: 'auto' | 'streamable-http' | 'sse' | 'stdio';
      sessionId?: string;
      uri?: string;
      authMode?: string;
      secretEnvVar?: string;
      proxyEnabled?: boolean;
      proxyUrl?: string;
      customHeaderName?: string;
      customHeaderValue?: string;
      customHeaders?: DynamicHeaderInput[];
    };

    const uri = (body.uri || '').trim();
    if (!uri) {
      res.status(400).json({ ok: false, uri: '', contents: [], textOutputs: [], assets: [], error: 'Falta la URI del recurso MCP a consultar.' });
      return;
    }

    const allowLocal = isRequestLocal(req);
    const transportPref = body.transport || 'auto';
    const isBuiltinFrameo = isBuiltinFrameoMcpUrl(body.serverUrl);

    if (isBuiltinFrameo) {
      const startedAt = Date.now();
      try {
        if (uri.includes('models')) {
          const live = await resolveLiveFrameoMcpCatalog({
            secretEnvVar: body.secretEnvVar || 'FRAMEO_API_KEY',
            allowLocal,
            proxyEnabled: Boolean(body.proxyEnabled),
            proxyUrl: body.proxyUrl,
          });
          const txt = JSON.stringify(live.discovered?.models || [], null, 2);
          res.json({
            ok: true,
            uri,
            contents: [{ uri, mimeType: 'application/json', text: txt }],
            textOutputs: [txt],
            assets: [],
            latencyMs: Math.max(1, Date.now() - startedAt),
          });
          return;
        }
        res.status(400).json({
          ok: false,
          uri,
          contents: [],
          textOutputs: [],
          assets: [],
          error: `El recurso "${uri}" es informativo en el puente directo de Frameo.`,
        });
      } catch (err) {
        res.status(400).json({
          ok: false,
          uri,
          contents: [],
          textOutputs: [],
          assets: [],
          error: err instanceof Error ? err.message : 'Error leyendo recurso Frameo.',
        });
      }
      return;
    }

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
        res.status(400).json({ ok: false, uri, contents: [], textOutputs: [], assets: [], error: target.error });
        return;
      }
      proxyResolved = resolveProxyUrl(body.proxyUrl, allowLocal, {
        targetUrl: target.url,
        proxyEnabled: Boolean(body.proxyEnabled),
      });
      if (!proxyResolved.ok) {
        res.status(400).json({ ok: false, uri, contents: [], textOutputs: [], assets: [], error: proxyResolved.error });
        return;
      }
      const built = buildMcpAuthAndHeaders(body);
      headers = built.headers;
      proxyAuthHeader = built.proxyAuthHeader;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    const startedAt = Date.now();

    if (transportPref !== 'stdio') {
      const oauthToken = await getValidMcpOAuthToken({
        serverUrl: target.url,
        allowLocal,
        proxyUrl: proxyResolved.url,
        proxyAuthHeader,
        signal: controller.signal,
      });
      if (oauthToken) {
        headers.Authorization = `Bearer ${oauthToken}`;
      }
    }

    try {
      let rpcResult: McpJsonRpcResponse | null = null;
      let latestSessionId = body.sessionId;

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
            return await sendRpc('resources/read', { uri });
          },
        });
      } else if (
        transportPref === 'sse' ||
        (transportPref === 'auto' && target.parsed.pathname.toLowerCase().endsWith('/sse'))
      ) {
        const baseOrigin = `${target.parsed.protocol}//${target.parsed.host}`;
        rpcResult = await mcpLegacySseSession({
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
            return await sendRpc('resources/read', { uri });
          },
        });
      } else {
        try {
          const readRes = await mcpStreamableRpc({
            url: target.url,
            headers,
            proxyUrl: proxyResolved.url,
            proxyAuthHeader,
            sessionId: body.sessionId,
            method: 'resources/read',
            rpcId: 20,
            rpcParams: { uri },
            signal: controller.signal,
          });
          if (readRes.sessionId) latestSessionId = readRes.sessionId;
          rpcResult = readRes.payload;
        } catch (err) {
          const st = (err as { status?: number }).status;
          if (st === 400 || st === 404) {
            const initRes = await mcpStreamableRpc({
              url: target.url,
              headers,
              proxyUrl: proxyResolved.url,
              proxyAuthHeader,
              method: 'initialize',
              rpcId: 19,
              rpcParams: {
                protocolVersion: '2025-03-26',
                capabilities: {},
                clientInfo: { name: 'PiAgent Studio', version: '1.0.0' },
              },
              signal: controller.signal,
            });
            latestSessionId = initRes.sessionId;
            await mcpStreamableRpc({
              url: target.url,
              headers,
              proxyUrl: proxyResolved.url,
              proxyAuthHeader,
              sessionId: latestSessionId,
              method: 'notifications/initialized',
              isNotification: true,
              signal: controller.signal,
            }).catch(() => {});
            const retryRes = await mcpStreamableRpc({
              url: target.url,
              headers,
              proxyUrl: proxyResolved.url,
              proxyAuthHeader,
              sessionId: latestSessionId,
              method: 'resources/read',
              rpcId: 21,
              rpcParams: { uri },
              signal: controller.signal,
            });
            if (retryRes.sessionId) latestSessionId = retryRes.sessionId;
            rpcResult = retryRes.payload;
          } else {
            throw err;
          }
        }
      }

      if (rpcResult?.error) {
        throw new Error(rpcResult.error.message || `El servidor MCP no pudo leer el recurso "${uri}".`);
      }

      const resultObj = (rpcResult?.result || {}) as {
        contents?: Array<{
          uri?: string;
          mimeType?: string;
          text?: string;
          blob?: string;
        }>;
      };
      const contents = Array.isArray(resultObj.contents) ? resultObj.contents : [];
      const textOutputs: string[] = [];
      const assets: Array<{
        kind: 'image' | 'video' | 'gif' | 'audio';
        mimeType: string;
        dataUrl: string;
        sourceUrl?: string;
        name?: string;
      }> = [];

      for (const item of contents) {
        if (typeof item.text === 'string' && item.text.trim()) {
          textOutputs.push(item.text);
        }
        const mime = (item.mimeType || '').toLowerCase();
        if (
          item.blob &&
          (mime.startsWith('image/') || mime.startsWith('video/') || mime.startsWith('audio/'))
        ) {
          assets.push({
            kind: mime.startsWith('video/')
              ? 'video'
              : mime.startsWith('audio/')
                ? 'audio'
                : mime === 'image/gif'
                  ? 'gif'
                  : 'image',
            mimeType: mime,
            dataUrl: `data:${mime};base64,${item.blob}`,
            sourceUrl: item.uri || uri,
            name: item.uri || uri,
          });
        }
      }

      res.json({
        ok: true,
        uri,
        ...(latestSessionId ? { sessionId: latestSessionId } : {}),
        contents,
        textOutputs,
        assets,
        latencyMs: Math.max(1, Date.now() - startedAt),
      });
    } catch (err) {
      const statusErr = err as Error & { status?: number; wwwAuthenticate?: string };
      const msg = err instanceof Error ? err.message : String(err);
      if (statusErr.status === 401) {
        const resourceMetadataUrl = parseWwwAuthenticateResourceMetadata(
          statusErr.wwwAuthenticate,
        );
        res.status(401).json({
          ok: false,
          requiresOAuth: true,
          ...(resourceMetadataUrl ? { resourceMetadataUrl } : {}),
          uri,
          contents: [],
          textOutputs: [],
          assets: [],
          error: `Tu sesión OAuth expiró al consultar el recurso "${uri}".`,
        });
        return;
      }
      res.status(400).json({
        ok: false,
        uri,
        contents: [],
        textOutputs: [],
        assets: [],
        error:
          msg === 'AbortError' || (err as Error).name === 'AbortError'
            ? `Tiempo de espera agotado consultando recurso "${uri}".`
            : msg,
      });
    } finally {
      clearTimeout(timer);
    }
  });

  app.get('/api/mcp/oauth/status', (req, res) => {
    const userScope = getActiveRequestScope();
    const rawUrl = String(req.query.serverUrl || '').trim();
    if (!rawUrl || !userScope) {
      res.json({ ok: true, connected: false });
      return;
    }
    const key = scopedMcpTokenKey(userScope, rawUrl);
    const stored = mcpOAuthTokens.get(key);
    res.json({
      ok: true,
      connected: Boolean(stored?.accessToken),
      expiresAt: stored?.expiresAt,
      serverUrl: rawUrl,
    });
  });

  app.post('/api/mcp/oauth/logout', (req, res) => {
    const userScope = getActiveRequestScope();
    const body = (req.body || {}) as { serverUrl?: string };
    const rawUrl = (body.serverUrl || '').trim();
    if (rawUrl && userScope) {
      mcpOAuthTokens.delete(scopedMcpTokenKey(userScope, rawUrl));
    }
    res.json({ ok: true });
  });

  app.post('/api/mcp/translate', async (req, res) => {
    const body = (req.body || {}) as { texts?: unknown };
    const rawTexts = Array.isArray(body.texts)
      ? body.texts
          .filter((item): item is string => typeof item === 'string')
          .slice(0, 30)
          .map((s) => s.slice(0, 4000))
      : [];

    if (rawTexts.length === 0) {
      res.json({ ok: true, translations: [] });
      return;
    }

    try {
      const ai = getGeminiClient(true);
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: JSON.stringify({ items: rawTexts }),
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          systemInstruction:
            'Eres un traductor técnico especializado en MCP (Model Context Protocol) y APIs. ' +
            'Recibes un objeto JSON {"items": string[]} con textos en inglés (descripciones de herramientas MCP, descripciones de parámetros o salidas de respuesta). ' +
            'Devuelve un objeto JSON {"translations": string[]} con exactamente la misma cantidad de elementos y en el mismo orden, traducidos al español natural y preciso. ' +
            'Reglas estrictas: ' +
            '1) Conserva intactos los nombres técnicos entre comillas o snake_case (ej. project_id, module_id, list_references, generate_speech, seedance_2_0), URLs, rutas (/characters), MIME types y valores literales como true/false/null. ' +
            '2) Si un elemento es un JSON válido con datos estructurados, conserva exactamente la estructura y las claves JSON intactas y traduce únicamente las cadenas narrativas/descriptivas legibles si aplica (manteniendo JSON válido). ' +
            '3) Si un elemento ya está en español o es solo un código/ID, devuélvelo igual.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              translations: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: ['translations'],
          },
        },
      });

      const parsed = JSON.parse((response.text || '{}').trim()) as {
        translations?: unknown;
      };
      const translationsArr = Array.isArray(parsed.translations)
        ? parsed.translations
        : null;
      const out = translationsArr
        ? rawTexts.map((orig, idx) => {
            const candidate = translationsArr[idx];
            return typeof candidate === 'string' && candidate.trim()
              ? candidate
              : orig;
          })
        : rawTexts;

      res.json({ ok: true, translations: out });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error traduciendo textos MCP.';
      res.json({ ok: false, translations: rawTexts, error: msg });
    }
  });

  app.post('/api/mcp/oauth/start', async (req, res) => {
    const body = (req.body || {}) as {
      serverUrl?: string;
      resourceMetadataUrl?: string;
      appOrigin?: string;
      proxyEnabled?: boolean;
      proxyUrl?: string;
      customHeaderName?: string;
      customHeaderValue?: string;
      customHeaders?: DynamicHeaderInput[];
    };
    const allowLocal = isRequestLocal(req);
    const target = validateOutboundUrl(body.serverUrl, '', allowLocal);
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
    const resolvedHdrs = resolveDynamicHeaders(
      body.customHeaderName,
      body.customHeaderValue,
      body.customHeaders,
    );

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const meta = await discoverMcpOAuthMetadata({
        serverUrl: target.url,
        resourceMetadataUrl: body.resourceMetadataUrl,
        allowLocal,
        proxyUrl: proxyResolved.url,
        proxyAuthHeader: resolvedHdrs.proxyAuthHeader,
        signal: controller.signal,
      });

      const redirectUri = resolveMcpAppRedirectUri(req, body.appOrigin);
      const clientCacheKey = `${meta.authServer}|${redirectUri}`;
      let clientId = mcpRegisteredClients.get(clientCacheKey);

      if (!clientId) {
        if (!meta.registrationEndpoint) {
          throw new Error(
            `El servidor OAuth (${meta.authServer}) no expone registration_endpoint para registro dinámico de cliente.`,
          );
        }
        const checkedReg = validateOutboundUrl(meta.registrationEndpoint, '', allowLocal);
        if (!checkedReg.ok) {
          throw new Error(`Endpoint de registro OAuth inválido: ${checkedReg.error}`);
        }
        const regRes = await outboundRequest(checkedReg.url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            client_name: 'PiAgent MCP Studio',
            redirect_uris: [redirectUri],
            grant_types: ['authorization_code', 'refresh_token'],
            response_types: ['code'],
            token_endpoint_auth_method: 'none',
          }),
          signal: controller.signal,
          proxyUrl: proxyResolved.url,
          proxyAuthHeader: resolvedHdrs.proxyAuthHeader,
        });
        if (!regRes.ok) {
          const errTxt = await regRes.text().catch(() => '');
          throw new Error(
            `No se pudo registrar el cliente OAuth MCP (${regRes.status}): ${errTxt || 'error'}`,
          );
        }
        const regJson = (await regRes.json()) as { client_id?: string };
        if (!regJson.client_id) {
          throw new Error('El servidor OAuth no devolvió client_id en /register.');
        }
        clientId = regJson.client_id;
        mcpRegisteredClients.set(clientCacheKey, clientId);
      }

      const codeVerifier = crypto.randomBytes(32).toString('base64url');
      const codeChallenge = crypto
        .createHash('sha256')
        .update(codeVerifier)
        .digest('base64url');
      const state = crypto.randomBytes(24).toString('base64url');
      const scope = meta.scopes.join(' ').trim();

      // Purge expired pending OAuth entries
      const now = Date.now();
      for (const [k, v] of pendingMcpOAuth.entries()) {
        if (v.expiresAt < now) pendingMcpOAuth.delete(k);
      }

      const activeScope = getActiveRequestScope();
      if (!activeScope) {
        res.status(401).json({
          ok: false,
          authRequired: true,
          error: 'Debes iniciar sesión antes de autorizar conexiones OAuth MCP.',
        });
        return;
      }

      pendingMcpOAuth.set(state, {
        state,
        userScope: activeScope,
        serverUrl: target.url,
        codeVerifier,
        redirectUri,
        tokenEndpoint: meta.tokenEndpoint,
        clientId,
        scope: scope || undefined,
        expiresAt: now + 10 * 60 * 1000,
        proxyUrl: proxyResolved.url,
        proxyAuthHeader: resolvedHdrs.proxyAuthHeader,
      });

      const authParams = new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: redirectUri,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        state,
        resource: meta.resource,
      });
      if (scope) {
        authParams.set('scope', scope);
      }

      const authUrl = `${meta.authorizationEndpoint}${
        meta.authorizationEndpoint.includes('?') ? '&' : '?'
      }${authParams.toString()}`;

      res.json({
        ok: true,
        authUrl,
        redirectUri,
        serverUrl: target.url,
        scopes: meta.scopes,
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'No se pudo iniciar OAuth MCP.',
      });
    } finally {
      clearTimeout(timer);
    }
  });

  app.get(['/api/mcp/oauth/callback', '/api/mcp/oauth/callback/'], async (req, res) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const oauthErr = typeof req.query.error === 'string' ? req.query.error : '';
    const oauthErrDesc =
      typeof req.query.error_description === 'string' ? req.query.error_description : '';

    const sendPopupResult = (payload: {
      type: 'MCP_OAUTH_SUCCESS' | 'MCP_OAUTH_ERROR';
      serverUrl?: string;
      error?: string;
    }) => {
      const serialized = JSON.stringify(payload).replace(/</g, '\\u003c');
      const statusText =
        payload.type === 'MCP_OAUTH_SUCCESS'
          ? 'Autenticación MCP completada. Puedes cerrar esta ventana.'
          : `Error en autenticación MCP: ${escapeHtmlText(payload.error || 'Error desconocido')}`;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(`<!doctype html>
<html lang="es">
  <head><meta charset="utf-8" /><title>MCP OAuth</title></head>
  <body style="font-family:system-ui,sans-serif;padding:24px;background:#0f172a;color:#f8fafc;">
    <p>${statusText}</p>
    <script>
      (function() {
        var msg = ${serialized};
        try {
          if (window.opener) {
            window.opener.postMessage(msg, '*');
          }
        } catch (e) {}
        setTimeout(function() { window.close(); }, 350);
      })();
    </script>
  </body>
</html>`);
    };

    if (oauthErr) {
      sendPopupResult({
        type: 'MCP_OAUTH_ERROR',
        error: oauthErrDesc ? `${oauthErr}: ${oauthErrDesc}` : oauthErr,
      });
      return;
    }

    const pending = state ? pendingMcpOAuth.get(state) : undefined;
    if (state) pendingMcpOAuth.delete(state);

    if (!pending || pending.expiresAt < Date.now() || !code) {
      sendPopupResult({
        type: 'MCP_OAUTH_ERROR',
        error: 'Sesión OAuth MCP inválida o expirada. Intenta conectar nuevamente.',
      });
      return;
    }

    const allowLocal = isRequestLocal(req);
    const checkedTokenEp = validateOutboundUrl(pending.tokenEndpoint, '', allowLocal);
    if (!checkedTokenEp.ok) {
      sendPopupResult({
        type: 'MCP_OAUTH_ERROR',
        error: checkedTokenEp.error,
      });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const form = new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: pending.redirectUri,
        client_id: pending.clientId,
        code_verifier: pending.codeVerifier,
        resource: pending.serverUrl,
      });
      const tokenRes = await outboundRequest(checkedTokenEp.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: form.toString(),
        signal: controller.signal,
        proxyUrl: pending.proxyUrl,
        proxyAuthHeader: pending.proxyAuthHeader,
      });

      if (!tokenRes.ok) {
        const errTxt = await tokenRes.text().catch(() => '');
        sendPopupResult({
          type: 'MCP_OAUTH_ERROR',
          error: `Error intercambiando código OAuth (${tokenRes.status}): ${errTxt || 'token_error'}`,
        });
        return;
      }

      const tokenJson = (await tokenRes.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        scope?: string;
      };
      if (!tokenJson.access_token) {
        sendPopupResult({
          type: 'MCP_OAUTH_ERROR',
          error: 'El proveedor OAuth no devolvió access_token.',
        });
        return;
      }

      mcpOAuthTokens.set(scopedMcpTokenKey(pending.userScope, pending.serverUrl), {
        accessToken: tokenJson.access_token,
        refreshToken: tokenJson.refresh_token,
        expiresAt:
          typeof tokenJson.expires_in === 'number'
            ? Date.now() + tokenJson.expires_in * 1000
            : undefined,
        tokenEndpoint: pending.tokenEndpoint,
        clientId: pending.clientId,
        serverUrl: pending.serverUrl,
        scope: tokenJson.scope || pending.scope,
      });

      sendPopupResult({
        type: 'MCP_OAUTH_SUCCESS',
        serverUrl: pending.serverUrl,
      });
    } catch (err) {
      sendPopupResult({
        type: 'MCP_OAUTH_ERROR',
        error: err instanceof Error ? err.message : 'Error completando OAuth MCP.',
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
      const secretVal = resolveUserSecretValue(cleanEnvName);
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

  const TRACKED_VAULT_SECRET_NAMES = [
    'GEMINI_API_KEY',
    'FRAMEO_API_KEY',
    'GFLOW_CLI_DAEMON_TOKEN',
    'ONEAI_API_KEY',
    'OPENAI_API_KEY',
    'ANTHROPIC_API_KEY',
    'DEEPSEEK_API_KEY',
    'OPENROUTER_API_KEY',
    'GROQ_API_KEY',
    'OLLAMA_API_KEY',
    'HF_TOKEN',
    'FAL_KEY',
    'REPLICATE_API_TOKEN',
    'WEBSERVICE_API_KEY',
    'PROXY_AUTH_TOKEN',
    'CORPORATE_PROXY_URL',
  ];

  function isVaultLocalAccess(req: express.Request): boolean {
    if (!isRequestLocal(req)) return false;
    if (req.headers['x-forwarded-host'] || req.headers['x-forwarded-for']) {
      return false;
    }
    const remoteIp = (req.socket?.remoteAddress || '').toLowerCase();
    if (!remoteIp) return true;
    return (
      remoteIp === '127.0.0.1' ||
      remoteIp === '::1' ||
      remoteIp === '::ffff:127.0.0.1'
    );
  }

  app.get('/api/connectors/available', (_req, res) => {
    const userScope = getActiveRequestScope();
    if (!userScope) {
      res.json({
        ok: true,
        providers: {
          gemini: false,
          groq: false,
          openai: false,
          anthropic: false,
          deepseek: false,
          openrouter: false,
          oneai: false,
          webservice: false,
        },
      });
      return;
    }
    res.json({
      ok: true,
      providers: {
        gemini: Boolean(resolveUserSecretValue('GEMINI_API_KEY')),
        groq: Boolean(resolveUserSecretValue('GROQ_API_KEY')),
        openai: Boolean(resolveUserSecretValue('OPENAI_API_KEY')),
        anthropic: Boolean(resolveUserSecretValue('ANTHROPIC_API_KEY')),
        deepseek: Boolean(resolveUserSecretValue('DEEPSEEK_API_KEY')),
        openrouter: Boolean(resolveUserSecretValue('OPENROUTER_API_KEY')),
        oneai: Boolean(
          resolveUserSecretValue('ONEAI_API_KEY') ||
            resolveUserSecretValue('ONEAIAPIKEY_API_KEY'),
        ),
        webservice: Boolean(resolveUserSecretValue('WEBSERVICE_API_KEY')),
      },
    });
  });

  app.get('/api/vault/info', (req, res) => {
    const localAccess = isVaultLocalAccess(req);
    const ctx = piRequestVaultContext.getStore();
    const userScope = ctx?.userScope || null;
    const reqSecrets = ctx?.reqSecrets || Object.create(null);
    const summary = getVaultSummary(userScope);

    if (!userScope) {
      res.json({
        ok: true,
        authenticated: false,
        userScope: null,
        isLocalClient: localAccess,
        vaultWritable: localAccess,
        encryption: summary.encryption,
        usingOsKeychain: localAccess ? summary.usingOsKeychain : false,
        isDesktopApp: localAccess ? summary.isDesktopApp : false,
        dataDir: localAccess ? summary.dataDir : null,
        secretsFile: localAccess ? summary.secretsFile : null,
        workspaceFile: localAccess ? summary.workspaceFile : null,
        secretCount: 0,
        updatedAt: null,
        secrets: [],
        localEnvImportCandidates: [],
      });
      return;
    }

    const secrets = listVaultSecretsStatus(
      TRACKED_VAULT_SECRET_NAMES,
      userScope,
      reqSecrets,
    );
    const configuredCount = secrets.filter((s) => s.configured).length;
    const localEnvImportCandidates = localAccess ? getLocalEnvImportCandidates() : [];

    res.json({
      ok: true,
      authenticated: true,
      userScope,
      isLocalClient: localAccess,
      vaultWritable: localAccess,
      encryption: summary.encryption,
      usingOsKeychain: localAccess ? summary.usingOsKeychain : false,
      isDesktopApp: localAccess ? summary.isDesktopApp : false,
      dataDir: localAccess ? summary.dataDir : null,
      secretsFile: localAccess ? summary.secretsFile : null,
      workspaceFile: localAccess ? summary.workspaceFile : null,
      secretCount: configuredCount,
      updatedAt: summary.updatedAt,
      secrets,
      localEnvImportCandidates,
    });
  });

  app.post('/api/vault/secrets', (req, res) => {
    const userScope = requireAuthScope(req, res);
    if (!userScope) return;

    if (!isVaultLocalAccess(req)) {
      res.status(403).json({
        ok: false,
        error:
          'En acceso remoto las llaves se cifran directamente en tu navegador privado (AES-256-GCM por usuario).',
      });
      return;
    }
    const body = (req.body || {}) as { name?: string; value?: string };
    const result = setVaultSecret(
      typeof body.name === 'string' ? body.name : '',
      typeof body.value === 'string' ? body.value : '',
      userScope,
    );
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    const summary = getVaultSummary(userScope);
    res.json({
      ok: true,
      status: result.status,
      secretCount: summary.secretCount,
      updatedAt: summary.updatedAt,
    });
  });

  app.post('/api/vault/import-env', (req, res) => {
    const userScope = requireAuthScope(req, res);
    if (!userScope) return;

    if (!isVaultLocalAccess(req)) {
      res.status(403).json({
        ok: false,
        error: 'La importación desde .env.local solo está disponible en ejecución local.',
      });
      return;
    }
    const result = importLocalEnvToUserVault(userScope);
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    const summary = getVaultSummary(userScope);
    res.json({
      ok: true,
      importedNames: result.importedNames,
      secretCount: summary.secretCount,
      updatedAt: summary.updatedAt,
    });
  });

  app.delete('/api/vault/secrets/:name', (req, res) => {
    const userScope = requireAuthScope(req, res);
    if (!userScope) return;

    if (!isVaultLocalAccess(req)) {
      res.status(403).json({
        ok: false,
        error:
          'La bóveda local en disco solo puede modificarse desde ejecución local en tu PC.',
      });
      return;
    }
    const result = deleteVaultSecret(req.params.name || '', userScope);
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    const summary = getVaultSummary(userScope);
    res.json({
      ok: true,
      name: result.name,
      removed: result.removed,
      secretCount: summary.secretCount,
      updatedAt: summary.updatedAt,
    });
  });

  app.get('/api/vault/workspace', (req, res) => {
    const userScope = requireAuthScope(req, res);
    if (!userScope) return;

    if (!isVaultLocalAccess(req)) {
      res.status(403).json({
        ok: false,
        error:
          'El almacenamiento local en disco solo está disponible desde tu PC.',
      });
      return;
    }
    const scopeParam =
      typeof req.query.scope === 'string' ? req.query.scope : userScope;
    if (scopeParam !== userScope) {
      res.status(403).json({
        ok: false,
        error: 'No autorizado para leer el workspace de otro usuario.',
      });
      return;
    }
    const loaded = readLocalWorkspaceSnapshot(userScope);
    res.json({
      ok: true,
      scopeKey: loaded.scopeKey,
      snapshot: loaded.snapshot,
      updatedAt: loaded.updatedAt,
      workspaceFile: loaded.workspaceFile,
    });
  });

  app.put('/api/vault/workspace', (req, res) => {
    const userScope = requireAuthScope(req, res);
    if (!userScope) return;

    if (!isVaultLocalAccess(req)) {
      res.status(403).json({
        ok: false,
        error:
          'El almacenamiento local en disco solo está disponible desde tu PC.',
      });
      return;
    }
    const body = (req.body || {}) as {
      scope?: string;
      snapshot?: unknown;
      replaceMemories?: boolean;
      removedMemoryIds?: string[];
    };
    if (body.scope && body.scope !== userScope) {
      res.status(403).json({
        ok: false,
        error: 'No autorizado para modificar el workspace de otro usuario.',
      });
      return;
    }
    const result = writeLocalWorkspaceSnapshot(userScope, body.snapshot, {
      replaceMemories: Boolean(body.replaceMemories),
      removedMemoryIds: Array.isArray(body.removedMemoryIds)
        ? body.removedMemoryIds.filter((id): id is string => typeof id === 'string').slice(0, 200)
        : undefined,
    });
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    res.json({
      ok: true,
      scopeKey: result.scopeKey,
      updatedAt: result.updatedAt,
      workspaceFile: result.workspaceFile,
      mergedMemoriesCount: result.mergedMemoriesCount,
    });
  });

  app.get('/api/vault/local-accounts', (req, res) => {
    if (!isVaultLocalAccess(req)) {
      res.status(403).json({
        ok: false,
        error: 'Los perfiles locales en disco solo están disponibles desde tu PC.',
      });
      return;
    }
    const loaded = readLocalAccountsState();
    res.json({
      ok: true,
      accounts: loaded.accounts,
      activeProfileId: loaded.activeProfileId,
      workspaceFile: loaded.workspaceFile,
    });
  });

  app.put('/api/vault/local-accounts', (req, res) => {
    if (!isVaultLocalAccess(req)) {
      res.status(403).json({
        ok: false,
        error: 'Los perfiles locales en disco solo pueden actualizarse desde tu PC.',
      });
      return;
    }
    const body = (req.body || {}) as {
      accounts?: unknown;
      activeProfileId?: string | null;
    };
    const result = writeLocalAccountsState(body.accounts, body.activeProfileId ?? null);
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    res.json({
      ok: true,
      count: result.count,
      activeProfileId: result.activeProfileId,
      workspaceFile: result.workspaceFile,
    });
  });

  app.post('/api/local-models/scan', async (req, res) => {
    const userScope = requireAuthScope(req, res);
    if (!userScope) return;

    if (!isVaultLocalAccess(req)) {
      res.status(403).json({
        ok: false,
        error:
          'El lector de modelos locales en disco solo está disponible ejecutando PiAgent en tu PC.',
      });
      return;
    }

    const body = (req.body || {}) as { customDirs?: unknown };
    const customDirs = Array.isArray(body.customDirs)
      ? body.customDirs
          .filter((d): d is string => typeof d === 'string' && d.trim().length > 0)
          .slice(0, 10)
      : [];

    try {
      const scanResult = await scanLocalModelsOnPc(customDirs);
      res.json(scanResult);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'No se pudo escanear la carpeta de modelos locales.',
      });
    }
  });

  app.post('/api/local-models/inspect-file', (req, res) => {
    const userScope = requireAuthScope(req, res);
    if (!userScope) return;

    if (!isVaultLocalAccess(req)) {
      res.status(403).json({
        ok: false,
        error: 'La inspección local de archivos .gguf solo funciona en ejecución local.',
      });
      return;
    }

    const body = (req.body || {}) as { filePath?: unknown };
    const rawPath = typeof body.filePath === 'string' ? body.filePath : '';
    const validated = validateGgufFilePath(rawPath);
    if (!validated.ok) {
      res.status(400).json({ ok: false, error: validated.error });
      return;
    }

    const summary = readGgufHeaderSummary(validated.path);
    const fileName = path.basename(validated.path, '.gguf');
    res.json({
      ok: true,
      model: {
        id: `gguf:${Buffer.from(validated.path).toString('base64url').slice(0, 48)}`,
        name: fileName,
        displayName: summary.modelName || fileName,
        source: 'gguf',
        runtimeLabel: 'Archivo local (.gguf)',
        filePath: validated.path,
        directoryLabel: path.basename(path.dirname(validated.path)) || 'Local',
        sizeBytes: validated.sizeBytes,
        architecture: summary.architecture,
        quantization: summary.quantization,
        parameterSize: summary.parameterSize,
        canActivateDirectly: true,
      },
    });
  });

  app.post('/api/local-models/activate', async (req, res) => {
    const userScope = requireAuthScope(req, res);
    if (!userScope) return;

    if (!isVaultLocalAccess(req)) {
      res.status(403).json({
        ok: false,
        error: 'La activación de modelos locales solo está disponible en tu PC.',
      });
      return;
    }

    const body = (req.body || {}) as Partial<LocalModelActivationRequest>;
    const validSources = new Set([
      'gguf',
      'ollama-disk',
      'ollama-live',
      'lmstudio-live',
      'llama-server-live',
      'koboldcpp-live',
    ]);
    if (typeof body.source !== 'string' || !validSources.has(body.source)) {
      res.status(400).json({ ok: false, error: 'Origen de modelo local inválido.' });
      return;
    }

    try {
      const activation = await activateLocalModel({
        source: body.source as LocalModelActivationRequest['source'],
        filePath: typeof body.filePath === 'string' ? body.filePath : undefined,
        modelName: typeof body.modelName === 'string' ? body.modelName : undefined,
        liveBaseUrl: typeof body.liveBaseUrl === 'string' ? body.liveBaseUrl : undefined,
        preferredRunner:
          body.preferredRunner === 'llama-server' || body.preferredRunner === 'ollama'
            ? body.preferredRunner
            : 'auto',
      });
      res.status(activation.ok ? 200 : 400).json(activation);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'No se pudo activar el modelo local.',
      });
    }
  });

  app.post('/api/local-models/stop', (req, res) => {
    const userScope = requireAuthScope(req, res);
    if (!userScope) return;

    if (!isVaultLocalAccess(req)) {
      res.status(403).json({ ok: false, error: 'Acción permitida solo en ejecución local.' });
      return;
    }

    res.json(stopManagedLlamaServer());
  });

  // ============================================================================
  // Direct Multi-Environment Google Sign-In (Zero Firestore / Cloud Dependency)
  // ============================================================================
  interface GoogleAuthVerifiedUser {
    id: string;
    name: string;
    email: string;
    photoURL?: string;
    provider: 'google-direct';
  }

  interface PendingGoogleAuthFlow {
    state: string;
    codeVerifier: string;
    redirectUri: string;
    clientId: string;
    clientSecret: string;
    createdAt: number;
    expiresAt: number;
    status: 'pending' | 'success' | 'error';
    user?: GoogleAuthVerifiedUser;
    error?: string;
  }

  const pendingGoogleAuthFlows = new Map<string, PendingGoogleAuthFlow>();

  function getBundledGoogleOAuthClientId(): string {
    const candidates = [
      path.resolve(__dirname, 'firebase-applet-config.json'),
      path.resolve(process.cwd(), 'firebase-applet-config.json'),
    ];
    for (const filePath of candidates) {
      try {
        if (fs.existsSync(filePath)) {
          const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as {
            oAuthClientId?: string;
          };
          if (typeof parsed.oAuthClientId === 'string' && parsed.oAuthClientId.trim()) {
            return parsed.oAuthClientId.trim();
          }
        }
      } catch {
        // ignore malformed config
      }
    }
    return '';
  }

  function resolveGoogleOAuthConfig(req: express.Request, appOrigin?: string): {
    clientId: string;
    clientSecret: string;
    redirectUri: string;
    isDesktopApp: boolean;
  } {
    const clientId =
      resolveUserSecretValue('GOOGLE_CLIENT_ID') ||
      (process.env.GOOGLE_CLIENT_ID || '').trim() ||
      getBundledGoogleOAuthClientId();
    const clientSecret =
      resolveUserSecretValue('GOOGLE_CLIENT_SECRET') ||
      (process.env.GOOGLE_CLIENT_SECRET || '').trim();
    const isDesktopApp = process.env.PIAGENT_DESKTOP_APP === '1';

    let redirectOrigin = '';
    const envAppUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
    if (!isDesktopApp && envAppUrl && !isRequestLocal(req)) {
      redirectOrigin = envAppUrl;
    } else if (appOrigin) {
      try {
        const u = new URL(appOrigin.trim());
        if (u.protocol === 'http:' || u.protocol === 'https:') {
          redirectOrigin = u.origin;
        }
      } catch {
        // ignore invalid origin
      }
    }
    if (!redirectOrigin) {
      if (isDesktopApp) {
        redirectOrigin = `http://localhost:${PORT}`;
      } else if (envAppUrl) {
        redirectOrigin = envAppUrl;
      } else {
        const proto =
          (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim() ||
          req.protocol ||
          'http';
        const host =
          (req.headers['x-forwarded-host'] as string | undefined)?.split(',')[0]?.trim() ||
          req.get('host') ||
          `localhost:${PORT}`;
        redirectOrigin = `${proto}://${host}`;
      }
    }

    return {
      clientId,
      clientSecret,
      redirectUri: `${redirectOrigin}/api/auth/google/callback`,
      isDesktopApp,
    };
  }

  function pruneExpiredGoogleAuthFlows() {
    const now = Date.now();
    for (const [k, v] of pendingGoogleAuthFlows.entries()) {
      if (v.expiresAt < now) {
        pendingGoogleAuthFlows.delete(k);
      }
    }
  }

  async function verifyGoogleTokenWithGoogleServers(params: {
    idToken?: string;
    accessToken?: string;
    expectedClientIds: string[];
  }): Promise<GoogleAuthVerifiedUser> {
    let sub = '';
    let email = '';
    let emailVerified = false;
    let name = '';
    let picture = '';

    if (params.idToken) {
      const infoRes = await fetch(
        `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(params.idToken)}`,
      );
      if (!infoRes.ok) {
        throw new Error('Token de Google inválido o expirado.');
      }
      const info = (await infoRes.json()) as {
        aud?: string;
        sub?: string;
        email?: string;
        email_verified?: string | boolean;
        name?: string;
        picture?: string;
      };
      if (
        params.expectedClientIds.length > 0 &&
        info.aud &&
        !params.expectedClientIds.includes(info.aud)
      ) {
        throw new Error('El token de Google no corresponde al Client ID configurado.');
      }
      sub = (info.sub || '').trim();
      email = (info.email || '').trim().toLowerCase();
      emailVerified = info.email_verified === true || info.email_verified === 'true';
      name = (info.name || '').trim();
      picture = (info.picture || '').trim();
    } else if (params.accessToken) {
      const tokenCheckRes = await fetch(
        `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(params.accessToken)}`,
      );
      if (tokenCheckRes.ok) {
        const tc = (await tokenCheckRes.json()) as { aud?: string };
        if (
          params.expectedClientIds.length > 0 &&
          tc.aud &&
          !params.expectedClientIds.includes(tc.aud)
        ) {
          throw new Error('El access_token de Google no corresponde a esta aplicación.');
        }
      }
      const uiRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: { Authorization: `Bearer ${params.accessToken}` },
      });
      if (!uiRes.ok) {
        throw new Error('No se pudo verificar el perfil de Google.');
      }
      const ui = (await uiRes.json()) as {
        sub?: string;
        email?: string;
        email_verified?: boolean;
        name?: string;
        picture?: string;
      };
      sub = (ui.sub || '').trim();
      email = (ui.email || '').trim().toLowerCase();
      emailVerified = ui.email_verified !== false;
      name = (ui.name || '').trim();
      picture = (ui.picture || '').trim();
    } else {
      throw new Error('Falta idToken o accessToken para verificar con Google.');
    }

    if (!sub || !email || !emailVerified) {
      throw new Error('La cuenta de Google no tiene un correo verificado.');
    }

    return {
      id: `google_${sub}`,
      name: name || email.split('@')[0],
      email,
      ...(picture ? { photoURL: picture } : {}),
      provider: 'google-direct',
    };
  }

  app.get('/api/auth/google/status', (req, res) => {
    const appOrigin = typeof req.query.origin === 'string' ? req.query.origin : undefined;
    const cfg = resolveGoogleOAuthConfig(req, appOrigin);
    res.json({
      ok: true,
      configured: Boolean(cfg.clientId),
      clientId: cfg.clientId,
      hasClientSecret: Boolean(cfg.clientSecret),
      redirectUri: cfg.redirectUri,
      isDesktopApp: cfg.isDesktopApp,
    });
  });

  app.post('/api/auth/google/start', (req, res) => {
    pruneExpiredGoogleAuthFlows();
    const body = (req.body || {}) as { appOrigin?: string; preferTokenFlow?: boolean };
    const cfg = resolveGoogleOAuthConfig(req, body.appOrigin);
    if (!cfg.clientId) {
      res.status(400).json({
        ok: false,
        error: 'Falta GOOGLE_CLIENT_ID en .env o en Configuración → Llaves y Bóveda.',
      });
      return;
    }

    const state = crypto.randomBytes(24).toString('base64url');
    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto
      .createHash('sha256')
      .update(codeVerifier)
      .digest('base64url');

    const useCodeFlow = Boolean(cfg.clientSecret) && !body.preferTokenFlow;

    pendingGoogleAuthFlows.set(state, {
      state,
      codeVerifier,
      redirectUri: cfg.redirectUri,
      clientId: cfg.clientId,
      clientSecret: cfg.clientSecret,
      createdAt: Date.now(),
      expiresAt: Date.now() + 10 * 60 * 1000,
      status: 'pending',
    });

    const params = new URLSearchParams({
      client_id: cfg.clientId,
      redirect_uri: cfg.redirectUri,
      response_type: useCodeFlow ? 'code' : 'token',
      scope: 'openid email profile',
      state,
      prompt: 'select_account',
      include_granted_scopes: 'true',
    });
    if (useCodeFlow) {
      params.set('code_challenge', codeChallenge);
      params.set('code_challenge_method', 'S256');
      params.set('access_type', 'offline');
    }

    res.json({
      ok: true,
      authUrl: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
      state,
      redirectUri: cfg.redirectUri,
      flowMode: useCodeFlow ? 'code' : 'token',
      clientId: cfg.clientId,
      hasClientSecret: Boolean(cfg.clientSecret),
      isDesktopApp: cfg.isDesktopApp,
    });
  });

  app.post('/api/auth/google/verify-token', async (req, res) => {
    try {
      const body = (req.body || {}) as {
        idToken?: string;
        accessToken?: string;
        state?: string;
      };
      const cfg = resolveGoogleOAuthConfig(req);
      const bundledId = getBundledGoogleOAuthClientId();
      const expectedIds = Array.from(new Set([cfg.clientId, bundledId].filter(Boolean)));

      const user = await verifyGoogleTokenWithGoogleServers({
        idToken: typeof body.idToken === 'string' ? body.idToken.trim() : undefined,
        accessToken: typeof body.accessToken === 'string' ? body.accessToken.trim() : undefined,
        expectedClientIds: expectedIds,
      });

      if (typeof body.state === 'string' && body.state.trim()) {
        const flow = pendingGoogleAuthFlows.get(body.state.trim());
        if (flow && flow.expiresAt >= Date.now()) {
          flow.status = 'success';
          flow.user = user;
        }
      }

      res.json({ ok: true, user });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'No se pudo verificar la sesión de Google.',
      });
    }
  });

  app.get('/api/auth/google/poll', (req, res) => {
    pruneExpiredGoogleAuthFlows();
    const state = typeof req.query.state === 'string' ? req.query.state.trim() : '';
    if (!state) {
      res.status(400).json({ ok: false, error: 'Falta parámetro state.' });
      return;
    }
    const flow = pendingGoogleAuthFlows.get(state);
    if (!flow) {
      res.json({ ok: false, status: 'expired', error: 'La sesión OAuth expiró o no existe.' });
      return;
    }
    if (flow.status === 'pending') {
      res.json({ ok: true, status: 'pending' });
      return;
    }
    pendingGoogleAuthFlows.delete(state);
    if (flow.status === 'error') {
      res.json({ ok: false, status: 'error', error: flow.error || 'Error en Google OAuth.' });
      return;
    }
    res.json({ ok: true, status: 'success', user: flow.user });
  });

  app.get(['/api/auth/google/callback', '/api/auth/google/callback/'], async (req, res) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const oauthErr = typeof req.query.error === 'string' ? req.query.error : '';
    const oauthErrDesc =
      typeof req.query.error_description === 'string' ? req.query.error_description : '';

    const renderCallbackHtml = (payload: {
      ok: boolean;
      state?: string;
      user?: GoogleAuthVerifiedUser;
      error?: string;
      needsHashExtraction?: boolean;
    }) => {
      const serialized = JSON.stringify({
        type: 'PI_GOOGLE_OAUTH_RESULT',
        ok: payload.ok,
        state: payload.state || state,
        user: payload.user,
        error: payload.error,
      }).replace(/</g, '\\u003c');

      const heading = payload.needsHashExtraction
        ? 'Completando acceso con Google...'
        : payload.ok
          ? `Sesión verificada: ${escapeHtmlText(payload.user?.name || payload.user?.email || 'Google')}`
          : 'No se pudo completar el acceso con Google';
      const sub = payload.needsHashExtraction
        ? 'Validando credenciales seguras con el servidor local de PiAgent...'
        : payload.ok
          ? 'Ya puedes regresar a la ventana principal de PiAgent.'
          : escapeHtmlText(payload.error || 'Error de autenticación.');

      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(`<!doctype html>
<html lang="es">
  <head><meta charset="utf-8" /><title>Google Login · PiAgent</title></head>
  <body style="font-family:system-ui,-apple-system,sans-serif;padding:28px;background:#0b1220;color:#e2e8f0;display:flex;align-items:center;justify-content:center;min-height:85vh;margin:0;">
    <div style="max-width:440px;background:#111c33;border:1px solid #22d3ee55;border-radius:16px;padding:24px;box-shadow:0 12px 32px rgba(0,0,0,0.4);">
      <h2 id="title" style="margin:0 0 8px 0;font-size:18px;color:#38bdf8;">${heading}</h2>
      <p id="desc" style="margin:0;font-size:13px;line-height:1.5;color:#cbd5e1;">${sub}</p>
    </div>
    <script>
      (function() {
        var initialMsg = ${serialized};
        var needsHash = ${payload.needsHashExtraction ? 'true' : 'false'};
        function finish(msg) {
          try {
            if (window.opener && typeof window.opener.postMessage === 'function') {
              window.opener.postMessage(msg, window.location.origin);
            }
          } catch (e) {}
          if (msg.ok) {
            setTimeout(function() { try { window.close(); } catch (e) {} }, 900);
          }
        }
        if (!needsHash) {
          finish(initialMsg);
          return;
        }
        var hash = (window.location.hash || '').replace(/^#/, '');
        var hp = new URLSearchParams(hash);
        var accessToken = hp.get('access_token') || '';
        var hashState = hp.get('state') || initialMsg.state || '';
        var hashErr = hp.get('error') || '';
        if (hashErr) {
          document.getElementById('title').textContent = 'Acceso cancelado';
          document.getElementById('desc').textContent = hashErr;
          finish({ type: 'PI_GOOGLE_OAUTH_RESULT', ok: false, state: hashState, error: hashErr });
          return;
        }
        if (!accessToken) {
          document.getElementById('title').textContent = 'Sesión incompleta';
          document.getElementById('desc').textContent = 'Google no devolvió token ni código de autorización.';
          finish({ type: 'PI_GOOGLE_OAUTH_RESULT', ok: false, state: hashState, error: 'Google no devolvió token de acceso.' });
          return;
        }
        fetch('/api/auth/google/verify-token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ accessToken: accessToken, state: hashState })
        })
          .then(function(r) { return r.json(); })
          .then(function(data) {
            if (data && data.ok && data.user) {
              document.getElementById('title').textContent = 'Sesión verificada: ' + (data.user.name || data.user.email);
              document.getElementById('desc').textContent = 'Listo. Puedes cerrar esta pestaña y volver a PiAgent.';
              finish({ type: 'PI_GOOGLE_OAUTH_RESULT', ok: true, state: hashState, user: data.user });
            } else {
              var errText = (data && data.error) || 'No se pudo verificar el token con Google.';
              document.getElementById('title').textContent = 'Error verificando Google';
              document.getElementById('desc').textContent = errText;
              finish({ type: 'PI_GOOGLE_OAUTH_RESULT', ok: false, state: hashState, error: errText });
            }
          })
          .catch(function() {
            document.getElementById('title').textContent = 'Error de conexión';
            document.getElementById('desc').textContent = 'No se pudo contactar el servidor local de PiAgent.';
            finish({ type: 'PI_GOOGLE_OAUTH_RESULT', ok: false, state: hashState, error: 'Error verificando sesión de Google.' });
          });
      })();
    </script>
  </body>
</html>`);
    };

    if (oauthErr) {
      const errMsg = oauthErrDesc ? `${oauthErr}: ${oauthErrDesc}` : oauthErr;
      if (state && pendingGoogleAuthFlows.has(state)) {
        const flow = pendingGoogleAuthFlows.get(state)!;
        flow.status = 'error';
        flow.error = errMsg;
      }
      renderCallbackHtml({ ok: false, error: errMsg });
      return;
    }

    if (!code) {
      renderCallbackHtml({ ok: false, needsHashExtraction: true });
      return;
    }

    const flow = state ? pendingGoogleAuthFlows.get(state) : undefined;
    if (!flow || flow.expiresAt < Date.now()) {
      renderCallbackHtml({
        ok: false,
        error: 'Sesión OAuth expirada o inválida. Intenta iniciar sesión nuevamente.',
      });
      return;
    }

    try {
      const form = new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        client_id: flow.clientId,
        client_secret: flow.clientSecret,
        redirect_uri: flow.redirectUri,
        code_verifier: flow.codeVerifier,
      });

      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      });
      if (!tokenRes.ok) {
        const errBody = await tokenRes.text().catch(() => '');
        throw new Error(
          `Google rechazó el intercambio de código (${tokenRes.status}). ${errBody.slice(0, 160)}`,
        );
      }

      const tokenJson = (await tokenRes.json()) as {
        id_token?: string;
        access_token?: string;
      };
      const user = await verifyGoogleTokenWithGoogleServers({
        idToken: tokenJson.id_token,
        accessToken: tokenJson.access_token,
        expectedClientIds: [flow.clientId],
      });

      flow.status = 'success';
      flow.user = user;
      renderCallbackHtml({ ok: true, state, user });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Error completando Google OAuth.';
      flow.status = 'error';
      flow.error = msg;
      renderCallbackHtml({ ok: false, state, error: msg });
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
    const distCandidates = [
      process.env.PIAGENT_DIST_DIR,
      path.resolve(__dirname, 'dist'),
      path.resolve(__dirname, '../dist'),
    ].filter((p): p is string => Boolean(p));
    const distDir = distCandidates.find((p) =>
      fs.existsSync(path.join(p, 'index.html')),
    );
    if (distDir) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const LISTEN_HOST = (process.env.PIAGENT_HOST || '0.0.0.0').trim() || '0.0.0.0';
  app.listen(PORT, LISTEN_HOST, () => {
    console.log(`Agent server listening on http://${LISTEN_HOST}:${PORT}`);
  });
}

process.on('SIGINT', () => {
  stopManagedLlamaServer();
  process.exit(0);
});
process.on('SIGTERM', () => {
  stopManagedLlamaServer();
  process.exit(0);
});
process.on('exit', () => {
  stopManagedLlamaServer();
});

startServer();

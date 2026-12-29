import JSZip from 'jszip';
import { PIAGENT_VERSION } from './appVersion';
import { buildConversationMarkdown } from './markdownExport';
import {
  extractProjectDeliverablesFromMarkdown,
  getCachedZipBuffer,
} from './zipProjectEngine';
import type { AgentRole, ChatAttachment, ConversationSession } from '../types/pi';

export interface SessionZipExportResult {
  filename: string;
  fileCount: number;
  attachmentCount: number;
  deliverableCount: number;
  compressedBytes: number;
}

const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/ogg': 'ogg',
  'audio/webm': 'webm',
  'application/pdf': 'pdf',
  'application/zip': 'zip',
  'application/x-zip-compressed': 'zip',
  'application/json': 'json',
  'text/csv': 'csv',
  'text/plain': 'txt',
  'text/markdown': 'md',
  'text/html': 'html',
};

const WINDOWS_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

function slugifyFilenamePart(value: string, fallback = 'sesion'): string {
  const cleaned = (value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || fallback;
}

function sanitizeFlatFileName(rawName: string, mimeType: string, fallbackBase: string): string {
  const withoutControls = Array.from(rawName || '')
    .map((ch) => (ch.charCodeAt(0) < 32 ? '_' : ch))
    .join('');
  const baseName = withoutControls.split(/[\\/]+/).pop() || '';
  let cleaned = baseName
    .replace(/[<>:"/\\|?*]+/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^\.+/, '')
    .trim();

  if (!cleaned) {
    cleaned = fallbackBase;
  }

  if (WINDOWS_RESERVED_RE.test(cleaned)) {
    cleaned = `archivo_${cleaned}`;
  }

  if (!/\.[a-z0-9]{1,10}$/i.test(cleaned)) {
    const ext = MIME_TO_EXT[(mimeType || '').toLowerCase()];
    if (ext) cleaned = `${cleaned}.${ext}`;
  }

  if (cleaned.length > 110) {
    const dotIdx = cleaned.lastIndexOf('.');
    if (dotIdx > 0 && cleaned.length - dotIdx <= 12) {
      const ext = cleaned.slice(dotIdx);
      cleaned = `${cleaned.slice(0, 110 - ext.length)}${ext}`;
    } else {
      cleaned = cleaned.slice(0, 110);
    }
  }

  return cleaned;
}

function sanitizeRelativeZipPath(rawPath: string): string | null {
  const normalized = (rawPath || '').replace(/\\/g, '/').trim();
  if (!normalized || normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    return null;
  }
  const safeSegments = normalized
    .split('/')
    .map((seg) =>
      Array.from(seg)
        .map((ch) => (ch.charCodeAt(0) < 32 ? '_' : ch))
        .join('')
        .replace(/[<>:"/\\|?*]+/g, '_')
        .trim(),
    )
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .map((seg) => (WINDOWS_RESERVED_RE.test(seg) ? `_${seg}` : seg));

  if (safeSegments.length === 0) return null;
  return safeSegments.join('/');
}

function dedupeZipPath(path: string, used: Set<string>): string {
  const lower = path.toLowerCase();
  if (!used.has(lower)) {
    used.add(lower);
    return path;
  }

  const slashIdx = path.lastIndexOf('/');
  const dir = slashIdx >= 0 ? path.slice(0, slashIdx + 1) : '';
  const name = slashIdx >= 0 ? path.slice(slashIdx + 1) : path;
  const dotIdx = name.lastIndexOf('.');
  const stem = dotIdx > 0 ? name.slice(0, dotIdx) : name;
  const ext = dotIdx > 0 ? name.slice(dotIdx) : '';

  let counter = 2;
  while (counter < 9999) {
    const candidate = `${dir}${stem}_${counter}${ext}`;
    if (!used.has(candidate.toLowerCase())) {
      used.add(candidate.toLowerCase());
      return candidate;
    }
    counter += 1;
  }
  const fallback = `${dir}${stem}_${Date.now()}${ext}`;
  used.add(fallback.toLowerCase());
  return fallback;
}

function decodeBase64ToBytes(raw: string): Uint8Array | null {
  try {
    const commaIdx = raw.indexOf(',');
    const payload = (raw.startsWith('data:') && commaIdx >= 0 ? raw.slice(commaIdx + 1) : raw).replace(/\s+/g, '');
    if (!payload) return null;
    const binary = atob(payload);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function tryFetchUrlBytes(url?: string): Promise<Uint8Array | null> {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('data:')) {
    if (trimmed.includes(';base64,')) {
      return decodeBase64ToBytes(trimmed);
    }
    const commaIdx = trimmed.indexOf(',');
    if (commaIdx >= 0) {
      try {
        return new TextEncoder().encode(decodeURIComponent(trimmed.slice(commaIdx + 1)));
      } catch {
        return null;
      }
    }
    return null;
  }

  const isAllowedUrl =
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://');
  if (!isAllowedUrl) return null;

  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 6000);
    const res = await fetch(trimmed, { signal: controller.signal });
    window.clearTimeout(timer);
    if (!res.ok) return null;
    const buffer = await res.arrayBuffer();
    if (buffer.byteLength === 0) return null;
    return new Uint8Array(buffer);
  } catch {
    return null;
  }
}

async function resolveAttachmentPayload(
  att: ChatAttachment,
): Promise<{ data: Uint8Array | string; binary: boolean } | null> {
  const cachedZip = getCachedZipBuffer(att.id);
  if (cachedZip && cachedZip.byteLength > 0) {
    return { data: new Uint8Array(cachedZip), binary: true };
  }

  if (att.base64Data) {
    const decoded = decodeBase64ToBytes(att.base64Data);
    if (decoded && decoded.byteLength > 0) {
      return { data: decoded, binary: true };
    }
  }

  if (att.previewDataUrl) {
    const bytes = await tryFetchUrlBytes(att.previewDataUrl);
    if (bytes && bytes.byteLength > 0) {
      return { data: bytes, binary: true };
    }
  }

  if (att.previewObjectUrl) {
    const bytes = await tryFetchUrlBytes(att.previewObjectUrl);
    if (bytes && bytes.byteLength > 0) {
      return { data: bytes, binary: true };
    }
  }

  if (typeof att.textContent === 'string' && att.textContent.length > 0) {
    return { data: att.textContent, binary: false };
  }

  return null;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function downloadSessionArchiveZip(params: {
  session: ConversationSession;
  allRoles: AgentRole[];
  activeRole: AgentRole;
}): Promise<SessionZipExportResult> {
  const { session, allRoles, activeRole } = params;
  const zip = new JSZip();

  const usedAttachmentPaths = new Set<string>();
  const usedDeliverablePaths = new Set<string>();
  const attachmentFolder = zip.folder('adjuntos');
  const deliverablesFolder = zip.folder('archivos_generados');

  const attachmentIndex: Array<{
    messageId: string;
    attachmentId: string;
    originalName: string;
    archivePath: string | null;
    kind: string;
    mimeType: string;
    sizeBytes: number;
    note?: string;
  }> = [];

  let attachmentCount = 0;
  let deliverableCount = 0;

  const sanitizedMessages = [];

  for (let msgIdx = 0; msgIdx < session.messages.length; msgIdx += 1) {
    const msg = session.messages[msgIdx];
    const sanitizedAttachments = [];

    if (Array.isArray(msg.attachments) && msg.attachments.length > 0) {
      for (let attIdx = 0; attIdx < msg.attachments.length; attIdx += 1) {
        const att = msg.attachments[attIdx];
        const fallbackBase = `adjunto_${msgIdx + 1}_${attIdx + 1}`;
        const safeBaseName = sanitizeFlatFileName(att.name, att.mimeType, fallbackBase);
        const payload = await resolveAttachmentPayload(att);

        if (payload && attachmentFolder) {
          let entryFileName = safeBaseName;
          if (!payload.binary && (att.kind === 'zip' || att.kind === 'pdf' || att.kind === 'image' || att.kind === 'video')) {
            entryFileName = `${safeBaseName}.contenido.txt`;
          }
          const uniqueRel = dedupeZipPath(entryFileName, usedAttachmentPaths);
          attachmentFolder.file(uniqueRel, payload.data, { binary: payload.binary });
          const archivePath = `adjuntos/${uniqueRel}`;
          attachmentCount += 1;

          attachmentIndex.push({
            messageId: msg.id,
            attachmentId: att.id,
            originalName: att.name,
            archivePath,
            kind: att.kind,
            mimeType: att.mimeType,
            sizeBytes: att.sizeBytes,
            note: !payload.binary && (att.kind === 'zip' || att.kind === 'pdf')
              ? 'Guardado como texto extraído (binario original no disponible en caché)'
              : undefined,
          });

          // Omit duplicated heavy base64 strings from JSON when file is stored inside adjuntos/
          sanitizedAttachments.push({
            id: att.id,
            name: att.name,
            mimeType: att.mimeType,
            sizeBytes: att.sizeBytes,
            kind: att.kind,
            previewMeta: att.previewMeta,
            zipSummary: att.zipSummary,
            archivePath,
          });
        } else {
          attachmentIndex.push({
            messageId: msg.id,
            attachmentId: att.id,
            originalName: att.name,
            archivePath: null,
            kind: att.kind,
            mimeType: att.mimeType,
            sizeBytes: att.sizeBytes,
            note: 'No disponible localmente (solo metadatos)',
          });

          sanitizedAttachments.push({
            id: att.id,
            name: att.name,
            mimeType: att.mimeType,
            sizeBytes: att.sizeBytes,
            kind: att.kind,
            previewMeta: att.previewMeta,
            zipSummary: att.zipSummary,
            archivePath: null,
          });
        }
      }
    }

    sanitizedMessages.push({
      id: msg.id,
      role: msg.role,
      roleId: msg.roleId,
      roleTitle: msg.roleTitle,
      content: msg.content,
      timestamp: msg.timestamp,
      latencyMs: msg.latencyMs,
      modelUsed: msg.modelUsed,
      memoriesUsed: msg.memoriesUsed,
      inputMode: msg.inputMode,
      sentiment: msg.sentiment,
      attachments: sanitizedAttachments.length > 0 ? sanitizedAttachments : undefined,
    });

    if (msg.role === 'assistant' && deliverablesFolder && msg.content?.includes('```')) {
      const extracted = extractProjectDeliverablesFromMarkdown(msg.content);
      for (const file of extracted) {
        const safeRel = sanitizeRelativeZipPath(file.path);
        if (!safeRel || !file.content.trim()) continue;
        const uniquePath = dedupeZipPath(safeRel, usedDeliverablePaths);
        deliverablesFolder.file(uniquePath, file.content);
        deliverableCount += 1;
      }
    }
  }

  const markdown = buildConversationMarkdown(session, allRoles, activeRole);
  zip.file('sesion.md', markdown);

  const exportPayload = {
    schemaVersion: 1,
    piagentVersion: PIAGENT_VERSION,
    exportedAt: new Date().toISOString(),
    session: {
      id: session.id,
      title: session.title,
      roleId: session.roleId,
      roleTitle: session.roleTitle,
      roleIds: session.roleIds,
      groupChatEnabled: session.groupChatEnabled,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      messageCount: session.messages.length,
      messages: sanitizedMessages,
    },
    activeRole: {
      id: activeRole.id,
      title: activeRole.title,
      domain: activeRole.domain,
      tone: activeRole.tone,
    },
    attachmentsIndex: attachmentIndex,
    stats: {
      messages: session.messages.length,
      attachmentsExported: attachmentCount,
      deliverablesExtracted: deliverableCount,
    },
  };
  zip.file('sesion.json', JSON.stringify(exportPayload, null, 2));

  const readmeLines = [
    `PiAgent ${PIAGENT_VERSION} — Archivo de Sesión Exportado`,
    '====================================================',
    `Sesión: ${session.title || 'Conversación sin título'}`,
    `ID: ${session.id}`,
    `Rol principal: ${activeRole.title}`,
    `Fecha de exportación: ${new Date().toLocaleString('es-ES')}`,
    '',
    'Contenido del paquete:',
    '- sesion.md           : Transcripción completa legible en Markdown.',
    '- sesion.json         : Datos estructurados de la sesión e índice de adjuntos.',
    `- adjuntos/           : ${attachmentCount} archivo(s) adjunto(s) exportado(s).`,
    `- archivos_generados/ : ${deliverableCount} archivo(s) de código/entregables extraídos del chat.`,
    '- LEEME.txt           : Este resumen.',
  ];
  if (attachmentIndex.some((a) => a.archivePath === null)) {
    readmeLines.push('');
    readmeLines.push(
      'Nota: Algunos adjuntos antiguos no conservan su binario en la caché local y se registran solo en sesion.json.',
    );
  }
  zip.file('LEEME.txt', `${readmeLines.join('\n')}\n`);

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
  });

  const slug = slugifyFilenamePart(session.title || 'conversacion');
  const datePart = new Date().toISOString().slice(0, 10);
  const filename = `piagent-sesion-${slug}-${datePart}.zip`;

  triggerBlobDownload(blob, filename);

  return {
    filename,
    fileCount: 3 + attachmentCount + deliverableCount,
    attachmentCount,
    deliverableCount,
    compressedBytes: blob.size,
  };
}

import { apiFetch } from './activeUserSession';
import { MAX_ZIP_FILE_SIZE_BYTES, parseProjectZipFile } from './zipProjectEngine';
import type { AttachmentKind, ChatAttachment } from '../types/pi';

export const MAX_ATTACHMENTS_PER_MESSAGE = 5;
export const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB per regular non-PDF file
/** PDFs above this size stream directly to the server as binary (no base64 RAM bloat or size limit). */
const INLINE_PDF_THRESHOLD_BYTES = 8 * 1024 * 1024;
const MAX_TEXT_CHARS = 120_000;

const IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);

const TEXT_EXTENSIONS = new Set([
  'txt',
  'text',
  'md',
  'markdown',
  'log',
  'json',
  'xml',
  'yaml',
  'yml',
  'ini',
  'conf',
]);

const CSV_EXTENSIONS = new Set(['csv', 'tsv']);

function getExtension(filename: string): string {
  const idx = filename.lastIndexOf('.');
  return idx >= 0 ? filename.slice(idx + 1).toLowerCase() : '';
}

export function classifyAttachmentFile(file: File): {
  kind: AttachmentKind;
  mimeType: string;
} | null {
  const ext = getExtension(file.name);
  const rawType = (file.type || '').toLowerCase();

  if (IMAGE_MIME_TYPES.has(rawType) || ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) {
    const normalizedMime =
      rawType === 'image/jpg'
        ? 'image/jpeg'
        : IMAGE_MIME_TYPES.has(rawType)
          ? rawType
          : ext === 'png'
            ? 'image/png'
            : ext === 'webp'
              ? 'image/webp'
              : ext === 'gif'
                ? 'image/gif'
                : 'image/jpeg';
    return { kind: 'image', mimeType: normalizedMime };
  }

  if (rawType === 'application/pdf' || ext === 'pdf') {
    return { kind: 'pdf', mimeType: 'application/pdf' };
  }

  if (
    ext === 'zip' ||
    rawType === 'application/zip' ||
    rawType === 'application/x-zip-compressed' ||
    rawType === 'application/x-zip' ||
    rawType === 'multipart/x-zip'
  ) {
    return { kind: 'zip', mimeType: 'application/zip' };
  }

  if (
    rawType === 'text/csv' ||
    rawType === 'application/csv' ||
    rawType === 'text/tab-separated-values' ||
    CSV_EXTENSIONS.has(ext)
  ) {
    return {
      kind: 'csv',
      mimeType: ext === 'tsv' ? 'text/tab-separated-values' : 'text/csv',
    };
  }

  if (
    rawType.startsWith('text/') ||
    rawType === 'application/json' ||
    rawType === 'application/xml' ||
    TEXT_EXTENSIONS.has(ext)
  ) {
    return {
      kind: 'text',
      mimeType: rawType || 'text/plain',
    };
  }

  return null;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function parseCsvRows(
  rawText: string,
  maxRows = 120,
): { delimiter: string; headers: string[]; rows: string[][]; totalRows: number } {
  const lines = rawText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .filter((l) => l.trim().length > 0);

  if (lines.length === 0) {
    return { delimiter: ',', headers: [], rows: [], totalRows: 0 };
  }

  const sample = lines[0];
  const commaCount = (sample.match(/,/g) || []).length;
  const semiCount = (sample.match(/;/g) || []).length;
  const tabCount = (sample.match(/\t/g) || []).length;
  const delimiter =
    tabCount > commaCount && tabCount > semiCount
      ? '\t'
      : semiCount > commaCount
        ? ';'
        : ',';

  const parseLine = (line: string): string[] => {
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delimiter && !inQuotes) {
        cells.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    return cells;
  };

  const parsedAll = lines.slice(0, maxRows + 1).map(parseLine);
  return {
    delimiter,
    headers: parsedAll[0] || [],
    rows: parsedAll.slice(1),
    totalRows: Math.max(0, lines.length - 1),
  };
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error('No se pudo leer el archivo.'));
    reader.readAsDataURL(file);
  });
}

function createImageThumbnailDataUrl(file: File, maxDim = 640): Promise<string | undefined> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(url);
          resolve(undefined);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
        URL.revokeObjectURL(url);
        resolve(dataUrl);
      } catch {
        URL.revokeObjectURL(url);
        resolve(undefined);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(undefined);
    };
    img.src = url;
  });
}

export async function parseAttachmentFile(file: File): Promise<ChatAttachment> {
  const classified = classifyAttachmentFile(file);
  if (!classified) {
    throw new Error(
      `Formato no compatible (${file.name}). Usa imágenes (PNG/JPG/WEBP/GIF), PDF, TXT/texto, CSV o proyectos .ZIP.`,
    );
  }
  if (classified.kind !== 'pdf') {
    const sizeLimit =
      classified.kind === 'zip' ? MAX_ZIP_FILE_SIZE_BYTES : MAX_FILE_SIZE_BYTES;
    if (file.size > sizeLimit) {
      throw new Error(
        `El archivo "${file.name}" supera el límite de ${formatFileSize(sizeLimit)}.`,
      );
    }
  }

  const id = `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  if (classified.kind === 'zip') {
    const parsedZip = await parseProjectZipFile(file, id);
    return {
      id,
      name: file.name,
      mimeType: 'application/zip',
      sizeBytes: file.size,
      kind: 'zip',
      textContent: parsedZip.textContent,
      previewMeta: parsedZip.previewMeta,
      zipSummary: parsedZip.zipSummary,
    };
  }

  if (classified.kind === 'image') {
    const [base64Data, previewDataUrl] = await Promise.all([
      readFileAsBase64(file),
      createImageThumbnailDataUrl(file),
    ]);
    return {
      id,
      name: file.name,
      mimeType: classified.mimeType,
      sizeBytes: file.size,
      kind: 'image',
      base64Data,
      previewDataUrl: previewDataUrl || `data:${classified.mimeType};base64,${base64Data}`,
      previewMeta: formatFileSize(file.size),
    };
  }

  if (classified.kind === 'pdf') {
    if (file.size > INLINE_PDF_THRESHOLD_BYTES) {
      const previewObjectUrl = URL.createObjectURL(file);
      const res = await apiFetch('/api/files/upload-pdf', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/pdf',
          'X-File-Name': encodeURIComponent(file.name),
        },
        body: file,
      });

      if (!res.ok) {
        URL.revokeObjectURL(previewObjectUrl);
        let detail = `Error HTTP ${res.status} al subir el PDF.`;
        try {
          const errJson = (await res.json()) as { error?: string };
          if (errJson.error) detail = errJson.error;
        } catch {
          // keep default message
        }
        throw new Error(detail);
      }

      const data = (await res.json()) as {
        ok?: boolean;
        fileId?: string;
        extractedText?: string;
      };
      if (!data.fileId) {
        URL.revokeObjectURL(previewObjectUrl);
        throw new Error('El servidor no devolvió un identificador para el PDF.');
      }

      return {
        id,
        name: file.name,
        mimeType: 'application/pdf',
        sizeBytes: file.size,
        kind: 'pdf',
        serverFileId: data.fileId,
        previewObjectUrl,
        ...(data.extractedText ? { textContent: data.extractedText } : {}),
        previewMeta: `PDF · ${formatFileSize(file.size)}`,
      };
    }

    const base64Data = await readFileAsBase64(file);
    return {
      id,
      name: file.name,
      mimeType: 'application/pdf',
      sizeBytes: file.size,
      kind: 'pdf',
      base64Data,
      previewMeta: `PDF · ${formatFileSize(file.size)}`,
    };
  }

  const rawText = await file.text();
  const truncated = rawText.length > MAX_TEXT_CHARS;
  const textContent = truncated
    ? `${rawText.slice(0, MAX_TEXT_CHARS)}\n\n[... contenido truncado a ${MAX_TEXT_CHARS.toLocaleString()} caracteres ...]`
    : rawText;

  if (classified.kind === 'csv') {
    const parsed = parseCsvRows(rawText, 5);
    const colCount = parsed.headers.length;
    return {
      id,
      name: file.name,
      mimeType: classified.mimeType,
      sizeBytes: file.size,
      kind: 'csv',
      textContent,
      previewMeta: `${parsed.totalRows} filas · ${colCount} cols`,
    };
  }

  const lineCount = rawText ? rawText.split(/\r?\n/).length : 0;
  return {
    id,
    name: file.name,
    mimeType: classified.mimeType,
    sizeBytes: file.size,
    kind: 'text',
    textContent,
    previewMeta: `${lineCount} líneas · ${formatFileSize(file.size)}`,
  };
}

/**
 * Strip oversized raw base64 payloads before long-term browser persistence
 * while retaining thumbnails, text/csv content, and metadata.
 */
export function compactAttachmentsForStorage(
  attachments?: ChatAttachment[],
): ChatAttachment[] | undefined {
  if (!attachments || attachments.length === 0) return undefined;
  return attachments.map((att) => {
    const keepBase64 =
      att.base64Data && att.base64Data.length <= 300_000 ? att.base64Data : undefined;
    return {
      ...att,
      base64Data: keepBase64,
      previewObjectUrl: undefined,
      textContent:
        att.textContent && att.textContent.length > 40_000
          ? att.textContent.slice(0, 40_000)
          : att.textContent,
    };
  });
}

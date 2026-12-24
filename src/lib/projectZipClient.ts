import { apiFetch } from './activeUserSession';
import { PIAGENT_VERSION } from './appVersion';

export interface ProjectZipExportResult {
  filename: string;
  fileCount: number;
  rawBytes: number;
  compressedBytes: number;
  savedPct: number;
  excludedCount: number;
}

export function formatZipBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
}

function parseFilenameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const match = /filename="?([^";]+)"?/i.exec(header);
  return match?.[1]?.trim() || null;
}

export async function downloadCurrentProjectZip(options?: {
  includeAttachments?: boolean;
}): Promise<ProjectZipExportResult> {
  const qs = options?.includeAttachments ? '?includeAttachments=1' : '';
  const resp = await apiFetch(`/api/project/export-zip${qs}`, {
    method: 'GET',
    headers: { Accept: 'application/zip' },
  });

  if (!resp.ok) {
    let errMsg = `No se pudo empaquetar el proyecto (HTTP ${resp.status}).`;
    try {
      const payload = (await resp.json()) as { error?: string };
      if (payload?.error) errMsg = payload.error;
    } catch {
      // keep default message
    }
    throw new Error(errMsg);
  }

  const blob = await resp.blob();
  if (blob.size === 0) {
    throw new Error('El paquete ZIP recibido está vacío.');
  }

  const filename =
    resp.headers.get('X-Pi-Zip-Filename') ||
    parseFilenameFromDisposition(resp.headers.get('Content-Disposition')) ||
    `piagent-v${PIAGENT_VERSION}-optimizado.zip`;

  const fileCount = Number(resp.headers.get('X-Pi-Zip-Files') || 0) || 0;
  const rawBytes = Number(resp.headers.get('X-Pi-Zip-Raw-Bytes') || 0) || blob.size;
  const compressedBytes =
    Number(resp.headers.get('X-Pi-Zip-Compressed-Bytes') || 0) || blob.size;
  const savedPct =
    Number(resp.headers.get('X-Pi-Zip-Saved-Pct') || 0) ||
    (rawBytes > 0 ? Math.max(0, Math.round((1 - compressedBytes / rawBytes) * 100)) : 0);
  const excludedCount = Number(resp.headers.get('X-Pi-Zip-Excluded') || 0) || 0;

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);

  return {
    filename,
    fileCount,
    rawBytes,
    compressedBytes,
    savedPct,
    excludedCount,
  };
}

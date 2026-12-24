import fs from 'node:fs';
import path from 'node:path';
import type express from 'express';

const SAFE_VIDEO_FILENAME_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}\.(mp4|webm|mov)$/i;
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB cap for inline ingest

const MIME_BY_EXT: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
};

export function resolveRenderOutputDir(): string {
  const dir = path.resolve(process.cwd(), 'assets', 'render_output');
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    // Non-fatal if read-only filesystem
  }
  return dir;
}

export function resolveSafeRenderFile(rawFilename: unknown): {
  ok: true;
  filename: string;
  fullPath: string;
  mimeType: string;
} | { ok: false; error: string } {
  if (typeof rawFilename !== 'string') {
    return { ok: false, error: 'Nombre de archivo inválido.' };
  }
  const cleaned = path.basename(rawFilename.trim());
  if (!cleaned || !SAFE_VIDEO_FILENAME_REGEX.test(cleaned) || cleaned.includes('..')) {
    return {
      ok: false,
      error: 'Formato de nombre no permitido. Usa solo letras, números, guiones y extensión .mp4, .webm o .mov.',
    };
  }
  const baseDir = resolveRenderOutputDir();
  const resolved = path.resolve(baseDir, cleaned);
  if (!resolved.startsWith(baseDir + path.sep)) {
    return { ok: false, error: 'Ruta fuera del directorio de renderizado.' };
  }
  const ext = path.extname(cleaned).toLowerCase();
  const mimeType = MIME_BY_EXT[ext];
  if (!mimeType) {
    return { ok: false, error: 'Extensión de video no soportada.' };
  }
  return { ok: true, filename: cleaned, fullPath: resolved, mimeType };
}

function listRenderAssets() {
  const baseDir = resolveRenderOutputDir();
  if (!fs.existsSync(baseDir)) return [];
  const items: Array<{
    filename: string;
    sizeBytes: number;
    mimeType: string;
    updatedAtMs: number;
    url: string;
  }> = [];
  for (const name of fs.readdirSync(baseDir)) {
    const check = resolveSafeRenderFile(name);
    if (!check.ok) continue;
    try {
      const stat = fs.statSync(check.fullPath);
      if (!stat.isFile()) continue;
      items.push({
        filename: check.filename,
        sizeBytes: stat.size,
        mimeType: check.mimeType,
        updatedAtMs: Math.round(stat.mtimeMs),
        url: `/api/asset-bridge/video/${encodeURIComponent(check.filename)}`,
      });
    } catch {
      // ignore unreadable entry
    }
  }
  return items.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
}

export function registerAssetBridgeRoutes(
  app: express.Express,
  requireAuthScope: (req: express.Request, res: express.Response) => string | null,
): void {
  // Public status/health for integrated Asset Bridge (no sensitive data)
  app.get('/api/asset-bridge/health', (_req, res) => {
    const dir = resolveRenderOutputDir();
    const assets = listRenderAssets();
    res.json({
      ok: true,
      service: 'PiAgent Asset Bridge',
      renderDirReady: fs.existsSync(dir),
      assetCount: assets.length,
      supportedFormats: ['mp4', 'webm', 'mov'],
      externalFlaskCompatPort: 5000,
    });
  });

  app.get('/api/asset-bridge/assets', (req, res) => {
    const userScope = requireAuthScope(req, res);
    if (!userScope) return;
    res.json({
      ok: true,
      assets: listRenderAssets(),
    });
  });

  app.get('/api/asset-bridge/status/:filename', (req, res) => {
    const check = resolveSafeRenderFile(req.params.filename);
    if (!check.ok) {
      res.status(400).json({ ok: false, ready: false, error: check.error });
      return;
    }
    try {
      const exists = fs.existsSync(check.fullPath) && fs.statSync(check.fullPath).isFile();
      const sizeBytes = exists ? fs.statSync(check.fullPath).size : 0;
      res.json({
        ok: true,
        ready: exists,
        filename: check.filename,
        sizeBytes,
        url: `/api/asset-bridge/video/${encodeURIComponent(check.filename)}`,
      });
    } catch {
      res.json({ ok: true, ready: false, filename: check.filename, sizeBytes: 0, url: '' });
    }
  });

  // Range-capable MP4/WebM/MOV streaming with strict path confinement
  app.get('/api/asset-bridge/video/:filename', (req, res) => {
    const check = resolveSafeRenderFile(req.params.filename);
    if (!check.ok) {
      res.status(400).json({ ok: false, error: check.error });
      return;
    }
    if (!fs.existsSync(check.fullPath)) {
      res.status(404).json({ ok: false, error: 'Video no encontrado en render_output.' });
      return;
    }

    const stat = fs.statSync(check.fullPath);
    if (!stat.isFile()) {
      res.status(404).json({ ok: false, error: 'Video inválido.' });
      return;
    }

    const totalSize = stat.size;
    res.setHeader('Content-Type', check.mimeType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300');

    const range = req.header('range');
    if (range) {
      const match = /^bytes=(\d+)-(\d*)$/.exec(range.trim());
      if (!match) {
        res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
        return;
      }
      const start = Number(match[1]);
      const end = match[2] ? Math.min(Number(match[2]), totalSize - 1) : totalSize - 1;
      if (!Number.isFinite(start) || !Number.isFinite(end) || start >= totalSize || start > end) {
        res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
        return;
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
      res.setHeader('Content-Length', String(end - start + 1));
      fs.createReadStream(check.fullPath, { start, end }).pipe(res);
      return;
    }

    res.setHeader('Content-Length', String(totalSize));
    fs.createReadStream(check.fullPath).pipe(res);
  });

  // Authenticated upload endpoint so local render scripts/agents can push rendered binaries safely
  app.post('/api/asset-bridge/upload', (req, res) => {
    const userScope = requireAuthScope(req, res);
    if (!userScope) return;

    const body = (req.body || {}) as { filename?: unknown; base64Data?: unknown };
    const check = resolveSafeRenderFile(body.filename);
    if (!check.ok) {
      res.status(400).json({ ok: false, error: check.error });
      return;
    }

    if (typeof body.base64Data !== 'string' || !body.base64Data.trim()) {
      res.status(400).json({ ok: false, error: 'Contenido de video base64 requerido.' });
      return;
    }

    const stripped = body.base64Data.replace(/^data:video\/[a-z0-9.+-]+;base64,/i, '').trim();
    const estimatedBytes = Math.floor((stripped.length * 3) / 4);
    if (estimatedBytes <= 0 || estimatedBytes > MAX_UPLOAD_BYTES) {
      res.status(413).json({
        ok: false,
        error: 'El archivo excede el límite permitido de 50 MB.',
      });
      return;
    }

    const buffer = Buffer.from(stripped, 'base64');
    if (buffer.byteLength === 0 || buffer.byteLength > MAX_UPLOAD_BYTES) {
      res.status(400).json({ ok: false, error: 'Buffer de video inválido.' });
      return;
    }

    const tmpPath = `${check.fullPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, buffer);
    fs.renameSync(tmpPath, check.fullPath);

    res.json({
      ok: true,
      filename: check.filename,
      sizeBytes: buffer.byteLength,
      url: `/api/asset-bridge/video/${encodeURIComponent(check.filename)}`,
    });
  });
}

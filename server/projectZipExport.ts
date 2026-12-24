import fs from 'node:fs';
import path from 'node:path';
import type express from 'express';
import JSZip from 'jszip';
import { PIAGENT_VERSION } from '../src/lib/appVersion.ts';

const MAX_EXPORT_FILES = 2500;
const MAX_SINGLE_FILE_BYTES = 10 * 1024 * 1024; // 10 MB per file
const MAX_TOTAL_RAW_BYTES = 80 * 1024 * 1024; // 80 MB total uncompressed cap

const EXCLUDED_DIR_NAMES = new Set([
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  'dist',
  'dist-desktop',
  'release',
  'build',
  'out',
  '.next',
  '.nuxt',
  '.vite',
  '.cache',
  'coverage',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.venv',
  'venv',
  'target',
  'vendor',
  '.idea',
  '.vscode',
  '.aistudio',
  '.turbo',
]);

// Paths relative to workspace root (POSIX separators) excluded from optimized export
const EXCLUDED_RELATIVE_PREFIXES = [
  'assets/render_output',
  'cli-projects',
  '.piagent-vault',
  '.piagent-data',
];

const ALREADY_COMPRESSED_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.avif',
  '.ico',
  '.mp4',
  '.webm',
  '.mov',
  '.mp3',
  '.wav',
  '.ogg',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.pdf',
  '.gz',
  '.br',
  '.zst',
  '.7z',
  '.rar',
]);

const EXCLUDED_FILE_EXTENSIONS = new Set([
  '.log',
  '.tmp',
  '.temp',
  '.bak',
  '.corrupt',
  '.zip',
  '.tar',
  '.tgz',
  '.gz',
  '.7z',
  '.rar',
  '.exe',
  '.msi',
  '.dmg',
  '.appimage',
  '.pem',
  '.key',
  '.p12',
  '.pfx',
  '.jks',
  '.keystore',
  '.kdbx',
  '.pyc',
  '.pyo',
  '.map',
]);

const SENSITIVE_EXACT_FILENAMES = new Set([
  '.npmrc',
  '.netrc',
  '.pypirc',
  'vault.key',
  'secrets.vault.enc',
  'workspace.json',
  'version-state.json',
]);

const EXCLUDED_EXACT_FILENAMES = new Set([
  '.ds_store',
  'thumbs.db',
  'desktop.ini',
  'package-lock.json',
  'bun.lock',
  'bun.lockb',
  'yarn.lock',
  'pnpm-lock.yaml',
]);

const SECRET_FILENAME_PATTERNS: RegExp[] = [
  /^\.env($|\.)/i,
  /^id_(rsa|ed25519|ecdsa|dsa)(\..+)?$/i,
  /service[-_]?account.*\.json$/i,
  /firebase[-_]?adminsdk.*\.json$/i,
  /credentials.*\.json$/i,
  /local[-_]?accounts.*\.json$/i,
  /secrets?\.vault/i,
  /(^|[-_.])secret(s)?([-_.].*)?\.json$/i,
  /(^|[-_.])token(s)?([-_.].*)?\.json$/i,
];

let isExportRunning = false;

export interface ProjectZipScanStats {
  includedFiles: number;
  rawBytes: number;
  excludedFiles: number;
  excludedDirs: number;
  skippedLargeOrBinary: number;
  skippedSensitive: number;
}

function isSensitiveFilename(baseLower: string): boolean {
  if (baseLower === '.env.example') return false;
  if (SENSITIVE_EXACT_FILENAMES.has(baseLower)) return true;
  return SECRET_FILENAME_PATTERNS.some((re) => re.test(baseLower));
}

function isExcludedRelativePrefix(relPosix: string, includeAttachments: boolean): boolean {
  const lower = relPosix.toLowerCase();
  for (const prefix of EXCLUDED_RELATIVE_PREFIXES) {
    if (lower === prefix || lower.startsWith(`${prefix}/`)) return true;
  }
  if (!includeAttachments && (lower === 'public/assets/aistudio' || lower.startsWith('public/assets/aistudio/'))) {
    return true;
  }
  return false;
}

function collectProjectFiles(
  rootDir: string,
  options: { includeAttachments: boolean },
): {
  files: Array<{ absPath: string; relPosix: string; sizeBytes: number; isCompressedExt: boolean }>;
  stats: ProjectZipScanStats;
} {
  const resolvedRoot = path.resolve(rootDir);
  const files: Array<{
    absPath: string;
    relPosix: string;
    sizeBytes: number;
    isCompressedExt: boolean;
  }> = [];
  const stats: ProjectZipScanStats = {
    includedFiles: 0,
    rawBytes: 0,
    excludedFiles: 0,
    excludedDirs: 0,
    skippedLargeOrBinary: 0,
    skippedSensitive: 0,
  };

  const walk = (currentDir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (files.length >= MAX_EXPORT_FILES) return;
      const name = entry.name;
      const nameLower = name.toLowerCase();
      const absCandidate = path.resolve(currentDir, name);

      // Strict workspace confinement guard
      if (!absCandidate.startsWith(resolvedRoot + path.sep)) {
        stats.excludedFiles += 1;
        continue;
      }

      // Never follow symbolic links
      let lstat: fs.Stats;
      try {
        lstat = fs.lstatSync(absCandidate);
      } catch {
        continue;
      }
      if (lstat.isSymbolicLink()) {
        stats.excludedFiles += 1;
        continue;
      }

      const relPosix = path.relative(resolvedRoot, absCandidate).split(path.sep).join('/');
      if (isExcludedRelativePrefix(relPosix, options.includeAttachments)) {
        if (lstat.isDirectory()) stats.excludedDirs += 1;
        else stats.excludedFiles += 1;
        continue;
      }

      if (lstat.isDirectory()) {
        if (EXCLUDED_DIR_NAMES.has(nameLower) || EXCLUDED_DIR_NAMES.has(name)) {
          stats.excludedDirs += 1;
          continue;
        }
        walk(absCandidate);
        continue;
      }

      if (!lstat.isFile()) {
        continue;
      }

      if (isSensitiveFilename(nameLower)) {
        stats.skippedSensitive += 1;
        stats.excludedFiles += 1;
        continue;
      }

      if (EXCLUDED_EXACT_FILENAMES.has(nameLower)) {
        stats.excludedFiles += 1;
        continue;
      }

      const ext = path.extname(nameLower);
      if (EXCLUDED_FILE_EXTENSIONS.has(ext)) {
        stats.excludedFiles += 1;
        continue;
      }

      if (lstat.size > MAX_SINGLE_FILE_BYTES) {
        stats.skippedLargeOrBinary += 1;
        stats.excludedFiles += 1;
        continue;
      }

      if (stats.rawBytes + lstat.size > MAX_TOTAL_RAW_BYTES) {
        stats.skippedLargeOrBinary += 1;
        stats.excludedFiles += 1;
        continue;
      }

      files.push({
        absPath: absCandidate,
        relPosix,
        sizeBytes: lstat.size,
        isCompressedExt: ALREADY_COMPRESSED_EXTENSIONS.has(ext),
      });
      stats.includedFiles += 1;
      stats.rawBytes += lstat.size;
    }
  };

  walk(resolvedRoot);
  return { files, stats };
}

function buildSafeProjectFilename(rawProjectName: string | undefined, version: string): string {
  const safeBase = (rawProjectName || 'piagent')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'piagent';
  const safeVer = version.replace(/[^0-9.a-zA-Z_-]/g, '') || '0.0.0';
  return `${safeBase}-v${safeVer}-optimizado.zip`;
}

function readPackageProjectName(rootDir: string): string {
  try {
    const pkgPath = path.resolve(rootDir, 'package.json');
    if (!pkgPath.startsWith(path.resolve(rootDir) + path.sep)) return 'piagent';
    const raw = fs.readFileSync(pkgPath, 'utf8');
    const parsed = JSON.parse(raw) as { name?: unknown };
    return typeof parsed.name === 'string' && parsed.name.trim()
      ? parsed.name.trim()
      : 'piagent';
  } catch {
    return 'piagent';
  }
}

export function registerProjectZipExportRoutes(
  app: express.Express,
  requireAuthScope: (req: express.Request, res: express.Response) => string | null,
): void {
  // Quick preview endpoint (metadata only, no file contents)
  app.get('/api/project/export-zip/preview', (req, res) => {
    if (!requireAuthScope(req, res)) return;
    try {
      const rootDir = process.cwd();
      const includeAttachments = req.query.includeAttachments === '1';
      const { stats } = collectProjectFiles(rootDir, { includeAttachments });
      const projectName = readPackageProjectName(rootDir);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        projectName,
        version: PIAGENT_VERSION,
        filename: buildSafeProjectFilename(projectName, PIAGENT_VERSION),
        stats,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'No se pudo analizar el proyecto para empaquetado.',
      });
    }
  });

  // Optimized full-project ZIP export endpoint
  app.get('/api/project/export-zip', async (req, res) => {
    if (!requireAuthScope(req, res)) return;

    if (isExportRunning) {
      res.status(429).json({
        ok: false,
        error: 'Ya hay un empaquetado ZIP en curso. Espera unos segundos e intenta de nuevo.',
      });
      return;
    }

    isExportRunning = true;
    try {
      const rootDir = path.resolve(process.cwd());
      const includeAttachments = req.query.includeAttachments === '1';
      const projectName = readPackageProjectName(rootDir);
      const filename = buildSafeProjectFilename(projectName, PIAGENT_VERSION);
      const { files, stats } = collectProjectFiles(rootDir, { includeAttachments });

      if (files.length === 0) {
        res.status(404).json({
          ok: false,
          error: 'No se encontraron archivos elegibles para empaquetar.',
        });
        return;
      }

      const zip = new JSZip();

      for (const file of files) {
        try {
          const data = fs.readFileSync(file.absPath);
          zip.file(file.relPosix, data, {
            compression: file.isCompressedExt ? 'STORE' : 'DEFLATE',
            compressionOptions: file.isCompressedExt ? undefined : { level: 9 },
          });
        } catch {
          // Skip files that disappeared or became unreadable mid-scan
          stats.excludedFiles += 1;
        }
      }

      const manifest = {
        project: projectName,
        version: PIAGENT_VERSION,
        exportedAt: new Date().toISOString(),
        profile: includeAttachments ? 'optimized-with-assets' : 'optimized',
        includedFiles: files.length,
        rawBytes: stats.rawBytes,
        excludedFiles: stats.excludedFiles,
        excludedDirs: stats.excludedDirs,
        skippedSensitive: stats.skippedSensitive,
        skippedLargeOrBinary: stats.skippedLargeOrBinary,
        notes: [
          'Excluye node_modules, artefactos de compilacion (dist, dist-desktop, release, build), caches y archivos sensibles (.env*, llaves, boveda).',
          'Mantiene .env.example y package.json para reinstalar dependencias con npm install.',
          'Archivos de codigo comprimidos con DEFLATE nivel 9; multimedia ya comprimida almacenada con STORE.',
        ],
      };

      zip.file('EXPORT_MANIFEST.json', JSON.stringify(manifest, null, 2), {
        compression: 'DEFLATE',
        compressionOptions: { level: 9 },
      });

      const buffer = await zip.generateAsync({
        type: 'nodebuffer',
        compression: 'DEFLATE',
        compressionOptions: { level: 9 },
      });

      const savedPct =
        stats.rawBytes > 0
          ? Math.max(0, Math.round((1 - buffer.byteLength / stats.rawBytes) * 100))
          : 0;

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Content-Length', String(buffer.byteLength));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Pi-Zip-Files', String(files.length));
      res.setHeader('X-Pi-Zip-Raw-Bytes', String(stats.rawBytes));
      res.setHeader('X-Pi-Zip-Compressed-Bytes', String(buffer.byteLength));
      res.setHeader('X-Pi-Zip-Saved-Pct', String(savedPct));
      res.setHeader('X-Pi-Zip-Excluded', String(stats.excludedFiles + stats.excludedDirs));
      res.setHeader('X-Pi-Zip-Filename', filename);
      res.status(200).send(buffer);
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'Error al generar el paquete ZIP optimizado del proyecto.',
        });
      }
    } finally {
      isExportRunning = false;
    }
  });
}

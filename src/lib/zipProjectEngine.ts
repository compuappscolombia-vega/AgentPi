import JSZip from 'jszip';
import { PIAGENT_VERSION } from './appVersion';
import {
  buildMarkdownDeliverablePdfBlob,
  slugifyPdfFilename,
} from './pdfDeliverableGenerator';
import type { ChatAttachment, ZipProjectSummary } from '../types/pi';

export const MAX_ZIP_FILE_SIZE_BYTES = 20 * 1024 * 1024; // 20 MB
const MAX_ZIP_ENTRIES = 600;
const MAX_SINGLE_FILE_BYTES_FOR_LLM = 180_000;
const MAX_ZIP_CONTEXT_CHARS = 95_000;
const MAX_CACHED_ZIPS = 12;

// Keep untouched binary/asset entries in memory during the session without bloating localStorage
const zipBinaryCache = new Map<string, ArrayBuffer>();

export function cacheZipBinaryBuffer(attachmentId: string, buffer: ArrayBuffer): void {
  if (!attachmentId) return;
  if (zipBinaryCache.has(attachmentId)) {
    zipBinaryCache.delete(attachmentId);
  }
  zipBinaryCache.set(attachmentId, buffer);
  while (zipBinaryCache.size > MAX_CACHED_ZIPS) {
    const oldestKey = zipBinaryCache.keys().next().value;
    if (!oldestKey) break;
    zipBinaryCache.delete(oldestKey);
  }
}

export function getCachedZipBuffer(attachmentId?: string): ArrayBuffer | undefined {
  if (!attachmentId) return undefined;
  return zipBinaryCache.get(attachmentId);
}

export function hasCachedZipBuffer(attachmentId?: string): boolean {
  return Boolean(attachmentId && zipBinaryCache.has(attachmentId));
}

const IGNORED_PATH_SEGMENTS = new Set([
  'node_modules',
  '.git',
  'dist',
  'dist-desktop',
  'release',
  'build',
  '.next',
  '.nuxt',
  '__pycache__',
  '.venv',
  'venv',
  'target',
  'vendor',
  '.idea',
  '.vscode',
]);

const TEXT_CODE_EXTENSIONS = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'json',
  'jsonc',
  'html',
  'htm',
  'css',
  'scss',
  'sass',
  'less',
  'py',
  'pyi',
  'md',
  'mdx',
  'txt',
  'yaml',
  'yml',
  'toml',
  'ini',
  'conf',
  'env',
  'example',
  'sh',
  'bash',
  'zsh',
  'bat',
  'cmd',
  'ps1',
  'sql',
  'go',
  'rs',
  'java',
  'kt',
  'kts',
  'swift',
  'c',
  'h',
  'cpp',
  'hpp',
  'cc',
  'cs',
  'php',
  'rb',
  'r',
  'dart',
  'lua',
  'vue',
  'svelte',
  'astro',
  'xml',
  'svg',
  'prisma',
  'graphql',
  'gql',
  'csv',
  'tsv',
]);

const SPECIAL_TEXT_FILENAMES = new Set([
  'dockerfile',
  'makefile',
  'procfile',
  'readme',
  'license',
  '.gitignore',
  '.npmrc',
  '.nvmrc',
  '.prettierrc',
  '.eslintrc',
  '.env.example',
]);

/**
 * Strictly validate relative paths to prevent Zip Slip path traversal (`../`, absolute paths, drive letters).
 */
export function sanitizeZipEntryPath(rawPath: string): string | null {
  if (!rawPath || typeof rawPath !== 'string') return null;
  if (rawPath.includes('\0')) return null;

  let cleaned = rawPath
    .trim()
    .replace(/^[`'"]+|[`'"]+$/g, '')
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '');

  if (!cleaned) return null;
  if (cleaned.startsWith('/')) return null;
  if (/^[a-zA-Z]:/.test(cleaned)) return null;

  const parts = cleaned.split('/').filter((seg) => seg.length > 0 && seg !== '.');
  if (parts.length === 0) return null;
  if (parts.some((seg) => seg === '..')) return null;

  cleaned = parts.join('/');
  if (cleaned.length > 260) return null;
  return cleaned;
}

function isIgnoredForContext(entryPath: string): boolean {
  const parts = entryPath.toLowerCase().split('/');
  if (parts.some((seg) => IGNORED_PATH_SEGMENTS.has(seg))) return true;
  const base = parts[parts.length - 1] || '';
  if (base === '.ds_store' || base === 'thumbs.db' || base === 'package-lock.json') {
    return true;
  }
  return false;
}

function isReadableSourceFile(entryPath: string): boolean {
  const lower = entryPath.toLowerCase();
  const base = lower.split('/').pop() || '';
  if (SPECIAL_TEXT_FILENAMES.has(base)) return true;
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === base.length - 1) return false;
  const ext = base.slice(dotIdx + 1);
  return TEXT_CODE_EXTENSIONS.has(ext);
}

function priorityScoreForPath(entryPath: string): number {
  const lower = entryPath.toLowerCase();
  const base = lower.split('/').pop() || '';
  if (
    base === 'package.json' ||
    base === 'tsconfig.json' ||
    base === 'pyproject.toml' ||
    base === 'requirements.txt' ||
    base === 'readme.md'
  ) {
    return 100;
  }
  if (
    base === 'index.html' ||
    base === 'server.ts' ||
    base === 'app.tsx' ||
    base === 'app.ts' ||
    base === 'main.py' ||
    base === 'index.ts' ||
    base === 'index.js' ||
    base.startsWith('vite.config')
  ) {
    return 85;
  }
  if (lower.startsWith('src/') || lower.startsWith('app/') || lower.startsWith('electron/')) {
    return 70;
  }
  if (lower.endsWith('.json') || lower.endsWith('.md')) return 50;
  return 40;
}

export interface ParsedZipProjectResult {
  textContent: string;
  previewMeta: string;
  zipSummary: ZipProjectSummary;
}

export async function parseProjectZipFile(
  file: File,
  attachmentId: string,
): Promise<ParsedZipProjectResult> {
  if (file.size > MAX_ZIP_FILE_SIZE_BYTES) {
    throw new Error(
      `El archivo ZIP "${file.name}" supera el límite de 20 MB.`,
    );
  }

  const buffer = await file.arrayBuffer();
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new Error(`El archivo "${file.name}" no es un ZIP válido o está dañado.`);
  }

  const rawEntries = Object.values(zip.files).filter((entry) => !entry.dir);
  if (rawEntries.length === 0) {
    throw new Error(`El archivo ZIP "${file.name}" está vacío.`);
  }
  if (rawEntries.length > MAX_ZIP_ENTRIES) {
    throw new Error(
      `El ZIP "${file.name}" contiene ${rawEntries.length} archivos (máximo permitido: ${MAX_ZIP_ENTRIES}).`,
    );
  }

  const validEntries: Array<{ path: string; entry: JSZip.JSZipObject; readable: boolean }> = [];
  for (const entry of rawEntries) {
    const safePath = sanitizeZipEntryPath(entry.name);
    if (!safePath) {
      throw new Error(
        `Ruta insegura detectada dentro del ZIP (${entry.name}). Operación bloqueada por seguridad.`,
      );
    }
    if (isIgnoredForContext(safePath)) continue;
    validEntries.push({
      path: safePath,
      entry,
      readable: isReadableSourceFile(safePath),
    });
  }

  // Strip common single root wrapper folder only for display summary if useful, keep real paths in ZIP
  cacheZipBinaryBuffer(attachmentId, buffer);

  const sortedForContext = [...validEntries].sort((a, b) => {
    const diff = priorityScoreForPath(b.path) - priorityScoreForPath(a.path);
    if (diff !== 0) return diff;
    return a.path.localeCompare(b.path);
  });

  const treeLines = validEntries
    .map((e) => e.path)
    .sort((a, b) => a.localeCompare(b))
    .slice(0, 220);

  const sections: string[] = [
    `[PROYECTO ZIP ADJUNTO: ${file.name}]`,
    `Archivos analizados: ${validEntries.length} (${validEntries.filter((e) => e.readable).length} de código/configuración · ${validEntries.filter((e) => !e.readable).length} binarios/recursos)`,
    '',
    '### Árbol de archivos del proyecto:',
    '```text',
    ...treeLines,
    validEntries.length > treeLines.length
      ? `... (+${validEntries.length - treeLines.length} archivos más)`
      : '',
    '```',
    '',
    '### Contenido fuente extraído del proyecto:',
  ].filter((l) => l !== '');

  let usedChars = sections.join('\n').length;
  let extractedSourceCount = 0;

  for (const item of sortedForContext) {
    if (!item.readable) continue;
    if (usedChars >= MAX_ZIP_CONTEXT_CHARS) break;

    try {
      const content = await item.entry.async('string');
      if (content.length > MAX_SINGLE_FILE_BYTES_FOR_LLM) {
        const snippet = content.slice(0, 6000);
        const block = `\n#### Archivo: \`${item.path}\` (extracto)\n\`\`\`\n${snippet}\n\`\`\`\n`;
        if (usedChars + block.length <= MAX_ZIP_CONTEXT_CHARS) {
          sections.push(block);
          usedChars += block.length;
          extractedSourceCount += 1;
        }
        continue;
      }

      const ext = item.path.split('.').pop()?.toLowerCase() || '';
      const block = `\n#### Archivo: \`${item.path}\`\n\`\`\`${ext}\n${content}\n\`\`\`\n`;
      if (usedChars + block.length <= MAX_ZIP_CONTEXT_CHARS) {
        sections.push(block);
        usedChars += block.length;
        extractedSourceCount += 1;
      } else {
        const remaining = MAX_ZIP_CONTEXT_CHARS - usedChars - 120;
        if (remaining > 600) {
          sections.push(
            `\n#### Archivo: \`${item.path}\` (truncado por presupuesto de contexto)\n\`\`\`${ext}\n${content.slice(0, remaining)}\n\`\`\`\n`,
          );
          usedChars = MAX_ZIP_CONTEXT_CHARS;
          extractedSourceCount += 1;
        }
        break;
      }
    } catch {
      // skip unreadable binary disguised as text extension
    }
  }

  const totalFiles = rawEntries.length;
  const sourceFiles = validEntries.filter((e) => e.readable).length;
  const binaryFiles = Math.max(0, totalFiles - sourceFiles);

  return {
    textContent: sections.join('\n'),
    previewMeta: `${totalFiles} archivos (${extractedSourceCount} leídos)`,
    zipSummary: {
      totalFiles,
      sourceFiles,
      binaryFiles,
      topPaths: treeLines.slice(0, 80),
    },
  };
}

export interface DeliverableProjectFile {
  path: string;
  content: string;
  language: string;
}

const KNOWN_PATH_EXT_RE =
  /\.(tsx?|jsx?|mjs|cjs|json|html?|css|scss|less|py|md|ya?ml|toml|ini|env|sh|bat|ps1|sql|go|rs|java|kt|swift|c|cpp|h|hpp|cs|php|rb|vue|svelte|xml|svg|txt|csv|prisma|graphql|dockerfile)$/i;

function extractRelativePathFromText(text: string): string | null {
  if (!text) return null;
  const cleaned = text.trim();

  // Match explicit paths like `src/components/App.tsx`, src/lib/utils.ts, package.json, Dockerfile
  const pathRegex =
    /(?:^|[\s:`"'(=])([a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)*\/[a-zA-Z0-9._-]+\.[a-zA-Z0-9]{1,12}|[a-zA-Z0-9._-]+\.[a-zA-Z0-9]{1,12}|(?:[a-zA-Z0-9._-]+\/)*Dockerfile)(?=$|[\s`"'():,;!?])/gi;

  let lastCandidate: string | null = null;
  let match: RegExpExecArray | null;
  while ((match = pathRegex.exec(cleaned)) !== null) {
    const raw = match[1];
    if (!raw || raw.startsWith('http')) continue;
    if (KNOWN_PATH_EXT_RE.test(raw) || /dockerfile$/i.test(raw)) {
      const safe = sanitizeZipEntryPath(raw);
      if (safe) lastCandidate = safe;
    }
  }
  return lastCandidate;
}

function extractRelativePathFromCodeHeader(code: string): string | null {
  const firstLines = code.split('\n').slice(0, 3);
  for (const line of firstLines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = trimmed.match(
      /^(?:#|\/\/|\/\*|--|<!--)\s*(?:archivo|file|filepath|filename|ruta|path)?[:\s]*([^*]+?)(?:\*\/|-->)?$/i,
    );
    if (match) {
      const candidate = extractRelativePathFromText(match[1]);
      if (candidate) return candidate;
    }
  }
  return null;
}

const LANG_EXT_FALLBACK: Record<string, string> = {
  typescript: 'ts',
  ts: 'ts',
  tsx: 'tsx',
  javascript: 'js',
  js: 'js',
  jsx: 'jsx',
  python: 'py',
  py: 'py',
  html: 'html',
  css: 'css',
  scss: 'scss',
  json: 'json',
  markdown: 'md',
  md: 'md',
  yaml: 'yml',
  yml: 'yml',
  sql: 'sql',
  bash: 'sh',
  sh: 'sh',
  powershell: 'ps1',
  bat: 'bat',
  go: 'go',
  rust: 'rs',
  java: 'java',
  php: 'php',
  ruby: 'rb',
  dockerfile: 'Dockerfile',
};

/**
 * Extracts structured code/file deliverables from an AI Markdown response,
 * preserving full relative folder paths (e.g., `src/components/Header.tsx`) for ZIP packaging.
 */
export function extractProjectDeliverablesFromMarkdown(
  markdown: string,
): DeliverableProjectFile[] {
  if (!markdown || !markdown.trim()) return [];

  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const fileMap = new Map<string, DeliverableProjectFile>();
  let anonymousCounter = 0;

  let inFence = false;
  let fenceChar = '`';
  let fenceLen = 3;
  let fenceMeta = '';
  let codeLines: string[] = [];
  let recentProse: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!inFence) {
      const openMatch = line.match(/^[ \t]{0,3}(`{3,}|~{3,})([^\n]*)$/);
      if (openMatch) {
        inFence = true;
        fenceChar = openMatch[1][0];
        fenceLen = openMatch[1].length;
        fenceMeta = (openMatch[2] || '').trim();
        codeLines = [];
        continue;
      }
      if (line.trim()) {
        recentProse.push(line);
        if (recentProse.length > 4) recentProse.shift();
      }
    } else {
      const closeRegex = new RegExp(`^[ \\t]{0,3}${fenceChar}{${fenceLen},}[ \\t]*$`);
      if (closeRegex.test(line)) {
        const code = codeLines.join('\n').replace(/\s+$/, '');
        inFence = false;

        if (code.trim().length > 0) {
          const langToken = (fenceMeta.split(/[\s:]/)[0] || '').toLowerCase();
          // Skip directory-tree-only ASCII illustrations
          const isTreeDisplay =
            langToken === 'text' &&
            recentProse.some((l) => /árbol de archivos/i.test(l));

          if (!isTreeDisplay) {
            const pathFromMeta = extractRelativePathFromText(fenceMeta);
            const pathFromHeader = extractRelativePathFromCodeHeader(code);
            const pathFromProse = extractRelativePathFromText(
              recentProse.slice(-3).join('\n'),
            );

            let resolvedPath = pathFromMeta || pathFromHeader || pathFromProse;
            if (!resolvedPath) {
              anonymousCounter += 1;
              const ext = LANG_EXT_FALLBACK[langToken] || 'txt';
              resolvedPath =
                ext === 'Dockerfile'
                  ? 'Dockerfile'
                  : `entregables/archivo_${anonymousCounter}.${ext}`;
            }

            const safePath = sanitizeZipEntryPath(resolvedPath);
            if (safePath) {
              fileMap.set(safePath, {
                path: safePath,
                content: code,
                language: langToken || 'text',
              });
            }
          }
        }

        fenceMeta = '';
        codeLines = [];
        recentProse = [];
      } else {
        codeLines.push(line);
      }
    }
  }

  return Array.from(fileMap.values());
}

export async function buildAndDownloadProjectZip(params: {
  files: DeliverableProjectFile[];
  baseZipAttachment?: ChatAttachment;
  projectName?: string;
  includeDocumentationPdf?: {
    title: string;
    subtitle?: string;
    authorRole?: string;
    markdownContent: string;
    logoSrc?: string;
  };
}): Promise<{
  filename: string;
  fileCount: number;
  updatedCount: number;
  addedCount: number;
  mergedWithBase: boolean;
}> {
  const { files, baseZipAttachment, projectName, includeDocumentationPdf } = params;

  const cachedBaseBuffer = baseZipAttachment
    ? getCachedZipBuffer(baseZipAttachment.id)
    : undefined;

  let zip: JSZip;
  let mergedWithBase = false;
  const existingPaths = new Set<string>();

  if (cachedBaseBuffer) {
    zip = await JSZip.loadAsync(cachedBaseBuffer);
    mergedWithBase = true;
    for (const [entryPath, obj] of Object.entries(zip.files)) {
      if (!obj.dir) {
        const normalized = sanitizeZipEntryPath(entryPath);
        if (normalized) existingPaths.add(normalized);
      }
    }
  } else {
    zip = new JSZip();
  }

  let updatedCount = 0;
  let addedCount = 0;

  for (const file of files) {
    const safePath = sanitizeZipEntryPath(file.path);
    if (!safePath) continue;
    if (existingPaths.has(safePath)) {
      updatedCount += 1;
    } else {
      addedCount += 1;
    }
    zip.file(safePath, file.content);
  }

  if (includeDocumentationPdf?.markdownContent?.trim()) {
    const pdfRes = await buildMarkdownDeliverablePdfBlob({
      title: includeDocumentationPdf.title,
      subtitle: includeDocumentationPdf.subtitle,
      authorRole: includeDocumentationPdf.authorRole,
      content: includeDocumentationPdf.markdownContent,
      logoSrc: includeDocumentationPdf.logoSrc,
    });
    const pdfArrayBuf = await pdfRes.blob.arrayBuffer();
    zip.file('DOCUMENTACION_PIAGENT.pdf', pdfArrayBuf);
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  const baseTitle =
    projectName ||
    baseZipAttachment?.name.replace(/\.zip$/i, '') ||
    'proyecto-piagent';
  const slug = slugifyPdfFilename(baseTitle, 'proyecto-piagent');
  const suffix = mergedWithBase ? 'actualizado' : 'entregable';
  const filename = `${slug}-${suffix}-v${PIAGENT_VERSION}.zip`;

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);

  return {
    filename,
    fileCount: files.length + (includeDocumentationPdf ? 1 : 0),
    updatedCount,
    addedCount,
    mergedWithBase,
  };
}

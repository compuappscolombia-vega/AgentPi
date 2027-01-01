import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type express from 'express';
import JSZip from 'jszip';
import { PIAGENT_VERSION } from '../src/lib/appVersion.ts';
import {
  readLocalWorkspaceSnapshot,
  writeLocalWorkspaceSnapshot,
} from './pcVault.ts';

const CLI_WORKSPACES_SUBDIR = 'cli-projects';
const MAX_ZIP_UPLOAD_BYTES = 22 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 600;
const MAX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;
const MAX_INDIVIDUAL_FILES = 40;
const MAX_SINGLE_FILE_BYTES = 10 * 1024 * 1024;
const MAX_CONTEXT_CHARS = 38_000;
const MAX_SINGLE_EXCERPT_CHARS = 6_500;
const MAX_APPLY_FILES = 180;
const MAX_SYNTAX_CHECK_FILES = 80;
const SYNTAX_CHECK_CONCURRENCY = 4;
const SYNTAX_CHECK_TIMEOUT_MS = 4_000;
const SYNTAX_CHECK_STREAM_CAP_BYTES = 16_384;
const PROCESS_EXIT_DRAIN_MS = 180;
const PROCESS_KILL_GRACE_MS = 350;

const IGNORED_SCAN_DIRS = new Set([
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  'dist',
  'dist-desktop',
  'release',
  'build',
  '.next',
  '.nuxt',
  '__pycache__',
  '.venv',
  'venv',
  '.cache',
  'coverage',
]);

const TEXT_EXTENSIONS = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'json',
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
  'example',
  'sh',
  'bash',
  'bat',
  'cmd',
  'ps1',
  'sql',
  'go',
  'rs',
  'java',
  'kt',
  'swift',
  'c',
  'h',
  'cpp',
  'hpp',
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

const SENSITIVE_NAME_PATTERNS: RegExp[] = [
  /^\.env($|\.(?!example$))/i,
  /^id_(rsa|ed25519|ecdsa|dsa)(\..+)?$/i,
  /service[-_]?account.*\.json$/i,
  /firebase[-_]?adminsdk.*\.json$/i,
  /credentials.*\.json$/i,
  /secrets?\.vault/i,
  /^vault\.key$/i,
];

const SENSITIVE_EXTENSIONS = new Set(['.pem', '.key', '.p12', '.pfx', '.jks', '.keystore', '.kdbx']);

const SAFE_WORKSPACE_ID_REGEX = /^[a-z0-9][a-z0-9_-]{1,63}$/;

export interface CliWorkspaceMeta {
  workspaceId: string;
  projectName: string;
  mode: 'scratch' | 'update';
  assignedRoleTitle?: string;
  fileCount: number;
  rawBytes: number;
  stackTags: string[];
  updatedAt: number;
}

export interface CliValidationIssue {
  file: string;
  kind: 'json' | 'js_syntax';
  message: string;
}

export type MainMemoryCategory =
  | 'preferencias'
  | 'conocimiento'
  | 'proyectos'
  | 'adaptacion'
  | 'tecnico';

export interface SharedCliMemoryRecord {
  id: string;
  title: string;
  content: string;
  category: 'profile' | 'preference' | 'project' | 'knowledge' | 'workflow';
  tags: string[];
  createdAt: number;
  updatedAt: number;
  // Native main-system MemoryItem fields preserved in workspace.json
  importance?: number;
  pinned?: boolean;
  sourceRole?: string;
  origin?: 'manual' | 'auto';
  reinforcements?: number;
  lastUsedAt?: number;
}

interface StoredVaultMemoryLike {
  id?: string;
  title?: string;
  content?: string;
  category?: string;
  tags?: string[];
  importance?: number;
  pinned?: boolean;
  sourceRole?: string;
  origin?: 'manual' | 'auto';
  reinforcements?: number;
  createdAt?: number;
  lastUsedAt?: number;
  updatedAt?: number;
}

const DESKTOP_CLI_ALLOWED_BINARIES = new Set([
  'node',
  'npm',
  'npx',
  'git',
  'python',
  'python3',
  'tsc',
  'echo',
  'pwd',
  'ls',
  'dir',
  'cat',
  'piagent-cli',
]);
const DESKTOP_CLI_TIMEOUT_MS = 20_000;
const DESKTOP_CLI_STREAM_CAP_BYTES = 32_768;
const MAX_SHARED_MEMORIES_IN_TASK = 20;
const MAX_VAULT_MEMORIES = 500;

function normalizeMemoryKey(text: string): string {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .slice(0, 140);
}

function mapBridgeCategoryToMain(
  raw: string | undefined,
): MainMemoryCategory {
  const c = String(raw || '').toLowerCase();
  if (c === 'preference' || c === 'preferencias' || c === 'profile') return 'preferencias';
  if (c === 'project' || c === 'proyectos') return 'proyectos';
  if (c === 'workflow' || c === 'tecnico' || c === 'habilidades') return 'tecnico';
  if (c === 'adaptacion') return 'adaptacion';
  return 'conocimiento';
}

function mapMainCategoryToBridge(
  raw: string | undefined,
): SharedCliMemoryRecord['category'] {
  const c = String(raw || '').toLowerCase();
  if (c === 'preferencias' || c === 'preference') return 'preference';
  if (c === 'profile') return 'profile';
  if (c === 'proyectos' || c === 'project') return 'project';
  if (c === 'tecnico' || c === 'workflow' || c === 'habilidades') return 'workflow';
  return 'knowledge';
}

function deriveMemoryTitle(content: string, fallback = 'Memoria PiAgent'): string {
  const clean = String(content || '').replace(/\s+/g, ' ').trim();
  if (!clean) return fallback;
  const colonIdx = clean.indexOf(':');
  if (colonIdx > 3 && colonIdx <= 68) {
    return clean.slice(0, colonIdx).trim();
  }
  return clean.slice(0, 68).trim();
}

function normalizeStoredMemoryToBridge(raw: StoredVaultMemoryLike): SharedCliMemoryRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const content = typeof raw.content === 'string' ? raw.content.trim() : '';
  if (!content) return null;
  const title =
    typeof raw.title === 'string' && raw.title.trim()
      ? raw.title.trim().slice(0, 120)
      : deriveMemoryTitle(content);
  const createdAt = typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now();
  const lastUsedAt =
    typeof raw.lastUsedAt === 'number' && Number.isFinite(raw.lastUsedAt)
      ? raw.lastUsedAt
      : typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt)
        ? raw.updatedAt
        : createdAt;
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id : `mem_${createdAt.toString(36)}`,
    title,
    content,
    category: mapMainCategoryToBridge(raw.category),
    tags: Array.isArray(raw.tags)
      ? raw.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0).slice(0, 10)
      : raw.sourceRole
        ? [String(raw.sourceRole).toLowerCase().slice(0, 40)]
        : [],
    createdAt,
    updatedAt: lastUsedAt,
    importance: typeof raw.importance === 'number' ? Math.min(5, Math.max(1, raw.importance)) : 3,
    pinned: Boolean(raw.pinned),
    sourceRole: typeof raw.sourceRole === 'string' && raw.sourceRole.trim() ? raw.sourceRole : 'PiAgent',
    origin: raw.origin === 'manual' ? 'manual' : 'auto',
    reinforcements: typeof raw.reinforcements === 'number' && raw.reinforcements >= 1 ? raw.reinforcements : 1,
    lastUsedAt,
  };
}

function getSharedMemoriesFromVault(userScope: string): SharedCliMemoryRecord[] {
  try {
    const snapRes = readLocalWorkspaceSnapshot(userScope);
    const snap = snapRes.snapshot as { memories?: unknown } | null;
    if (!snap || !Array.isArray(snap.memories)) return [];
    const results: SharedCliMemoryRecord[] = [];
    for (const raw of snap.memories) {
      const norm = normalizeStoredMemoryToBridge(raw as StoredVaultMemoryLike);
      if (norm) results.push(norm);
    }
    return results;
  } catch {
    return [];
  }
}

function selectRelevantSharedMemories(
  allMemories: SharedCliMemoryRecord[],
  query: string,
  limit = MAX_SHARED_MEMORIES_IN_TASK,
): SharedCliMemoryRecord[] {
  if (allMemories.length === 0) return [];
  const tokens = String(query || '')
    .toLowerCase()
    .split(/[^a-z0-9áéíóúñ]+/i)
    .filter((t) => t.length >= 3);

  const scored = allMemories.map((mem) => {
    const hay = `${mem.title} ${mem.content} ${(mem.tags || []).join(' ')}`.toLowerCase();
    let score = 0;
    for (const tok of tokens) {
      if (hay.includes(tok)) score += 3;
    }
    if (mem.pinned) score += 5;
    if ((mem.importance || 3) >= 4) score += 2;
    if (mem.category === 'project' || mem.category === 'workflow') score += 1;
    return { mem, score };
  });

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      Number(Boolean(b.mem.pinned)) - Number(Boolean(a.mem.pinned)) ||
      (b.mem.updatedAt || 0) - (a.mem.updatedAt || 0),
  );
  return scored.slice(0, limit).map((s) => s.mem);
}

/**
 * Strictly additive memory append: preserves all existing main-system memories
 * intact (never overwrites existing content). Only appends genuinely new learning
 * points or reinforces metadata on matching normalized content keys.
 */
function appendLearnedMemoriesToVault(
  userScope: string,
  entries: Array<{ title: string; content: string; category: SharedCliMemoryRecord['category']; tags: string[] }>,
): SharedCliMemoryRecord[] {
  if (entries.length === 0) return [];
  const now = Date.now();
  const createdOrReinforced: SharedCliMemoryRecord[] = [];
  let changed = false;

  try {
    const snapRes = readLocalWorkspaceSnapshot(userScope);
    const existingSnap =
      snapRes.snapshot && typeof snapRes.snapshot === 'object'
        ? (snapRes.snapshot as Record<string, unknown>)
        : {};
    const currentMemories = Array.isArray(existingSnap.memories)
      ? ([...existingSnap.memories] as StoredVaultMemoryLike[])
      : [];

    const existingByKey = new Map<string, StoredVaultMemoryLike>();
    for (const m of currentMemories) {
      if (!m || typeof m !== 'object' || typeof m.content !== 'string') continue;
      const k = normalizeMemoryKey(m.content);
      if (k && !existingByKey.has(k)) {
        existingByKey.set(k, m);
      }
    }

    for (const item of entries) {
      const cleanTitle = String(item.title || '').trim().slice(0, 120);
      const rawContent = String(item.content || '').trim().slice(0, 560);
      if (!cleanTitle || !rawContent) continue;

      const canonicalContent = rawContent.toLowerCase().startsWith(cleanTitle.toLowerCase())
        ? rawContent.slice(0, 600)
        : `${cleanTitle}: ${rawContent}`.slice(0, 600);
      const contentKey = normalizeMemoryKey(canonicalContent);
      const rawKey = normalizeMemoryKey(rawContent);
      const matched =
        (contentKey ? existingByKey.get(contentKey) : undefined) ??
        (rawKey ? existingByKey.get(rawKey) : undefined);

      if (matched) {
        // Non-destructive reinforcement: preserve original content & category
        const mergedTags = Array.from(new Set([...(matched.tags || []), ...item.tags])).slice(0, 10);
        const reinforced: StoredVaultMemoryLike = {
          ...matched,
          reinforcements: (typeof matched.reinforcements === 'number' ? matched.reinforcements : 1) + 1,
          lastUsedAt: now,
          updatedAt: now,
          ...(mergedTags.length > 0 ? { tags: mergedTags } : {}),
        };
        const matchedIdx = currentMemories.indexOf(matched);
        if (matchedIdx >= 0) {
          currentMemories[matchedIdx] = reinforced;
        }
        if (contentKey) existingByKey.set(contentKey, reinforced);
        if (rawKey) existingByKey.set(rawKey, reinforced);
        changed = true;
        const bridged = normalizeStoredMemoryToBridge(reinforced);
        if (bridged) createdOrReinforced.push(bridged);
      } else {
        const mainCategory = mapBridgeCategoryToMain(item.category);
        const freshId = `mem_cli_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        const freshTags = Array.from(new Set(['piagentcli', ...item.tags])).slice(0, 10);
        const freshStored: StoredVaultMemoryLike = {
          id: freshId,
          content: canonicalContent,
          category: mainCategory,
          importance: 4,
          pinned: false,
          sourceRole: 'PiAgentCLI',
          origin: 'auto',
          reinforcements: 1,
          createdAt: now,
          lastUsedAt: now,
          title: cleanTitle,
          tags: freshTags,
          updatedAt: now,
        };
        currentMemories.unshift(freshStored);
        if (contentKey) existingByKey.set(contentKey, freshStored);
        changed = true;
        createdOrReinforced.push({
          id: freshId,
          title: cleanTitle,
          content: canonicalContent,
          category: item.category,
          tags: freshTags,
          createdAt: now,
          updatedAt: now,
          importance: 4,
          pinned: false,
          sourceRole: 'PiAgentCLI',
          origin: 'auto',
          reinforcements: 1,
          lastUsedAt: now,
        });
      }
    }

    if (changed) {
      const nextSnap = {
        ...existingSnap,
        memories: currentMemories.slice(0, MAX_VAULT_MEMORIES),
      };
      writeLocalWorkspaceSnapshot(userScope, nextSnap);
    }
  } catch {
    // Non-fatal: UI still receives learned entries for live merge
  }

  return createdOrReinforced;
}

function tokenizeSafeCommand(rawCommand: string): { ok: true; executable: string; args: string[] } | { ok: false; error: string } {
  const trimmed = String(rawCommand || '').trim();
  if (!trimmed) return { ok: false, error: 'Escribe un comando para ejecutar.' };
  if (/[;&|`$<>()\r\n]/.test(trimmed)) {
    return {
      ok: false,
      error: 'Por seguridad no se permiten encadenamientos ni operadores de shell (; && | ` $ < >). Ejecuta un comando directo.',
    };
  }
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (quote) return { ok: false, error: 'Comillas sin cerrar en el comando.' };
  if (current) tokens.push(current);
  if (tokens.length === 0) return { ok: false, error: 'Comando vacío.' };

  const executable = tokens[0].toLowerCase().replace(/\.exe$/i, '');
  if (!DESKTOP_CLI_ALLOWED_BINARIES.has(executable)) {
    return {
      ok: false,
      error: `Comando "${tokens[0]}" no permitido en ejecución directa. Permitidos: ${Array.from(DESKTOP_CLI_ALLOWED_BINARIES).join(', ')}.`,
    };
  }
  return { ok: true, executable, args: tokens.slice(1).slice(0, 24) };
}

function runSafeDesktopProcess(
  executable: string,
  args: string[],
  cwd: string,
): Promise<{
  ok: boolean;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal: string | null;
  durationMs: number;
  timedOut: boolean;
}> {
  return new Promise((resolve) => {
    const t0 = Date.now();
    let settled = false;
    let timedOut = false;
    let timeoutTimer: NodeJS.Timeout | null = null;
    let drainTimer: NodeJS.Timeout | null = null;

    const stdoutBuf = createAsyncRollingBuffer(DESKTOP_CLI_STREAM_CAP_BYTES);
    const stderrBuf = createAsyncRollingBuffer(DESKTOP_CLI_STREAM_CAP_BYTES);

    const resolveExecutable = (): { bin: string; finalArgs: string[] } => {
      if (executable === 'piagent-cli') {
        const cli = readCliPackageVersion();
        if (cli.scriptPath && cli.scriptPath.endsWith('.cjs')) {
          return { bin: process.execPath, finalArgs: [cli.scriptPath, ...args] };
        }
        return { bin: process.execPath, finalArgs: ['--version'] };
      }
      if (executable === 'tsc') {
        const localTsc = path.resolve(process.cwd(), 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc');
        if (fs.existsSync(localTsc) && process.platform !== 'win32') {
          return { bin: localTsc, finalArgs: args };
        }
      }
      if (process.platform === 'win32' && (executable === 'npm' || executable === 'npx')) {
        return { bin: `${executable}.cmd`, finalArgs: args };
      }
      return { bin: executable, finalArgs: args };
    };

    const { bin, finalArgs } = resolveExecutable();
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(bin, finalArgs, {
        cwd,
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: false,
        windowsHide: true,
        env: {
          ...process.env,
          ...(executable === 'piagent-cli' ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
        },
      });
    } catch (err) {
      resolve({
        ok: false,
        stdout: '',
        stderr: err instanceof Error ? err.message : 'No se pudo iniciar el proceso.',
        exitCode: null,
        signal: null,
        durationMs: Date.now() - t0,
        timedOut: false,
      });
      return;
    }

    const settle = (exitCode: number | null, signal: string | null) => {
      if (settled) return;
      settled = true;
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (drainTimer) clearTimeout(drainTimer);
      child.stdout?.removeAllListeners('data');
      child.stderr?.removeAllListeners('data');
      resolve({
        ok: !timedOut && exitCode === 0 && !signal,
        stdout: stdoutBuf.toString(),
        stderr: stderrBuf.toString(),
        exitCode,
        signal,
        durationMs: Date.now() - t0,
        timedOut,
      });
    };

    child.stdout?.on('error', () => {});
    child.stderr?.on('error', () => {});
    child.stdout?.on('data', (chunk: Buffer) => stdoutBuf.push(chunk));
    child.stderr?.on('data', (chunk: Buffer) => stderrBuf.push(chunk));

    timeoutTimer = setTimeout(() => {
      timedOut = true;
      terminateChildTree(child, true);
      settle(null, 'SIGKILL');
    }, DESKTOP_CLI_TIMEOUT_MS);

    child.on('error', (err) => {
      stderrBuf.push(err instanceof Error ? err.message : String(err));
      settle(-1, null);
    });

    child.on('exit', (code, signal) => {
      drainTimer = setTimeout(() => settle(code, signal), PROCESS_EXIT_DRAIN_MS);
    });

    child.on('close', (code, signal) => {
      settle(code, signal);
    });
  });
}

function getWorkspacesBaseDir(): string {
  const base = path.resolve(process.cwd(), CLI_WORKSPACES_SUBDIR);
  try {
    fs.mkdirSync(base, { recursive: true });
  } catch {
    // ignore read-only error until write
  }
  return base;
}

function sanitizeWorkspaceId(raw: string): string {
  const slug = String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 44);
  return slug || `proyecto-${Date.now().toString(36)}`;
}

function resolveWorkspaceDir(workspaceId: string): { ok: true; dir: string; id: string } | { ok: false; error: string } {
  const cleaned = String(workspaceId || '').trim().toLowerCase();
  if (!SAFE_WORKSPACE_ID_REGEX.test(cleaned)) {
    return { ok: false, error: 'Identificador de espacio de trabajo CLI inválido.' };
  }
  const base = getWorkspacesBaseDir();
  const resolved = path.resolve(base, cleaned);
  if (!resolved.startsWith(base + path.sep)) {
    return { ok: false, error: 'Ruta de espacio de trabajo fuera del área segura.' };
  }
  return { ok: true, dir: resolved, id: cleaned };
}

function sanitizeRelativeEntryPath(rawPath: string): string | null {
  if (!rawPath || typeof rawPath !== 'string') return null;
  if (rawPath.includes('\0')) return null;

  let cleaned = rawPath
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '');

  if (!cleaned || cleaned.startsWith('/')) return null;
  if (/^[a-zA-Z]:/.test(cleaned)) return null;

  const segments = cleaned.split('/').filter((seg) => seg.length > 0 && seg !== '.');
  if (segments.length === 0) return null;
  if (segments.some((seg) => seg === '..')) return null;

  cleaned = segments.join('/');
  if (cleaned.length > 260) return null;
  return cleaned;
}

function isSensitiveRelativePath(relPosix: string): boolean {
  const base = path.posix.basename(relPosix).toLowerCase();
  const ext = path.posix.extname(base);
  if (SENSITIVE_EXTENSIONS.has(ext)) return true;
  if (base === '.npmrc' || base === '.netrc' || base === '.pypirc') return true;
  return SENSITIVE_NAME_PATTERNS.some((re) => re.test(base));
}

function isTextFilePath(relPosix: string): boolean {
  const base = path.posix.basename(relPosix).toLowerCase();
  if (
    ['dockerfile', 'makefile', 'procfile', 'readme', 'license', '.gitignore', '.env.example'].includes(
      base,
    )
  ) {
    return true;
  }
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === base.length - 1) return false;
  return TEXT_EXTENSIONS.has(base.slice(dotIdx + 1));
}

function readCliPackageVersion(): { available: boolean; version: string; scriptPath: string | null } {
  const root = process.cwd();
  const pkgPath = path.resolve(root, 'PiAgentCLI', 'package.json');
  const distPath = path.resolve(root, 'PiAgentCLI', 'dist', 'piagent-cli.cjs');
  const srcPath = path.resolve(root, 'PiAgentCLI', 'src', 'index.ts');

  let version = '1.0.0';
  let available = false;
  try {
    if (fs.existsSync(pkgPath)) {
      const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
      if (parsed?.version) version = String(parsed.version);
      available = true;
    }
  } catch {
    // ignore
  }

  const scriptPath = fs.existsSync(distPath)
    ? distPath
    : fs.existsSync(srcPath)
      ? srcPath
      : null;

  return { available: available && Boolean(scriptPath), version, scriptPath };
}

function writeFileSafelyInWorkspace(workspaceDir: string, relPosix: string, data: Buffer): boolean {
  const safeRel = sanitizeRelativeEntryPath(relPosix);
  if (!safeRel || isSensitiveRelativePath(safeRel)) return false;

  const topSeg = safeRel.split('/')[0]?.toLowerCase() || '';
  if (IGNORED_SCAN_DIRS.has(topSeg)) return false;

  const resolvedTarget = path.resolve(workspaceDir, ...safeRel.split('/'));
  if (!resolvedTarget.startsWith(workspaceDir + path.sep)) return false;

  fs.mkdirSync(path.dirname(resolvedTarget), { recursive: true });
  fs.writeFileSync(resolvedTarget, data);
  return true;
}

function scanWorkspace(workspaceDir: string): {
  fileTree: string[];
  fileCount: number;
  rawBytes: number;
  stackTags: string[];
  sourceExcerpts: string;
  extensionCounts: Record<string, number>;
} {
  const resolvedRoot = path.resolve(workspaceDir);
  const entries: Array<{ relPosix: string; absPath: string; sizeBytes: number; readable: boolean }> = [];
  const extensionCounts: Record<string, number> = {};
  let rawBytes = 0;

  const walk = (dir: string) => {
    let dirItems: fs.Dirent[];
    try {
      dirItems = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    dirItems.sort((a, b) => a.name.localeCompare(b.name));

    for (const item of dirItems) {
      if (entries.length >= MAX_ZIP_ENTRIES) return;
      const absCandidate = path.resolve(dir, item.name);
      if (!absCandidate.startsWith(resolvedRoot + path.sep)) continue;

      let lstat: fs.Stats;
      try {
        lstat = fs.lstatSync(absCandidate);
      } catch {
        continue;
      }
      if (lstat.isSymbolicLink()) continue;

      const relPosix = path.relative(resolvedRoot, absCandidate).split(path.sep).join('/');
      if (lstat.isDirectory()) {
        if (IGNORED_SCAN_DIRS.has(item.name.toLowerCase())) continue;
        walk(absCandidate);
        continue;
      }
      if (!lstat.isFile()) continue;
      if (isSensitiveRelativePath(relPosix)) continue;

      const ext = path.posix.extname(relPosix).toLowerCase().replace(/^\./, '') || 'sin-ext';
      extensionCounts[ext] = (extensionCounts[ext] || 0) + 1;
      rawBytes += lstat.size;
      entries.push({
        relPosix,
        absPath: absCandidate,
        sizeBytes: lstat.size,
        readable: isTextFilePath(relPosix),
      });
    }
  };

  walk(resolvedRoot);

  const stackSet = new Set<string>();
  const lowerNames = new Set(entries.map((e) => e.relPosix.toLowerCase()));
  if (lowerNames.has('package.json')) stackSet.add('Node.js / JS');
  if (lowerNames.has('tsconfig.json')) stackSet.add('TypeScript');
  if (entries.some((e) => /\.tsx$/i.test(e.relPosix))) stackSet.add('React');
  if (entries.some((e) => /^vite\.config\./i.test(path.posix.basename(e.relPosix)))) stackSet.add('Vite');
  if (entries.some((e) => /\.py$/i.test(e.relPosix))) stackSet.add('Python');
  if (lowerNames.has('requirements.txt') || lowerNames.has('pyproject.toml')) stackSet.add('Python Packaging');
  if (lowerNames.has('cargo.toml') || entries.some((e) => /\.rs$/i.test(e.relPosix))) stackSet.add('Rust');
  if (lowerNames.has('go.mod') || entries.some((e) => /\.go$/i.test(e.relPosix))) stackSet.add('Go');
  if (entries.some((e) => /\.html?$/i.test(e.relPosix))) stackSet.add('Web / HTML');
  if (entries.some((e) => /\.sql$/i.test(e.relPosix))) stackSet.add('SQL');
  if (entries.some((e) => /dockerfile$/i.test(e.relPosix))) stackSet.add('Docker');
  if (entries.some((e) => /\.pdf$/i.test(e.relPosix))) stackSet.add('PDF Docs');

  const priority = (rel: string): number => {
    const base = path.posix.basename(rel).toLowerCase();
    if (['package.json', 'tsconfig.json', 'requirements.txt', 'pyproject.toml', 'readme.md', 'piagent-cli-task.json'].includes(base)) return 100;
    if (['index.html', 'server.ts', 'app.tsx', 'app.ts', 'main.py', 'index.ts', 'index.js'].includes(base)) return 85;
    if (rel.startsWith('src/') || rel.startsWith('app/')) return 70;
    return 40;
  };

  const sortedReadable = entries
    .filter((e) => e.readable && e.relPosix !== 'piagent-cli-meta.json')
    .sort((a, b) => priority(b.relPosix) - priority(a.relPosix) || a.relPosix.localeCompare(b.relPosix));

  let usedChars = 0;
  const excerptBlocks: string[] = [];
  for (const item of sortedReadable) {
    if (usedChars >= MAX_CONTEXT_CHARS) break;
    try {
      const content = fs.readFileSync(item.absPath, 'utf8');
      const truncated =
        content.length > MAX_SINGLE_EXCERPT_CHARS
          ? `${content.slice(0, MAX_SINGLE_EXCERPT_CHARS)}\n... [extracto truncado]`
          : content;
      const ext = path.posix.extname(item.relPosix).replace(/^\./, '').toLowerCase() || 'text';
      const block = `#### Archivo: \`${item.relPosix}\`\n\`\`\`${ext}\n${truncated}\n\`\`\``;
      if (usedChars + block.length <= MAX_CONTEXT_CHARS) {
        excerptBlocks.push(block);
        usedChars += block.length;
      } else {
        const remaining = MAX_CONTEXT_CHARS - usedChars - 160;
        if (remaining > 500) {
          excerptBlocks.push(
            `#### Archivo: \`${item.relPosix}\` (parcial)\n\`\`\`${ext}\n${content.slice(0, remaining)}\n\`\`\``,
          );
          usedChars = MAX_CONTEXT_CHARS;
        }
        break;
      }
    } catch {
      // skip unreadable
    }
  }

  return {
    fileTree: entries.map((e) => e.relPosix).slice(0, 220),
    fileCount: entries.length,
    rawBytes,
    stackTags: Array.from(stackSet),
    sourceExcerpts: excerptBlocks.join('\n\n'),
    extensionCounts,
  };
}

function saveWorkspaceMeta(workspaceDir: string, meta: CliWorkspaceMeta): void {
  try {
    fs.writeFileSync(
      path.resolve(workspaceDir, 'piagent-cli-meta.json'),
      JSON.stringify(meta, null, 2),
      'utf8',
    );
  } catch {
    // non-fatal
  }
}

function listExistingWorkspaces(): CliWorkspaceMeta[] {
  const base = getWorkspacesBaseDir();
  if (!fs.existsSync(base)) return [];
  const items: CliWorkspaceMeta[] = [];

  for (const name of fs.readdirSync(base)) {
    const check = resolveWorkspaceDir(name);
    if (!check.ok) continue;
    try {
      const stat = fs.lstatSync(check.dir);
      if (!stat.isDirectory() || stat.isSymbolicLink()) continue;
      const metaPath = path.resolve(check.dir, 'piagent-cli-meta.json');
      if (fs.existsSync(metaPath)) {
        const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as CliWorkspaceMeta;
        if (parsed && typeof parsed.workspaceId === 'string') {
          items.push(parsed);
          continue;
        }
      }
      const scan = scanWorkspace(check.dir);
      items.push({
        workspaceId: check.id,
        projectName: check.id,
        mode: 'update',
        fileCount: scan.fileCount,
        rawBytes: scan.rawBytes,
        stackTags: scan.stackTags,
        updatedAt: Math.round(stat.mtimeMs),
      });
    } catch {
      // ignore corrupted workspace entry
    }
  }

  return items.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 25);
}

interface AsyncRollingBuffer {
  push: (chunk: Buffer | string) => void;
  toString: () => string;
  readonly totalBytes: number;
  readonly truncated: boolean;
}

/**
 * Bounded event-driven byte buffer that drains stdout/stderr continuously without
 * blocking the event loop, overflowing OS pipes, or corrupting multi-byte UTF-8.
 */
function createAsyncRollingBuffer(maxBytes: number): AsyncRollingBuffer {
  const chunks: Buffer[] = [];
  let retainedBytes = 0;
  let totalBytes = 0;
  let truncated = false;

  const push = (raw: Buffer | string) => {
    const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw, 'utf8');
    if (buf.byteLength === 0) return;
    totalBytes += buf.byteLength;

    if (buf.byteLength >= maxBytes) {
      chunks.length = 0;
      chunks.push(buf.subarray(buf.byteLength - maxBytes));
      retainedBytes = maxBytes;
      truncated = true;
      return;
    }

    chunks.push(buf);
    retainedBytes += buf.byteLength;

    while (retainedBytes > maxBytes && chunks.length > 0) {
      const overflow = retainedBytes - maxBytes;
      const head = chunks[0];
      if (head.byteLength <= overflow) {
        chunks.shift();
        retainedBytes -= head.byteLength;
      } else {
        chunks[0] = head.subarray(overflow);
        retainedBytes -= overflow;
      }
      truncated = true;
    }
  };

  return {
    push,
    toString: () => (chunks.length === 0 ? '' : Buffer.concat(chunks, retainedBytes).toString('utf8')),
    get totalBytes() {
      return totalBytes;
    },
    get truncated() {
      return truncated;
    },
  };
}

function terminateChildTree(child: ReturnType<typeof spawn>, force = false): void {
  const pid = child.pid;
  try {
    if (!child.killed) {
      child.kill(force ? 'SIGKILL' : 'SIGTERM');
    }
  } catch {
    // ignore already-exited child
  }
  if (force && process.platform === 'win32' && typeof pid === 'number' && pid > 0) {
    try {
      execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => {});
    } catch {
      // ignore missing taskkill
    }
  }
}

function runNonBlockingJsSyntaxCheck(absFilePath: string): Promise<{
  ok: boolean;
  message: string;
}> {
  return new Promise((resolve) => {
    let settled = false;
    let exited = false;
    let drainTimer: NodeJS.Timeout | null = null;
    let killTimer: NodeJS.Timeout | null = null;
    let timeoutTimer: NodeJS.Timeout | null = null;

    const stdoutBuf = createAsyncRollingBuffer(SYNTAX_CHECK_STREAM_CAP_BYTES);
    const stderrBuf = createAsyncRollingBuffer(SYNTAX_CHECK_STREAM_CAP_BYTES);

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(process.execPath, ['--check', absFilePath], {
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: false,
        windowsHide: true,
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: '1',
        },
      });
    } catch (err) {
      resolve({
        ok: false,
        message: err instanceof Error ? err.message : 'No se pudo iniciar la validación sintáctica.',
      });
      return;
    }

    const cleanup = () => {
      if (drainTimer) {
        clearTimeout(drainTimer);
        drainTimer = null;
      }
      if (timeoutTimer) {
        clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
      child.stdout?.removeAllListeners('data');
      child.stderr?.removeAllListeners('data');
    };

    const settle = (result: { ok: boolean; message: string }) => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        child.stdout?.destroy();
      } catch {
        // ignore
      }
      try {
        child.stderr?.destroy();
      } catch {
        // ignore
      }
      resolve(result);
    };

    const buildErrorMessage = (fallback: string): string => {
      const stderrText = stderrBuf.toString().trim();
      const firstLine = stderrText.split(/\r?\n/).find((line) => line.trim().length > 0);
      return firstLine ? firstLine.trim().slice(0, 320) : fallback;
    };

    // Always attach error handlers so EPIPE / stream errors never crash or freeze the server.
    child.stdout?.on('error', () => {});
    child.stderr?.on('error', () => {});

    // Continuous event-driven draining keeps OS pipes clear and prevents child deadlocks.
    child.stdout?.on('data', (chunk: Buffer) => {
      stdoutBuf.push(chunk);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderrBuf.push(chunk);
    });

    timeoutTimer = setTimeout(() => {
      if (settled) return;
      terminateChildTree(child, false);
      if (!exited) {
        killTimer = setTimeout(() => {
          killTimer = null;
          if (!exited) {
            terminateChildTree(child, true);
          }
        }, PROCESS_KILL_GRACE_MS);
        killTimer.unref?.();
      }
      settle({
        ok: false,
        message: `Tiempo límite excedido (${SYNTAX_CHECK_TIMEOUT_MS} ms) validando sintaxis JavaScript.`,
      });
    }, SYNTAX_CHECK_TIMEOUT_MS);

    child.on('error', (err) => {
      exited = true;
      if (killTimer) {
        clearTimeout(killTimer);
        killTimer = null;
      }
      settle({
        ok: false,
        message: err instanceof Error ? err.message : 'Error ejecutando el proceso de validación.',
      });
    });

    child.on('exit', (code, signal) => {
      exited = true;
      if (killTimer) {
        clearTimeout(killTimer);
        killTimer = null;
      }
      if (settled) return;
      // Allow a brief window for final buffered chunks on 'close', without hanging if a pipe stays open.
      drainTimer = setTimeout(() => {
        if (code === 0 && !signal) {
          settle({ ok: true, message: '' });
        } else {
          settle({
            ok: false,
            message: buildErrorMessage(
              signal
                ? `Validación interrumpida por señal (${signal}).`
                : 'Error de sintaxis JavaScript.',
            ),
          });
        }
      }, PROCESS_EXIT_DRAIN_MS);
    });

    child.on('close', (code, signal) => {
      if (!exited) exited = true;
      if (code === 0 && !signal) {
        settle({ ok: true, message: '' });
      } else {
        settle({
          ok: false,
          message: buildErrorMessage(
            signal
              ? `Validación interrumpida por señal (${signal}).`
              : 'Error de sintaxis JavaScript.',
          ),
        });
      }
    });
  });
}

async function runSafeSyntaxValidation(workspaceDir: string): Promise<{
  checkedFiles: number;
  issues: CliValidationIssue[];
}> {
  const resolvedRoot = path.resolve(workspaceDir);
  const issues: CliValidationIssue[] = [];
  const jsonTargets: Array<{ absPath: string; relPosix: string }> = [];
  const jsTargets: Array<{ absPath: string; relPosix: string }> = [];
  let discoveredCount = 0;

  const walk = async (dir: string): Promise<void> => {
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (discoveredCount >= MAX_SYNTAX_CHECK_FILES) return;
      const absCandidate = path.resolve(dir, entry.name);
      if (!absCandidate.startsWith(resolvedRoot + path.sep)) continue;
      let lstat: fs.Stats;
      try {
        lstat = await fs.promises.lstat(absCandidate);
      } catch {
        continue;
      }
      if (lstat.isSymbolicLink()) continue;
      if (lstat.isDirectory()) {
        if (IGNORED_SCAN_DIRS.has(entry.name.toLowerCase())) continue;
        await walk(absCandidate);
        continue;
      }
      if (!lstat.isFile()) continue;

      const relPosix = path.relative(resolvedRoot, absCandidate).split(path.sep).join('/');
      const ext = path.posix.extname(relPosix).toLowerCase();

      if (ext === '.json') {
        discoveredCount += 1;
        jsonTargets.push({ absPath: absCandidate, relPosix });
      } else if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
        discoveredCount += 1;
        jsTargets.push({ absPath: absCandidate, relPosix });
      }
    }
  };

  await walk(resolvedRoot);

  // Validate JSON files asynchronously without blocking the event loop
  for (const target of jsonTargets) {
    try {
      const content = await fs.promises.readFile(target.absPath, 'utf8');
      JSON.parse(content);
    } catch (err) {
      issues.push({
        file: target.relPosix,
        kind: 'json',
        message: err instanceof Error ? err.message : 'JSON inválido.',
      });
    }
  }

  // Validate JS/MJS/CJS files with bounded concurrency via non-blocking event-driven spawn buffers
  let cursor = 0;
  const workerCount = Math.min(SYNTAX_CHECK_CONCURRENCY, jsTargets.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < jsTargets.length) {
      const index = cursor;
      cursor += 1;
      const target = jsTargets[index];
      const result = await runNonBlockingJsSyntaxCheck(target.absPath);
      if (!result.ok) {
        issues.push({
          file: target.relPosix,
          kind: 'js_syntax',
          message: result.message || 'Error de sintaxis JavaScript.',
        });
      }
    }
  });
  await Promise.all(workers);

  return { checkedFiles: jsonTargets.length + jsTargets.length, issues };
}

function buildCliTaskRecipe(params: {
  projectName: string;
  objective: string;
  assignedRoleTitle: string;
  workspaceId: string;
  mode: 'scratch' | 'update';
  fileTree: string[];
  sharedMemories?: SharedCliMemoryRecord[];
}): string {
  return JSON.stringify(
    {
      runner: 'PiAgentCLI',
      piAgentVersion: PIAGENT_VERSION,
      workspaceId: params.workspaceId,
      projectName: params.projectName,
      mode: params.mode,
      assignedBy: 'Supervisor PiAgent',
      assignedRole: params.assignedRoleTitle,
      objective: params.objective,
      fileCount: params.fileTree.length,
      sharedMemorySync: true,
      sharedMemories: (params.sharedMemories || []).map((m) => ({
        id: m.id,
        title: m.title,
        category: m.category,
        content: m.content.slice(0, 420),
      })),
      generatedAt: new Date().toISOString(),
    },
    null,
    2,
  );
}

export function registerBoardroomCliRoutes(
  app: express.Express,
  requireAuthScope: (req: express.Request, res: express.Response) => string | null,
): void {
  // Status of PiAgentCLI integration & existing CLI workspaces
  app.get('/api/boardroom/cli/status', (req, res) => {
    const userScope = requireAuthScope(req, res);
    if (!userScope) return;
    const cli = readCliPackageVersion();
    const workspaces = listExistingWorkspaces();
    const sharedMemories = getSharedMemoriesFromVault(userScope);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      cliAvailable: cli.available,
      cliVersion: cli.version,
      piAgentVersion: PIAGENT_VERSION,
      workspacesDirName: CLI_WORKSPACES_SUBDIR,
      sharedMemoriesCount: sharedMemories.length,
      allowedCommands: Array.from(DESKTOP_CLI_ALLOWED_BINARIES),
      workspaces,
    });
  });

  // Safe authenticated desktop/CLI process runner with shared bidirectional memory
  app.post('/api/desktop/cli/run', async (req, res) => {
    const userScope = requireAuthScope(req, res);
    if (!userScope) return;

    const body = (req.body || {}) as {
      command?: string;
      workspaceId?: string;
      saveToMemory?: boolean;
      contextNote?: string;
    };

    const parsed = tokenizeSafeCommand(String(body.command || ''));
    if (!parsed.ok) {
      res.status(400).json({ ok: false, error: parsed.error });
      return;
    }

    let cwd = path.resolve(process.cwd());
    let activeWorkspaceId: string | undefined;
    if (body.workspaceId && String(body.workspaceId).trim()) {
      const wsCheck = resolveWorkspaceDir(String(body.workspaceId));
      if (!wsCheck.ok) {
        res.status(400).json({ ok: false, error: wsCheck.error });
        return;
      }
      if (fs.existsSync(wsCheck.dir)) {
        cwd = wsCheck.dir;
        activeWorkspaceId = wsCheck.id;
      }
    }

    const sharedMemories = getSharedMemoriesFromVault(userScope);
    const result = await runSafeDesktopProcess(parsed.executable, parsed.args, cwd);

    let learnedMemories: SharedCliMemoryRecord[] = [];
    if (body.saveToMemory !== false) {
      const outSnippet = (result.stdout || result.stderr || '').trim().slice(0, 900);
      if (outSnippet || result.ok) {
        learnedMemories = appendLearnedMemoriesToVault(userScope, [
          {
            title: `CLI · ${parsed.executable} ${parsed.args.slice(0, 2).join(' ')}`.trim().slice(0, 110),
            content: [
              `Comando ejecutado: ${String(body.command || '').trim()}`,
              activeWorkspaceId ? `Workspace: ${activeWorkspaceId}` : 'Directorio: raíz del proyecto',
              `Estado: ${result.ok ? 'ÉXITO' : `ERROR (exit ${result.exitCode ?? 'timeout'})`} · ${result.durationMs} ms`,
              body.contextNote ? `Contexto: ${String(body.contextNote).trim().slice(0, 240)}` : '',
              outSnippet ? `Salida:\n${outSnippet}` : '',
            ]
              .filter(Boolean)
              .join('\n'),
            category: 'workflow',
            tags: ['desktop-cli', parsed.executable, ...(activeWorkspaceId ? [activeWorkspaceId] : [])],
          },
        ]);
      }
    }

    res.json({
      ok: result.ok,
      command: String(body.command || '').trim(),
      executable: parsed.executable,
      workspaceId: activeWorkspaceId || null,
      stdout: result.stdout,
      stderr: result.stderr,
      exitCode: result.exitCode,
      signal: result.signal,
      durationMs: result.durationMs,
      timedOut: result.timedOut,
      sharedMemoriesCount: sharedMemories.length,
      learnedMemories,
    });
  });

  // Prepare/ingest workspace from scratch, full ZIP, or arbitrary files of ANY format
  app.post('/api/boardroom/cli/prepare', async (req, res) => {
    const userScope = requireAuthScope(req, res);
    if (!userScope) return;

    try {
      const body = (req.body || {}) as {
        projectName?: string;
        existingWorkspaceId?: string;
        objective?: string;
        mode?: 'scratch' | 'update';
        uploadedZipBase64?: string;
        uploadedZipName?: string;
        uploadedFiles?: Array<{
          name?: string;
          relativePath?: string;
          textContent?: string;
          contentBase64?: string;
        }>;
      };

      const projectName = String(body.projectName || 'Proyecto PiAgentCLI').trim().slice(0, 120);
      const mode: 'scratch' | 'update' = body.mode === 'update' ? 'update' : 'scratch';
      const objective = String(body.objective || '').trim().slice(0, 8000);

      let targetId = '';
      if (body.existingWorkspaceId && mode === 'update') {
        const existingCheck = resolveWorkspaceDir(body.existingWorkspaceId);
        if (!existingCheck.ok) {
          res.status(400).json({ ok: false, error: existingCheck.error });
          return;
        }
        targetId = existingCheck.id;
      } else {
        targetId = sanitizeWorkspaceId(projectName);
        if (mode === 'scratch') {
          const check = resolveWorkspaceDir(targetId);
          if (check.ok && fs.existsSync(check.dir)) {
            targetId = `${targetId.slice(0, 36)}-${Date.now().toString(36).slice(-5)}`;
          }
        }
      }

      const wsCheck = resolveWorkspaceDir(targetId);
      if (!wsCheck.ok) {
        res.status(400).json({ ok: false, error: wsCheck.error });
        return;
      }

      fs.mkdirSync(wsCheck.dir, { recursive: true });

      let importedFromZip = 0;
      let importedFiles = 0;
      const skippedEntries: string[] = [];

      // 1) Extract uploaded complete ZIP project safely
      if (typeof body.uploadedZipBase64 === 'string' && body.uploadedZipBase64.trim()) {
        const rawB64 = body.uploadedZipBase64.replace(/^data:[^;]+;base64,/i, '').trim();
        const approxBytes = Math.ceil((rawB64.length * 3) / 4);
        if (approxBytes > MAX_ZIP_UPLOAD_BYTES) {
          res.status(413).json({
            ok: false,
            error: 'El proyecto ZIP excede el límite permitido de 20 MB.',
          });
          return;
        }

        const zipBuf = Buffer.from(rawB64, 'base64');
        let zip: JSZip;
        try {
          zip = await JSZip.loadAsync(zipBuf);
        } catch {
          res.status(400).json({
            ok: false,
            error: 'El archivo ZIP subido está dañado o no es un archivo ZIP válido.',
          });
          return;
        }

        const fileObjs = Object.values(zip.files).filter((entry) => !entry.dir);
        if (fileObjs.length > MAX_ZIP_ENTRIES) {
          res.status(400).json({
            ok: false,
            error: `El ZIP supera el máximo de ${MAX_ZIP_ENTRIES} archivos.`,
          });
          return;
        }

        let totalUncompressed = 0;
        for (const entry of fileObjs) {
          const safePath = sanitizeRelativeEntryPath(entry.name);
          if (!safePath) {
            skippedEntries.push(entry.name);
            continue;
          }
          if (isSensitiveRelativePath(safePath)) {
            skippedEntries.push(safePath);
            continue;
          }
          const topSeg = safePath.split('/')[0]?.toLowerCase() || '';
          if (IGNORED_SCAN_DIRS.has(topSeg)) {
            skippedEntries.push(safePath);
            continue;
          }

          const contentBuf = await entry.async('nodebuffer');
          totalUncompressed += contentBuf.byteLength;
          if (contentBuf.byteLength > MAX_SINGLE_FILE_BYTES || totalUncompressed > MAX_UNCOMPRESSED_BYTES) {
            res.status(413).json({
              ok: false,
              error: 'El contenido descomprimido del ZIP excede el límite de seguridad (50 MB).',
            });
            return;
          }

          if (writeFileSafelyInWorkspace(wsCheck.dir, safePath, contentBuf)) {
            importedFromZip += 1;
          } else {
            skippedEntries.push(safePath);
          }
        }
      }

      // 2) Ingest any individual files of ANY format
      if (Array.isArray(body.uploadedFiles)) {
        const list = body.uploadedFiles.slice(0, MAX_INDIVIDUAL_FILES);
        for (const f of list) {
          const targetName = f?.relativePath || f?.name || '';
          const safePath = sanitizeRelativeEntryPath(targetName);
          if (!safePath || isSensitiveRelativePath(safePath)) {
            if (targetName) skippedEntries.push(targetName);
            continue;
          }

          let fileBuf: Buffer | null = null;
          if (typeof f.contentBase64 === 'string' && f.contentBase64.trim()) {
            const cleanB64 = f.contentBase64.replace(/^data:[^;]+;base64,/i, '').trim();
            fileBuf = Buffer.from(cleanB64, 'base64');
          } else if (typeof f.textContent === 'string') {
            fileBuf = Buffer.from(f.textContent, 'utf8');
          }

          if (!fileBuf) continue;
          if (fileBuf.byteLength > MAX_SINGLE_FILE_BYTES) {
            skippedEntries.push(safePath);
            continue;
          }

          if (writeFileSafelyInWorkspace(wsCheck.dir, safePath, fileBuf)) {
            importedFiles += 1;
          }
        }
      }

      const scan = scanWorkspace(wsCheck.dir);
      const cli = readCliPackageVersion();

      const meta: CliWorkspaceMeta = {
        workspaceId: wsCheck.id,
        projectName,
        mode,
        fileCount: scan.fileCount,
        rawBytes: scan.rawBytes,
        stackTags: scan.stackTags,
        updatedAt: Date.now(),
      };
      saveWorkspaceMeta(wsCheck.dir, meta);

      const sharedAll = getSharedMemoriesFromVault(userScope);
      const relevantShared = selectRelevantSharedMemories(sharedAll, `${projectName} ${objective}`);

      const cliRecipe = buildCliTaskRecipe({
        projectName,
        objective,
        assignedRoleTitle: 'Pendiente de asignación por Supervisor PiAgent',
        workspaceId: wsCheck.id,
        mode,
        fileTree: scan.fileTree,
        sharedMemories: relevantShared,
      });
      writeFileSafelyInWorkspace(wsCheck.dir, 'piagent-cli-task.json', Buffer.from(cliRecipe, 'utf8'));

      const learnedMemories = appendLearnedMemoriesToVault(userScope, [
        {
          title: `Proyecto CLI · ${projectName}`,
          content: [
            `Workspace: ${wsCheck.id} (modo ${mode === 'update' ? 'actualización' : 'desde cero'}).`,
            `Archivos indexados: ${scan.fileCount}. Stack: ${scan.stackTags.join(', ') || 'General'}.`,
            objective ? `Objetivo: ${objective.slice(0, 600)}` : '',
          ]
            .filter(Boolean)
            .join('\n'),
          category: 'project',
          tags: [wsCheck.id, ...scan.stackTags.map((t) => t.toLowerCase()).slice(0, 4)],
        },
      ]);

      res.json({
        ok: true,
        workspaceId: wsCheck.id,
        projectName,
        mode,
        cliAvailable: cli.available,
        cliVersion: cli.version,
        importedFromZip,
        importedFiles,
        skippedCount: skippedEntries.length,
        fileCount: scan.fileCount,
        rawBytes: scan.rawBytes,
        stackTags: scan.stackTags,
        extensionCounts: scan.extensionCounts,
        fileTree: scan.fileTree,
        sourceExcerpts: scan.sourceExcerpts,
        sharedMemoriesCount: relevantShared.length,
        learnedMemories,
        downloadUrl: `/api/boardroom/cli/workspace/${encodeURIComponent(wsCheck.id)}/download`,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'No se pudo preparar el espacio de trabajo de PiAgentCLI.',
      });
    }
  });

  // Apply files generated/updated by the assigned specialist role into the CLI workspace
  app.post('/api/boardroom/cli/apply', async (req, res) => {
    const userScope = requireAuthScope(req, res);
    if (!userScope) return;

    try {
      const body = (req.body || {}) as {
        workspaceId?: string;
        projectName?: string;
        objective?: string;
        assignedRoleTitle?: string;
        mode?: 'scratch' | 'update';
        files?: Array<{ path?: string; content?: string }>;
      };

      const wsCheck = resolveWorkspaceDir(String(body.workspaceId || ''));
      if (!wsCheck.ok) {
        res.status(400).json({ ok: false, error: wsCheck.error });
        return;
      }

      fs.mkdirSync(wsCheck.dir, { recursive: true });
      const incomingFiles = Array.isArray(body.files) ? body.files.slice(0, MAX_APPLY_FILES) : [];
      const appliedPaths: string[] = [];
      const skippedPaths: string[] = [];

      for (const file of incomingFiles) {
        const rel = sanitizeRelativeEntryPath(String(file?.path || ''));
        if (!rel || isSensitiveRelativePath(rel) || typeof file?.content !== 'string') {
          if (file?.path) skippedPaths.push(String(file.path));
          continue;
        }
        const buf = Buffer.from(file.content, 'utf8');
        if (buf.byteLength > MAX_SINGLE_FILE_BYTES) {
          skippedPaths.push(rel);
          continue;
        }
        if (writeFileSafelyInWorkspace(wsCheck.dir, rel, buf)) {
          appliedPaths.push(rel);
        } else {
          skippedPaths.push(rel);
        }
      }

      const assignedRoleTitle = String(body.assignedRoleTitle || 'Especialista PiAgent').trim();
      const projectName = String(body.projectName || wsCheck.id).trim();
      const mode: 'scratch' | 'update' = body.mode === 'update' ? 'update' : 'scratch';
      const scanBeforeRecipe = scanWorkspace(wsCheck.dir);

      const sharedAll = getSharedMemoriesFromVault(userScope);
      const relevantShared = selectRelevantSharedMemories(
        sharedAll,
        `${projectName} ${assignedRoleTitle} ${String(body.objective || '')}`,
      );

      const recipe = buildCliTaskRecipe({
        projectName,
        objective: String(body.objective || '').trim().slice(0, 8000),
        assignedRoleTitle,
        workspaceId: wsCheck.id,
        mode,
        fileTree: scanBeforeRecipe.fileTree,
        sharedMemories: relevantShared,
      });
      writeFileSafelyInWorkspace(wsCheck.dir, 'piagent-cli-task.json', Buffer.from(recipe, 'utf8'));

      const validation = await runSafeSyntaxValidation(wsCheck.dir);
      const finalScan = scanWorkspace(wsCheck.dir);

      const meta: CliWorkspaceMeta = {
        workspaceId: wsCheck.id,
        projectName,
        mode,
        assignedRoleTitle,
        fileCount: finalScan.fileCount,
        rawBytes: finalScan.rawBytes,
        stackTags: finalScan.stackTags,
        updatedAt: Date.now(),
      };
      saveWorkspaceMeta(wsCheck.dir, meta);

      const learnedMemories = appendLearnedMemoriesToVault(userScope, [
        {
          title: `CLI Aprendizaje · ${projectName}`,
          content: [
            `Rol ejecutor: ${assignedRoleTitle}.`,
            `Archivos actualizados/creados (${appliedPaths.length}): ${appliedPaths.slice(0, 14).join(', ') || 'ninguno'}.`,
            `Validación sintáctica: ${validation.checkedFiles} revisados · ${validation.issues.length} alerta(s).`,
            validation.issues.length > 0
              ? `Hallazgos: ${validation.issues.slice(0, 4).map((i) => `${i.file}: ${i.message}`).join(' | ')}`
              : 'Sin errores sintácticos detectados.',
            `Stack: ${finalScan.stackTags.join(', ') || 'General'}.`,
          ].join('\n'),
          category: 'knowledge',
          tags: [wsCheck.id, 'cli-build', ...finalScan.stackTags.map((t) => t.toLowerCase()).slice(0, 4)],
        },
      ]);

      res.json({
        ok: true,
        workspaceId: wsCheck.id,
        projectName,
        assignedRoleTitle,
        appliedCount: appliedPaths.length,
        appliedPaths,
        skippedCount: skippedPaths.length,
        totalFiles: finalScan.fileCount,
        rawBytes: finalScan.rawBytes,
        stackTags: finalScan.stackTags,
        validation,
        sharedMemoriesCount: relevantShared.length,
        learnedMemories,
        downloadUrl: `/api/boardroom/cli/workspace/${encodeURIComponent(wsCheck.id)}/download`,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'No se pudieron aplicar los archivos en el espacio de trabajo CLI.',
      });
    }
  });

  // Safe syntax & JSON validation on an existing CLI workspace
  app.post('/api/boardroom/cli/workspace/:workspaceId/validate', async (req, res) => {
    if (!requireAuthScope(req, res)) return;
    const wsCheck = resolveWorkspaceDir(req.params.workspaceId);
    if (!wsCheck.ok) {
      res.status(400).json({ ok: false, error: wsCheck.error });
      return;
    }
    if (!fs.existsSync(wsCheck.dir)) {
      res.status(404).json({ ok: false, error: 'Espacio de trabajo CLI no encontrado.' });
      return;
    }
    try {
      const validation = await runSafeSyntaxValidation(wsCheck.dir);
      res.json({ ok: true, workspaceId: wsCheck.id, ...validation });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'No se pudo completar la validación sintáctica del espacio de trabajo.',
      });
    }
  });

  // Download a finished/updated CLI workspace as an optimized ZIP archive
  app.get('/api/boardroom/cli/workspace/:workspaceId/download', async (req, res) => {
    if (!requireAuthScope(req, res)) return;
    const wsCheck = resolveWorkspaceDir(req.params.workspaceId);
    if (!wsCheck.ok) {
      res.status(400).json({ ok: false, error: wsCheck.error });
      return;
    }
    if (!fs.existsSync(wsCheck.dir)) {
      res.status(404).json({ ok: false, error: 'Espacio de trabajo CLI no encontrado.' });
      return;
    }

    try {
      const zip = new JSZip();
      const resolvedRoot = path.resolve(wsCheck.dir);
      let fileCount = 0;

      const addDir = (dir: string) => {
        for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
          const abs = path.resolve(dir, item.name);
          if (!abs.startsWith(resolvedRoot + path.sep)) continue;
          const lstat = fs.lstatSync(abs);
          if (lstat.isSymbolicLink()) continue;
          const relPosix = path.relative(resolvedRoot, abs).split(path.sep).join('/');
          if (lstat.isDirectory()) {
            if (IGNORED_SCAN_DIRS.has(item.name.toLowerCase())) continue;
            addDir(abs);
            continue;
          }
          if (!lstat.isFile() || isSensitiveRelativePath(relPosix)) continue;
          const buf = fs.readFileSync(abs);
          zip.file(relPosix, buf, { compression: 'DEFLATE', compressionOptions: { level: 9 } });
          fileCount += 1;
        }
      };

      addDir(resolvedRoot);
      const buffer = await zip.generateAsync({
        type: 'nodebuffer',
        compression: 'DEFLATE',
        compressionOptions: { level: 9 },
      });
      const filename = `${wsCheck.id}-piagentcli-v${PIAGENT_VERSION}.zip`;

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Content-Length', String(buffer.byteLength));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Pi-Cli-Files', String(fileCount));
      res.setHeader('X-Pi-Cli-Filename', filename);
      res.status(200).send(buffer);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'No se pudo generar el ZIP del proyecto CLI.',
      });
    }
  });
}

import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

export type LocalModelSource =
  | 'gguf'
  | 'safetensors'
  | 'ollama-disk'
  | 'ollama-live'
  | 'lmstudio-live'
  | 'llama-server-live'
  | 'koboldcpp-live';

export interface LocalModelEntry {
  id: string;
  name: string;
  displayName: string;
  source: LocalModelSource;
  runtimeLabel: string;
  filePath?: string;
  directoryLabel?: string;
  sizeBytes?: number;
  architecture?: string;
  quantization?: string;
  parameterSize?: string;
  ollamaTag?: string;
  liveBaseUrl?: string;
  canActivateDirectly: boolean;
  modifiedAt?: number;
}

export interface LocalRuntimeStatus {
  id: 'ollama' | 'lmstudio' | 'llama-server' | 'koboldcpp';
  label: string;
  baseUrl: string;
  online: boolean;
  executableFound: boolean;
  modelsCount: number;
  version?: string;
}

export interface LocalModelScanResult {
  ok: boolean;
  scannedAt: number;
  scannedDirs: string[];
  invalidDirs: Array<{ path: string; reason: string }>;
  runtimes: LocalRuntimeStatus[];
  models: LocalModelEntry[];
  managedServer: {
    running: boolean;
    modelName?: string;
    filePath?: string;
    baseUrl?: string;
  };
}

export interface LocalModelActivationRequest {
  source: LocalModelSource;
  filePath?: string;
  modelName?: string;
  liveBaseUrl?: string;
  preferredRunner?: 'auto' | 'llama-server' | 'ollama';
  customDirs?: string[];
}

export interface LocalModelActivationResult {
  ok: boolean;
  provider?: 'ollama' | 'webservice';
  platform?: 'openai-compat' | 'lmstudio';
  baseUrl?: string;
  model?: string;
  runner?: string;
  message?: string;
  error?: string;
}

const MAX_SCAN_DEPTH = 6;
const MAX_FS_ENTRIES_PER_ROOT = 25000;
const GGUF_HEADER_READ_BYTES = 131072; // 128 KB max header read

const SKIP_SCAN_DIR_NAMES = new Set([
  'node_modules',
  '.git',
  '__pycache__',
  '.venv',
  'venv',
  '$recycle.bin',
  'system volume information',
  'recovery',
  'perflogs',
  'windows',
  'program files',
  'program files (x86)',
  'windowsapps',
  'msocache',
  'intel',
  'amd',
  'nvidia',
  '.vscode',
  '.cargo',
  '.rustup',
]);

const GGUF_FILE_TYPES: Record<number, string> = {
  0: 'F32',
  1: 'F16',
  2: 'Q4_0',
  3: 'Q4_1',
  7: 'Q8_0',
  8: 'Q5_0',
  9: 'Q5_1',
  10: 'Q2_K',
  11: 'Q3_K_S',
  12: 'Q3_K_M',
  13: 'Q3_K_L',
  14: 'Q4_K_S',
  15: 'Q4_K_M',
  16: 'Q5_K_S',
  17: 'Q5_K_M',
  18: 'Q6_K',
  19: 'IQ2_XXS',
  20: 'IQ2_XS',
  21: 'IQ3_XXS',
  22: 'IQ1_S',
  23: 'IQ4_NL',
  24: 'IQ3_S',
  25: 'IQ2_S',
  26: 'IQ4_XS',
  27: 'I8',
  28: 'I16',
  29: 'I32',
  30: 'I64',
  31: 'F64',
  32: 'IQ1_M',
  33: 'BF16',
};

let managedLlamaProcess: ChildProcess | null = null;
let managedLlamaInfo: {
  modelName: string;
  filePath: string;
  baseUrl: string;
  port: number;
} | null = null;

export function getManagedLlamaServerStatus() {
  if (!managedLlamaProcess || managedLlamaProcess.killed || !managedLlamaInfo) {
    return { running: false };
  }
  return {
    running: true,
    modelName: managedLlamaInfo.modelName,
    filePath: managedLlamaInfo.filePath,
    baseUrl: managedLlamaInfo.baseUrl,
  };
}

export function stopManagedLlamaServer(): { ok: boolean; stopped: boolean } {
  const hadProcess = Boolean(managedLlamaProcess && !managedLlamaProcess.killed);
  if (managedLlamaProcess && !managedLlamaProcess.killed) {
    try {
      managedLlamaProcess.kill('SIGTERM');
    } catch {
      // ignore
    }
  }
  managedLlamaProcess = null;
  managedLlamaInfo = null;
  return { ok: true, stopped: hadProcess };
}

function normalizeUserInputPath(raw: string): string {
  let clean = (raw || '').trim();
  if (
    (clean.startsWith('"') && clean.endsWith('"')) ||
    (clean.startsWith("'") && clean.endsWith("'"))
  ) {
    clean = clean.slice(1, -1).trim();
  }
  // Normalize Windows drive root like "D:" -> "D:\\"
  if (/^[a-zA-Z]:$/.test(clean)) {
    clean = `${clean}\\`;
  }
  return clean;
}

function isSensitiveOrSystemDirectory(resolvedDir: string): boolean {
  const normalized = resolvedDir.replace(/\\/g, '/').toLowerCase();
  // Block root "/" on Linux/macOS (too broad), but ALLOW Windows drive roots like "C:/" or "D:/"
  // since directory traversal explicitly skips OS folders (Windows, Program Files, $Recycle.Bin, etc.).
  if (normalized === '/') {
    return true;
  }
  const blockedPrefixes = [
    '/etc',
    '/proc',
    '/sys',
    '/dev',
    '/bin',
    '/sbin',
    '/usr',
    '/boot',
    '/root/.ssh',
    'c:/windows',
    'c:/program files/windows',
    'c:/$recycle.bin',
    'c:/system volume information',
  ];
  for (const prefix of blockedPrefixes) {
    if (normalized === prefix || normalized.startsWith(`${prefix}/`)) {
      return true;
    }
  }
  const sensitiveSegments = ['/.ssh', '/.gnupg', '/.aws', '/.kube'];
  if (sensitiveSegments.some((seg) => normalized.includes(seg))) {
    return true;
  }
  return false;
}

export function validateScanTarget(
  rawTarget: string,
):
  | { ok: true; kind: 'dir' | 'file'; path: string }
  | { ok: false; reason: string } {
  const clean = normalizeUserInputPath(rawTarget);
  if (!clean || clean.includes('\0') || clean.length > 420) {
    return { ok: false, reason: 'Ruta vacía o inválida.' };
  }
  if (!path.isAbsolute(clean)) {
    return { ok: false, reason: 'Usa una ruta absoluta local (ej. D:\\Modelos o D:\\modelo.gguf).' };
  }
  let realTarget: string;
  try {
    realTarget = fs.realpathSync(clean);
  } catch {
    return { ok: false, reason: 'La ruta no existe en este equipo.' };
  }
  let stat: fs.Stats;
  try {
    stat = fs.statSync(realTarget);
  } catch {
    return { ok: false, reason: 'No se pudo acceder a la ruta indicada.' };
  }
  if (stat.isFile()) {
    if (isSensitiveOrSystemDirectory(path.dirname(realTarget))) {
      return { ok: false, reason: 'Ubicación protegida del sistema no permitida.' };
    }
    const lower = realTarget.toLowerCase();
    if (!lower.endsWith('.gguf') && !lower.endsWith('.safetensors')) {
      return {
        ok: false,
        reason: 'Archivo directo no reconocido. Selecciona una carpeta o un archivo .gguf / .safetensors.',
      };
    }
    return { ok: true, kind: 'file', path: realTarget };
  }
  if (!stat.isDirectory()) {
    return { ok: false, reason: 'La ruta indicada no es una carpeta ni archivo de modelo.' };
  }
  if (isSensitiveOrSystemDirectory(realTarget)) {
    return { ok: false, reason: 'Carpeta protegida del sistema no permitida.' };
  }
  return { ok: true, kind: 'dir', path: realTarget };
}

export function validateScanDirectory(
  rawDir: string,
): { ok: true; path: string } | { ok: false; reason: string } {
  const checked = validateScanTarget(rawDir);
  if (!checked.ok) return checked;
  if (checked.kind !== 'dir') {
    return { ok: false, reason: 'La ruta indicada es un archivo, no una carpeta.' };
  }
  return { ok: true, path: checked.path };
}

export function validateGgufFilePath(
  rawPath: string,
): { ok: true; path: string; sizeBytes: number } | { ok: false; error: string } {
  const clean = normalizeUserInputPath(rawPath);
  if (!clean || clean.includes('\0') || clean.length > 420) {
    return { ok: false, error: 'Ruta de archivo de modelo inválida.' };
  }
  if (!path.isAbsolute(clean)) {
    return { ok: false, error: 'La ruta del modelo debe ser absoluta.' };
  }
  if (!clean.toLowerCase().endsWith('.gguf')) {
    return { ok: false, error: 'Solo se admiten archivos locales con extensión .gguf.' };
  }
  let realPath: string;
  try {
    realPath = fs.realpathSync(clean);
  } catch {
    return { ok: false, error: 'No se encontró el archivo .gguf en el disco.' };
  }
  if (isSensitiveOrSystemDirectory(path.dirname(realPath))) {
    return { ok: false, error: 'Ubicación del sistema no permitida.' };
  }
  let stat: fs.Stats;
  try {
    stat = fs.statSync(realPath);
  } catch {
    return { ok: false, error: 'No se pudo leer el archivo .gguf.' };
  }
  if (!stat.isFile()) {
    return { ok: false, error: 'La ruta no corresponde a un archivo regular.' };
  }
  // Verify GGUF 4-byte magic header
  let fd: number | null = null;
  try {
    fd = fs.openSync(realPath, 'r');
    const magicBuf = Buffer.alloc(4);
    const bytesRead = fs.readSync(fd, magicBuf, 0, 4, 0);
    if (bytesRead < 4 || magicBuf.toString('ascii') !== 'GGUF') {
      return {
        ok: false,
        error: 'El archivo no tiene cabecera binaria GGUF válida (puede estar corrupto o incompleto).',
      };
    }
  } catch {
    return { ok: false, error: 'Error leyendo la cabecera del archivo .gguf.' };
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
  return { ok: true, path: realPath, sizeBytes: stat.size };
}

function inferQuantizationFromFilename(fileName: string): string | undefined {
  const match = fileName.match(
    /(?:^|[-_.])(I?Q[1-8](?:_[01K]+(?:_[SML]|_X[SML])?)?|BF16|F16|F32)(?=$|[-_.])/i,
  );
  return match ? match[1].toUpperCase() : undefined;
}

function inferParamSizeFromFilename(fileName: string): string | undefined {
  const match = fileName.match(/(?:^|[-_.])(\d+(?:\.\d+)?[BM])(?=$|[-_.])/i);
  return match ? match[1].toUpperCase() : undefined;
}

function ggufValueByteSkip(buf: Buffer, offset: number, vtype: number, depth = 0): number {
  if (depth > 4 || offset < 0 || offset >= buf.length) return -1;
  switch (vtype) {
    case 0: // UINT8
    case 1: // INT8
    case 7: // BOOL
      return offset + 1 <= buf.length ? offset + 1 : -1;
    case 2: // UINT16
    case 3: // INT16
      return offset + 2 <= buf.length ? offset + 2 : -1;
    case 4: // UINT32
    case 5: // INT32
    case 6: // FLOAT32
      return offset + 4 <= buf.length ? offset + 4 : -1;
    case 10: // UINT64
    case 11: // INT64
    case 12: // FLOAT64
      return offset + 8 <= buf.length ? offset + 8 : -1;
    case 8: { // STRING
      if (offset + 8 > buf.length) return -1;
      const lenBig = buf.readBigUInt64LE(offset);
      const len = Number(lenBig);
      if (!Number.isFinite(len) || len < 0 || len > 65536) return -1;
      const end = offset + 8 + len;
      return end <= buf.length ? end : -1;
    }
    case 9: { // ARRAY
      if (offset + 12 > buf.length) return -1;
      const elemType = buf.readUInt32LE(offset);
      const count = Number(buf.readBigUInt64LE(offset + 4));
      // Large tokenizer/merge arrays can exceed header window; skip parsing gracefully
      if (!Number.isFinite(count) || count < 0 || count > 256) return -1;
      let cursor = offset + 12;
      for (let i = 0; i < count; i++) {
        cursor = ggufValueByteSkip(buf, cursor, elemType, depth + 1);
        if (cursor < 0) return -1;
      }
      return cursor;
    }
    default:
      return -1;
  }
}

export function readGgufHeaderSummary(filePath: string): {
  valid: boolean;
  architecture?: string;
  modelName?: string;
  quantization?: string;
  parameterSize?: string;
} {
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(GGUF_HEADER_READ_BYTES);
    const bytesRead = fs.readSync(fd, buf, 0, GGUF_HEADER_READ_BYTES, 0);
    if (bytesRead < 24) return { valid: false };

    const slice = buf.subarray(0, bytesRead);
    if (slice.toString('ascii', 0, 4) !== 'GGUF') {
      return { valid: false };
    }
    const version = slice.readUInt32LE(4);
    if (version < 1 || version > 5) {
      return { valid: false };
    }

    const kvCount = Number(slice.readBigUInt64LE(16));
    let cursor = 24;
    let architecture: string | undefined;
    let modelName: string | undefined;
    let quantization: string | undefined;
    let sizeLabel: string | undefined;

    const maxKvs = Math.min(Number.isFinite(kvCount) ? kvCount : 0, 96);
    for (let i = 0; i < maxKvs; i++) {
      if (cursor + 8 > slice.length) break;
      const keyLen = Number(slice.readBigUInt64LE(cursor));
      cursor += 8;
      if (!Number.isFinite(keyLen) || keyLen < 0 || keyLen > 512 || cursor + keyLen + 4 > slice.length) {
        break;
      }
      const key = slice.toString('utf8', cursor, cursor + keyLen);
      cursor += keyLen;
      const vtype = slice.readUInt32LE(cursor);
      cursor += 4;

      if (vtype === 8 && cursor + 8 <= slice.length) {
        const valLen = Number(slice.readBigUInt64LE(cursor));
        if (Number.isFinite(valLen) && valLen >= 0 && valLen <= 1024 && cursor + 8 + valLen <= slice.length) {
          const valStr = slice.toString('utf8', cursor + 8, cursor + 8 + valLen).trim();
          if (key === 'general.architecture' && valStr) architecture = valStr;
          else if (key === 'general.name' && valStr) modelName = valStr;
          else if (key === 'general.size_label' && valStr) sizeLabel = valStr;
        }
      } else if ((vtype === 4 || vtype === 5) && cursor + 4 <= slice.length) {
        const intVal = slice.readUInt32LE(cursor);
        if (key === 'general.file_type' && GGUF_FILE_TYPES[intVal]) {
          quantization = GGUF_FILE_TYPES[intVal];
        }
      }

      const nextCursor = ggufValueByteSkip(slice, cursor, vtype);
      if (nextCursor < 0) break;
      cursor = nextCursor;

      if (architecture && modelName && quantization && sizeLabel) {
        break;
      }
    }

    const fileName = path.basename(filePath, '.gguf');
    return {
      valid: true,
      architecture,
      modelName,
      quantization: quantization || inferQuantizationFromFilename(fileName),
      parameterSize: sizeLabel || inferParamSizeFromFilename(fileName),
    };
  } catch {
    return { valid: false };
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

function getDefaultModelDirectories(): string[] {
  const home = os.homedir();
  const candidates: string[] = [
    path.join(home, 'Models'),
    path.join(home, 'Documents', 'PiAgent', 'Models'),
    path.join(home, 'Downloads'),
    path.join(home, 'Descargas'),
    path.join(home, '.lmstudio', 'models'),
    path.join(home, '.cache', 'lm-studio', 'models'),
    path.join(home, '.cache', 'huggingface', 'hub'),
    path.join(home, 'jan', 'models'),
  ];
  if (process.env.LOCALAPPDATA) {
    candidates.push(
      path.join(process.env.LOCALAPPDATA, 'nomic.ai', 'GPT4All'),
      path.join(process.env.LOCALAPPDATA, 'LM-Studio', 'models'),
    );
  }
  if (process.env.PIAGENT_MODELS_DIR) {
    candidates.push(process.env.PIAGENT_MODELS_DIR);
  }

  const uniqueDirs: string[] = [];
  const seen = new Set<string>();
  for (const dir of candidates) {
    const check = validateScanDirectory(dir);
    if (check.ok) {
      const key = check.path.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        uniqueDirs.push(check.path);
      }
    }
  }
  return uniqueDirs;
}

function classifyDirectoryLabel(dirPath: string): string {
  const norm = dirPath.replace(/\\/g, '/').toLowerCase();
  if (norm.includes('lmstudio') || norm.includes('lm-studio')) return 'LM Studio';
  if (norm.includes('huggingface')) return 'HuggingFace Cache';
  if (norm.includes('gpt4all')) return 'GPT4All';
  if (norm.includes('/jan/')) return 'Jan';
  if (norm.includes('downloads') || norm.includes('descargas')) return 'Descargas';
  if (norm.includes('piagent')) return 'PiAgent Models';
  return path.basename(dirPath) || 'Carpeta Local';
}

function inspectModelFileEntry(
  realPath: string,
  stat: fs.Stats,
): LocalModelEntry | null {
  const name = path.basename(realPath);
  const lower = name.toLowerCase();
  const dirLabel = classifyDirectoryLabel(realPath);

  if (lower.endsWith('.gguf')) {
    const shardMatch = lower.match(/-(\d{5})-of-(\d{5})\.gguf$/);
    if (shardMatch && shardMatch[1] !== '00001') return null;

    const header = readGgufHeaderSummary(realPath);
    if (!header.valid) return null;

    const baseName = name.replace(/\.gguf$/i, '');
    const pathHash = crypto.createHash('sha256').update(realPath).digest('hex').slice(0, 24);
    return {
      id: `gguf:${pathHash}`,
      name: baseName,
      displayName: header.modelName || baseName,
      source: 'gguf',
      runtimeLabel: `${dirLabel} (.gguf)`,
      filePath: realPath,
      directoryLabel: dirLabel,
      sizeBytes: stat.size,
      architecture: header.architecture,
      quantization: header.quantization,
      parameterSize: header.parameterSize,
      canActivateDirectly: true,
      modifiedAt: stat.mtimeMs,
    };
  }

  if (lower.endsWith('.safetensors') && stat.size >= 20 * 1024 * 1024) {
    const shardMatch = lower.match(/-(\d{5})-of-(\d{5})\.safetensors$/);
    if (shardMatch && shardMatch[1] !== '00001') return null;
    const baseName = name.replace(/\.safetensors$/i, '');
    const pathHash = crypto.createHash('sha256').update(realPath).digest('hex').slice(0, 24);
    return {
      id: `safetensors:${pathHash}`,
      name: baseName,
      displayName: baseName,
      source: 'safetensors',
      runtimeLabel: `${dirLabel} (.safetensors)`,
      filePath: realPath,
      directoryLabel: dirLabel,
      sizeBytes: stat.size,
      quantization: inferQuantizationFromFilename(baseName),
      parameterSize: inferParamSizeFromFilename(baseName),
      canActivateDirectly: false,
      modifiedAt: stat.mtimeMs,
    };
  }

  return null;
}

function shouldSkipTraversalSubdir(dirPath: string, entryName: string): boolean {
  const lowerName = entryName.toLowerCase();
  if (SKIP_SCAN_DIR_NAMES.has(lowerName)) return true;
  if (lowerName.startsWith('$')) return true;

  const norm = dirPath.replace(/\\/g, '/').toLowerCase();
  if (
    norm.endsWith('/appdata/local/temp') ||
    norm.endsWith('/appdata/local/packages') ||
    norm.endsWith('/appdata/local/microsoft') ||
    norm.endsWith('/appdata/local/google') ||
    norm.endsWith('/programdata/microsoft')
  ) {
    return true;
  }
  return false;
}

function scanDirectoryForGguf(
  rootDir: string,
  seenFiles: Set<string>,
  results: LocalModelEntry[],
) {
  const queue: Array<{ dir: string; depth: number }> = [{ dir: rootDir, depth: 0 }];
  let scannedEntries = 0;

  while (queue.length > 0 && scannedEntries < MAX_FS_ENTRIES_PER_ROOT) {
    const current = queue.shift()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current.dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      scannedEntries += 1;
      if (scannedEntries > MAX_FS_ENTRIES_PER_ROOT) break;

      const name = entry.name;
      if (!name || name === '.' || name === '..') continue;

      const fullPath = path.join(current.dir, name);
      if (entry.isDirectory()) {
        if (
          current.depth < MAX_SCAN_DEPTH &&
          !shouldSkipTraversalSubdir(fullPath, name)
        ) {
          queue.push({ dir: fullPath, depth: current.depth + 1 });
        }
        continue;
      }

      if (!entry.isFile()) continue;
      const lower = name.toLowerCase();
      if (!lower.endsWith('.gguf') && !lower.endsWith('.safetensors')) continue;

      let realPath: string;
      let stat: fs.Stats;
      try {
        realPath = fs.realpathSync(fullPath);
        stat = fs.statSync(realPath);
      } catch {
        continue;
      }
      const dedupKey = realPath.toLowerCase();
      if (seenFiles.has(dedupKey)) continue;

      const modelEntry = inspectModelFileEntry(realPath, stat);
      if (!modelEntry) continue;

      seenFiles.add(dedupKey);
      results.push(modelEntry);
    }
  }
}

function scanOllamaDiskManifests(): LocalModelEntry[] {
  const modelsRoot =
    (process.env.OLLAMA_MODELS || '').trim() ||
    path.join(os.homedir(), '.ollama', 'models');
  const manifestsDir = path.join(modelsRoot, 'manifests');
  if (!fs.existsSync(manifestsDir)) return [];

  const results: LocalModelEntry[] = [];
  const walk = (dir: string, segments: string[], depth: number) => {
    if (depth > 5) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath, [...segments, entry.name], depth + 1);
      } else if (entry.isFile()) {
        // Expect segments: [registry, namespace, modelName], file: tag
        if (segments.length < 3) continue;
        const namespace = segments[segments.length - 2];
        const modelName = segments[segments.length - 1];
        const tag = entry.name;
        const fullTag =
          namespace === 'library'
            ? tag === 'latest'
              ? modelName
              : `${modelName}:${tag}`
            : `${namespace}/${modelName}:${tag}`;

        let totalSize = 0;
        let isLocalGguf = false;
        let modifiedAt = Date.now();
        try {
          const stat = fs.statSync(fullPath);
          modifiedAt = stat.mtimeMs;
          const raw = fs.readFileSync(fullPath, 'utf8');
          const parsed = JSON.parse(raw) as {
            layers?: Array<{ mediaType?: string; size?: number; digest?: string }>;
            config?: { size?: number };
          };
          if (Array.isArray(parsed.layers)) {
            for (const layer of parsed.layers) {
              if (typeof layer.size === 'number') totalSize += layer.size;
              if (
                typeof layer.mediaType === 'string' &&
                layer.mediaType.includes('ollama.image.model')
              ) {
                isLocalGguf = true;
              }
            }
          }
          if (typeof parsed.config?.size === 'number') {
            totalSize += parsed.config.size;
          }
        } catch {
          continue;
        }
        // Skip tiny remote cloud manifest stubs (< 5 MB)
        if (!isLocalGguf || totalSize < 5 * 1024 * 1024) continue;

        results.push({
          id: `ollama-disk:${fullTag}`,
          name: fullTag,
          displayName: fullTag,
          source: 'ollama-disk',
          runtimeLabel: 'Ollama en disco',
          sizeBytes: totalSize,
          ollamaTag: fullTag,
          liveBaseUrl: 'http://127.0.0.1:11434',
          canActivateDirectly: true,
          modifiedAt,
        });
      }
    }
  };
  walk(manifestsDir, [], 0);
  return results;
}

export function findLocalExecutable(name: 'ollama' | 'llama-server'): string | null {
  const isWin = process.platform === 'win32';
  const exeName = isWin ? `${name}.exe` : name;
  const searchDirs: string[] = [];

  if (process.env.PATH) {
    for (const part of process.env.PATH.split(path.delimiter)) {
      if (part.trim()) searchDirs.push(part.trim());
    }
  }

  const home = os.homedir();
  if (isWin) {
    const localAppData = process.env.LOCALAPPDATA || '';
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    if (localAppData) {
      searchDirs.push(
        path.join(localAppData, 'Programs', 'Ollama'),
        path.join(localAppData, 'Microsoft', 'WinGet', 'Links'),
        path.join(localAppData, 'llama.cpp'),
      );
    }
    searchDirs.push(
      path.join(programFiles, 'Ollama'),
      path.join(programFiles, 'llama.cpp'),
      path.join(home, 'scoop', 'shims'),
      path.join(home, '.local', 'bin'),
    );
  } else {
    searchDirs.push(
      '/usr/local/bin',
      '/usr/bin',
      '/opt/homebrew/bin',
      path.join(home, '.local', 'bin'),
    );
  }

  for (const dir of searchDirs) {
    const candidate = path.join(dir, exeName);
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs = 1200,
): Promise<{ ok: boolean; data?: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return { ok: false };
    const data = await res.json();
    return { ok: true, data };
  } catch {
    return { ok: false };
  } finally {
    clearTimeout(timer);
  }
}

async function probeLiveLocalRuntimes(): Promise<{
  runtimes: LocalRuntimeStatus[];
  liveModels: LocalModelEntry[];
}> {
  const ollamaExe = findLocalExecutable('ollama');
  const llamaExe = findLocalExecutable('llama-server');
  const managedPort = managedLlamaInfo?.port;

  const [ollamaRes, ollamaVerRes, lmStudioRes, llama8080Res, managedRes, koboldRes] =
    await Promise.all([
      fetchJsonWithTimeout('http://127.0.0.1:11434/api/tags'),
      fetchJsonWithTimeout('http://127.0.0.1:11434/api/version'),
      fetchJsonWithTimeout('http://127.0.0.1:1234/v1/models'),
      fetchJsonWithTimeout('http://127.0.0.1:8080/v1/models'),
      managedPort
        ? fetchJsonWithTimeout(`http://127.0.0.1:${managedPort}/v1/models`)
        : Promise.resolve({ ok: false, data: undefined as unknown }),
      fetchJsonWithTimeout('http://127.0.0.1:5001/v1/models'),
    ]);

  const liveModels: LocalModelEntry[] = [];

  // 1. Ollama
  let ollamaCount = 0;
  if (ollamaRes.ok && Array.isArray((ollamaRes.data as { models?: unknown[] })?.models)) {
    const list = (ollamaRes.data as {
      models: Array<{
        name: string;
        size?: number;
        details?: {
          family?: string;
          parameter_size?: string;
          quantization_level?: string;
        };
      }>;
    }).models;
    for (const m of list) {
      if (!m?.name) continue;
      // Ignore tiny remote cloud proxies (<5MB)
      if (typeof m.size === 'number' && m.size > 0 && m.size < 5 * 1024 * 1024) {
        continue;
      }
      ollamaCount += 1;
      liveModels.push({
        id: `ollama-live:${m.name}`,
        name: m.name,
        displayName: m.name,
        source: 'ollama-live',
        runtimeLabel: 'Ollama activo (:11434)',
        sizeBytes: typeof m.size === 'number' ? m.size : undefined,
        architecture: m.details?.family,
        parameterSize: m.details?.parameter_size,
        quantization: m.details?.quantization_level,
        ollamaTag: m.name,
        liveBaseUrl: 'http://127.0.0.1:11434',
        canActivateDirectly: true,
      });
    }
  }

  // 2. LM Studio
  let lmStudioCount = 0;
  if (lmStudioRes.ok && Array.isArray((lmStudioRes.data as { data?: unknown[] })?.data)) {
    const list = (lmStudioRes.data as { data: Array<{ id: string }> }).data;
    for (const m of list) {
      if (!m?.id) continue;
      lmStudioCount += 1;
      liveModels.push({
        id: `lmstudio-live:${m.id}`,
        name: m.id,
        displayName: m.id,
        source: 'lmstudio-live',
        runtimeLabel: 'LM Studio activo (:1234)',
        liveBaseUrl: 'http://127.0.0.1:1234/v1',
        canActivateDirectly: true,
      });
    }
  }

  // 3. llama-server (port 8080 or managed port)
  let llamaCount = 0;
  const parseOpenAiModels = (
    payload: unknown,
    baseUrl: string,
    label: string,
    source: LocalModelSource,
  ) => {
    const arr = (payload as { data?: Array<{ id?: string }> })?.data;
    if (!Array.isArray(arr)) return 0;
    let count = 0;
    for (const m of arr) {
      if (!m?.id) continue;
      count += 1;
      liveModels.push({
        id: `${source}:${baseUrl}:${m.id}`,
        name: m.id,
        displayName: m.id,
        source,
        runtimeLabel: label,
        liveBaseUrl: baseUrl,
        canActivateDirectly: true,
      });
    }
    return count;
  };
  if (llama8080Res.ok) {
    llamaCount += parseOpenAiModels(
      llama8080Res.data,
      'http://127.0.0.1:8080/v1',
      'llama-server (:8080)',
      'llama-server-live',
    );
  }
  if (managedRes.ok && managedPort && managedLlamaInfo) {
    llamaCount += parseOpenAiModels(
      managedRes.data,
      managedLlamaInfo.baseUrl,
      `llama-server PiAgent (:${managedPort})`,
      'llama-server-live',
    );
  }

  // 4. KoboldCpp
  let koboldCount = 0;
  if (koboldRes.ok) {
    koboldCount += parseOpenAiModels(
      koboldRes.data,
      'http://127.0.0.1:5001/v1',
      'KoboldCpp (:5001)',
      'koboldcpp-live',
    );
  }

  const runtimes: LocalRuntimeStatus[] = [
    {
      id: 'ollama',
      label: 'Ollama',
      baseUrl: 'http://127.0.0.1:11434',
      online: ollamaRes.ok,
      executableFound: Boolean(ollamaExe),
      modelsCount: ollamaCount,
      version:
        typeof (ollamaVerRes.data as { version?: string })?.version === 'string'
          ? (ollamaVerRes.data as { version: string }).version
          : undefined,
    },
    {
      id: 'lmstudio',
      label: 'LM Studio',
      baseUrl: 'http://127.0.0.1:1234/v1',
      online: lmStudioRes.ok,
      executableFound: lmStudioRes.ok,
      modelsCount: lmStudioCount,
    },
    {
      id: 'llama-server',
      label: 'llama.cpp Server',
      baseUrl: managedLlamaInfo?.baseUrl || 'http://127.0.0.1:8080/v1',
      online: llama8080Res.ok || managedRes.ok,
      executableFound: Boolean(llamaExe),
      modelsCount: llamaCount,
    },
    {
      id: 'koboldcpp',
      label: 'KoboldCpp',
      baseUrl: 'http://127.0.0.1:5001/v1',
      online: koboldRes.ok,
      executableFound: koboldRes.ok,
      modelsCount: koboldCount,
    },
  ];

  return { runtimes, liveModels };
}

export async function scanLocalModelsOnPc(
  customDirs: string[] = [],
): Promise<LocalModelScanResult> {
  const defaultDirs = getDefaultModelDirectories();
  const invalidDirs: Array<{ path: string; reason: string }> = [];
  const allDirsSet = new Set<string>(defaultDirs.map((d) => d.toLowerCase()));
  const dirsToScan: string[] = [...defaultDirs];
  const directFilesToInspect: string[] = [];

  for (const raw of customDirs.slice(0, 12)) {
    const checked = validateScanTarget(raw);
    if (!checked.ok) {
      invalidDirs.push({ path: raw, reason: checked.reason });
      continue;
    }
    if (checked.kind === 'file') {
      directFilesToInspect.push(checked.path);
      continue;
    }
    const lower = checked.path.toLowerCase();
    if (!allDirsSet.has(lower)) {
      allDirsSet.add(lower);
      dirsToScan.push(checked.path);
    }
  }

  const ggufModels: LocalModelEntry[] = [];
  const seenFiles = new Set<string>();

  for (const filePath of directFilesToInspect) {
    const key = filePath.toLowerCase();
    if (seenFiles.has(key)) continue;
    try {
      const stat = fs.statSync(filePath);
      const entry = inspectModelFileEntry(filePath, stat);
      if (entry) {
        seenFiles.add(key);
        ggufModels.push(entry);
      } else {
        invalidDirs.push({
          path: filePath,
          reason: 'El archivo no tiene una cabecera GGUF válida o es menor al tamaño mínimo.',
        });
      }
    } catch {
      invalidDirs.push({ path: filePath, reason: 'No se pudo leer el archivo.' });
    }
  }

  for (const dir of dirsToScan) {
    scanDirectoryForGguf(dir, seenFiles, ggufModels);
  }

  const diskOllamaModels = scanOllamaDiskManifests();
  const { runtimes, liveModels } = await probeLiveLocalRuntimes();

  // Deduplicate Ollama disk vs live Ollama tags
  const liveOllamaTags = new Set(
    liveModels
      .filter((m) => m.source === 'ollama-live' && m.ollamaTag)
      .map((m) => m.ollamaTag!.toLowerCase()),
  );
  const filteredDiskOllama = diskOllamaModels.filter(
    (m) => !m.ollamaTag || !liveOllamaTags.has(m.ollamaTag.toLowerCase()),
  );

  const models = [...liveModels, ...filteredDiskOllama, ...ggufModels].sort((a, b) => {
    const priority = (src: LocalModelSource) => {
      if (src.endsWith('-live')) return 0;
      if (src === 'ollama-disk') return 1;
      return 2;
    };
    const pDiff = priority(a.source) - priority(b.source);
    if (pDiff !== 0) return pDiff;
    return (b.sizeBytes || 0) - (a.sizeBytes || 0);
  });

  return {
    ok: true,
    scannedAt: Date.now(),
    scannedDirs: dirsToScan,
    invalidDirs,
    runtimes,
    models,
    managedServer: getManagedLlamaServerStatus(),
  };
}

function findFreeLoopbackPort(preferredStart = 18080): Promise<number> {
  return new Promise((resolve) => {
    const tryNext = (port: number) => {
      if (port > preferredStart + 25) {
        const srv = net.createServer();
        srv.listen(0, '127.0.0.1', () => {
          const addr = srv.address();
          const chosen = addr && typeof addr === 'object' ? addr.port : 18080;
          srv.close(() => resolve(chosen));
        });
        srv.on('error', () => resolve(18080));
        return;
      }
      const tester = net.createServer();
      tester.once('error', () => tryNext(port + 1));
      tester.once('listening', () => {
        tester.close(() => resolve(port));
      });
      tester.listen(port, '127.0.0.1');
    };
    tryNext(preferredStart);
  });
}

async function ensureOllamaDaemonRunning(ollamaExe: string | null): Promise<boolean> {
  const check = await fetchJsonWithTimeout('http://127.0.0.1:11434/api/tags', 900);
  if (check.ok) return true;
  if (!ollamaExe) return false;

  try {
    const child = spawn(ollamaExe, ['serve'], {
      shell: false,
      windowsHide: true,
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
  } catch {
    return false;
  }

  for (let i = 0; i < 12; i++) {
    await new Promise((r) => setTimeout(r, 350));
    const probe = await fetchJsonWithTimeout('http://127.0.0.1:11434/api/tags', 900);
    if (probe.ok) return true;
  }
  return false;
}

function sanitizeOllamaAlias(rawName: string): string {
  const cleaned = rawName
    .toLowerCase()
    .replace(/\.gguf$/i, '')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned && /^[a-z0-9]/.test(cleaned) ? cleaned : `pi-local-${Date.now()}`;
}

function runCommandNoShell(
  exe: string,
  args: string[],
  timeoutMs = 120_000,
): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    const child = spawn(exe, args, {
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          child.kill('SIGTERM');
        } catch {
          // ignore
        }
        resolve({ ok: false, stdout, stderr: `${stderr}\nTiempo de espera agotado.` });
      }
    }, timeoutMs);

    child.stdout?.on('data', (chunk) => {
      if (stdout.length < 8192) stdout += String(chunk);
    });
    child.stderr?.on('data', (chunk) => {
      if (stderr.length < 8192) stderr += String(chunk);
    });
    child.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ ok: false, stdout, stderr: err.message });
      }
    });
    child.on('exit', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ ok: code === 0, stdout, stderr });
      }
    });
  });
}

function isAllowedLoopbackRuntimeUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    return (
      (u.protocol === 'http:' || u.protocol === 'https:') &&
      (u.hostname === '127.0.0.1' || u.hostname === 'localhost')
    );
  } catch {
    return false;
  }
}

export async function activateLocalModel(
  reqBody: LocalModelActivationRequest,
): Promise<LocalModelActivationResult> {
  const source = reqBody.source;
  const ollamaExe = findLocalExecutable('ollama');
  const llamaExe = findLocalExecutable('llama-server');

  // 1. Ollama disk or live model
  if (source === 'ollama-live' || source === 'ollama-disk') {
    const modelName = (reqBody.modelName || '').trim();
    if (!modelName || modelName.length > 160) {
      return { ok: false, error: 'Nombre de modelo Ollama inválido.' };
    }
    const ready = await ensureOllamaDaemonRunning(ollamaExe);
    if (!ready) {
      return {
        ok: false,
        error:
          'No se detectó Ollama ejecutándose en http://127.0.0.1:11434. Abre Ollama en tu PC o instala Ollama desde ollama.com.',
      };
    }
    return {
      ok: true,
      provider: 'ollama',
      baseUrl: 'http://127.0.0.1:11434',
      model: modelName,
      runner: 'ollama',
      message: `Modelo ${modelName} activado en Ollama local.`,
    };
  }

  // 2. Live LM Studio / llama-server / KoboldCpp on loopback
  if (
    source === 'lmstudio-live' ||
    source === 'llama-server-live' ||
    source === 'koboldcpp-live'
  ) {
    const rawUrl = (reqBody.liveBaseUrl || '').trim();
    const modelName = (reqBody.modelName || '').trim();
    if (!isAllowedLoopbackRuntimeUrl(rawUrl) || !modelName) {
      return { ok: false, error: 'Endpoint local o modelo inválido.' };
    }
    const probe = await fetchJsonWithTimeout(`${rawUrl.replace(/\/+$/, '')}/models`, 1500);
    if (!probe.ok) {
      return {
        ok: false,
        error: `El servidor local en ${rawUrl} ya no responde. Verifica que siga abierto.`,
      };
    }
    return {
      ok: true,
      provider: 'webservice',
      platform: source === 'lmstudio-live' ? 'lmstudio' : 'openai-compat',
      baseUrl: rawUrl.replace(/\/+$/, ''),
      model: modelName,
      runner: source,
      message: `Conectado directamente a ${modelName} (${rawUrl}).`,
    };
  }

  // 3. Standalone .gguf file on disk
  if (source === 'gguf') {
    const validated = validateGgufFilePath(reqBody.filePath || '');
    if (!validated.ok) {
      return { ok: false, error: validated.error };
    }
    const ggufPath = validated.path;
    const baseName = path.basename(ggufPath, '.gguf');
    const runnerPref = reqBody.preferredRunner || 'auto';

    // Option A: If managed llama-server is already running this exact file, reuse it!
    if (
      managedLlamaProcess &&
      !managedLlamaProcess.killed &&
      managedLlamaInfo &&
      managedLlamaInfo.filePath.toLowerCase() === ggufPath.toLowerCase()
    ) {
      const alive = await fetchJsonWithTimeout(
        `http://127.0.0.1:${managedLlamaInfo.port}/v1/models`,
        1200,
      );
      if (alive.ok) {
        return {
          ok: true,
          provider: 'webservice',
          platform: 'openai-compat',
          baseUrl: managedLlamaInfo.baseUrl,
          model: managedLlamaInfo.modelName,
          runner: 'llama-server',
          message: `Modelo GGUF activo en motor llama-server local (${managedLlamaInfo.baseUrl}).`,
        };
      }
    }

    // Option B: Prefer llama-server executable if available (zero disk duplication)
    if (llamaExe && runnerPref !== 'ollama') {
      stopManagedLlamaServer();
      const port = await findFreeLoopbackPort(18080);
      const alias = sanitizeOllamaAlias(baseName);
      const args = [
        '-m',
        ggufPath,
        '--host',
        '127.0.0.1',
        '--port',
        String(port),
        '-c',
        '4096',
        '--alias',
        alias,
      ];
      try {
        const child = spawn(llamaExe, args, {
          shell: false,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        managedLlamaProcess = child;
        managedLlamaInfo = {
          modelName: alias,
          filePath: ggufPath,
          baseUrl: `http://127.0.0.1:${port}/v1`,
          port,
        };
        child.on('exit', () => {
          if (managedLlamaProcess === child) {
            managedLlamaProcess = null;
            managedLlamaInfo = null;
          }
        });

        let ready = false;
        for (let i = 0; i < 24; i++) {
          if (managedLlamaProcess !== child) break;
          await new Promise((r) => setTimeout(r, 450));
          const probe = await fetchJsonWithTimeout(
            `http://127.0.0.1:${port}/v1/models`,
            900,
          );
          if (probe.ok) {
            ready = true;
            break;
          }
        }
        if (ready) {
          return {
            ok: true,
            provider: 'webservice',
            platform: 'openai-compat',
            baseUrl: `http://127.0.0.1:${port}/v1`,
            model: alias,
            runner: 'llama-server',
            message: `Archivo .gguf cargado en llama-server local (puerto ${port}).`,
          };
        }
        stopManagedLlamaServer();
      } catch {
        stopManagedLlamaServer();
      }
    }

    // Option C: Import & activate .gguf via Ollama if ollama CLI is installed
    if (ollamaExe && runnerPref !== 'llama-server') {
      const daemonReady = await ensureOllamaDaemonRunning(ollamaExe);
      if (daemonReady) {
        const alias = sanitizeOllamaAlias(baseName);
        const modelfilePath = path.join(
          os.tmpdir(),
          `piagent-modelfile-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.tmp`,
        );
        try {
          const safeFromPath = ggufPath.replace(/"/g, '');
          fs.writeFileSync(modelfilePath, `FROM "${safeFromPath}"\n`, {
            encoding: 'utf8',
            mode: 0o600,
          });
          const res = await runCommandNoShell(ollamaExe, [
            'create',
            alias,
            '-f',
            modelfilePath,
          ]);
          if (res.ok) {
            return {
              ok: true,
              provider: 'ollama',
              baseUrl: 'http://127.0.0.1:11434',
              model: alias,
              runner: 'ollama-import',
              message: `Archivo .gguf registrado en Ollama como "${alias}" y listo para conversar.`,
            };
          }
          return {
            ok: false,
            error: `Ollama no pudo importar el archivo .gguf: ${(res.stderr || res.stdout || 'error desconocido').slice(0, 260)}`,
          };
        } finally {
          try {
            if (fs.existsSync(modelfilePath)) fs.unlinkSync(modelfilePath);
          } catch {
            // ignore
          }
        }
      }
    }

    return {
      ok: false,
      error:
        'Se leyó y validó el archivo .gguf correctamente, pero necesitas tener instalado Ollama (ollama.com), llama.cpp (llama-server) o LM Studio para ejecutar los pesos locales.',
    };
  }

  return { ok: false, error: 'Tipo de modelo local no soportado.' };
}

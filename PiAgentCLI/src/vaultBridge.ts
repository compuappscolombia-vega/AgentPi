import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import type {
  AgentRole,
  AiProvider,
  ApiConnectorProfile,
  ConnectorProxyMode,
  IsolatedConnectorConfig,
  MemoryCategory,
  MemoryItem,
  PiControlConfig,
  PiLocalSnapshot,
  ProxyAuthHeader,
  StoredLocalAccountSummary,
  UserProfile,
  VaultSecretStatus,
  WebservicePlatform,
} from './types.ts';

const VAULT_AAD = Buffer.from('piagent-pc-vault-v1', 'utf8');
const SAFE_AUTH_SCOPE_REGEX = /^user_[a-zA-Z0-9_-]{1,80}$/;
const SAFE_WORKSPACE_SCOPE_REGEX = /^(guest|user_[a-zA-Z0-9_-]{1,80})$/;
const SAFE_VAULT_KEY_REGEX =
  /^(?!CONSTRUCTOR$|PROTOTYPE$|__PROTO__|PATH$|HOME$|SHELL$|USER$|TERM$|TEMP$|TMP$|NODE_OPTIONS$|LD_PRELOAD$|LD_LIBRARY_PATH$|ELECTRON_RUN_AS_NODE$|NODE_ENV$|PORT$|PIAGENT_DATA_DIR$|PIAGENT_VAULT_MASTER_KEY$|PIAGENT_HOST$|PIAGENT_DESKTOP_APP$|PIAGENT_DIST_DIR$|PIAGENT_UPDATE_URL$|GFLOW_CLI_OUTPUT_DIR$)[A-Z][A-Z0-9_]{1,60}$/;

const TRACKED_SECRET_NAMES = [
  'GEMINI_API_KEY',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'ONEAI_API_KEY',
  'ONEAIAPIKEY_API_KEY',
  'OLLAMA_API_KEY',
  'OPENROUTER_API_KEY',
  'GROQ_API_KEY',
  'DEEPSEEK_API_KEY',
  'WEBSERVICE_API_KEY',
  'CORPORATE_PROXY_URL',
  'PROXY_AUTH_TOKEN',
  'MCP_API_KEY',
];

export const DEFAULT_ROLES: AgentRole[] = [
  {
    id: 'pi-universal',
    title: 'Asistente Universal Pi',
    domain: 'Multidisciplinario',
    instructions:
      'Resuelve cualquier tarea técnica, creativa o estratégica adaptándote al nivel y contexto del usuario. Prioriza la claridad, exactitud y utilidad práctica.',
    tone: 'Claro, preciso, cercano y resolutivo',
  },
  {
    id: 'pi-architect',
    title: 'Arquitecto de Software',
    domain: 'Ingeniería y Código',
    instructions:
      'Diseña arquitecturas escalables, limpias y seguras. Entrega código TypeScript/Python/Web modular, explica compensaciones técnicas, verifica errores y optimiza latencia.',
    tone: 'Técnico, pragmático y estructurado',
  },
  {
    id: 'pi-strategist',
    title: 'Estratega Financiero y de Negocio',
    domain: 'Finanzas y Estrategia',
    instructions:
      'Evalúa modelos de negocio, estructura de costos, flujo de caja y riesgos con rigor cuantitativo.',
    tone: 'Analítico, ejecutivo y orientado a resultados',
  },
  {
    id: 'pi-polyglot',
    title: 'Tutor Políglota Inmersivo',
    domain: 'Idiomas y Comunicación',
    instructions:
      'Practica conversaciones naturales en cualquier idioma y adapta el vocabulario al nivel real del usuario.',
    tone: 'Didáctico, paciente y natural',
  },
  {
    id: 'pi-scientist',
    title: 'Analista Matemático y Científico',
    domain: 'Ciencia y Lógica',
    instructions:
      'Aborda problemas matemáticos, estadísticos y científicos con demostraciones paso a paso y rigor lógico.',
    tone: 'Riguroso, metódico e inquisitivo',
  },
  {
    id: 'pi-editor',
    title: 'Editor y Comunicador Creativo',
    domain: 'Redacción y Síntesis',
    instructions:
      'Transforma ideas sueltas en textos claros, memorables y bien estructurados.',
    tone: 'Elocuente, sobrio y perspicaz',
  },
];

export const DEFAULT_CONNECTOR_PROFILES: Record<WebservicePlatform, IsolatedConnectorConfig> = {
  oneai: {
    platform: 'oneai',
    baseUrl: 'https://api.oneaiapikey.com/v1',
    model: 'dealignai-deepseek-v4.1-flash-uncensored-fp8:free',
    secretEnvVar: 'ONEAI_API_KEY',
    customPath: '',
    discoveredModels: [],
    proxyMode: 'inherit',
    proxyUrl: '',
    headers: [],
  },
  'openai-compat': {
    platform: 'openai-compat',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    secretEnvVar: 'OPENAI_API_KEY',
    customPath: '',
    discoveredModels: [],
    proxyMode: 'inherit',
    proxyUrl: '',
    headers: [],
  },
  anthropic: {
    platform: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    model: 'claude-sonnet-4-20250514',
    secretEnvVar: 'ANTHROPIC_API_KEY',
    customPath: '',
    discoveredModels: [],
    proxyMode: 'inherit',
    proxyUrl: '',
    headers: [],
  },
  lmstudio: {
    platform: 'lmstudio',
    baseUrl: 'http://localhost:1234/v1',
    model: 'local-model',
    secretEnvVar: 'NONE',
    customPath: '',
    discoveredModels: [],
    proxyMode: 'direct',
    proxyUrl: '',
    headers: [],
  },
  openwebui: {
    platform: 'openwebui',
    baseUrl: 'http://localhost:3000',
    model: 'llama3.2',
    secretEnvVar: 'WEBSERVICE_API_KEY',
    customPath: '',
    discoveredModels: [],
    proxyMode: 'direct',
    proxyUrl: '',
    headers: [],
  },
  'custom-rest': {
    platform: 'custom-rest',
    baseUrl: 'https://api.miempresa.com/v1/agent',
    model: 'default',
    secretEnvVar: 'WEBSERVICE_API_KEY',
    customPath: '',
    discoveredModels: [],
    proxyMode: 'inherit',
    proxyUrl: '',
    headers: [],
  },
};

export const DEFAULT_CONFIG: PiControlConfig = {
  aiProvider: 'gemini',
  ollamaUrl: 'http://localhost:11434',
  ollamaModel: 'llama3.2',
  ollamaSecretEnvVar: 'OLLAMA_API_KEY',
  ollamaProxyMode: 'direct',
  ollamaProxyUrl: '',
  ollamaHeaders: [],
  proxyEnabled: false,
  corporateProxyUrl: '',
  webservicePlatform: 'openai-compat',
  webserviceUrl: 'https://api.openai.com/v1',
  webserviceModel: 'gpt-4o-mini',
  webserviceSecretEnvVar: 'OPENAI_API_KEY',
  webserviceCustomPath: '',
  savedConnectors: [],
  activeSavedConnectorId: '',
  connectorProfilesByKey: { ...DEFAULT_CONNECTOR_PROFILES },
  reasoningMode: 'balanced',
  responseStyle: 'balanced',
  userNotes: '',
};

export interface VaultSecretEntry {
  value: string;
  updatedAt: number;
}

interface EncryptedVaultEnvelope {
  version: 1;
  algorithm: 'aes-256-gcm';
  updatedAt: number;
  iv: string;
  tag: string;
  ciphertext: string;
}

interface DecryptedVaultAll {
  scopedSecrets: Record<string, Record<string, VaultSecretEntry>>;
  legacyUnscoped: Record<string, VaultSecretEntry>;
  matchedKey?: Buffer | null;
}

interface WorkspaceDiskStore {
  version: 1;
  updatedAt: number;
  scopes: Record<string, unknown>;
  localAccounts?: StoredLocalAccountSummary[];
  activeProfileId?: string | null;
}

export interface InstalledDesktopCheckResult {
  ok: boolean;
  dataDir: string;
  exePath: string | null;
  runningLocalServerUrl: string | null;
  hasWorkspaceFile: boolean;
  hasVaultFile: boolean;
  accounts: StoredLocalAccountSummary[];
  activeProfileId: string | null;
  bridgeMasterB64: string;
  decryptedVault: DecryptedVaultAll;
  errorTitle?: string;
  errorDetail?: string;
}

export interface AuthenticatedCliSession {
  profile: UserProfile;
  userScope: string;
  dataDir: string;
  exePath: string | null;
  config: PiControlConfig;
  roles: AgentRole[];
  activeRole: AgentRole;
  memories: MemoryItem[];
  snapshot: PiLocalSnapshot | null;
  secretsStatus: VaultSecretStatus[];
  getSecret: (envName: string) => string;
  saveSecretToVault: (
    envName: string,
    value: string,
  ) => { ok: boolean; name?: string; maskedPreview?: string; error?: string };
  deleteSecretFromVault: (envName: string) => { ok: boolean; error?: string };
  saveMemoryToVault: (
    content: string,
    category?: MemoryCategory,
    importance?: number,
  ) => boolean;
  deleteMemoryFromVault: (idOrIndex: string | number) => {
    ok: boolean;
    removedContent?: string;
    error?: string;
  };
  persistConfigToDisk: () => boolean;
  setActiveModelInSession: (model: string) => boolean;
  upsertSavedConnector: (connector: ApiConnectorProfile, activate?: boolean) => boolean;
  deleteSavedConnector: (
    idOrName: string,
  ) => { ok: boolean; removedName?: string; error?: string };
  updateActiveRoleInSession: (role: AgentRole) => void;
  updateActiveProviderInSession: (patch: Partial<PiControlConfig>) => void;
}

function getCandidateDataDirs(): string[] {
  const envOverride = (process.env.PIAGENT_DATA_DIR || '').trim();
  if (envOverride) return [path.resolve(envOverride)];

  if (process.platform === 'win32') {
    const appData =
      process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    const localAppData =
      process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return Array.from(
      new Set([
        path.join(appData, 'PiAgent'),
        path.join(appData, 'piagent'),
        path.join(appData, 'Agent'),
        path.join(localAppData, 'PiAgent'),
      ]),
    );
  }
  if (process.platform === 'darwin') {
    return [
      path.join(os.homedir(), 'Library', 'Application Support', 'PiAgent'),
      path.join(os.homedir(), 'Library', 'Application Support', 'piagent'),
    ];
  }
  const xdgConfig =
    process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return [
    path.join(xdgConfig, 'piagent'),
    path.join(xdgConfig, 'PiAgent'),
  ];
}

function scoreDataDir(dir: string): number {
  if (!fs.existsSync(dir)) return 0;
  let score = 1;
  if (fs.existsSync(path.join(dir, 'secrets.vault.enc'))) score += 20;
  if (fs.existsSync(path.join(dir, 'vault.master.bin'))) score += 15;
  if (fs.existsSync(path.join(dir, 'vault.key'))) score += 15;
  if (fs.existsSync(path.join(dir, 'workspace.json'))) score += 15;
  if (fs.existsSync(path.join(dir, 'Local Storage', 'leveldb'))) score += 5;
  return score;
}

export function resolvePiAgentDataDir(): string {
  const candidates = getCandidateDataDirs();
  let bestDir = candidates[0];
  let bestScore = -1;
  for (const dir of candidates) {
    const s = scoreDataDir(dir);
    if (s > bestScore) {
      bestScore = s;
      bestDir = dir;
    }
  }
  return bestDir;
}

function findInstalledPiAgentExe(): string | null {
  const envExe = (process.env.PIAGENT_EXE_PATH || '').trim();
  if (envExe && fs.existsSync(envExe)) return envExe;

  if (process.platform === 'win32') {
    const localAppData =
      process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const programFilesX86 =
      process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';

    const candidates = [
      path.join(localAppData, 'Programs', 'PiAgent', 'PiAgent.exe'),
      path.join(localAppData, 'Programs', 'piagent', 'PiAgent.exe'),
      path.join(programFiles, 'PiAgent', 'PiAgent.exe'),
      path.join(programFilesX86, 'PiAgent', 'PiAgent.exe'),
      'C:\\Pi\\release\\win-unpacked\\PiAgent.exe',
      path.resolve(process.cwd(), '..', 'release', 'win-unpacked', 'PiAgent.exe'),
    ];

    for (const candidate of candidates) {
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return candidate;
        }
      } catch {
        // ignore
      }
    }

    const regKeys = [
      'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
      'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
      'HKLM\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
    ];
    for (const key of regKeys) {
      try {
        const out = execFileSync(
          'reg',
          ['query', key, '/s', '/f', 'PiAgent', '/d'],
          { encoding: 'utf8', timeout: 2500, stdio: ['ignore', 'pipe', 'ignore'] },
        );
        const match = out.match(/InstallLocation\s+REG_SZ\s+([^\r\n]+)/i);
        if (match?.[1]) {
          const exeCandidate = path.join(match[1].trim(), 'PiAgent.exe');
          if (fs.existsSync(exeCandidate)) return exeCandidate;
        }
      } catch {
        // ignore
      }
    }
    return null;
  }

  if (process.platform === 'darwin') {
    const macCandidates = [
      '/Applications/PiAgent.app/Contents/MacOS/PiAgent',
      path.join(os.homedir(), 'Applications', 'PiAgent.app', 'Contents/MacOS/PiAgent'),
    ];
    for (const c of macCandidates) {
      if (fs.existsSync(c)) return c;
    }
  }

  return null;
}

async function detectRunningLocalPiServer(): Promise<string | null> {
  const ports = [3000, 31416, 31417, 31418, 31419];
  for (const port of ports) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 450);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
        signal: controller.signal,
      });
      if (res.ok) {
        const data = (await res.json()) as { ok?: boolean; agent?: string };
        if (data?.ok) {
          return `http://127.0.0.1:${port}`;
        }
      }
    } catch {
      // ignore offline port
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

async function fetchLocalAccountsFromServer(serverUrl: string | null): Promise<{
  accounts: StoredLocalAccountSummary[];
  activeProfileId: string | null;
}> {
  if (!serverUrl) return { accounts: [], activeProfileId: null };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 800);
  try {
    const res = await fetch(`${serverUrl}/api/vault/local-accounts`, {
      signal: controller.signal,
    });
    if (!res.ok) return { accounts: [], activeProfileId: null };
    const data = (await res.json()) as {
      ok?: boolean;
      accounts?: StoredLocalAccountSummary[];
      activeProfileId?: string | null;
    };
    return {
      accounts: Array.isArray(data.accounts) ? data.accounts : [],
      activeProfileId:
        typeof data.activeProfileId === 'string' && data.activeProfileId.trim()
          ? data.activeProfileId.trim()
          : null,
    };
  } catch {
    return { accounts: [], activeProfileId: null };
  } finally {
    clearTimeout(timer);
  }
}

function normalizeUserScope(rawScope?: string | null): string | null {
  if (!rawScope || typeof rawScope !== 'string') return null;
  const trimmed = rawScope.trim();
  if (!trimmed) return null;
  const candidate = trimmed.startsWith('user_') ? trimmed : `user_${trimmed}`;
  if (!SAFE_AUTH_SCOPE_REGEX.test(candidate)) return null;
  if (
    candidate === '__proto__' ||
    candidate === 'constructor' ||
    candidate === 'prototype'
  ) {
    return null;
  }
  return candidate;
}

function parseWorkspaceStoreFile(candidatePath: string): WorkspaceDiskStore | null {
  if (!fs.existsSync(candidatePath)) return null;
  try {
    const raw = fs.readFileSync(candidatePath, 'utf8');
    if (!raw.trim()) return null;
    const parsed = JSON.parse(raw) as Partial<WorkspaceDiskStore>;
    const safeScopes = Object.create(null) as Record<string, unknown>;
    if (parsed?.scopes && typeof parsed.scopes === 'object') {
      for (const [k, v] of Object.entries(parsed.scopes)) {
        if (SAFE_WORKSPACE_SCOPE_REGEX.test(k)) {
          safeScopes[k] = v;
        }
      }
    }
    const localAccounts = Array.isArray(parsed?.localAccounts)
      ? (parsed.localAccounts as StoredLocalAccountSummary[])
      : [];
    const activeProfileId =
      typeof parsed?.activeProfileId === 'string' && parsed.activeProfileId.trim()
        ? parsed.activeProfileId.trim()
        : null;
    return {
      version: 1,
      updatedAt: typeof parsed?.updatedAt === 'number' ? parsed.updatedAt : 0,
      scopes: safeScopes,
      localAccounts,
      activeProfileId,
    };
  } catch {
    return null;
  }
}

function readWorkspaceStore(dataDir: string): WorkspaceDiskStore {
  const filePath = path.join(dataDir, 'workspace.json');
  const bakPath = `${filePath}.bak`;
  const primary = parseWorkspaceStoreFile(filePath);
  const backup = parseWorkspaceStoreFile(bakPath);

  if (primary) {
    const primaryHasData =
      Object.keys(primary.scopes).length > 0 ||
      (primary.localAccounts?.length || 0) > 0;
    if (!primaryHasData && backup) {
      const backupHasData =
        Object.keys(backup.scopes).length > 0 ||
        (backup.localAccounts?.length || 0) > 0;
      if (backupHasData) return backup;
    }
    return primary;
  }
  if (backup) return backup;
  return { version: 1, updatedAt: 0, scopes: Object.create(null), localAccounts: [] };
}

function normalizeCliMemoryKey(text: string): string {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .slice(0, 140);
}

function mergeMemoriesAdditiveForCli(
  diskMemories: MemoryItem[] | undefined,
  cliMemories: MemoryItem[] | undefined,
  removedMemoryIds?: string[],
): MemoryItem[] {
  const removedSet = new Set(
    (Array.isArray(removedMemoryIds) ? removedMemoryIds : [])
      .filter((id): id is string => typeof id === 'string' && id.trim().length > 0),
  );
  const diskList = Array.isArray(diskMemories) ? diskMemories : [];
  const cliList = Array.isArray(cliMemories) ? cliMemories : [];

  const byKey = new Map<string, MemoryItem>();
  const orderedKeys: string[] = [];

  const upsert = (mem: MemoryItem, isDiskPrimary: boolean) => {
    if (!mem || typeof mem !== 'object') return;
    if (mem.id && removedSet.has(mem.id)) return;
    const content = typeof mem.content === 'string' ? mem.content.trim() : '';
    if (!content) return;
    const key = normalizeCliMemoryKey(content);
    if (!key) return;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, { ...mem });
      orderedKeys.push(key);
      return;
    }
    // Non-destructive: preserve main-system content & category, combine metadata
    byKey.set(key, {
      ...(isDiskPrimary ? mem : existing),
      content: isDiskPrimary ? mem.content : existing.content,
      importance: Math.max(Number(existing.importance || 1), Number(mem.importance || 1)),
      pinned: Boolean(existing.pinned || mem.pinned),
      reinforcements: Math.max(Number(existing.reinforcements || 1), Number(mem.reinforcements || 1)),
      lastUsedAt: Math.max(Number(existing.lastUsedAt || 0), Number(mem.lastUsedAt || 0)),
      createdAt:
        existing.createdAt && mem.createdAt
          ? Math.min(existing.createdAt, mem.createdAt)
          : existing.createdAt || mem.createdAt || Date.now(),
      origin: existing.origin === 'manual' || mem.origin === 'manual' ? 'manual' : 'auto',
    });
  };

  // Start with main-system disk memories first so their content is never overwritten
  for (const dm of diskList) upsert(dm, true);
  // Append only new CLI learning points and reinforce matches
  for (const cm of cliList) upsert(cm, false);

  return orderedKeys
    .map((k) => byKey.get(k)!)
    .filter(Boolean)
    .sort(
      (a, b) =>
        Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) ||
        (b.lastUsedAt || b.createdAt || 0) - (a.lastUsedAt || a.createdAt || 0),
    )
    .slice(0, 500);
}

function writeWorkspaceSnapshotToDisk(
  dataDir: string,
  userScope: string,
  snapshot: PiLocalSnapshot,
  options?: { removedMemoryIds?: string[] },
): { ok: boolean; mergedSnapshot: PiLocalSnapshot } {
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    const filePath = path.join(dataDir, 'workspace.json');
    const store = readWorkspaceStore(dataDir);
    const now = Date.now();

    const latestDiskRaw = store.scopes[userScope];
    const latestDiskSnap =
      latestDiskRaw && typeof latestDiskRaw === 'object'
        ? (latestDiskRaw as PiLocalSnapshot)
        : null;

    const mergedMemories = mergeMemoriesAdditiveForCli(
      latestDiskSnap?.memories,
      snapshot.memories,
      options?.removedMemoryIds,
    );

    const mergedSnapshot: PiLocalSnapshot = {
      ...(latestDiskSnap || {}),
      ...snapshot,
      exportedAt: now,
      // Preserve latest main-system fields that CLI does not manage directly
      ...(latestDiskSnap?.sessions?.length ? { sessions: latestDiskSnap.sessions } : {}),
      ...(latestDiskSnap?.activeSessionId ? { activeSessionId: latestDiskSnap.activeSessionId } : {}),
      ...(latestDiskSnap?.boardroomProjects?.length
        ? { boardroomProjects: latestDiskSnap.boardroomProjects }
        : {}),
      ...(latestDiskSnap?.exportedProfile ? { exportedProfile: latestDiskSnap.exportedProfile } : {}),
      memories: mergedMemories,
    };

    store.scopes[userScope] = mergedSnapshot;
    store.updatedAt = now;
    const tmpPath = `${filePath}.${process.pid}.${now}.tmp`;
    fs.writeFileSync(
      tmpPath,
      JSON.stringify(
        {
          version: 1,
          updatedAt: store.updatedAt,
          scopes: store.scopes,
          ...(store.localAccounts ? { localAccounts: store.localAccounts } : {}),
          ...(store.activeProfileId ? { activeProfileId: store.activeProfileId } : {}),
        },
        null,
        2,
      ),
      { mode: 0o600 },
    );
    fs.renameSync(tmpPath, filePath);
    return { ok: true, mergedSnapshot };
  } catch {
    return { ok: false, mergedSnapshot: snapshot };
  }
}

function tryWindowsNativeDpapiUnwrap(dataDir: string): string {
  if (process.platform !== 'win32') return '';
  const masterBin = path.join(dataDir, 'vault.master.bin');
  if (!fs.existsSync(masterBin)) return '';

  try {
    const encBuf = fs.readFileSync(masterBin);
    if (encBuf.length === 0) return '';

    const dpapiUnprotectB64 = (inputB64: string): Buffer | null => {
      const psScript = [
        'Add-Type -AssemblyName System.Security',
        `$enc=[Convert]::FromBase64String('${inputB64}')`,
        '$dec=[System.Security.Cryptography.ProtectedData]::Unprotect($enc,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser)',
        '[Convert]::ToBase64String($dec)',
      ].join('; ');
      const res = spawnSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', psScript],
        { encoding: 'utf8', timeout: 8000, windowsHide: true },
      );
      if (res.status !== 0 || !res.stdout) return null;
      const outB64 = res.stdout.trim().split(/\r?\n/).pop()?.trim() || '';
      if (!outB64) return null;
      return Buffer.from(outB64, 'base64');
    };

    const prefix = encBuf.subarray(0, 3).toString('ascii');
    if (prefix === 'v10' || prefix === 'v11') {
      const localStatePath = path.join(dataDir, 'Local State');
      if (fs.existsSync(localStatePath)) {
        const localState = JSON.parse(fs.readFileSync(localStatePath, 'utf8')) as {
          os_crypt?: { encrypted_key?: string };
        };
        const encryptedKeyB64 = localState?.os_crypt?.encrypted_key;
        if (encryptedKeyB64) {
          const encryptedKeyBytes = Buffer.from(encryptedKeyB64, 'base64');
          const keyNoPrefix =
            encryptedKeyBytes.subarray(0, 5).toString('ascii') === 'DPAPI'
              ? encryptedKeyBytes.subarray(5)
              : encryptedKeyBytes;
          const aesKey = dpapiUnprotectB64(keyNoPrefix.toString('base64'));
          if (aesKey && aesKey.length === 32 && encBuf.length > 3 + 12 + 16) {
            const iv = encBuf.subarray(3, 15);
            const tag = encBuf.subarray(encBuf.length - 16);
            const ciphertext = encBuf.subarray(15, encBuf.length - 16);
            const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, iv);
            decipher.setAuthTag(tag);
            const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
            const plainStr = plain.toString('utf8').trim();
            if (Buffer.from(plainStr, 'base64').length === 32) {
              return plainStr;
            }
          }
        }
      }
    }

    // Fallback: direct DPAPI blob
    const rawDec = dpapiUnprotectB64(encBuf.toString('base64'));
    if (rawDec) {
      const asText = rawDec.toString('utf8').trim();
      if (Buffer.from(asText, 'base64').length === 32) return asText;
      if (rawDec.length === 32) return rawDec.toString('base64');
    }
  } catch {
    // ignore
  }
  return '';
}

function tryUnwrapMasterKeyFromInstalledExe(
  exePath: string | null,
  dataDir: string,
): string {
  const envMaster = (process.env.PIAGENT_VAULT_MASTER_KEY || '').trim();
  if (envMaster) return envMaster;

  const keyFile = path.join(dataDir, 'vault.key');
  const masterBin = path.join(dataDir, 'vault.master.bin');
  if (fs.existsSync(keyFile) || !fs.existsSync(masterBin)) {
    return '';
  }

  const trySpawnBridge = (command: string, args: string[]): string => {
    const outFile = path.join(
      os.tmpdir(),
      `pi-cli-bridge-${process.pid}-${Date.now()}.json`,
    );
    try {
      const env = { ...process.env };
      delete env.ELECTRON_RUN_AS_NODE;
      const result = spawnSync(command, args, {
        env: {
          ...env,
          PIAGENT_CLI_VAULT_BRIDGE: '1',
          PIAGENT_DATA_DIR: dataDir,
          PIAGENT_CLI_BRIDGE_OUT: outFile,
        },
        encoding: 'utf8',
        timeout: 10000,
        windowsHide: true,
      });

      if (fs.existsSync(outFile)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(outFile, 'utf8')) as {
            ok?: boolean;
            masterKeyB64?: string;
          };
          if (parsed.ok && parsed.masterKeyB64) {
            return parsed.masterKeyB64.trim();
          }
        } catch {
          // ignore
        }
      }

      const stdout = String(result.stdout || '');
      const match = stdout.match(/__PI_BRIDGE_START__([\s\S]*?)__PI_BRIDGE_END__/);
      if (match?.[1]) {
        const parsed = JSON.parse(match[1]) as { ok?: boolean; masterKeyB64?: string };
        if (parsed.ok && parsed.masterKeyB64) {
          return parsed.masterKeyB64.trim();
        }
      }
    } catch {
      // ignore
    } finally {
      try {
        if (fs.existsSync(outFile)) fs.unlinkSync(outFile);
      } catch {
        // ignore
      }
    }
    return '';
  };

  if (exePath) {
    const key = trySpawnBridge(exePath, ['--pi-cli-vault-bridge']);
    if (key) return key;
  }

  // Fallback for local source dev mode
  const parentElectron = path.resolve(
    process.cwd(),
    '..',
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'electron.cmd' : 'electron',
  );
  const parentMainCjs = path.resolve(process.cwd(), '..', 'electron', 'main.cjs');
  if (fs.existsSync(parentElectron) && fs.existsSync(parentMainCjs)) {
    const key = trySpawnBridge(parentElectron, [
      parentMainCjs,
      '--pi-cli-vault-bridge',
    ]);
    if (key) return key;
  }

  // Pure Windows native Chromium Local State + DPAPI fallback
  return tryWindowsNativeDpapiUnwrap(dataDir);
}

function sanitizeSecretBucket(
  rawBucket: Record<string, VaultSecretEntry> | undefined,
): Record<string, VaultSecretEntry> {
  const result = Object.create(null) as Record<string, VaultSecretEntry>;
  if (!rawBucket || typeof rawBucket !== 'object') return result;
  for (const [k, v] of Object.entries(rawBucket)) {
    const upper = k.trim().toUpperCase();
    if (SAFE_VAULT_KEY_REGEX.test(upper) && v?.value?.trim()) {
      result[upper] = {
        value: v.value.trim(),
        updatedAt: typeof v.updatedAt === 'number' ? v.updatedAt : Date.now(),
      };
    }
  }
  return result;
}

function decryptAllVaultScopes(
  dataDir: string,
  bridgeMasterB64: string,
): DecryptedVaultAll {
  const empty: DecryptedVaultAll = {
    scopedSecrets: Object.create(null),
    legacyUnscoped: Object.create(null),
  };

  const secretsFile = path.join(dataDir, 'secrets.vault.enc');
  const candidateFiles = [secretsFile, `${secretsFile}.bak`].filter((p) =>
    fs.existsSync(p),
  );
  if (candidateFiles.length === 0) {
    return empty;
  }

  const candidateKeys: Buffer[] = [];
  const pushKey = (rawB64: string) => {
    const clean = rawB64.trim();
    if (!clean) return;
    const buf = Buffer.from(clean, 'base64');
    const key =
      buf.length === 32 ? buf : crypto.createHash('sha256').update(buf).digest();
    if (!candidateKeys.some((k) => k.equals(key))) {
      candidateKeys.push(key);
    }
  };

  if (bridgeMasterB64) pushKey(bridgeMasterB64);
  if (process.env.PIAGENT_VAULT_MASTER_KEY) {
    pushKey(process.env.PIAGENT_VAULT_MASTER_KEY);
  }
  const keyFile = path.join(dataDir, 'vault.key');
  for (const kf of [keyFile, `${keyFile}.bak`]) {
    if (fs.existsSync(kf)) {
      try {
        pushKey(fs.readFileSync(kf, 'utf8'));
      } catch {
        // ignore
      }
    }
  }

  for (const file of candidateFiles) {
    try {
      const parsed = JSON.parse(
        fs.readFileSync(file, 'utf8'),
      ) as Partial<EncryptedVaultEnvelope>;
      if (
        parsed.version !== 1 ||
        parsed.algorithm !== 'aes-256-gcm' ||
        !parsed.iv ||
        !parsed.tag ||
        !parsed.ciphertext
      ) {
        continue;
      }
      const iv = Buffer.from(parsed.iv, 'base64');
      const tag = Buffer.from(parsed.tag, 'base64');
      const ciphertext = Buffer.from(parsed.ciphertext, 'base64');

      for (const key of candidateKeys) {
        try {
          const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
          decipher.setAAD(VAULT_AAD);
          decipher.setAuthTag(tag);
          const decrypted = Buffer.concat([
            decipher.update(ciphertext),
            decipher.final(),
          ]);
          const payload = JSON.parse(decrypted.toString('utf8')) as {
            version?: number;
            secrets?: Record<string, VaultSecretEntry>;
            scopedSecrets?: Record<string, Record<string, VaultSecretEntry>>;
            legacyUnscoped?: Record<string, VaultSecretEntry>;
          };

          const out: DecryptedVaultAll = {
            scopedSecrets: Object.create(null),
            legacyUnscoped: sanitizeSecretBucket(
              payload.version === 1 ? payload.secrets : payload.legacyUnscoped,
            ),
            matchedKey: key,
          };
          if (payload.scopedSecrets && typeof payload.scopedSecrets === 'object') {
            for (const [scopeKey, bucket] of Object.entries(payload.scopedSecrets)) {
              const normalized = normalizeUserScope(scopeKey);
              if (normalized) {
                out.scopedSecrets[normalized] = sanitizeSecretBucket(bucket);
              }
            }
          }
          return out;
        } catch {
          // try next key
        }
      }
    } catch {
      // try backup file
    }
  }

  return {
    ...empty,
    matchedKey: candidateKeys[0] || null,
  };
}

function writeEncryptedVaultPayload(
  dataDir: string,
  key: Buffer,
  payload: DecryptedVaultAll,
): boolean {
  try {
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const secretsFile = path.join(dataDir, 'secrets.vault.enc');
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(VAULT_AAD);
    const diskPayload = {
      version: 2,
      scopedSecrets: payload.scopedSecrets,
      legacyUnscoped: payload.legacyUnscoped,
    };
    const plaintext = Buffer.from(JSON.stringify(diskPayload), 'utf8');
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();
    const envelope: EncryptedVaultEnvelope = {
      version: 1,
      algorithm: 'aes-256-gcm',
      updatedAt: Date.now(),
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      ciphertext: ciphertext.toString('base64'),
    };
    if (fs.existsSync(secretsFile)) {
      try {
        fs.copyFileSync(secretsFile, `${secretsFile}.bak`);
      } catch {
        // non-fatal backup failure
      }
    }
    const tmpPath = `${secretsFile}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(envelope, null, 2), { mode: 0o600 });
    fs.renameSync(tmpPath, secretsFile);
    return true;
  } catch {
    return false;
  }
}

function scanElectronLocalStorageAccounts(dataDir: string): {
  accounts: StoredLocalAccountSummary[];
  activeProfileId: string | null;
} {
  const accounts: StoredLocalAccountSummary[] = [];
  let activeProfileId: string | null = null;
  const levelDbDir = path.join(dataDir, 'Local Storage', 'leveldb');
  if (!fs.existsSync(levelDbDir)) {
    return { accounts, activeProfileId };
  }

  try {
    const files = fs
      .readdirSync(levelDbDir)
      .filter((f) => /\.(ldb|log)$/i.test(f))
      .slice(0, 30);

    for (const f of files) {
      const full = path.join(levelDbDir, f);
      let rawText = '';
      try {
        const stat = fs.statSync(full);
        if (stat.size > 16 * 1024 * 1024) continue;
        // Read UTF-8 + latin1 stripped nulls to inspect Chromium LevelDB string records
        const buf = fs.readFileSync(full);
        rawText = buf.toString('utf8').replace(/\u0000/g, '');
      } catch {
        continue;
      }

      // Extract firebase:authUser JSON records
      const fbUserRe = /\{"uid":"([a-zA-Z0-9_-]{8,80})","email":"([^"\\]+)"(?:,"emailVerified":(?:true|false))?(?:,"displayName":"([^"\\]*)")?/g;
      let m: RegExpExecArray | null;
      while ((m = fbUserRe.exec(rawText)) !== null) {
        const uid = m[1].trim();
        const email = m[2].trim();
        const name = (m[3] || email.split('@')[0] || 'Usuario PiAgent').trim();
        if (uid && email) {
          accounts.push({
            profile: {
              id: uid,
              name,
              email,
              bio: '',
              preferredTheme: 'silver',
              createdAt: Date.now(),
              lastLoginAt: Date.now(),
              authSource: 'cloud',
            },
            salt: '',
            passwordHash: '',
          });
        }
      }

      // Extract pi_31416_local_accounts_v1 records
      const localMarker = rawText.indexOf('"passwordHash":"');
      if (localMarker !== -1) {
        const arrRe = /\[\s*\{"profile":\{"id":"[^"]+"[\s\S]{10,4000}?\}\s*\]/g;
        while ((m = arrRe.exec(rawText)) !== null) {
          try {
            const parsed = JSON.parse(m[0]) as unknown;
            if (Array.isArray(parsed)) {
              for (const rec of parsed) {
                const r = rec as Partial<StoredLocalAccountSummary>;
                if (r?.profile?.id && r?.profile?.email) {
                  accounts.push({
                    profile: r.profile,
                    salt: r.salt || '',
                    passwordHash: r.passwordHash || '',
                  });
                }
              }
            }
          } catch {
            // ignore partial/corrupt leveldb block
          }
        }
      }

      const activeMatch = rawText.match(/pi_31416_active_profile_id_v1[^\x20-\x7e]*([a-zA-Z0-9_-]{6,80})/);
      if (activeMatch?.[1] && !activeProfileId) {
        activeProfileId = activeMatch[1].trim();
      }
    }
  } catch {
    // ignore read-only scan errors
  }

  return { accounts, activeProfileId };
}

function mergeDiscoveredAccounts(
  sources: Array<{
    storeAccounts: StoredLocalAccountSummary[];
    serverAccounts: StoredLocalAccountSummary[];
    store: WorkspaceDiskStore;
    decryptedVault: DecryptedVaultAll;
    levelDbAccounts: StoredLocalAccountSummary[];
  }>,
): StoredLocalAccountSummary[] {
  const byId = new Map<string, StoredLocalAccountSummary>();

  const upsert = (cand: StoredLocalAccountSummary) => {
    if (!cand?.profile?.id) return;
    const id = cand.profile.id.trim();
    const prev = byId.get(id);
    if (!prev) {
      byId.set(id, cand);
      return;
    }
    const prevRealEmail =
      prev.profile.email && !prev.profile.email.endsWith('@piagent.local');
    const candRealEmail =
      cand.profile.email && !cand.profile.email.endsWith('@piagent.local');

    byId.set(id, {
      profile: {
        ...prev.profile,
        ...cand.profile,
        email: candRealEmail ? cand.profile.email : prev.profile.email,
        name:
          cand.profile.name && cand.profile.name !== 'Usuario PiAgent'
            ? cand.profile.name
            : prev.profile.name,
        preferredTheme: cand.profile.preferredTheme || prev.profile.preferredTheme || 'silver',
      },
      salt: cand.salt || prev.salt || '',
      passwordHash: cand.passwordHash || prev.passwordHash || '',
    });
  };

  for (const src of sources) {
    for (const acc of src.storeAccounts) upsert(acc);
    for (const acc of src.serverAccounts) upsert(acc);
    for (const acc of src.levelDbAccounts) upsert(acc);

    // Recover from workspace.json scopes (even if localAccounts was empty!)
    for (const [scopeKey, rawSnap] of Object.entries(src.store.scopes || {})) {
      const normalized = normalizeUserScope(scopeKey);
      if (!normalized) continue;
      const profileId = normalized.replace(/^user_/, '');
      const snap =
        rawSnap && typeof rawSnap === 'object' ? (rawSnap as PiLocalSnapshot) : null;
      const exp = snap?.exportedProfile;
      if (exp && exp.email) {
        upsert({
          profile: {
            id: exp.id || profileId,
            name: exp.name || exp.email.split('@')[0] || 'Usuario PiAgent',
            email: exp.email,
            bio: exp.bio || '',
            preferredTheme: exp.preferredTheme || 'silver',
            createdAt: exp.createdAt || Date.now(),
            lastLoginAt: exp.lastLoginAt || Date.now(),
            authSource: exp.authSource || (exp.localPasswordHash ? 'local' : 'cloud'),
            ...(exp.photoURL ? { photoURL: exp.photoURL } : {}),
          },
          salt: exp.localPasswordSalt || '',
          passwordHash: exp.localPasswordHash || '',
        });
      } else {
        upsert({
          profile: {
            id: profileId,
            name: 'Usuario PiAgent',
            email: `${profileId}@piagent.local`,
            bio: '',
            preferredTheme: 'silver',
            createdAt: Date.now(),
            lastLoginAt: Date.now(),
            authSource: 'cloud',
          },
          salt: '',
          passwordHash: '',
        });
      }
    }

    // Recover from decrypted secrets.vault.enc scopedSecrets!
    for (const scopeKey of Object.keys(src.decryptedVault.scopedSecrets || {})) {
      const normalized = normalizeUserScope(scopeKey);
      if (!normalized) continue;
      const bucket = src.decryptedVault.scopedSecrets[normalized];
      if (!bucket || Object.keys(bucket).length === 0) continue;
      const profileId = normalized.replace(/^user_/, '');
      upsert({
        profile: {
          id: profileId,
          name: 'Usuario PiAgent',
          email: `${profileId}@piagent.local`,
          bio: '',
          preferredTheme: 'silver',
          createdAt: Date.now(),
          lastLoginAt: Date.now(),
          authSource: 'cloud',
        },
        salt: '',
        passwordHash: '',
      });
    }
  }

  return Array.from(byId.values());
}

function maskSecret(val: string): string {
  const clean = val.trim();
  if (!clean) return '';
  if (clean.length <= 8) return '•'.repeat(Math.max(6, clean.length));
  return `${clean.slice(0, 3)}••••${clean.slice(-4)}`;
}

function verifyPasswordPbkdf2(
  password: string,
  saltB64: string,
  expectedHashB64: string,
): boolean {
  if (!saltB64 || !expectedHashB64) return false;
  try {
    const salt = Buffer.from(saltB64, 'base64');
    const expected = Buffer.from(expectedHashB64, 'base64');
    if (salt.length === 0 || expected.length === 0) return false;
    const derived = crypto.pbkdf2Sync(password, salt, 150000, 32, 'sha256');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

let pipedLinesBuffer: string[] | null = null;
let pipedReadDone = false;

async function readNextPipedLine(question: string): Promise<string> {
  process.stdout.write(question);
  if (!pipedReadDone) {
    pipedReadDone = true;
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    pipedLinesBuffer = Buffer.concat(chunks).toString('utf8').split(/\r?\n/);
  }
  return pipedLinesBuffer?.shift() ?? '';
}

async function promptLine(question: string): Promise<string> {
  if (!process.stdin.isTTY) {
    return readNextPipedLine(question);
  }
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: true,
  });
  return new Promise((resolve) => {
    let settled = false;
    rl.once('close', () => {
      if (!settled) {
        settled = true;
        resolve('');
      }
    });
    rl.question(question, (answer) => {
      settled = true;
      rl.close();
      resolve(answer);
    });
  });
}

async function promptPassword(question: string): Promise<string> {
  if (!process.stdin.isTTY) {
    return (await promptLine(question)).trim();
  }

  return new Promise((resolve) => {
    process.stdout.write(question);
    const stdin = process.stdin;
    const wasRaw = Boolean(stdin.isRaw);
    stdin.setRawMode(true);
    stdin.resume();

    let value = '';
    const onData = (chunk: Buffer) => {
      const str = chunk.toString('utf8');
      for (const ch of str) {
        if (ch === '\r' || ch === '\n') {
          stdin.setRawMode(wasRaw);
          stdin.pause();
          stdin.removeListener('data', onData);
          process.stdout.write('\n');
          resolve(value);
          return;
        }
        if (ch === '\u0003') {
          stdin.setRawMode(wasRaw);
          stdin.pause();
          stdin.removeListener('data', onData);
          process.stdout.write('\n');
          process.exit(0);
        }
        if (ch === '\u007f' || ch === '\b') {
          if (value.length > 0) {
            value = value.slice(0, -1);
            process.stdout.write('\b \b');
          }
          continue;
        }
        if (ch >= ' ') {
          value += ch;
          process.stdout.write('*');
        }
      }
    };

    stdin.on('data', onData);
  });
}

export async function inspectInstalledPiAgentDesktop(): Promise<InstalledDesktopCheckResult> {
  const dataDir = resolvePiAgentDataDir();
  const exePath = findInstalledPiAgentExe();
  const runningLocalServerUrl = await detectRunningLocalPiServer();
  const workspaceFile = path.join(dataDir, 'workspace.json');
  const hasWorkspaceFile = fs.existsSync(workspaceFile);
  const hasVaultFile =
    fs.existsSync(path.join(dataDir, 'secrets.vault.enc')) ||
    fs.existsSync(path.join(dataDir, 'vault.master.bin')) ||
    fs.existsSync(path.join(dataDir, 'vault.key'));

  const requireExeOnWin =
    process.platform === 'win32' &&
    process.env.PIAGENT_CLI_SKIP_EXE_CHECK !== '1';

  const bridgeMasterB64 = tryUnwrapMasterKeyFromInstalledExe(exePath, dataDir);
  const decryptedVault = decryptAllVaultScopes(dataDir, bridgeMasterB64);
  const store = readWorkspaceStore(dataDir);
  const serverAccountsState = await fetchLocalAccountsFromServer(runningLocalServerUrl);
  const levelDbState = scanElectronLocalStorageAccounts(dataDir);

  const accounts = mergeDiscoveredAccounts([
    {
      storeAccounts: store.localAccounts || [],
      serverAccounts: serverAccountsState.accounts,
      store,
      decryptedVault,
      levelDbAccounts: levelDbState.accounts,
    },
  ]);

  const activeProfileId =
    store.activeProfileId ||
    serverAccountsState.activeProfileId ||
    levelDbState.activeProfileId ||
    null;

  if (requireExeOnWin && !exePath && !runningLocalServerUrl) {
    return {
      ok: false,
      dataDir,
      exePath: null,
      runningLocalServerUrl: null,
      hasWorkspaceFile,
      hasVaultFile,
      accounts,
      activeProfileId,
      bridgeMasterB64,
      decryptedVault,
      errorTitle: 'No se encontró la instalación de PiAgent Desktop (.exe).',
      errorDetail:
        'Para usar PiAgentCLI primero debes instalar PiAgent Desktop (.exe) e iniciar sesión en él para que exista tu cuenta y bóveda del sistema.',
    };
  }

  if (accounts.length === 0) {
    const encryptedWithLockedMaster =
      fs.existsSync(path.join(dataDir, 'secrets.vault.enc')) &&
      fs.existsSync(path.join(dataDir, 'vault.master.bin')) &&
      !bridgeMasterB64;

    if (encryptedWithLockedMaster) {
      return {
        ok: false,
        dataDir,
        exePath,
        runningLocalServerUrl,
        hasWorkspaceFile,
        hasVaultFile,
        accounts,
        activeProfileId,
        bridgeMasterB64,
        decryptedVault,
        errorTitle: 'No se pudo desbloquear la llave maestra DPAPI de la bóveda.',
        errorDetail:
          `Se detectó tu bóveda cifrada en "${dataDir}", pero no se pudo abrir con el bridge de PiAgent Desktop. Asegúrate de ejecutar PiAgentCLI con el mismo usuario de Windows con el que instalaste PiAgent Desktop.`,
      };
    }

    return {
      ok: false,
      dataDir,
      exePath,
      runningLocalServerUrl,
      hasWorkspaceFile,
      hasVaultFile,
      accounts,
      activeProfileId,
      bridgeMasterB64,
      decryptedVault,
      errorTitle: 'La bóveda del sistema de PiAgent aún no está inicializada.',
      errorDetail:
        `Se revisó "${dataDir}", pero no hay cuentas ni credenciales guardadas. Abre PiAgent Desktop (.exe), inicia sesión y guarda al menos una llave antes de usar PiAgentCLI.`,
    };
  }

  return {
    ok: true,
    dataDir,
    exePath,
    runningLocalServerUrl,
    hasWorkspaceFile,
    hasVaultFile,
    accounts,
    activeProfileId,
    bridgeMasterB64,
    decryptedVault,
  };
}

export async function authenticateWithDesktopVault(options?: {
  email?: string;
}): Promise<AuthenticatedCliSession> {
  const sys = await inspectInstalledPiAgentDesktop();
  if (!sys.ok) {
    throw new Error(`${sys.errorTitle}\n${sys.errorDetail}`);
  }

  const accounts = sys.accounts;
  const defaultAccount =
    accounts.find((a) => a.profile.id === sys.activeProfileId) || accounts[0];

  console.log(`\x1b[90mBóveda detectada:\x1b[0m ${sys.dataDir}`);
  if (sys.exePath) {
    console.log(`\x1b[90mPiAgent Desktop:\x1b[0m  ${sys.exePath}`);
  } else if (sys.runningLocalServerUrl) {
    console.log(`\x1b[90mPiAgent activo:\x1b[0m   ${sys.runningLocalServerUrl}`);
  }

  console.log('\n\x1b[1mCuentas disponibles en tu bóveda:\x1b[0m');
  accounts.forEach((acc, idx) => {
    const marker = acc.profile.id === defaultAccount.profile.id ? ' (última activa)' : '';
    const sourceTag = acc.salt && acc.passwordHash ? 'Local' : 'Cloud/Google';
    console.log(
      `  \x1b[36m${idx + 1}.\x1b[0m ${acc.profile.name} \x1b[90m<${acc.profile.email}> · ${sourceTag}${marker}\x1b[0m`,
    );
  });
  console.log('');

  let chosenAccount: StoredLocalAccountSummary | undefined;
  const preselectedEmail = (
    options?.email ||
    process.env.PIAGENT_CLI_EMAIL ||
    ''
  )
    .trim()
    .toLowerCase();

  if (preselectedEmail) {
    chosenAccount = accounts.find(
      (a) => a.profile.email.toLowerCase() === preselectedEmail,
    );
  }

  let selectedByExplicitEmail = Boolean(chosenAccount);

  for (let attempt = 0; attempt < 4 && !chosenAccount; attempt++) {
    const defaultHint = defaultAccount ? ` [${defaultAccount.profile.email}]` : '';
    const rawInput = (
      await promptLine(`Correo o número de cuenta${defaultHint}: `)
    ).trim();

    if (!rawInput && defaultAccount) {
      chosenAccount = defaultAccount;
      break;
    }

    const num = Number(rawInput);
    if (Number.isInteger(num) && num >= 1 && num <= accounts.length) {
      chosenAccount = accounts[num - 1];
      break;
    }

    const byEmail = accounts.find(
      (a) => a.profile.email.toLowerCase() === rawInput.toLowerCase(),
    );
    if (byEmail) {
      chosenAccount = byEmail;
      selectedByExplicitEmail = true;
      break;
    }
    console.log('\x1b[33mNo encontré esa cuenta en la bóveda local. Intenta de nuevo.\x1b[0m');
  }

  if (!chosenAccount) {
    throw new Error('No se seleccionó una cuenta válida.');
  }

  if (chosenAccount.salt && chosenAccount.passwordHash) {
    const envPass = process.env.PIAGENT_CLI_PASSWORD;
    let verified = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      const candidate =
        attempt === 0 && typeof envPass === 'string' && envPass.length > 0
          ? envPass
          : await promptPassword(`Contraseña de ${chosenAccount.profile.email}: `);
      if (
        verifyPasswordPbkdf2(
          candidate,
          chosenAccount.salt,
          chosenAccount.passwordHash,
        )
      ) {
        verified = true;
        break;
      }
      console.log('\x1b[31mContraseña incorrecta.\x1b[0m');
    }
    if (!verified) {
      throw new Error('Autenticación fallida. Acceso denegado a la bóveda del sistema.');
    }
  } else if (!selectedByExplicitEmail) {
    const envEmailConfirm = (process.env.PIAGENT_CLI_EMAIL || '').trim().toLowerCase();
    if (
      !envEmailConfirm ||
      envEmailConfirm !== chosenAccount.profile.email.toLowerCase()
    ) {
      const confirmEmail = (
        await promptLine(
          `Perfil Google Cloud detectado. Confirma tu correo (o Enter para ${chosenAccount.profile.email}): `,
        )
      )
        .trim()
        .toLowerCase();
      if (
        confirmEmail !== '' &&
        confirmEmail !== chosenAccount.profile.email.toLowerCase()
      ) {
        throw new Error('Confirmación de correo incorrecta.');
      }
    }
  }

  const userScope = normalizeUserScope(chosenAccount.profile.id);
  if (!userScope) {
    throw new Error('Identificador de usuario inválido en la bóveda.');
  }

  const store = readWorkspaceStore(sys.dataDir);
  const rawSnap = store.scopes?.[userScope];
  const snapshot =
    rawSnap && typeof rawSnap === 'object' ? (rawSnap as PiLocalSnapshot) : null;

  const config: PiControlConfig = {
    ...DEFAULT_CONFIG,
    ...(snapshot?.config || {}),
    connectorProfilesByKey: {
      ...DEFAULT_CONNECTOR_PROFILES,
      ...(snapshot?.config?.connectorProfilesByKey || {}),
    },
  };

  const roles =
    Array.isArray(snapshot?.roles) && snapshot.roles.length > 0
      ? snapshot.roles
      : DEFAULT_ROLES;
  let activeRole =
    roles.find((r) => r.id === snapshot?.activeRoleId) || roles[0];
  const memories: MemoryItem[] = Array.isArray(snapshot?.memories)
    ? [...snapshot.memories]
    : [];

  const scopedSecrets: Record<string, VaultSecretEntry> = sys.decryptedVault.scopedSecrets[userScope]
    ? { ...sys.decryptedVault.scopedSecrets[userScope] }
    : Object.create(null);
  const usingScopedBucket = Object.keys(scopedSecrets).length > 0;
  const decryptedSecrets: Record<string, VaultSecretEntry> = usingScopedBucket
    ? scopedSecrets
    : { ...sys.decryptedVault.legacyUnscoped };

  const rebuildSecretsStatus = (): VaultSecretStatus[] => {
    const orderedSecretNames = Array.from(
      new Set([...TRACKED_SECRET_NAMES, ...Object.keys(decryptedSecrets)]),
    );
    return orderedSecretNames.map((name) => {
      const entry = decryptedSecrets[name];
      if (entry?.value) {
        return {
          name,
          configured: true,
          source: 'vault',
          maskedPreview:
            name === 'CORPORATE_PROXY_URL' ? entry.value : maskSecret(entry.value),
          updatedAt: entry.updatedAt,
        };
      }
      return {
        name,
        configured: false,
        source: 'none',
        maskedPreview: '',
        updatedAt: null,
      };
    });
  };

  let currentSnapshot: PiLocalSnapshot | null = snapshot;
  const masterKeyForWrite: Buffer | null = sys.decryptedVault.matchedKey || null;

  const persistWorkspace = (options?: { removedMemoryIds?: string[] }): boolean => {
    const now = Date.now();
    const baseSnap: PiLocalSnapshot = currentSnapshot || {
      version: 2,
      exportedAt: now,
      activeRoleId: activeRole.id,
      roles,
      memories: [],
      config,
    };
    const updatedSnapshot: PiLocalSnapshot = {
      ...baseSnap,
      exportedAt: now,
      activeRoleId: activeRole.id,
      roles,
      memories: memories.slice(0, 500),
      config: {
        ...config,
        connectorProfilesByKey: {
          ...DEFAULT_CONNECTOR_PROFILES,
          ...(config.connectorProfilesByKey || {}),
        },
        savedConnectors: Array.isArray(config.savedConnectors)
          ? [...config.savedConnectors]
          : [],
      },
    };
    const writeRes = writeWorkspaceSnapshotToDisk(sys.dataDir, userScope, updatedSnapshot, options);
    currentSnapshot = writeRes.mergedSnapshot;
    session.snapshot = writeRes.mergedSnapshot;
    if (Array.isArray(writeRes.mergedSnapshot.memories)) {
      memories.splice(0, memories.length, ...writeRes.mergedSnapshot.memories);
    }
    return writeRes.ok;
  };

  const getSecret = (envName: string): string => {
    const clean = (envName || '').trim().toUpperCase();
    if (!clean || clean === 'NONE') return '';
    return decryptedSecrets[clean]?.value || '';
  };

  const saveSecretToVault = (
    rawEnvName: string,
    rawValue: string,
  ): { ok: boolean; name?: string; maskedPreview?: string; error?: string } => {
    const name = (rawEnvName || '').trim().toUpperCase();
    if (!name || !SAFE_VAULT_KEY_REGEX.test(name)) {
      return {
        ok: false,
        error:
          'Nombre de llave inválido. Usa solo mayúsculas, números y guion bajo (ej. OPENAI_API_KEY, GROQ_API_KEY, MI_API_KEY).',
      };
    }
    const cleanVal = (rawValue || '').replace(/[\r\n]/g, '').trim();
    if (!cleanVal) {
      return { ok: false, error: 'El valor de la credencial no puede estar vacío.' };
    }
    if (name === 'CORPORATE_PROXY_URL') {
      try {
        const u = new URL(cleanVal);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') {
          return { ok: false, error: 'La URL del proxy debe usar http:// o https://.' };
        }
      } catch {
        return { ok: false, error: 'URL de proxy inválida.' };
      }
    }

    const now = Date.now();
    decryptedSecrets[name] = { value: cleanVal, updatedAt: now };

    if (!masterKeyForWrite) {
      session.secretsStatus = rebuildSecretsStatus();
      return {
        ok: true,
        name,
        maskedPreview: name === 'CORPORATE_PROXY_URL' ? cleanVal : maskSecret(cleanVal),
        error: 'Guardada en esta sesión (no se encontró llave maestra para persistir en secrets.vault.enc).',
      };
    }

    // Re-read current vault from disk so we don't overwrite other users' buckets
    const latestVault = decryptAllVaultScopes(sys.dataDir, sys.bridgeMasterB64);
    const targetBucket = latestVault.scopedSecrets[userScope]
      ? { ...latestVault.scopedSecrets[userScope] }
      : Object.create(null);
    targetBucket[name] = { value: cleanVal, updatedAt: now };
    latestVault.scopedSecrets[userScope] = targetBucket;

    const written = writeEncryptedVaultPayload(
      sys.dataDir,
      latestVault.matchedKey || masterKeyForWrite,
      latestVault,
    );
    session.secretsStatus = rebuildSecretsStatus();
    if (!written) {
      return {
        ok: false,
        error: 'No se pudo escribir en secrets.vault.enc. Verifica permisos del directorio.',
      };
    }
    return {
      ok: true,
      name,
      maskedPreview: name === 'CORPORATE_PROXY_URL' ? cleanVal : maskSecret(cleanVal),
    };
  };

  const deleteSecretFromVault = (
    rawEnvName: string,
  ): { ok: boolean; error?: string } => {
    const name = (rawEnvName || '').trim().toUpperCase();
    if (!name || !SAFE_VAULT_KEY_REGEX.test(name)) {
      return { ok: false, error: 'Nombre de llave inválido.' };
    }
    delete decryptedSecrets[name];
    if (masterKeyForWrite) {
      const latestVault = decryptAllVaultScopes(sys.dataDir, sys.bridgeMasterB64);
      if (latestVault.scopedSecrets[userScope]) {
        delete latestVault.scopedSecrets[userScope][name];
      }
      writeEncryptedVaultPayload(
        sys.dataDir,
        latestVault.matchedKey || masterKeyForWrite,
        latestVault,
      );
    }
    session.secretsStatus = rebuildSecretsStatus();
    return { ok: true };
  };

  const normalizeMemoryKey = (text: string): string =>
    text
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .slice(0, 140);

  const saveMemoryToVault = (
    content: string,
    category: MemoryCategory = 'conocimiento',
    importance = 4,
  ): boolean => {
    const clean = content.trim().slice(0, 500);
    if (!clean) return false;
    const now = Date.now();
    const key = normalizeMemoryKey(clean);
    if (!key) return false;

    const existing = memories.find((m) => normalizeMemoryKey(m.content) === key);
    if (existing) {
      // Non-destructive: keep main-system content intact, only reinforce metadata
      existing.reinforcements = (existing.reinforcements || 1) + 1;
      existing.lastUsedAt = now;
      existing.importance = Math.max(existing.importance || 1, Math.min(5, Math.max(1, importance)));
      return persistWorkspace();
    }

    const item: MemoryItem = {
      id: `mem_cli_${now}_${Math.random().toString(36).slice(2, 6)}`,
      content: clean,
      category,
      importance: Math.min(5, Math.max(1, importance)),
      pinned: false,
      sourceRole: activeRole.title,
      origin: 'auto',
      reinforcements: 1,
      createdAt: now,
      lastUsedAt: now,
    };
    memories.unshift(item);

    // Keep vault compact (max 500 memories): prune lowest-value non-pinned entries
    if (memories.length > 500) {
      const sortable = memories
        .map((m, idx) => ({ m, idx }))
        .filter((entry) => !entry.m.pinned)
        .sort(
          (a, b) =>
            (a.m.importance || 1) - (b.m.importance || 1) ||
            (a.m.reinforcements || 1) - (b.m.reinforcements || 1) ||
            (a.m.lastUsedAt || a.m.createdAt || 0) - (b.m.lastUsedAt || b.m.createdAt || 0),
        );
      const excess = memories.length - 500;
      const dropIds = new Set(sortable.slice(0, excess).map((e) => e.m.id));
      for (let i = memories.length - 1; i >= 0; i--) {
        if (dropIds.has(memories[i].id)) {
          memories.splice(i, 1);
        }
      }
    }

    return persistWorkspace();
  };

  const deleteMemoryFromVault = (
    idOrIndex: string | number,
  ): { ok: boolean; removedContent?: string; error?: string } => {
    let idx = -1;
    if (typeof idOrIndex === 'number' && Number.isInteger(idOrIndex)) {
      if (idOrIndex >= 0 && idOrIndex < memories.length) idx = idOrIndex;
    } else {
      const q = String(idOrIndex || '').trim().toLowerCase();
      idx = memories.findIndex(
        (m) => m.id.toLowerCase() === q || m.content.toLowerCase().includes(q),
      );
    }
    if (idx < 0) {
      return { ok: false, error: 'No se encontró esa memoria.' };
    }
    const [removed] = memories.splice(idx, 1);
    persistWorkspace({ removedMemoryIds: removed?.id ? [removed.id] : [] });
    return { ok: true, removedContent: removed.content };
  };

  const setActiveModelInSession = (rawModel: string): boolean => {
    const model = (rawModel || '').trim();
    if (!model) return false;
    const provider = config.aiProvider || 'gemini';

    if (provider === 'ollama') {
      config.ollamaModel = model;
      return persistWorkspace();
    }

    if (provider === 'gemini') {
      config.geminiModel = model;
      return persistWorkspace();
    }

    if (provider === 'oneai') {
      if (!config.connectorProfilesByKey) {
        config.connectorProfilesByKey = { ...DEFAULT_CONNECTOR_PROFILES };
      }
      const prev = getConnectorConfig(config, 'oneai');
      config.connectorProfilesByKey.oneai = {
        ...prev,
        model,
        discoveredModels: Array.from(new Set([model, ...(prev.discoveredModels || [])])).slice(0, 80),
      };
      return persistWorkspace();
    }

    // webservice
    if (config.activeSavedConnectorId) {
      const list = Array.isArray(config.savedConnectors) ? [...config.savedConnectors] : [];
      const idx = list.findIndex((c) => c.id === config.activeSavedConnectorId);
      if (idx >= 0) {
        list[idx] = {
          ...list[idx],
          model,
          discoveredModels: Array.from(
            new Set([model, ...(list[idx].discoveredModels || [])]),
          ).slice(0, 80),
        };
        config.savedConnectors = list;
        config.webserviceModel = model;
        return persistWorkspace();
      }
    }

    const wsKey =
      config.webservicePlatform && config.webservicePlatform !== 'oneai'
        ? config.webservicePlatform
        : 'openai-compat';
    if (!config.connectorProfilesByKey) {
      config.connectorProfilesByKey = { ...DEFAULT_CONNECTOR_PROFILES };
    }
    const prev = getConnectorConfig(config, wsKey);
    config.connectorProfilesByKey[wsKey] = {
      ...prev,
      model,
      discoveredModels: Array.from(new Set([model, ...(prev.discoveredModels || [])])).slice(0, 80),
    };
    config.webserviceModel = model;
    return persistWorkspace();
  };

  const upsertSavedConnector = (
    connector: ApiConnectorProfile,
    activate = true,
  ): boolean => {
    const list = Array.isArray(config.savedConnectors) ? [...config.savedConnectors] : [];
    const idx = list.findIndex(
      (c) => c.id === connector.id || c.name.toLowerCase() === connector.name.toLowerCase(),
    );
    const savedItem: ApiConnectorProfile = {
      ...connector,
      id: idx >= 0 ? list[idx].id : connector.id || `conn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      baseUrl: connector.baseUrl.trim().replace(/\/+$/, ''),
      model: connector.model.trim(),
      secretEnvVar: (connector.secretEnvVar ?? 'WEBSERVICE_API_KEY').trim(),
      customPath: (connector.customPath || '').trim(),
      proxyMode: connector.proxyMode || 'inherit',
      proxyUrl: (connector.proxyUrl || '').trim(),
      headers: Array.isArray(connector.headers) ? connector.headers : [],
      createdAt: idx >= 0 ? list[idx].createdAt : connector.createdAt || Date.now(),
    };

    if (idx >= 0) {
      list[idx] = savedItem;
    } else {
      list.push(savedItem);
    }
    config.savedConnectors = list;

    if (activate) {
      config.aiProvider = 'webservice';
      config.activeSavedConnectorId = savedItem.id;
      config.webservicePlatform = savedItem.platform;
      config.webserviceUrl = savedItem.baseUrl;
      config.webserviceModel = savedItem.model;
      config.webserviceSecretEnvVar = savedItem.secretEnvVar;
      config.webserviceCustomPath = savedItem.customPath || '';
    }
    return persistWorkspace();
  };

  const deleteSavedConnector = (
    idOrName: string,
  ): { ok: boolean; removedName?: string; error?: string } => {
    const query = (idOrName || '').trim().toLowerCase();
    const list = Array.isArray(config.savedConnectors) ? [...config.savedConnectors] : [];
    const idx = list.findIndex(
      (c) => c.id.toLowerCase() === query || c.name.toLowerCase() === query,
    );
    if (idx < 0) {
      return { ok: false, error: 'No se encontró ese webservice guardado.' };
    }
    const [removed] = list.splice(idx, 1);
    config.savedConnectors = list;
    if (config.activeSavedConnectorId === removed.id) {
      config.activeSavedConnectorId = '';
    }
    persistWorkspace();
    return { ok: true, removedName: removed.name };
  };

  const session: AuthenticatedCliSession = {
    profile: chosenAccount.profile,
    userScope,
    dataDir: sys.dataDir,
    exePath: sys.exePath,
    config,
    roles,
    activeRole,
    memories,
    snapshot: currentSnapshot,
    secretsStatus: rebuildSecretsStatus(),
    getSecret,
    saveSecretToVault,
    deleteSecretFromVault,
    saveMemoryToVault,
    deleteMemoryFromVault,
    persistConfigToDisk: persistWorkspace,
    setActiveModelInSession,
    upsertSavedConnector,
    deleteSavedConnector,
    updateActiveRoleInSession: (role: AgentRole) => {
      activeRole = role;
      session.activeRole = role;
      persistWorkspace();
    },
    updateActiveProviderInSession: (patch: Partial<PiControlConfig>) => {
      Object.assign(session.config, patch);
      persistWorkspace();
    },
  };

  return session;
}

export function getConnectorConfig(
  config: PiControlConfig,
  key: WebservicePlatform,
): IsolatedConnectorConfig {
  const baseDefault =
    DEFAULT_CONNECTOR_PROFILES[key] || DEFAULT_CONNECTOR_PROFILES['openai-compat'];
  const stored = config.connectorProfilesByKey?.[key];
  if (stored) {
    return {
      ...baseDefault,
      ...stored,
      platform: key,
      baseUrl: (stored.baseUrl ?? baseDefault.baseUrl).trim(),
      model: (stored.model ?? baseDefault.model).trim(),
      secretEnvVar: (stored.secretEnvVar ?? baseDefault.secretEnvVar).trim(),
      customPath: (stored.customPath ?? baseDefault.customPath).trim(),
      proxyMode: stored.proxyMode || baseDefault.proxyMode,
      proxyUrl: (stored.proxyUrl ?? '').trim(),
      headers: Array.isArray(stored.headers) ? stored.headers : [],
    };
  }
  return { ...baseDefault };
}

export function resolveActiveConnector(config: PiControlConfig): {
  scope: 'oneai' | 'webservice';
  key: WebservicePlatform;
  savedConnector?: ApiConnectorProfile;
  profile: IsolatedConnectorConfig;
} {
  if (config.aiProvider === 'oneai') {
    return {
      scope: 'oneai',
      key: 'oneai',
      profile: getConnectorConfig(config, 'oneai'),
    };
  }
  if (config.activeSavedConnectorId) {
    const saved = (config.savedConnectors || []).find(
      (c) => c.id === config.activeSavedConnectorId,
    );
    if (saved) {
      const def =
        DEFAULT_CONNECTOR_PROFILES[saved.platform] ||
        DEFAULT_CONNECTOR_PROFILES['openai-compat'];
      return {
        scope: 'webservice',
        key: saved.platform,
        savedConnector: saved,
        profile: {
          platform: saved.platform,
          baseUrl: (saved.baseUrl || def.baseUrl).trim(),
          model: (saved.model || def.model).trim(),
          secretEnvVar: (saved.secretEnvVar ?? def.secretEnvVar).trim(),
          customPath: (saved.customPath || '').trim(),
          discoveredModels: saved.discoveredModels || [],
          proxyMode: saved.proxyMode || def.proxyMode,
          proxyUrl: (saved.proxyUrl || '').trim(),
          headers: saved.headers || [],
        },
      };
    }
  }
  const wsKey =
    config.webservicePlatform &&
    config.webservicePlatform !== 'oneai'
      ? config.webservicePlatform
      : 'openai-compat';
  return {
    scope: 'webservice',
    key: wsKey,
    profile: getConnectorConfig(config, wsKey),
  };
}

export function resolveNetworkProxy(
  config: PiControlConfig,
  connector: {
    proxyMode?: ConnectorProxyMode;
    proxyUrl?: string;
    headers?: ProxyAuthHeader[];
  },
): {
  proxyEnabled: boolean;
  proxyUrl?: string;
  customHeaders: ProxyAuthHeader[];
} {
  const mode = connector.proxyMode || 'inherit';
  const ownHeaders = (connector.headers || []).filter((h) => h && h.enabled !== false);
  if (mode === 'direct') {
    return { proxyEnabled: false, customHeaders: ownHeaders };
  }
  if (mode === 'custom') {
    const customProxy = (connector.proxyUrl || '').trim() || undefined;
    return {
      proxyEnabled: Boolean(customProxy),
      proxyUrl: customProxy,
      customHeaders: ownHeaders,
    };
  }
  const globalProxyEnabled = Boolean(config.proxyEnabled);
  const globalProxyUrl = globalProxyEnabled
    ? (config.corporateProxyUrl || '').trim() || undefined
    : undefined;
  return {
    proxyEnabled: globalProxyEnabled,
    proxyUrl: globalProxyUrl,
    customHeaders: ownHeaders,
  };
}

export function describeProviderSwitchOptions(
  session: AuthenticatedCliSession,
): Array<{ provider: AiProvider; label: string; ready: boolean }> {
  const list: Array<{ provider: AiProvider; label: string; ready: boolean }> = [
    {
      provider: 'gemini',
      label: 'Gemini',
      ready: Boolean(session.getSecret('GEMINI_API_KEY')),
    },
    {
      provider: 'oneai',
      label: 'OneAI',
      ready: Boolean(
        session.getSecret('ONEAI_API_KEY') ||
          session.getSecret('ONEAIAPIKEY_API_KEY'),
      ),
    },
    {
      provider: 'webservice',
      label: `Webservice (${session.config.webservicePlatform || 'openai-compat'})`,
      ready: Boolean(
        session.getSecret('OPENAI_API_KEY') ||
          session.getSecret('ANTHROPIC_API_KEY') ||
          session.getSecret('DEEPSEEK_API_KEY') ||
          session.getSecret('OPENROUTER_API_KEY') ||
          session.getSecret('GROQ_API_KEY') ||
          session.getSecret(
            resolveActiveConnector({ ...session.config, aiProvider: 'webservice' })
              .profile.secretEnvVar || 'OPENAI_API_KEY',
          ),
      ),
    },
    {
      provider: 'ollama',
      label: `Ollama (${session.config.ollamaModel || 'llama3.2'})`,
      ready: true,
    },
  ];
  return list;
}

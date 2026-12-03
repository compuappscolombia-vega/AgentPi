import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface VaultSecretEntry {
  value: string;
  updatedAt: number;
}

interface VaultDecryptedPayload {
  version: 1;
  secrets: Record<string, VaultSecretEntry>;
}

interface EncryptedVaultEnvelope {
  version: 1;
  algorithm: 'aes-256-gcm';
  updatedAt: number;
  iv: string;
  tag: string;
  ciphertext: string;
}

export interface VaultSecretStatus {
  name: string;
  configured: boolean;
  source: 'vault' | 'env' | 'none';
  maskedPreview: string;
  updatedAt: number | null;
}

export interface PcVaultSummary {
  initialized: boolean;
  encryption: 'AES-256-GCM';
  usingOsKeychain: boolean;
  isDesktopApp: boolean;
  dataDir: string;
  secretsFile: string;
  workspaceFile: string;
  secretCount: number;
  updatedAt: number | null;
}

const VAULT_AAD = Buffer.from('piagent-pc-vault-v1', 'utf8');
const SAFE_SCOPE_REGEX = /^(guest|user_[a-zA-Z0-9_-]{1,80})$/;

export const SAFE_VAULT_KEY_REGEX =
  /^(API_KEY|GEMINI_API_KEY|FRAMEO_API_KEY|GFLOW_CLI_DAEMON_TOKEN|GFLOW_DAEMON_TOKEN|OLLAMA_API_KEY|WEBSERVICE_API_KEY|ONEAI_API_KEY|ONEAIAPIKEY_API_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY|DEEPSEEK_API_KEY|OPENROUTER_API_KEY|GROQ_API_KEY|HF_TOKEN|HUGGINGFACE_API_KEY|FAL_KEY|REPLICATE_API_TOKEN|RUNWAY_API_KEY|LUMA_API_KEY|STABILITY_API_KEY|POLLINATIONS_API_KEY|PROXY_AUTH_TOKEN|CORPORATE_PROXY_AUTH|CORPORATE_PROXY_URL|[A-Z][A-Z0-9_]{1,48}_(API_KEY|TOKEN|KEY|SECRET))$/;

let cachedDataDir: string | null = null;
let cachedMasterKey: Buffer | null = null;
let cachedVaultPayload: VaultDecryptedPayload = { version: 1, secrets: {} };
let cachedVaultUpdatedAt: number | null = null;
let vaultInitialized = false;
const bootEnvSnapshot = new Map<string, string>();

export function resolvePiAgentDataDir(): string {
  if (cachedDataDir) return cachedDataDir;

  const envOverride = (process.env.PIAGENT_DATA_DIR || '').trim();
  let candidate: string;
  if (envOverride) {
    candidate = path.resolve(envOverride);
  } else if (process.platform === 'win32') {
    const appData =
      process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    candidate = path.join(appData, 'PiAgent');
  } else if (process.platform === 'darwin') {
    candidate = path.join(
      os.homedir(),
      'Library',
      'Application Support',
      'PiAgent',
    );
  } else {
    const xdgConfig =
      process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
    candidate = path.join(xdgConfig, 'piagent');
  }

  try {
    fs.mkdirSync(candidate, { recursive: true, mode: 0o700 });
    cachedDataDir = candidate;
    return candidate;
  } catch {
    const fallback = path.join(os.tmpdir(), 'piagent-vault');
    fs.mkdirSync(fallback, { recursive: true, mode: 0o700 });
    cachedDataDir = fallback;
    return fallback;
  }
}

function getSecretsFilePath(): string {
  return path.join(resolvePiAgentDataDir(), 'secrets.vault.enc');
}

function getWorkspaceFilePath(): string {
  return path.join(resolvePiAgentDataDir(), 'workspace.json');
}

function getKeyFilePath(): string {
  return path.join(resolvePiAgentDataDir(), 'vault.key');
}

function atomicWritePrivateFile(targetPath: string, data: string | Buffer): void {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, data, { mode: 0o600 });
  try {
    fs.chmodSync(tmpPath, 0o600);
  } catch {
    // chmod may be a no-op on Windows NTFS; userData folder inherits user ACL
  }
  fs.renameSync(tmpPath, targetPath);
}

function resolveMasterKey(): Buffer {
  if (cachedMasterKey) return cachedMasterKey;

  const envMasterB64 = (process.env.PIAGENT_VAULT_MASTER_KEY || '').trim();
  if (envMasterB64) {
    const decoded = Buffer.from(envMasterB64, 'base64');
    cachedMasterKey =
      decoded.length === 32
        ? decoded
        : crypto.createHash('sha256').update(decoded).digest();
    return cachedMasterKey;
  }

  const keyFile = getKeyFilePath();
  if (fs.existsSync(keyFile)) {
    const raw = fs.readFileSync(keyFile, 'utf8').trim();
    const decoded = Buffer.from(raw, 'base64');
    if (decoded.length === 32) {
      cachedMasterKey = decoded;
      return cachedMasterKey;
    }
  }

  const freshKey = crypto.randomBytes(32);
  atomicWritePrivateFile(keyFile, freshKey.toString('base64'));
  cachedMasterKey = freshKey;
  return cachedMasterKey;
}

function encryptPayload(payload: VaultDecryptedPayload): EncryptedVaultEnvelope {
  const key = resolveMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(VAULT_AAD);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    version: 1,
    algorithm: 'aes-256-gcm',
    updatedAt: Date.now(),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
  };
}

function decryptEnvelope(rawJson: string): {
  payload: VaultDecryptedPayload;
  updatedAt: number | null;
} {
  const parsed = JSON.parse(rawJson) as Partial<EncryptedVaultEnvelope>;
  if (
    parsed.version !== 1 ||
    parsed.algorithm !== 'aes-256-gcm' ||
    !parsed.iv ||
    !parsed.tag ||
    !parsed.ciphertext
  ) {
    throw new Error('Formato de bóveda cifrada inválido.');
  }
  const key = resolveMasterKey();
  const iv = Buffer.from(parsed.iv, 'base64');
  const tag = Buffer.from(parsed.tag, 'base64');
  const ciphertext = Buffer.from(parsed.ciphertext, 'base64');

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(VAULT_AAD);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);
  const payload = JSON.parse(decrypted.toString('utf8')) as VaultDecryptedPayload;
  if (!payload || payload.version !== 1 || typeof payload.secrets !== 'object') {
    throw new Error('Contenido descifrado de bóveda corrupto.');
  }
  return {
    payload: {
      version: 1,
      secrets: payload.secrets || {},
    },
    updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : null,
  };
}

function persistVaultToDisk(): void {
  const envelope = encryptPayload(cachedVaultPayload);
  cachedVaultUpdatedAt = envelope.updatedAt;
  atomicWritePrivateFile(
    getSecretsFilePath(),
    JSON.stringify(envelope, null, 2),
  );
}

export function maskSecretValue(rawValue: string): string {
  const trimmed = rawValue.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) {
    return '•'.repeat(Math.max(6, trimmed.length));
  }
  return `${trimmed.slice(0, 3)}••••${trimmed.slice(-4)}`;
}

export function validateVaultSecretInput(
  rawName: string,
  rawValue: string,
): { ok: true; name: string; value: string } | { ok: false; error: string } {
  const name = rawName.trim().toUpperCase();
  if (!name || !SAFE_VAULT_KEY_REGEX.test(name)) {
    return {
      ok: false,
      error:
        'Nombre de variable inválido. Usa mayúsculas como GEMINI_API_KEY, FRAMEO_API_KEY o MI_SERVICIO_TOKEN.',
    };
  }

  const value = rawValue.replace(/[\r\n]/g, '').trim();
  if (!value) {
    return { ok: false, error: 'El valor de la credencial no puede estar vacío.' };
  }
  if (value.length > 4096) {
    return { ok: false, error: 'El valor excede el límite de 4096 caracteres.' };
  }

  if (name === 'CORPORATE_PROXY_URL') {
    try {
      const parsed = new URL(value);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return {
          ok: false,
          error: 'CORPORATE_PROXY_URL debe usar protocolo http:// o https://.',
        };
      }
      if (parsed.username || parsed.password) {
        return {
          ok: false,
          error:
            'No incluyas credenciales en la URL del proxy; guárdalas en PROXY_AUTH_TOKEN.',
        };
      }
    } catch {
      return {
        ok: false,
        error: 'CORPORATE_PROXY_URL debe ser una URL válida (ej. http://proxy.empresa.local:8080).',
      };
    }
  }

  return { ok: true, name, value };
}

export function initPcVault(): PcVaultSummary {
  if (!vaultInitialized) {
    for (const [k, v] of Object.entries(process.env)) {
      if (typeof v === 'string' && SAFE_VAULT_KEY_REGEX.test(k)) {
        bootEnvSnapshot.set(k, v);
      }
    }
  }

  resolvePiAgentDataDir();
  resolveMasterKey();

  const secretsFile = getSecretsFilePath();
  if (fs.existsSync(secretsFile)) {
    try {
      const raw = fs.readFileSync(secretsFile, 'utf8');
      const { payload, updatedAt } = decryptEnvelope(raw);
      cachedVaultPayload = payload;
      cachedVaultUpdatedAt = updatedAt;
      for (const [key, entry] of Object.entries(payload.secrets)) {
        if (
          SAFE_VAULT_KEY_REGEX.test(key) &&
          entry &&
          typeof entry.value === 'string' &&
          entry.value.trim()
        ) {
          process.env[key] = entry.value.trim();
        }
      }
    } catch (err) {
      console.error(
        '[pcVault] No se pudo descifrar secrets.vault.enc:',
        err instanceof Error ? err.message : String(err),
      );
      cachedVaultPayload = { version: 1, secrets: {} };
    }
  } else {
    cachedVaultPayload = { version: 1, secrets: {} };
    cachedVaultUpdatedAt = null;
  }

  vaultInitialized = true;
  return getVaultSummary();
}

export function getVaultSummary(): PcVaultSummary {
  return {
    initialized: vaultInitialized,
    encryption: 'AES-256-GCM',
    usingOsKeychain: Boolean((process.env.PIAGENT_VAULT_MASTER_KEY || '').trim()),
    isDesktopApp: process.env.PIAGENT_DESKTOP_APP === '1',
    dataDir: resolvePiAgentDataDir(),
    secretsFile: getSecretsFilePath(),
    workspaceFile: getWorkspaceFilePath(),
    secretCount: Object.keys(cachedVaultPayload.secrets).length,
    updatedAt: cachedVaultUpdatedAt,
  };
}

export function listVaultSecretsStatus(trackedNames: string[]): VaultSecretStatus[] {
  const orderedNames: string[] = [];
  const seen = new Set<string>();
  const pushName = (raw: string) => {
    const upper = raw.trim().toUpperCase();
    if (!upper || seen.has(upper) || !SAFE_VAULT_KEY_REGEX.test(upper)) return;
    seen.add(upper);
    orderedNames.push(upper);
  };

  for (const name of trackedNames) pushName(name);
  for (const name of Object.keys(cachedVaultPayload.secrets)) pushName(name);
  for (const name of Object.keys(process.env)) {
    if (SAFE_VAULT_KEY_REGEX.test(name) && (process.env[name] || '').trim()) {
      pushName(name);
    }
  }

  return orderedNames.map((name) => {
    const vaultEntry = cachedVaultPayload.secrets[name];
    const envValue = (process.env[name] || '').trim();
    if (vaultEntry && vaultEntry.value.trim()) {
      const displayVal =
        name === 'CORPORATE_PROXY_URL'
          ? vaultEntry.value.trim()
          : maskSecretValue(vaultEntry.value);
      return {
        name,
        configured: true,
        source: 'vault',
        maskedPreview: displayVal,
        updatedAt: vaultEntry.updatedAt,
      };
    }
    if (envValue) {
      const displayVal =
        name === 'CORPORATE_PROXY_URL' ? envValue : maskSecretValue(envValue);
      return {
        name,
        configured: true,
        source: 'env',
        maskedPreview: displayVal,
        updatedAt: null,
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
}

export function setVaultSecret(
  rawName: string,
  rawValue: string,
): { ok: true; status: VaultSecretStatus } | { ok: false; error: string } {
  if (!vaultInitialized) {
    initPcVault();
  }
  const checked = validateVaultSecretInput(rawName, rawValue);
  if (!checked.ok) {
    return checked;
  }

  const now = Date.now();
  cachedVaultPayload.secrets[checked.name] = {
    value: checked.value,
    updatedAt: now,
  };
  persistVaultToDisk();
  process.env[checked.name] = checked.value;

  return {
    ok: true,
    status: {
      name: checked.name,
      configured: true,
      source: 'vault',
      maskedPreview:
        checked.name === 'CORPORATE_PROXY_URL'
          ? checked.value
          : maskSecretValue(checked.value),
      updatedAt: now,
    },
  };
}

export function deleteVaultSecret(
  rawName: string,
): { ok: true; name: string; removed: boolean } | { ok: false; error: string } {
  if (!vaultInitialized) {
    initPcVault();
  }
  const name = rawName.trim().toUpperCase();
  if (!name || !SAFE_VAULT_KEY_REGEX.test(name)) {
    return { ok: false, error: 'Nombre de variable inválido.' };
  }

  const existed = Boolean(cachedVaultPayload.secrets[name]);
  if (existed) {
    delete cachedVaultPayload.secrets[name];
    persistVaultToDisk();
  }

  if (bootEnvSnapshot.has(name)) {
    process.env[name] = bootEnvSnapshot.get(name)!;
  } else {
    delete process.env[name];
  }

  return { ok: true, name, removed: existed };
}

function normalizeScopeKey(rawScope?: string): string {
  const trimmed = (rawScope || 'guest').trim();
  if (!trimmed || trimmed === 'guest') return 'guest';
  const candidate = trimmed.startsWith('user_') ? trimmed : `user_${trimmed}`;
  if (!SAFE_SCOPE_REGEX.test(candidate)) {
    return 'guest';
  }
  if (
    candidate === '__proto__' ||
    candidate === 'constructor' ||
    candidate === 'prototype'
  ) {
    return 'guest';
  }
  return candidate;
}

interface WorkspaceDiskStore {
  version: 1;
  updatedAt: number;
  scopes: Record<string, unknown>;
}

function readWorkspaceStore(): WorkspaceDiskStore {
  const filePath = getWorkspaceFilePath();
  if (!fs.existsSync(filePath)) {
    return { version: 1, updatedAt: 0, scopes: Object.create(null) };
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<WorkspaceDiskStore>;
    const safeScopes = Object.create(null) as Record<string, unknown>;
    if (parsed && parsed.scopes && typeof parsed.scopes === 'object') {
      for (const [k, v] of Object.entries(parsed.scopes)) {
        if (SAFE_SCOPE_REGEX.test(k)) {
          safeScopes[k] = v;
        }
      }
    }
    return {
      version: 1,
      updatedAt: typeof parsed?.updatedAt === 'number' ? parsed.updatedAt : 0,
      scopes: safeScopes,
    };
  } catch {
    return { version: 1, updatedAt: 0, scopes: Object.create(null) };
  }
}

export function readLocalWorkspaceSnapshot(rawScope?: string): {
  scopeKey: string;
  snapshot: unknown | null;
  updatedAt: number | null;
  workspaceFile: string;
} {
  const scopeKey = normalizeScopeKey(rawScope);
  const store = readWorkspaceStore();
  const snapshot = Object.prototype.hasOwnProperty.call(store.scopes, scopeKey)
    ? store.scopes[scopeKey]
    : null;
  return {
    scopeKey,
    snapshot,
    updatedAt: store.updatedAt || null,
    workspaceFile: getWorkspaceFilePath(),
  };
}

export function writeLocalWorkspaceSnapshot(
  rawScope: string | undefined,
  snapshot: unknown,
): {
  ok: true;
  scopeKey: string;
  updatedAt: number;
  workspaceFile: string;
} | {
  ok: false;
  error: string;
} {
  if (!snapshot || typeof snapshot !== 'object') {
    return { ok: false, error: 'Snapshot de workspace inválido.' };
  }
  const serializedSnap = JSON.stringify(snapshot);
  if (Buffer.byteLength(serializedSnap, 'utf8') > 15 * 1024 * 1024) {
    return {
      ok: false,
      error: 'El snapshot local excede el límite de 15 MB por scope.',
    };
  }

  const scopeKey = normalizeScopeKey(rawScope);
  const store = readWorkspaceStore();
  const now = Date.now();
  store.scopes[scopeKey] = JSON.parse(serializedSnap);
  store.updatedAt = now;

  atomicWritePrivateFile(
    getWorkspaceFilePath(),
    JSON.stringify(
      {
        version: 1,
        updatedAt: store.updatedAt,
        scopes: store.scopes,
      },
      null,
      2,
    ),
  );

  return {
    ok: true,
    scopeKey,
    updatedAt: now,
    workspaceFile: getWorkspaceFilePath(),
  };
}

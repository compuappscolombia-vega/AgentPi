import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface VaultSecretEntry {
  value: string;
  updatedAt: number;
}

interface VaultDecryptedPayloadV1 {
  version: 1;
  secrets: Record<string, VaultSecretEntry>;
}

interface VaultDecryptedPayloadV2 {
  version: 2;
  scopedSecrets: Record<string, Record<string, VaultSecretEntry>>;
  legacyUnscoped?: Record<string, VaultSecretEntry>;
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
  source: 'vault' | 'browser' | 'env' | 'none';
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
const SAFE_AUTH_SCOPE_REGEX = /^user_[a-zA-Z0-9_-]{1,80}$/;
const SAFE_WORKSPACE_SCOPE_REGEX = /^(guest|user_[a-zA-Z0-9_-]{1,80})$/;

export const SAFE_VAULT_KEY_REGEX =
  /^(?!CONSTRUCTOR$|PROTOTYPE$|__PROTO__|PATH$|HOME$|SHELL$|USER$|TERM$|TEMP$|TMP$|NODE_OPTIONS$|LD_PRELOAD$|LD_LIBRARY_PATH$|ELECTRON_RUN_AS_NODE$|NODE_ENV$|PORT$|PIAGENT_DATA_DIR$|PIAGENT_VAULT_MASTER_KEY$|PIAGENT_HOST$|PIAGENT_DESKTOP_APP$|PIAGENT_DIST_DIR$|PIAGENT_UPDATE_URL$|GFLOW_CLI_OUTPUT_DIR$)[A-Z][A-Z0-9_]{1,60}$/;

let cachedDataDir: string | null = null;
let cachedMasterKey: Buffer | null = null;
let cachedVaultPayload: VaultDecryptedPayloadV2 = {
  version: 2,
  scopedSecrets: Object.create(null) as Record<string, Record<string, VaultSecretEntry>>,
  legacyUnscoped: Object.create(null) as Record<string, VaultSecretEntry>,
};
let cachedVaultUpdatedAt: number | null = null;
let vaultInitialized = false;
const bootEnvSnapshot = new Map<string, string>();

export function normalizeAuthenticatedUserScope(rawScope?: string | null): string | null {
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

function createRollingBackup(targetPath: string): void {
  try {
    if (!fs.existsSync(targetPath)) return;
    const stat = fs.statSync(targetPath);
    if (!stat.isFile() || stat.size === 0) return;
    const bakPath = `${targetPath}.bak`;
    const bakTmp = `${bakPath}.${process.pid}.${Date.now()}.tmp`;
    fs.copyFileSync(targetPath, bakTmp);
    try {
      fs.chmodSync(bakTmp, 0o600);
    } catch {
      // ignore chmod on Windows NTFS
    }
    try {
      fs.renameSync(bakTmp, bakPath);
    } catch {
      fs.copyFileSync(bakTmp, bakPath);
      try {
        fs.unlinkSync(bakTmp);
      } catch {
        // ignore cleanup
      }
    }
  } catch {
    // non-fatal rolling backup failure
  }
}

function atomicWritePrivateFile(targetPath: string, data: string | Buffer): void {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  createRollingBackup(targetPath);
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, data, { mode: 0o600 });
  try {
    fs.chmodSync(tmpPath, 0o600);
  } catch {
    // chmod may be a no-op on Windows NTFS; userData folder inherits user ACL
  }
  try {
    fs.renameSync(tmpPath, targetPath);
  } catch {
    fs.copyFileSync(tmpPath, targetPath);
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // ignore temp cleanup failure
    }
  }
}

function resolveCandidateMasterKeys(): Buffer[] {
  const candidates: Buffer[] = [];
  const pushUnique = (buf: Buffer) => {
    if (buf.length !== 32) return;
    if (!candidates.some((c) => c.equals(buf))) {
      candidates.push(buf);
    }
  };

  if (cachedMasterKey) {
    pushUnique(cachedMasterKey);
  }

  const envMasterB64 = (process.env.PIAGENT_VAULT_MASTER_KEY || '').trim();
  if (envMasterB64) {
    const decoded = Buffer.from(envMasterB64, 'base64');
    pushUnique(
      decoded.length === 32
        ? decoded
        : crypto.createHash('sha256').update(decoded).digest(),
    );
  }

  const keyFile = getKeyFilePath();
  for (const candidateKeyPath of [keyFile, `${keyFile}.bak`]) {
    if (!fs.existsSync(candidateKeyPath)) continue;
    try {
      const raw = fs.readFileSync(candidateKeyPath, 'utf8').trim();
      const decoded = Buffer.from(raw, 'base64');
      if (decoded.length === 32) {
        pushUnique(decoded);
      }
    } catch {
      // ignore unreadable fallback key file
    }
  }

  return candidates;
}

function resolveMasterKey(): Buffer {
  if (cachedMasterKey) return cachedMasterKey;

  const candidates = resolveCandidateMasterKeys();
  if (candidates.length > 0) {
    cachedMasterKey = candidates[0];
    return cachedMasterKey;
  }

  const freshKey = crypto.randomBytes(32);
  atomicWritePrivateFile(getKeyFilePath(), freshKey.toString('base64'));
  cachedMasterKey = freshKey;
  return cachedMasterKey;
}

function sanitizeSecretMap(rawMap: unknown): Record<string, VaultSecretEntry> {
  const out = Object.create(null) as Record<string, VaultSecretEntry>;
  if (!rawMap || typeof rawMap !== 'object') return out;
  for (const [k, v] of Object.entries(rawMap as Record<string, unknown>)) {
    const upper = k.trim().toUpperCase();
    if (!SAFE_VAULT_KEY_REGEX.test(upper)) continue;
    if (!v || typeof v !== 'object') continue;
    const rec = v as Partial<VaultSecretEntry>;
    if (typeof rec.value !== 'string' || !rec.value.trim()) continue;
    out[upper] = {
      value: rec.value.trim(),
      updatedAt: typeof rec.updatedAt === 'number' ? rec.updatedAt : Date.now(),
    };
  }
  return out;
}

function encryptPayload(payload: VaultDecryptedPayloadV2): EncryptedVaultEnvelope {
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
  payload: VaultDecryptedPayloadV2;
  updatedAt: number | null;
  matchedKey: Buffer;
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
  const iv = Buffer.from(parsed.iv, 'base64');
  const tag = Buffer.from(parsed.tag, 'base64');
  const ciphertext = Buffer.from(parsed.ciphertext, 'base64');

  const candidates = resolveCandidateMasterKeys();
  if (candidates.length === 0) {
    candidates.push(resolveMasterKey());
  }

  let decrypted: Buffer | null = null;
  let matchedKey: Buffer | null = null;
  let lastErr: unknown = null;

  for (const candidateKey of candidates) {
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', candidateKey, iv);
      decipher.setAAD(VAULT_AAD);
      decipher.setAuthTag(tag);
      decrypted = Buffer.concat([
        decipher.update(ciphertext),
        decipher.final(),
      ]);
      matchedKey = candidateKey;
      break;
    } catch (err) {
      lastErr = err;
    }
  }

  if (!decrypted || !matchedKey) {
    throw lastErr instanceof Error
      ? lastErr
      : new Error('No se pudo descifrar secrets.vault.enc con las llaves disponibles.');
  }

  const rawPayload = JSON.parse(decrypted.toString('utf8')) as
    | Partial<VaultDecryptedPayloadV1>
    | Partial<VaultDecryptedPayloadV2>;

  if (!rawPayload || (rawPayload.version !== 1 && rawPayload.version !== 2)) {
    throw new Error('Contenido descifrado de bóveda corrupto.');
  }

  if (rawPayload.version === 1) {
    return {
      payload: {
        version: 2,
        scopedSecrets: Object.create(null) as Record<
          string,
          Record<string, VaultSecretEntry>
        >,
        legacyUnscoped: sanitizeSecretMap(
          (rawPayload as Partial<VaultDecryptedPayloadV1>).secrets,
        ),
      },
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : null,
      matchedKey,
    };
  }

  const v2 = rawPayload as Partial<VaultDecryptedPayloadV2>;
  const safeScoped = Object.create(null) as Record<
    string,
    Record<string, VaultSecretEntry>
  >;
  if (v2.scopedSecrets && typeof v2.scopedSecrets === 'object') {
    for (const [scopeKey, secretMap] of Object.entries(v2.scopedSecrets)) {
      const normalized = normalizeAuthenticatedUserScope(scopeKey);
      if (!normalized) continue;
      safeScoped[normalized] = sanitizeSecretMap(secretMap);
    }
  }

  return {
    payload: {
      version: 2,
      scopedSecrets: safeScoped,
      legacyUnscoped: sanitizeSecretMap(v2.legacyUnscoped),
    },
    updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : null,
    matchedKey,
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
        'Nombre de variable inválido. Usa mayúsculas, números o guion bajo (ej. ITERA, ITERA_API_KEY, GEMINI_API_KEY).',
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
        error:
          'CORPORATE_PROXY_URL debe ser una URL válida (ej. http://proxy.empresa.local:8080).',
      };
    }
  }

  return { ok: true, name, value };
}

export function initPcVault(): PcVaultSummary {
  if (!vaultInitialized) {
    for (const [k, v] of Object.entries(process.env)) {
      if (typeof v === 'string' && v.trim() && SAFE_VAULT_KEY_REGEX.test(k)) {
        bootEnvSnapshot.set(k, v.trim());
      }
    }
  }

  resolvePiAgentDataDir();
  resolveMasterKey();

  const secretsFile = getSecretsFilePath();
  const secretBakFile = `${secretsFile}.bak`;
  let loadedVault = false;

  for (const candidatePath of [secretsFile, secretBakFile]) {
    if (!fs.existsSync(candidatePath)) continue;
    try {
      const raw = fs.readFileSync(candidatePath, 'utf8');
      const { payload, updatedAt, matchedKey } = decryptEnvelope(raw);
      cachedVaultPayload = payload;
      cachedVaultUpdatedAt = updatedAt;
      cachedMasterKey = matchedKey;
      loadedVault = true;
      if (candidatePath === secretBakFile) {
        try {
          atomicWritePrivateFile(secretsFile, raw);
        } catch {
          // non-fatal self-heal
        }
      }
      break;
    } catch (err) {
      console.error(
        `[pcVault] No se pudo descifrar ${path.basename(candidatePath)}:`,
        err instanceof Error ? err.message : String(err),
      );
      if (candidatePath === secretsFile) {
        try {
          const corruptBakPath = `${secretsFile}.corrupt.${Date.now()}`;
          if (!fs.existsSync(corruptBakPath)) {
            fs.copyFileSync(secretsFile, corruptBakPath);
          }
        } catch {
          // ignore backup error
        }
      }
    }
  }

  if (!loadedVault) {
    cachedVaultPayload = {
      version: 2,
      scopedSecrets: Object.create(null),
      legacyUnscoped: Object.create(null),
    };
    cachedVaultUpdatedAt = null;
  }

  vaultInitialized = true;
  return getVaultSummary();
}

export function getVaultSummary(userScope?: string | null): PcVaultSummary {
  const safeScope = normalizeAuthenticatedUserScope(userScope);
  const scopeEntries =
    safeScope && cachedVaultPayload.scopedSecrets[safeScope]
      ? cachedVaultPayload.scopedSecrets[safeScope]
      : null;

  return {
    initialized: vaultInitialized,
    encryption: 'AES-256-GCM',
    usingOsKeychain: Boolean((process.env.PIAGENT_VAULT_MASTER_KEY || '').trim()),
    isDesktopApp: process.env.PIAGENT_DESKTOP_APP === '1',
    dataDir: resolvePiAgentDataDir(),
    secretsFile: getSecretsFilePath(),
    workspaceFile: getWorkspaceFilePath(),
    secretCount: scopeEntries ? Object.keys(scopeEntries).length : 0,
    updatedAt: cachedVaultUpdatedAt,
  };
}

export function getScopedVaultSecret(
  userScope: string | null | undefined,
  rawName: string,
  extraRequestSecrets?: Record<string, string>,
): string {
  if (!vaultInitialized) {
    initPcVault();
  }
  const safeScope = normalizeAuthenticatedUserScope(userScope);
  if (!safeScope) return '';

  const name = rawName.trim().toUpperCase();
  if (!name || !SAFE_VAULT_KEY_REGEX.test(name)) return '';

  const userBucket = cachedVaultPayload.scopedSecrets[safeScope];
  const diskVal =
    userBucket && Object.prototype.hasOwnProperty.call(userBucket, name)
      ? userBucket[name]?.value?.trim() || ''
      : '';
  if (diskVal) return diskVal;

  if (
    extraRequestSecrets &&
    Object.prototype.hasOwnProperty.call(extraRequestSecrets, name)
  ) {
    return (extraRequestSecrets[name] || '').trim();
  }

  return '';
}

export function listVaultSecretsStatus(
  trackedNames: string[],
  userScope: string | null | undefined,
  extraRequestSecrets?: Record<string, string>,
): VaultSecretStatus[] {
  if (!vaultInitialized) {
    initPcVault();
  }
  const safeScope = normalizeAuthenticatedUserScope(userScope);
  if (!safeScope) return [];

  const userBucket =
    cachedVaultPayload.scopedSecrets[safeScope] ||
    (Object.create(null) as Record<string, VaultSecretEntry>);

  const orderedNames: string[] = [];
  const seen = new Set<string>();
  const pushName = (raw: string) => {
    const upper = raw.trim().toUpperCase();
    if (!upper || seen.has(upper) || !SAFE_VAULT_KEY_REGEX.test(upper)) return;
    seen.add(upper);
    orderedNames.push(upper);
  };

  for (const name of trackedNames) pushName(name);
  for (const name of Object.keys(userBucket)) pushName(name);
  if (extraRequestSecrets) {
    for (const name of Object.keys(extraRequestSecrets)) {
      if ((extraRequestSecrets[name] || '').trim()) {
        pushName(name);
      }
    }
  }

  return orderedNames.map((name) => {
    const vaultEntry = Object.prototype.hasOwnProperty.call(userBucket, name)
      ? userBucket[name]
      : undefined;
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

    const reqVal =
      extraRequestSecrets &&
      Object.prototype.hasOwnProperty.call(extraRequestSecrets, name)
        ? (extraRequestSecrets[name] || '').trim()
        : '';
    if (reqVal) {
      const displayVal =
        name === 'CORPORATE_PROXY_URL' ? reqVal : maskSecretValue(reqVal);
      return {
        name,
        configured: true,
        source: 'browser',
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
  userScope: string | null | undefined,
): { ok: true; status: VaultSecretStatus } | { ok: false; error: string } {
  if (!vaultInitialized) {
    initPcVault();
  }
  const safeScope = normalizeAuthenticatedUserScope(userScope);
  if (!safeScope) {
    return {
      ok: false,
      error: 'Debes iniciar sesión para guardar credenciales privadas en tu bóveda.',
    };
  }
  const checked = validateVaultSecretInput(rawName, rawValue);
  if (!checked.ok) {
    return checked;
  }

  if (!cachedVaultPayload.scopedSecrets[safeScope]) {
    cachedVaultPayload.scopedSecrets[safeScope] = Object.create(null);
  }
  const now = Date.now();
  cachedVaultPayload.scopedSecrets[safeScope][checked.name] = {
    value: checked.value,
    updatedAt: now,
  };
  persistVaultToDisk();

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
  userScope: string | null | undefined,
): { ok: true; name: string; removed: boolean } | { ok: false; error: string } {
  if (!vaultInitialized) {
    initPcVault();
  }
  const safeScope = normalizeAuthenticatedUserScope(userScope);
  if (!safeScope) {
    return {
      ok: false,
      error: 'Debes iniciar sesión para modificar tu bóveda privada.',
    };
  }
  const name = rawName.trim().toUpperCase();
  if (!name || !SAFE_VAULT_KEY_REGEX.test(name)) {
    return { ok: false, error: 'Nombre de variable inválido.' };
  }

  const bucket = cachedVaultPayload.scopedSecrets[safeScope];
  const existed = Boolean(
    bucket && Object.prototype.hasOwnProperty.call(bucket, name),
  );
  if (existed && bucket) {
    delete bucket[name];
    persistVaultToDisk();
  }

  return { ok: true, name, removed: existed };
}

export function getLocalEnvImportCandidates(): string[] {
  if (!vaultInitialized) {
    initPcVault();
  }
  const names = new Set<string>();
  for (const [k, v] of bootEnvSnapshot.entries()) {
    if (v && SAFE_VAULT_KEY_REGEX.test(k)) names.add(k);
  }
  if (cachedVaultPayload.legacyUnscoped) {
    for (const [k, entry] of Object.entries(cachedVaultPayload.legacyUnscoped)) {
      if (entry?.value?.trim() && SAFE_VAULT_KEY_REGEX.test(k)) names.add(k);
    }
  }
  return Array.from(names).sort();
}

export function importLocalEnvToUserVault(
  userScope: string | null | undefined,
): { ok: true; importedNames: string[] } | { ok: false; error: string } {
  if (!vaultInitialized) {
    initPcVault();
  }
  const safeScope = normalizeAuthenticatedUserScope(userScope);
  if (!safeScope) {
    return {
      ok: false,
      error: 'Debes iniciar sesión para importar llaves locales a tu perfil.',
    };
  }
  if (!cachedVaultPayload.scopedSecrets[safeScope]) {
    cachedVaultPayload.scopedSecrets[safeScope] = Object.create(null);
  }
  const target = cachedVaultPayload.scopedSecrets[safeScope];
  const importedNames: string[] = [];
  const now = Date.now();

  for (const [k, val] of bootEnvSnapshot.entries()) {
    if (!val || !SAFE_VAULT_KEY_REGEX.test(k)) continue;
    if (!Object.prototype.hasOwnProperty.call(target, k)) {
      target[k] = { value: val, updatedAt: now };
      importedNames.push(k);
    }
  }

  if (cachedVaultPayload.legacyUnscoped) {
    for (const [k, entry] of Object.entries(cachedVaultPayload.legacyUnscoped)) {
      const val = entry?.value?.trim();
      if (!val || !SAFE_VAULT_KEY_REGEX.test(k)) continue;
      if (!Object.prototype.hasOwnProperty.call(target, k)) {
        target[k] = { value: val, updatedAt: entry.updatedAt || now };
        importedNames.push(k);
      }
    }
  }

  if (importedNames.length > 0) {
    persistVaultToDisk();
  }

  return { ok: true, importedNames };
}

function normalizeWorkspaceScopeKey(rawScope?: string): string {
  const trimmed = (rawScope || 'guest').trim();
  if (!trimmed || trimmed === 'guest') return 'guest';
  const candidate = trimmed.startsWith('user_') ? trimmed : `user_${trimmed}`;
  if (!SAFE_WORKSPACE_SCOPE_REGEX.test(candidate)) {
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

export interface StoredLocalAccountSummary {
  profile: {
    id: string;
    name: string;
    email: string;
    bio: string;
    preferredTheme: string;
    createdAt: number;
    lastLoginAt: number;
    authSource?: 'local' | 'cloud';
    photoURL?: string;
  };
  salt: string;
  passwordHash: string;
}

interface WorkspaceDiskStore {
  version: 1;
  updatedAt: number;
  scopes: Record<string, unknown>;
  localAccounts?: StoredLocalAccountSummary[];
  activeProfileId?: string | null;
}

function sanitizeLocalAccountsList(raw: unknown): StoredLocalAccountSummary[] {
  if (!Array.isArray(raw)) return [];
  const out: StoredLocalAccountSummary[] = [];
  for (const item of raw.slice(0, 50)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<StoredLocalAccountSummary>;
    if (!rec.profile || typeof rec.profile !== 'object') continue;
    const p = rec.profile;
    if (typeof p.id !== 'string' || !p.id.trim() || typeof p.email !== 'string') continue;
    out.push({
      profile: {
        id: p.id.trim().slice(0, 120),
        name: typeof p.name === 'string' ? p.name.slice(0, 120) : 'Usuario PiAgent',
        email: p.email.trim().slice(0, 254),
        bio: typeof p.bio === 'string' ? p.bio.slice(0, 400) : '',
        preferredTheme: typeof p.preferredTheme === 'string' ? p.preferredTheme.slice(0, 40) : 'silver',
        createdAt: typeof p.createdAt === 'number' ? p.createdAt : Date.now(),
        lastLoginAt: typeof p.lastLoginAt === 'number' ? p.lastLoginAt : Date.now(),
        ...(p.authSource === 'cloud' || p.authSource === 'local' ? { authSource: p.authSource } : {}),
        ...(typeof p.photoURL === 'string' && p.photoURL.startsWith('https://')
          ? { photoURL: p.photoURL.slice(0, 500) }
          : {}),
      },
      salt: typeof rec.salt === 'string' ? rec.salt.slice(0, 256) : '',
      passwordHash: typeof rec.passwordHash === 'string' ? rec.passwordHash.slice(0, 256) : '',
    });
  }
  return out;
}

function parseWorkspaceStoreFile(candidatePath: string): WorkspaceDiskStore | null {
  if (!fs.existsSync(candidatePath)) return null;
  try {
    const raw = fs.readFileSync(candidatePath, 'utf8');
    if (!raw.trim()) return null;
    const parsed = JSON.parse(raw) as Partial<WorkspaceDiskStore>;
    const safeScopes = Object.create(null) as Record<string, unknown>;
    if (parsed && parsed.scopes && typeof parsed.scopes === 'object') {
      for (const [k, v] of Object.entries(parsed.scopes)) {
        if (SAFE_WORKSPACE_SCOPE_REGEX.test(k)) {
          safeScopes[k] = v;
        }
      }
    }
    const localAccounts = sanitizeLocalAccountsList(parsed?.localAccounts);
    const activeProfileId =
      typeof parsed?.activeProfileId === 'string' && parsed.activeProfileId.trim()
        ? parsed.activeProfileId.trim().slice(0, 120)
        : null;
    return {
      version: 1,
      updatedAt: typeof parsed?.updatedAt === 'number' ? parsed.updatedAt : 0,
      scopes: safeScopes,
      ...(localAccounts.length > 0 ? { localAccounts } : {}),
      ...(activeProfileId ? { activeProfileId } : {}),
    };
  } catch {
    return null;
  }
}

function readWorkspaceStore(): WorkspaceDiskStore {
  const filePath = getWorkspaceFilePath();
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
      if (backupHasData) {
        return backup;
      }
    }
    return primary;
  }
  if (backup) {
    return backup;
  }
  return { version: 1, updatedAt: 0, scopes: Object.create(null) };
}

export function readLocalAccountsState(): {
  accounts: StoredLocalAccountSummary[];
  activeProfileId: string | null;
  workspaceFile: string;
} {
  const store = readWorkspaceStore();
  return {
    accounts: store.localAccounts || [],
    activeProfileId: store.activeProfileId || null,
    workspaceFile: getWorkspaceFilePath(),
  };
}

export function writeLocalAccountsState(
  rawAccounts: unknown,
  rawActiveProfileId: string | null | undefined,
): {
  ok: true;
  count: number;
  activeProfileId: string | null;
  workspaceFile: string;
} | {
  ok: false;
  error: string;
} {
  if (!Array.isArray(rawAccounts)) {
    return { ok: false, error: 'Lista de perfiles locales inválida.' };
  }
  const cleanAccounts = sanitizeLocalAccountsList(rawAccounts);
  const cleanActiveId =
    typeof rawActiveProfileId === 'string' && rawActiveProfileId.trim()
      ? rawActiveProfileId.trim().slice(0, 120)
      : null;
  const store = readWorkspaceStore();
  const now = Date.now();
  atomicWritePrivateFile(
    getWorkspaceFilePath(),
    JSON.stringify(
      {
        version: 1,
        updatedAt: Math.max(store.updatedAt || 0, now),
        scopes: store.scopes,
        localAccounts: cleanAccounts,
        activeProfileId: cleanActiveId,
      },
      null,
      2,
    ),
  );
  return {
    ok: true,
    count: cleanAccounts.length,
    activeProfileId: cleanActiveId,
    workspaceFile: getWorkspaceFilePath(),
  };
}

export function readLocalWorkspaceSnapshot(rawScope?: string): {
  scopeKey: string;
  snapshot: unknown | null;
  updatedAt: number | null;
  workspaceFile: string;
} {
  const scopeKey = normalizeWorkspaceScopeKey(rawScope);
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

function normalizeDiskMemoryKey(text: string): string {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .slice(0, 140);
}

interface DiskMemoryLike {
  id?: string;
  content?: string;
  importance?: number;
  pinned?: boolean;
  reinforcements?: number;
  createdAt?: number;
  lastUsedAt?: number;
  origin?: string;
  [key: string]: unknown;
}

function mergeDiskMemoriesAdditive(
  existingRaw: unknown,
  incomingRaw: unknown,
  removedMemoryIds?: string[],
): DiskMemoryLike[] {
  const removedSet = new Set(
    (Array.isArray(removedMemoryIds) ? removedMemoryIds : [])
      .filter((id): id is string => typeof id === 'string' && id.trim().length > 0),
  );
  const existing = Array.isArray(existingRaw) ? (existingRaw as DiskMemoryLike[]) : [];
  const incoming = Array.isArray(incomingRaw) ? (incomingRaw as DiskMemoryLike[]) : [];

  const byKey = new Map<string, DiskMemoryLike>();
  const orderedKeys: string[] = [];

  const upsert = (mem: DiskMemoryLike, preferIncomingMeta: boolean) => {
    if (!mem || typeof mem !== 'object') return;
    if (typeof mem.id === 'string' && removedSet.has(mem.id)) return;
    const content = typeof mem.content === 'string' ? mem.content.trim() : '';
    if (!content) return;
    const key = normalizeDiskMemoryKey(content);
    if (!key) return;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, { ...mem });
      orderedKeys.push(key);
      return;
    }
    const merged: DiskMemoryLike = {
      ...(preferIncomingMeta ? mem : prev),
      ...(preferIncomingMeta ? {} : mem),
      // Keep original content intact (prefer non-empty existing content when equal key)
      content: preferIncomingMeta ? prev.content : mem.content,
      importance: Math.max(Number(prev.importance || 1), Number(mem.importance || 1)),
      pinned: Boolean(prev.pinned || mem.pinned),
      reinforcements: Math.max(Number(prev.reinforcements || 1), Number(mem.reinforcements || 1)),
      lastUsedAt: Math.max(Number(prev.lastUsedAt || 0), Number(mem.lastUsedAt || 0)),
      createdAt:
        typeof prev.createdAt === 'number' && typeof mem.createdAt === 'number'
          ? Math.min(prev.createdAt, mem.createdAt)
          : prev.createdAt ?? mem.createdAt ?? Date.now(),
      origin: prev.origin === 'manual' || mem.origin === 'manual' ? 'manual' : 'auto',
    };
    byKey.set(key, merged);
  };

  for (const inc of incoming) upsert(inc, false);
  for (const ext of existing) upsert(ext, true);

  return orderedKeys
    .map((k) => byKey.get(k)!)
    .filter(Boolean)
    .sort(
      (a, b) =>
        Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) ||
        Number(b.lastUsedAt || b.createdAt || 0) - Number(a.lastUsedAt || a.createdAt || 0),
    )
    .slice(0, 500);
}

export function writeLocalWorkspaceSnapshot(
  rawScope: string | undefined,
  snapshot: unknown,
  options?: {
    replaceMemories?: boolean;
    removedMemoryIds?: string[];
  },
): {
  ok: true;
  scopeKey: string;
  updatedAt: number;
  workspaceFile: string;
  mergedMemoriesCount: number;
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

  const scopeKey = normalizeWorkspaceScopeKey(rawScope);
  const store = readWorkspaceStore();
  const now = Date.now();
  const parsedSnap = JSON.parse(serializedSnap) as {
    memories?: unknown;
    exportedProfile?: {
      id?: string;
      name?: string;
      email?: string;
      bio?: string;
      preferredTheme?: string;
      authSource?: 'local' | 'cloud';
      photoURL?: string;
      createdAt?: number;
      lastLoginAt?: number;
      localPasswordSalt?: string;
      localPasswordHash?: string;
    };
    [key: string]: unknown;
  };

  const existingScopeSnap =
    Object.prototype.hasOwnProperty.call(store.scopes, scopeKey) &&
    store.scopes[scopeKey] &&
    typeof store.scopes[scopeKey] === 'object'
      ? (store.scopes[scopeKey] as { memories?: unknown })
      : null;

  const finalMemories = options?.replaceMemories
    ? Array.isArray(parsedSnap.memories)
      ? parsedSnap.memories
      : []
    : mergeDiskMemoriesAdditive(
        existingScopeSnap?.memories,
        parsedSnap.memories,
        options?.removedMemoryIds,
      );

  parsedSnap.memories = finalMemories;
  store.scopes[scopeKey] = parsedSnap;
  store.updatedAt = now;

  const exp = parsedSnap?.exportedProfile;
  let mergedAccounts = store.localAccounts ? [...store.localAccounts] : [];
  let nextActiveProfileId = store.activeProfileId || null;

  if (exp && typeof exp.id === 'string' && exp.id.trim() && typeof exp.email === 'string' && exp.email.trim()) {
    const cleanId = exp.id.trim().slice(0, 120);
    const existingIdx = mergedAccounts.findIndex(
      (a) => a.profile.id === cleanId || a.profile.email.toLowerCase() === exp.email!.trim().toLowerCase(),
    );
    const existing = existingIdx >= 0 ? mergedAccounts[existingIdx] : undefined;
    const upserted: StoredLocalAccountSummary = {
      profile: {
        id: cleanId,
        name: typeof exp.name === 'string' && exp.name.trim() ? exp.name.trim().slice(0, 120) : existing?.profile.name || 'Usuario PiAgent',
        email: exp.email.trim().slice(0, 254),
        bio: typeof exp.bio === 'string' ? exp.bio.slice(0, 400) : existing?.profile.bio || '',
        preferredTheme: typeof exp.preferredTheme === 'string' ? exp.preferredTheme.slice(0, 40) : existing?.profile.preferredTheme || 'silver',
        createdAt: typeof exp.createdAt === 'number' ? exp.createdAt : existing?.profile.createdAt || now,
        lastLoginAt: typeof exp.lastLoginAt === 'number' ? exp.lastLoginAt : now,
        ...(exp.authSource === 'cloud' || exp.authSource === 'local'
          ? { authSource: exp.authSource }
          : existing?.profile.authSource
            ? { authSource: existing.profile.authSource }
            : {}),
        ...(typeof exp.photoURL === 'string' && exp.photoURL.startsWith('https://')
          ? { photoURL: exp.photoURL.slice(0, 500) }
          : existing?.profile.photoURL
            ? { photoURL: existing.profile.photoURL }
            : {}),
      },
      salt:
        typeof exp.localPasswordSalt === 'string' && exp.localPasswordSalt
          ? exp.localPasswordSalt.slice(0, 256)
          : existing?.salt || '',
      passwordHash:
        typeof exp.localPasswordHash === 'string' && exp.localPasswordHash
          ? exp.localPasswordHash.slice(0, 256)
          : existing?.passwordHash || '',
    };

    if (existingIdx >= 0) {
      mergedAccounts[existingIdx] = upserted;
    } else {
      mergedAccounts.push(upserted);
    }
    mergedAccounts = sanitizeLocalAccountsList(mergedAccounts);
    nextActiveProfileId = cleanId;
  }

  atomicWritePrivateFile(
    getWorkspaceFilePath(),
    JSON.stringify(
      {
        version: 1,
        updatedAt: store.updatedAt,
        scopes: store.scopes,
        ...(mergedAccounts.length > 0 ? { localAccounts: mergedAccounts } : {}),
        ...(nextActiveProfileId ? { activeProfileId: nextActiveProfileId } : {}),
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
    mergedMemoriesCount: finalMemories.length,
  };
}

export interface PersistedVersionState {
  version: string;
  highestVersion: string;
  displayVersion: string;
  previousVersion: string | null;
  versionHistory: string[];
  updatedAt: string;
}

const MIN_DISK_VERSION = '3.2.8';

function parseDiskSemver(raw: string | null | undefined): [number, number, number] | null {
  if (typeof raw !== 'string') return null;
  const m = raw.trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function compareDiskSemver(a: string | null | undefined, b: string | null | undefined): number {
  const ta = parseDiskSemver(a);
  const tb = parseDiskSemver(b);
  if (!ta && !tb) return 0;
  if (!ta) return -1;
  if (!tb) return 1;
  if (ta[0] !== tb[0]) return ta[0] - tb[0];
  if (ta[1] !== tb[1]) return ta[1] - tb[1];
  return ta[2] - tb[2];
}

function formatDiskDisplayVersion(version: string): string {
  const t = parseDiskSemver(version);
  if (!t) return `PiAgent ${MIN_DISK_VERSION}`;
  return t[2] === 0 ? `PiAgent ${t[0]}.${t[1]}` : `PiAgent ${t[0]}.${t[1]}.${t[2]}`;
}

export function syncPersistedVersionState(runtimeVersion: string): PersistedVersionState {
  const dataDir = resolvePiAgentDataDir();
  const statePath = path.join(dataDir, 'version-state.json');

  let existing: Partial<PersistedVersionState> | null = null;
  if (fs.existsSync(statePath)) {
    try {
      const raw = fs.readFileSync(statePath, 'utf8');
      if (raw.trim()) existing = JSON.parse(raw) as Partial<PersistedVersionState>;
    } catch {
      existing = null;
    }
  }

  let best = MIN_DISK_VERSION;
  for (const cand of [existing?.highestVersion, existing?.version, runtimeVersion]) {
    if (typeof cand === 'string' && parseDiskSemver(cand) && compareDiskSemver(cand, best) > 0) {
      best = cand.trim().replace(/^v/i, '');
    }
  }

  const prevStored =
    typeof existing?.highestVersion === 'string' && parseDiskSemver(existing.highestVersion)
      ? existing.highestVersion
      : typeof existing?.version === 'string' && parseDiskSemver(existing.version)
        ? existing.version
        : null;

  const isUpgrade = !prevStored || compareDiskSemver(best, prevStored) > 0;
  const history = Array.from(
    new Set([
      ...(Array.isArray(existing?.versionHistory)
        ? existing.versionHistory.filter((v): v is string => typeof v === 'string' && Boolean(parseDiskSemver(v)))
        : []),
      best,
    ]),
  ).slice(-12);

  const nextState: PersistedVersionState = {
    version: best,
    highestVersion: best,
    displayVersion: formatDiskDisplayVersion(best),
    previousVersion: isUpgrade && prevStored && prevStored !== best
      ? prevStored
      : typeof existing?.previousVersion === 'string' && parseDiskSemver(existing.previousVersion)
        ? existing.previousVersion
        : null,
    versionHistory: history,
    updatedAt: isUpgrade || !existing?.updatedAt ? new Date().toISOString() : existing.updatedAt,
  };

  if (isUpgrade || !fs.existsSync(statePath) || existing?.version !== best || existing?.highestVersion !== best) {
    try {
      atomicWritePrivateFile(statePath, `${JSON.stringify(nextState, null, 2)}\n`);
    } catch {
      // non-fatal disk write warning
    }
  }

  return nextState;
}


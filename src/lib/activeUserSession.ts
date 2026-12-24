import { SAFE_VAULT_KEY_REGEX_STR } from './vaultKeyPattern';

const SAFE_SCOPE_REGEX = /^user_[a-zA-Z0-9_-]{1,80}$/;
const SAFE_KEY_REGEX = new RegExp(SAFE_VAULT_KEY_REGEX_STR);

const BROWSER_SECRETS_PREFIX = 'pi_user_browser_secrets_v1_';
const CRYPTO_KEY_PREFIX = 'pi_user_browser_key_v1_';

let activeUserScope: string | null = null;
const activeSecretsMap = new Map<string, string>();
let secretsLoadPromise: Promise<void> | null = null;

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function utf8ToBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  return toBase64(bytes);
}

export function normalizeUserScopeId(rawUserId?: string | null): string | null {
  if (!rawUserId || typeof rawUserId !== 'string') return null;
  const trimmed = rawUserId.trim();
  if (!trimmed) return null;
  const candidate = trimmed.startsWith('user_') ? trimmed : `user_${trimmed}`;
  if (!SAFE_SCOPE_REGEX.test(candidate)) return null;
  if (
    candidate === '__proto__' ||
    candidate === 'constructor' ||
    candidate === 'prototype'
  ) {
    return null;
  }
  return candidate;
}

export function getActiveUserScope(): string | null {
  return activeUserScope;
}

async function getOrCreateBrowserCryptoKey(scope: string): Promise<CryptoKey | null> {
  if (typeof window === 'undefined' || !window.crypto?.subtle) {
    return null;
  }
  const lsKey = `${CRYPTO_KEY_PREFIX}${scope}`;
  const storedB64 = localStorage.getItem(lsKey);
  if (storedB64) {
    try {
      const raw = fromBase64(storedB64);
      if (raw.byteLength === 32) {
        return await window.crypto.subtle.importKey(
          'raw',
          raw.buffer as ArrayBuffer,
          { name: 'AES-GCM' },
          false,
          ['encrypt', 'decrypt'],
        );
      }
    } catch {
      // regenerate key below if corrupted
    }
  }
  const fresh = window.crypto.getRandomValues(new Uint8Array(32));
  localStorage.setItem(lsKey, toBase64(fresh));
  return await window.crypto.subtle.importKey(
    'raw',
    fresh.buffer as ArrayBuffer,
    { name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function persistActiveSecretsToBrowser(scope: string): Promise<void> {
  if (typeof window === 'undefined') return;
  const storageKey = `${BROWSER_SECRETS_PREFIX}${scope}`;
  const obj: Record<string, string> = {};
  for (const [k, v] of activeSecretsMap.entries()) {
    if (v.trim()) obj[k] = v.trim();
  }
  if (Object.keys(obj).length === 0) {
    localStorage.removeItem(storageKey);
    return;
  }
  const plaintext = new TextEncoder().encode(JSON.stringify(obj));
  const key = await getOrCreateBrowserCryptoKey(scope);
  if (!key) {
    localStorage.setItem(storageKey, JSON.stringify({ plain: utf8ToBase64(JSON.stringify(obj)) }));
    return;
  }
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    plaintext,
  );
  localStorage.setItem(
    storageKey,
    JSON.stringify({
      v: 1,
      iv: toBase64(iv),
      ct: toBase64(new Uint8Array(encrypted)),
    }),
  );
}

async function loadSecretsForScope(scope: string): Promise<void> {
  if (typeof window === 'undefined') return;
  const storageKey = `${BROWSER_SECRETS_PREFIX}${scope}`;
  const raw = localStorage.getItem(storageKey);
  if (!raw) return;

  try {
    const parsed = JSON.parse(raw) as {
      v?: number;
      iv?: string;
      ct?: string;
      plain?: string;
    };
    let jsonStr = '';
    if (parsed.plain) {
      jsonStr = new TextDecoder().decode(fromBase64(parsed.plain));
    } else if (parsed.v === 1 && parsed.iv && parsed.ct && window.crypto?.subtle) {
      const key = await getOrCreateBrowserCryptoKey(scope);
      if (!key) return;
      const iv = fromBase64(parsed.iv);
      const ct = fromBase64(parsed.ct);
      const decrypted = await window.crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
        key,
        ct.buffer as ArrayBuffer,
      );
      jsonStr = new TextDecoder().decode(new Uint8Array(decrypted));
    }
    if (!jsonStr) return;
    const obj = JSON.parse(jsonStr) as Record<string, unknown>;
    if (!obj || typeof obj !== 'object') return;
    if (activeUserScope !== scope) return;
    for (const [k, v] of Object.entries(obj)) {
      const upper = k.trim().toUpperCase();
      if (SAFE_KEY_REGEX.test(upper) && typeof v === 'string' && v.trim()) {
        activeSecretsMap.set(upper, v.trim());
      }
    }
  } catch {
    // Ignore unreadable browser secret store for another device/key
  }
}

export async function setActiveUserSessionScope(
  rawUserId?: string | null,
): Promise<string | null> {
  const nextScope = normalizeUserScopeId(rawUserId);
  activeUserScope = nextScope;
  activeSecretsMap.clear();
  secretsLoadPromise = null;

  if (nextScope) {
    secretsLoadPromise = loadSecretsForScope(nextScope);
    await secretsLoadPromise;
  }
  return nextScope;
}

export function clearActiveUserSessionScope(): void {
  activeUserScope = null;
  activeSecretsMap.clear();
  secretsLoadPromise = null;
}

export async function setBrowserUserSecret(
  rawName: string,
  rawValue: string,
): Promise<{ ok: true; name: string } | { ok: false; error: string }> {
  if (!activeUserScope) {
    return {
      ok: false,
      error: 'Debes iniciar sesión para guardar llaves privadas.',
    };
  }
  const name = rawName.trim().toUpperCase();
  if (!name || !SAFE_KEY_REGEX.test(name)) {
    return {
      ok: false,
      error: 'Nombre de variable inválido. Usa mayúsculas como GEMINI_API_KEY o FRAMEO_API_KEY.',
    };
  }
  const cleanVal = rawValue.replace(/[\r\n]/g, '').trim();
  if (!cleanVal) {
    return { ok: false, error: 'El valor no puede estar vacío.' };
  }
  if (secretsLoadPromise) {
    await secretsLoadPromise.catch(() => {});
  }
  activeSecretsMap.set(name, cleanVal);
  await persistActiveSecretsToBrowser(activeUserScope);
  return { ok: true, name };
}

export async function deleteBrowserUserSecret(rawName: string): Promise<void> {
  if (!activeUserScope) return;
  if (secretsLoadPromise) {
    await secretsLoadPromise.catch(() => {});
  }
  const name = rawName.trim().toUpperCase();
  if (activeSecretsMap.delete(name)) {
    await persistActiveSecretsToBrowser(activeUserScope);
  }
}

export function getActiveSecretsSnapshot(): Record<string, string> {
  const out: Record<string, string> = {};
  if (!activeUserScope) return out;
  for (const [k, v] of activeSecretsMap.entries()) {
    if (v.trim()) out[k] = v.trim();
  }
  return out;
}

function buildSecretsHeaderValue(): string | null {
  if (!activeUserScope || activeSecretsMap.size === 0) return null;
  const payload = getActiveSecretsSnapshot();
  const keys = Object.keys(payload);
  if (keys.length === 0) return null;
  try {
    const encoded = utf8ToBase64(JSON.stringify(payload));
    if (encoded.length > 62000) return null;
    return encoded;
  } catch {
    return null;
  }
}

export interface TunnelHeaderSignal {
  activeCount: number;
  peerSessionIds: string[];
  revision: number;
  limitExceeded: boolean;
}

const SESSION_ID_KEY = 'piagent_device_session_id_v1';

function detectRequestPlatform(): 'desktop' | 'telegram' | 'web' {
  if (typeof window === 'undefined') return 'web';
  const w = window as unknown as Record<string, unknown>;
  const tg = w.Telegram as { WebApp?: { initData?: string } } | undefined;
  const searchAndHash = `${window.location.search || ''}${window.location.hash || ''}`;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  if (
    Boolean(tg?.WebApp?.initData) ||
    /tgWebAppData|tgWebAppPlatform|tgWebAppStartParam/i.test(searchAndHash) ||
    /Telegram/i.test(ua)
  ) {
    return 'telegram';
  }
  if ('piDesktop' in w || /Electron/i.test(ua)) {
    return 'desktop';
  }
  return 'web';
}

function getRequestSessionIdentity(): {
  sessionId: string;
  platform: 'desktop' | 'telegram' | 'web';
  label: string;
} {
  const platform = detectRequestPlatform();
  const label =
    platform === 'telegram'
      ? 'PiAgent Telegram'
      : platform === 'desktop'
        ? 'PiAgent PC'
        : 'PiAgent Web';

  if (typeof window === 'undefined') {
    return { sessionId: `srv_${platform}_00000000`, platform, label };
  }
  try {
    const existing = window.sessionStorage.getItem(SESSION_ID_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,100}$/.test(existing)) {
      return { sessionId: existing, platform, label };
    }
  } catch {
    // ignore storage errors
  }
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/[^a-zA-Z0-9_-]/g, '')
      : `${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}`;
  const nextId = `${platform}_${Date.now().toString(36)}_${rand}`.slice(0, 96);
  try {
    window.sessionStorage.setItem(SESSION_ID_KEY, nextId);
  } catch {
    // ignore storage errors
  }
  return { sessionId: nextId, platform, label };
}

export async function apiFetch(
  input: string,
  init: RequestInit = {},
): Promise<Response> {
  if (secretsLoadPromise) {
    await secretsLoadPromise.catch(() => {});
  }

  const headers = new Headers(init.headers || {});
  if (activeUserScope) {
    headers.set('X-Pi-User-Scope', activeUserScope);
    const identity = getRequestSessionIdentity();
    headers.set('X-Pi-Session-Id', identity.sessionId);
    headers.set('X-Pi-Session-Platform', identity.platform);
    headers.set('X-Pi-Session-Label', identity.label);
    const secretsB64 = buildSecretsHeaderValue();
    if (secretsB64) {
      headers.set('X-Pi-User-Secrets', secretsB64);
    }
  }

  const response = await fetch(input, {
    ...init,
    headers,
  });

  if (typeof window !== 'undefined' && activeUserScope) {
    const countHdr = response.headers.get('X-Pi-Tunnel-Sessions');
    const limitHdr = response.headers.get('X-Pi-Tunnel-Limit-Exceeded');
    if (countHdr !== null || limitHdr !== null) {
      const peersRaw = response.headers.get('X-Pi-Tunnel-Peers') || '';
      const revRaw = Number(response.headers.get('X-Pi-Tunnel-Rev') || 0);
      const signal: TunnelHeaderSignal = {
        activeCount: Number(countHdr || 0),
        peerSessionIds: peersRaw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        revision: Number.isFinite(revRaw) ? revRaw : 0,
        limitExceeded: limitHdr === '1' || response.status === 429,
      };
      window.dispatchEvent(new CustomEvent('pi:tunnel-signal', { detail: signal }));
    }
  }

  if (response.status === 401 && typeof window !== 'undefined') {
    try {
      const cloned = response.clone();
      const data = (await cloned.json()) as {
        authRequired?: boolean;
        error?: string;
      };
      if (data?.authRequired) {
        window.dispatchEvent(
          new CustomEvent('pi:auth-required', {
            detail: {
              message:
                data.error ||
                'Debes iniciar sesión para ejecutar esta acción en PiAgent.',
            },
          }),
        );
      }
    } catch {
      // ignore non-json 401 body
    }
  }

  return response;
}

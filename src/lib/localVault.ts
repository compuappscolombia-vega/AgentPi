import type { PiLocalSnapshot } from '../types/pi';
import { compactAttachmentsForStorage } from './fileAttachments';

function compactSnapshotAttachments(snapshot: PiLocalSnapshot): PiLocalSnapshot {
  return {
    ...snapshot,
    sessions: snapshot.sessions.map((s) => ({
      ...s,
      messages: s.messages.map((m) =>
        m.attachments && m.attachments.length > 0
          ? { ...m, attachments: compactAttachmentsForStorage(m.attachments) }
          : m,
      ),
    })),
  };
}

const DB_NAME = 'pi_31416_local_vault';
const DB_VERSION = 1;
const STORE_NAME = 'vault';

function getKeys(scopeId?: string | null) {
  const scope = scopeId ? `user_${scopeId}` : 'guest';
  return {
    snapshotKey: `primary_snapshot_${scope}`,
    encryptedKey: `encrypted_snapshot_${scope}`,
    fallbackLsKey: `pi_31416_fallback_snapshot_${scope}`,
    fallbackEncKey: `pi_31416_encrypted_snapshot_${scope}`,
  };
}

export interface EncryptedEnvelope {
  encrypted: true;
  salt: string;
  iv: string;
  ciphertext: string;
  updatedAt: number;
}

let cachedDbPromise: Promise<IDBDatabase> | null = null;

function openVaultDB(): Promise<IDBDatabase> {
  if (cachedDbPromise) return cachedDbPromise;
  cachedDbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      cachedDbPromise = null;
      reject(new Error('IndexedDB no disponible'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        cachedDbPromise = null;
      };
      db.onclose = () => {
        cachedDbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      cachedDbPromise = null;
      reject(request.error ?? new Error('Error al abrir IndexedDB'));
    };
  });
  return cachedDbPromise;
}

async function idbGet<T>(key: string, fallbackLsKey: string): Promise<T | null> {
  try {
    const db = await openVaultDB();
    return await new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    const raw = localStorage.getItem(fallbackLsKey);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }
}

async function idbSet<T>(key: string, value: T, fallbackLsKey: string): Promise<void> {
  try {
    const db = await openVaultDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(value, key);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    try {
      localStorage.setItem(fallbackLsKey, JSON.stringify(value));
    } catch {
      // Avoid crashing app when browser storage quota or privacy mode blocks fallback write
    }
  }
}

async function idbDelete(key: string, fallbackLsKey: string): Promise<void> {
  try {
    const db = await openVaultDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.delete(key);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // ignore
  }
  try {
    localStorage.removeItem(fallbackLsKey);
  } catch {
    // ignore restricted storage
  }
}

export function savePlainSnapshotSyncMirror(
  snapshot: PiLocalSnapshot,
  scopeId?: string | null,
): void {
  try {
    const { fallbackLsKey } = getKeys(scopeId);
    const existingRaw = localStorage.getItem(fallbackLsKey);
    if (existingRaw) {
      try {
        const existing = JSON.parse(existingRaw) as Partial<PiLocalSnapshot>;
        const existingTs = typeof existing?.exportedAt === 'number' ? existing.exportedAt : 0;
        const nextTs = typeof snapshot?.exportedAt === 'number' ? snapshot.exportedAt : 0;
        if (existingTs > 0 && nextTs > 0 && nextTs < existingTs) {
          // Never overwrite a newer snapshot mirror with a stale tab snapshot
          return;
        }
      } catch {
        // Proceed to overwrite corrupted JSON mirror
      }
    }
    const compacted = compactSnapshotAttachments(snapshot);
    localStorage.setItem(fallbackLsKey, JSON.stringify(compacted));
  } catch {
    // ignore quota errors
  }
}

export async function loadPlainSnapshot(
  scopeId?: string | null,
): Promise<PiLocalSnapshot | null> {
  const { snapshotKey, fallbackLsKey } = getKeys(scopeId);
  let idbSnap = await idbGet<PiLocalSnapshot>(snapshotKey, fallbackLsKey);

  // Migrate legacy unscoped guest snapshot on first load
  if (!idbSnap && !scopeId) {
    idbSnap = await idbGet<PiLocalSnapshot>('primary_snapshot', 'pi_31416_fallback_snapshot');
  }

  let lsSnap: PiLocalSnapshot | null = null;
  try {
    const raw =
      localStorage.getItem(fallbackLsKey) ||
      (!scopeId ? localStorage.getItem('pi_31416_fallback_snapshot') : null);
    if (raw) lsSnap = JSON.parse(raw) as PiLocalSnapshot;
  } catch {
    lsSnap = null;
  }

  if (idbSnap && lsSnap) {
    return (lsSnap.exportedAt || 0) > (idbSnap.exportedAt || 0) ? lsSnap : idbSnap;
  }
  return idbSnap || lsSnap;
}

export async function savePlainSnapshot(
  snapshot: PiLocalSnapshot,
  scopeId?: string | null,
): Promise<void> {
  const { snapshotKey, fallbackLsKey } = getKeys(scopeId);
  const compacted = compactSnapshotAttachments(snapshot);
  savePlainSnapshotSyncMirror(compacted, scopeId);
  await idbSet(snapshotKey, compacted, fallbackLsKey);
}

export async function loadEncryptedEnvelope(
  scopeId?: string | null,
): Promise<EncryptedEnvelope | null> {
  const { encryptedKey, fallbackEncKey } = getKeys(scopeId);
  return idbGet<EncryptedEnvelope>(encryptedKey, fallbackEncKey);
}

export async function clearAllLocalVault(scopeId?: string | null): Promise<void> {
  const { snapshotKey, encryptedKey, fallbackLsKey, fallbackEncKey } = getKeys(scopeId);
  await idbDelete(snapshotKey, fallbackLsKey);
  await idbDelete(encryptedKey, fallbackEncKey);
  try {
    localStorage.removeItem(fallbackLsKey);
    localStorage.removeItem(fallbackEncKey);
  } catch {
    // ignore restricted storage
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveAesKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations: 120000,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptSnapshotLocally(
  snapshot: PiLocalSnapshot,
  passphrase: string,
): Promise<EncryptedEnvelope> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt);
  const encoded = new TextEncoder().encode(JSON.stringify(snapshot));
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    encoded,
  );
  return {
    encrypted: true,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(cipherBuffer)),
    updatedAt: Date.now(),
  };
}

export async function decryptSnapshotLocally(
  envelope: EncryptedEnvelope,
  passphrase: string,
): Promise<PiLocalSnapshot> {
  const salt = base64ToBytes(envelope.salt);
  const iv = base64ToBytes(envelope.iv);
  const ciphertext = base64ToBytes(envelope.ciphertext);
  const key = await deriveAesKey(passphrase, salt);
  const plainBuffer = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    ciphertext as BufferSource,
  );
  const text = new TextDecoder().decode(plainBuffer);
  return JSON.parse(text) as PiLocalSnapshot;
}

export async function lockVaultWithPassphrase(
  snapshot: PiLocalSnapshot,
  passphrase: string,
  scopeId?: string | null,
): Promise<void> {
  const { snapshotKey, encryptedKey, fallbackLsKey, fallbackEncKey } = getKeys(scopeId);
  const envelope = await encryptSnapshotLocally(snapshot, passphrase);
  await idbSet(encryptedKey, envelope, fallbackEncKey);
  await idbDelete(snapshotKey, fallbackLsKey);
  try {
    localStorage.removeItem(fallbackLsKey);
  } catch {
    // ignore restricted storage
  }
}

export async function unlockVaultWithPassphrase(
  passphrase: string,
  scopeId?: string | null,
): Promise<PiLocalSnapshot> {
  const { encryptedKey, fallbackEncKey } = getKeys(scopeId);
  const envelope = await loadEncryptedEnvelope(scopeId);
  if (!envelope) {
    throw new Error('No hay bóveda cifrada almacenada.');
  }
  const snapshot = await decryptSnapshotLocally(envelope, passphrase);
  await savePlainSnapshot(snapshot, scopeId);
  await idbDelete(encryptedKey, fallbackEncKey);
  return snapshot;
}

export function estimateSnapshotSizeKB(snapshot: PiLocalSnapshot): number {
  const bytes = new Blob([JSON.stringify(snapshot)]).size;
  return Math.max(1, Math.round((bytes / 1024) * 10) / 10);
}

import type { PiLocalSnapshot } from '../types/pi';

const DB_NAME = 'pi_31416_local_vault';
const DB_VERSION = 1;
const STORE_NAME = 'vault';
const SNAPSHOT_KEY = 'primary_snapshot';
const ENCRYPTED_KEY = 'encrypted_snapshot';
const FALLBACK_LS_KEY = 'pi_31416_fallback_snapshot';
const FALLBACK_ENC_KEY = 'pi_31416_encrypted_snapshot';

export interface EncryptedEnvelope {
  encrypted: true;
  salt: string;
  iv: string;
  ciphertext: string;
  updatedAt: number;
}

function openVaultDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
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
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Error al abrir IndexedDB'));
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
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
    const raw = localStorage.getItem(key === ENCRYPTED_KEY ? FALLBACK_ENC_KEY : FALLBACK_LS_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }
}

async function idbSet<T>(key: string, value: T): Promise<void> {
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
    const lsKey = key === ENCRYPTED_KEY ? FALLBACK_ENC_KEY : FALLBACK_LS_KEY;
    localStorage.setItem(lsKey, JSON.stringify(value));
  }
}

async function idbDelete(key: string): Promise<void> {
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
  localStorage.removeItem(key === ENCRYPTED_KEY ? FALLBACK_ENC_KEY : FALLBACK_LS_KEY);
}

export async function loadPlainSnapshot(): Promise<PiLocalSnapshot | null> {
  return idbGet<PiLocalSnapshot>(SNAPSHOT_KEY);
}

export async function savePlainSnapshot(snapshot: PiLocalSnapshot): Promise<void> {
  await idbSet(SNAPSHOT_KEY, snapshot);
}

export async function loadEncryptedEnvelope(): Promise<EncryptedEnvelope | null> {
  return idbGet<EncryptedEnvelope>(ENCRYPTED_KEY);
}

export async function clearAllLocalVault(): Promise<void> {
  await idbDelete(SNAPSHOT_KEY);
  await idbDelete(ENCRYPTED_KEY);
  localStorage.removeItem(FALLBACK_LS_KEY);
  localStorage.removeItem(FALLBACK_ENC_KEY);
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
): Promise<void> {
  const envelope = await encryptSnapshotLocally(snapshot, passphrase);
  await idbSet(ENCRYPTED_KEY, envelope);
  await idbDelete(SNAPSHOT_KEY);
}

export async function unlockVaultWithPassphrase(passphrase: string): Promise<PiLocalSnapshot> {
  const envelope = await loadEncryptedEnvelope();
  if (!envelope) {
    throw new Error('No hay bóveda cifrada almacenada.');
  }
  const snapshot = await decryptSnapshotLocally(envelope, passphrase);
  await savePlainSnapshot(snapshot);
  await idbDelete(ENCRYPTED_KEY);
  return snapshot;
}

export function estimateSnapshotSizeKB(snapshot: PiLocalSnapshot): number {
  const bytes = new Blob([JSON.stringify(snapshot)]).size;
  return Math.max(1, Math.round((bytes / 1024) * 10) / 10);
}

import type { AppThemeId, UserProfile } from '../types/pi';

const ACCOUNTS_LS_KEY = 'pi_31416_local_accounts_v1';
const ACTIVE_ACCOUNT_LS_KEY = 'pi_31416_active_profile_id_v1';

interface StoredAccountRecord {
  profile: UserProfile;
  salt: string;
  passwordHash: string;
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

function constantTimeEquals(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function hashPassword(password: string, salt: Uint8Array): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations: 150000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256,
  );
  return new Uint8Array(bits);
}

function loadAccountRecords(): StoredAccountRecord[] {
  try {
    const raw = localStorage.getItem(ACCOUNTS_LS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredAccountRecord[]) : [];
  } catch {
    return [];
  }
}

function syncLocalAccountsToDisk(
  records: StoredAccountRecord[],
  activeProfileId: string | null,
): void {
  if (typeof window === 'undefined') return;
  try {
    void fetch('/api/vault/local-accounts', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accounts: records,
        activeProfileId,
      }),
    }).catch(() => {
      // ignore if remote or unavailable
    });
  } catch {
    // ignore
  }
}

export async function hydrateLocalAccountsFromDiskIfNeeded(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    const existingRecords = loadAccountRecords();
    const existingActiveId = getStoredActiveProfileId();
    if (existingRecords.length > 0 && existingActiveId) {
      // Ensure disk mirror also has current browser accounts if user updated from an older version
      syncLocalAccountsToDisk(existingRecords, existingActiveId);
      return;
    }

    const res = await fetch('/api/vault/local-accounts', { cache: 'no-store' });
    if (!res.ok) return;
    const data = (await res.json()) as {
      ok?: boolean;
      accounts?: StoredAccountRecord[];
      activeProfileId?: string | null;
    };
    if (!data.ok || !Array.isArray(data.accounts)) return;

    if (existingRecords.length === 0 && data.accounts.length > 0) {
      localStorage.setItem(ACCOUNTS_LS_KEY, JSON.stringify(data.accounts));
    }
    const mergedRecords = loadAccountRecords();
    if (!existingActiveId && data.activeProfileId) {
      const hasMatch = mergedRecords.some((r) => r.profile?.id === data.activeProfileId);
      if (hasMatch) {
        localStorage.setItem(ACTIVE_ACCOUNT_LS_KEY, data.activeProfileId);
      }
    }
  } catch {
    // non-fatal on remote deployments
  }
}

function saveAccountRecords(records: StoredAccountRecord[]): void {
  localStorage.setItem(ACCOUNTS_LS_KEY, JSON.stringify(records));
  syncLocalAccountsToDisk(records, getStoredActiveProfileId());
}

export function getStoredActiveProfileId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_ACCOUNT_LS_KEY) || null;
  } catch {
    return null;
  }
}

export function setStoredActiveProfileId(id: string | null): void {
  try {
    if (id) {
      localStorage.setItem(ACTIVE_ACCOUNT_LS_KEY, id);
    } else {
      localStorage.removeItem(ACTIVE_ACCOUNT_LS_KEY);
    }
    syncLocalAccountsToDisk(loadAccountRecords(), id);
  } catch {
    // ignore
  }
}

export function getActiveProfile(): UserProfile | null {
  const activeId = getStoredActiveProfileId();
  if (!activeId) return null;
  const record = loadAccountRecords().find((r) => r.profile.id === activeId);
  return record ? record.profile : null;
}

export function listSavedProfileSummaries(): Array<{ id: string; name: string; email: string }> {
  return loadAccountRecords().map((r) => ({
    id: r.profile.id,
    name: r.profile.name,
    email: r.profile.email,
  }));
}

export async function registerLocalAccount(input: {
  name: string;
  email: string;
  password: string;
  bio?: string;
  preferredTheme: AppThemeId;
}): Promise<UserProfile> {
  const cleanName = input.name.trim();
  const cleanEmail = input.email.trim().toLowerCase();
  const password = input.password;

  if (cleanName.length < 2) {
    throw new Error('Ingresa tu nombre completo (mínimo 2 caracteres).');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Ingresa un correo electrónico válido.');
  }
  if (password.length < 8) {
    throw new Error('La contraseña debe tener al menos 8 caracteres.');
  }

  const records = loadAccountRecords();
  if (records.some((r) => r.profile.email === cleanEmail)) {
    throw new Error('Ya existe un perfil registrado con este correo.');
  }

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hashBytes = await hashPassword(password, salt);
  const now = Date.now();

  const profile: UserProfile = {
    id: `usr_${now}_${Math.random().toString(36).slice(2, 7)}`,
    name: cleanName,
    email: cleanEmail,
    bio: input.bio?.trim() || '',
    preferredTheme: input.preferredTheme,
    createdAt: now,
    lastLoginAt: now,
  };

  records.push({
    profile,
    salt: bytesToBase64(salt),
    passwordHash: bytesToBase64(hashBytes),
  });
  saveAccountRecords(records);
  setStoredActiveProfileId(profile.id);
  return profile;
}

export async function loginLocalAccount(input: {
  email: string;
  password: string;
}): Promise<UserProfile> {
  const cleanEmail = input.email.trim().toLowerCase();
  const password = input.password;

  if (!cleanEmail || !password) {
    throw new Error('Ingresa tu correo y contraseña.');
  }

  const records = loadAccountRecords();
  const idx = records.findIndex((r) => r.profile.email === cleanEmail);
  if (idx < 0) {
    throw new Error('Credenciales incorrectas o perfil no encontrado.');
  }

  const target = records[idx];
  if (!target.salt || !target.passwordHash) {
    throw new Error(
      'Este perfil importado proviene de Google Cloud. Usa «Continuar con Google» para sincronizarlo o crea una cuenta local nueva.',
    );
  }
  const salt = base64ToBytes(target.salt);
  const expectedHash = base64ToBytes(target.passwordHash);
  const candidateHash = await hashPassword(password, salt);

  if (!constantTimeEquals(candidateHash, expectedHash)) {
    throw new Error('Credenciales incorrectas o perfil no encontrado.');
  }

  const updatedProfile: UserProfile = {
    ...target.profile,
    lastLoginAt: Date.now(),
  };
  records[idx] = { ...target, profile: updatedProfile };
  saveAccountRecords(records);
  setStoredActiveProfileId(updatedProfile.id);
  return updatedProfile;
}

export function getLocalAccountExportCredentials(profileId: string): {
  localPasswordSalt: string;
  localPasswordHash: string;
} | null {
  const record = loadAccountRecords().find((r) => r.profile.id === profileId);
  if (!record) return null;
  return {
    localPasswordSalt: record.salt,
    localPasswordHash: record.passwordHash,
  };
}

export function restoreProfileFromSnapshot(exported: {
  id: string;
  name: string;
  email: string;
  bio?: string;
  preferredTheme?: AppThemeId;
  authSource?: 'local' | 'cloud';
  photoURL?: string;
  createdAt?: number;
  lastLoginAt?: number;
  localPasswordSalt?: string;
  localPasswordHash?: string;
}): UserProfile {
  const cleanEmail = (exported.email || '').trim().toLowerCase() || `${exported.id}@piagent.local`;
  const cleanName = (exported.name || '').trim() || 'Usuario PiAgent';
  const records = loadAccountRecords();
  const idx = records.findIndex(
    (r) => r.profile.id === exported.id || r.profile.email.toLowerCase() === cleanEmail,
  );
  const now = Date.now();
  const safeId =
    idx >= 0
      ? records[idx].profile.id
      : (exported.id || '').trim() || `usr_${now}_${Math.random().toString(36).slice(2, 7)}`;

  const restoredProfile: UserProfile = {
    id: safeId,
    name: cleanName,
    email: cleanEmail,
    bio: exported.bio || '',
    preferredTheme: exported.preferredTheme || 'silver',
    createdAt: exported.createdAt || now,
    lastLoginAt: now,
    authSource: 'local',
    ...(exported.photoURL ? { photoURL: exported.photoURL } : {}),
  };

  if (idx >= 0) {
    records[idx] = {
      profile: restoredProfile,
      salt: records[idx].salt || exported.localPasswordSalt || '',
      passwordHash: records[idx].passwordHash || exported.localPasswordHash || '',
    };
  } else {
    records.push({
      profile: restoredProfile,
      salt: exported.localPasswordSalt || '',
      passwordHash: exported.localPasswordHash || '',
    });
  }

  saveAccountRecords(records);
  setStoredActiveProfileId(restoredProfile.id);
  return restoredProfile;
}

export function updateLocalProfileMetadata(
  profileId: string,
  patch: Partial<Pick<UserProfile, 'name' | 'bio' | 'preferredTheme'>>,
): UserProfile | null {
  const records = loadAccountRecords();
  const idx = records.findIndex((r) => r.profile.id === profileId);
  if (idx < 0) return null;

  const updated: UserProfile = {
    ...records[idx].profile,
    ...patch,
  };
  records[idx] = { ...records[idx], profile: updated };
  saveAccountRecords(records);
  return updated;
}

export function logoutLocalAccount(): void {
  setStoredActiveProfileId(null);
}

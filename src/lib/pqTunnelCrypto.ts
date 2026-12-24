import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';

export const PQ_TUNNEL_ALGORITHM = 'ML-KEM-768+ECDH-P256+AES-256-GCM' as const;
export const PQ_ENVELOPE_MAX_AGE_MS = 120_000;

export interface EncryptedTunnelEnvelope {
  v: 1;
  alg: typeof PQ_TUNNEL_ALGORITHM;
  iv: string;
  ts: number;
  ct: string;
}

export interface ClientPqKeyPair {
  mlKemPublicKeyB64: string;
  mlKemSecretKey: Uint8Array;
  ecdhPublicKeyB64: string;
  ecdhPrivateKey: CryptoKey;
}

const subtle = () => globalThis.crypto.subtle;

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(b64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function isWebCryptoAvailable(): boolean {
  return Boolean(globalThis.crypto && globalThis.crypto.subtle && globalThis.crypto.getRandomValues);
}

/**
 * Generates an ephemeral hybrid post-quantum key pair:
 * - ML-KEM-768 (FIPS 203 lattice-based KEM) for post-quantum resistance
 * - ECDH P-256 (WebCrypto native) for classical defense-in-depth
 */
export async function generateClientPqKeyPair(): Promise<ClientPqKeyPair> {
  const mlKem = ml_kem768.keygen();
  const ecdh = await subtle().generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  );
  const ecdhRaw = await subtle().exportKey('raw', ecdh.publicKey);
  return {
    mlKemPublicKeyB64: bytesToBase64(mlKem.publicKey),
    mlKemSecretKey: mlKem.secretKey,
    ecdhPublicKeyB64: bytesToBase64(new Uint8Array(ecdhRaw)),
    ecdhPrivateKey: ecdh.privateKey,
  };
}

/**
 * Derives a shared 32-byte AES-256-GCM CryptoKey from BOTH ML-KEM-768 and ECDH P-256 shared secrets
 * using HKDF-SHA256 bound to the authenticated userScope and sessionId.
 */
export async function deriveHybridTunnelKey(params: {
  mlKemSharedSecret: Uint8Array;
  ecdhSharedSecret: Uint8Array;
  userScope: string;
  sessionId: string;
  keyId: string;
}): Promise<CryptoKey> {
  const ikm = new Uint8Array(params.mlKemSharedSecret.byteLength + params.ecdhSharedSecret.byteLength);
  ikm.set(params.mlKemSharedSecret, 0);
  ikm.set(params.ecdhSharedSecret, params.mlKemSharedSecret.byteLength);

  const baseKey = await subtle().importKey('raw', toArrayBuffer(ikm), 'HKDF', false, ['deriveKey']);
  const salt = new TextEncoder().encode(`piagent-pq-salt-v1|${params.keyId}`);
  const info = new TextEncoder().encode(
    `piagent-pq-tunnel-v1|${params.userScope}|${params.sessionId}`,
  );

  const derived = await subtle().deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: toArrayBuffer(salt),
      info: toArrayBuffer(info),
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );

  // Best-effort zeroization of intermediate secret material
  ikm.fill(0);
  return derived;
}

export async function completeClientPqHandshake(params: {
  keyPair: ClientPqKeyPair;
  mlKemCipherTextB64: string;
  serverEcdhPublicKeyB64: string;
  userScope: string;
  sessionId: string;
  keyId: string;
}): Promise<CryptoKey> {
  const ctBytes = base64ToBytes(params.mlKemCipherTextB64);
  const mlKemSharedSecret = ml_kem768.decapsulate(ctBytes, params.keyPair.mlKemSecretKey);

  const serverEcdhBytes = base64ToBytes(params.serverEcdhPublicKeyB64);
  const serverEcdhPub = await subtle().importKey(
    'raw',
    toArrayBuffer(serverEcdhBytes),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  const ecdhBits = await subtle().deriveBits(
    { name: 'ECDH', public: serverEcdhPub },
    params.keyPair.ecdhPrivateKey,
    256,
  );
  const ecdhSharedSecret = new Uint8Array(ecdhBits);

  const key = await deriveHybridTunnelKey({
    mlKemSharedSecret,
    ecdhSharedSecret,
    userScope: params.userScope,
    sessionId: params.sessionId,
    keyId: params.keyId,
  });

  // Zeroize ephemeral private/shared buffers after establishing the symmetric key
  params.keyPair.mlKemSecretKey.fill(0);
  mlKemSharedSecret.fill(0);
  ecdhSharedSecret.fill(0);
  return key;
}

export async function serverEncapsulatePqHandshake(params: {
  clientMlKemPublicKeyB64: string;
  clientEcdhPublicKeyB64: string;
  userScope: string;
  sessionId: string;
  keyId: string;
}): Promise<{
  tunnelKey: CryptoKey;
  mlKemCipherTextB64: string;
  serverEcdhPublicKeyB64: string;
}> {
  const clientMlKemPub = base64ToBytes(params.clientMlKemPublicKeyB64);
  if (clientMlKemPub.byteLength !== 1184) {
    throw new Error('Clave pública ML-KEM-768 inválida.');
  }
  const clientEcdhRaw = base64ToBytes(params.clientEcdhPublicKeyB64);
  if (clientEcdhRaw.byteLength !== 65) {
    throw new Error('Clave pública ECDH P-256 inválida.');
  }

  const kem = ml_kem768.encapsulate(clientMlKemPub);
  const serverEcdh = await subtle().generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  );
  const clientEcdhPub = await subtle().importKey(
    'raw',
    toArrayBuffer(clientEcdhRaw),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  const ecdhBits = await subtle().deriveBits(
    { name: 'ECDH', public: clientEcdhPub },
    serverEcdh.privateKey,
    256,
  );
  const ecdhSharedSecret = new Uint8Array(ecdhBits);
  const serverEcdhPubRaw = new Uint8Array(await subtle().exportKey('raw', serverEcdh.publicKey));

  const tunnelKey = await deriveHybridTunnelKey({
    mlKemSharedSecret: kem.sharedSecret,
    ecdhSharedSecret,
    userScope: params.userScope,
    sessionId: params.sessionId,
    keyId: params.keyId,
  });

  kem.sharedSecret.fill(0);
  ecdhSharedSecret.fill(0);

  return {
    tunnelKey,
    mlKemCipherTextB64: bytesToBase64(kem.cipherText),
    serverEcdhPublicKeyB64: bytesToBase64(serverEcdhPubRaw),
  };
}

function buildAad(userScope: string, sessionId: string, ts: number): Uint8Array {
  return new TextEncoder().encode(`pi-pq-v1|${userScope}|${sessionId}|${ts}`);
}

export async function encryptTunnelPayload<T>(
  key: CryptoKey,
  payload: T,
  userScope: string,
  sessionId: string,
): Promise<EncryptedTunnelEnvelope> {
  const ts = Date.now();
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const aad = buildAad(userScope, sessionId, ts);
  const ciphertext = await subtle().encrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(iv),
      additionalData: toArrayBuffer(aad),
    },
    key,
    toArrayBuffer(plaintext),
  );

  return {
    v: 1,
    alg: PQ_TUNNEL_ALGORITHM,
    iv: bytesToBase64(iv),
    ts,
    ct: bytesToBase64(new Uint8Array(ciphertext)),
  };
}

export async function decryptTunnelPayload<T>(
  key: CryptoKey,
  envelope: EncryptedTunnelEnvelope,
  userScope: string,
  sessionId: string,
): Promise<T> {
  if (
    !envelope ||
    envelope.v !== 1 ||
    envelope.alg !== PQ_TUNNEL_ALGORITHM ||
    typeof envelope.iv !== 'string' ||
    typeof envelope.ct !== 'string' ||
    typeof envelope.ts !== 'number'
  ) {
    throw new Error('Sobre cifrado inválido.');
  }

  if (Math.abs(Date.now() - envelope.ts) > PQ_ENVELOPE_MAX_AGE_MS) {
    throw new Error('Sobre cifrado expirado (protección anti-repetición).');
  }

  const iv = base64ToBytes(envelope.iv);
  if (iv.byteLength !== 12) {
    throw new Error('Vector IV inválido.');
  }
  const ct = base64ToBytes(envelope.ct);
  const aad = buildAad(userScope, sessionId, envelope.ts);

  const plainBuffer = await subtle().decrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(iv),
      additionalData: toArrayBuffer(aad),
    },
    key,
    toArrayBuffer(ct),
  );
  return JSON.parse(new TextDecoder().decode(new Uint8Array(plainBuffer))) as T;
}

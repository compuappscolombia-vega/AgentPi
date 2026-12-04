import { apiFetch } from './activeUserSession';
import type { ProxyAuthHeader } from '../types/pi';

export interface ProxyUrlValidationResult {
  status: 'idle' | 'valid' | 'warning' | 'invalid';
  message: string;
  normalizedUrl?: string;
  protocol?: string;
  host?: string;
  port?: number;
  isPrivateHost?: boolean;
}

const RESERVED_HOP_BY_HOP_HEADERS = new Set([
  'host',
  'content-length',
  'transfer-encoding',
  'connection',
  'cookie',
  'keep-alive',
  'upgrade',
]);

export function validateCorporateProxyUrlClient(
  rawUrl: string,
  proxyEnabled: boolean,
): ProxyUrlValidationResult {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    if (!proxyEnabled) {
      return {
        status: 'idle',
        message: 'Conexión directa activa (sin servidor proxy intermedio).',
      };
    }
    return {
      status: 'warning',
      message:
        'Campo vacío: el servidor usará CORPORATE_PROXY_URL de Settings > Secrets si está definida.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      status: 'invalid',
      message:
        'Formato inválido. Usa una URL completa como http://proxy.empresa.local:8080 o https://proxy.empresa.com:8443',
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      status: 'invalid',
      message: 'El protocolo debe ser http:// o https://.',
    };
  }

  if (parsed.username || parsed.password) {
    return {
      status: 'invalid',
      message:
        'No incrustes usuario/contraseña en la URL. Usa una cabecera Proxy-Authorization desde Settings > Secrets.',
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (!host || host.includes(' ')) {
    return {
      status: 'invalid',
      message: 'El host del proxy no es válido.',
    };
  }

  if (
    host === 'metadata.google.internal' ||
    host === 'metadata' ||
    host === '169.254.169.254' ||
    host.startsWith('169.254.')
  ) {
    return {
      status: 'invalid',
      message: 'Dirección de metadatos restringida por seguridad.',
    };
  }

  if (parsed.port) {
    const portNum = Number(parsed.port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      return {
        status: 'invalid',
        message: 'El puerto debe estar entre 1 y 65535.',
      };
    }
  }

  const pathLower = parsed.pathname.replace(/\/+$/, '').toLowerCase();
  if (
    pathLower.endsWith('/v1') ||
    pathLower.includes('/chat') ||
    pathLower.includes('/messages') ||
    pathLower.includes('/api/') ||
    pathLower.endsWith('/mcp')
  ) {
    return {
      status: 'invalid',
      message:
        'Esta ruta parece un endpoint de API o MCP, no un servidor proxy HTTP/HTTPS intermedio.',
    };
  }

  const isPrivateHost =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.endsWith('.local') ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host);

  const effectivePort =
    Number(parsed.port) || (parsed.protocol === 'https:' ? 443 : 80);
  const normalizedUrl = trimmed.replace(/\/+$/, '');

  const runningInCloud =
    typeof window !== 'undefined' &&
    window.location.hostname !== 'localhost' &&
    window.location.hostname !== '127.0.0.1';

  if (isPrivateHost && runningInCloud) {
    return {
      status: 'warning',
      message: `URL sintácticamente válida (${parsed.protocol.replace(':', '').toUpperCase()} · puerto ${effectivePort}), pero un host privado/local solo es alcanzable ejecutando PiAgent en local o mediante túnel HTTPS.`,
      normalizedUrl,
      protocol: parsed.protocol,
      host,
      port: effectivePort,
      isPrivateHost: true,
    };
  }

  return {
    status: 'valid',
    message: `URL válida (${parsed.protocol.replace(':', '').toUpperCase()} · ${host}:${effectivePort}).`,
    normalizedUrl,
    protocol: parsed.protocol,
    host,
    port: effectivePort,
    isPrivateHost,
  };
}

export function validateHeaderNameClient(rawName: string): {
  valid: boolean;
  error?: string;
} {
  const clean = rawName.trim();
  if (!clean) {
    return { valid: false, error: 'Nombre de cabecera requerido.' };
  }
  if (!/^[a-zA-Z0-9-]+$/.test(clean)) {
    return {
      valid: false,
      error: 'Solo letras, números y guiones (ej. X-Tenant-Id).',
    };
  }
  if (RESERVED_HOP_BY_HOP_HEADERS.has(clean.toLowerCase())) {
    return {
      valid: false,
      error: `La cabecera "${clean}" está reservada por el transporte HTTP.`,
    };
  }
  return { valid: true };
}

export function isSensitiveHeaderName(rawName: string): boolean {
  return /^(authorization|proxy-authorization|x-api-key|api-key|x-auth-token)$/i.test(
    rawName.trim(),
  );
}

export function createProxyAuthHeader(
  partial?: Partial<ProxyAuthHeader>,
): ProxyAuthHeader {
  return {
    id: `hdr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: partial?.name ?? '',
    value: partial?.value ?? '',
    isSecretRef: partial?.isSecretRef ?? false,
    secretEnvVar: partial?.secretEnvVar ?? '',
    secretPrefix: partial?.secretPrefix ?? 'Bearer ',
    enabled: partial?.enabled ?? true,
  };
}

export async function validateProxyOnServer(params: {
  proxyEnabled: boolean;
  proxyUrl: string;
  customHeaders?: ProxyAuthHeader[];
}): Promise<{
  ok: boolean;
  reachable?: boolean;
  latencyMs?: number;
  resolvedUrl?: string;
  activeHeaderNames?: string[];
  unresolvedSecrets?: string[];
  message: string;
}> {
  const res = await apiFetch('/api/proxy/validate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return (await res.json()) as {
    ok: boolean;
    reachable?: boolean;
    latencyMs?: number;
    resolvedUrl?: string;
    activeHeaderNames?: string[];
    unresolvedSecrets?: string[];
    message: string;
  };
}

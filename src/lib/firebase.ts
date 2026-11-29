import { initializeApp } from 'firebase/app';
import { GoogleAuthProvider, getAuth } from 'firebase/auth';
import {
  disableNetwork,
  doc,
  enableNetwork,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

function createFirestoreInstance(): Firestore {
  try {
    return initializeFirestore(
      app,
      {
        experimentalForceLongPolling: true,
        experimentalLongPollingOptions: {
          timeoutSeconds: 5,
        },
      },
      firebaseConfig.firestoreDatabaseId,
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

export const db = createFirestoreInstance();
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo: Array<{
      providerId?: string | null;
      email?: string | null;
    }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let inFlightProbe: Promise<boolean> | null = null;
let firestoreNetworkAvailable = false;
let networkDisabledByGuard = false;
let onlineListenerRegistered = false;

function scheduleRetryOnOnline(): void {
  if (onlineListenerRegistered || typeof window === 'undefined') return;
  onlineListenerRegistered = true;
  window.addEventListener(
    'online',
    () => {
      onlineListenerRegistered = false;
      void testFirestoreConnection(true);
    },
    { once: true },
  );
}

async function probeFirestoreRestReachability(timeoutMs = 2500): Promise<boolean> {
  if (typeof fetch === 'undefined') return true;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const projectId = encodeURIComponent(firebaseConfig.projectId);
    const databaseId = encodeURIComponent(firebaseConfig.firestoreDatabaseId);
    const apiKey = encodeURIComponent(firebaseConfig.apiKey);
    const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents/test/connection?key=${apiKey}`;
    await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    // Any HTTP response (including 403 PERMISSION_DENIED) proves live HTTPS reachability.
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function silenceFirestoreNetwork(reason: string): Promise<void> {
  firestoreNetworkAvailable = false;
  if (!networkDisabledByGuard) {
    networkDisabledByGuard = true;
    try {
      await disableNetwork(db);
    } catch {
      // ignore
    }
  }
  console.warn(reason);
  scheduleRetryOnOnline();
}

export function isFirestoreNetworkAvailable(): boolean {
  return firestoreNetworkAvailable;
}

export async function testFirestoreConnection(force = false): Promise<boolean> {
  if (inFlightProbe) return inFlightProbe;
  if (!force && firestoreNetworkAvailable) return true;

  const run = (async (): Promise<boolean> => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      await silenceFirestoreNetwork(
        'Navegador sin conexión; Cloud Firestore permanecerá en modo local hasta recuperar la red.',
      );
      return false;
    }

    const restReachable = await probeFirestoreRestReachability(2500);
    if (!restReachable) {
      await silenceFirestoreNetwork(
        'Cloud Firestore no está accesible desde esta red; operando en modo local sin conexión.',
      );
      return false;
    }

    if (networkDisabledByGuard) {
      try {
        await enableNetwork(db);
        networkDisabledByGuard = false;
      } catch {
        // ignore
      }
    }

    // Race getDocFromServer against a <10s guard so Firestore's internal 10s OnlineStateTracker
    // timer is cancelled via disableNetwork(db) before it can emit a console.error.
    const WATCH_GUARD_MS = 6500;
    let guardTimer: ReturnType<typeof setTimeout> | null = null;
    let timedOut = false;

    const timeoutPromise = new Promise<'timeout'>((resolve) => {
      guardTimer = setTimeout(() => {
        timedOut = true;
        resolve('timeout');
      }, WATCH_GUARD_MS);
    });

    const sdkProbePromise = (async (): Promise<'ok' | 'offline'> => {
      try {
        await getDocFromServer(doc(db, 'test', 'connection'));
        return 'ok';
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        if (msg.includes('the client is offline')) {
          return 'offline';
        }
        // Permission denied on /test/connection proves live Watch connectivity to Firestore.
        return 'ok';
      }
    })();

    const outcome = await Promise.race([sdkProbePromise, timeoutPromise]);
    if (guardTimer !== null) {
      clearTimeout(guardTimer);
    }

    if (timedOut || outcome === 'timeout' || outcome === 'offline') {
      await silenceFirestoreNetwork(
        'Cloud Firestore no respondió al canal en tiempo real; operando en modo local sin conexión.',
      );
      return false;
    }

    firestoreNetworkAvailable = true;
    return true;
  })();

  inFlightProbe = run.finally(() => {
    if (inFlightProbe === run) {
      inFlightProbe = null;
    }
  });

  return inFlightProbe;
}

export async function ensureFirestoreNetworkReady(): Promise<boolean> {
  if (firestoreNetworkAvailable) return true;
  return testFirestoreConnection(true);
}

void testFirestoreConnection();

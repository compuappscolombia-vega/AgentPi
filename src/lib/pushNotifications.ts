import type { WorkspaceView } from '../types/pi';

export type PushNotificationKind =
  | 'deep_learning'
  | 'quantum_tunnel'
  | 'asset_bridge'
  | 'system';

export interface PiPushNotification {
  id: string;
  kind: PushNotificationKind;
  title: string;
  body: string;
  createdAt: number;
  read: boolean;
  targetView?: WorkspaceView;
}

const HISTORY_STORAGE_KEY = 'piagent_push_notifications_v1';
const PREF_STORAGE_KEY = 'piagent_push_browser_enabled_v1';
const MAX_STORED_NOTIFICATIONS = 30;
export const PUSH_NOTIFICATION_EVENT = 'pi:push-notification';

export function loadPushNotifications(): PiPushNotification[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is PiPushNotification =>
          Boolean(item) &&
          typeof item.id === 'string' &&
          typeof item.title === 'string' &&
          typeof item.body === 'string' &&
          typeof item.createdAt === 'number',
      )
      .slice(0, MAX_STORED_NOTIFICATIONS);
  } catch {
    return [];
  }
}

export function savePushNotifications(items: PiPushNotification[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      HISTORY_STORAGE_KEY,
      JSON.stringify(items.slice(0, MAX_STORED_NOTIFICATIONS)),
    );
  } catch {
    // ignore storage quota errors
  }
}

export function isBrowserPushEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const val = window.localStorage.getItem(PREF_STORAGE_KEY);
    if (val === '0') return false;
    return val === '1' || (typeof Notification !== 'undefined' && Notification.permission === 'granted');
  } catch {
    return false;
  }
}

export function setBrowserPushEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PREF_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // ignore
  }
}

export function getBrowserNotificationPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined') return 'unsupported';
  const win = window as unknown as { piDesktop?: { showNotification?: (t: string, b: string) => Promise<{ ok?: boolean }> } };
  if (typeof win.piDesktop?.showNotification === 'function') {
    setBrowserPushEnabled(true);
    return 'granted';
  }
  if (typeof Notification === 'undefined') {
    return 'unsupported';
  }
  try {
    const res = await Notification.requestPermission();
    if (res === 'granted') {
      setBrowserPushEnabled(true);
    }
    return res;
  } catch {
    return Notification.permission;
  }
}

async function triggerNativeBrowserPush(notif: PiPushNotification): Promise<void> {
  if (typeof window === 'undefined') return;

  // 1. Electron native OS notification bridge (no browser permission prompt stall)
  const win = window as unknown as { piDesktop?: { showNotification?: (t: string, b: string) => Promise<{ ok?: boolean }> } };
  if (typeof win.piDesktop?.showNotification === 'function') {
    try {
      const pref = window.localStorage.getItem(PREF_STORAGE_KEY);
      if (pref === '0') return;
      const res = await win.piDesktop.showNotification(notif.title, notif.body);
      if (res?.ok) return;
    } catch {
      // fall through to browser Notification API
    }
  }

  if (typeof Notification === 'undefined') return;
  if (!isBrowserPushEnabled() || Notification.permission !== 'granted') return;

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(notif.title, {
          body: notif.body,
          tag: `${notif.kind}-${notif.id}`,
          icon: '/favicon.ico',
        });
        return;
      }
    }
    new Notification(notif.title, {
      body: notif.body,
      tag: `${notif.kind}-${notif.id}`,
    });
  } catch {
    // Safe no-op in restricted iframe or headless browser contexts
  }
}

/**
 * Dispatches a real-time push notification to:
 * 1) Persistent notification center history (localStorage)
 * 2) Live in-app toast & bell badge via CustomEvent
 * 3) Native browser/OS push notification (if opted-in & permitted)
 */
export function emitPushNotification(input: {
  kind: PushNotificationKind;
  title: string;
  body: string;
  targetView?: WorkspaceView;
}): PiPushNotification {
  const notif: PiPushNotification = {
    id: `pn_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    kind: input.kind,
    title: input.title.trim().slice(0, 120),
    body: input.body.trim().slice(0, 280),
    createdAt: Date.now(),
    read: false,
    targetView: input.targetView,
  };

  if (typeof window !== 'undefined') {
    const current = loadPushNotifications();
    savePushNotifications([notif, ...current].slice(0, MAX_STORED_NOTIFICATIONS));
    window.dispatchEvent(new CustomEvent(PUSH_NOTIFICATION_EVENT, { detail: notif }));
    void triggerNativeBrowserPush(notif);
  }

  return notif;
}

import type { WorkspaceView } from '../types/pi';

export type PushNotificationKind =
  | 'deep_learning'
  | 'quantum_tunnel'
  | 'asset_bridge'
  | 'cli'
  | 'memory'
  | 'update'
  | 'system';

export type PushNotificationSeverity = 'info' | 'success' | 'warning' | 'error';

export interface PiPushNotification {
  id: string;
  kind: PushNotificationKind;
  severity?: PushNotificationSeverity;
  title: string;
  body: string;
  createdAt: number;
  read: boolean;
  targetView?: WorkspaceView;
  actionLabel?: string;
  eventKey?: string;
}

export const HISTORY_STORAGE_KEY = 'piagent_push_notifications_v1';
const PREF_STORAGE_KEY = 'piagent_push_browser_enabled_v1';
const SOUND_PREF_STORAGE_KEY = 'piagent_push_sound_enabled_v1';
const MAX_STORED_NOTIFICATIONS = 50;
const DEDUPE_WINDOW_MS = 10_000;

export const PUSH_NOTIFICATION_EVENT = 'pi:push-notification';
export const PUSH_NOTIFICATIONS_UPDATED_EVENT = 'pi:push-notifications-updated';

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

export function savePushNotifications(items: PiPushNotification[], broadcast = true): void {
  if (typeof window === 'undefined') return;
  const trimmed = items.slice(0, MAX_STORED_NOTIFICATIONS);
  try {
    window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage quota errors
  }
  if (broadcast) {
    window.dispatchEvent(
      new CustomEvent<PiPushNotification[]>(PUSH_NOTIFICATIONS_UPDATED_EVENT, {
        detail: trimmed,
      }),
    );
  }
}

export function markNotificationRead(id: string): PiPushNotification[] {
  const next = loadPushNotifications().map((item) =>
    item.id === id ? { ...item, read: true } : item,
  );
  savePushNotifications(next);
  return next;
}

export function markAllNotificationsRead(): PiPushNotification[] {
  const next = loadPushNotifications().map((item) => ({ ...item, read: true }));
  savePushNotifications(next);
  return next;
}

export function dismissNotification(id: string): PiPushNotification[] {
  const next = loadPushNotifications().filter((item) => item.id !== id);
  savePushNotifications(next);
  return next;
}

export function clearAllNotifications(): PiPushNotification[] {
  savePushNotifications([]);
  return [];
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

export function isPushSoundEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(SOUND_PREF_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setPushSoundEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SOUND_PREF_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // ignore
  }
}

function playSubtleNotificationTone(severity: PushNotificationSeverity = 'info'): void {
  if (typeof window === 'undefined' || !isPushSoundEnabled()) return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = severity === 'error' ? 'triangle' : 'sine';
    const baseFreq = severity === 'error' ? 320 : severity === 'warning' ? 440 : 620;
    osc.frequency.setValueAtTime(baseFreq, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.18, ctx.currentTime + 0.09);
    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.04, ctx.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.16);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.18);
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 260);
  } catch {
    // ignore blocked autoplay audio errors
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
    const iconPath = '/assets/pi-agent-logo-3d.png';
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(notif.title, {
          body: notif.body,
          tag: notif.eventKey || `${notif.kind}-${notif.id}`,
          icon: iconPath,
        });
        return;
      }
    }
    new Notification(notif.title, {
      body: notif.body,
      tag: notif.eventKey || `${notif.kind}-${notif.id}`,
      icon: iconPath,
    });
  } catch {
    // Safe no-op in restricted iframe or headless browser contexts
  }
}

/**
 * Dispatches a real-time push notification to:
 * 1) Persistent notification center history (localStorage + cross-tab sync)
 * 2) Live in-app toast & bell badge via CustomEvent
 * 3) Optional subtle Web Audio chime & native browser/OS push notification
 */
export function emitPushNotification(input: {
  kind: PushNotificationKind;
  severity?: PushNotificationSeverity;
  title: string;
  body: string;
  targetView?: WorkspaceView;
  actionLabel?: string;
  eventKey?: string;
}): PiPushNotification {
  const now = Date.now();
  const cleanTitle = input.title.trim().slice(0, 120);
  const cleanBody = input.body.trim().slice(0, 280);
  const severity: PushNotificationSeverity = input.severity || 'info';

  const notif: PiPushNotification = {
    id: `pn_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    kind: input.kind,
    severity,
    title: cleanTitle,
    body: cleanBody,
    createdAt: now,
    read: false,
    targetView: input.targetView,
    actionLabel: input.actionLabel?.trim().slice(0, 40),
    eventKey: input.eventKey?.trim().slice(0, 120),
  };

  if (typeof window !== 'undefined') {
    const current = loadPushNotifications();
    const dedupeIdx = notif.eventKey
      ? current.findIndex(
          (item) =>
            item.eventKey === notif.eventKey &&
            now - item.createdAt < DEDUPE_WINDOW_MS,
        )
      : -1;

    let nextList: PiPushNotification[];
    if (dedupeIdx >= 0) {
      const merged: PiPushNotification = {
        ...current[dedupeIdx],
        title: notif.title,
        body: notif.body,
        severity: notif.severity,
        createdAt: now,
        read: false,
      };
      nextList = [merged, ...current.filter((_, idx) => idx !== dedupeIdx)].slice(
        0,
        MAX_STORED_NOTIFICATIONS,
      );
      savePushNotifications(nextList);
      window.dispatchEvent(new CustomEvent(PUSH_NOTIFICATION_EVENT, { detail: merged }));
      return merged;
    }

    nextList = [notif, ...current].slice(0, MAX_STORED_NOTIFICATIONS);
    savePushNotifications(nextList);
    window.dispatchEvent(new CustomEvent(PUSH_NOTIFICATION_EVENT, { detail: notif }));
    playSubtleNotificationTone(severity);
    void triggerNativeBrowserPush(notif);
  }

  return notif;
}

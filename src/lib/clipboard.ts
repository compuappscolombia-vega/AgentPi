/**
 * Safe clipboard helper that works inside Electron, sandboxed iframes,
 * and standard browsers without throwing PermissionDenied errors.
 */
export async function copyTextSafe(text: string): Promise<boolean> {
  if (typeof text !== 'string') return false;

  // 1. Try Electron native clipboard bridge if exposed
  try {
    const win = typeof window !== 'undefined' ? (window as unknown as { piDesktop?: { copyText?: (val: string) => Promise<boolean> | boolean } }) : undefined;
    if (typeof win?.piDesktop?.copyText === 'function') {
      const result = await win.piDesktop.copyText(text);
      if (result) return true;
    }
  } catch {
    // Fall through to browser clipboard APIs
  }

  // 2. Try standard Async Clipboard API
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }

  // 3. Off-screen textarea + document.execCommand('copy') fallback (iframes / Electron)
  if (typeof document !== 'undefined' && document.body) {
    try {
      const previousActive = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.top = '-9999px';
      textarea.style.left = '-9999px';
      textarea.style.opacity = '0';
      textarea.style.pointerEvents = 'none';
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      textarea.setSelectionRange(0, textarea.value.length);
      const copied = document.execCommand('copy');
      document.body.removeChild(textarea);
      if (previousActive) {
        try {
          previousActive.focus({ preventScroll: true });
        } catch {
          // ignore focus restore failure
        }
      }
      if (copied) return true;
    } catch {
      return false;
    }
  }

  return false;
}

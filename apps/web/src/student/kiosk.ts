export type ExamSecurityMode =
  | 'windows_kiosk'
  | 'fullscreen_active'
  | 'fullscreen_required'
  | 'fullscreen_unavailable';

export function shouldUseWindowsKioskAgent(search: string): boolean {
  try {
    const params = new URLSearchParams(search);
    const session = params.get('egKioskSession');
    return Boolean(session && session.trim().length > 0);
  } catch {
    return false;
  }
}

export function resolveExamSecurityMode(options: {
  windowsAgentRequested: boolean;
  isFullscreen: boolean;
  fullscreenSupported: boolean;
}): ExamSecurityMode {
  if (options.windowsAgentRequested) return 'windows_kiosk';
  if (options.isFullscreen) return 'fullscreen_active';
  if (!options.fullscreenSupported) return 'fullscreen_unavailable';
  return 'fullscreen_required';
}

export function getRemainingSeconds(
  startedAt: string,
  durationMinutes: number,
  nowMs: number = Date.now()
): number {
  const startMs = new Date(startedAt).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(durationMinutes) || durationMinutes <= 0) {
    return 0;
  }
  const endMs = startMs + durationMinutes * 60_000;
  return Math.max(0, Math.ceil((endMs - nowMs) / 1000));
}

export function formatExamCountdown(secondsLeft: number): string {
  const safe = Math.max(0, Math.floor(secondsLeft));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function isFullscreenSupported(): boolean {
  if (typeof document === 'undefined') return false;
  const el = document.documentElement as HTMLElement & {
    webkitRequestFullscreen?: () => Promise<void> | void;
  };
  return Boolean(
    (typeof el.requestFullscreen === 'function' ||
      typeof el.webkitRequestFullscreen === 'function') &&
      document.fullscreenEnabled !== false
  );
}

export function isDocumentFullscreen(): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as Document & { webkitFullscreenElement?: Element | null };
  return Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
}

export function isEmbeddedFrame(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

type LockableKeyboard = {
  lock?: (keys?: string[]) => Promise<void>;
  unlock?: () => void;
};

async function lockEscapeKey(): Promise<void> {
  try {
    const kb = (navigator as Navigator & { keyboard?: LockableKeyboard }).keyboard;
    if (kb && typeof kb.lock === 'function') {
      await kb.lock(['Escape']);
    }
  } catch {
    // Keyboard Lock API requires HTTPS top-level fullscreen in Chromium.
  }
}

export function unlockKeyboardKeys(): void {
  try {
    const kb = (navigator as Navigator & { keyboard?: LockableKeyboard }).keyboard;
    if (kb && typeof kb.unlock === 'function') {
      kb.unlock();
    }
  } catch {
    // Ignore unsupported browsers.
  }
}

export async function enterExamFullscreen(): Promise<{
  entered: boolean;
  unsupported: boolean;
  error?: string;
}> {
  if (isDocumentFullscreen()) {
    await lockEscapeKey();
    return { entered: true, unsupported: false };
  }
  if (!isFullscreenSupported()) {
    return {
      entered: false,
      unsupported: true,
      error: isEmbeddedFrame()
        ? 'Fullscreen is blocked inside an embedded window.'
        : 'Fullscreen is not supported in this browser.'
    };
  }
  const el = document.documentElement as HTMLElement & {
    webkitRequestFullscreen?: () => Promise<void> | void;
  };
  try {
    if (typeof el.requestFullscreen === 'function') {
      try {
        await el.requestFullscreen({ navigationUI: 'hide' });
      } catch {
        await el.requestFullscreen();
      }
    } else if (typeof el.webkitRequestFullscreen === 'function') {
      await el.webkitRequestFullscreen();
    }
    const active = isDocumentFullscreen();
    if (active) await lockEscapeKey();
    return {
      entered: active,
      unsupported: false,
      ...(active ? {} : { error: 'Allow fullscreen to continue.' })
    };
  } catch (err) {
    return {
      entered: false,
      unsupported: isEmbeddedFrame(),
      error:
        err instanceof Error && err.message
          ? 'Allow fullscreen to continue.'
          : 'Allow fullscreen to continue.'
    };
  }
}

export async function exitExamFullscreen(): Promise<void> {
  unlockKeyboardKeys();
  if (typeof document === 'undefined') return;
  const doc = document as Document & {
    webkitFullscreenElement?: Element | null;
    webkitExitFullscreen?: () => Promise<void> | void;
  };
  try {
    if (doc.fullscreenElement && typeof doc.exitFullscreen === 'function') {
      await doc.exitFullscreen();
    } else if (doc.webkitFullscreenElement && typeof doc.webkitExitFullscreen === 'function') {
      await doc.webkitExitFullscreen();
    }
  } catch {
    // Browser may have already exited fullscreen.
  }
}

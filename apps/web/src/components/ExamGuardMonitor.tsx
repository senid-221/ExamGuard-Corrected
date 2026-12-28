import { useCallback, useEffect, useRef, useState } from 'react';
import { Maximize2, ShieldCheck, Timer, AlertTriangle } from 'lucide-react';
import {
  enterExamFullscreen,
  exitExamFullscreen,
  formatExamCountdown,
  getRemainingSeconds,
  isDocumentFullscreen,
  isFullscreenSupported,
  unlockKeyboardKeys
} from '../student/kiosk';

type ViolationEvent =
  | 'tab_hidden'
  | 'window_blur'
  | 'fullscreen_exit'
  | 'new_tab_shortcut'
  | 'navigation_attempt'
  | 'reload_attempt'
  | 'print_attempt'
  | 'page_exit_attempt';

type Props = {
  attemptId: string;
  accessToken: string;
  startedAt: string;
  durationMinutes: number;
  apiBaseUrl?: string;
  windowsKioskActive?: boolean;
  onFullscreenState?: (active: boolean) => void;
  onFinished: (status: 'submitted' | 'auto_submitted' | 'voided') => void;
};

const INCIDENT_DEBOUNCE_MS = 2_000;

export function ExamGuardMonitor({
  attemptId,
  accessToken,
  startedAt,
  durationMinutes,
  apiBaseUrl = '',
  windowsKioskActive = false,
  onFullscreenState,
  onFinished
}: Props) {
  const [secondsLeft, setSecondsLeft] = useState(() =>
    getRemainingSeconds(startedAt, durationMinutes)
  );
  const [warning, setWarning] = useState('');
  const [violations, setViolations] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(() => isDocumentFullscreen());
  const [connectionError, setConnectionError] = useState('');

  const busy = useRef(false);
  const ended = useRef(false);
  const lastIncidentAt = useRef(0);
  // Seed from current DOM fullscreen state so exiting right after preflight is caught.
  const wasFullscreen = useRef(isDocumentFullscreen());

  const api = apiBaseUrl.replace(/\/$/, '');

  useEffect(() => {
    const active = isDocumentFullscreen();
    wasFullscreen.current = active;
    setIsFullscreen(active);
    onFullscreenState?.(active);
  }, [onFullscreenState]);

  useEffect(() => {
    return () => {
      unlockKeyboardKeys();
    };
  }, []);

  const finish = useCallback(async () => {
    if (busy.current || ended.current) return;
    busy.current = true;
    try {
      const response = await fetch(
        `${api}/api/exam-security/attempts/${attemptId}/submit`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json'
          }
        }
      );
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.message || 'Could not submit exam.');
      }
      ended.current = true;
      await exitExamFullscreen();
      onFinished(data.status);
    } catch (error) {
      setConnectionError(
        error instanceof Error ? error.message : 'Submission connection error.'
      );
    } finally {
      busy.current = false;
    }
  }, [api, attemptId, accessToken, onFinished]);

  const reportViolation = useCallback(
    async (event: ViolationEvent) => {
      const now = Date.now();
      if (busy.current || ended.current || now - lastIncidentAt.current < INCIDENT_DEBOUNCE_MS) {
        return;
      }
      lastIncidentAt.current = now;
      busy.current = true;
      try {
        const response = await fetch(
          `${api}/api/exam-security/attempts/${attemptId}/violations`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({ event }),
            keepalive: true
          }
        );
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(data.message || 'Could not record event.');
        }
        setConnectionError('');
        setViolations(data.violations ?? 0);
        if (data.warning) {
          setWarning(data.message || 'Stay on the exam screen.');
        }
        if (data.finished) {
          ended.current = true;
          await exitExamFullscreen();
          onFinished(data.status);
        }
      } catch (error) {
        setConnectionError(
          error instanceof Error ? error.message : 'Connection interrupted.'
        );
      } finally {
        busy.current = false;
      }
    },
    [api, attemptId, accessToken, onFinished]
  );

  const handleEnterFullscreen = useCallback(async () => {
    const result = await enterExamFullscreen();
    if (result.entered) {
      wasFullscreen.current = true;
      setIsFullscreen(true);
      onFullscreenState?.(true);
      setWarning('');
    } else if (result.error) {
      setWarning(result.error);
    }
  }, [onFullscreenState]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const remaining = getRemainingSeconds(startedAt, durationMinutes);
      setSecondsLeft(remaining);
      if (remaining <= 0) void finish();
    }, 1000);
    return () => window.clearInterval(timer);
  }, [startedAt, durationMinutes, finish]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') void reportViolation('tab_hidden');
    };
    const onKeyDown = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      const modifier = event.ctrlKey || event.metaKey;
      if (modifier && key === 't') {
        event.preventDefault();
        void reportViolation('new_tab_shortcut');
      } else if (modifier && (key === 'w' || key === 'n' || key === 'l')) {
        event.preventDefault();
        void reportViolation('navigation_attempt');
      } else if ((modifier && key === 'r') || key === 'f5') {
        event.preventDefault();
        void reportViolation('reload_attempt');
      } else if (modifier && key === 'p') {
        event.preventDefault();
        void reportViolation('print_attempt');
      } else if (event.altKey && (key === 'arrowleft' || key === 'arrowright')) {
        event.preventDefault();
        void reportViolation('navigation_attempt');
      }
    };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (ended.current) return;
      void reportViolation('page_exit_attempt');
      event.preventDefault();
      event.returnValue = '';
    };
    const onPageHide = () => {
      if (ended.current) return;
      void reportViolation('page_exit_attempt');
    };
    const onDocumentClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const link = target?.closest('a');
      if (
        link &&
        (link.target === '_blank' ||
          (link.href &&
            new URL(link.href, window.location.href).origin !== window.location.origin))
      ) {
        event.preventDefault();
        void reportViolation('navigation_attempt');
      }
    };
    const onBlur = () => {
      if (document.visibilityState === 'visible') void reportViolation('window_blur');
    };
    const onFullscreen = () => {
      const active = isDocumentFullscreen();
      setIsFullscreen(active);
      onFullscreenState?.(active);
      if (active) {
        wasFullscreen.current = true;
        setWarning('');
      } else if (wasFullscreen.current && !ended.current && !windowsKioskActive) {
        wasFullscreen.current = false;
        setWarning('Fullscreen exited. Re-enter fullscreen to continue.');
        void reportViolation('fullscreen_exit');
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('fullscreenchange', onFullscreen);
    document.addEventListener('webkitfullscreenchange', onFullscreen);
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('click', onDocumentClick, true);
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('fullscreenchange', onFullscreen);
      document.removeEventListener('webkitfullscreenchange', onFullscreen);
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('click', onDocumentClick, true);
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('blur', onBlur);
    };
  }, [onFullscreenState, reportViolation, windowsKioskActive]);

  const urgent = secondsLeft <= 300;

  return (
    <section className={`eg-monitor-bar${urgent ? ' urgent' : ''}`} role="status" aria-live="polite">
      <div className="eg-monitor-row">
        <span className="eg-monitor-timer">
          <Timer size={16} aria-hidden="true" />
          <strong>{formatExamCountdown(secondsLeft)}</strong>
        </span>
        <span className="eg-monitor-status">
          <ShieldCheck size={15} aria-hidden="true" />
          <span>{windowsKioskActive ? 'Kiosk' : isFullscreen ? 'Fullscreen' : 'Unlocked'}</span>
        </span>
        <span className="eg-monitor-incidents">
          Incidents: <strong>{violations}/2</strong>
        </span>
        {!windowsKioskActive && !isFullscreen && isFullscreenSupported() && (
          <button
            type="button"
            className="eg-monitor-fs-btn"
            onClick={() => void handleEnterFullscreen()}
          >
            <Maximize2 size={14} aria-hidden="true" />
            Enter fullscreen
          </button>
        )}
      </div>
      {warning && (
        <p className="eg-monitor-alert">
          <AlertTriangle size={14} aria-hidden="true" />
          <span>{warning}</span>
        </p>
      )}
      {connectionError && <p className="eg-monitor-alert error">{connectionError}</p>}
    </section>
  );
}

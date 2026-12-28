import { useCallback, useEffect, useRef, useState } from 'react';
import { SectionLoader } from './AppLoadingScreen';
import {
  ArrowLeft,
  BookOpenCheck,
  Clock3,
  LogOut,
  Maximize2,
  RefreshCw,
  ShieldCheck
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { GentelellaStatGrid } from './GentelellaStatGrid';
import { ExamGuardMonitor } from './ExamGuardMonitor';
import { KioskExamActivation } from './KioskExamActivation';
import { LocalProctorMonitor } from './LocalProctorMonitor';
import { useTeacherFeedback } from './teacher/TeacherFeedbackContext';
import {
  enterExamFullscreen,
  exitExamFullscreen,
  isDocumentFullscreen,
  isFullscreenSupported,
  shouldUseWindowsKioskAgent
} from '../student/kiosk';

type Exam = {
  id: string;
  title: string;
  instructions: string | null;
  duration_minutes: number;
  attempt_id: string | null;
  attempt_status: string | null;
  started_at: string | null;
  starts_at?: string | null;
  ends_at?: string | null;
  can_start?: boolean;
};
type Question = {
  id: string;
  question_type: string;
  prompt: string;
  options: unknown;
  points: number;
  position: number;
  answer?: unknown;
};
type Attempt = { id: string; started_at: string; status: string };
type HistoryItem = {
  attempt_id: string;
  exam_id: string;
  title: string;
  subject_name: string | null;
  status: string;
  started_at: string;
  submitted_at: string | null;
  score: number | string | null;
  total_points: number | string;
  percentage: number | string | null;
  ended_reason: string | null;
};
type Props = {
  accessToken: string;
  fullName: string;
  pathname: string;
  onNavigate: (path: string) => void;
  onLogout: () => void;
};

const API = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

export function StudentExamWorkspace({
  accessToken,
  fullName,
  pathname,
  onNavigate,
  onLogout
}: Props) {
  const { confirm, notify } = useTeacherFeedback();
  const [exams, setExams] = useState<Exam[]>([]);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [active, setActive] = useState<{
    exam: Exam;
    attempt: Attempt;
    questions: Question[];
  } | null>(null);
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [finished, setFinished] = useState('');
  const [teacherWarning, setTeacherWarning] = useState('');
  const seenTeacherActions = useRef<Set<string>>(new Set());

  const windowsKioskRequested = shouldUseWindowsKioskAgent(window.location.search);
  const [identityApproved, setIdentityApproved] = useState(!windowsKioskRequested);
  const [cameraHealthy, setCameraHealthy] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(() => isDocumentFullscreen());
  const [fsError, setFsError] = useState('');
  const [routeOpeningId, setRouteOpeningId] = useState('');
  const [securePreflightPassed, setSecurePreflightPassed] = useState(windowsKioskRequested);
  const [kioskSessionVerified, setKioskSessionVerified] = useState(!windowsKioskRequested);

  const handleCameraState = useCallback((ready: boolean) => setCameraHealthy(ready), []);
  const handleFullscreenState = useCallback((activeFs: boolean) => {
    setIsFullscreen(activeFs);
    if (activeFs) setFsError('');
  }, []);

  const request = useCallback(
    async (path: string, method = 'GET', body?: unknown) => {
      const response = await fetch(`${API}/api${path}`, {
        method,
        cache: 'no-store',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.message || data.error || 'Request failed.');
      }
      return data;
    },
    [accessToken]
  );

  const loadExams = useCallback(async (showLoading = true) => {
    if (showLoading) setLoading(true);
    setError('');
    try {
      const [availableData, historyData] = await Promise.all([
        request('/exams/available'),
        request('/exams/history')
      ]);
      setExams(availableData.exams || []);
      setHistory(historyData.history || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load exams.');
    } finally {
      if (showLoading) setLoading(false);
    }
  }, [request]);

  useEffect(() => {
    void loadExams();
  }, [loadExams]);

  useEffect(() => {
    if (active || /^\\/student\\/exams\\/[^/]+\\/(instructions|take)$/.test(pathname)) return;
    const refresh = () => {
      if (document.visibilityState === 'visible') void loadExams(false);
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    const timer = window.setInterval(refresh, 30_000);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      window.clearInterval(timer);
    };
  }, [active, pathname, loadExams]);

  const handleTeacherWarning = useCallback(
    (note: string) => setTeacherWarning(note),
    []
  );

  const handleTeacherEnded = useCallback(
    (status: string) => {
      void exitExamFullscreen();
      const message =
        status === 'voided'
          ? 'Exam ended by teacher.'
          : 'Exam ended.';
      setFinished(message);
      notify(message, status === 'voided' ? 'warning' : 'info');
      setActive(null);
      onNavigate('/student/dashboard');
      void loadExams();
    },
    [loadExams, notify, onNavigate]
  );

  // Keep local fullscreen state synced even before ExamGuardMonitor mounts.
  useEffect(() => {
    const sync = () => setIsFullscreen(isDocumentFullscreen());
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('webkitfullscreenchange', sync);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      document.removeEventListener('webkitfullscreenchange', sync);
    };
  }, []);

  useEffect(() => {
    if (!active) return;
    let stopped = false;
    const pollTeacherActions = async () => {
      try {
        const response = await fetch(
          `${API}/api/ai/proctoring/attempts/${active.attempt.id}/student-actions`,
          { headers: { Authorization: `Bearer ${accessToken}` } }
        );
        if (!response.ok) return;
        const data = await response.json();
        if (stopped) return;
        if (data.status !== 'in_progress') {
          handleTeacherEnded(data.status);
          return;
        }
        for (const action of data.actions || []) {
          if (
            action.action_type === 'warning' &&
            !seenTeacherActions.current.has(action.id)
          ) {
            seenTeacherActions.current.add(action.id);
            handleTeacherWarning(action.note || 'Follow the exam rules.');
          }
        }
      } catch {
        // Retry on next poll without unlocking.
      }
    };
    void pollTeacherActions();
    const timer = window.setInterval(() => void pollTeacherActions(), 4000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [active?.attempt.id, accessToken, handleTeacherEnded, handleTeacherWarning]);

  const routeMatch = pathname.match(/^\/student\/exams\/([^/]+)\/(instructions|take)$/);
  const routeExamId = routeMatch?.[1];
  const routeStep = routeMatch?.[2];

  // Verify Windows Kiosk Agent ONLY when launched with ?egKioskSession=...
  useEffect(() => {
    const sessionId = new URLSearchParams(window.location.search).get('egKioskSession');
    if (!sessionId || !sessionId.trim()) {
      setKioskSessionVerified(true);
      return;
    }
    let cancelled = false;
    fetch('http://127.0.0.1:17831/status', { mode: 'cors', cache: 'no-store' })
      .then((response) => {
        if (!response.ok) throw new Error('Windows Kiosk Agent unavailable.');
        return response.json();
      })
      .then((data) => {
        if (cancelled) return;
        if (data.activeSessionId !== sessionId) {
          throw new Error('Window is not attached to the active kiosk session.');
        }
        setKioskSessionVerified(true);
        setSecurePreflightPassed(true);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : 'Kiosk verification failed.'
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const openAttempt = useCallback(
    async (exam: Exam) => {
      setBusy(true);
      setError('');
      setFinished('');
      setTeacherWarning('');
      seenTeacherActions.current.clear();
      setIdentityApproved(!windowsKioskRequested);
      try {
        const data =
          exam.attempt_id && exam.attempt_status === 'in_progress'
            ? await request(`/exams/attempts/${exam.attempt_id}`)
            : await request(`/exams/${exam.id}/start`, 'POST', {});
        const nextExam: Exam = data.exam || exam;
        setActive({ exam: nextExam, attempt: data.attempt, questions: data.questions });
        onNavigate('/student/exams/' + exam.id + '/take');
        const initial: Record<string, unknown> = {};
        for (const q of data.questions as Question[]) {
          if (q.answer !== null && q.answer !== undefined) initial[q.id] = q.answer;
        }
        setAnswers(initial);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not start exam.');
      } finally {
        setBusy(false);
      }
    },
    [onNavigate, request, windowsKioskRequested]
  );

  useEffect(() => {
    if (
      routeStep !== 'take' ||
      !routeExamId ||
      loading ||
      active ||
      busy ||
      routeOpeningId === routeExamId
    ) {
      return;
    }
    if (windowsKioskRequested && !kioskSessionVerified) return;
    if (!securePreflightPassed) return;
    const exam = exams.find((item) => item.id === routeExamId);
    if (exam) {
      setRouteOpeningId(routeExamId);
      void openAttempt(exam);
    }
  }, [
    routeStep,
    routeExamId,
    loading,
    active,
    busy,
    exams,
    routeOpeningId,
    securePreflightPassed,
    kioskSessionVerified,
    windowsKioskRequested,
    openAttempt
  ]);

  // Debounced autosave
  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => {
      void (async () => {
        for (const [questionId, answer] of Object.entries(answers)) {
          try {
            await request(
              `/exams/attempts/${active.attempt.id}/answers/${questionId}`,
              'PUT',
              { answer }
            );
          } catch (e) {
            setError(e instanceof Error ? e.message : 'Answer not saved.');
          }
        }
      })();
    }, 650);
    return () => window.clearTimeout(timer);
  }, [answers, active?.attempt.id, request]);

  async function prepareSecureExam(exam: Exam) {
    setBusy(true);
    setError('');
    setFsError('');
    try {
      // Request fullscreen directly inside the user click gesture so browsers allow it.
      const fsResult = await enterExamFullscreen();
      if (fsResult.entered) {
        setIsFullscreen(true);
      } else if (fsResult.error) {
        setFsError(fsResult.error);
      }

      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Camera access is not supported in this browser.');
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }
      });
      stream.getTracks().forEach((track) => track.stop());

      // Keep proceeding to /take even if the permission prompt exited fullscreen;
      // the blocking Fullscreen Gate overlay immediately lets the student re-enter with 1 click.
      setIsFullscreen(isDocumentFullscreen());
      setSecurePreflightPassed(true);
      setRouteOpeningId(exam.id);
      await openAttempt(exam);
    } catch (e) {
      await exitExamFullscreen();
      setIsFullscreen(false);
      setError(e instanceof Error ? e.message : 'Device check failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleGateEnterFullscreen() {
    setFsError('');
    const result = await enterExamFullscreen();
    if (result.entered) {
      setIsFullscreen(true);
    } else {
      setFsError(result.error || 'Allow fullscreen to continue.');
    }
  }

  function saveAnswer(questionId: string, answer: unknown) {
    setAnswers((current) => ({ ...current, [questionId]: answer }));
  }

  async function submit() {
    if (!active || busy) return;
    const ok = await confirm({
      title: 'Do you want to submit this exam?',
      message: 'You cannot change your answers after submitting.',
      confirmLabel: 'Submit exam',
      cancelLabel: 'Cancel',
      tone: 'primary'
    });
    if (!ok) return;

    setBusy(true);
    setError('');
    try {
      for (const [questionId, answer] of Object.entries(answers)) {
        await request(
          `/exams/attempts/${active.attempt.id}/answers/${questionId}`,
          'PUT',
          { answer }
        );
      }
      const data = await request(
        `/exam-security/attempts/${active.attempt.id}/submit`,
        'POST',
        {}
      );
      await exitExamFullscreen();
      setIsFullscreen(false);
      const message =
        data.status === 'auto_submitted'
          ? 'Time expired. Exam submitted.'
          : 'Exam submitted.';
      setFinished(message);
      notify(message, 'success');
      setActive(null);
      onNavigate('/student/dashboard');
      await loadExams();
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Submission failed.';
      setError(msg);
      notify(msg, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleLogoutClick() {
    const ok = await confirm({
      title: 'Do you want to sign out?',
      confirmLabel: 'Sign out',
      cancelLabel: 'Cancel',
      tone: 'danger'
    });
    if (ok) {
      await exitExamFullscreen();
      onLogout();
    }
  }

  useEffect(() => {
    if (!active || !identityApproved) return;
    const stopContextMenu = (event: MouseEvent) => event.preventDefault();
    const stopClipboard = (event: ClipboardEvent) => event.preventDefault();
    const stopShortcuts = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && ['c', 'x', 'v', 'p', 's', 'u'].includes(key)) {
        event.preventDefault();
      }
    };
    document.addEventListener('contextmenu', stopContextMenu);
    document.addEventListener('copy', stopClipboard);
    document.addEventListener('cut', stopClipboard);
    document.addEventListener('paste', stopClipboard);
    document.addEventListener('keydown', stopShortcuts);
    return () => {
      document.removeEventListener('contextmenu', stopContextMenu);
      document.removeEventListener('copy', stopClipboard);
      document.removeEventListener('cut', stopClipboard);
      document.removeEventListener('paste', stopClipboard);
      document.removeEventListener('keydown', stopShortcuts);
    };
  }, [active, identityApproved]);

  const fullscreenSupported = isFullscreenSupported();
  const mustShowFullscreenGate =
    Boolean(active) &&
    identityApproved &&
    !windowsKioskRequested &&
    fullscreenSupported &&
    !isFullscreen;

  if (active) {
    return (
      <div className="student-exam-shell">
        {windowsKioskRequested && (
          <KioskExamActivation
            accessToken={accessToken}
            attemptId={active.attempt.id}
            onActivated={(data) => {
              const initial: Record<string, unknown> = {};
              for (const q of data.questions as Question[]) {
                if (q.answer !== null && q.answer !== undefined) initial[q.id] = q.answer;
              }
              setAnswers(initial);
              setActive((current) =>
                current ? { ...current, attempt: data.attempt, questions: data.questions } : current
              );
              setIdentityApproved(true);
            }}
          />
        )}

        {identityApproved && (
          <ExamGuardMonitor
            attemptId={active.attempt.id}
            accessToken={accessToken}
            startedAt={active.attempt.started_at}
            durationMinutes={active.exam.duration_minutes}
            apiBaseUrl={API}
            windowsKioskActive={windowsKioskRequested}
            onFullscreenState={handleFullscreenState}
            onFinished={(status) => {
              void exitExamFullscreen();
              setIsFullscreen(false);
              const msg =
                status === 'voided'
                  ? 'Exam ended after repeated violations.'
                  : 'Exam submitted.';
              setFinished(msg);
              notify(msg, status === 'voided' ? 'warning' : 'success');
              setActive(null);
              onNavigate('/student/dashboard');
              void loadExams();
            }}
          />
        )}

        {identityApproved && (
          <LocalProctorMonitor
            attemptId={active.attempt.id}
            accessToken={accessToken}
            onCameraState={handleCameraState}
          />
        )}

        {mustShowFullscreenGate && (
          <div className="eg-fs-gate" role="dialog" aria-modal="true" aria-labelledby="eg-fs-title">
            <div className="eg-fs-gate-card">
              <div className="eg-fs-gate-icon">
                <Maximize2 size={24} />
              </div>
              <h2 id="eg-fs-title">Fullscreen required</h2>
              <p>{fsError || 'Enter fullscreen to view and answer questions.'}</p>
              <button
                type="button"
                className="eg-fs-gate-btn"
                onClick={() => void handleGateEnterFullscreen()}
              >
                <Maximize2 size={16} />
                Enter fullscreen
              </button>
            </div>
          </div>
        )}

        <main className="student-exam-content">
          <div className="student-exam-heading">
            <h1>{active.exam.title}</h1>
            <button
              className="primary"
              onClick={() => void submit()}
              disabled={busy || !identityApproved || !cameraHealthy}
            >
              Submit exam
            </button>
          </div>
          {error && <div className="error">{error}</div>}
          {teacherWarning && (
            <div className="notice" role="alert">
              <b>Teacher warning</b>
              <p>{teacherWarning}</p>
            </div>
          )}
          {!identityApproved ? (
            <div className="notice">Starting kiosk session…</div>
          ) : !cameraHealthy ? (
            <div className="notice">Reconnect your camera to continue.</div>
          ) : (
            <>
              {active.questions.map((q, index) => (
                <section className="student-question card" key={q.id}>
                  <div className="student-question-meta">
                    <b>Question {index + 1}</b>
                    <span>{q.points} pts</span>
                  </div>
                  <h2>{q.prompt}</h2>
                  {Array.isArray(q.options) && q.options.length > 0 ? (
                    <div className="student-options">
                      {q.options.map((option: any, i) => {
                        const value =
                          typeof option === 'string'
                            ? option
                            : String(option.value ?? option.id ?? option.label ?? i);
                        const label =
                          typeof option === 'string'
                            ? option
                            : String(option.label ?? option.text ?? value);
                        return (
                          <label key={value}>
                            <input
                              type={
                                q.question_type === 'multiple_choice' ? 'checkbox' : 'radio'
                              }
                              name={q.id}
                              checked={
                                q.question_type === 'multiple_choice'
                                  ? Array.isArray(answers[q.id]) &&
                                    (answers[q.id] as unknown[]).includes(value)
                                  : answers[q.id] === value
                              }
                              onChange={(e) => {
                                if (q.question_type === 'multiple_choice') {
                                  const prev = Array.isArray(answers[q.id])
                                    ? (answers[q.id] as string[])
                                    : [];
                                  saveAnswer(
                                    q.id,
                                    e.target.checked
                                      ? [...prev, value]
                                      : prev.filter((x) => x !== value)
                                  );
                                } else {
                                  saveAnswer(q.id, value);
                                }
                              }}
                            />
                            <span>{label}</span>
                          </label>
                        );
                      })}
                    </div>
                  ) : (
                    <textarea
                      value={String(answers[q.id] ?? '')}
                      onChange={(e) => saveAnswer(q.id, e.target.value)}
                      placeholder="Write your answer…"
                      rows={4}
                    />
                  )}
                </section>
              ))}
              <button
                className="primary full"
                onClick={() => void submit()}
                disabled={busy || !identityApproved || !cameraHealthy}
              >
                Submit exam
              </button>
            </>
          )}
        </main>
      </div>
    );
  }

  const selectedExam = routeExamId ? exams.find((exam) => exam.id === routeExamId) : undefined;
  const showInstructions = routeStep === 'instructions';
  const availableCount = exams.filter(
    (exam) => !exam.attempt_status && exam.can_start !== false
  ).length;
  const scheduledCount = exams.filter(
    (exam) => !exam.attempt_status && exam.can_start === false
  ).length;
  const inProgressCount = exams.filter(
    (exam) => exam.attempt_status === 'in_progress'
  ).length;
  const completedCount = history.filter((item) =>
    ['submitted', 'auto_submitted', 'voided'].includes(item.status)
  ).length;

  const studentSummary = [
    { label: 'Available', value: availableCount, icon: <BookOpenCheck size={18} /> },
    { label: 'Scheduled', value: scheduledCount, icon: <Clock3 size={18} /> },
    { label: 'In progress', value: inProgressCount, icon: <ShieldCheck size={18} /> },
    { label: 'Completed', value: completedCount, icon: <BookOpenCheck size={18} /> }
  ];

  return (
    <div className="student-workspace eg-gentelella-dashboard">
      <header className="student-workspace-header">
        <BrandLogo size="sm" />
        <nav className="student-route-nav" aria-label="Student navigation">
          <button
            className={pathname === '/student/dashboard' && !showHistory ? 'active' : ''}
            onClick={() => {
              setShowHistory(false);
              onNavigate('/student/dashboard');
            }}
          >
            Dashboard
          </button>
          <button
            className={pathname === '/student/exams' || showInstructions ? 'active' : ''}
            onClick={() => {
              setShowHistory(false);
              onNavigate('/student/exams');
            }}
          >
            My Exams
          </button>
          <button
            className={showHistory ? 'active' : ''}
            onClick={() => {
              setShowHistory(true);
              onNavigate('/student/dashboard');
            }}
          >
            History
          </button>
        </nav>
        <div className="student-user">
          <span>{fullName}</span>
          <button className="logout" onClick={() => void handleLogoutClick()}>
            <LogOut size={15} /> Sign out
          </button>
        </div>
      </header>

      <main className="student-workspace-content">
        {showHistory ? (
          <>
            <h1>History</h1>
            {loading ? (
              <SectionLoader label="Loading history…" />
            ) : history.length === 0 ? (
              <div className="student-empty">
                <BookOpenCheck size={26} />
                <b>No exam history</b>
              </div>
            ) : (
              <div className="student-exam-list">
                {history.map((item) => {
                  const score = item.score === null ? null : Number(item.score);
                  const total = Number(item.total_points || 0);
                  const percentage =
                    item.percentage === null ? null : Number(item.percentage);
                  return (
                    <article className="student-exam-card" key={item.attempt_id}>
                      <div>
                        <div className="student-exam-card-head">
                          <div className="student-exam-card-icon">
                            <BookOpenCheck size={18} />
                          </div>
                          <div className="student-exam-card-body">
                            <h2>{item.title}</h2>
                          </div>
                        </div>
                        <div className="student-exam-card-meta">
                          {item.subject_name && <span>{item.subject_name}</span>}
                          <span>{item.status.replace(/_/g, ' ')}</span>
                          <span>{new Date(item.started_at).toLocaleDateString()}</span>
                        </div>
                        <div className="student-exam-card-score">
                          {score === null
                            ? 'Pending marks'
                            : `${score} / ${total}${
                                percentage === null ? '' : ` (${percentage.toFixed(1)}%)`
                              }`}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </>
        ) : showInstructions ? (
          <>
            <h1>{selectedExam?.title || 'Instructions'}</h1>
            {error && <div className="error">{error}</div>}
            {loading ? (
              <SectionLoader label="Loading exam details…" />
            ) : selectedExam ? (
              <section className="student-instructions-card">
                <div className="student-instructions-row">
                  <Clock3 size={20} />
                  <div>
                    <b>Duration</b>
                    <span>{selectedExam.duration_minutes} minutes</span>
                  </div>
                </div>
                <div className="student-instructions-copy">
                  <h3>Instructions</h3>
                  <p>
                    {selectedExam.instructions ||
                      'Read each question carefully and submit before the timer ends.'}
                  </p>
                </div>
                <div className="student-instructions-actions">
                  <button
                    className="primary"
                    onClick={() => void prepareSecureExam(selectedExam)}
                    disabled={
                      busy ||
                      selectedExam.can_start === false ||
                      Boolean(
                        selectedExam.attempt_status &&
                          selectedExam.attempt_status !== 'in_progress'
                      )
                    }
                  >
                    <Maximize2 size={16} />
                    {busy
                      ? 'Starting…'
                      : selectedExam.attempt_status === 'in_progress'
                      ? 'Resume in Fullscreen'
                      : selectedExam.attempt_status
                      ? 'Completed'
                      : selectedExam.can_start === false
                      ? 'Scheduled'
                      : 'Start in Fullscreen'}
                  </button>
                  <button
                    type="button"
                    className="eg-btn-ghost"
                    onClick={() => onNavigate('/student/exams')}
                  >
                    <ArrowLeft size={15} /> Back
                  </button>
                </div>
              </section>
            ) : (
              <div className="student-empty">
                <b>Exam unavailable</b>
              </div>
            )}
          </>
        ) : (
          <>
            <h1>{pathname === '/student/exams' ? 'My Exams' : 'Dashboard'}</h1>
            <GentelellaStatGrid items={studentSummary} loading={loading} />
            {error && <div className="error">{error}</div>}
            {finished && <div className="notice">{finished}</div>}
            <div className="student-exam-refresh">
              <button type="button" className="secondary" onClick={() => void loadExams(false)} disabled={loading}>
                <RefreshCw size={15} /> Refresh exams
              </button>
            </div>
            {loading ? (
              <SectionLoader label="Loading exams…" />
            ) : exams.length === 0 ? (
              <div className="student-empty">
                <BookOpenCheck size={26} />
                <b>No exams available</b>
              </div>
            ) : (
              <div className="student-exam-list">
                {exams.map((exam) => (
                  <article className="student-exam-card" key={exam.id}>
                    <div>
                      <div className="student-exam-card-head">
                        <div className="student-exam-card-icon">
                          <BookOpenCheck size={18} />
                        </div>
                        <div className="student-exam-card-body">
                          <h2>{exam.title}</h2>
                        </div>
                      </div>
                      <div className="student-exam-card-meta">
                        <span>
                          <Clock3 size={14} /> {exam.duration_minutes} min
                        </span>
                        {exam.can_start === false && exam.starts_at && (
                          <span>{new Date(exam.starts_at).toLocaleString()}</span>
                        )}
                      </div>
                    </div>
                    <button
                      className="primary"
                      onClick={() =>
                        onNavigate('/student/exams/' + exam.id + '/instructions')
                      }
                      disabled={
                        busy ||
                        exam.can_start === false ||
                        Boolean(
                          exam.attempt_status && exam.attempt_status !== 'in_progress'
                        )
                      }
                    >
                      {exam.attempt_status === 'in_progress'
                        ? 'Resume'
                        : exam.attempt_status
                        ? 'Completed'
                        : exam.can_start === false
                        ? 'Scheduled'
                        : 'Open'}
                    </button>
                  </article>
                ))}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}

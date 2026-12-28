import { FormEvent, useEffect, useRef, useState } from 'react';
import { AppLoadingScreen } from './components/AppLoadingScreen';
import { StudentExamWorkspace } from './components/StudentExamWorkspace';
import { BrandLogo } from './components/BrandLogo';
import { IdentityReviewPanel } from './components/IdentityReviewPanel';
import { MarksExportPanel } from './components/MarksExportPanel';
import { AIAutoMarkingPanel } from './components/AIAutoMarkingPanel';
import { ProctorSignalsPanel } from './components/ProctorSignalsPanel';
import { TeacherLiveExamCenter } from './components/TeacherLiveExamCenter';
import { TeacherDashboardHome } from './components/TeacherDashboardHome';
import { TeacherClassesWorkspace } from './components/TeacherClassesWorkspace';
import { ShieldCheck, Users, LogOut, Plus, Copy, GraduationCap, KeyRound, UserRound, Menu, X, BookOpenCheck, ScanFace, BrainCircuit, ShieldAlert, FileSpreadsheet, ClipboardList, ChevronDown } from 'lucide-react';
import { Button } from './components/ui/button';
import { Input } from './components/ui/input';
import { InstitutionRegistrationPage, PlatformAdminDashboard, InstitutionAdminDashboard, StaffManagementPage } from './components/AdminWorkspaces';
import { ITTeacherManagement } from './components/ITTeacherManagement';
import { TeacherBookLibrary } from './components/TeacherBookLibrary';
import { TeacherExamBuilder } from './components/TeacherExamBuilder';
import { TeacherWorkspace } from './components/teacher/TeacherWorkspace';
import { TeacherFeedbackProvider } from './components/teacher/TeacherFeedbackContext';
import { PublicHomePage, PortalLoginPage } from './components/PublicHomePage';

type User = { id: string; email: string | null; fullName: string; role: string; institutionId: string | null; mustChangePassword?: boolean };
type Session = { accessToken: string; user: User; mustChangePassword: boolean };
const API = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
const roleName: Record<string,string> = { platform_admin: 'Platform Admin', institution_admin: 'Institution Admin', it_teacher: 'IT Teacher', teacher: 'Teacher', student: 'Student' };

const SHORT_TO_FULL: Record<string, string> = {
  '/teacher': '/teacher-login', '/instutition': '/institution-login', '/student': '/student/login', '/it-teacher': '/it-teacher-login',
  '/a': '/admin', '/a/login': '/admin', '/a/home': '/platform/dashboard',
  '/platform/login': '/admin', '/platform': '/platform/dashboard',
  '/i': '/institution-login', '/i/home': '/institution/dashboard',
  '/it': '/it-teacher-login', '/it/home': '/it-teacher/dashboard',
  '/it/students': '/it-teacher/students', '/it/staff': '/it-teacher/staff', '/it/subjects': '/it-teacher/subjects',
  '/t': '/teacher-login', '/t/home': '/teacher/dashboard', '/t/exams': '/teacher/exams',
  '/t/studio': '/teacher/ai-studio', '/t/plans': '/teacher/lesson-plans',
  '/t/quizzes': '/teacher/quizzes', '/t/reports': '/teacher/reports',
  '/t/classes': '/teacher/classes',
  '/t/identity': '/teacher/identity-review', '/t/marking': '/teacher/ai-marking',
  '/t/proctor': '/teacher/proctor-signals', '/t/marks': '/teacher/marks-export',
  '/s': '/student/login', '/s/home': '/student/dashboard', '/s/exams': '/student/exams',
  '/register': '/institution/register', '/instution-registration': '/institution/register'
};
const FULL_TO_SHORT = Object.fromEntries(Object.entries(SHORT_TO_FULL).map(([shortPath, fullPath]) => [fullPath, shortPath])) as Record<string, string>;

function toCanonicalRoute(path: string) {
  const direct = SHORT_TO_FULL[path];
  if (direct) return direct;
  const shortExam = path.match(/^\/s\/exams\/([^/]+)\/(instructions|take)$/);
  return shortExam ? `/student/exams/${shortExam[1]}/${shortExam[2]}` : path;
}
function toShortRoute(path: string) {
  const direct = FULL_TO_SHORT[path];
  if (direct) return direct;
  const fullExam = path.match(/^\/student\/exams\/([^/]+)\/(instructions|take)$/);
  return fullExam ? `/s/exams/${fullExam[1]}/${fullExam[2]}` : path;
}

function getRouteLoadingLabel(path: string) {
  if (path === '/') return 'Loading Home…';
  if (path === '/portals') return 'Opening Login Portals…';
  if (path === '/student/login') return 'Opening Exam Portal…';
  if (path === '/teacher-login') return 'Opening Teacher Login…';
  if (path === '/it-teacher-login') return 'Opening IT Teacher Login…';
  if (path === '/institution-login') return 'Opening Institution Login…';
  if (path === '/institution/register') return 'Opening School Registration…';
  if (path === '/admin') return 'Opening Admin Login…';
  if (/^\/student\/exams\/[^/]+\/take$/.test(path)) return 'Preparing Exam…';
  if (/^\/student\/exams\/[^/]+\/instructions$/.test(path)) return 'Loading Exam Details…';
  if (path.startsWith('/student/')) return 'Opening Student Portal…';
  if (path.startsWith('/teacher/')) return 'Opening Teacher Workspace…';
  if (path.startsWith('/it-teacher/')) return 'Opening IT Workspace…';
  if (path.startsWith('/institution/')) return 'Opening Institution Dashboard…';
  if (path.startsWith('/platform/')) return 'Opening Admin Dashboard…';
  return 'Loading…';
}

type NavigateOptions = {
  silent?: boolean;
  label?: string;
  holdMs?: number;
};

async function request(path: string, token?: string, body?: unknown) {
  const response = await fetch(`${API}/api${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || data.error || 'Request failed. Check the API connection and try again.');
  return data;
}

export default function App() {
  const [session,setSession] = useState<Session | null>(null);
  const [pathname,setPathname] = useState(() => toCanonicalRoute(window.location.pathname));
  // The Windows Agent opens the exam with a signed-session query marker. Persist kiosk mode
  // for this isolated Edge profile so client-side navigation cannot escape student routes.
  const [kioskMode] = useState(() => {
    const launchedByKiosk = new URLSearchParams(window.location.search).has('egKioskSession');
    if (launchedByKiosk) sessionStorage.setItem('examguard_kiosk_mode', '1');
    return launchedByKiosk || sessionStorage.getItem('examguard_kiosk_mode') === '1';
  });
  const loginAudience: 'student' | 'teacher' | 'it_teacher' | 'admin' | 'institution' =
    pathname === '/teacher-login' || pathname.startsWith('/teacher/') ? 'teacher' :
    pathname === '/it-teacher-login' || pathname.startsWith('/it-teacher/') ? 'it_teacher' :
    pathname === '/institution-login' || pathname.startsWith('/institution/') ? 'institution' :
    pathname === '/admin' || pathname.startsWith('/platform/') ? 'admin' : 'student';
  const isKnownPublicRoute = kioskMode
    ? pathname === '/student/login'
    : pathname === '/' || pathname === '/student/login' || pathname === '/teacher-login' ||
      pathname === '/it-teacher-login' || pathname === '/admin' || pathname === '/institution-login' ||
      pathname === '/institution/register' || pathname.startsWith('/platform/') ||
      pathname.startsWith('/institution/') || pathname.startsWith('/teacher/') ||
      pathname.startsWith('/it-teacher/');
  const isAllowedKioskStudentRoute = pathname === '/student/login' || pathname === '/student/dashboard' || pathname === '/student/exams' || /^\/student\/exams\/[^/]+\/(instructions|take)$/.test(pathname);

  const [restoringSession, setRestoringSession] = useState(() => {
    try {
      return Boolean(localStorage.getItem('examguard_session'));
    } catch {
      return false;
    }
  });
  const [pageLoader, setPageLoader] = useState<{
    visible: boolean;
    exiting: boolean;
    label: string;
  }>(() => ({
    visible: true,
    exiting: false,
    label: 'Loading ExamGuard…',
  }));
  const holdTimerRef = useRef<number | null>(null);
  const exitTimerRef = useRef<number | null>(null);

  function clearLoaderTimers() {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
  }

  function showLoader(label: string) {
    clearLoaderTimers();
    setPageLoader({ visible: true, exiting: false, label });
  }

  function dismissLoader(delayMs = 0) {
    clearLoaderTimers();
    holdTimerRef.current = window.setTimeout(() => {
      setPageLoader((prev) => (prev.visible ? { ...prev, exiting: true } : prev));
      exitTimerRef.current = window.setTimeout(() => {
        setPageLoader({ visible: false, exiting: false, label: 'Loading…' });
        exitTimerRef.current = null;
      }, 260);
      holdTimerRef.current = null;
    }, delayMs);
  }

  useEffect(() => {
    if (!restoringSession) {
      dismissLoader(140);
    }
    return () => clearLoaderTimers();
  }, []);

  function navigate(path: string, options?: NavigateOptions) {
    const [rawPath, rawSearch] = path.split('?');
    const canonicalPath = toCanonicalRoute(rawPath || '/');
    const shortPath = toShortRoute(canonicalPath);
    const nextUrl = rawSearch ? `${shortPath}?${rawSearch}` : shortPath;
    const currentUrl = window.location.pathname + window.location.search;
    const changed = canonicalPath !== pathname || currentUrl !== nextUrl;

    if (currentUrl !== nextUrl) window.history.pushState({}, '', nextUrl);
    setMenu(false);

    if (!options?.silent && changed) {
      showLoader(options?.label || getRouteLoadingLabel(canonicalPath));
      setPathname(canonicalPath);
      dismissLoader(options?.holdMs ?? 380);
    } else {
      setPathname(canonicalPath);
    }
  }

  useEffect(() => {
    const onPopState = () => {
      const next = toCanonicalRoute(window.location.pathname);
      showLoader(getRouteLoadingLabel(next));
      setPathname(next);
      dismissLoader(260);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    const onDocumentClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest('a[href]') as HTMLAnchorElement | null;
      if (!anchor) return;
      if (anchor.hasAttribute('download')) return;
      const targetAttr = anchor.getAttribute('target');
      if (targetAttr && targetAttr !== '_self') return;

      const rawHref = anchor.getAttribute('href');
      if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('mailto:') || rawHref.startsWith('tel:') || rawHref.startsWith('javascript:')) {
        return;
      }

      let parsed: URL;
      try {
        parsed = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }
      if (parsed.origin !== window.location.origin) return;
      if (parsed.pathname.startsWith('/api/') || parsed.pathname.startsWith('/downloads/')) return;
      if (parsed.pathname === window.location.pathname && parsed.search === window.location.search && parsed.hash) {
        return;
      }

      event.preventDefault();
      navigate(parsed.pathname + parsed.search);
    };

    document.addEventListener('click', onDocumentClick);
    return () => document.removeEventListener('click', onDocumentClick);
  }, [pathname]);

  useEffect(() => {
    if (!kioskMode || isAllowedKioskStudentRoute) return;
    navigate(session?.user.role === 'student' ? '/student/dashboard' : '/student/login', { silent: true });
  }, [kioskMode, isAllowedKioskStudentRoute, session, pathname]);

  useEffect(() => {
    if (session) return;
    // Kiosk profiles may use only student sign-in and student exam routes.
    if (kioskMode) {
      if (!localStorage.getItem('examguard_session') && pathname !== '/student/login') navigate('/student/login', { silent: true });
      return;
    }
    // Preserve deep links while a saved login is being restored (required for the kiosk agent's exam URL).
    if (localStorage.getItem('examguard_session')) return;
    if (pathname === '/teacher/login') navigate('/teacher-login', { silent: true });
    else if (pathname === '/it-teacher/login') navigate('/it-teacher-login', { silent: true });
    else if (pathname === '/institution/register') navigate('/register', { silent: true });
    else if (pathname === '/platform/dashboard') navigate('/admin', { silent: true });
    else if (pathname === '/institution/dashboard') navigate('/institution-login', { silent: true });
    else if (pathname.startsWith('/teacher/')) navigate('/teacher-login', { silent: true });
    else if (pathname.startsWith('/it-teacher/')) navigate('/it-teacher-login', { silent: true });
    else if (pathname.startsWith('/student/') && pathname !== '/student/login') navigate('/', { silent: true });
  }, [session, pathname]);
  const [identifier,setIdentifier] = useState('');
  const [password,setPassword] = useState('');
  const [fullName,setFullName] = useState('');
  const [sdmsCode,setSdmsCode] = useState('');
  const [identityPhotoDataUrl,setIdentityPhotoDataUrl] = useState('');
  const [identityConsent,setIdentityConsent] = useState(false);
  const [temporaryPassword,setTemporaryPassword] = useState('');
  const [currentPassword,setCurrentPassword] = useState('');
  const [newPassword,setNewPassword] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const [menu,setMenu] = useState(false);
  const [teacherReviewOpen,setTeacherReviewOpen] = useState(false);
  const [teacherLessonsOpen,setTeacherLessonsOpen] = useState(false);
  const [demoMode,setDemoMode] = useState(false);

  useEffect(() => {
    fetch(`${API}/api/auth/mode`)
      .then((r) => r.json())
      .then((d) => setDemoMode(Boolean(d?.demoMode)))
      .catch(() => setDemoMode(false));
  }, []);

  useEffect(() => {
    const raw = localStorage.getItem('examguard_session');
    if (!raw) {
      setRestoringSession(false);
      return;
    }
    try {
      const saved = JSON.parse(raw) as Session;
      request('/auth/me', saved.accessToken)
        .then(() => {
          setSession(saved);
        })
        .catch(() => {
          localStorage.removeItem('examguard_session');
          navigate(kioskMode ? '/student/login' : '/', { silent: true });
        })
        .finally(() => {
          setRestoringSession(false);
          dismissLoader(160);
        });
    } catch {
      localStorage.removeItem('examguard_session');
      setRestoringSession(false);
      dismissLoader(140);
    }
  }, [kioskMode]);

  useEffect(() => {
    const onRefreshed = (event: Event) => {
      const detail = (event as CustomEvent<Session>).detail;
      if (detail?.accessToken && detail?.user) setSession(detail);
    };
    window.addEventListener('examguard:session-refreshed', onRefreshed);
    return () => window.removeEventListener('examguard:session-refreshed', onRefreshed);
  }, []);

  useEffect(() => {
    if (!session) return;
    const role = session.user.role;
    if (kioskMode && role !== 'student') {
      localStorage.removeItem('examguard_session');
      setSession(null);
      navigate('/student/login');
      return;
    }
    if (kioskMode && !isAllowedKioskStudentRoute) {
      navigate('/student/dashboard');
      return;
    }
    const studentRoutes = ['/student/dashboard', '/student/exams'];
    const isStudentExamRoute = /^\/student\/exams\/[^/]+\/(instructions|take)$/.test(pathname);
    if (role === 'student' && !studentRoutes.includes(pathname) && !isStudentExamRoute) navigate('/student/dashboard', { silent: true });
    else if (role === 'platform_admin' && pathname !== '/platform/dashboard') navigate('/platform/dashboard', { silent: true });
    else if (role === 'institution_admin' && pathname !== '/institution/dashboard') navigate('/institution/dashboard', { silent: true });
    else if (role === 'it_teacher' && !['/it-teacher/dashboard', '/it-teacher/students', '/it-teacher/staff', '/it-teacher/subjects'].includes(pathname)) navigate('/it-teacher/dashboard', { silent: true });
    else if (role === 'teacher' && !['/teacher/dashboard','/teacher/exams','/teacher/ai-studio','/teacher/my-exams','/teacher/published-exams','/teacher/lesson-plans','/teacher/quizzes','/teacher/reports','/teacher/classes','/teacher/resources','/teacher/live-exams','/teacher/identity-review','/teacher/ai-marking','/teacher/proctor-signals','/teacher/marks-export'].includes(pathname)) navigate('/teacher/dashboard', { silent: true });
  }, [session, pathname, kioskMode, isAllowedKioskStudentRoute]);

  async function login(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(''); showLoader('Signing in…');
    try {
      const data = await request('/auth/login', undefined, { identifier, password });
      const allowedRoles = loginAudience === 'student' ? ['student'] : loginAudience === 'teacher' ? ['teacher'] : loginAudience === 'it_teacher' ? ['it_teacher'] : loginAudience === 'institution' ? ['institution_admin'] : ['platform_admin'];
      if (!allowedRoles.includes(data.user?.role)) throw new Error(loginAudience === 'student' ? 'This is not a student account.' : loginAudience === 'teacher' ? 'This is not a Teacher account. Use the IT Teacher Login page if you manage student accounts.' : loginAudience === 'it_teacher' ? 'This is not an IT Teacher account.' : loginAudience === 'institution' ? 'This is not an Institution Admin account. Use the Platform Admin login for platform access.' : 'This is not a Platform Admin account.');
      const next: Session = { accessToken: data.accessToken, user: data.user, mustChangePassword: data.mustChangePassword };
      localStorage.setItem('examguard_session', JSON.stringify(next)); setSession(next); setPassword('');
      const targetPath = data.user.role === 'student' ? '/student/dashboard' : data.user.role === 'platform_admin' ? '/platform/dashboard' : data.user.role === 'institution_admin' ? '/institution/dashboard' : data.user.role === 'it_teacher' ? '/it-teacher/dashboard' : '/teacher/dashboard';
      navigate(targetPath, { silent: true });
      dismissLoader(320);
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to sign in.'); dismissLoader(0); }
    finally { setBusy(false); }
  }

  async function enterTeacherPreview() {
    setBusy(true); setError(''); showLoader('Opening Teacher Workspace…');
    try {
      const data = await request('/auth/preview-teacher', undefined, {});
      const next: Session = { accessToken: data.accessToken, user: data.user, mustChangePassword: false };
      localStorage.setItem('examguard_session', JSON.stringify(next));
      setSession(next);
      navigate('/teacher/dashboard', { silent: true });
      dismissLoader(320);
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to open teacher workspace.'); dismissLoader(0); }
    finally { setBusy(false); }
  }

  async function handleIdentityPhoto(file?: File) {
    if (!file) { setIdentityPhotoDataUrl(''); return; }
    if (!['image/jpeg','image/png','image/webp'].includes(file.type)) { setError('Use a JPEG, PNG or WebP photo.'); return; }
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 640 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Could not process this photo.');
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height); bitmap.close();
      const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
      if (dataUrl.length > 1_900_000) throw new Error('Photo is too large. Choose a smaller image.');
      setIdentityPhotoDataUrl(dataUrl); setError('');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not process photo.'); }
  }

  async function createStudent(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(''); setNotice(''); setTemporaryPassword('');
    try {
      if (!identityPhotoDataUrl || !identityConsent) throw new Error('Add the student photo and confirm school authorization before registration.');
      const data = await request('/students', session!.accessToken, { sdmsCode, fullName, identityPhotoDataUrl, identityConsent });
      setTemporaryPassword(data.credentials.temporaryPassword);
      setNotice('Student account created. Copy the temporary password now; it will not be shown again.');
      setFullName(''); setSdmsCode(''); setIdentityPhotoDataUrl(''); setIdentityConsent(false);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not create student account.'); }
    finally { setBusy(false); }
  }

  async function changePassword(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      await request('/auth/change-password', session!.accessToken, { currentPassword, newPassword });
      localStorage.removeItem('examguard_session'); setSession(null); setCurrentPassword(''); setNewPassword('');
      setNotice('Password updated. Sign in with your new password.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not update password.'); }
    finally { setBusy(false); }
  }

  function logout() {
    showLoader('Signing out…');
    localStorage.removeItem('examguard_session');
    setSession(null);
    setTemporaryPassword('');
    setError('');
    navigate(kioskMode ? '/student/login' : '/', { silent: true });
    dismissLoader(320);
  }

  const loadingOverlay = pageLoader.visible ? (
    <AppLoadingScreen label={pageLoader.label} exiting={pageLoader.exiting} />
  ) : null;

  if (restoringSession) {
    return <AppLoadingScreen label="Restoring session…" />;
  }

  let view: JSX.Element;
  if (!session && pathname === '/') {
    view = <PublicHomePage />;
  } else if (!session && pathname === '/portals') {
    view = <PortalLoginPage />;
  } else if (pathname === '/institution/register' && !session) {
    view = <InstitutionRegistrationPage />;
  } else if (!session && !isKnownPublicRoute) {
    view = <div className="auth-shell"><div className="auth-card"><BrandLogo size="lg" tagline /><div className="auth-intro"><h1>Page not found</h1><p>The page you requested does not exist or its address has changed.</p></div><Button className="primary full" onClick={() => navigate('/')}>Go to Home</Button></div></div>;
  } else if (!session) {
    const audienceTitle = loginAudience === 'student' ? 'Student Login' : loginAudience === 'teacher' ? 'Teacher Login' : loginAudience === 'it_teacher' ? 'IT Teacher Login' : loginAudience === 'institution' ? 'Institution Admin Login' : 'Platform Admin Login';
    const identifierLabel = loginAudience === 'student' ? 'Student SDMS code' : 'Email address';
    const identifierPlaceholder = loginAudience === 'student' ? 'Enter your SDMS code' : loginAudience === 'teacher' ? 'Enter your teacher email' : loginAudience === 'it_teacher' ? 'Enter your IT Teacher email' : loginAudience === 'institution' ? 'Enter your Institution Admin email' : 'Enter your Platform Admin email';
    view = <div className={'auth-shell ' + (loginAudience === 'student' ? 'student-auth-shell' : '')}><div className={'auth-card ' + (loginAudience === 'student' ? 'student-auth-card' : '')}><div className="auth-logo-row"><BrandLogo size="lg" /></div><div className="auth-intro"><h1>{audienceTitle}</h1><p>{loginAudience === 'student' ? 'Sign in using the SDMS code and password provided by your school.' : loginAudience === 'teacher' ? 'Sign in using the Teacher email and password provided by your administrator.' : loginAudience === 'it_teacher' ? 'Sign in using the IT Teacher email and password provided by your institution.' : loginAudience === 'institution' ? 'Sign in using the Institution Admin credentials issued after your institution is approved.' : 'Sign in using your Platform Admin credentials.'}</p></div>{notice && <div className="notice">{notice}</div>}{error && <div className="error">{error}</div>}<form onSubmit={login} className="stack"><label>{identifierLabel}<Input value={identifier} onChange={e=>setIdentifier(e.target.value)} placeholder={identifierPlaceholder} autoComplete="username" required/></label><label>Password<Input type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="Enter your password" autoComplete="current-password" required/></label><Button type="submit" className="primary full" disabled={busy}>{busy?'Signing in…':'Sign in securely'}</Button></form>{loginAudience === 'teacher' && demoMode && <><div className="tg-login-divider">or</div><Button type="button" className="secondary full" disabled={busy} onClick={() => void enterTeacherPreview()}>Open Teacher Workspace</Button></>}</div></div>;
  } else if (session.mustChangePassword || session.user.mustChangePassword) {
    view = <div className="auth-shell"><div className="auth-card"><BrandLogo size="lg" tagline /><div className="auth-intro"><h1>Change temporary password</h1><p>For security, create a new password before continuing. Use at least 8 characters.</p></div>{error && <div className="error">{error}</div>}<form onSubmit={changePassword} className="stack"><label>Temporary password<Input type="password" value={currentPassword} onChange={e=>setCurrentPassword(e.target.value)} required/></label><label>New password<Input type="password" minLength={8} value={newPassword} onChange={e=>setNewPassword(e.target.value)} required/></label><Button type="submit" className="primary full" disabled={busy}>{busy?'Saving…':'Update password'}</Button></form><button className="text-button" onClick={logout}>Sign out</button></div></div>;
  } else if (session.user.role === 'platform_admin') {
    view = <TeacherFeedbackProvider><PlatformAdminDashboard accessToken={session.accessToken} onLogout={logout} /></TeacherFeedbackProvider>;
  } else if (session.user.role === 'institution_admin') {
    view = <TeacherFeedbackProvider><InstitutionAdminDashboard accessToken={session.accessToken} onLogout={logout} /></TeacherFeedbackProvider>;
  } else if (session.user.role === 'student') {
    view = <TeacherFeedbackProvider><StudentExamWorkspace accessToken={session.accessToken} fullName={session.user.fullName} pathname={pathname} onNavigate={navigate} onLogout={logout} /></TeacherFeedbackProvider>;
  } else if (session.user.role === 'it_teacher') {
    view = <TeacherFeedbackProvider><ITTeacherManagement accessToken={session.accessToken} fullName={session.user.fullName} pathname={pathname} onNavigate={navigate} onLogout={logout} /></TeacherFeedbackProvider>;
  } else if (session.user.role === 'teacher') {
    view = <TeacherWorkspace accessToken={session.accessToken} fullName={session.user.fullName} pathname={pathname} onNavigate={navigate} onLogout={logout} />;
  } else {
    const isIT = session.user.role === 'it_teacher';
    const teacherPage = pathname.endsWith('/exams') ? 'exams' : pathname.endsWith('/ai-studio') ? 'ai-studio' : pathname.endsWith('/my-exams') ? 'my-exams' : pathname.endsWith('/published-exams') ? 'published-exams' : pathname.endsWith('/resources') ? 'resources' : pathname.endsWith('/live-exams') ? 'live-exams' : pathname.endsWith('/identity-review') ? 'identity-review' : pathname.endsWith('/ai-marking') ? 'ai-marking' : pathname.endsWith('/proctor-signals') ? 'proctor-signals' : pathname.endsWith('/marks-export') ? 'marks-export' : pathname.endsWith('/classes') ? 'classes' : pathname.endsWith('/students') ? 'students' : pathname.endsWith('/staff') ? 'staff' : 'dashboard';
    const workspaceBase = isIT ? '/it-teacher' : '/teacher';
    const teacherFeature = ['exams','ai-studio','my-exams','published-exams'].includes(teacherPage) ? <TeacherExamBuilder accessToken={session.accessToken} initialTab={teacherPage === 'ai-studio' ? 'workspace' : teacherPage === 'my-exams' ? 'mine' : teacherPage === 'published-exams' ? 'published' : 'create'} /> : teacherPage === 'resources' ? <TeacherBookLibrary accessToken={session.accessToken} /> : teacherPage === 'live-exams' ? <TeacherLiveExamCenter accessToken={session.accessToken} /> : teacherPage === 'identity-review' ? <IdentityReviewPanel accessToken={session.accessToken} /> : teacherPage === 'ai-marking' ? <AIAutoMarkingPanel accessToken={session.accessToken} /> : teacherPage === 'proctor-signals' ? <ProctorSignalsPanel accessToken={session.accessToken} /> : teacherPage === 'marks-export' ? <MarksExportPanel accessToken={session.accessToken} /> : teacherPage === 'classes' ? <TeacherClassesWorkspace accessToken={session.accessToken} /> : null;
    view = <div className={session.user.role === 'teacher' ? 'portal teacher-portal eg-gentelella-dashboard' : 'portal eg-gentelella-dashboard'}><aside className={menu?'portal-side open':'portal-side'}><div className="portal-brand-row"><BrandLogo size="sm" /><button className="side-close" onClick={()=>setMenu(false)}><X/></button></div><div className="portal-nav-title">WORKSPACE</div><button className={`portal-nav ${teacherPage === 'dashboard' ? 'active' : ''}`} onClick={() => navigate(`${workspaceBase}/dashboard`)}><BookOpenCheck size={18}/>Dashboard</button>{session.user.role === 'teacher' && <div className="portal-nav-group teacher-compact-nav">
<div className="portal-nav-subtitle">TEACHING</div>
<button className={`portal-nav ${['exams','my-exams','published-exams','resources'].includes(teacherPage) ? 'active' : ''}`} onClick={() => setTeacherLessonsOpen(value => !value)} aria-expanded={teacherLessonsOpen}><BookOpenCheck size={18}/>Lessons & Resources <ChevronDown className={teacherLessonsOpen ? 'teacher-nav-chevron open' : 'teacher-nav-chevron'} size={15}/></button>
{teacherLessonsOpen && <div className="teacher-nav-submenu"><button className={teacherPage === 'exams' ? 'active' : ''} onClick={() => navigate('/teacher/exams')}>Exam Builder</button><button className={teacherPage === 'my-exams' ? 'active' : ''} onClick={() => navigate('/teacher/my-exams')}>My Exams</button><button className={teacherPage === 'published-exams' ? 'active' : ''} onClick={() => navigate('/teacher/published-exams')}>Published Exams</button><button className={teacherPage === 'resources' ? 'active' : ''} onClick={() => navigate('/teacher/resources')}>Standards Library</button></div>}
<button className={`portal-nav ${teacherPage === 'ai-studio' ? 'active' : ''}`} onClick={() => navigate('/teacher/ai-studio')}><BrainCircuit size={18}/>AI Studio</button>
<button className={`portal-nav ${teacherPage === 'classes' ? 'active' : ''}`} onClick={() => navigate('/teacher/classes')}><Users size={18}/>Classes & Learners</button>
<div className="portal-nav-subtitle teacher-nav-section-label">ASSESSMENTS</div>
<button className={`portal-nav ${['live-exams','identity-review','ai-marking','proctor-signals','marks-export'].includes(teacherPage) ? 'active' : ''}`} onClick={() => setTeacherReviewOpen(value => !value)} aria-expanded={teacherReviewOpen}><ClipboardList size={18}/>Assignments & Review <ChevronDown className={teacherReviewOpen ? 'teacher-nav-chevron open' : 'teacher-nav-chevron'} size={15}/></button>
{teacherReviewOpen && <div className="teacher-nav-submenu"><button className={teacherPage === 'live-exams' ? 'active' : ''} onClick={() => navigate('/teacher/live-exams')}>Live Exam Center</button><button className={teacherPage === 'identity-review' ? 'active' : ''} onClick={() => navigate('/teacher/identity-review')}>Identity Review</button><button className={teacherPage === 'ai-marking' ? 'active' : ''} onClick={() => navigate('/teacher/ai-marking')}>AI Auto Marking</button><button className={teacherPage === 'proctor-signals' ? 'active' : ''} onClick={() => navigate('/teacher/proctor-signals')}>Proctor Signals</button><button className={teacherPage === 'marks-export' ? 'active' : ''} onClick={() => navigate('/teacher/marks-export')}>Marks Export</button></div>}
</div>}{isIT && <><button className={`portal-nav ${teacherPage === 'students' ? 'active' : ''}`} onClick={() => navigate(`${workspaceBase}/students`)}><Users size={18}/>Student registration</button><button className={`portal-nav ${teacherPage === 'staff' ? 'active' : ''}`} onClick={() => navigate(`${workspaceBase}/staff`)}><GraduationCap size={18}/>Teacher accounts</button></>}<div className="portal-profile"><div className="avatar"><UserRound size={17}/></div><div><b>{session.user.fullName}</b><small>{roleName[session.user.role] || session.user.role}</small></div></div></aside>{menu&&<button className="portal-scrim" onClick={()=>setMenu(false)} aria-label="Close menu"/>}<main className="portal-main"><header className="portal-header"><button className="side-menu" onClick={()=>setMenu(true)} aria-label="Open navigation"><Menu/></button><span className="portal-mobile-brand"><BrandLogo size="sm"/></span><div><b>{teacherPage === 'exams' ? 'Exam Builder' : teacherPage === 'ai-studio' ? 'AI Studio' : teacherPage === 'my-exams' ? 'My Exams' : teacherPage === 'published-exams' ? 'Published Exams' : teacherPage === 'resources' ? 'Teaching Resources' : teacherPage === 'live-exams' ? 'Live Exam Center' : teacherPage === 'students' ? 'Student registration' : teacherPage === 'staff' ? 'Teacher accounts' : teacherPage === 'identity-review' ? 'Identity Review' : teacherPage === 'ai-marking' ? 'AI Auto Marking' : teacherPage === 'proctor-signals' ? 'Proctor Signals' : teacherPage === 'marks-export' ? 'Marks Export' : teacherPage === 'classes' ? 'Classes & Learners' : 'Dashboard'}</b></div><button className="logout" onClick={logout}><LogOut size={16}/> Sign out</button></header><section className="portal-content">{!(session.user.role === 'teacher' && teacherPage === 'dashboard') && <div className="page-heading"><div><h1>{teacherPage === 'exams' ? 'Exam Builder' : teacherPage === 'ai-studio' ? 'AI Studio' : teacherPage === 'my-exams' ? 'My Exams' : teacherPage === 'published-exams' ? 'Published Exams' : teacherPage === 'resources' ? 'Teaching Resources' : teacherPage === 'live-exams' ? 'Live Exam Center' : teacherPage === 'students' ? 'Create student accounts' : teacherPage === 'staff' ? 'Manage teacher accounts' : teacherPage === 'identity-review' ? 'Identity Review' : teacherPage === 'ai-marking' ? 'AI Auto Marking' : teacherPage === 'proctor-signals' ? 'Proctor Signals' : teacherPage === 'marks-export' ? 'Marks Export' : teacherPage === 'classes' ? 'Classes & Learners' : 'Teacher Dashboard'}</h1><p>{teacherPage === 'exams' ? 'Create, review, and publish examinations for your students.' : teacherPage === 'ai-studio' ? 'Build lesson plans and exam drafts with AI assistance.' : teacherPage === 'my-exams' ? 'Review and manage your saved examinations.' : teacherPage === 'published-exams' ? 'View examinations currently published to students.' : teacherPage === 'resources' ? 'Browse teaching materials and reference resources.' : teacherPage === 'live-exams' ? 'Monitor active examination sessions and respond to live alerts.' : teacherPage === 'students' ? 'Register learners using their SDMS codes and issue temporary passwords.' : teacherPage === 'staff' ? 'Create and manage teacher accounts for your institution.' : teacherPage === 'identity-review' ? 'Review student identity verification results.' : teacherPage === 'ai-marking' ? 'Review AI-assisted marking suggestions before approval.' : teacherPage === 'proctor-signals' ? 'Review examination monitoring signals.' : teacherPage === 'marks-export' ? 'Export student marks to Excel.' : teacherPage === 'classes' ? 'Review your assigned classes and learner totals.' : 'Manage your classes and examinations from here.'}</p></div></div>}{error&&<div className="error">{error}</div>}{notice&&<div className="notice">{notice}</div>}{isIT && teacherPage === 'staff' ? <StaffManagementPage accessToken={session.accessToken} /> : isIT && teacherPage === 'students' ? <><div className="registration-grid"><section className="form-panel"><div className="panel-icon"><GraduationCap/></div><h2>Register a student</h2><p>Enter the learner's official SDMS code and full name. ExamGuard generates a one-time password.</p><form className="stack" onSubmit={createStudent}><label>Student SDMS code<input value={sdmsCode} onChange={e=>setSdmsCode(e.target.value)} placeholder="e.g. SDMS-2026-001" required minLength={2}/><small>Enter a code that has not been used for another student.</small></label><label>Student full name<input value={fullName} onChange={e=>setFullName(e.target.value)} placeholder="Enter student's full name" required minLength={2}/></label><label>Student identity photo<input type="file" accept="image/jpeg,image/png,image/webp" capture="user" onChange={e=>void handleIdentityPhoto(e.target.files?.[0])} required/><small>Add a clear, front-facing photo of the student. It will be used for identity verification.</small></label>{identityPhotoDataUrl && <div className="identity-photo-preview"><img src={identityPhotoDataUrl} alt="Student identity preview" style={{width:112,height:112,objectFit:"cover",borderRadius:12}}/><span>Photo ready for registration</span></div>}<label className="identity-consent"><input type="checkbox" checked={identityConsent} onChange={e=>setIdentityConsent(e.target.checked)} required/><span>I confirm the school is authorized to collect and use this photo for examination identity verification, and the student has been informed.</span></label><button className="primary full" disabled={busy || !identityPhotoDataUrl || !identityConsent}><Plus size={17}/>{busy?'Creating account…':'Create student account'}</button></form>{temporaryPassword&&<div className="credential-box"><b><ShieldCheck size={17}/> Account created successfully</b><p>Give these login details to the student. The temporary password is shown only once.</p><div className="credential-row"><span>SDMS code</span><strong>{sdmsCode || 'See confirmation above'}</strong></div><div className="credential-row"><span>Temporary password</span><strong>{temporaryPassword}</strong></div><button className="copy-button" onClick={()=>navigator.clipboard?.writeText(`SDMS code: ${sdmsCode}\nTemporary password: ${temporaryPassword}`)}><Copy size={15}/> Copy credentials</button><small>Student must change this password after first sign-in.</small></div>}</section><aside className="info-panel"><div className="panel-icon pale"><KeyRound/></div><h3>How student access works</h3><ol><li><b>Create account</b><span>Enter the student's SDMS code and full name.</span></li><li><b>Share credentials</b><span>Give the generated temporary password to the student privately.</span></li><li><b>Student signs in</b><span>They use their SDMS code and temporary password.</span></li><li><b>Secure password change</b><span>They must set a new password before accessing the platform.</span></li></ol></aside></div><div className="dashboard-modules"><IdentityReviewPanel accessToken={session.accessToken} /><AIAutoMarkingPanel accessToken={session.accessToken} /><ProctorSignalsPanel accessToken={session.accessToken} /><MarksExportPanel accessToken={session.accessToken} /></div></> : <>{['teacher','institution_admin'].includes(session.user.role) && <>{teacherPage === 'dashboard' ? <div className="dashboard-modules teacher-dashboard-home">{session.user.role === 'teacher' ? <TeacherDashboardHome accessToken={session.accessToken} fullName={session.user.fullName} onNavigate={navigate} /> : <><IdentityReviewPanel accessToken={session.accessToken} /><AIAutoMarkingPanel accessToken={session.accessToken} /><ProctorSignalsPanel accessToken={session.accessToken} /><MarksExportPanel accessToken={session.accessToken} /></>}</div> : teacherFeature}</>}</>}</section></main></div>;
  }

  return (
    <>
      {view}
      {loadingOverlay}
    </>
  );
}

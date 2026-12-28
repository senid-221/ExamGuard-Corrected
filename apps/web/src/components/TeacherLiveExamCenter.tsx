import { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, AlertTriangle, Camera, Clock3, Download, Eye, Maximize, RefreshCw, ShieldCheck, StopCircle, Users, Wifi, WifiOff } from 'lucide-react';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';

type LiveAttempt = {
  attempt_id: string;
  exam_id: string;
  exam_title: string;
  student_id: string;
  student_name: string;
  sdms_code: string | null;
  status: string;
  started_at: string;
  duration_minutes: number;
  violation_count: number;
  ended_reason: string | null;
  last_seen_at: string | null;
  camera_healthy: boolean | null;
  fullscreen_active: boolean | null;
  page_visible: boolean | null;
  identity_status: string | null;
  reconnect_status: string | null;
  latest_signal: string | null;
  latest_signal_at: string | null;
  seconds_remaining: number;
  online: boolean;
};

const API = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
const time = (seconds: number) => {
  const safe = Math.max(0, seconds || 0);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return h ? [h, m, s].map(v => String(v).padStart(2, '0')).join(':') : [m, s].map(v => String(v).padStart(2, '0')).join(':');
};

export function TeacherLiveExamCenter({ accessToken }: { accessToken: string }) {
  const [attempts, setAttempts] = useState<LiveAttempt[]>([]);
  const [examOptions, setExamOptions] = useState<Array<{ id: string; title: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [examFilter, setExamFilter] = useState('all');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState('');

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setRefreshing(true);
    setError('');
    try {
      const headers = { Authorization: 'Bearer ' + accessToken };
      const [response, examsResponse] = await Promise.all([
        fetch(API + '/api/ai/proctoring/live-attempts', { headers }),
        fetch(API + '/api/ai/proctoring/exams', { headers })
      ]);
      const data = await response.json().catch(() => ({}));
      const examsData = await examsResponse.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not load live examination sessions.');
      if (!examsResponse.ok) throw new Error(examsData.error || 'Could not load examination filters.');
      setAttempts(data.attempts || []);
      setExamOptions(examsData.exams || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load live examination sessions.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [accessToken]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(true), 5000);
    return () => window.clearInterval(timer);
  }, [load]);

  const visible = useMemo(() => examFilter === 'all' ? attempts : attempts.filter(a => a.exam_id === examFilter), [attempts, examFilter]);
  const onlineCount = visible.filter(a => a.online).length;
  const cameraIssues = visible.filter(a => a.camera_healthy === false || !a.online).length;
  const fullscreenIssues = visible.filter(a => a.fullscreen_active === false).length;
  const identityPending = visible.filter(a => a.identity_status !== 'approved').length;

  async function runAction(attempt: LiveAttempt, action: 'warning' | 'end_exam') {
    const note = (notes[attempt.attempt_id] || '').trim();
    if (action === 'warning' && !note) {
      setError('Write a short warning message before sending it.');
      return;
    }
    if (action === 'end_exam' && !window.confirm('End this student’s examination now? The attempt will be marked voided and the action will be recorded.')) return;
    setBusyId(attempt.attempt_id);
    setError(''); setNotice('');
    try {
      const response = await fetch(API + '/api/ai/proctoring/attempts/' + attempt.attempt_id + '/actions', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, note: note || undefined })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'The teacher action could not be completed.');
      setNotes(current => ({ ...current, [attempt.attempt_id]: '' }));
      setNotice(action === 'warning' ? 'Warning sent to the student.' : 'The examination was ended and recorded.');
      await load(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The teacher action could not be completed.');
    } finally { setBusyId(''); }
  }

  async function requestReconnect(attempt: LiveAttempt) {
    setBusyId(attempt.attempt_id);
    setError(''); setNotice('');
    try {
      const response = await fetch(API + '/api/ai/proctoring/attempts/' + attempt.attempt_id + '/reconnect-request', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not request camera reconnect.');
      setNotice('Camera reconnect request sent.');
      await load(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not request camera reconnect.');
    } finally { setBusyId(''); }
  }

  async function exportReport() {
    setBusyId('report');
    setError(''); setNotice('');
    try {
      const query = examFilter === 'all' ? '' : '?examId=' + encodeURIComponent(examFilter);
      const response = await fetch(API + '/api/ai/proctoring/report.xlsx' + query, {
        headers: { Authorization: 'Bearer ' + accessToken }
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || 'Could not export examination report.');
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'examguard-live-exam-report.xlsx';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setNotice('Live examination report downloaded.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not export examination report.');
    } finally { setBusyId(''); }
  }

  return <Card className="dashboard-module teacher-live-center">
    {notice && <div className="teacher-action-notice" role="status" aria-live="polite">{notice}</div>}
    {error && <div className="teacher-action-error" role="alert">{error}</div>}
    <CardHeader>
      <div className="module-heading">
        <span className="module-icon module-icon-amber"><Activity size={19}/></span>
        <div className="module-heading-copy">
          <div className="module-title-line"><CardTitle>Live Exam Control Center</CardTitle><Badge variant={visible.length ? 'secondary' : 'outline'}>{visible.length} active</Badge></div>
          <CardDescription>View active student sessions and examination status.</CardDescription>
        </div>
        <div className="module-actions">
          <Button variant="outline" size="sm" disabled={refreshing} onClick={() => void load()}><RefreshCw size={14}/>Refresh</Button>
          <Button size="sm" disabled={busyId === 'report'} onClick={() => void exportReport()}><Download size={14}/>{busyId === 'report' ? 'Preparing…' : 'Export report'}</Button>
        </div>
      </div>
    </CardHeader>
    <CardContent>
      <div className="live-exam-summary">
        <div><Users size={17}/><b>{visible.length}</b><span>Taking exams</span></div>
        <div><Wifi size={17}/><b>{onlineCount}</b><span>Online</span></div>
        <div><Camera size={17}/><b>{cameraIssues}</b><span>Camera/offline alerts</span></div>
        <div><Maximize size={17}/><b>{fullscreenIssues}</b><span>Not fullscreen</span></div>
        <div><ShieldCheck size={17}/><b>{identityPending}</b><span>Identity pending</span></div>
      </div>
      <div className="live-exam-toolbar">
        <label>Examination
          <select value={examFilter} onChange={e => setExamFilter(e.target.value)}>
            <option value="all">All active examinations</option>
            {examOptions.map(exam => <option key={exam.id} value={exam.id}>{exam.title}</option>)}
          </select>
        </label>
        
      </div>
      {error && <div className="error">{error}</div>}
      {loading ? <div className="module-empty"><span className="ui-spinner"/><span>Loading active examinations…</span></div> :
        visible.length === 0 ? <div className="module-empty"><Activity size={25}/><b>No active examination sessions</b><span>Students will appear here when they start an examination.</span></div> :
        <div className="live-exam-list">{visible.map(attempt => {
          const cameraOk = attempt.camera_healthy === true;
          const fullOk = attempt.fullscreen_active === true;
          const online = attempt.online;
          return <article className="live-exam-student" key={attempt.attempt_id}>
            <div className="live-exam-student-head">
              <div><b>{attempt.student_name}</b><span>{attempt.sdms_code || 'No SDMS code'} · {attempt.exam_title}</span></div>
              <Badge variant={online ? 'secondary' : 'destructive'}>{online ? 'Online' : 'Offline / no heartbeat'}</Badge>
            </div>
            <div className="live-exam-status-grid">
              <span><Camera size={14}/>Camera <b>{attempt.camera_healthy === null ? 'Unknown' : cameraOk ? 'Healthy' : 'Lost'}</b></span>
              <span><Maximize size={14}/>Fullscreen <b>{attempt.fullscreen_active === null ? 'Unknown' : fullOk ? 'Active' : 'Exited'}</b></span>
              <span><Eye size={14}/>Identity <b>{attempt.identity_status || 'Pending'}</b></span>
              <span><AlertTriangle size={14}/>Incidents <b>{attempt.violation_count}</b></span>
              <span><Clock3 size={14}/>Remaining <b>{time(Number(attempt.seconds_remaining))}</b></span>
              <span>{attempt.page_visible ? <Wifi size={14}/> : <WifiOff size={14}/>}Page <b>{attempt.page_visible === null ? 'Unknown' : attempt.page_visible ? 'Visible' : 'Hidden'}</b></span>
            </div>
            {attempt.latest_signal && <p className="module-footnote">Latest alert: <b>{attempt.latest_signal.replace(/_/g, ' ')}</b>{attempt.latest_signal_at ? ' · ' + new Date(attempt.latest_signal_at).toLocaleTimeString() : ''}</p>}
            <div className="live-exam-actions">
              <input value={notes[attempt.attempt_id] || ''} onChange={e => setNotes(current => ({ ...current, [attempt.attempt_id]: e.target.value }))} placeholder="Write a warning or action note…" aria-label={'Teacher note for ' + attempt.student_name}/>
              <Button size="sm" variant="outline" disabled={Boolean(busyId)} onClick={() => void runAction(attempt, 'warning')}>{busyId === attempt.attempt_id ? 'Working…' : 'Send warning'}</Button>
              <Button size="sm" variant="outline" disabled={Boolean(busyId) || (cameraOk && online) || attempt.reconnect_status === 'pending' || attempt.reconnect_status === 'accepted'} onClick={() => void requestReconnect(attempt)}>{busyId === attempt.attempt_id ? 'Requesting…' : attempt.reconnect_status === 'pending' || attempt.reconnect_status === 'accepted' ? 'Reconnect requested' : attempt.reconnect_status === 'completed' ? 'Camera reconnected' : 'Request camera reconnect'}</Button>
              <Button size="sm" variant="destructive" disabled={Boolean(busyId)} onClick={() => void runAction(attempt, 'end_exam')}>{busyId === attempt.attempt_id ? <RefreshCw size={14} className="teacher-action-spin"/> : <StopCircle size={14}/>} {busyId === attempt.attempt_id ? 'Ending…' : 'End exam'}</Button>
            </div>
          </article>;
        })}</div>}
    </CardContent>
  </Card>;
}

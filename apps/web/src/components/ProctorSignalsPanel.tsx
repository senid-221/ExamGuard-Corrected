import { useCallback, useEffect, useState } from 'react';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Activity, Eye, EyeOff, RefreshCw, Users, VideoOff } from 'lucide-react';

type Signal = { id: string; event_type: string; confidence: number | string; detail: string | null; created_at: string; review_status: 'pending' | 'confirmed' | 'dismissed'; review_note: string | null; reviewed_at: string | null; student_name: string; sdms_code: string; exam_title: string; attempt_id: string; attempt_status: string; reconnect_status: string | null };
const API = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
const labels: Record<string,string> = { no_face: 'Face not visible', multiple_faces: 'Multiple faces detected', gaze_away: 'Possible looking away', head_turned_away: 'Head turned away', camera_lost: 'Camera disconnected' };
const icons: Record<string, typeof Eye> = { no_face: VideoOff, multiple_faces: Users, gaze_away: Eye, head_turned_away: EyeOff, camera_lost: VideoOff };

export function ProctorSignalsPanel({ accessToken }: { accessToken: string }) {
  const [signals, setSignals] = useState<Signal[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const load = useCallback(async () => {
    setError('');
    try { const response = await fetch(`${API}/api/ai/proctoring/signals`, { headers: { Authorization: `Bearer ${accessToken}` } }); const data = await response.json().catch(() => ({})); if (!response.ok) throw new Error(data.error || 'Could not load proctoring signals.'); setSignals(data.signals || []); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not load proctoring signals.'); } finally { setLoading(false); }
  }, [accessToken]);
  async function review(signalId: string, decision: 'confirmed' | 'dismissed') {
    setBusyId(signalId); setError('');
    try {
      const response = await fetch(API + '/api/ai/proctoring/signals/' + signalId + '/review', {
        method: 'PATCH',
        headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, note: notes[signalId] || undefined })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not save teacher review.');
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save teacher review.'); }
    finally { setBusyId(''); }
  }
  useEffect(() => { void load(); const timer = window.setInterval(() => void load(), 8000); return () => window.clearInterval(timer); }, [load]);
  async function requestReconnect(attemptId: string) {
    setBusyId(attemptId); setError('');
    try {
      const response = await fetch(API + '/api/ai/proctoring/attempts/' + attemptId + '/reconnect-request', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not request camera reconnect.');
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not request camera reconnect.'); }
    finally { setBusyId(''); }
  }
  const critical = signals.filter(s => s.event_type === 'no_face' || s.event_type === 'multiple_faces').length;
  return <Card className="dashboard-module">
    <CardHeader><div className="module-heading"><span className="module-icon module-icon-amber"><Activity size={19}/></span><div className="module-heading-copy"><div className="module-title-line"><CardTitle>Exam integrity signals</CardTitle><Badge variant={signals.length ? 'secondary' : 'outline'}>{signals.length} events</Badge></div><CardDescription>Camera events for teacher review during examinations.</CardDescription></div><Button variant="outline" size="sm" onClick={() => void load()}><RefreshCw size={14}/> Refresh</Button></div></CardHeader>
    <CardContent>
      <div className="module-note module-note-amber"><Eye size={16}/><span>Gaze and head-direction signals are approximate indicators, not proof of cheating. Review context before taking action.</span></div>
      {critical > 0 && <div className="signal-summary"><VideoOff size={16}/><b>{critical}</b><span>face visibility / multiple-person alerts</span></div>}
      {error && <div className="error">{error}</div>}
      {loading ? <div className="module-empty"><span className="ui-spinner"/><span>Loading camera events…</span></div> : signals.length === 0 ? <div className="module-empty"><Activity size={25}/><b>No camera events recorded</b><span>New proctoring signals will appear here.</span></div> :
        <div className="module-list">{signals.map(signal => { const Icon = icons[signal.event_type] || Activity; return <article className="module-list-item" key={signal.id}>
          <div className="module-item-main"><span className="module-avatar module-avatar-amber"><Icon size={17}/></span><div className="module-item-copy"><b>{signal.student_name} · {signal.sdms_code}</b><span>{signal.exam_title}</span><small>{new Date(signal.created_at).toLocaleString()}</small></div></div>
          <div className="module-item-side"><Badge variant={critical && (signal.event_type === 'no_face' || signal.event_type === 'multiple_faces') ? 'destructive' : 'secondary'}>{labels[signal.event_type] || signal.event_type}</Badge><Badge variant={signal.review_status === 'confirmed' ? 'destructive' : signal.review_status === 'dismissed' ? 'outline' : 'secondary'}>{signal.review_status === 'confirmed' ? 'Teacher confirmed' : signal.review_status === 'dismissed' ? 'False alarm' : 'Needs review'}</Badge><span className="module-result">{Math.round(Number(signal.confidence) * 100)}% confidence</span></div>
          {signal.detail && <p className="module-footnote">{signal.detail}</p>}
          {signal.event_type === 'camera_lost' && signal.attempt_status === 'in_progress' && <div className="module-actions">
            <Button size="sm" disabled={Boolean(busyId) || signal.reconnect_status === 'pending' || signal.reconnect_status === 'accepted'} onClick={() => void requestReconnect(signal.attempt_id)}>
              <RefreshCw size={14}/>{signal.reconnect_status === 'pending' || signal.reconnect_status === 'accepted' ? 'Reconnect request sent' : 'Request camera reconnect'}
            </Button>
            <span className="module-footnote">The student must confirm on their device; the browser may ask for camera permission.</span>
          </div>}
          {signal.review_status === 'pending' && <div className="module-actions">
            <input aria-label="Optional teacher review note" placeholder="Teacher note (optional)" value={notes[signal.id] || ''} onChange={event => setNotes(current => ({ ...current, [signal.id]: event.target.value }))} />
            <Button size="sm" disabled={Boolean(busyId)} onClick={() => void review(signal.id, 'confirmed')}>Confirm alert</Button>
            <Button size="sm" variant="outline" disabled={Boolean(busyId)} onClick={() => void review(signal.id, 'dismissed')}>False alarm</Button>
          </div>}
          {signal.review_note && <p className="module-footnote">Teacher review: {signal.review_note}</p>}
        </article>; })}</div>}
    </CardContent>
  </Card>;
}

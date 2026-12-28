import { useCallback, useEffect, useState } from 'react';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { AlertCircle, CheckCircle2, ClipboardCheck, FileCheck2, RefreshCw, Sparkles, XCircle } from 'lucide-react';

type Attempt = { attempt_id: string; student_name: string; sdms_code: string; exam_title: string; status: string; submitted_at: string | null; review_id?: string | null; ai_review_status?: string | null; suggested_score?: string | number | null; max_score?: string | number | null };
type GradeItem = { questionId: string; points: number; awarded: number; feedback: string; confidence: number };
type Review = { id: string; status: string; suggested_score: number | string; max_score: number | string; question_results: GradeItem[]; model: string };
const API = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

export function AIAutoMarkingPanel({ accessToken }: { accessToken: string }) {
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  const [selected, setSelected] = useState<Attempt | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const request = useCallback(async (path: string, method = 'GET', body?: unknown) => {
    const response = await fetch(`${API}/api/ai${path}`, { method, headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || data.error || 'AI grading request failed.');
    return data;
  }, [accessToken]);
  const load = useCallback(async () => { setError(''); try { const data = await request('/grading/attempts'); setAttempts(data.attempts || []); } catch (e) { setError(e instanceof Error ? e.message : 'Could not load submitted attempts.'); } }, [request]);
  useEffect(() => { void load(); }, [load]);
  async function suggest(attempt: Attempt) {
    setBusy(true); setError(''); setNotice(''); setSelected(attempt); setReview(null);
    try { const data = await request(`/grading/attempts/${attempt.attempt_id}/suggest`, 'POST', {}); setReview(data.review); setNotice('AI marking suggestion is ready. Review every question before approving.'); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : 'AI marking could not be completed.'); } finally { setBusy(false); }
  }
  async function decide(decision: 'approved' | 'rejected') {
    if (!selected) return;
    if (decision === 'rejected' && !window.confirm('Do you want to reject this AI marking suggestion? No marks will be changed.')) return;
    if (decision === 'approved' && !window.confirm('Do you want to approve these marks and save them as the student result?')) return;
    setBusy(true); setError(''); setNotice('');
    try { await request(`/grading/attempts/${selected.attempt_id}/decision`, 'PATCH', { decision }); setNotice(decision === 'approved' ? 'Marks approved and saved to the examination result.' : 'AI suggestion rejected. No marks were changed.'); setReview(null); setSelected(null); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not save teacher decision.'); } finally { setBusy(false); }
  }
  const waiting = attempts.filter(a => a.ai_review_status !== 'approved').length;
  return <Card className="dashboard-module">
    <CardHeader><div className="module-heading"><span className="module-icon module-icon-violet"><Sparkles size={19}/></span><div className="module-heading-copy"><div className="module-title-line"><CardTitle>AI-assisted marking</CardTitle><Badge variant="secondary">{waiting} to review</Badge></div><CardDescription>AI proposes scores; teachers retain final approval.</CardDescription></div><Button variant="outline" size="sm" onClick={() => void load()} disabled={busy}><RefreshCw size={14}/> Refresh</Button></div></CardHeader>
    <CardContent>
      <div className="module-note module-note-violet"><AlertCircle size={16}/><span>Objective questions use the answer key. Written-answer suggestions remain advisory until approved by a teacher.</span></div>
      {error && <div className="error">{error}</div>}{notice && <div className="notice">{notice}</div>}
      {attempts.length === 0 ? <div className="module-empty"><ClipboardCheck size={25}/><b>No submissions waiting for marking</b><span>Submitted examination attempts will appear here.</span></div> :
        <div className="module-list">{attempts.map(attempt => <article className="module-list-item" key={attempt.attempt_id}>
          <div className="module-item-main"><span className="module-avatar module-avatar-violet"><FileCheck2 size={17}/></span><div className="module-item-copy"><b>{attempt.student_name}</b><span>{attempt.sdms_code} · {attempt.exam_title}</span><small>Submitted {attempt.submitted_at ? new Date(attempt.submitted_at).toLocaleString() : '—'}</small></div></div>
          <div className="module-item-side"><Badge variant={attempt.ai_review_status === 'approved' ? 'default' : attempt.ai_review_status === 'pending' ? 'secondary' : 'outline'}>{attempt.ai_review_status || 'not reviewed'}</Badge>{attempt.ai_review_status === 'approved' && <span className="module-result">{attempt.suggested_score}/{attempt.max_score} marks</span>}</div>
          <div className="module-actions"><Button size="sm" disabled={busy || attempt.ai_review_status === 'approved'} onClick={() => void suggest(attempt)}><Sparkles size={14}/>{attempt.ai_review_status === 'pending' ? 'Regenerate suggestion' : 'Generate AI marks'}</Button></div>
        </article>)}</div>}
      {review && <div className="review-result"><div className="review-result-head"><div><span className="eyebrow">AI SUGGESTED SCORE</span><div className="review-score">{review.suggested_score}<small> / {review.max_score}</small></div></div><Badge variant="outline">{review.model}</Badge></div>
        {review.question_results.map((item, index) => <div key={item.questionId} className="review-question"><div><b>Question {index + 1}</b><strong>{item.awarded} / {item.points}</strong></div><p>{item.feedback}</p><small>Confidence {Math.round(item.confidence * 100)}%</small></div>)}
        <div className="module-actions"><Button disabled={busy} onClick={() => void decide('approved')}><CheckCircle2 size={15}/> Approve marks</Button><Button variant="outline" disabled={busy} onClick={() => void decide('rejected')}><XCircle size={15}/> Reject suggestion</Button></div>
      </div>}
    </CardContent>
  </Card>;
}

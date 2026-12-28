import { useCallback, useEffect, useState } from 'react';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { CheckCircle2, Clock3, RefreshCw, ScanFace, ShieldAlert, UserRoundCheck, XCircle } from 'lucide-react';

type Review = { id: string; student_name: string; sdms_code: string; exam_title: string; match_result: string; status: string; created_at: string; teacher_note: string | null };
type Props = { accessToken: string };
const API = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

export function IdentityReviewPanel({ accessToken }: Props) {
  const [reviews, setReviews] = useState<Review[]>([]);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [referencePhoto, setReferencePhoto] = useState<{ student: string; url: string } | null>(null);
  useEffect(() => () => { if (referencePhoto?.url) URL.revokeObjectURL(referencePhoto.url); }, [referencePhoto]);
  const load = useCallback(async () => {
    try {
      const response = await fetch(`${API}/api/identity/match-reviews`, { headers: { Authorization: `Bearer ${accessToken}` } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load identity reviews.');
      setReviews(data.reviews || []); setError('');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load identity reviews.'); }
  }, [accessToken]);
  useEffect(() => { void load(); const timer = window.setInterval(() => void load(), 8000); return () => window.clearInterval(timer); }, [load]);
  async function viewReferencePhoto(review: Review) {
    setError('');
    try {
      const response = await fetch(`${API}/api/identity/match-reviews/${review.id}/reference-photo`, {
        headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store'
      });
      if (!response.ok) throw new Error(response.status === 404 ? 'No SDMS reference photo is available for this student.' : 'Could not retrieve the protected SDMS reference photo.');
      const blob = await response.blob();
      if (!['image/jpeg','image/png','image/webp'].includes(blob.type)) throw new Error('The SDMS reference photo has an unsupported image format.');
      setReferencePhoto({ student: review.student_name, url: URL.createObjectURL(blob) });
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load SDMS reference photo.'); }
  }
  async function decide(reviewId: string, decision: 'approved' | 'rejected' | 'needs_rescan') {
    if (decision === 'rejected' && !window.confirm('Do you want to mark this student identity as not verified? The student will not be allowed to continue this exam attempt.')) return;
    if (decision === 'approved' && !window.confirm('Do you want to confirm that this student matches the registered SDMS photo?')) return;
    setBusyId(reviewId); setError('');
    try {
      const response = await fetch(`${API}/api/identity/match-reviews/${reviewId}`, { method: 'PATCH', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ decision, note: notes[reviewId]?.trim() || undefined }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not save teacher decision.');
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save decision.'); }
    finally { setBusyId(''); }
  }
  const pending = reviews.filter(r => r.status === 'pending').length;
  return <Card className="dashboard-module">
    <CardHeader><div className="module-heading"><span className="module-icon"><ScanFace size={19}/></span><div className="module-heading-copy"><div className="module-title-line"><CardTitle>Student identity review</CardTitle><Badge variant={pending ? 'secondary' : 'outline'}>{pending} pending</Badge></div><CardDescription>Verify AI-assisted face matches before allowing an exam attempt.</CardDescription></div><Button variant="outline" size="sm" onClick={() => void load()}><RefreshCw size={14}/> Refresh</Button></div></CardHeader>
    <CardContent>
      <div className="module-note"><ShieldAlert size={16}/><span>AI face-match results are only indicators. Check the student's identity yourself before making a decision.</span></div>
      {error && <div className="error">{error}</div>}
      {reviews.length === 0 ? <div className="module-empty"><UserRoundCheck size={25}/><b>No identity reviews yet</b><span>New face-match reviews will appear here.</span></div> :
        <div className="module-list">{reviews.map(review => <article className="module-list-item" key={review.id}>
          <div className="module-item-main"><span className="module-avatar"><ScanFace size={17}/></span><div className="module-item-copy"><b>{review.student_name}</b><span>{review.sdms_code} · {review.exam_title}</span><small><Clock3 size={12}/> {new Date(review.created_at).toLocaleString()}</small></div></div>
          <div className="module-item-side"><Button size="sm" variant="outline" onClick={() => void viewReferencePhoto(review)}>View SDMS photo</Button><Badge variant={review.status === 'approved' ? 'default' : review.status === 'rejected' ? 'destructive' : review.status === 'pending' ? 'secondary' : 'outline'}>{review.status.replace(/_/g, ' ')}</Badge><span className="module-result">{review.match_result.replace(/_/g, ' ')}</span></div>
          {review.status === 'pending' && <div className="module-actions"><input aria-label="Optional teacher identity review note" placeholder="Teacher note (optional)" value={notes[review.id] || ''} onChange={event => setNotes(current => ({ ...current, [review.id]: event.target.value }))} /><Button size="sm" disabled={Boolean(busyId)} onClick={() => void decide(review.id, 'approved')}><CheckCircle2 size={14}/> Confirm identity</Button><Button size="sm" variant="outline" disabled={Boolean(busyId)} onClick={() => void decide(review.id, 'needs_rescan')}><RefreshCw size={14}/> Rescan</Button><Button size="sm" variant="destructive" disabled={Boolean(busyId)} onClick={() => void decide(review.id, 'rejected')}><XCircle size={14}/> Cannot verify</Button></div>}
          {review.teacher_note && <p className="module-footnote">Teacher note: {review.teacher_note}</p>}
        </article>)}</div>}
    </CardContent>
    {referencePhoto && <div role="dialog" aria-modal="true" aria-label="SDMS reference photo" className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={() => setReferencePhoto(null)}><div className="max-h-[90vh] max-w-xl rounded-xl bg-background p-4 shadow-xl" onClick={event => event.stopPropagation()}><div className="mb-3 flex items-center justify-between gap-3"><b>SDMS reference photo · {referencePhoto.student}</b><Button size="sm" variant="outline" onClick={() => setReferencePhoto(null)}>Close</Button></div><img src={referencePhoto.url} alt={`Protected SDMS reference photo for ${referencePhoto.student}`} className="max-h-[75vh] max-w-full rounded-lg object-contain"/><p className="mt-3 text-sm text-muted-foreground">Private school record. Use only to compare with the student physically present at the exam desk. This image is not shared with other students.</p></div></div>}
  </Card>;
}

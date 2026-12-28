import { useEffect, useState } from 'react';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Download, FileSpreadsheet, GraduationCap, LoaderCircle } from 'lucide-react';

type ExamOption = { id: string; title: string; status: string };
const API = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

export function MarksExportPanel({ accessToken }: { accessToken: string }) {
  const [exams, setExams] = useState<ExamOption[]>([]);
  const [examId, setExamId] = useState('');
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let cancelled = false;
    fetch(`${API}/api/results/exams`, { headers: { Authorization: `Bearer ${accessToken}` } })
      .then(async response => { const data = await response.json().catch(() => ({})); if (!response.ok) throw new Error(data.message || data.error || 'Could not load examinations.'); if (!cancelled) { setExams(data.exams || []); setExamId(data.exams?.[0]?.id || ''); } })
      .catch(e => { if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load examinations.'); }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [accessToken]);
  async function download() {
    setDownloading(true); setError(''); setNotice('');
    try {
      const query = examId ? `?examId=${encodeURIComponent(examId)}` : '';
      const response = await fetch(`${API}/api/results/export.xlsx${query}`, { headers: { Authorization: `Bearer ${accessToken}` } });
      if (!response.ok) { const data = await response.json().catch(() => ({})); throw new Error(data.message || data.error || 'Excel export failed.'); }
      const blob = await response.blob(); const url = URL.createObjectURL(blob); const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'ExamGuard-Student-Marks.xlsx'; document.body.appendChild(anchor); anchor.click(); anchor.remove(); URL.revokeObjectURL(url); setNotice('Excel marks sheet downloaded successfully.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not export marks.'); } finally { setDownloading(false); }
  }
  return <Card className="dashboard-module">
    <CardHeader><div className="module-heading"><span className="module-icon module-icon-green"><FileSpreadsheet size={19}/></span><div className="module-heading-copy"><div className="module-title-line"><CardTitle>Student marks export</CardTitle><Badge variant="outline">Excel XLSX</Badge></div><CardDescription>Export examination results into one spreadsheet.</CardDescription></div></div></CardHeader>
    <CardContent><div className="export-summary"><span className="module-avatar module-avatar-green"><GraduationCap size={19}/></span><div><b>One workbook. Every student.</b><span>Includes SDMS code, student name, exam, marks, percentage and submission status.</span></div></div>
      {error && <div className="error">{error}</div>}{notice && <div className="notice">{notice}</div>}
      <label className="export-label">Select examination<select value={examId} onChange={e => setExamId(e.target.value)} disabled={loading || exams.length === 0}><option value="">{exams.length ? 'Choose an examination' : 'No examinations available'}</option>{exams.map(exam => <option key={exam.id} value={exam.id}>{exam.title}</option>)}</select></label>
      <Button className="export-button" onClick={() => void download()} disabled={loading || downloading || exams.length === 0}><Download size={16}/>{downloading ? 'Preparing Excel file…' : 'Download marks spreadsheet'}</Button>
      {loading && <span className="export-loading"><LoaderCircle size={14}/> Loading examinations…</span>}
    </CardContent>
  </Card>;
}

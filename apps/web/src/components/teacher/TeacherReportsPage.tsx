import { useState } from 'react';
import {
  LoaderCircle,
  Plus,
  Printer,
  Save,
  Send,
  Sparkles,
  Trash2
} from 'lucide-react';
import type { ReportType, SchoolReport } from '../../teacher/types';
import { normalizeSubjectForClass } from '../../teacher/curriculum';
import { makeId } from '../../teacher/utils';
import { studioPostJson } from '../../teacher/studioFetch';
import { ClassLevelSelect, SubjectSelect } from './CurriculumSelects';
import { useTeacherFeedback } from './TeacherFeedbackContext';

const REPORT_TYPES: ReportType[] = [
  'Weekly Progress',
  'Exam Analysis',
  'End of Term',
  'Attendance & Behavior',
  'Special Notice'
];

function createBlankReport(): SchoolReport {
  return {
    id: makeId('report'),
    title: 'New School Report',
    reportType: 'Weekly Progress',
    recipient: 'Headteacher',
    subject: 'Biology',
    classLevel: 'S4',
    period: 'Term 1',
    attendanceRate: '',
    passRate: '',
    summary: '',
    keyFindings: [''],
    challenges: [''],
    recommendations: [''],
    status: 'draft',
    updatedAt: new Date().toISOString()
  };
}

export function TeacherReportsPage({
  accessToken,
  teacherName,
  reports,
  onSaveReports
}: {
  accessToken: string;
  teacherName: string;
  reports: SchoolReport[];
  onSaveReports: (next: SchoolReport[]) => void;
}) {
  const [selectedId, setSelectedId] = useState<string>(reports[0]?.id ?? '');
  const [draft, setDraft] = useState<SchoolReport>(() => reports[0] ?? createBlankReport());
  const [view, setView] = useState<'edit' | 'print'>('edit');
  const [aiNotes, setAiNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const { confirm, notify } = useTeacherFeedback();

  const selectReport = (r: SchoolReport) => {
    setSelectedId(r.id);
    setDraft(r);
    setView('edit');
    setFeedback(null);
  };

  const handleNew = async () => {
    if (draft.title.trim() && draft.title !== 'New School Report') {
      const ok = await confirm({
        title: 'Do you want to create a new report?',
        message: 'Unsaved changes to the current report may be lost.',
        confirmLabel: 'Yes, create new',
        tone: 'primary'
      });
      if (!ok) return;
    }
    const fresh = createBlankReport();
    setSelectedId(fresh.id);
    setDraft(fresh);
    setView('edit');
    setFeedback(null);
    notify('New report created', 'info');
  };

  const saveReport = async (statusOverride?: 'draft' | 'submitted') => {
    if (!draft.title.trim()) {
      setFeedback({ kind: 'error', text: 'Enter a report title.' });
      notify('Enter a report title.', 'error');
      return;
    }
    if (statusOverride === 'submitted') {
      const updating = draft.status === 'submitted';
      const ok = await confirm({
        title: updating
          ? `Do you want to update this report for ${draft.recipient}?`
          : `Do you want to submit this report to ${draft.recipient}?`,
        message: `"${draft.title}" will be saved as submitted.`,
        confirmLabel: updating ? 'Yes, update' : 'Yes, submit',
        tone: 'primary'
      });
      if (!ok) return;
    }
    const next: SchoolReport = {
      ...draft,
      status: statusOverride ?? draft.status,
      updatedAt: new Date().toISOString(),
      submittedAt: statusOverride === 'submitted' ? new Date().toISOString() : draft.submittedAt
    };
    const exists = reports.some((x) => x.id === next.id);
    const list = exists ? reports.map((x) => (x.id === next.id ? next : x)) : [next, ...reports];
    onSaveReports(list);
    setDraft(next);
    setSelectedId(next.id);
    const msg =
      statusOverride === 'submitted'
        ? draft.status === 'submitted'
          ? `Report updated for ${next.recipient}`
          : `Submitted to ${next.recipient}`
        : 'Report draft saved';
    setFeedback({ kind: 'success', text: msg });
    notify(msg, 'success');
  };

  const deleteReport = async () => {
    const ok = await confirm({
      title: `Do you want to delete "${draft.title || 'this report'}"?`,
      message: 'This action cannot be undone.',
      confirmLabel: 'Yes, delete',
      tone: 'danger'
    });
    if (!ok) return;
    const deletedTitle = draft.title || 'Report';
    const list = reports.filter((x) => x.id !== draft.id);
    onSaveReports(list);
    if (list[0]) selectReport(list[0]);
    else {
      const fresh = createBlankReport();
      setSelectedId(fresh.id);
      setDraft(fresh);
      setView('edit');
      setFeedback(null);
    }
    notify(`Deleted "${deletedTitle}"`, 'success');
  };

  const draftWithAI = async () => {
    const notes = aiNotes.trim() || draft.summary.trim();
    if (notes.length < 5) {
      setFeedback({ kind: 'error', text: 'Write brief notes or a summary first.' });
      notify('Write brief notes or a summary first.', 'warning');
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const data = await studioPostJson<{ report?: Record<string, any> }>(
        '/api/teacher-studio/draft-report',
        accessToken,
        {
          title: draft.title,
          reportType: draft.reportType,
          recipient: draft.recipient,
          subject: draft.subject,
          classLevel: draft.classLevel,
          period: draft.period,
          attendanceRate: draft.attendanceRate,
          passRate: draft.passRate,
          notes
        },
        'Could not draft report.'
      );
      const r = data.report || {};
      setDraft({
        ...draft,
        title: String(r.title || draft.title),
        summary: String(r.summary || draft.summary),
        keyFindings: Array.isArray(r.keyFindings) ? r.keyFindings.map(String) : draft.keyFindings,
        challenges: Array.isArray(r.challenges) ? r.challenges.map(String) : draft.challenges,
        recommendations: Array.isArray(r.recommendations) ? r.recommendations.map(String) : draft.recommendations
      });
      setFeedback({ kind: 'success', text: 'Report drafted.' });
      notify('Report drafted with AI', 'success');
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not draft report.';
      setFeedback({ kind: 'error', text: msg });
      notify(msg, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="tg-split">
      <aside className="tg-list-panel tg-no-print" aria-label="Saved reports">
        <div className="tg-list-head">
          <strong style={{ fontSize: 13.5 }}>Reports ({reports.length})</strong>
          <button type="button" className="tg-btn tg-btn-primary" style={{ minHeight: 32, padding: '4px 10px' }} onClick={handleNew}>
            <Plus size={14} /> New
          </button>
        </div>
        {reports.length === 0 ? (
          <div className="tg-empty" style={{ padding: 24 }}>
            <span className="tg-meta">No reports yet</span>
          </div>
        ) : (
          reports.map((r) => (
            <button
              key={r.id}
              type="button"
              className={selectedId === r.id ? 'tg-list-item active' : 'tg-list-item'}
              onClick={() => selectReport(r)}
            >
              <strong>{r.title}</strong>
              <span>{r.recipient} · {r.status === 'submitted' ? 'Submitted' : 'Draft'}</span>
            </button>
          ))
        )}
      </aside>

      <div className="tg-stack">
        <div className="tg-row-between tg-no-print">
          <div className="tg-tabs">
            <button type="button" className={view === 'edit' ? 'tg-tab active' : 'tg-tab'} onClick={() => setView('edit')}>Edit</button>
            <button type="button" className={view === 'print' ? 'tg-tab active' : 'tg-tab'} onClick={() => setView('print')}>Print View</button>
          </div>
          <div className="tg-row">
            <button type="button" className="tg-btn tg-btn-outline" onClick={() => window.print()}>
              <Printer size={15} /> Print
            </button>
            <button type="button" className="tg-btn tg-btn-outline" onClick={() => saveReport('draft')}>
              <Save size={15} /> Save
            </button>
            <button type="button" className="tg-btn tg-btn-accent" onClick={() => saveReport('submitted')}>
              <Send size={15} /> {draft.status === 'submitted' ? 'Update' : 'Submit'}
            </button>
          </div>
        </div>

        {feedback && (
          <div className={`tg-alert ${feedback.kind === 'error' ? 'tg-alert-error' : 'tg-alert-success'}`} role="status">
            <span>{feedback.text}</span>
            <button type="button" className="tg-btn tg-btn-ghost" onClick={() => setFeedback(null)}>Dismiss</button>
          </div>
        )}

        {view === 'edit' ? (
          <section className="tg-card tg-stack">
            <div className="tg-grid-2">
              <div className="tg-field">
                <label>Report Title</label>
                <input className="tg-input" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
              </div>
              <div className="tg-field">
                <label>Recipient</label>
                <select
                  className="tg-select"
                  value={draft.recipient}
                  onChange={(e) => setDraft({ ...draft, recipient: e.target.value as SchoolReport['recipient'] })}
                >
                  <option value="Headteacher">Headteacher</option>
                  <option value="Director of Studies">Director of Studies</option>
                  <option value="Institution Admin">Institution Admin</option>
                </select>
              </div>
            </div>

            <div className="tg-grid-4">
              <div className="tg-field">
                <label>Type</label>
                <select
                  className="tg-select"
                  value={draft.reportType}
                  onChange={(e) => setDraft({ ...draft, reportType: e.target.value as ReportType })}
                >
                  {REPORT_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
              <div className="tg-field">
                <label>Subject</label>
                <SubjectSelect
                  value={draft.subject}
                  classLevel={draft.classLevel}
                  onChange={(next) => setDraft({ ...draft, subject: next })}
                />
              </div>
              <div className="tg-field">
                <label>Class</label>
                <ClassLevelSelect
                  value={draft.classLevel}
                  onChange={(nextClass) =>
                    setDraft({
                      ...draft,
                      classLevel: nextClass,
                      subject: normalizeSubjectForClass(draft.subject, nextClass)
                    })
                  }
                />
              </div>
              <div className="tg-field">
                <label>Period</label>
                <input className="tg-input" value={draft.period} onChange={(e) => setDraft({ ...draft, period: e.target.value })} />
              </div>
            </div>

            <div className="tg-grid-2">
              <div className="tg-field">
                <label>Attendance rate</label>
                <input className="tg-input" placeholder="e.g. 94%" value={draft.attendanceRate} onChange={(e) => setDraft({ ...draft, attendanceRate: e.target.value })} />
              </div>
              <div className="tg-field">
                <label>Pass rate</label>
                <input className="tg-input" placeholder="e.g. 81%" value={draft.passRate} onChange={(e) => setDraft({ ...draft, passRate: e.target.value })} />
              </div>
            </div>

            <div className="tg-field" style={{ paddingTop: 10, borderTop: '1px solid #f1f5f9' }}>
              <label>Notes for AI draft (optional)</label>
              <div className="tg-row" style={{ alignItems: 'stretch' }}>
                <input
                  className="tg-input"
                  style={{ flex: 1 }}
                  placeholder="Key points to turn into a formal report"
                  value={aiNotes}
                  onChange={(e) => setAiNotes(e.target.value)}
                />
                <button type="button" className="tg-btn tg-btn-outline" disabled={busy} onClick={() => void draftWithAI()}>
                  {busy ? <LoaderCircle size={14} className="spin" /> : <Sparkles size={14} />}
                  {busy ? 'Drafting…' : 'Draft with AI'}
                </button>
              </div>
            </div>

            <div className="tg-field">
              <label>Summary</label>
              <textarea className="tg-textarea" value={draft.summary} onChange={(e) => setDraft({ ...draft, summary: e.target.value })} />
            </div>

            <div className="tg-field">
              <label>Key Findings (one per line)</label>
              <textarea
                className="tg-textarea"
                value={draft.keyFindings.join('\n')}
                onChange={(e) => setDraft({ ...draft, keyFindings: e.target.value.split('\n') })}
              />
            </div>

            <div className="tg-grid-2">
              <div className="tg-field">
                <label>Challenges (one per line)</label>
                <textarea
                  className="tg-textarea"
                  value={draft.challenges.join('\n')}
                  onChange={(e) => setDraft({ ...draft, challenges: e.target.value.split('\n') })}
                />
              </div>
              <div className="tg-field">
                <label>Recommendations (one per line)</label>
                <textarea
                  className="tg-textarea"
                  value={draft.recommendations.join('\n')}
                  onChange={(e) => setDraft({ ...draft, recommendations: e.target.value.split('\n') })}
                />
              </div>
            </div>

            {reports.some((x) => x.id === draft.id) && (
              <div className="tg-row-between" style={{ paddingTop: 10, borderTop: '1px solid #f1f5f9' }}>
                <span className="tg-meta">Status: {draft.status === 'submitted' ? 'Submitted' : 'Draft'}</span>
                <button type="button" className="tg-btn tg-btn-danger" onClick={deleteReport}>
                  <Trash2 size={14} /> Delete
                </button>
              </div>
            )}
          </section>
        ) : (
          <article className="tg-print-sheet">
            <div className="tg-print-head">
              <div>
                <h2>{draft.title}</h2>
                <div className="tg-meta" style={{ marginTop: 6 }}>
                  To: {draft.recipient} · From: {teacherName || 'Teacher'} · {draft.reportType} · {draft.period}
                </div>
              </div>
              <strong style={{ color: '#0b2458', fontSize: 13 }}>ExamGuard</strong>
            </div>

            <div className="tg-grid-4">
              <div><span className="tg-meta">Subject</span><div style={{ fontWeight: 600 }}>{draft.subject || '—'}</div></div>
              <div><span className="tg-meta">Class</span><div style={{ fontWeight: 600 }}>{draft.classLevel || '—'}</div></div>
              <div><span className="tg-meta">Attendance</span><div style={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{draft.attendanceRate || '—'}</div></div>
              <div><span className="tg-meta">Pass rate</span><div style={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{draft.passRate || '—'}</div></div>
            </div>

            <div className="tg-print-section"><h3>Summary</h3><p>{draft.summary || '—'}</p></div>
            <div className="tg-print-section">
              <h3>Key Findings</h3>
              <ul>{draft.keyFindings.filter(Boolean).map((f, i) => <li key={i}>{f}</li>)}</ul>
            </div>
            <div className="tg-print-section">
              <h3>Challenges</h3>
              <ul>{draft.challenges.filter(Boolean).map((c, i) => <li key={i}>{c}</li>)}</ul>
            </div>
            <div className="tg-print-section">
              <h3>Recommendations</h3>
              <ul>{draft.recommendations.filter(Boolean).map((r, i) => <li key={i}>{r}</li>)}</ul>
            </div>

            <div className="tg-row-between" style={{ paddingTop: 18, borderTop: '1px solid #e2e8f0' }}>
              <span className="tg-meta">Prepared by {teacherName || 'Teacher'}</span>
              <span className="tg-meta">{draft.status === 'submitted' ? 'Submitted' : 'Draft'}</span>
            </div>
          </article>
        )}
      </div>
    </div>
  );
}

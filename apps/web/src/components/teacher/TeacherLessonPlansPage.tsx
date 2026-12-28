import { useState } from 'react';
import {
  CheckCircle2,
  LoaderCircle,
  Plus,
  Printer,
  Save,
  Sparkles,
  Trash2
} from 'lucide-react';
import type { LessonPlan } from '../../teacher/types';
import { normalizeSubjectForClass } from '../../teacher/curriculum';
import { makeId } from '../../teacher/utils';
import { studioPostJson } from '../../teacher/studioFetch';
import { ClassLevelSelect, SubjectSelect } from './CurriculumSelects';
import { useTeacherFeedback } from './TeacherFeedbackContext';

function createBlankPlan(): LessonPlan {
  return {
    id: makeId('plan'),
    title: 'New Lesson Plan',
    subject: 'Biology',
    classLevel: 'S4',
    unit: '',
    topic: '',
    term: 'Term 1',
    date: new Date().toISOString().slice(0, 10),
    durationMinutes: 40,
    objectives: [''],
    materials: [''],
    introduction: '',
    development: '',
    conclusion: '',
    assessment: '',
    homework: '',
    inclusionNotes: '',
    status: 'draft',
    updatedAt: new Date().toISOString()
  };
}

export function TeacherLessonPlansPage({
  accessToken,
  plans,
  onSavePlans
}: {
  accessToken: string;
  plans: LessonPlan[];
  onSavePlans: (next: LessonPlan[]) => void;
}) {
  const [selectedId, setSelectedId] = useState<string>(plans[0]?.id ?? '');
  const [draft, setDraft] = useState<LessonPlan>(() => plans[0] ?? createBlankPlan());
  const [view, setView] = useState<'edit' | 'print'>('edit');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const { confirm, notify } = useTeacherFeedback();

  const selectPlan = (plan: LessonPlan) => {
    setSelectedId(plan.id);
    setDraft(plan);
    setView('edit');
    setFeedback(null);
  };

  const handleNew = async () => {
    if (draft.title.trim() && draft.title !== 'New Lesson Plan') {
      const ok = await confirm({
        title: 'Do you want to create a new lesson plan?',
        message: 'Unsaved changes to the current plan may be lost.',
        confirmLabel: 'Yes, create new',
        tone: 'primary'
      });
      if (!ok) return;
    }
    const fresh = createBlankPlan();
    setSelectedId(fresh.id);
    setDraft(fresh);
    setView('edit');
    setFeedback(null);
    notify('New lesson plan created', 'info');
  };

  const savePlan = async (statusOverride?: 'draft' | 'ready') => {
    if (!draft.title.trim()) {
      setFeedback({ kind: 'error', text: 'Enter a lesson title.' });
      notify('Enter a lesson title.', 'error');
      return;
    }
    if (statusOverride === 'ready') {
      const ok = await confirm({
        title: `Do you want to mark "${draft.title}" as ready?`,
        message: 'The lesson plan will be saved with Ready status.',
        confirmLabel: 'Yes, mark ready',
        tone: 'primary'
      });
      if (!ok) return;
    }
    const nextPlan: LessonPlan = {
      ...draft,
      status: statusOverride ?? draft.status,
      updatedAt: new Date().toISOString()
    };
    const exists = plans.some((p) => p.id === nextPlan.id);
    const nextList = exists
      ? plans.map((p) => (p.id === nextPlan.id ? nextPlan : p))
      : [nextPlan, ...plans];
    onSavePlans(nextList);
    setDraft(nextPlan);
    setSelectedId(nextPlan.id);
    const msg = statusOverride === 'ready' ? 'Lesson plan marked ready' : 'Lesson plan saved';
    setFeedback({ kind: 'success', text: msg });
    notify(msg, 'success');
  };

  const deletePlan = async () => {
    const ok = await confirm({
      title: `Do you want to delete "${draft.title || 'this lesson plan'}"?`,
      message: 'This action cannot be undone.',
      confirmLabel: 'Yes, delete',
      tone: 'danger'
    });
    if (!ok) return;
    const deletedTitle = draft.title || 'Lesson plan';
    const nextList = plans.filter((p) => p.id !== draft.id);
    onSavePlans(nextList);
    if (nextList[0]) selectPlan(nextList[0]);
    else {
      const fresh = createBlankPlan();
      setSelectedId(fresh.id);
      setDraft(fresh);
      setView('edit');
      setFeedback(null);
    }
    notify(`Deleted "${deletedTitle}"`, 'success');
  };

  const generateWithAI = async () => {
    if (!draft.topic.trim() && !draft.title.trim()) {
      setFeedback({ kind: 'error', text: 'Enter a topic first.' });
      notify('Enter a topic first.', 'warning');
      return;
    }
    if (draft.objectives.some((x) => x.trim()) || draft.development.trim()) {
      const ok = await confirm({
        title: 'Do you want to replace this plan with an AI draft?',
        message: 'Current objectives and lesson steps will be updated.',
        confirmLabel: 'Yes, draft with AI',
        tone: 'primary'
      });
      if (!ok) return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const data = await studioPostJson<{ plan?: Record<string, any> }>(
        '/api/teacher-studio/generate-lesson-plan',
        accessToken,
        {
          subject: draft.subject || 'General',
          classLevel: draft.classLevel || 'S4',
          unit: draft.unit,
          topic: draft.topic || draft.title,
          durationMinutes: draft.durationMinutes,
          term: draft.term,
          language: 'English'
        },
        'Could not generate lesson plan.'
      );
      const p = data.plan || {};
      setDraft({
        ...draft,
        title: String(p.title || draft.title),
        objectives: Array.isArray(p.objectives) ? p.objectives.map(String) : draft.objectives,
        materials: Array.isArray(p.materials) ? p.materials.map(String) : draft.materials,
        introduction: String(p.introduction || ''),
        development: String(p.development || ''),
        conclusion: String(p.conclusion || ''),
        assessment: String(p.assessment || ''),
        homework: String(p.homework || ''),
        inclusionNotes: String(p.inclusionNotes || '')
      });
      setFeedback({ kind: 'success', text: 'Lesson plan drafted.' });
      notify('Lesson plan drafted with AI', 'success');
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not generate lesson plan.';
      setFeedback({ kind: 'error', text: msg });
      notify(msg, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="tg-split">
      <aside className="tg-list-panel tg-no-print" aria-label="Saved lesson plans">
        <div className="tg-list-head">
          <strong style={{ fontSize: 13.5 }}>Plans ({plans.length})</strong>
          <button type="button" className="tg-btn tg-btn-primary" style={{ minHeight: 32, padding: '4px 10px' }} onClick={handleNew}>
            <Plus size={14} /> New
          </button>
        </div>
        {plans.length === 0 ? (
          <div className="tg-empty" style={{ padding: 24 }}>
            <span className="tg-meta">No saved plans</span>
          </div>
        ) : (
          plans.map((plan) => (
            <button
              key={plan.id}
              type="button"
              className={selectedId === plan.id ? 'tg-list-item active' : 'tg-list-item'}
              onClick={() => selectPlan(plan)}
            >
              <strong>{plan.title}</strong>
              <span>{plan.subject} · {plan.classLevel} · {plan.durationMinutes} min</span>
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
            <button type="button" className="tg-btn tg-btn-outline" disabled={busy} onClick={() => void generateWithAI()}>
              {busy ? <LoaderCircle size={15} className="spin" /> : <Sparkles size={15} />}
              {busy ? 'Drafting…' : 'Draft with AI'}
            </button>
            <button type="button" className="tg-btn tg-btn-outline" onClick={() => window.print()}>
              <Printer size={15} /> Print
            </button>
            <button type="button" className="tg-btn tg-btn-outline" onClick={() => savePlan('draft')}>
              <Save size={15} /> Save
            </button>
            <button type="button" className="tg-btn tg-btn-accent" onClick={() => savePlan('ready')}>
              <CheckCircle2 size={15} /> Mark Ready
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
                <label>Lesson Title</label>
                <input className="tg-input" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
              </div>
              <div className="tg-field">
                <label>Topic</label>
                <input className="tg-input" value={draft.topic} placeholder="Specific lesson focus" onChange={(e) => setDraft({ ...draft, topic: e.target.value })} />
              </div>
            </div>

            <div className="tg-grid-4">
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
                <label>Date</label>
                <input type="date" className="tg-input" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} />
              </div>
              <div className="tg-field">
                <label>Duration (min)</label>
                <input
                  type="number"
                  min={15}
                  max={240}
                  className="tg-input"
                  value={draft.durationMinutes}
                  onChange={(e) => setDraft({ ...draft, durationMinutes: Math.max(15, Number(e.target.value) || 40) })}
                />
              </div>
            </div>

            <div className="tg-grid-2">
              <div className="tg-field">
                <label>Unit</label>
                <input className="tg-input" value={draft.unit} onChange={(e) => setDraft({ ...draft, unit: e.target.value })} />
              </div>
              <div className="tg-field">
                <label>Term</label>
                <select className="tg-select" value={draft.term} onChange={(e) => setDraft({ ...draft, term: e.target.value })}>
                  <option>Term 1</option>
                  <option>Term 2</option>
                  <option>Term 3</option>
                </select>
              </div>
            </div>

            <div className="tg-field">
              <label>Objectives (one per line)</label>
              <textarea
                className="tg-textarea"
                value={draft.objectives.join('\n')}
                onChange={(e) => setDraft({ ...draft, objectives: e.target.value.split('\n') })}
              />
            </div>

            <div className="tg-field">
              <label>Materials (one per line)</label>
              <textarea
                className="tg-textarea"
                style={{ minHeight: 92 }}
                value={draft.materials.join('\n')}
                onChange={(e) => setDraft({ ...draft, materials: e.target.value.split('\n') })}
              />
            </div>

            <div className="tg-field">
              <label>Introduction</label>
              <textarea className="tg-textarea" value={draft.introduction} onChange={(e) => setDraft({ ...draft, introduction: e.target.value })} />
            </div>
            <div className="tg-field">
              <label>Development</label>
              <textarea className="tg-textarea" style={{ minHeight: 96 }} value={draft.development} onChange={(e) => setDraft({ ...draft, development: e.target.value })} />
            </div>
            <div className="tg-field">
              <label>Conclusion</label>
              <textarea className="tg-textarea" value={draft.conclusion} onChange={(e) => setDraft({ ...draft, conclusion: e.target.value })} />
            </div>

            <div className="tg-grid-2">
              <div className="tg-field">
                <label>Assessment</label>
                <textarea className="tg-textarea" value={draft.assessment} onChange={(e) => setDraft({ ...draft, assessment: e.target.value })} />
              </div>
              <div className="tg-field">
                <label>Homework</label>
                <textarea className="tg-textarea" value={draft.homework} onChange={(e) => setDraft({ ...draft, homework: e.target.value })} />
              </div>
            </div>

            <div className="tg-field">
              <label>Special Needs / Inclusion</label>
              <input className="tg-input" value={draft.inclusionNotes} onChange={(e) => setDraft({ ...draft, inclusionNotes: e.target.value })} />
            </div>

            {plans.some((p) => p.id === draft.id) && (
              <div className="tg-row-between" style={{ paddingTop: 10, borderTop: '1px solid #f1f5f9' }}>
                <span className="tg-meta">Status: {draft.status === 'ready' ? 'Ready' : 'Draft'}</span>
                <button type="button" className="tg-btn tg-btn-danger" onClick={deletePlan}>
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
                  {draft.subject} · {draft.classLevel} · {draft.term} · {draft.durationMinutes} min · {draft.date}
                </div>
              </div>
              <strong style={{ color: '#0b2458', fontSize: 13 }}>ExamGuard</strong>
            </div>

            {draft.unit && <div className="tg-print-section"><h3>Unit</h3><p>{draft.unit}</p></div>}
            <div className="tg-print-section">
              <h3>Objectives</h3>
              <ul>{draft.objectives.filter(Boolean).map((o, i) => <li key={i}>{o}</li>)}</ul>
            </div>
            <div className="tg-print-section">
              <h3>Materials</h3>
              <ul>{draft.materials.filter(Boolean).map((m, i) => <li key={i}>{m}</li>)}</ul>
            </div>
            <div className="tg-print-section"><h3>Introduction</h3><p>{draft.introduction || '—'}</p></div>
            <div className="tg-print-section"><h3>Development</h3><p>{draft.development || '—'}</p></div>
            <div className="tg-print-section"><h3>Conclusion</h3><p>{draft.conclusion || '—'}</p></div>
            <div className="tg-print-section"><h3>Assessment</h3><p>{draft.assessment || '—'}</p></div>
            <div className="tg-print-section"><h3>Homework</h3><p>{draft.homework || '—'}</p></div>
            {draft.inclusionNotes && <div className="tg-print-section"><h3>Inclusion</h3><p>{draft.inclusionNotes}</p></div>}
          </article>
        )}
      </div>
    </div>
  );
}

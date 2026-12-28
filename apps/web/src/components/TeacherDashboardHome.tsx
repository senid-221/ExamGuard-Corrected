import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, ClipboardList, GraduationCap, Users, Sparkles, Plus, RefreshCw } from 'lucide-react';

type SchoolClass = { id: string; name: string; grade: number; section: string | null; parentId: string | null; studentCount: number };
type Exam = { id: string; title: string; status: string; durationMinutes: number; totalPoints: number; assignedStudents: number; questionCount: number };

export function TeacherDashboardHome({ accessToken, fullName, onNavigate }: {
  accessToken: string; fullName?: string; onNavigate: (path: string) => void;
}) {
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const API = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const headers = { Authorization: 'Bearer ' + accessToken };
      const [cr, er] = await Promise.all([
        fetch(API + '/api/teacher-workspace/options', { headers }),
        fetch(API + '/api/teacher-exams', { headers })
      ]);
      const [cd, ed] = await Promise.all([cr.json().catch(() => ({})), er.json().catch(() => ({}))]);
      if (!cr.ok) throw new Error(cd.message || cd.error || 'Could not load classes.');
      if (!er.ok) throw new Error(ed.message || ed.error || 'Could not load examinations.');
      setClasses(Array.isArray(cd.classes) ? cd.classes : []);
      setExams(Array.isArray(ed.exams) ? ed.exams : []);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load dashboard data.'); }
    finally { setLoading(false); }
  }, [accessToken, API]);
  useEffect(() => { void load(); }, [load]);

  const classRows = useMemo(() => classes.filter(x => !x.parentId).map(parent => {
    const sections = classes.filter(x => x.parentId === parent.id);
    return { ...parent, sections: sections.length, students: sections.length
      ? sections.reduce((n, s) => n + Number(s.studentCount || 0), 0) : Number(parent.studentCount || 0) };
  }), [classes]);
  const totalStudents = classRows.reduce((n, c) => n + c.students, 0);
  const published = exams.filter(x => x.status === 'published').length;
  const drafts = exams.filter(x => x.status === 'draft').length;

  return <div className="edu-dashboard">
    <div className="edu-dashboard-main">
      <header className="edu-welcome">
        <div><span className="edu-kicker">TEACHER WORKSPACE</span>
          <h1>Welcome back{fullName ? ', ' + fullName.split(' ')[0] : ''}</h1>
          <p>Your teaching workspace, classes and examinations at a glance.</p></div>
        <div className="edu-actions">
          <button className="edu-button edu-button-light" onClick={() => void load()} disabled={loading}><RefreshCw size={15}/>{loading ? 'Refreshing' : 'Refresh'}</button>
          <button className="edu-button edu-button-dark" onClick={() => onNavigate('/teacher/ai-studio')}><Plus size={16}/>Create with AI</button>
        </div>
      </header>

      {error && <div className="edu-error" role="alert">{error}<button onClick={() => void load()}>Try again</button></div>}

      <section className="edu-metrics">
        <article className="edu-metric edu-metric-lime"><span>Students</span><strong>{loading ? '—' : totalStudents.toLocaleString()}</strong><small>Across your classes</small></article>
        <article className="edu-metric"><span>Examinations</span><strong>{loading ? '—' : exams.length}</strong><small>Saved in your workspace</small></article>
        <article className="edu-metric"><span>Classes</span><strong>{loading ? '—' : classRows.length}</strong><small>Assigned to you</small></article>
        <article className="edu-metric"><span>Published</span><strong>{loading ? '—' : published}</strong><small>Available to students</small></article>
      </section>

      <section className="edu-panel edu-lessons-panel">
        <div className="edu-panel-heading"><div><h2>Recent lessons & examinations</h2><p>Continue where you left off.</p></div><button className="edu-text-action" onClick={() => onNavigate('/teacher/my-exams')}>View all <ArrowUpRight size={15}/></button></div>
        {loading ? <div className="edu-loading"><span className="edu-spinner"/>Loading your lessons…</div> :
          exams.length ? <div className="edu-exam-list">{exams.slice(0,6).map((exam, i) => <button className="edu-exam-row" key={exam.id} onClick={() => onNavigate('/teacher/my-exams')}>
            <span className="edu-time-mark">{String(i + 1).padStart(2,'0')}</span><span className="edu-exam-copy"><b>{exam.title}</b><small>{exam.questionCount} questions · {exam.durationMinutes} min · {exam.assignedStudents} learners</small></span>
            <span className={'edu-status ' + (exam.status === 'published' ? 'ready' : 'draft')}>{exam.status === 'published' ? 'Published' : 'Draft'}</span><ArrowUpRight size={16}/>
          </button>)}</div> : <div className="edu-empty"><ClipboardList size={24}/><b>No lessons or examinations yet</b><span>Create your first lesson or exam to get started.</span><button className="edu-button edu-button-dark" onClick={() => onNavigate('/teacher/exams')}>Create new <Plus size={15}/></button></div>}
      </section>

      <section className="edu-panel edu-classes-panel">
        <div className="edu-panel-heading"><div><h2>Classes & learners</h2><p>Your assigned classes and learner totals.</p></div><button className="edu-text-action" onClick={() => onNavigate('/teacher/classes')}>Open classes <ArrowUpRight size={15}/></button></div>
        {loading ? <div className="edu-loading"><span className="edu-spinner"/>Loading classes…</div> :
          classRows.length ? <div className="edu-class-grid">{classRows.slice(0,4).map(c => <button key={c.id} className="edu-class-card" onClick={() => onNavigate('/teacher/classes')}><span className="edu-class-symbol"><GraduationCap size={18}/></span><b>{c.name}</b><small>{c.sections} {c.sections === 1 ? 'section' : 'sections'}</small><strong>{c.students.toLocaleString()} <small>learners</small></strong></button>)}</div> :
          <div className="edu-empty compact"><Users size={22}/><span>No classes assigned yet.</span></div>}
      </section>
    </div>

    <aside className="edu-dashboard-aside">
      <section className="edu-ai-card"><span className="edu-ai-pill"><Sparkles size={13}/> AI SUGGESTION</span><h2>Make lesson preparation easier with AI</h2><p>Create lesson plans, quizzes, research briefs and exam drafts in one workspace.</p><button onClick={() => onNavigate('/teacher/ai-studio')}>Open AI Studio <ArrowUpRight size={15}/></button></section>
      <section className="edu-panel edu-queue"><div className="edu-panel-heading"><div><h2>Drafts to review</h2><p>Examinations not yet published.</p></div><span className="edu-count">{drafts}</span></div>
        {loading ? <div className="edu-loading"><span className="edu-spinner"/>Checking drafts…</div> : <>
          <div className="edu-queue-stat"><span>Draft examinations</span><b>{drafts}</b><small>Not yet published</small></div>
          <button className="edu-review-button" onClick={() => onNavigate('/teacher/my-exams')}>Review examinations <ArrowUpRight size={15}/></button>
        </>}
      </section>
    </aside>
  </div>;
}

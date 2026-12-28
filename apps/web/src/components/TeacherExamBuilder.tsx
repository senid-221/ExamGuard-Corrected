import { useEffect, useState } from 'react';
import { ClipboardList, Plus, Trash2, Save, Send, RefreshCw } from 'lucide-react';
import { TeacherAIWorkspace } from './TeacherAIWorkspace.js';
import { BrandLogo } from './BrandLogo.js';
import type { ExamDraft } from '../teacher/types';

type Subject = { id: string; name: string };
type SchoolClass = { id: string; name: string; parentId: string | null; grade: number };
type Student = { id: string; fullName: string; sdmsCode: string | null };
type Question = { type: 'single_choice'|'multiple_choice'|'true_false'|'short_answer'|'essay'; prompt: string; options: string[]; answerKey: unknown; points: number };
const API = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
const blankQuestion = (): Question => ({ type: 'single_choice', prompt: '', options: ['', '', '', ''], answerKey: '', points: 1 });

function getExamScheduleState(exam: { startsAt?: string | null; endsAt?: string | null }) {
  const now = Date.now();
  const start = exam.startsAt ? new Date(exam.startsAt).getTime() : null;
  const end = exam.endsAt ? new Date(exam.endsAt).getTime() : null;
  if (end !== null && Number.isFinite(end) && end <= now) return 'expired' as const;
  if (start !== null && Number.isFinite(start) && start > now) return 'upcoming' as const;
  return 'available' as const;
}

function formatExamSchedule(value?: string | null) {
  if (!value) return 'Not set';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Invalid date' : date.toLocaleString();
}

export function TeacherExamBuilder({ accessToken, initialTab = 'create', initialDraft, onDraftImported }: { accessToken: string; initialTab?: 'create' | 'mine' | 'published' | 'workspace'; initialDraft?: ExamDraft | null; onDraftImported?: () => void }) {
  const headers = { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' };
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [subjectId, setSubjectId] = useState('');
  const [classIds, setClassIds] = useState<string[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [studentIds, setStudentIds] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [instructions, setInstructions] = useState('');
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [questions, setQuestions] = useState<Question[]>([blankQuestion()]);
  const [aiJson, setAiJson] = useState('');
  const [exams, setExams] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [activeTab, setActiveTab] = useState<'create' | 'mine' | 'published' | 'workspace'>(initialTab);
  const [draftId, setDraftId] = useState(() => {
    const key = 'examguard-current-builder-draft';
    const existing = window.localStorage.getItem(key);
    if (existing) return existing;
    const created = window.crypto.randomUUID();
    window.localStorage.setItem(key, created);
    return created;
  });
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [savedVersion, setSavedVersion] = useState(0);
  const [versions, setVersions] = useState<Array<{version:number; payload:Record<string, any>; createdAt:string}>>([]);
  const [showVersions, setShowVersions] = useState(false);
  const [pendingSubjectName, setPendingSubjectName] = useState('');
  const [optionsLoaded, setOptionsLoaded] = useState(false);

  useEffect(() => { setActiveTab(initialTab); }, [initialTab]);

  useEffect(() => {
    if (!initialDraft) return;
    setTitle(initialDraft.title || '');
    setInstructions(initialDraft.instructions || '');
    setDurationMinutes(initialDraft.settings?.durationMinutes || 60);
    setSubjectId('');
    setPendingSubjectName(initialDraft.subject || '');
    const nextDraftId = window.crypto.randomUUID();
    window.localStorage.setItem('examguard-current-builder-draft', nextDraftId);
    setDraftId(nextDraftId);
    setSavedVersion(0);
    setVersions([]);
    setShowVersions(false);
    setClassIds([]);
    setStudents([]);
    setStudentIds([]);
    setStartsAt('');
    setEndsAt('');
    setQuestions(initialDraft.questions.map(q => ({
      type: q.type === 'mcq' || q.type === 'checkbox' ? 'multiple_choice' : q.type === 'true_false' ? 'true_false' : q.type === 'open' ? 'essay' : (['single_choice','multiple_choice','true_false','short_answer','essay'] as string[]).includes(q.type) ? q.type as Question['type'] : 'short_answer',
      prompt: q.prompt,
      options: Array.isArray(q.options) ? q.options : [],
      answerKey: q.correctAnswer || (q.correctAnswers?.length ? q.correctAnswers : ''),
      points: Math.max(0.25, Number(q.points) || 1)
    })));
    setActiveTab('create');
    setNotice('Quiz copied into Exam Builder. Review the questions, select students and save it to the database.');
    setError('');
    onDraftImported?.();
  }, [initialDraft, onDraftImported]);

  useEffect(() => {
    if (!pendingSubjectName || !subjects.length) return;
    const match = subjects.find(subject => subject.name.trim().toLowerCase() === pendingSubjectName.trim().toLowerCase());
    if (match) setSubjectId(match.id);
    setPendingSubjectName('');
  }, [pendingSubjectName, subjects]);

  async function loadExams() {
    const r = await fetch(API + '/api/teacher-exams', { headers });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.message || d.error || 'Could not load exams.');
    setExams(d.exams ?? []);
  }
  useEffect(() => {
    Promise.all([
      fetch(API + '/api/teacher-workspace/options', { headers }).then(async r => {
        const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.message || d.error || 'Could not load classes.');
        setSubjects(d.subjects ?? []); setClasses(d.classes ?? []); setSubjectId(d.subjects?.[0]?.id ?? ''); setOptionsLoaded(true);
      }),
      loadExams()
    ]).catch(e => setError(e instanceof Error ? e.message : 'Could not load exam builder.'));
  }, [accessToken]);

  useEffect(() => {
    if (!optionsLoaded || initialDraft) return;
    let cancelled = false;
    fetch(API + '/api/teacher-exams/drafts', { headers })
      .then(async response => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || data.error || 'Could not restore saved draft.');
        return data.drafts ?? [];
      })
      .then((drafts: Array<{ draftId: string; version: number; payload: Record<string, any> }>) => {
        if (cancelled) return;
        const saved = drafts.find(item => item.draftId === draftId);
        if (!saved?.payload) return;
        const payload = saved.payload;
        setTitle(String(payload.title ?? ''));
        setInstructions(String(payload.instructions ?? ''));
        setSubjectId(String(payload.subjectId ?? ''));
        setDurationMinutes(Number(payload.durationMinutes ?? 60));
        setStartsAt(String(payload.startsAt ?? ''));
        setEndsAt(String(payload.endsAt ?? ''));
        setClassIds(Array.isArray(payload.classIds) ? payload.classIds : []);
        setStudentIds(Array.isArray(payload.studentIds) ? payload.studentIds : []);
        setQuestions(Array.isArray(payload.questions) && payload.questions.length ? payload.questions : [blankQuestion()]);
        setSavedVersion(Number(saved.version ?? 0));
        setSaveState('saved');
        setNotice('Your latest exam draft was restored from the database.');
      })
      .catch(error => {
        if (!cancelled) setError(error instanceof Error ? error.message : 'Could not restore saved draft.');
      });
    return () => { cancelled = true; };
  }, [accessToken, draftId, initialDraft, optionsLoaded]);

  async function loadVersions() {
    const r = await fetch(API + '/api/teacher-exams/drafts/' + draftId + '/versions', { headers });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.message || d.error || 'Could not load version history.');
    setVersions(d.versions ?? []);
    setShowVersions(true);
  }

  function restoreVersion(payload: Record<string, any>) {
    if (!window.confirm('Restore this earlier version? Your current editor content will be replaced.')) return;
    setTitle(String(payload.title ?? ''));
    setInstructions(String(payload.instructions ?? ''));
    setSubjectId(String(payload.subjectId ?? ''));
    setDurationMinutes(Number(payload.durationMinutes ?? 60));
    setStartsAt(String(payload.startsAt ?? ''));
    setEndsAt(String(payload.endsAt ?? ''));
    setClassIds(Array.isArray(payload.classIds) ? payload.classIds : []);
    setStudentIds(Array.isArray(payload.studentIds) ? payload.studentIds : []);
    setQuestions(Array.isArray(payload.questions) && payload.questions.length ? payload.questions : [blankQuestion()]);
    setNotice('Previous version restored. Your next edits will be autosaved as a new version.');
    setShowVersions(false);
  }

  useEffect(() => {
    const meaningful = title.trim() || instructions.trim() || questions.some(q => q.prompt.trim());
    if (!meaningful) return;
    setSaveState('saving');
    const timer = window.setTimeout(async () => {
      try {
        const payload = { title, instructions, subjectId, durationMinutes, startsAt, endsAt, classIds, studentIds, questions };
        const r = await fetch(API + '/api/teacher-exams/drafts', {
          method: 'POST', headers,
          body: JSON.stringify({ draftId, payload })
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.message || d.error || 'Autosave failed.');
        setSavedVersion(Number(d.version ?? 0));
        setSaveState('saved');
      } catch {
        setSaveState('error');
      }
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [accessToken, draftId, title, instructions, subjectId, durationMinutes, startsAt, endsAt, classIds, studentIds, questions]);

  async function loadStudents() {
    setBusy(true); setError('');
    try {
      const r = await fetch(API + '/api/teacher-workspace/students', { method: 'POST', headers, body: JSON.stringify({ classIds }) });
      const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.message || d.error || 'Could not load students.');
      setStudents(d.students ?? []); setStudentIds((d.students ?? []).map((s: Student) => s.id));
    } catch(e) { setError(e instanceof Error ? e.message : 'Could not load students.'); }
    finally { setBusy(false); }
  }
  function updateQuestion(index: number, patch: Partial<Question>) {
    setQuestions(old => old.map((q, i) => i === index ? { ...q, ...patch } : q));
  }
  function importAiDraft() {
    try {
      const parsed = JSON.parse(aiJson);
      const raw = Array.isArray(parsed) ? parsed : parsed.questions;
      if (!Array.isArray(raw) || !raw.length) throw new Error('No questions were found in the AI draft.');
      const imported: Question[] = raw.map((q: any) => {
        const type = q.type === 'multiple_choice' ? 'single_choice' : ['single_choice','true_false','short_answer','essay'].includes(q.type) ? q.type : 'short_answer';
        return { type, prompt: String(q.question ?? q.prompt ?? ''), options: Array.isArray(q.options) ? q.options.map(String) : [],
          answerKey: q.correctAnswer ?? q.modelAnswer ?? '', points: Math.max(0.25, Number(q.points) || 1) };
      });
      if (imported.some(q => q.prompt.trim().length < 3)) throw new Error('The AI draft contains an incomplete question.');
      setQuestions(imported); setNotice('AI questions imported. Review them before saving.');
    } catch(e) { setError(e instanceof Error ? e.message : 'AI draft format is invalid.'); }
  }
  async function publishExisting(exam: any) {
    if (!window.confirm('Do you want to publish "' + exam.title + '" now? It will become available to its assigned students when the exam schedule allows.')) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const r = await fetch(API + '/api/teacher-exams/' + exam.id + '/publish', { method: 'POST', headers });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.message || d.error || 'Could not publish this examination.');
      setNotice('"' + exam.title + '" was published for ' + d.assignedStudents + ' assigned student(s).');
      await loadExams();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not publish this examination.');
    } finally { setBusy(false); }
  }

  async function save(publish: boolean) {
    if (publish && !window.confirm('Do you want to publish this examination now? It will become visible to the selected students when its schedule allows.')) return;
    setBusy(true); setError(''); setNotice('');
    try {
      if (!title.trim() || !subjectId || !studentIds.length || !questions.length) throw new Error('Complete the exam title, subject, student selection, and questions.');
      if (questions.some(q => !q.prompt.trim())) throw new Error('Every question must have a prompt.');
      if (questions.some(q => q.type === 'single_choice' && (q.options.filter(Boolean).length < 2 || !String(q.answerKey).trim()))) throw new Error('Each multiple-choice question must have at least two options and a correct answer.');
      const body = { subjectId, title, instructions, durationMinutes, startsAt: startsAt ? new Date(startsAt).toISOString() : null,
        endsAt: endsAt ? new Date(endsAt).toISOString() : null, studentIds,
        questions: questions.map(q => ({ ...q, options: q.options.filter(Boolean) })), publish };
      const r = await fetch(API + '/api/teacher-exams', { method: 'POST', headers, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.message || d.error || d.error || 'Could not save exam.');
      setNotice(publish ? 'The exam was published and assigned to the selected students.' : 'The exam was saved as a draft.');
      setTitle(''); setInstructions(''); setQuestions([blankQuestion()]); setStudentIds([]); setStudents([]);
      const nextDraftId = window.crypto.randomUUID();
      window.localStorage.setItem('examguard-current-builder-draft', nextDraftId);
      setDraftId(nextDraftId);
      setSavedVersion(0);
      setVersions([]);
      setShowVersions(false);
      await loadExams();
    } catch(e) { setError(e instanceof Error ? e.message : 'Could not save exam.'); }
    finally { setBusy(false); }
  }

  function useChatDraft(draft: { title?: string; instructions?: string; durationMinutes?: number; subject?: string; questions: Array<{ type: string; question: string; options?: string[]; correctAnswer?: unknown; modelAnswer?: string; points?: number }> }) {
    const imported: Question[] = draft.questions.map(q => ({
      type: q.type === 'multiple_choice' ? 'single_choice' : (['single_choice','true_false','short_answer','essay'].includes(q.type) ? q.type : 'short_answer') as Question['type'],
      prompt: String(q.question ?? ''),
      options: Array.isArray(q.options) ? q.options.map(String) : [],
      answerKey: q.correctAnswer ?? q.modelAnswer ?? '',
      points: Math.max(0.25, Number(q.points) || 1)
    }));
    const nextDraftId = window.crypto.randomUUID();
    window.localStorage.setItem('examguard-current-builder-draft', nextDraftId);
    setDraftId(nextDraftId);
    setSavedVersion(0);
    setVersions([]);
    setShowVersions(false);
    setClassIds([]);
    setStudents([]);
    setStudentIds([]);
    setStartsAt('');
    setEndsAt('');
    setSubjectId('');
    setTitle(draft.title ?? '');
    setInstructions(draft.instructions ?? '');
    setDurationMinutes(Math.max(1, Math.min(600, Number(draft.durationMinutes) || 60)));
    if (draft.subject) {
      const matchedSubject = subjects.find(subject => subject.name.trim().toLowerCase() === draft.subject!.trim().toLowerCase());
      if (matchedSubject) setSubjectId(matchedSubject.id);
    }
    setQuestions(imported);
    setActiveTab('create');
    setNotice('AI exam draft imported. Review every question, answer, marks and source before assigning students and saving.');
    setError('');
  }

  const roots = classes.filter(c => !c.parentId);
  return <section className="dashboard-module teacher-exam-builder gform-shell">
    <div className="gform-topbar"><div className="gform-brand"><span className="gform-brand-mark"><BrandLogo size="sm"/></span><div><b>ExamGuard AI Studio</b><small>Intelligent Exam Builder</small></div></div><div className="gform-top-actions"><span className="gform-save-state" aria-live="polite">{saveState === 'saving' ? 'Saving…' : saveState === 'saved' ? 'All changes saved' : saveState === 'error' ? 'Autosave failed — retrying on edit' : 'Changes save automatically'}{savedVersion ? ' · v' + savedVersion : ''}</span><button type="button" className="text-button" onClick={() => void loadVersions().catch(e => setError(e instanceof Error ? e.message : 'Could not load history.'))}>Version history</button><button type="button" className="primary" disabled={busy} onClick={()=>void save(false)}><Save size={16}/> Save draft</button><button type="button" className="primary gform-publish" disabled={busy} onClick={()=>void save(true)}>{busy ? <RefreshCw size={16} className="teacher-action-spin"/> : <Send size={16}/>} {busy ? 'Publishing…' : 'Publish'}</button></div></div>
    <div className="module-heading gform-intro"><div className="module-heading-copy"><h2>Build an examination</h2><p>Start with the AI assistant to create a curriculum-aligned exam, approve its blueprint, then review and edit every question before publishing.</p></div></div>
    {error && <div className="error">{error}</div>}{notice && <div className="notice">{notice}</div>}
    {showVersions && <div className="gform-card gform-version-history"><div className="gform-section-label"><div><b>Version history</b><small>Restore an earlier autosaved version.</small></div><button type="button" className="text-button" onClick={() => setShowVersions(false)}>Close</button></div>{versions.length ? versions.map(v => <div className="teacher-book-row" key={v.version}><span><b>Version {v.version}</b><small>{new Date(v.createdAt).toLocaleString()}</small></span><button type="button" className="text-button" onClick={() => restoreVersion(v.payload)}>Restore</button></div>) : <p className="muted">No saved versions yet.</p>}</div>}
    
    {activeTab === 'create' && <div className="exam-builder-panel gform-editor">
      <div className="gform-card gform-title-card"><div className="gform-accent"></div><label className="gform-title-field"><span>Exam title</span><input value={title} onChange={e=>setTitle(e.target.value)} placeholder="Enter your exam title"/></label><label className="gform-description-field"><span>Instructions and description</span><textarea rows={2} value={instructions} onChange={e=>setInstructions(e.target.value)} placeholder="Add instructions for students…"/></label><div className="gform-meta-grid"><label><span>Subject</span><select value={subjectId} onChange={e=>setSubjectId(e.target.value)}><option value="">Choose a subject</option>{subjects.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label><span>Duration (minutes)</span><input type="number" min={1} max={600} value={durationMinutes} onChange={e=>setDurationMinutes(Math.max(1,Math.min(600,Number(e.target.value))))}/></label><label><span>Start date and time (optional)</span><input type="datetime-local" value={startsAt} onChange={e=>setStartsAt(e.target.value)}/></label><label><span>End date and time (optional)</span><input type="datetime-local" value={endsAt} onChange={e=>setEndsAt(e.target.value)}/></label></div></div>
      <div className="gform-section-label"><div><b>Questions</b><small>Add and organize the questions students will answer.</small></div><button type="button" className="primary" onClick={()=>setQuestions(old=>[...old,blankQuestion()])}><Plus size={16}/> Add question</button></div>
      {questions.map((q,i)=><article className="gform-card gform-question-card" key={i}><div className="gform-question-head"><span className="gform-question-number">{i+1}</span><span>Question</span><span className="gform-required-note">Question {i+1}</span></div><div className="gform-question-layout"><div className="gform-question-main"><textarea className="gform-question-prompt" rows={2} value={q.prompt} onChange={e=>updateQuestion(i,{prompt:e.target.value})} placeholder="Write your question here"/><select className="gform-question-type" aria-label="Question type" value={q.type} onChange={e=>updateQuestion(i,{type:e.target.value as Question['type'],options:e.target.value==='single_choice'?['','','','']:[],answerKey:''})}><option value="single_choice">Multiple choice</option><option value="true_false">True / False</option><option value="short_answer">Short answer</option><option value="essay">Paragraph / Essay</option></select>
      {q.type==='single_choice' && <div className="gform-options"><b>Answer options</b>{q.options.map((option,j)=><div className="gform-option-row" key={j}><span className="gform-radio-preview"></span><input value={option} onChange={e=>updateQuestion(i,{options:q.options.map((v,k)=>k===j?e.target.value:v)})} placeholder={`Option ${j+1}`}/><button type="button" className="gform-icon-button" aria-label="Remove option" disabled={q.options.length<=2} onClick={()=>{ if (window.confirm('Do you want to remove this answer option?')) updateQuestion(i,{options:q.options.filter((_,k)=>k!==j)}); }}><Trash2 size={15}/></button></div>)}<button type="button" className="gform-add-option" onClick={()=>updateQuestion(i,{options:[...q.options,'']})}><Plus size={15}/> Add option</button><label className="gform-answer-key"><span>Correct answer</span><select value={String(q.answerKey ?? '')} onChange={e=>updateQuestion(i,{answerKey:e.target.value})}><option value="">Choose correct answer</option>{q.options.filter(Boolean).map((v,j)=><option value={v} key={j}>{v}</option>)}</select></label></div>}
      {q.type==='true_false' && <label className="gform-answer-key"><span>Correct answer</span><select value={String(q.answerKey ?? '')} onChange={e=>updateQuestion(i,{answerKey:e.target.value})}><option value="">Choose answer</option><option value="true">True</option><option value="false">False</option></select></label>}
      {(q.type==='short_answer'||q.type==='essay') && <div className="gform-response-preview">{q.type==='essay'?'Long answer text':'Short answer text'}<span>........................................................................</span></div>}</div><aside className="gform-question-tools"><label><span>Points</span><input type="number" min={0.25} step={0.25} value={q.points} onChange={e=>updateQuestion(i,{points:Number(e.target.value)})}/></label><button type="button" className="gform-icon-button" title="Duplicate question" onClick={()=>setQuestions(old=>[...old.slice(0,i+1),{...q,options:[...q.options]},...old.slice(i+1)])}><Plus size={16}/><small>Duplicate</small></button><button type="button" className="gform-icon-button gform-delete" title="Delete question" disabled={questions.length===1} onClick={()=>{ if (window.confirm('Do you want to delete Question ' + (i + 1) + '? This change will be saved in the draft.')) setQuestions(old=>old.filter((_,j)=>j!==i)); }}><Trash2 size={16}/><small>Delete</small></button></aside></div></article>)}
      <div className="gform-card gform-assignment-card"><div><b>Assign this exam</b><p>Select the classes and students who should receive it.</p></div><div className="teacher-class-grid">{roots.map(root=><label className="teacher-class-option" key={root.id}><input type="checkbox" checked={classIds.includes(root.id)} onChange={e=>{setClassIds(old=>e.target.checked?[...old,root.id]:old.filter(x=>x!==root.id));setStudents([]);setStudentIds([]);}}/><span className="teacher-class-copy"><b>{root.name}</b></span></label>)}</div><button type="button" className="primary" disabled={busy || !classIds.length} onClick={()=>void loadStudents()}>{busy?<RefreshCw size={16}/> : <ClipboardList size={16}/>} Load students</button>{students.length>0&&<div className="gform-student-list">{students.map(s=><label className="teacher-student-option" key={s.id}><input type="checkbox" checked={studentIds.includes(s.id)} onChange={e=>setStudentIds(old=>e.target.checked?[...old,s.id]:old.filter(x=>x!==s.id))}/><span><b>{s.fullName}</b><small>{s.sdmsCode || ''}</small></span></label>)}</div>}</div>
      <div className="gform-card gform-ai-card"><div><b>Import questions from AI</b><p>Paste the AI-generated JSON draft. Review every question and answer before saving.</p></div><textarea rows={5} value={aiJson} onChange={e=>setAiJson(e.target.value)} placeholder='Paste AI JSON draft here…'/><button type="button" className="text-button" onClick={importAiDraft} disabled={!aiJson.trim()}><RefreshCw size={16}/> Import AI questions</button></div>
      <div className="gform-bottom-actions"><button type="button" className="primary" disabled={busy} onClick={()=>void save(false)}><Save size={16}/> Save as draft</button><button type="button" className="primary gform-publish" disabled={busy} onClick={()=>void save(true)}>{busy ? <RefreshCw size={16} className="teacher-action-spin"/> : <Send size={16}/>} {busy ? 'Publishing…' : 'Publish exam'}</button></div>
    </div>}
    {activeTab === 'workspace' && <TeacherAIWorkspace accessToken={accessToken} onUseDraft={useChatDraft} />}
    {activeTab !== 'create' && activeTab !== 'workspace' && <div className="teacher-class-picker"><h3>{activeTab === 'published' ? 'Published Exams' : 'My Exams'}</h3>{exams.filter(ex => activeTab === 'published' ? ex.status === 'published' : true).map(ex => {
      const scheduleState = getExamScheduleState(ex);
      return <div className="teacher-book-row" key={ex.id}>
        <div>
          <b>{ex.title}</b>
          <small>{ex.status === 'published' ? 'Published' : 'Draft'} · {ex.questionCount} questions · {ex.assignedStudents} assigned · {ex.attemptedStudents || 0} started · {ex.submittedStudents || 0} submitted</small>
          <small>Starts: {formatExamSchedule(ex.startsAt)} · Ends: {formatExamSchedule(ex.endsAt)}</small>
          {ex.status === 'published' && scheduleState === 'expired' && <small role="status" className="error">Expired: the end time has passed. Students can no longer open this exam. Create a new exam with a future schedule to make it available again.</small>}
          {ex.status === 'published' && scheduleState === 'upcoming' && <small role="status" className="muted">Scheduled: students can open this exam when its start time arrives.</small>}
        </div>
        <span>{ex.durationMinutes} min</span>
        {ex.status === 'draft' && <button type="button" className="primary" disabled={busy} onClick={() => void publishExisting(ex)}>{busy ? <RefreshCw size={14} className="teacher-action-spin"/> : <Send size={14}/>} {busy ? 'Publishing…' : 'Publish'}</button>}
      </div>;
    })}{!exams.filter(ex => activeTab === 'published' ? ex.status === 'published' : true).length&&<p className="muted">{activeTab === 'published' ? 'No published exams yet.' : 'No exams created yet.'}</p>}</div>}
  </section>;
}

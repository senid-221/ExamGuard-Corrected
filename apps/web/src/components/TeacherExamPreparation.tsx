import { useEffect, useMemo, useState } from 'react';
import { BookOpen, Users, Shuffle, RefreshCw } from 'lucide-react';

type Subject = { id: string; name: string; code: string | null };
type SchoolClass = { id: string; name: string; grade: number; section: string | null; parentId: string | null; studentCount: number };
type Student = { id: string; fullName: string; sdmsCode: string | null; classId: string };

const API = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

export function TeacherExamPreparation({ accessToken }: { accessToken: string }) {
  const [institution, setInstitution] = useState<{ id: string; name: string } | null>(null);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [subjectId, setSubjectId] = useState('');
  const [classIds, setClassIds] = useState<string[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [studentIds, setStudentIds] = useState<string[]>([]);
  const [shuffleQuestions, setShuffleQuestions] = useState(true);
  const [shuffleAnswers, setShuffleAnswers] = useState(true);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    fetch(API + '/api/teacher-workspace/options', { headers: { Authorization: 'Bearer ' + accessToken } })
      .then(async response => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || data.error || 'Could not load school subjects and classes.');
        if (!active) return;
        setInstitution(data.institution ?? null);
        setSubjects(data.subjects ?? []);
        setClasses(data.classes ?? []);
        setSubjectId(data.subjects?.[0]?.id ?? '');
      })
      .catch(e => { if (active) setError(e instanceof Error ? e.message : 'Could not load teacher options.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [accessToken]);

  const roots = useMemo(() => classes.filter(item => !item.parentId), [classes]);
  const selectedCount = studentIds.length;

  function toggleClass(id: string) {
    setClassIds(current => current.includes(id) ? current.filter(value => value !== id) : [...current, id]);
    setLoaded(false);
    setStudents([]);
    setStudentIds([]);
  }

  async function loadStudents() {
    if (!classIds.length) {
      setError('Select a class to view its students.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const response = await fetch(API + '/api/teacher-workspace/students', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ classIds })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.error || 'Could not load students for this selection.');
      setStudents(data.students ?? []);
      setStudentIds((data.students ?? []).map((student: Student) => student.id));
      setLoaded(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load students.');
    } finally { setBusy(false); }
  }

  function toggleStudent(id: string) {
    setStudentIds(current => current.includes(id) ? current.filter(value => value !== id) : [...current, id]);
  }

  return <section className="dashboard-module teacher-exam-preparation">
    <div className="module-heading">
      <span className="module-icon"><BookOpen size={19}/></span>
      <div className="module-heading-copy">
        <div className="module-title-line"><h2>Exam preparation</h2></div>
        <p>Select the subjects and classes you teach, then choose the students who will take the exam.</p>
      </div>
    </div>
    {error && <div className="error">{error}</div>}
    {loading ? <p>Loading institution, subjects and classes…</p> : <>
      <div className="teacher-prep-settings">
        <div className="teacher-institution-chip"><span>Institution</span><b>{institution?.name ?? 'Institution not available'}</b></div>
        <label className="teacher-subject-field"><b>Select subject</b>
          {subjects.length > 0 ? <select value={subjectId} onChange={e => { setSubjectId(e.target.value); setLoaded(false); setStudents([]); setStudentIds([]); }}>
            {subjects.map(subject => <option key={subject.id} value={subject.id}>{subject.name}{subject.code ? ' (' + subject.code + ')' : ''}</option>)}
          </select> : <div className="teacher-subject-empty"><BookOpen size={18}/><span><b>No subjects have been added yet</b><small>Ask your Institution Admin to add subjects to this institution. They will appear here automatically.</small></span></div>}
        </label>
      </div>
      <div className="teacher-class-picker">
        <div className="teacher-class-picker-heading"><div><h3>Choose classes you teach</h3><p>Select one or more classes. You can select a full class or individual streams.</p></div><span>{classIds.length} selected</span></div>
        <div className="teacher-class-grid">
          {roots.map(root => {
            const children = classes.filter(item => item.parentId === root.id);
            return <div className="teacher-class-card" key={root.id}>
              <label className="teacher-class-option teacher-class-parent">
                <input type="checkbox" checked={classIds.includes(root.id)} onChange={() => toggleClass(root.id)}/>
                <span className="teacher-class-copy"><b>{root.name}</b><small>{root.studentCount} students · Main class</small></span>
              </label>
              {children.length > 0 && <div className="teacher-subclass-list">{children.map(child => <label className="teacher-class-option teacher-subclass-option" key={child.id}>
                <input type="checkbox" checked={classIds.includes(child.id)} onChange={() => toggleClass(child.id)}/>
                <span className="teacher-class-copy"><b>{child.name}</b><small>{child.studentCount} students</small></span>
              </label>)}</div>}
            </div>;
          })}
        </div>
        {roots.length === 0 && <div className="teacher-classes-empty"><Users size={20}/><span><b>No classes found</b><small>Classes created by your institution will appear here.</small></span></div>}
      </div>
      <button type="button" className="primary" onClick={() => void loadStudents()} disabled={busy || !classIds.length}>
        {busy ? <><RefreshCw size={16}/> Loading students…</> : <><Users size={16}/> Show students</>}
      </button>
      {loaded && <div className="teacher-student-selection">
        <div className="module-heading">
          <div><h3>Students for this examination</h3><p>{selectedCount} of {students.length} students selected</p></div>
          <button className="text-button" onClick={() => setStudentIds(studentIds.length === students.length ? [] : students.map(student => student.id))}>
            {studentIds.length === students.length ? 'Deselect all' : 'Select all'}
          </button>
        </div>
        {students.map(student => <label className="teacher-student-option" key={student.id}>
          <input type="checkbox" checked={studentIds.includes(student.id)} onChange={() => toggleStudent(student.id)}/>
          <span><b>{student.fullName}</b><small>{student.sdmsCode || 'No SDMS code'}</small></span>
        </label>)}
        {students.length === 0 && <p>No students were found in the selected classes.</p>}
      </div>}
      <div className="teacher-shuffle-options">
        <h3><Shuffle size={17}/> Question and answer order</h3>
        <label><input type="checkbox" checked={shuffleQuestions} onChange={e => setShuffleQuestions(e.target.checked)}/> Shuffle questions</label>
        <label><input type="checkbox" checked={shuffleAnswers} onChange={e => setShuffleAnswers(e.target.checked)}/> Shuffle answer options</label>
      </div>
      <p className="muted">Institution and student records are loaded only from the institution attached to your secure login.</p>
    </>}
  </section>;
}

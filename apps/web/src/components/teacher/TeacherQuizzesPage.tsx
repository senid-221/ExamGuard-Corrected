import { useState } from 'react';
import {
  ArrowUpRight,
  LoaderCircle,
  Plus,
  Save,
  Send,
  Sparkles,
  Trash2
} from 'lucide-react';
import {
  QUESTION_TYPE_LABELS,
  type ExamQuestion,
  type QuestionType,
  type QuizDraft
} from '../../teacher/types';
import {
  calculateTotalPoints,
  createEmptyQuestion,
  duplicateQuestion,
  makeId,
  moveQuestion,
  normalizeRawQuestion
} from '../../teacher/utils';
import { normalizeSubjectForClass } from '../../teacher/curriculum';
import { studioPostJson } from '../../teacher/studioFetch';
import { ClassLevelSelect, SubjectSelect } from './CurriculumSelects';
import { ExamFormCardEditor } from './ExamFormCardEditor';
import { ExamFormPreview } from './ExamFormPreview';
import { useTeacherFeedback } from './TeacherFeedbackContext';

const QUIZ_TYPES: QuestionType[] = ['mcq', 'true_false', 'fill_blank', 'short_answer'];

function createBlankQuiz(): QuizDraft {
  return {
    id: makeId('quiz'),
    title: 'New Quiz',
    subject: 'Biology',
    classLevel: 'S4',
    topic: '',
    durationMinutes: 15,
    status: 'draft',
    questions: [createEmptyQuestion('mcq', 'Quiz')],
    updatedAt: new Date().toISOString()
  };
}

export function TeacherQuizzesPage({
  accessToken,
  quizzes,
  onSaveQuizzes,
  onConvertToExam
}: {
  accessToken: string;
  quizzes: QuizDraft[];
  onSaveQuizzes: (next: QuizDraft[]) => void;
  onConvertToExam: (quiz: QuizDraft) => void;
}) {
  const [selectedId, setSelectedId] = useState<string>(quizzes[0]?.id ?? '');
  const [draft, setDraft] = useState<QuizDraft>(() => quizzes[0] ?? createBlankQuiz());
  const [activeQId, setActiveQId] = useState<string | null>(draft.questions[0]?.id ?? null);
  const [tab, setTab] = useState<'edit' | 'preview'>('edit');
  const [aiCount, setAiCount] = useState(5);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const { confirm, notify } = useTeacherFeedback();

  const selectQuiz = (q: QuizDraft) => {
    setSelectedId(q.id);
    setDraft(q);
    setActiveQId(q.questions[0]?.id ?? null);
    setTab('edit');
    setFeedback(null);
  };

  const handleNew = async () => {
    if (draft.title.trim() && draft.title !== 'New Quiz') {
      const ok = await confirm({
        title: 'Do you want to start a new quiz?',
        message: 'Unsaved changes to the current quiz may be lost.',
        confirmLabel: 'Yes, create new',
        tone: 'primary'
      });
      if (!ok) return;
    }
    const fresh = createBlankQuiz();
    setSelectedId(fresh.id);
    setDraft(fresh);
    setActiveQId(fresh.questions[0]?.id ?? null);
    setTab('edit');
    setFeedback(null);
    notify('New quiz created', 'info');
  };

  const saveQuiz = async (statusOverride?: 'draft' | 'published') => {
    if (!draft.title.trim()) {
      setFeedback({ kind: 'error', text: 'Enter a quiz title.' });
      notify('Enter a quiz title.', 'error');
      return;
    }
    if (statusOverride === 'published') {
      const ok = await confirm({
        title: `Do you want to publish "${draft.title}"?`,
        message: `${draft.questions.length} quiz questions will be marked as published.`,
        confirmLabel: 'Yes, publish',
        tone: 'primary'
      });
      if (!ok) return;
    }
    const next: QuizDraft = {
      ...draft,
      status: statusOverride ?? draft.status,
      updatedAt: new Date().toISOString()
    };
    const exists = quizzes.some((x) => x.id === next.id);
    const list = exists ? quizzes.map((x) => (x.id === next.id ? next : x)) : [next, ...quizzes];
    onSaveQuizzes(list);
    setDraft(next);
    setSelectedId(next.id);
    const msg = statusOverride === 'published' ? `"${next.title}" published` : 'Quiz saved';
    setFeedback({ kind: 'success', text: msg });
    notify(msg, 'success');
  };

  const deleteQuiz = async () => {
    const ok = await confirm({
      title: `Do you want to delete "${draft.title || 'this quiz'}"?`,
      message: 'This action cannot be undone.',
      confirmLabel: 'Yes, delete',
      tone: 'danger'
    });
    if (!ok) return;
    const deletedTitle = draft.title || 'Quiz';
    const list = quizzes.filter((x) => x.id !== draft.id);
    onSaveQuizzes(list);
    if (list[0]) selectQuiz(list[0]);
    else {
      const fresh = createBlankQuiz();
      setSelectedId(fresh.id);
      setDraft(fresh);
      setActiveQId(fresh.questions[0]?.id ?? null);
      setTab('edit');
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
    if (draft.questions.some((q) => q.prompt.trim().length > 0)) {
      const ok = await confirm({
        title: 'Do you want to replace the current quiz questions?',
        message: 'AI will generate a new set of questions for this topic.',
        confirmLabel: 'Yes, generate',
        tone: 'primary'
      });
      if (!ok) return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const data = await studioPostJson<{ quiz?: { title?: string; questions?: any[] } }>(
        '/api/teacher-studio/generate-quiz',
        accessToken,
        {
          subject: draft.subject || 'General',
          classLevel: draft.classLevel || 'S4',
          topic: draft.topic || draft.title,
          questionCount: aiCount,
          difficulty: 'Balanced',
          language: 'English'
        },
        'Could not generate quiz.'
      );
      const rawQs = Array.isArray(data.quiz?.questions) ? data.quiz.questions : [];
      const questions = rawQs.map((item: Partial<ExamQuestion>) => normalizeRawQuestion({ ...item, section: 'Quiz' }));
      setDraft({
        ...draft,
        title: String(data.quiz?.title || draft.title),
        questions
      });
      setActiveQId(questions[0]?.id ?? null);
      const msg = `${questions.length} quiz questions ready.`;
      setFeedback({ kind: 'success', text: msg });
      notify(msg, 'success');
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not generate quiz.';
      setFeedback({ kind: 'error', text: msg });
      notify(msg, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="tg-split">
      <aside className="tg-list-panel" aria-label="Saved quizzes">
        <div className="tg-list-head">
          <strong style={{ fontSize: 13.5 }}>Quizzes ({quizzes.length})</strong>
          <button type="button" className="tg-btn tg-btn-primary" style={{ minHeight: 32, padding: '4px 10px' }} onClick={handleNew}>
            <Plus size={14} /> New
          </button>
        </div>
        {quizzes.length === 0 ? (
          <div className="tg-empty" style={{ padding: 24 }}>
            <span className="tg-meta">No quizzes yet</span>
          </div>
        ) : (
          quizzes.map((q) => (
            <button
              key={q.id}
              type="button"
              className={selectedId === q.id ? 'tg-list-item active' : 'tg-list-item'}
              onClick={() => selectQuiz(q)}
            >
              <strong>{q.title}</strong>
              <span>{q.classLevel} · {q.questions.length} questions · {q.status === 'published' ? 'Published' : 'Draft'}</span>
            </button>
          ))
        )}
      </aside>

      <div className="tg-stack">
        <div className="tg-row-between">
          <div className="tg-tabs">
            <button type="button" className={tab === 'edit' ? 'tg-tab active' : 'tg-tab'} onClick={() => setTab('edit')}>Questions</button>
            <button type="button" className={tab === 'preview' ? 'tg-tab active' : 'tg-tab'} onClick={() => setTab('preview')}>Preview</button>
          </div>
          <div className="tg-row">
            <button type="button" className="tg-btn tg-btn-outline" onClick={() => onConvertToExam(draft)}>
              <ArrowUpRight size={15} /> To Exam
            </button>
            <button type="button" className="tg-btn tg-btn-outline" onClick={() => saveQuiz('draft')}>
              <Save size={15} /> Save
            </button>
          </div>
        </div>

        {feedback && (
          <div className={`tg-alert ${feedback.kind === 'error' ? 'tg-alert-error' : 'tg-alert-success'}`} role="status">
            <span>{feedback.text}</span>
            <button type="button" className="tg-btn tg-btn-ghost" onClick={() => setFeedback(null)}>Dismiss</button>
          </div>
        )}

        {tab === 'edit' ? (
          <div className="tg-stack">
            <section className="tg-form-header">
              <input
                className="tg-form-title-input"
                value={draft.title}
                aria-label="Quiz title"
                placeholder="Quiz title"
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              />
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
                  <label>Topic</label>
                  <input className="tg-input" value={draft.topic} placeholder="Quick topic" onChange={(e) => setDraft({ ...draft, topic: e.target.value })} />
                </div>
                <div className="tg-field">
                  <label>Minutes</label>
                  <input
                    type="number"
                    min={3}
                    max={120}
                    className="tg-input"
                    value={draft.durationMinutes}
                    onChange={(e) => setDraft({ ...draft, durationMinutes: Math.max(3, Number(e.target.value) || 10) })}
                  />
                </div>
              </div>
              <div className="tg-row-between">
                <span className="tg-meta">
                  {draft.questions.length} questions · {calculateTotalPoints(draft.questions)} marks
                </span>
                <div className="tg-row">
                  <label className="tg-meta" htmlFor="tg-quiz-ai-count">Questions</label>
                  <input
                    id="tg-quiz-ai-count"
                    type="number"
                    min={2}
                    max={25}
                    className="tg-points-input"
                    aria-label="AI question count"
                    value={aiCount}
                    onChange={(e) => setAiCount(Math.min(25, Math.max(2, Number(e.target.value) || 5)))}
                  />
                  <button type="button" className="tg-btn tg-btn-outline" disabled={busy} onClick={() => void generateWithAI()}>
                    {busy ? <LoaderCircle size={14} className="spin" /> : <Sparkles size={14} />}
                    {busy ? 'Generating…' : 'Generate Quiz'}
                  </button>
                </div>
              </div>
            </section>

            {draft.questions.map((q, idx) => (
              <ExamFormCardEditor
                key={q.id}
                question={q}
                index={idx}
                total={draft.questions.length}
                isActive={activeQId === q.id}
                onSelect={() => setActiveQId(q.id)}
                onChange={(nextQ) =>
                  setDraft({ ...draft, questions: draft.questions.map((item, i) => (i === idx ? nextQ : item)) })
                }
                onDuplicate={() => {
                  const dup = duplicateQuestion(q);
                  const next = [...draft.questions];
                  next.splice(idx + 1, 0, dup);
                  setDraft({ ...draft, questions: next });
                  setActiveQId(dup.id);
                }}
                onDelete={() =>
                  setDraft({ ...draft, questions: draft.questions.filter((_, i) => i !== idx) })
                }
                onMove={(dir) => setDraft({ ...draft, questions: moveQuestion(draft.questions, idx, dir) })}
              />
            ))}

            <div className="tg-row-between">
              <div className="tg-row">
                {QUIZ_TYPES.map((type) => (
                  <button
                    key={type}
                    type="button"
                    className="tg-btn tg-btn-outline"
                    style={{ minHeight: 34, padding: '6px 11px', fontSize: 12.5 }}
                    onClick={() => {
                      const q = createEmptyQuestion(type, 'Quiz');
                      setDraft({ ...draft, questions: [...draft.questions, q] });
                      setActiveQId(q.id);
                    }}
                  >
                    <Plus size={13} /> {QUESTION_TYPE_LABELS[type]}
                  </button>
                ))}
              </div>
              {quizzes.some((x) => x.id === draft.id) && (
                <button type="button" className="tg-btn tg-btn-danger" onClick={deleteQuiz}>
                  <Trash2 size={14} /> Delete
                </button>
              )}
            </div>
          </div>
        ) : (
          <ExamFormPreview
            title={draft.title}
            subject={draft.subject}
            classLevel={draft.classLevel}
            durationMinutes={draft.durationMinutes}
            questions={draft.questions}
          />
        )}

        <div className="tg-card tg-row-between tg-no-print" style={{ padding: '14px 18px' }}>
          <span className="tg-meta">
            {draft.questions.length} questions · {calculateTotalPoints(draft.questions)} marks · {draft.status === 'published' ? 'Published' : 'Draft'}
          </span>
          <button type="button" className="tg-btn tg-btn-accent" onClick={() => saveQuiz('published')}>
            <Send size={15} /> Publish
          </button>
        </div>
      </div>
    </div>
  );
}

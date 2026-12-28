import { useState } from 'react';
import {
  Download,
  Plus,
  Printer,
  Save,
  Send
} from 'lucide-react';
import {
  QUESTION_TYPE_LABELS,
  type ExamDraft,
  type ExamQuestion,
  type QuestionType
} from '../../teacher/types';
import {
  calculateTotalPoints,
  createEmptyQuestion,
  duplicateQuestion,
  moveQuestion,
  normalizeRawQuestion,
  validateExamDraft
} from '../../teacher/utils';
import { normalizeSubjectForClass } from '../../teacher/curriculum';
import { studioPostJson } from '../../teacher/studioFetch';
import { ClassLevelSelect, SubjectSelect } from './CurriculumSelects';
import { ExamFormCardEditor } from './ExamFormCardEditor';
import { ExamFormPreview } from './ExamFormPreview';
import { useTeacherFeedback } from './TeacherFeedbackContext';

const ADD_TYPES: QuestionType[] = [
  'mcq',
  'checkbox',
  'true_false',
  'short_answer',
  'open',
  'fill_blank',
  'matching'
];

export function TeacherExamsPage({
  accessToken,
  exam,
  onChange,
  onSave,
  onNewExam
}: {
  accessToken: string;
  exam: ExamDraft;
  onChange: (next: ExamDraft) => void;
  onSave: (next: ExamDraft, statusOverride?: 'draft' | 'published') => void;
  onNewExam: () => void;
}) {
  const [tab, setTab] = useState<'questions' | 'settings' | 'preview'>('questions');
  const [activeId, setActiveId] = useState<string | null>(exam.questions[0]?.id ?? null);
  const [refiningId, setRefiningId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const { confirm, notify } = useTeacherFeedback();

  const totalPoints = calculateTotalPoints(exam.questions);

  const addQuestion = (type: QuestionType) => {
    const q = createEmptyQuestion(type);
    const next = { ...exam, questions: [...exam.questions, q], updatedAt: new Date().toISOString() };
    onChange(next);
    setActiveId(q.id);
    setTab('questions');
  };

  const updateQuestion = (idx: number, nextQ: ExamQuestion) => {
    const questions = exam.questions.map((q, i) => (i === idx ? nextQ : q));
    onChange({ ...exam, questions, updatedAt: new Date().toISOString() });
  };

  const handleSave = async (status?: 'draft' | 'published') => {
    const errors = validateExamDraft(exam);
    if (status === 'published' && errors.length > 0) {
      setFeedback({ kind: 'error', text: errors[0] });
      notify(errors[0], 'error');
      return;
    }
    if (!exam.title.trim()) {
      setFeedback({ kind: 'error', text: 'Enter an exam title before saving.' });
      notify('Enter an exam title before saving.', 'error');
      return;
    }
    if (status === 'published') {
      const ok = await confirm({
        title: `Do you want to publish "${exam.title}"?`,
        message: `${exam.questions.length} questions (${totalPoints} marks) will be marked as published.`,
        confirmLabel: 'Yes, publish',
        tone: 'primary'
      });
      if (!ok) return;
    }
    onSave(exam, status);
    const msg = status === 'published' ? `"${exam.title}" published` : 'Draft saved';
    setFeedback({ kind: 'success', text: msg });
    notify(msg, 'success');
  };

  const handleRefine = async (idx: number, action: 'regenerate' | 'harder' | 'easier' | 'rubric' | 'convert_mcq' | 'convert_open' | 'convert_tf') => {
    const q = exam.questions[idx];
    setRefiningId(q.id);
    setFeedback(null);
    try {
      const data = await studioPostJson<{ question: any }>(
        '/api/teacher-studio/refine-question',
        accessToken,
        {
          action,
          subject: exam.subject,
          classLevel: exam.classLevel,
          question: {
            type: q.type,
            prompt: q.prompt || 'General question',
            options: q.options,
            correctAnswer: q.correctAnswer,
            points: q.points,
            rubric: q.rubric
          }
        },
        'AI refinement failed.'
      );
      const normalized = normalizeRawQuestion({ ...data.question, id: q.id, section: q.section });
      updateQuestion(idx, normalized);
      setFeedback({ kind: 'success', text: 'Question updated.' });
      notify(`Question ${idx + 1} updated`, 'success');
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'AI refinement failed.';
      setFeedback({ kind: 'error', text: msg });
      notify(msg, 'error');
    } finally {
      setRefiningId(null);
    }
  };

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(exam, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(exam.title || 'exam').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
    notify('Exam exported as JSON', 'info');
  };

  return (
    <div className="tg-stack">
      <div className="tg-row-between tg-no-print">
        <div className="tg-tabs" role="tablist" aria-label="Exam builder view">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'questions'}
            className={tab === 'questions' ? 'tg-tab active' : 'tg-tab'}
            onClick={() => setTab('questions')}
          >
            Questions
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'settings'}
            className={tab === 'settings' ? 'tg-tab active' : 'tg-tab'}
            onClick={() => setTab('settings')}
          >
            Settings
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'preview'}
            className={tab === 'preview' ? 'tg-tab active' : 'tg-tab'}
            onClick={() => setTab('preview')}
          >
            Preview
          </button>
        </div>

        <div className="tg-row">
          <span className="tg-meta">
            {exam.questions.length} questions · {totalPoints} marks · {exam.status === 'published' ? 'Published' : 'Draft'}
          </span>
          <button type="button" className="tg-btn tg-btn-outline" onClick={onNewExam}>
            <Plus size={15} /> New
          </button>
          <button type="button" className="tg-btn tg-btn-outline" onClick={exportJson}>
            <Download size={15} /> JSON
          </button>
          <button type="button" className="tg-btn tg-btn-outline" onClick={() => window.print()}>
            <Printer size={15} /> Print
          </button>
          <button type="button" className="tg-btn tg-btn-outline" onClick={() => handleSave('draft')}>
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

      {tab === 'questions' && (
        <div className="tg-form-shell">
          <section className="tg-form-header">
            <input
              type="text"
              className="tg-form-title-input"
              value={exam.title}
              aria-label="Exam title"
              placeholder="Exam title"
              onChange={(e) => onChange({ ...exam, title: e.target.value })}
            />
            <div className="tg-grid-3">
              <div className="tg-field">
                <label>Subject</label>
                <SubjectSelect
                  value={exam.subject}
                  classLevel={exam.classLevel}
                  onChange={(next) => onChange({ ...exam, subject: next })}
                />
              </div>
              <div className="tg-field">
                <label>Class</label>
                <ClassLevelSelect
                  value={exam.classLevel}
                  onChange={(nextClass) =>
                    onChange({
                      ...exam,
                      classLevel: nextClass,
                      subject: normalizeSubjectForClass(exam.subject, nextClass)
                    })
                  }
                />
              </div>
              <div className="tg-field">
                <label>Duration (min)</label>
                <input
                  type="number"
                  min={5}
                  max={300}
                  className="tg-input"
                  value={exam.settings.durationMinutes}
                  onChange={(e) =>
                    onChange({
                      ...exam,
                      settings: { ...exam.settings, durationMinutes: Math.max(5, Number(e.target.value) || 60) }
                    })
                  }
                />
              </div>
            </div>
            <textarea
              className="tg-textarea"
              style={{ minHeight: 54 }}
              value={exam.instructions}
              aria-label="Exam instructions"
              placeholder="Instructions"
              onChange={(e) => onChange({ ...exam, instructions: e.target.value })}
            />
          </section>

          {exam.questions.map((q, idx) => (
            <ExamFormCardEditor
              key={q.id}
              question={q}
              index={idx}
              total={exam.questions.length}
              isActive={activeId === q.id}
              refining={refiningId === q.id}
              onSelect={() => setActiveId(q.id)}
              onChange={(nextQ) => updateQuestion(idx, nextQ)}
              onDuplicate={() => {
                const dup = duplicateQuestion(q);
                const next = [...exam.questions];
                next.splice(idx + 1, 0, dup);
                onChange({ ...exam, questions: next });
                setActiveId(dup.id);
              }}
              onDelete={() => {
                const next = exam.questions.filter((_, i) => i !== idx);
                onChange({ ...exam, questions: next });
              }}
              onMove={(dir) => {
                onChange({ ...exam, questions: moveQuestion(exam.questions, idx, dir) });
              }}
              onRefine={(action) => void handleRefine(idx, action)}
            />
          ))}

          <div className="tg-add-bar tg-no-print">
            <span className="tg-meta" style={{ marginRight: 4 }}>Add:</span>
            {ADD_TYPES.map((type) => (
              <button
                key={type}
                type="button"
                className="tg-btn tg-btn-outline"
                style={{ minHeight: 34, padding: '6px 11px', fontSize: 12.5 }}
                onClick={() => addQuestion(type)}
              >
                <Plus size={13} /> {QUESTION_TYPE_LABELS[type]}
              </button>
            ))}
          </div>
        </div>
      )}

      {tab === 'settings' && (
        <div className="tg-form-shell">
          <div className="tg-card tg-stack">
            <h2 className="tg-section-title">Exam Settings</h2>
            <div className="tg-grid-3">
              <div className="tg-field">
                <label>Duration (minutes)</label>
                <input
                  type="number"
                  min={5}
                  max={300}
                  className="tg-input"
                  value={exam.settings.durationMinutes}
                  onChange={(e) =>
                    onChange({
                      ...exam,
                      settings: { ...exam.settings, durationMinutes: Math.max(5, Number(e.target.value) || 60) }
                    })
                  }
                />
              </div>
              <div className="tg-field">
                <label>Pass mark (%)</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  className="tg-input"
                  value={exam.settings.passingScorePercent}
                  onChange={(e) =>
                    onChange({
                      ...exam,
                      settings: { ...exam.settings, passingScorePercent: Math.min(100, Math.max(0, Number(e.target.value) || 0)) }
                    })
                  }
                />
              </div>
              <div className="tg-field">
                <label>Allowed attempts</label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  className="tg-input"
                  value={exam.settings.attemptsAllowed}
                  onChange={(e) =>
                    onChange({
                      ...exam,
                      settings: { ...exam.settings, attemptsAllowed: Math.max(1, Number(e.target.value) || 1) }
                    })
                  }
                />
              </div>
            </div>

            <div className="tg-grid-2">
              <div className="tg-field">
                <label>Scheduled date</label>
                <input
                  type="date"
                  className="tg-input"
                  value={exam.settings.scheduledDate}
                  onChange={(e) =>
                    onChange({
                      ...exam,
                      settings: { ...exam.settings, scheduledDate: e.target.value }
                    })
                  }
                />
              </div>
            </div>

            <div className="tg-stack" style={{ gap: 12, paddingTop: 8, borderTop: '1px solid #f1f5f9' }}>
              {(
                [
                  ['shuffleQuestions', 'Shuffle questions'],
                  ['shuffleOptions', 'Shuffle answer options'],
                  ['showResultsImmediately', 'Show marks after submit'],
                  ['requireFullscreen', 'Require fullscreen mode'],
                  ['requireCameraCheck', 'Require camera check']
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="tg-toggle-inline" style={{ fontSize: 13.5 }}>
                  <input
                    type="checkbox"
                    className="tg-option-pick"
                    checked={exam.settings[key]}
                    onChange={(e) =>
                      onChange({
                        ...exam,
                        settings: { ...exam.settings, [key]: e.target.checked }
                      })
                    }
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'preview' && (
        <ExamFormPreview
          title={exam.title}
          subject={exam.subject}
          classLevel={exam.classLevel}
          durationMinutes={exam.settings.durationMinutes}
          instructions={exam.instructions}
          questions={exam.questions}
        />
      )}

      <div className="tg-form-shell tg-no-print" style={{ paddingTop: 6 }}>
        <div className="tg-card tg-row-between" style={{ padding: '14px 18px' }}>
          <span className="tg-meta">
            {exam.questions.length} questions · {totalPoints} marks · {exam.status === 'published' ? 'Published' : 'Draft'}
          </span>
          <button type="button" className="tg-btn tg-btn-accent" onClick={() => handleSave('published')}>
            <Send size={15} /> Publish
          </button>
        </div>
      </div>
    </div>
  );
}

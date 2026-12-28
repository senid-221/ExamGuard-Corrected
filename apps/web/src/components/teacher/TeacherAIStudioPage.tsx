import { useRef, useState } from 'react';
import {
  FileText,
  FolderOpen,
  LoaderCircle,
  Save,
  Sparkles,
  Upload
} from 'lucide-react';
import {
  QUESTION_TYPE_LABELS,
  type ExamDraft,
  type QuestionType
} from '../../teacher/types';
import {
  calculateTotalPoints,
  countQuestionsByType,
  duplicateQuestion,
  moveQuestion,
  normalizeImportedExam,
  normalizeRawQuestion
} from '../../teacher/utils';
import { normalizeSubjectForClass } from '../../teacher/curriculum';
import { studioPostJson } from '../../teacher/studioFetch';
import { ClassLevelSelect, SubjectSelect } from './CurriculumSelects';
import { ExamFormCardEditor } from './ExamFormCardEditor';
import { useTeacherFeedback } from './TeacherFeedbackContext';

const COUNT_FIELDS: Array<[QuestionType, string]> = [
  ['mcq', 'Multiple Choice'],
  ['true_false', 'True / False'],
  ['checkbox', 'Checkboxes'],
  ['short_answer', 'Short Answer'],
  ['fill_blank', 'Fill in Blank'],
  ['matching', 'Matching'],
  ['open', 'Open Question']
];

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.readAsDataURL(file);
  });
}

export function TeacherAIStudioPage({
  accessToken,
  onSaveExam,
  onOpenInBuilder
}: {
  accessToken: string;
  onSaveExam: (exam: ExamDraft) => void;
  onOpenInBuilder: (exam: ExamDraft) => void;
}) {
  const [mode, setMode] = useState<'scratch' | 'import'>('scratch');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Scratch generator state
  const [subject, setSubject] = useState('Biology');
  const [classLevel, setClassLevel] = useState('S4');
  const { notify } = useTeacherFeedback();
  const [topic, setTopic] = useState('');
  const [curriculum, setCurriculum] = useState('Rwanda CBC');
  const [difficulty, setDifficulty] = useState<'Easy' | 'Balanced' | 'Challenging'>('Balanced');
  const [bloomLevel, setBloomLevel] = useState('Mixed');
  const [language, setLanguage] = useState('English');
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [instructions, setInstructions] = useState('');
  const [counts, setCounts] = useState<Record<QuestionType, number>>({
    mcq: 4,
    checkbox: 1,
    true_false: 3,
    short_answer: 2,
    open: 2,
    fill_blank: 1,
    matching: 0
  });

  // Document import state
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [importNotes, setImportNotes] = useState('');
  const [importLanguage, setImportLanguage] = useState('Auto');

  // Generated/Imported editable form
  const [resultExam, setResultExam] = useState<ExamDraft | null>(null);
  const [activeQId, setActiveQId] = useState<string | null>(null);
  const [refiningId, setRefiningId] = useState<string | null>(null);

  const handleGenerate = async () => {
    if (!topic.trim()) {
      setError('Enter a topic to generate questions.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const data = await studioPostJson<{ exam: any }>(
        '/api/teacher-studio/generate-exam',
        accessToken,
        {
          subject,
          classLevel,
          topic,
          curriculum,
          difficulty,
          bloomLevel,
          language,
          durationMinutes,
          instructions,
          counts
        },
        'Could not generate exam.'
      );
      const normalized = normalizeImportedExam(data.exam, 'ai_scratch');
      setResultExam(normalized);
      setActiveQId(normalized.questions[0]?.id ?? null);
      const msg = `${normalized.questions.length} questions generated.`;
      setNotice(msg);
      notify(msg, 'success');
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not generate exam.';
      setError(msg);
      notify(msg, 'error');
    } finally {
      setBusy(false);
    }
  };

  const acceptFile = (file?: File) => {
    if (!file) return;
    const ok = /\.(pdf|docx|txt|md)$/i.test(file.name);
    if (!ok) {
      setError('Supported files: PDF (.pdf), Word (.docx), or text (.txt, .md).');
      return;
    }
    setSelectedFile(file);
    setError('');
  };

  const handleImport = async () => {
    if (!selectedFile) {
      setError('Choose a PDF or DOCX exam file first.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const base64Data = await fileToBase64(selectedFile);
      const data = await studioPostJson<{ exam: any }>(
        '/api/teacher-studio/import-exam-document',
        accessToken,
        {
          fileName: selectedFile.name,
          mimeType: selectedFile.type || 'application/octet-stream',
          base64Data,
          subject,
          classLevel,
          language: importLanguage,
          notes: importNotes
        },
        'Could not import exam document.'
      );
      const normalized = normalizeImportedExam(data.exam, 'ai_import', selectedFile.name);
      setResultExam(normalized);
      setActiveQId(normalized.questions[0]?.id ?? null);
      const msg = `${normalized.questions.length} questions extracted from ${selectedFile.name}.`;
      setNotice(msg);
      notify(msg, 'success');
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not import exam document.';
      setError(msg);
      notify(msg, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRefine = async (
    idx: number,
    action: 'regenerate' | 'harder' | 'easier' | 'rubric' | 'convert_mcq' | 'convert_open' | 'convert_tf'
  ) => {
    if (!resultExam) return;
    const q = resultExam.questions[idx];
    setRefiningId(q.id);
    setError('');
    try {
      const data = await studioPostJson<{ question: any }>(
        '/api/teacher-studio/refine-question',
        accessToken,
        {
          action,
          subject: resultExam.subject,
          classLevel: resultExam.classLevel,
          question: {
            type: q.type,
            prompt: q.prompt,
            options: q.options,
            correctAnswer: q.correctAnswer,
            points: q.points,
            rubric: q.rubric
          }
        },
        'AI refinement failed.'
      );
      const updated = normalizeRawQuestion({ ...data.question, id: q.id, section: q.section });
      setResultExam({
        ...resultExam,
        questions: resultExam.questions.map((item, i) => (i === idx ? updated : item))
      });
      notify(`Question ${idx + 1} updated`, 'success');
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'AI refinement failed.';
      setError(msg);
      notify(msg, 'error');
    } finally {
      setRefiningId(null);
    }
  };

  const typeSummary = resultExam ? countQuestionsByType(resultExam.questions) : {};

  return (
    <div className="tg-stack">
      <div className="tg-row-between">
        <div className="tg-tabs" role="tablist" aria-label="AI Studio mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'scratch'}
            className={mode === 'scratch' ? 'tg-tab active' : 'tg-tab'}
            onClick={() => setMode('scratch')}
          >
            From Scratch
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'import'}
            className={mode === 'import' ? 'tg-tab active' : 'tg-tab'}
            onClick={() => setMode('import')}
          >
            Import PDF / DOCX
          </button>
        </div>

        {resultExam && (
          <div className="tg-row">
            <button type="button" className="tg-btn tg-btn-outline" onClick={() => {
              onSaveExam(resultExam);
              setNotice('Saved to My Exams.');
              notify('Draft saved to My Exams', 'success');
            }}>
              <Save size={15} /> Save Draft
            </button>
            <button type="button" className="tg-btn tg-btn-accent" onClick={() => onOpenInBuilder(resultExam)}>
              <FolderOpen size={15} /> Open in Builder
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="tg-alert tg-alert-error" role="alert">
          <span>{error}</span>
          <button type="button" className="tg-btn tg-btn-ghost" onClick={() => setError('')}>Dismiss</button>
        </div>
      )}
      {notice && (
        <div className="tg-alert tg-alert-success" role="status">
          <span>{notice}</span>
          <button type="button" className="tg-btn tg-btn-ghost" onClick={() => setNotice('')}>Dismiss</button>
        </div>
      )}

      {mode === 'scratch' ? (
        <section className="tg-card tg-stack">
          <div className="tg-grid-4">
            <div className="tg-field">
              <label>Subject</label>
              <SubjectSelect value={subject} classLevel={classLevel} onChange={setSubject} />
            </div>
            <div className="tg-field">
              <label>Class</label>
              <ClassLevelSelect
                value={classLevel}
                onChange={(nextClass) => {
                  setClassLevel(nextClass);
                  setSubject((prev) => normalizeSubjectForClass(prev, nextClass));
                }}
              />
            </div>
            <div className="tg-field">
              <label>Curriculum</label>
              <input className="tg-input" value={curriculum} onChange={(e) => setCurriculum(e.target.value)} />
            </div>
            <div className="tg-field">
              <label>Duration (min)</label>
              <input
                type="number"
                min={5}
                max={300}
                className="tg-input"
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(Math.max(5, Number(e.target.value) || 60))}
              />
            </div>
          </div>

          <div className="tg-grid-3">
            <div className="tg-field">
              <label>Difficulty</label>
              <select className="tg-select" value={difficulty} onChange={(e) => setDifficulty(e.target.value as any)}>
                <option value="Easy">Easy</option>
                <option value="Balanced">Balanced</option>
                <option value="Challenging">Challenging</option>
              </select>
            </div>
            <div className="tg-field">
              <label>Bloom Level</label>
              <select className="tg-select" value={bloomLevel} onChange={(e) => setBloomLevel(e.target.value)}>
                <option value="Mixed">Mixed</option>
                <option value="Recall & Understand">Recall & Understand</option>
                <option value="Apply & Analyze">Apply & Analyze</option>
                <option value="Evaluate & Create">Evaluate & Create</option>
              </select>
            </div>
            <div className="tg-field">
              <label>Language</label>
              <select className="tg-select" value={language} onChange={(e) => setLanguage(e.target.value)}>
                <option value="English">English</option>
                <option value="Kinyarwanda">Kinyarwanda</option>
                <option value="French">French</option>
              </select>
            </div>
          </div>

          <div className="tg-field">
            <label>Topic / Scope</label>
            <input
              className="tg-input"
              placeholder="e.g. Photosynthesis, Respiration, and Cell Transport"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
            />
          </div>

          <div className="tg-grid-4">
            {COUNT_FIELDS.map(([key, label]) => (
              <div className="tg-field" key={key}>
                <label>{label}</label>
                <input
                  type="number"
                  min={0}
                  max={40}
                  className="tg-input"
                  value={counts[key]}
                  onChange={(e) => setCounts({ ...counts, [key]: Math.max(0, Number(e.target.value) || 0) })}
                />
              </div>
            ))}
          </div>

          <div className="tg-field">
            <label>Instructions (optional)</label>
            <textarea
              className="tg-textarea"
              placeholder="Extra focus, chapters, or marking preferences"
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
            />
          </div>

          <div className="tg-row-between">
            <span className="tg-meta">
              {Object.values(counts).reduce((a, b) => a + b, 0)} questions requested
            </span>
            <button type="button" className="tg-btn tg-btn-accent" disabled={busy} onClick={() => void handleGenerate()}>
              {busy ? <LoaderCircle size={15} className="spin" /> : <Sparkles size={15} />}
              {busy ? 'Generating…' : 'Generate Exam'}
            </button>
          </div>
        </section>
      ) : (
        <section className="tg-card tg-stack">
          <div
            className={dragging ? 'tg-dropzone dragging' : 'tg-dropzone'}
            role="button"
            tabIndex={0}
            aria-label="Upload PDF or DOCX exam file"
            onClick={() => fileRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') fileRef.current?.click();
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              acceptFile(e.dataTransfer.files?.[0]);
            }}
          >
            <input
              ref={fileRef}
              type="file"
              accept=".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
              hidden
              onChange={(e) => acceptFile(e.target.files?.[0])}
            />
            {selectedFile ? <FileText size={32} /> : <Upload size={32} />}
            <strong>{selectedFile ? selectedFile.name : 'Drop PDF or DOCX exam here'}</strong>
            <span className="tg-meta">
              {selectedFile
                ? `${Math.max(1, Math.round(selectedFile.size / 1024))} KB`
                : 'PDF · DOCX · TXT'}
            </span>
          </div>

          <div className="tg-grid-3">
            <div className="tg-field">
              <label>Subject (optional)</label>
              <SubjectSelect
                value={subject}
                classLevel={classLevel}
                allowEmpty
                emptyLabel="Auto-detect"
                onChange={setSubject}
              />
            </div>
            <div className="tg-field">
              <label>Class (optional)</label>
              <ClassLevelSelect
                value={classLevel}
                onChange={(nextClass) => {
                  setClassLevel(nextClass);
                  if (subject) setSubject(normalizeSubjectForClass(subject, nextClass));
                }}
              />
            </div>
            <div className="tg-field">
              <label>Language</label>
              <select className="tg-select" value={importLanguage} onChange={(e) => setImportLanguage(e.target.value)}>
                <option value="Auto">Auto-detect</option>
                <option value="English">English</option>
                <option value="Kinyarwanda">Kinyarwanda</option>
                <option value="French">French</option>
              </select>
            </div>
          </div>

          <div className="tg-field">
            <label>Notes (optional)</label>
            <input
              className="tg-input"
              placeholder="e.g. Keep Section A as MCQ and Section B as Open questions"
              value={importNotes}
              onChange={(e) => setImportNotes(e.target.value)}
            />
          </div>

          <div className="tg-row-between">
            <span className="tg-meta">
              Detects MCQ, Checkboxes, True/False, Fill in Blank, Matching, Short Answer, Open
            </span>
            <button type="button" className="tg-btn tg-btn-accent" disabled={busy || !selectedFile} onClick={() => void handleImport()}>
              {busy ? <LoaderCircle size={15} /> : <Sparkles size={15} />}
              {busy ? 'Converting…' : 'Convert to Form'}
            </button>
          </div>
        </section>
      )}

      {resultExam && (
        <div className="tg-form-shell">
          <div className="tg-form-header">
            <input
              type="text"
              className="tg-form-title-input"
              value={resultExam.title}
              aria-label="Generated exam title"
              onChange={(e) => setResultExam({ ...resultExam, title: e.target.value })}
            />
            <div className="tg-meta">
              {resultExam.questions.length} questions · {calculateTotalPoints(resultExam.questions)} marks
              {Object.entries(typeSummary).map(([type, count]) => (
                <span key={type}> · {count} {QUESTION_TYPE_LABELS[type as QuestionType]}</span>
              ))}
            </div>
          </div>

          {resultExam.questions.map((q, idx) => (
            <ExamFormCardEditor
              key={q.id}
              question={q}
              index={idx}
              total={resultExam.questions.length}
              isActive={activeQId === q.id}
              refining={refiningId === q.id}
              onSelect={() => setActiveQId(q.id)}
              onChange={(nextQ) =>
                setResultExam({
                  ...resultExam,
                  questions: resultExam.questions.map((item, i) => (i === idx ? nextQ : item))
                })
              }
              onDuplicate={() => {
                const dup = duplicateQuestion(q);
                const next = [...resultExam.questions];
                next.splice(idx + 1, 0, dup);
                setResultExam({ ...resultExam, questions: next });
                setActiveQId(dup.id);
              }}
              onDelete={() =>
                setResultExam({
                  ...resultExam,
                  questions: resultExam.questions.filter((_, i) => i !== idx)
                })
              }
              onMove={(dir) =>
                setResultExam({
                  ...resultExam,
                  questions: moveQuestion(resultExam.questions, idx, dir)
                })
              }
              onRefine={(action) => void handleRefine(idx, action)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

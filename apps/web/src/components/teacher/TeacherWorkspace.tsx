import { useState } from 'react';
import { Plus, Sparkles } from 'lucide-react';
import type { ExamDraft, LessonPlan, QuizDraft, SchoolReport } from '../../teacher/types';
import { teacherStorage } from '../../teacher/storage';
import { convertQuizToExam, createEmptyQuestion, duplicateQuestion, makeId } from '../../teacher/utils';
import { AIAutoMarkingPanel } from '../AIAutoMarkingPanel';
import { IdentityReviewPanel } from '../IdentityReviewPanel';
import { MarksExportPanel } from '../MarksExportPanel';
import { ProctorSignalsPanel } from '../ProctorSignalsPanel';
import { TeacherBookLibrary } from '../TeacherBookLibrary';
import { TeacherClassesWorkspace } from '../TeacherClassesWorkspace';
import { TeacherLiveExamCenter } from '../TeacherLiveExamCenter';
import { TeacherAIStudioPage } from './TeacherAIStudioPage';
import { TeacherExamsPage } from './TeacherExamsPage';
import { TeacherFeedbackProvider, useTeacherFeedback } from './TeacherFeedbackContext';
import { TeacherLessonPlansPage } from './TeacherLessonPlansPage';
import { TeacherMyExamsPage } from './TeacherMyExamsPage';
import { TeacherOverviewPage } from './TeacherOverviewPage';
import { TeacherQuizzesPage } from './TeacherQuizzesPage';
import { TeacherReportsPage } from './TeacherReportsPage';
import { TeacherShell, type TeacherPageId } from './TeacherShell';

function createBlankExam(): ExamDraft {
  const now = new Date().toISOString();
  return {
    id: makeId('exam'),
    title: 'Untitled Exam',
    subject: 'Biology',
    classLevel: 'S4',
    instructions: '',
    status: 'draft',
    source: 'manual',
    settings: {
      durationMinutes: 60,
      passingScorePercent: 50,
      shuffleQuestions: false,
      shuffleOptions: false,
      showResultsImmediately: false,
      requireFullscreen: true,
      requireCameraCheck: true,
      attemptsAllowed: 1,
      scheduledDate: ''
    },
    questions: [createEmptyQuestion('mcq')],
    createdAt: now,
    updatedAt: now
  };
}

function resolvePage(pathname: string): TeacherPageId {
  if (pathname.endsWith('/exams')) return 'exams';
  if (pathname.endsWith('/ai-studio')) return 'ai-studio';
  if (pathname.endsWith('/my-exams') || pathname.endsWith('/published-exams')) return 'my-exams';
  if (pathname.endsWith('/lesson-plans')) return 'lesson-plans';
  if (pathname.endsWith('/quizzes')) return 'quizzes';
  if (pathname.endsWith('/reports')) return 'reports';
  if (pathname.endsWith('/classes')) return 'classes';
  if (pathname.endsWith('/live-exams')) return 'live-exams';
  if (pathname.endsWith('/ai-marking')) return 'ai-marking';
  if (pathname.endsWith('/identity-review')) return 'identity-review';
  if (pathname.endsWith('/proctor-signals')) return 'proctor-signals';
  if (pathname.endsWith('/marks-export')) return 'marks-export';
  if (pathname.endsWith('/resources')) return 'resources';
  return 'dashboard';
}

export function TeacherWorkspace(props: {
  accessToken: string;
  fullName: string;
  pathname: string;
  onNavigate: (path: string) => void;
  onLogout: () => void;
}) {
  return (
    <TeacherFeedbackProvider>
      <TeacherWorkspaceInner {...props} />
    </TeacherFeedbackProvider>
  );
}

function TeacherWorkspaceInner({
  accessToken,
  fullName,
  pathname,
  onNavigate,
  onLogout
}: {
  accessToken: string;
  fullName: string;
  pathname: string;
  onNavigate: (path: string) => void;
  onLogout: () => void;
}) {
  const { confirm, notify } = useTeacherFeedback();
  const activePage = resolvePage(pathname);
  const [exams, setExams] = useState<ExamDraft[]>(() => teacherStorage.loadExams());
  const [plans, setPlans] = useState<LessonPlan[]>(() => teacherStorage.loadPlans());
  const [quizzes, setQuizzes] = useState<QuizDraft[]>(() => teacherStorage.loadQuizzes());
  const [reports, setReports] = useState<SchoolReport[]>(() => teacherStorage.loadReports());

  const [activeExam, setActiveExam] = useState<ExamDraft>(() => {
    const savedId = teacherStorage.getActiveExamId();
    const initialList = teacherStorage.loadExams();
    const found = savedId ? initialList.find((e) => e.id === savedId) : initialList[0];
    return found ?? createBlankExam();
  });

  const persistExams = (next: ExamDraft[]) => {
    setExams(next);
    teacherStorage.saveExams(next);
  };

  const persistPlans = (next: LessonPlan[]) => {
    setPlans(next);
    teacherStorage.savePlans(next);
  };

  const persistQuizzes = (next: QuizDraft[]) => {
    setQuizzes(next);
    teacherStorage.saveQuizzes(next);
  };

  const persistReports = (next: SchoolReport[]) => {
    setReports(next);
    teacherStorage.saveReports(next);
  };

  const upsertExam = (exam: ExamDraft, statusOverride?: 'draft' | 'published') => {
    const updated: ExamDraft = {
      ...exam,
      status: statusOverride ?? exam.status,
      updatedAt: new Date().toISOString()
    };
    const exists = exams.some((e) => e.id === updated.id);
    const next = exists ? exams.map((e) => (e.id === updated.id ? updated : e)) : [updated, ...exams];
    persistExams(next);
    setActiveExam(updated);
    teacherStorage.setActiveExamId(updated.id);
  };

  const handleOpenExam = async (id: string) => {
    const found = exams.find((e) => e.id === id);
    if (!found) return;
    if (activeExam.id !== found.id) {
      const ok = await confirm({
        title: `Do you want to edit "${found.title}"?`,
        message: 'This will load the selected exam into the Exam Builder.',
        confirmLabel: 'Yes, edit',
        tone: 'primary'
      });
      if (!ok) return;
    }
    setActiveExam(found);
    teacherStorage.setActiveExamId(found.id);
    onNavigate('/teacher/exams');
    notify(`Opened "${found.title}"`, 'info');
  };

  const handleNewExam = async () => {
    const hasContent = activeExam.title.trim() !== 'Untitled Exam' || activeExam.questions.some((q) => q.prompt.trim().length > 0);
    if (activePage === 'exams' && hasContent) {
      const ok = await confirm({
        title: 'Do you want to start a new exam?',
        message: 'Unsaved changes to the current exam may be lost.',
        confirmLabel: 'Yes, create new',
        tone: 'primary'
      });
      if (!ok) return;
    }
    const fresh = createBlankExam();
    setActiveExam(fresh);
    teacherStorage.setActiveExamId(fresh.id);
    onNavigate('/teacher/exams');
    notify('New exam created', 'info');
  };

  const handleOpenInBuilder = async (exam: ExamDraft) => {
    const ok = await confirm({
      title: 'Do you want to open this in Exam Builder?',
      message: `"${exam.title}" will be saved as a draft and loaded into Exam Builder.`,
      confirmLabel: 'Yes, open',
      tone: 'primary'
    });
    if (!ok) return;
    upsertExam(exam, 'draft');
    onNavigate('/teacher/exams');
    notify(`Opened "${exam.title}" in Exam Builder`, 'success');
  };

  const handleDuplicateExam = (id: string) => {
    const source = exams.find((e) => e.id === id);
    if (!source) return;
    const now = new Date().toISOString();
    const copy: ExamDraft = {
      ...source,
      id: makeId('exam'),
      title: `${source.title} (Copy)`,
      status: 'draft',
      questions: source.questions.map((q) => duplicateQuestion(q)),
      createdAt: now,
      updatedAt: now
    };
    persistExams([copy, ...exams]);
    notify(`Duplicated "${source.title}"`, 'success');
  };

  const handleTogglePublish = async (id: string) => {
    const target = exams.find((e) => e.id === id);
    if (!target) return;
    const unpublishing = target.status === 'published';
    const ok = await confirm({
      title: unpublishing
        ? `Do you want to unpublish "${target.title}"?`
        : `Do you want to publish "${target.title}"?`,
      message: unpublishing
        ? 'The exam will move back to drafts.'
        : 'Students assigned to this class will see the published status.',
      confirmLabel: unpublishing ? 'Yes, unpublish' : 'Yes, publish',
      tone: unpublishing ? 'danger' : 'primary'
    });
    if (!ok) return;
    const next = exams.map((e) =>
      e.id === id
        ? { ...e, status: unpublishing ? ('draft' as const) : ('published' as const), updatedAt: new Date().toISOString() }
        : e
    );
    persistExams(next);
    if (activeExam.id === id) {
      const updated = next.find((e) => e.id === id);
      if (updated) setActiveExam(updated);
    }
    notify(unpublishing ? `"${target.title}" moved to drafts` : `"${target.title}" published`, 'success');
  };

  const handleDeleteExam = async (id: string) => {
    const target = exams.find((e) => e.id === id);
    if (!target) return;
    const ok = await confirm({
      title: `Do you want to delete "${target.title}"?`,
      message: 'This action cannot be undone.',
      confirmLabel: 'Yes, delete',
      tone: 'danger'
    });
    if (!ok) return;
    const next = exams.filter((e) => e.id !== id);
    persistExams(next);
    if (activeExam.id === id) {
      setActiveExam(next[0] ?? createBlankExam());
    }
    notify(`Deleted "${target.title}"`, 'success');
  };

  const handleConvertQuizToExam = async (quiz: QuizDraft) => {
    const ok = await confirm({
      title: `Do you want to convert "${quiz.title}" to an exam?`,
      message: 'A draft exam copy will be created and opened in Exam Builder.',
      confirmLabel: 'Yes, convert',
      tone: 'primary'
    });
    if (!ok) return;
    const exam = convertQuizToExam(quiz);
    upsertExam(exam, 'draft');
    onNavigate('/teacher/exams');
    notify(`"${quiz.title}" converted to exam`, 'success');
  };

  const headerAction =
    activePage === 'dashboard' ? (
      <button type="button" className="tg-btn tg-btn-accent" onClick={() => onNavigate('/teacher/ai-studio')}>
        <Sparkles size={15} /> AI Studio
      </button>
    ) : activePage === 'my-exams' ? (
      <button type="button" className="tg-btn tg-btn-primary" onClick={handleNewExam}>
        <Plus size={15} /> New Exam
      </button>
    ) : null;

  return (
    <TeacherShell
      activePage={activePage}
      fullName={fullName}
      onNavigate={onNavigate}
      onLogout={onLogout}
      headerAction={headerAction}
    >
      {activePage === 'dashboard' && (
        <TeacherOverviewPage
          exams={exams}
          plans={plans}
          quizzes={quizzes}
          reports={reports}
          onNavigate={onNavigate}
          onOpenExam={handleOpenExam}
          onNewExam={handleNewExam}
        />
      )}

      {activePage === 'exams' && (
        <TeacherExamsPage
          accessToken={accessToken}
          exam={activeExam}
          onChange={setActiveExam}
          onSave={upsertExam}
          onNewExam={handleNewExam}
        />
      )}

      {activePage === 'ai-studio' && (
        <TeacherAIStudioPage
          accessToken={accessToken}
          onSaveExam={(exam) => upsertExam(exam, 'draft')}
          onOpenInBuilder={handleOpenInBuilder}
        />
      )}

      {activePage === 'my-exams' && (
        <TeacherMyExamsPage
          exams={exams}
          onOpenExam={handleOpenExam}
          onNewExam={handleNewExam}
          onDuplicate={handleDuplicateExam}
          onTogglePublish={handleTogglePublish}
          onDelete={handleDeleteExam}
        />
      )}

      {activePage === 'lesson-plans' && (
        <TeacherLessonPlansPage
          accessToken={accessToken}
          plans={plans}
          onSavePlans={persistPlans}
        />
      )}

      {activePage === 'quizzes' && (
        <TeacherQuizzesPage
          accessToken={accessToken}
          quizzes={quizzes}
          onSaveQuizzes={persistQuizzes}
          onConvertToExam={handleConvertQuizToExam}
        />
      )}

      {activePage === 'reports' && (
        <TeacherReportsPage
          accessToken={accessToken}
          teacherName={fullName}
          reports={reports}
          onSaveReports={persistReports}
        />
      )}

      {activePage === 'classes' && <TeacherClassesWorkspace accessToken={accessToken} />}
      {activePage === 'live-exams' && <TeacherLiveExamCenter accessToken={accessToken} />}
      {activePage === 'ai-marking' && <AIAutoMarkingPanel accessToken={accessToken} />}
      {activePage === 'identity-review' && <IdentityReviewPanel accessToken={accessToken} />}
      {activePage === 'proctor-signals' && <ProctorSignalsPanel accessToken={accessToken} />}
      {activePage === 'marks-export' && <MarksExportPanel accessToken={accessToken} />}
      {activePage === 'resources' && <TeacherBookLibrary accessToken={accessToken} />}
    </TeacherShell>
  );
}

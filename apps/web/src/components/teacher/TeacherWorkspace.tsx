import { useState } from 'react';
import { Plus, Sparkles } from 'lucide-react';
import type { ExamDraft, LessonPlan, QuizDraft, SchoolReport } from '../../teacher/types';
import { teacherStorage } from '../../teacher/storage';
import { convertQuizToExam } from '../../teacher/utils';
import { AIAutoMarkingPanel } from '../AIAutoMarkingPanel';
import { IdentityReviewPanel } from '../IdentityReviewPanel';
import { MarksExportPanel } from '../MarksExportPanel';
import { ProctorSignalsPanel } from '../ProctorSignalsPanel';
import { TeacherBookLibrary } from '../TeacherBookLibrary';
import { TeacherClassesWorkspace } from '../TeacherClassesWorkspace';
import { TeacherDashboardHome } from '../TeacherDashboardHome';
import { TeacherExamBuilder } from '../TeacherExamBuilder';
import { TeacherLiveExamCenter } from '../TeacherLiveExamCenter';
import { TeacherFeedbackProvider, useTeacherFeedback } from './TeacherFeedbackContext';
import { TeacherLessonPlansPage } from './TeacherLessonPlansPage';
import { TeacherQuizzesPage } from './TeacherQuizzesPage';
import { TeacherReportsPage } from './TeacherReportsPage';
import { TeacherShell, type TeacherPageId } from './TeacherShell';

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
  const [plans, setPlans] = useState<LessonPlan[]>(() => teacherStorage.loadPlans());
  const [quizzes, setQuizzes] = useState<QuizDraft[]>(() => teacherStorage.loadQuizzes());
  const [reports, setReports] = useState<SchoolReport[]>(() => teacherStorage.loadReports());
  const [pendingExamDraft, setPendingExamDraft] = useState<ExamDraft | null>(null);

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

  const handleConvertQuizToExam = async (quiz: QuizDraft) => {
    const ok = await confirm({
      title: `Do you want to convert "${quiz.title}" to an exam?`,
      message: 'A copy will open in the database-backed Exam Builder. Select the students who should receive it before publishing.',
      confirmLabel: 'Yes, convert',
      tone: 'primary'
    });
    if (!ok) return;
    setPendingExamDraft(convertQuizToExam(quiz));
    onNavigate('/teacher/exams');
    notify(`"${quiz.title}" copied into Exam Builder`, 'success');
  };

  const headerAction =
    activePage === 'dashboard' ? (
      <button type="button" className="tg-btn tg-btn-accent" onClick={() => onNavigate('/teacher/ai-studio')}>
        <Sparkles size={15} /> AI Studio
      </button>
    ) : activePage === 'my-exams' ? (
      <button type="button" className="tg-btn tg-btn-primary" onClick={() => onNavigate('/teacher/exams')}>
        <Plus size={15} /> New Exam
      </button>
    ) : null;

  const examBuilderTab = pathname.endsWith('/published-exams')
    ? 'published'
    : activePage === 'ai-studio'
      ? 'workspace'
      : activePage === 'my-exams'
        ? 'mine'
        : 'create';

  return (
    <TeacherShell
      activePage={activePage}
      fullName={fullName}
      onNavigate={onNavigate}
      onLogout={onLogout}
      headerAction={headerAction}
    >
      {activePage === 'dashboard' && (
        <TeacherDashboardHome
          accessToken={accessToken}
          fullName={fullName}
          onNavigate={onNavigate}
        />
      )}

      {['exams', 'ai-studio', 'my-exams'].includes(activePage) && (
        <TeacherExamBuilder
          accessToken={accessToken}
          initialTab={examBuilderTab}
          initialDraft={pendingExamDraft}
          onDraftImported={() => setPendingExamDraft(null)}
        />
      )}

      {activePage === 'lesson-plans' && (
        <TeacherLessonPlansPage accessToken={accessToken} plans={plans} onSavePlans={persistPlans} />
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

import { useEffect, useState } from 'react';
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
import { TeacherOverviewPage } from './TeacherOverviewPage';
import { TeacherExamBuilder } from '../TeacherExamBuilder';
import { TeacherLiveExamCenter } from '../TeacherLiveExamCenter';
import { TeacherFeedbackProvider, useTeacherFeedback } from './TeacherFeedbackContext';
import { TeacherLessonPlansPage } from './TeacherLessonPlansPage';
import { TeacherQuizzesPage } from './TeacherQuizzesPage';
import { TeacherReportsPage } from './TeacherReportsPage';
import { TeacherShell, type TeacherPageId } from './TeacherShell';

type WorkspaceResourceType = 'lesson_plan' | 'quiz' | 'report';
type WorkspaceResource = LessonPlan | QuizDraft | SchoolReport;
type ExamOverview = { id: string; title: string; status: string; questionCount: number; totalPoints: number; assignedStudents: number };
const API = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
const RESOURCE_IDS_KEY = 'examguard-workspace-resource-draft-ids';

function readResourceDraftIds(): Record<string, string> {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(RESOURCE_IDS_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function getResourceDraftId(type: WorkspaceResourceType, resourceId: string): string {
  const mapping = readResourceDraftIds();
  const key = type + ':' + resourceId;
  if (!mapping[key]) {
    mapping[key] = window.crypto.randomUUID();
    window.localStorage.setItem(RESOURCE_IDS_KEY, JSON.stringify(mapping));
  }
  return mapping[key];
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
  const [exams, setExams] = useState<ExamOverview[]>([]);
  const [plans, setPlans] = useState<LessonPlan[]>([]);
  const [quizzes, setQuizzes] = useState<QuizDraft[]>([]);
  const [reports, setReports] = useState<SchoolReport[]>([]);
  const [resourcesLoaded, setResourcesLoaded] = useState(false);
  const [pendingExamDraft, setPendingExamDraft] = useState<ExamDraft | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(API + '/api/teacher-exams', {
      headers: { Authorization: 'Bearer ' + accessToken }
    })
      .then(async response => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || data.error || 'Could not load examinations.');
        return Array.isArray(data.exams) ? data.exams : [];
      })
      .then((items: Array<Record<string, unknown>>) => {
        if (cancelled) return;
        setExams(items.map(item => ({
          id: String(item.id),
          title: String(item.title ?? 'Untitled examination'),
          status: String(item.status ?? 'draft'),
          questionCount: Number(item.questionCount ?? 0),
          totalPoints: Number(item.totalPoints ?? 0),
          assignedStudents: Number(item.assignedStudents ?? 0)
        })));
      })
      .catch(error => {
        if (!cancelled) notify(error instanceof Error ? error.message : 'Could not load examinations.', 'error');
      });
    return () => { cancelled = true; };
  }, [accessToken, notify]);

  useEffect(() => {
    let cancelled = false;
    fetch(API + '/api/teacher-workspace/resources', {
      headers: { Authorization: 'Bearer ' + accessToken }
    })
      .then(async response => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || data.error || 'Could not load saved teaching resources.');
        return Array.isArray(data.resources) ? data.resources : [];
      })
      .then((resources: Array<{ draftId: string; payload: { resourceType: WorkspaceResourceType; resourceId: string; item: WorkspaceResource } }>) => {
        if (cancelled) return;
        const mapping = readResourceDraftIds();
        const nextPlans: LessonPlan[] = [];
        const nextQuizzes: QuizDraft[] = [];
        const nextReports: SchoolReport[] = [];
        for (const resource of resources) {
          const payload = resource.payload;
          if (!payload?.resourceType || !payload.resourceId || !payload.item) continue;
          mapping[payload.resourceType + ':' + payload.resourceId] = resource.draftId;
          if (payload.resourceType === 'lesson_plan') nextPlans.push(payload.item as LessonPlan);
          if (payload.resourceType === 'quiz') nextQuizzes.push(payload.item as QuizDraft);
          if (payload.resourceType === 'report') nextReports.push(payload.item as SchoolReport);
        }
        window.localStorage.setItem(RESOURCE_IDS_KEY, JSON.stringify(mapping));
        setPlans(nextPlans);
        setQuizzes(nextQuizzes);
        setReports(nextReports);
        teacherStorage.savePlans(nextPlans);
        teacherStorage.saveQuizzes(nextQuizzes);
        teacherStorage.saveReports(nextReports);
      })
      .catch(error => {
        if (!cancelled) notify(error instanceof Error ? error.message : 'Could not load saved teaching resources.', 'error');
      })
      .finally(() => {
        if (!cancelled) setResourcesLoaded(true);
      });
    return () => { cancelled = true; };
  }, [accessToken, notify]);

  async function syncResourceCollection<T extends WorkspaceResource>(
    type: WorkspaceResourceType,
    next: T[],
    previous: T[]
  ) {
    const headers = { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' };
    const previousById = new Map(previous.map(item => [item.id, item]));
    const nextIds = new Set(next.map(item => item.id));
    const changed = next.filter(item => {
      const old = previousById.get(item.id);
      return !old || JSON.stringify(old) !== JSON.stringify(item);
    });
    const removed = previous.filter(item => !nextIds.has(item.id));
    const operations = [
      ...changed.map(async item => {
        const response = await fetch(API + '/api/teacher-workspace/resources', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            draftId: getResourceDraftId(type, item.id),
            payload: { resourceType: type, resourceId: item.id, item }
          })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || data.error || 'Could not save a teaching resource.');
      }),
      ...removed.map(async item => {
        const draftId = getResourceDraftId(type, item.id);
        const response = await fetch(API + '/api/teacher-workspace/resources/' + draftId, {
          method: 'DELETE',
          headers
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || data.error || 'Could not delete a teaching resource.');
      })
    ];
    await Promise.all(operations);
  }

  const persistPlans = (next: LessonPlan[]) => {
    const previous = plans;
    setPlans(next);
    teacherStorage.savePlans(next);
    void syncResourceCollection('lesson_plan', next, previous).catch(error =>
      notify(error instanceof Error ? error.message : 'Could not save lesson plans to the database.', 'error')
    );
  };

  const persistQuizzes = (next: QuizDraft[]) => {
    const previous = quizzes;
    setQuizzes(next);
    teacherStorage.saveQuizzes(next);
    void syncResourceCollection('quiz', next, previous).catch(error =>
      notify(error instanceof Error ? error.message : 'Could not save quizzes to the database.', 'error')
    );
  };

  const persistReports = (next: SchoolReport[]) => {
    const previous = reports;
    setReports(next);
    teacherStorage.saveReports(next);
    void syncResourceCollection('report', next, previous).catch(error =>
      notify(error instanceof Error ? error.message : 'Could not save reports to the database.', 'error')
    );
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
        <TeacherOverviewPage exams={exams} plans={plans} quizzes={quizzes} reports={reports} onNavigate={onNavigate} onOpenExam={() => onNavigate('/teacher/my-exams')} onNewExam={() => onNavigate('/teacher/exams')} />
      )}

      {['exams', 'ai-studio', 'my-exams'].includes(activePage) && (
        <TeacherExamBuilder
          accessToken={accessToken}
          initialTab={examBuilderTab}
          initialDraft={pendingExamDraft}
          onDraftImported={() => setPendingExamDraft(null)}
        />
      )}

      {activePage === 'lesson-plans' && (resourcesLoaded
        ? <TeacherLessonPlansPage accessToken={accessToken} plans={plans} onSavePlans={persistPlans} />
        : <div className="tg-card">Loading saved lesson plans…</div>)}

      {activePage === 'quizzes' && (resourcesLoaded
        ? <TeacherQuizzesPage accessToken={accessToken} quizzes={quizzes} onSaveQuizzes={persistQuizzes} onConvertToExam={handleConvertQuizToExam} />
        : <div className="tg-card">Loading saved quizzes…</div>)}

      {activePage === 'reports' && (resourcesLoaded
        ? <TeacherReportsPage accessToken={accessToken} teacherName={fullName} reports={reports} onSaveReports={persistReports} />
        : <div className="tg-card">Loading saved reports…</div>)}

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

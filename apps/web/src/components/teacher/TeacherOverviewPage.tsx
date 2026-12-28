import {
  ArrowRight,
  BookOpen,
  ClipboardList,
  FileBarChart2,
  HelpCircle,
  Plus,
  Sparkles,
  Upload
} from 'lucide-react';
import type { LessonPlan, QuizDraft, SchoolReport } from '../../teacher/types';

type ExamOverview = { id: string; title: string; status: string; questionCount: number; totalPoints: number; assignedStudents: number };

export function TeacherOverviewPage({
  exams,
  plans,
  quizzes,
  reports,
  onNavigate,
  onOpenExam,
  onNewExam
}: {
  exams: ExamOverview[];
  plans: LessonPlan[];
  quizzes: QuizDraft[];
  reports: SchoolReport[];
  onNavigate: (path: string) => void;
  onOpenExam: (id: string) => void;
  onNewExam: () => void;
}) {
  const publishedExams = exams.filter((e) => e.status === 'published').length;
  const readyPlans = plans.filter((p) => p.status === 'ready').length;
  const submittedReports = reports.filter((r) => r.status === 'submitted').length;

  return (
    <div className="tg-stack">
      <section className="tg-kpi-grid" aria-label="Workspace summary">
        <button type="button" className="tg-kpi" onClick={() => onNavigate('/teacher/my-exams')}>
          <span className="tg-kpi-label">Exams</span>
          <strong className="tg-kpi-value">{exams.length}</strong>
          <span className="tg-kpi-meta">{publishedExams} published</span>
        </button>

        <button type="button" className="tg-kpi" onClick={() => onNavigate('/teacher/lesson-plans')}>
          <span className="tg-kpi-label">Lesson Plans</span>
          <strong className="tg-kpi-value">{plans.length}</strong>
          <span className="tg-kpi-meta">{readyPlans} ready</span>
        </button>

        <button type="button" className="tg-kpi" onClick={() => onNavigate('/teacher/quizzes')}>
          <span className="tg-kpi-label">Quizzes</span>
          <strong className="tg-kpi-value">{quizzes.length}</strong>
          <span className="tg-kpi-meta">
            {quizzes.filter((q) => q.status === 'published').length} published
          </span>
        </button>

        <button type="button" className="tg-kpi" onClick={() => onNavigate('/teacher/reports')}>
          <span className="tg-kpi-label">Reports</span>
          <strong className="tg-kpi-value">{reports.length}</strong>
          <span className="tg-kpi-meta">{submittedReports} submitted</span>
        </button>
      </section>

      <section className="tg-quick-grid" aria-label="Quick actions">
        <button type="button" className="tg-quick-btn" onClick={onNewExam}>
          <Plus size={17} />
          <span>New Exam</span>
        </button>
        <button type="button" className="tg-quick-btn" onClick={() => onNavigate('/teacher/ai-studio')}>
          <Sparkles size={17} />
          <span>AI Studio</span>
        </button>
        <button type="button" className="tg-quick-btn" onClick={() => onNavigate('/teacher/ai-studio')}>
          <Upload size={17} />
          <span>Import PDF/DOCX</span>
        </button>
        <button type="button" className="tg-quick-btn" onClick={() => onNavigate('/teacher/lesson-plans')}>
          <BookOpen size={17} />
          <span>Lesson Plan</span>
        </button>
        <button type="button" className="tg-quick-btn" onClick={() => onNavigate('/teacher/reports')}>
          <FileBarChart2 size={17} />
          <span>School Report</span>
        </button>
      </section>

      <section className="tg-overview-grid">
        <div className="tg-card">
          <div className="tg-row-between" style={{ marginBottom: 12 }}>
            <h2 className="tg-section-title">Recent Exams</h2>
            <button
              type="button"
              className="tg-btn tg-btn-ghost"
              onClick={() => onNavigate('/teacher/my-exams')}
            >
              View all <ArrowRight size={14} />
            </button>
          </div>

          {exams.length === 0 ? (
            <div className="tg-empty">
              <ClipboardList size={28} />
              <strong>No exams yet</strong>
              <button type="button" className="tg-btn tg-btn-primary" onClick={onNewExam}>
                <Plus size={15} /> Create Exam
              </button>
            </div>
          ) : (
            <div className="tg-table-wrap">
              <table className="tg-table">
                <thead>
                  <tr>
                    <th>Title</th>
                    <th>Assigned</th>
                    <th className="num">Questions</th>
                    <th className="num">Marks</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {exams.slice(0, 6).map((exam) => (
                    <tr key={exam.id} style={{ cursor: 'pointer' }} onClick={() => onOpenExam(exam.id)}>
                      <td>
                        <strong>{exam.title}</strong>
                        <div className="tg-meta">Database examination</div>
                      </td>
                      <td>{exam.classLevel}</td>
                      <td className="num">{exam.questions.length}</td>
                      <td className="num">{calculateTotalPoints(exam.questions)}</td>
                      <td>
                        <span className={`tg-status ${exam.status}`}>
                          {exam.status === 'published' ? 'Published' : 'Draft'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="tg-card">
          <div className="tg-row-between" style={{ marginBottom: 12, minHeight: 38 }}>
            <h2 className="tg-section-title">Recent Activity</h2>
          </div>

          <div className="tg-stack" style={{ gap: 10 }}>
            {plans.slice(0, 2).map((plan) => (
              <button
                key={plan.id}
                type="button"
                className="tg-list-item"
                style={{ border: '1px solid #f1f5f9', borderRadius: 8 }}
                onClick={() => onNavigate('/teacher/lesson-plans')}
              >
                <strong>{plan.title}</strong>
                <span>Lesson Plan · {plan.classLevel} · {plan.durationMinutes} min</span>
              </button>
            ))}

            {quizzes.slice(0, 2).map((quiz) => (
              <button
                key={quiz.id}
                type="button"
                className="tg-list-item"
                style={{ border: '1px solid #f1f5f9', borderRadius: 8 }}
                onClick={() => onNavigate('/teacher/quizzes')}
              >
                <strong>{quiz.title}</strong>
                <span>Quiz · {quiz.classLevel} · {quiz.questions.length} questions</span>
              </button>
            ))}

            {reports.slice(0, 2).map((report) => (
              <button
                key={report.id}
                type="button"
                className="tg-list-item"
                style={{ border: '1px solid #f1f5f9', borderRadius: 8 }}
                onClick={() => onNavigate('/teacher/reports')}
              >
                <strong>{report.title}</strong>
                <span>{report.recipient} · {report.status === 'submitted' ? 'Submitted' : 'Draft'}</span>
              </button>
            ))}

            {plans.length === 0 && quizzes.length === 0 && reports.length === 0 && (
              <div className="tg-empty">
                <HelpCircle size={24} />
                <strong>No activity yet</strong>
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

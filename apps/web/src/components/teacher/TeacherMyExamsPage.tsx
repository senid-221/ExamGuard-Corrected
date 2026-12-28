import { useMemo, useState } from 'react';
import { Copy, Edit3, Plus, Search, Trash2 } from 'lucide-react';
import type { ExamDraft } from '../../teacher/types';
import { calculateTotalPoints } from '../../teacher/utils';

const SOURCE_LABELS: Record<ExamDraft['source'], string> = {
  manual: 'Manual',
  ai_scratch: 'AI Studio',
  ai_import: 'Imported',
  quiz: 'Quiz'
};

export function TeacherMyExamsPage({
  exams,
  onOpenExam,
  onNewExam,
  onDuplicate,
  onTogglePublish,
  onDelete
}: {
  exams: ExamDraft[];
  onOpenExam: (id: string) => void;
  onNewExam: () => void;
  onDuplicate: (id: string) => void;
  onTogglePublish: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const [filter, setFilter] = useState<'all' | 'draft' | 'published'>('all');
  const [query, setQuery] = useState('');

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return exams.filter((exam) => {
      if (filter !== 'all' && exam.status !== filter) return false;
      if (!q) return true;
      return (
        exam.title.toLowerCase().includes(q) ||
        exam.subject.toLowerCase().includes(q) ||
        exam.classLevel.toLowerCase().includes(q)
      );
    });
  }, [exams, filter, query]);

  return (
    <div className="tg-stack">
      <div className="tg-row-between">
        <div className="tg-tabs" role="tablist" aria-label="Exam status filter">
          {(['all', 'draft', 'published'] as const).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={filter === key}
              className={filter === key ? 'tg-tab active' : 'tg-tab'}
              onClick={() => setFilter(key)}
            >
              {key === 'all' ? 'All' : key === 'draft' ? 'Drafts' : 'Published'}
            </button>
          ))}
        </div>

        <div className="tg-row">
          <div style={{ position: 'relative' }}>
            <Search size={15} style={{ position: 'absolute', left: 10, top: 11, color: '#64748b' }} />
            <input
              type="search"
              className="tg-input"
              style={{ paddingLeft: 32, width: 240 }}
              placeholder="Search exams"
              aria-label="Search exams"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>
      </div>

      <div className="tg-card" style={{ padding: 0 }}>
        {rows.length === 0 ? (
          <div className="tg-empty">
            <strong>No matching exams</strong>
            <button type="button" className="tg-btn tg-btn-primary" onClick={onNewExam}>
              <Plus size={15} /> New Exam
            </button>
          </div>
        ) : (
          <div className="tg-table-wrap">
            <table className="tg-table">
              <thead>
                <tr>
                  <th>Title</th>
                  <th>Class</th>
                  <th>Source</th>
                  <th className="num">Questions</th>
                  <th className="num">Marks</th>
                  <th>Status</th>
                  <th className="num">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((exam) => (
                  <tr key={exam.id}>
                    <td>
                      <strong>{exam.title}</strong>
                      <div className="tg-meta">{exam.subject} · {exam.settings.durationMinutes} min</div>
                    </td>
                    <td>{exam.classLevel}</td>
                    <td>{SOURCE_LABELS[exam.source]}</td>
                    <td className="num">{exam.questions.length}</td>
                    <td className="num">{calculateTotalPoints(exam.questions)}</td>
                    <td>
                      <span className={`tg-status ${exam.status}`}>
                        {exam.status === 'published' ? 'Published' : 'Draft'}
                      </span>
                    </td>
                    <td className="num">
                      <div className="tg-row" style={{ justifyContent: 'flex-end', gap: 4 }}>
                        <button
                          type="button"
                          className="tg-btn tg-btn-ghost"
                          style={{ minHeight: 32, padding: '4px 10px' }}
                          onClick={() => onTogglePublish(exam.id)}
                        >
                          {exam.status === 'published' ? 'Unpublish' : 'Publish'}
                        </button>
                        <button
                          type="button"
                          className="tg-icon-btn"
                          aria-label={`Edit ${exam.title}`}
                          onClick={() => onOpenExam(exam.id)}
                        >
                          <Edit3 size={15} />
                        </button>
                        <button
                          type="button"
                          className="tg-icon-btn"
                          aria-label={`Duplicate ${exam.title}`}
                          onClick={() => onDuplicate(exam.id)}
                        >
                          <Copy size={15} />
                        </button>
                        <button
                          type="button"
                          className="tg-icon-btn danger"
                          aria-label={`Delete ${exam.title}`}
                          onClick={() => onDelete(exam.id)}
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

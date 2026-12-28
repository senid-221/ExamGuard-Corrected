import { useState } from 'react';
import { CheckCircle2, RotateCcw, XCircle } from 'lucide-react';
import { QUESTION_TYPE_LABELS, type ExamQuestion } from '../../teacher/types';
import { calculateTotalPoints, scoreQuizAttempt } from '../../teacher/utils';

export function ExamFormPreview({
  title,
  subject,
  classLevel,
  durationMinutes,
  instructions,
  questions
}: {
  title: string;
  subject: string;
  classLevel: string;
  durationMinutes: number;
  instructions?: string;
  questions: ExamQuestion[];
}) {
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({});
  const [submitted, setSubmitted] = useState(false);

  const totalPoints = calculateTotalPoints(questions);
  const result = submitted ? scoreQuizAttempt(questions, answers) : null;

  const setCheckbox = (qid: string, opt: string) => {
    const current = Array.isArray(answers[qid]) ? (answers[qid] as string[]) : [];
    const next = current.includes(opt) ? current.filter((x) => x !== opt) : [...current, opt];
    setAnswers({ ...answers, [qid]: next });
  };

  const setMatching = (qid: string, pairIdx: number, value: string) => {
    const current = Array.isArray(answers[qid]) ? [...(answers[qid] as string[])] : [];
    current[pairIdx] = value;
    setAnswers({ ...answers, [qid]: current });
  };

  return (
    <div className="tg-form-shell">
      <div className="tg-form-header">
        <div>
          <h2 style={{ margin: 0, fontSize: 22, color: '#0b2458' }}>{title || 'Untitled Exam'}</h2>
          <div className="tg-meta" style={{ marginTop: 6 }}>
            {subject || 'Subject'} · {classLevel || 'Class'} · {durationMinutes} min · {totalPoints} marks
          </div>
          {instructions && (
            <p style={{ margin: '10px 0 0', fontSize: 13.5, color: '#475569' }}>{instructions}</p>
          )}
        </div>
      </div>

      {result && (
        <div className="tg-alert tg-alert-info">
          <strong style={{ fontVariantNumeric: 'tabular-nums' }}>
            Score: {result.earnedPoints} / {result.totalAutoPoints} ({result.percent}%)
            {result.pendingManualCount > 0 ? ` · ${result.pendingManualCount} open for manual review` : ''}
          </strong>
          <button
            type="button"
            className="tg-btn tg-btn-outline"
            onClick={() => {
              setAnswers({});
              setSubmitted(false);
            }}
          >
            <RotateCcw size={14} /> Reset
          </button>
        </div>
      )}

      {questions.map((q, idx) => {
        const verdict = result ? result.correctByQuestionId[q.id] : undefined;
        const rightChoices = q.pairs.map((p) => p.right).filter(Boolean);
        return (
          <div key={q.id} className="tg-q-card">
            <div className="tg-row-between">
              <span className="tg-meta">
                Q{idx + 1} · {QUESTION_TYPE_LABELS[q.type]} · {q.points} pts{q.required ? ' · Required' : ''}
              </span>
              {verdict === true && (
                <span className="tg-status published"><CheckCircle2 size={14} /> Correct</span>
              )}
              {verdict === false && (
                <span className="tg-status" style={{ color: '#b91c1c' }}><XCircle size={14} /> Incorrect</span>
              )}
              {verdict === null && (
                <span className="tg-status draft">Manual review</span>
              )}
            </div>

            <div style={{ fontSize: 15, fontWeight: 500, color: '#0f172a' }}>
              {q.prompt || 'Untitled question'}
            </div>

            {(q.type === 'mcq' || q.type === 'true_false') && (
              <div className="tg-stack" style={{ gap: 8 }}>
                {q.options.map((opt, i) => (
                  <label key={i} className="tg-option-row" style={{ cursor: 'pointer', fontSize: 14 }}>
                    <input
                      type="radio"
                      className="tg-option-pick"
                      name={`preview-${q.id}`}
                      checked={answers[q.id] === opt}
                      disabled={submitted}
                      onChange={() => setAnswers({ ...answers, [q.id]: opt })}
                    />
                    <span>{opt}</span>
                  </label>
                ))}
              </div>
            )}

            {q.type === 'checkbox' && (
              <div className="tg-stack" style={{ gap: 8 }}>
                {q.options.map((opt, i) => (
                  <label key={i} className="tg-option-row" style={{ cursor: 'pointer', fontSize: 14 }}>
                    <input
                      type="checkbox"
                      className="tg-option-pick"
                      checked={Array.isArray(answers[q.id]) && (answers[q.id] as string[]).includes(opt)}
                      disabled={submitted}
                      onChange={() => setCheckbox(q.id, opt)}
                    />
                    <span>{opt}</span>
                  </label>
                ))}
              </div>
            )}

            {(q.type === 'short_answer' || q.type === 'fill_blank') && (
              <input
                type="text"
                className="tg-input"
                placeholder="Type answer"
                disabled={submitted}
                value={typeof answers[q.id] === 'string' ? (answers[q.id] as string) : ''}
                onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })}
              />
            )}

            {q.type === 'open' && (
              <textarea
                className="tg-textarea"
                placeholder="Write response"
                disabled={submitted}
                value={typeof answers[q.id] === 'string' ? (answers[q.id] as string) : ''}
                onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })}
              />
            )}

            {q.type === 'matching' && (
              <div className="tg-stack" style={{ gap: 8 }}>
                {q.pairs.map((pair, pIdx) => (
                  <div key={pIdx} className="tg-grid-2" style={{ alignItems: 'center' }}>
                    <div style={{ fontSize: 13.5, fontWeight: 500 }}>{pair.left || `Item ${pIdx + 1}`}</div>
                    <select
                      className="tg-select"
                      disabled={submitted}
                      value={Array.isArray(answers[q.id]) ? ((answers[q.id] as string[])[pIdx] ?? '') : ''}
                      onChange={(e) => setMatching(q.id, pIdx, e.target.value)}
                    >
                      <option value="">Select match</option>
                      {rightChoices.map((rc, rIdx) => (
                        <option key={rIdx} value={rc}>{rc}</option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            )}

            {submitted && (q.correctAnswer || q.correctAnswers.length > 0 || q.rubric) && (
              <div className="tg-meta" style={{ paddingTop: 8, borderTop: '1px solid #f1f5f9' }}>
                {q.correctAnswer && <span>Answer: {q.correctAnswer}</span>}
                {!q.correctAnswer && q.correctAnswers.length > 0 && (
                  <span>Answers: {q.correctAnswers.join(', ')}</span>
                )}
                {q.rubric && <span> · {q.rubric}</span>}
              </div>
            )}
          </div>
        );
      })}

      <div className="tg-row-between">
        <span className="tg-meta">{questions.length} questions · {totalPoints} marks</span>
        {!submitted && (
          <button type="button" className="tg-btn tg-btn-accent" onClick={() => setSubmitted(true)}>
            Check Score
          </button>
        )}
      </div>
    </div>
  );
}

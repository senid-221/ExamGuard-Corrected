import { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Plus,
  Sparkles,
  Trash2,
  X
} from 'lucide-react';
import {
  QUESTION_TYPE_LABELS,
  type ExamQuestion,
  type QuestionType
} from '../../teacher/types';
import { convertQuestionType } from '../../teacher/utils';
import { useTeacherFeedback } from './TeacherFeedbackContext';

type RefineAction = 'regenerate' | 'harder' | 'easier' | 'rubric' | 'convert_mcq' | 'convert_open' | 'convert_tf';

const ALL_TYPES: QuestionType[] = [
  'mcq',
  'checkbox',
  'true_false',
  'short_answer',
  'open',
  'fill_blank',
  'matching'
];

export function ExamFormCardEditor({
  question,
  index,
  total,
  isActive,
  onSelect,
  onChange,
  onDuplicate,
  onDelete,
  onMove,
  onRefine,
  refining
}: {
  question: ExamQuestion;
  index: number;
  total: number;
  isActive: boolean;
  onSelect: () => void;
  onChange: (next: ExamQuestion) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onMove: (direction: -1 | 1) => void;
  onRefine?: (action: RefineAction) => void;
  refining?: boolean;
}) {
  const [aiOpen, setAiOpen] = useState(false);
  const { confirm, notify } = useTeacherFeedback();

  const updateOption = (optIdx: number, value: string) => {
    const oldVal = question.options[optIdx];
    const nextOptions = [...question.options];
    nextOptions[optIdx] = value;
    const nextCorrect = question.correctAnswer === oldVal ? value : question.correctAnswer;
    const nextCorrectList = question.correctAnswers.map((a) => (a === oldVal ? value : a));
    onChange({ ...question, options: nextOptions, correctAnswer: nextCorrect, correctAnswers: nextCorrectList });
  };

  const addOption = () => {
    const nextLabel = `Option ${String.fromCharCode(65 + question.options.length)}`;
    onChange({ ...question, options: [...question.options, nextLabel] });
  };

  const removeOption = async (optIdx: number) => {
    if (question.options.length <= 2) return;
    const removed = question.options[optIdx];
    const ok = await confirm({
      title: 'Do you want to remove this option?',
      message: removed.trim() ? `"${removed.trim()}" will be removed from Question ${index + 1}.` : `Option ${optIdx + 1} will be removed.`,
      confirmLabel: 'Yes, remove',
      tone: 'danger'
    });
    if (!ok) return;
    const nextOptions = question.options.filter((_, i) => i !== optIdx);
    onChange({
      ...question,
      options: nextOptions,
      correctAnswer: question.correctAnswer === removed ? (nextOptions[0] ?? '') : question.correctAnswer,
      correctAnswers: question.correctAnswers.filter((a) => a !== removed)
    });
    notify('Option removed', 'info');
  };

  const toggleCheckboxAnswer = (opt: string) => {
    const exists = question.correctAnswers.includes(opt);
    const next = exists
      ? question.correctAnswers.filter((a) => a !== opt)
      : [...question.correctAnswers, opt];
    onChange({ ...question, correctAnswers: next });
  };

  const updatePair = (pairIdx: number, side: 'left' | 'right', value: string) => {
    const next = question.pairs.map((pair, i) => (i === pairIdx ? { ...pair, [side]: value } : pair));
    onChange({ ...question, pairs: next });
  };

  const addPair = () => {
    onChange({ ...question, pairs: [...question.pairs, { left: '', right: '' }] });
  };

  const removePair = async (pairIdx: number) => {
    if (question.pairs.length <= 2) return;
    const ok = await confirm({
      title: 'Do you want to remove this matching pair?',
      message: `Pair ${pairIdx + 1} will be removed from Question ${index + 1}.`,
      confirmLabel: 'Yes, remove',
      tone: 'danger'
    });
    if (!ok) return;
    onChange({ ...question, pairs: question.pairs.filter((_, i) => i !== pairIdx) });
    notify('Matching pair removed', 'info');
  };

  return (
    <article
      className={isActive ? 'tg-q-card active' : 'tg-q-card'}
      onClick={onSelect}
      data-testid={`question-card-${index}`}
    >
      <div className="tg-q-top">
        <div className="tg-q-index">{index + 1}</div>

        <input
          type="text"
          className="tg-input"
          value={question.prompt}
          aria-label={`Question ${index + 1} text`}
          placeholder="Write question"
          onChange={(e) => onChange({ ...question, prompt: e.target.value })}
        />

        <select
          className="tg-select"
          value={question.type}
          aria-label={`Question ${index + 1} type`}
          onChange={(e) => onChange(convertQuestionType(question, e.target.value as QuestionType))}
        >
          {ALL_TYPES.map((t) => (
            <option key={t} value={t}>{QUESTION_TYPE_LABELS[t]}</option>
          ))}
        </select>
      </div>

      {question.type === 'mcq' && (
        <div className="tg-stack" style={{ gap: 8 }}>
          {question.options.map((opt, optIdx) => (
            <div key={optIdx} className="tg-option-row">
              <input
                type="radio"
                className="tg-option-pick"
                name={`correct-${question.id}`}
                checked={question.correctAnswer === opt && opt.trim().length > 0}
                onChange={() => onChange({ ...question, correctAnswer: opt })}
                title="Mark as correct answer"
                aria-label={`Mark option ${optIdx + 1} correct`}
              />
              <input
                type="text"
                className="tg-input"
                value={opt}
                aria-label={`Question ${index + 1} option ${optIdx + 1}`}
                onChange={(e) => updateOption(optIdx, e.target.value)}
              />
              <button
                type="button"
                className="tg-icon-btn danger"
                disabled={question.options.length <= 2}
                onClick={() => removeOption(optIdx)}
                aria-label={`Remove option ${optIdx + 1}`}
              >
                <X size={15} />
              </button>
            </div>
          ))}
          <div>
            <button type="button" className="tg-btn tg-btn-ghost" onClick={addOption}>
              <Plus size={14} /> Add option
            </button>
          </div>
        </div>
      )}

      {question.type === 'checkbox' && (
        <div className="tg-stack" style={{ gap: 8 }}>
          {question.options.map((opt, optIdx) => (
            <div key={optIdx} className="tg-option-row">
              <input
                type="checkbox"
                className="tg-option-pick"
                checked={question.correctAnswers.includes(opt)}
                onChange={() => toggleCheckboxAnswer(opt)}
                title="Mark as correct answer"
                aria-label={`Mark checkbox option ${optIdx + 1} correct`}
              />
              <input
                type="text"
                className="tg-input"
                value={opt}
                aria-label={`Question ${index + 1} option ${optIdx + 1}`}
                onChange={(e) => updateOption(optIdx, e.target.value)}
              />
              <button
                type="button"
                className="tg-icon-btn danger"
                disabled={question.options.length <= 2}
                onClick={() => removeOption(optIdx)}
                aria-label={`Remove option ${optIdx + 1}`}
              >
                <X size={15} />
              </button>
            </div>
          ))}
          <div>
            <button type="button" className="tg-btn tg-btn-ghost" onClick={addOption}>
              <Plus size={14} /> Add option
            </button>
          </div>
        </div>
      )}

      {question.type === 'true_false' && (
        <div className="tg-row" style={{ gap: 16 }}>
          {['True', 'False'].map((choice) => (
            <label key={choice} className="tg-toggle-inline" style={{ fontSize: 13.5, fontWeight: 500 }}>
              <input
                type="radio"
                className="tg-option-pick"
                name={`tf-${question.id}`}
                checked={question.correctAnswer === choice}
                onChange={() => onChange({ ...question, correctAnswer: choice })}
              />
              <span>{choice}</span>
            </label>
          ))}
        </div>
      )}

      {(question.type === 'short_answer' || question.type === 'fill_blank') && (
        <div className="tg-field">
          <label>Expected answer</label>
          <input
            type="text"
            className="tg-input"
            value={question.correctAnswer}
            placeholder={question.type === 'fill_blank' ? 'Word or phrase for _____' : 'Key answer'}
            onChange={(e) => onChange({ ...question, correctAnswer: e.target.value })}
          />
        </div>
      )}

      {question.type === 'matching' && (
        <div className="tg-stack" style={{ gap: 8 }}>
          {question.pairs.map((pair, pairIdx) => (
            <div key={pairIdx} className="tg-grid-2" style={{ alignItems: 'center', gap: 10 }}>
              <input
                type="text"
                className="tg-input"
                value={pair.left}
                placeholder={`Item ${pairIdx + 1}`}
                aria-label={`Pair ${pairIdx + 1} left`}
                onChange={(e) => updatePair(pairIdx, 'left', e.target.value)}
              />
              <div className="tg-option-row">
                <input
                  type="text"
                  className="tg-input"
                  value={pair.right}
                  placeholder={`Match ${pairIdx + 1}`}
                  aria-label={`Pair ${pairIdx + 1} right`}
                  onChange={(e) => updatePair(pairIdx, 'right', e.target.value)}
                />
                <button
                  type="button"
                  className="tg-icon-btn danger"
                  disabled={question.pairs.length <= 2}
                  onClick={() => removePair(pairIdx)}
                  aria-label={`Remove pair ${pairIdx + 1}`}
                >
                  <X size={15} />
                </button>
              </div>
            </div>
          ))}
          <div>
            <button type="button" className="tg-btn tg-btn-ghost" onClick={addPair}>
              <Plus size={14} /> Add pair
            </button>
          </div>
        </div>
      )}

      {isActive && (
        <div className="tg-grid-2" style={{ gap: 12 }}>
          <div className="tg-field">
            <label>Section</label>
            <input
              type="text"
              className="tg-input"
              value={question.section}
              placeholder="Section A"
              onChange={(e) => onChange({ ...question, section: e.target.value })}
            />
          </div>
          <div className="tg-field">
            <label>{question.type === 'open' ? 'Marking rubric' : 'Explanation'}</label>
            <input
              type="text"
              className="tg-input"
              value={question.rubric}
              placeholder="Scoring note or model answer"
              onChange={(e) => onChange({ ...question, rubric: e.target.value })}
            />
          </div>
        </div>
      )}

      <div className="tg-q-footer">
        <div className="tg-row" style={{ gap: 12 }}>
          <label className="tg-toggle-inline">
            <span>Marks</span>
            <input
              type="number"
              min={0.5}
              step={0.5}
              className="tg-points-input"
              value={question.points}
              aria-label={`Question ${index + 1} marks`}
              onChange={(e) => onChange({ ...question, points: Math.max(0, Number(e.target.value) || 0) })}
            />
          </label>
          <label className="tg-toggle-inline">
            <input
              type="checkbox"
              className="tg-option-pick"
              style={{ width: 16, height: 16 }}
              checked={question.required}
              onChange={(e) => onChange({ ...question, required: e.target.checked })}
            />
            <span>Required</span>
          </label>
        </div>

        <div className="tg-row" style={{ gap: 4, position: 'relative' }}>
          {onRefine && (
            <>
              <button
                type="button"
                className="tg-btn tg-btn-ghost"
                disabled={refining}
                onClick={(e) => {
                  e.stopPropagation();
                  setAiOpen((v) => !v);
                }}
              >
                <Sparkles size={14} /> {refining ? 'Working' : 'AI'}
              </button>
              {aiOpen && (
                <div
                  className="tg-card"
                  style={{
                    position: 'absolute',
                    right: 0,
                    bottom: 40,
                    zIndex: 20,
                    padding: 6,
                    width: 170,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 2,
                    boxShadow: '0 8px 24px rgba(15,23,42,0.12)'
                  }}
                >
                  {(
                    [
                      ['regenerate', 'Rewrite'],
                      ['harder', 'Make harder'],
                      ['easier', 'Make easier'],
                      ['rubric', 'Add rubric'],
                      ['convert_mcq', 'To MCQ'],
                      ['convert_tf', 'To True/False'],
                      ['convert_open', 'To Open']
                    ] as Array<[RefineAction, string]>
                  ).map(([action, label]) => (
                    <button
                      key={action}
                      type="button"
                      className="tg-btn tg-btn-ghost"
                      style={{ justifyContent: 'flex-start', minHeight: 32, padding: '6px 10px' }}
                      onClick={(e) => {
                        e.stopPropagation();
                        setAiOpen(false);
                        onRefine(action);
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}

          <button
            type="button"
            className="tg-icon-btn"
            disabled={index === 0}
            aria-label={`Move question ${index + 1} up`}
            onClick={(e) => {
              e.stopPropagation();
              onMove(-1);
            }}
          >
            <ArrowUp size={15} />
          </button>
          <button
            type="button"
            className="tg-icon-btn"
            disabled={index === total - 1}
            aria-label={`Move question ${index + 1} down`}
            onClick={(e) => {
              e.stopPropagation();
              onMove(1);
            }}
          >
            <ArrowDown size={15} />
          </button>
          <button
            type="button"
            className="tg-icon-btn"
            aria-label={`Duplicate question ${index + 1}`}
            onClick={(e) => {
              e.stopPropagation();
              onDuplicate();
            }}
          >
            <Copy size={15} />
          </button>
          <button
            type="button"
            className="tg-icon-btn danger"
            aria-label={`Delete question ${index + 1}`}
            onClick={async (e) => {
              e.stopPropagation();
              const ok = await confirm({
                title: `Do you want to delete Question ${index + 1}?`,
                message: 'This question and its answers will be removed.',
                confirmLabel: 'Yes, delete',
                tone: 'danger'
              });
              if (!ok) return;
              onDelete();
              notify(`Question ${index + 1} deleted`, 'success');
            }}
          >
            <Trash2 size={15} />
          </button>
        </div>
      </div>
    </article>
  );
}

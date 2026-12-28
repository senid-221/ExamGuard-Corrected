import type { ExamDraft, ExamQuestion, QuestionType, QuizDraft } from './types';

let counter = 0;

export function makeId(prefix: string): string {
  counter += 1;
  return `${prefix}-${Date.now().toString(36)}-${counter.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function calculateTotalPoints(questions: ExamQuestion[]): number {
  return questions.reduce((sum, q) => sum + (Number.isFinite(Number(q.points)) && Number(q.points) > 0 ? Number(q.points) : 0), 0);
}

export function countQuestionsByType(questions: ExamQuestion[]): Partial<Record<QuestionType, number>> {
  const counts: Partial<Record<QuestionType, number>> = {};
  for (const q of questions) {
    counts[q.type] = (counts[q.type] ?? 0) + 1;
  }
  return counts;
}

export function createEmptyQuestion(type: QuestionType, section = 'Section A'): ExamQuestion {
  const id = makeId('q');
  switch (type) {
    case 'mcq':
      return {
        id,
        type,
        prompt: '',
        options: ['Option A', 'Option B', 'Option C', 'Option D'],
        correctAnswer: 'Option A',
        correctAnswers: [],
        pairs: [],
        points: 2,
        required: true,
        rubric: '',
        section
      };
    case 'checkbox':
      return {
        id,
        type,
        prompt: '',
        options: ['Option A', 'Option B', 'Option C', 'Option D'],
        correctAnswer: '',
        correctAnswers: ['Option A'],
        pairs: [],
        points: 2,
        required: true,
        rubric: '',
        section
      };
    case 'true_false':
      return {
        id,
        type,
        prompt: '',
        options: ['True', 'False'],
        correctAnswer: 'True',
        correctAnswers: [],
        pairs: [],
        points: 1,
        required: true,
        rubric: '',
        section
      };
    case 'fill_blank':
      return {
        id,
        type,
        prompt: 'Complete this sentence: _____.',
        options: [],
        correctAnswer: '',
        correctAnswers: [],
        pairs: [],
        points: 2,
        required: true,
        rubric: '',
        section
      };
    case 'matching':
      return {
        id,
        type,
        prompt: 'Match each item on the left with its pair on the right.',
        options: [],
        correctAnswer: '',
        correctAnswers: [],
        pairs: [
          { left: '', right: '' },
          { left: '', right: '' },
          { left: '', right: '' }
        ],
        points: 3,
        required: true,
        rubric: '',
        section
      };
    case 'short_answer':
      return {
        id,
        type,
        prompt: '',
        options: [],
        correctAnswer: '',
        correctAnswers: [],
        pairs: [],
        points: 3,
        required: true,
        rubric: '',
        section
      };
    case 'open':
    default:
      return {
        id,
        type: 'open',
        prompt: '',
        options: [],
        correctAnswer: '',
        correctAnswers: [],
        pairs: [],
        points: 5,
        required: true,
        rubric: '',
        section
      };
  }
}

export function convertQuestionType(question: ExamQuestion, nextType: QuestionType): ExamQuestion {
  if (question.type === nextType) return question;
  const base = createEmptyQuestion(nextType, question.section);
  return {
    ...base,
    id: question.id,
    prompt: question.prompt,
    points: question.points,
    required: question.required,
    rubric: question.rubric,
    options:
      nextType === 'true_false'
        ? ['True', 'False']
        : nextType === 'mcq' || nextType === 'checkbox'
          ? question.options.length >= 2
            ? [...question.options]
            : ['Option A', 'Option B', 'Option C', 'Option D']
          : [],
    correctAnswer:
      nextType === 'true_false'
        ? question.correctAnswer === 'False' ? 'False' : 'True'
        : nextType === 'mcq'
          ? question.options.includes(question.correctAnswer)
            ? question.correctAnswer
            : question.options[0] ?? 'Option A'
          : question.correctAnswer,
    correctAnswers:
      nextType === 'checkbox'
        ? question.correctAnswers.length > 0
          ? [...question.correctAnswers]
          : question.correctAnswer
            ? [question.correctAnswer]
            : []
        : [],
    pairs:
      nextType === 'matching'
        ? question.pairs.length >= 2
          ? question.pairs.map((p) => ({ ...p }))
          : base.pairs
        : []
  };
}

export function duplicateQuestion(question: ExamQuestion): ExamQuestion {
  return {
    ...question,
    id: makeId('q'),
    options: [...question.options],
    correctAnswers: [...question.correctAnswers],
    pairs: question.pairs.map((p) => ({ ...p }))
  };
}

export function moveQuestion(questions: ExamQuestion[], index: number, direction: -1 | 1): ExamQuestion[] {
  const target = index + direction;
  if (index < 0 || index >= questions.length || target < 0 || target >= questions.length) {
    return questions;
  }
  const next = [...questions];
  const [item] = next.splice(index, 1);
  next.splice(target, 0, item);
  return next;
}

export function validateExamDraft(exam: ExamDraft): string[] {
  const errors: string[] = [];
  if (!exam.title.trim()) errors.push('Exam title is required.');
  if (!exam.subject.trim()) errors.push('Subject is required.');
  if (!exam.questions.length) errors.push('Add at least one question.');
  exam.questions.forEach((q, idx) => {
    if (!q.prompt.trim()) errors.push(`Question ${idx + 1} is missing text.`);
    if ((q.type === 'mcq' || q.type === 'checkbox') && q.options.filter((o) => o.trim()).length < 2) {
      errors.push(`Question ${idx + 1} needs at least 2 options.`);
    }
    if (q.type === 'matching' && q.pairs.filter((p) => p.left.trim() && p.right.trim()).length < 2) {
      errors.push(`Question ${idx + 1} needs at least 2 complete matching pairs.`);
    }
  });
  return errors;
}

export interface QuizScoreResult {
  earnedPoints: number;
  totalAutoPoints: number;
  pendingManualCount: number;
  percent: number;
  correctByQuestionId: Record<string, boolean | null>;
}

export function scoreQuizAttempt(
  questions: ExamQuestion[],
  answers: Record<string, string | string[]>
): QuizScoreResult {
  let earnedPoints = 0;
  let totalAutoPoints = 0;
  let pendingManualCount = 0;
  const correctByQuestionId: Record<string, boolean | null> = {};

  for (const q of questions) {
    const raw = answers[q.id];
    const pts = Number(q.points) || 0;

    if (q.type === 'open') {
      pendingManualCount += 1;
      correctByQuestionId[q.id] = null;
      continue;
    }

    if (q.type === 'mcq' || q.type === 'true_false') {
      totalAutoPoints += pts;
      const isCorrect =
        typeof raw === 'string' &&
        q.correctAnswer.trim().length > 0 &&
        raw.trim().toLowerCase() === q.correctAnswer.trim().toLowerCase();
      if (isCorrect) earnedPoints += pts;
      correctByQuestionId[q.id] = isCorrect;
      continue;
    }

    if (q.type === 'checkbox') {
      totalAutoPoints += pts;
      const expected = [...new Set(q.correctAnswers.map((a) => a.trim().toLowerCase()).filter(Boolean))].sort();
      const actual = Array.isArray(raw)
        ? [...new Set(raw.map((a) => a.trim().toLowerCase()).filter(Boolean))].sort()
        : [];
      const isCorrect =
        expected.length > 0 &&
        expected.length === actual.length &&
        expected.every((v, i) => v === actual[i]);
      if (isCorrect) earnedPoints += pts;
      correctByQuestionId[q.id] = isCorrect;
      continue;
    }

    if (q.type === 'short_answer' || q.type === 'fill_blank') {
      if (!q.correctAnswer.trim()) {
        pendingManualCount += 1;
        correctByQuestionId[q.id] = null;
      } else {
        totalAutoPoints += pts;
        const isCorrect =
          typeof raw === 'string' &&
          raw.trim().toLowerCase() === q.correctAnswer.trim().toLowerCase();
        if (isCorrect) earnedPoints += pts;
        correctByQuestionId[q.id] = isCorrect;
      }
      continue;
    }

    if (q.type === 'matching') {
      const validPairs = q.pairs.filter((p) => p.left.trim() && p.right.trim());
      if (!validPairs.length) {
        pendingManualCount += 1;
        correctByQuestionId[q.id] = null;
      } else {
        totalAutoPoints += pts;
        let matches = 0;
        validPairs.forEach((pair, idx) => {
          const picked = Array.isArray(raw) ? raw[idx] : '';
          if ((picked ?? '').trim().toLowerCase() === pair.right.trim().toLowerCase()) {
            matches += 1;
          }
        });
        const ratio = matches / validPairs.length;
        earnedPoints += Math.round(pts * ratio * 100) / 100;
        correctByQuestionId[q.id] = matches === validPairs.length;
      }
    }
  }

  const percent = totalAutoPoints > 0 ? Math.round((earnedPoints / totalAutoPoints) * 100) : 0;
  return { earnedPoints, totalAutoPoints, pendingManualCount, percent, correctByQuestionId };
}

export function normalizeRawQuestion(raw: Partial<ExamQuestion> & { type?: string }): ExamQuestion {
  const allowed: QuestionType[] = [
    'mcq',
    'checkbox',
    'true_false',
    'short_answer',
    'open',
    'fill_blank',
    'matching'
  ];
  const type: QuestionType = allowed.includes(raw.type as QuestionType)
    ? (raw.type as QuestionType)
    : 'open';
  const base = createEmptyQuestion(type, raw.section || 'Section A');
  const options =
    type === 'true_false'
      ? ['True', 'False']
      : Array.isArray(raw.options) && raw.options.length > 0
        ? raw.options.map((o) => String(o))
        : base.options;
  const pairs =
    type === 'matching' && Array.isArray(raw.pairs) && raw.pairs.length > 0
      ? raw.pairs.map((p) => ({ left: String(p.left ?? ''), right: String(p.right ?? '') }))
      : base.pairs;
  return {
    id: raw.id || makeId('q'),
    type,
    prompt: String(raw.prompt ?? '').trim(),
    options,
    correctAnswer: String(raw.correctAnswer ?? ''),
    correctAnswers: Array.isArray(raw.correctAnswers) ? raw.correctAnswers.map((a) => String(a)) : [],
    pairs,
    points: Number(raw.points) > 0 ? Number(raw.points) : base.points,
    required: raw.required !== false,
    rubric: String(raw.rubric ?? ''),
    section: String(raw.section ?? 'Section A')
  };
}

export function normalizeImportedExam(
  raw: Record<string, unknown>,
  source: ExamDraft['source'],
  sourceFileName?: string
): ExamDraft {
  const rawQuestions = Array.isArray(raw.questions) ? raw.questions : [];
  const questions = rawQuestions.map((q) => normalizeRawQuestion(q as Partial<ExamQuestion>));
  const now = new Date().toISOString();
  return {
    id: makeId('exam'),
    title: String(raw.title || 'Untitled Exam').trim(),
    subject: String(raw.subject || 'General').trim(),
    classLevel: String(raw.classLevel || 'S4').trim(),
    instructions: String(raw.instructions || '').trim(),
    status: 'draft',
    source,
    sourceFileName,
    settings: {
      durationMinutes: Number(raw.durationMinutes) > 0 ? Number(raw.durationMinutes) : 60,
      passingScorePercent: 50,
      shuffleQuestions: false,
      shuffleOptions: false,
      showResultsImmediately: false,
      requireFullscreen: true,
      requireCameraCheck: true,
      attemptsAllowed: 1,
      scheduledDate: ''
    },
    questions,
    createdAt: now,
    updatedAt: now
  };
}

export function convertQuizToExam(quiz: QuizDraft): ExamDraft {
  const now = new Date().toISOString();
  return {
    id: makeId('exam'),
    title: quiz.title,
    subject: quiz.subject,
    classLevel: quiz.classLevel,
    instructions: `Adapted from quiz: ${quiz.topic || quiz.title}.`,
    status: 'draft',
    source: 'quiz',
    settings: {
      durationMinutes: quiz.durationMinutes || 30,
      passingScorePercent: 50,
      shuffleQuestions: false,
      shuffleOptions: false,
      showResultsImmediately: true,
      requireFullscreen: true,
      requireCameraCheck: false,
      attemptsAllowed: 1,
      scheduledDate: ''
    },
    questions: quiz.questions.map((q) => duplicateQuestion(q)),
    createdAt: now,
    updatedAt: now
  };
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateTotalPoints,
  convertQuestionType,
  convertQuizToExam,
  countQuestionsByType,
  createEmptyQuestion,
  moveQuestion,
  normalizeImportedExam,
  scoreQuizAttempt,
  validateExamDraft
} from './utils';

test('calculateTotalPoints sums positive question marks', () => {
  const q1 = { ...createEmptyQuestion('mcq'), points: 2 };
  const q2 = { ...createEmptyQuestion('open'), points: 8 };
  const q3 = { ...createEmptyQuestion('true_false'), points: 0 };
  assert.equal(calculateTotalPoints([q1, q2, q3]), 10);
});

test('countQuestionsByType counts each question format accurately', () => {
  const qs = [
    createEmptyQuestion('mcq'),
    createEmptyQuestion('mcq'),
    createEmptyQuestion('true_false'),
    createEmptyQuestion('open')
  ];
  assert.deepEqual(countQuestionsByType(qs), { mcq: 2, true_false: 1, open: 1 });
});

test('convertQuestionType preserves prompt and points while adapting options', () => {
  const q = { ...createEmptyQuestion('mcq'), prompt: 'Water boils at 100C.', points: 3 };
  const tf = convertQuestionType(q, 'true_false');
  assert.equal(tf.type, 'true_false');
  assert.equal(tf.prompt, 'Water boils at 100C.');
  assert.equal(tf.points, 3);
  assert.deepEqual(tf.options, ['True', 'False']);
  assert.equal(tf.correctAnswer, 'True');
});

test('moveQuestion reorders elements safely without out-of-bounds bugs', () => {
  const a = { ...createEmptyQuestion('mcq'), prompt: 'A' };
  const b = { ...createEmptyQuestion('open'), prompt: 'B' };
  const c = { ...createEmptyQuestion('true_false'), prompt: 'C' };
  const moved = moveQuestion([a, b, c], 0, 1);
  assert.deepEqual(moved.map((x) => x.prompt), ['B', 'A', 'C']);
  const unchanged = moveQuestion([a, b, c], 0, -1);
  assert.deepEqual(unchanged.map((x) => x.prompt), ['A', 'B', 'C']);
});

test('scoreQuizAttempt grades MCQ, checkboxes, true/false, fill blank, and leaves open pending', () => {
  const mcq = { ...createEmptyQuestion('mcq'), id: 'q1', options: ['2', '3', '4'], correctAnswer: '4', points: 2 };
  const cb = { ...createEmptyQuestion('checkbox'), id: 'q2', options: ['A', 'B', 'C'], correctAnswers: ['A', 'C'], points: 2 };
  const tf = { ...createEmptyQuestion('true_false'), id: 'q3', correctAnswer: 'False', points: 1 };
  const fb = { ...createEmptyQuestion('fill_blank'), id: 'q4', correctAnswer: 'Kigali', points: 2 };
  const open = { ...createEmptyQuestion('open'), id: 'q5', points: 5 };

  const result = scoreQuizAttempt([mcq, cb, tf, fb, open], {
    q1: '4',
    q2: ['C', 'A'],
    q3: 'True',
    q4: 'kigali',
    q5: 'My explanation'
  });

  assert.equal(result.earnedPoints, 6);
  assert.equal(result.totalAutoPoints, 7);
  assert.equal(result.pendingManualCount, 1);
  assert.equal(result.correctByQuestionId.q1, true);
  assert.equal(result.correctByQuestionId.q2, true);
  assert.equal(result.correctByQuestionId.q3, false);
  assert.equal(result.correctByQuestionId.q4, true);
  assert.equal(result.correctByQuestionId.q5, null);
});

test('normalizeImportedExam handles parsed document payloads cleanly', () => {
  const exam = normalizeImportedExam(
    {
      title: 'Term 2 Physics',
      subject: 'Physics',
      classLevel: 'S5',
      durationMinutes: 90,
      questions: [
        { type: 'mcq', prompt: 'SI unit of force?', options: ['Watt', 'Newton', 'Joule'], correctAnswer: 'Newton', points: 2 },
        { type: 'unknown_type', prompt: 'Explain inertia.', points: 5 }
      ]
    },
    'ai_import',
    'physics-term2.pdf'
  );
  assert.equal(exam.source, 'ai_import');
  assert.equal(exam.sourceFileName, 'physics-term2.pdf');
  assert.equal(exam.questions[0].type, 'mcq');
  assert.equal(exam.questions[1].type, 'open');
  assert.equal(validateExamDraft(exam).length, 0);
});

test('convertQuizToExam clones questions into a draft exam', () => {
  const q = { ...createEmptyQuestion('true_false'), prompt: 'Sun is a star.' };
  const exam = convertQuizToExam({
    id: 'qz1',
    title: 'Astronomy Quiz',
    subject: 'Physics',
    classLevel: 'S3',
    topic: 'Solar System',
    durationMinutes: 20,
    status: 'draft',
    questions: [q],
    updatedAt: new Date().toISOString()
  });
  assert.equal(exam.source, 'quiz');
  assert.equal(exam.status, 'draft');
  assert.equal(exam.questions.length, 1);
  assert.notEqual(exam.questions[0].id, q.id);
});

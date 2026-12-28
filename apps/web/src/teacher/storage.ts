import type { ExamDraft, LessonPlan, QuizDraft, SchoolReport } from './types';

const KEYS = {
  exams: 'examguard_teacher_exams_v1',
  plans: 'examguard_teacher_plans_v1',
  quizzes: 'examguard_teacher_quizzes_v1',
  reports: 'examguard_teacher_reports_v1',
  activeExamId: 'examguard_teacher_active_exam_v1'
};

function readList<T>(key: string, fallback: T[]): T[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function writeList<T>(key: string, items: T[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors in restricted browsing contexts.
  }
}

const seedExams: ExamDraft[] = [
  {
    id: 'seed-exam-bio-s4',
    title: 'Cell Biology Midterm',
    subject: 'Biology',
    classLevel: 'S4',
    instructions: 'Answer all questions in Section A and Section B.',
    status: 'published',
    source: 'manual',
    settings: {
      durationMinutes: 60,
      passingScorePercent: 50,
      shuffleQuestions: false,
      shuffleOptions: true,
      showResultsImmediately: false,
      requireFullscreen: true,
      requireCameraCheck: true,
      attemptsAllowed: 1,
      scheduledDate: '2026-12-30'
    },
    questions: [
      {
        id: 'sq-1',
        type: 'mcq',
        prompt: 'Which organelle is responsible for producing ATP during cellular respiration?',
        options: ['Ribosome', 'Mitochondrion', 'Golgi apparatus', 'Lysosome'],
        correctAnswer: 'Mitochondrion',
        correctAnswers: [],
        pairs: [],
        points: 2,
        required: true,
        rubric: 'Mitochondria carry out aerobic respiration.',
        section: 'Section A'
      },
      {
        id: 'sq-2',
        type: 'true_false',
        prompt: 'Plant cells contain both a cell wall and a cell membrane.',
        options: ['True', 'False'],
        correctAnswer: 'True',
        correctAnswers: [],
        pairs: [],
        points: 1,
        required: true,
        rubric: '',
        section: 'Section A'
      },
      {
        id: 'sq-3',
        type: 'checkbox',
        prompt: 'Select all structures found in eukaryotic plant cells.',
        options: ['Chloroplast', 'Large central vacuole', 'Plasmid ring', 'Nucleus'],
        correctAnswer: '',
        correctAnswers: ['Chloroplast', 'Large central vacuole', 'Nucleus'],
        pairs: [],
        points: 3,
        required: true,
        rubric: 'All three must be selected for full marks.',
        section: 'Section A'
      },
      {
        id: 'sq-4',
        type: 'open',
        prompt: 'Explain how osmosis differs from active transport across a cell membrane.',
        options: [],
        correctAnswer: '',
        correctAnswers: [],
        pairs: [],
        points: 6,
        required: true,
        rubric: '2 marks for direction of movement, 2 marks for energy/ATP requirement, 2 marks for example or clarity.',
        section: 'Section B'
      }
    ],
    createdAt: '2026-12-20T08:00:00.000Z',
    updatedAt: '2026-12-26T14:30:00.000Z'
  },
  {
    id: 'seed-exam-math-s3',
    title: 'Linear Equations Unit Test',
    subject: 'Mathematics',
    classLevel: 'S3',
    instructions: 'Show all working clearly for Section B.',
    status: 'draft',
    source: 'ai_scratch',
    settings: {
      durationMinutes: 45,
      passingScorePercent: 50,
      shuffleQuestions: true,
      shuffleOptions: false,
      showResultsImmediately: true,
      requireFullscreen: true,
      requireCameraCheck: false,
      attemptsAllowed: 1,
      scheduledDate: ''
    },
    questions: [
      {
        id: 'sq-5',
        type: 'fill_blank',
        prompt: 'If 3x + 5 = 20, then x = _____.',
        options: [],
        correctAnswer: '5',
        correctAnswers: [],
        pairs: [],
        points: 2,
        required: true,
        rubric: '',
        section: 'Section A'
      },
      {
        id: 'sq-6',
        type: 'short_answer',
        prompt: 'Find the gradient of the line passing through (1, 2) and (5, 10).',
        options: [],
        correctAnswer: '2',
        correctAnswers: [],
        pairs: [],
        points: 3,
        required: true,
        rubric: '(10 - 2) / (5 - 1) = 8 / 4 = 2.',
        section: 'Section A'
      }
    ],
    createdAt: '2026-12-22T09:15:00.000Z',
    updatedAt: '2026-12-25T11:20:00.000Z'
  }
];

const seedPlans: LessonPlan[] = [
  {
    id: 'seed-plan-1',
    title: 'Photosynthesis Light Reactions',
    subject: 'Biology',
    classLevel: 'S4',
    unit: 'Unit 4: Plant Physiology',
    topic: 'Light-dependent reactions in chloroplasts',
    term: 'Term 1',
    date: '2026-12-29',
    durationMinutes: 40,
    objectives: [
      'Identify the site of light-dependent reactions inside the chloroplast.',
      'Summarize the roles of water, light energy, ATP, and NADPH.'
    ],
    materials: ['Chloroplast diagram chart', 'S4 Biology textbook', 'Projector slides'],
    introduction: '5 min — Review leaf structure and ask learners where sunlight is absorbed.',
    development: '25 min — Walk through thylakoid membrane electron flow with guided pair labeling activity.',
    conclusion: '10 min — Exit ticket check using 3 rapid true/false questions.',
    assessment: 'Oral checks during group work and 3-question exit quiz.',
    homework: 'Draw and label a chloroplast highlighting grana and stroma.',
    inclusionNotes: 'Provide large-print diagram sheets for learners needing visual support.',
    status: 'ready',
    updatedAt: '2026-12-26T10:00:00.000Z'
  }
];

const seedQuizzes: QuizDraft[] = [
  {
    id: 'seed-quiz-1',
    title: 'Cell Organelles Quick Check',
    subject: 'Biology',
    classLevel: 'S4',
    topic: 'Cell Structure',
    durationMinutes: 10,
    status: 'published',
    questions: [
      {
        id: 'qq-1',
        type: 'mcq',
        prompt: 'Which structure controls what enters and leaves the cell?',
        options: ['Cell membrane', 'Vacuole', 'Ribosome', 'Cytoplasm'],
        correctAnswer: 'Cell membrane',
        correctAnswers: [],
        pairs: [],
        points: 1,
        required: true,
        rubric: 'The phospholipid bilayer regulates selective transport.',
        section: 'Quiz'
      },
      {
        id: 'qq-2',
        type: 'true_false',
        prompt: 'Prokaryotic cells have a membrane-bound nucleus.',
        options: ['True', 'False'],
        correctAnswer: 'False',
        correctAnswers: [],
        pairs: [],
        points: 1,
        required: true,
        rubric: 'DNA lies freely in the nucleoid region.',
        section: 'Quiz'
      }
    ],
    updatedAt: '2026-12-26T08:45:00.000Z'
  }
];

const seedReports: SchoolReport[] = [
  {
    id: 'seed-report-1',
    title: 'Week 8 Biology Progress',
    reportType: 'Weekly Progress',
    recipient: 'Headteacher',
    subject: 'Biology',
    classLevel: 'S4',
    period: 'Week 8 · Term 1',
    attendanceRate: '94%',
    passRate: '81%',
    summary: 'S4 learners completed Unit 4 theory and lab observation on cell osmosis with steady participation.',
    keyFindings: [
      'Most learners accurately identified cell organelles during practical review.',
      '6 learners require extra coaching on distinguishing osmosis from active transport.'
    ],
    challenges: ['Limited microscope slides delayed group rotation by 15 minutes.'],
    recommendations: [
      'Schedule a 30-minute remedial session before the midterm.',
      'Request 10 additional prepared slides for next week.'
    ],
    status: 'submitted',
    updatedAt: '2026-12-24T16:10:00.000Z',
    submittedAt: '2026-12-24T16:15:00.000Z'
  }
];

export const teacherStorage = {
  loadExams: (): ExamDraft[] => readList<ExamDraft>(KEYS.exams, seedExams),
  saveExams: (items: ExamDraft[]) => writeList(KEYS.exams, items),
  loadPlans: (): LessonPlan[] => readList<LessonPlan>(KEYS.plans, seedPlans),
  savePlans: (items: LessonPlan[]) => writeList(KEYS.plans, items),
  loadQuizzes: (): QuizDraft[] => readList<QuizDraft>(KEYS.quizzes, seedQuizzes),
  saveQuizzes: (items: QuizDraft[]) => writeList(KEYS.quizzes, items),
  loadReports: (): SchoolReport[] => readList<SchoolReport>(KEYS.reports, seedReports),
  saveReports: (items: SchoolReport[]) => writeList(KEYS.reports, items),
  getActiveExamId: (): string | null => {
    try {
      return localStorage.getItem(KEYS.activeExamId);
    } catch {
      return null;
    }
  },
  setActiveExamId: (id: string | null) => {
    try {
      if (id) localStorage.setItem(KEYS.activeExamId, id);
      else localStorage.removeItem(KEYS.activeExamId);
    } catch {
      // Ignore storage errors.
    }
  }
};

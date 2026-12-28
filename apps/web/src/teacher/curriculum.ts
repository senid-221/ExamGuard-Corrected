export const CLASS_LEVELS = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'] as const;

export type ClassLevel = (typeof CLASS_LEVELS)[number];

export interface SubjectGroup {
  group: string;
  subjects: readonly string[];
}

export const O_LEVEL_SUBJECT_GROUPS: readonly SubjectGroup[] = [
  {
    group: 'Sciences & Math',
    subjects: [
      'Mathematics',
      'Physics',
      'Chemistry',
      'Biology and Health Sciences',
      'ICT'
    ]
  },
  {
    group: 'Languages',
    subjects: [
      'English',
      'Kinyarwanda',
      'French',
      'Kiswahili',
      'Literature in English'
    ]
  },
  {
    group: 'Humanities & Practical',
    subjects: [
      'History and Citizenship',
      'Geography and Environment',
      'Entrepreneurship',
      'Religion and Ethics',
      'Farming (Agriculture)',
      'Home Sciences'
    ]
  },
  {
    group: 'Arts & Sports',
    subjects: [
      'Fine Arts and Crafts',
      'Music, Dance and Drama',
      'Physical Education and Sports'
    ]
  }
];

export const A_LEVEL_SUBJECT_GROUPS: readonly SubjectGroup[] = [
  {
    group: 'Sciences & Math',
    subjects: [
      'Mathematics',
      'Subsidiary Mathematics',
      'Physics',
      'Chemistry',
      'Biology',
      'Computer Science',
      'ICT'
    ]
  },
  {
    group: 'Languages',
    subjects: [
      'English',
      'Literature in English',
      'Kinyarwanda',
      'French',
      'Kiswahili'
    ]
  },
  {
    group: 'Humanities & Social Sciences',
    subjects: [
      'General Studies and Communication Skills',
      'History',
      'Geography',
      'Economics',
      'Entrepreneurship',
      'Psychology',
      'Religious Education'
    ]
  },
  {
    group: 'Arts, Sports & Business',
    subjects: [
      'Accounting',
      'Fine Arts and Crafts',
      'Music, Dance and Drama',
      'Physical Education and Sports'
    ]
  }
];

export function isOLevel(classLevel: string): boolean {
  const normalized = classLevel.trim().toUpperCase();
  return normalized === 'S1' || normalized === 'S2' || normalized === 'S3';
}

export function getSubjectGroupsForClass(classLevel: string): readonly SubjectGroup[] {
  if (isOLevel(classLevel)) return O_LEVEL_SUBJECT_GROUPS;
  return A_LEVEL_SUBJECT_GROUPS;
}

export function getSubjectsForClass(classLevel: string): string[] {
  return getSubjectGroupsForClass(classLevel).flatMap((g) => [...g.subjects]);
}

export function getAllSubjects(): string[] {
  const seen = new Set<string>();
  const all: string[] = [];
  for (const g of [...O_LEVEL_SUBJECT_GROUPS, ...A_LEVEL_SUBJECT_GROUPS]) {
    for (const subject of g.subjects) {
      if (!seen.has(subject)) {
        seen.add(subject);
        all.push(subject);
      }
    }
  }
  return all;
}

export function normalizeSubjectForClass(subject: string, classLevel: string): string {
  const subjects = getSubjectsForClass(classLevel);
  if (subjects.includes(subject)) return subject;
  const oLevel = isOLevel(classLevel);
  const s = subject.trim().toLowerCase();
  if (oLevel) {
    if (s === 'biology') return 'Biology and Health Sciences';
    if (s === 'history') return 'History and Citizenship';
    if (s === 'geography') return 'Geography and Environment';
    if (s === 'computer science') return 'ICT';
    if (s === 'religious education') return 'Religion and Ethics';
    if (s === 'subsidiary mathematics') return 'Mathematics';
  } else {
    if (s === 'biology and health sciences') return 'Biology';
    if (s === 'history and citizenship') return 'History';
    if (s === 'geography and environment') return 'Geography';
    if (s === 'religion and ethics') return 'Religious Education';
  }
  return subject;
}


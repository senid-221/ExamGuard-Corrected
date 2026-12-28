import { Router, type Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import mammoth from 'mammoth';
import { z } from 'zod';
import { requireAuth, requireRoles } from './auth.js';

export const teacherStudioRouter = Router();

const teacherOnly = [requireAuth, requireRoles('teacher', 'institution_admin')];
const MODEL = process.env.GEMINI_MODEL?.trim() || 'gemini-helium';

const QUESTION_TYPES = [
  'mcq',
  'checkbox',
  'true_false',
  'short_answer',
  'open',
  'fill_blank',
  'matching'
] as const;

const questionJsonSchema = {
  type: 'object',
  properties: {
    type: { type: 'string', enum: [...QUESTION_TYPES] },
    prompt: { type: 'string' },
    options: { type: 'array', items: { type: 'string' } },
    correctAnswer: { type: 'string' },
    correctAnswers: { type: 'array', items: { type: 'string' } },
    pairs: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          left: { type: 'string' },
          right: { type: 'string' }
        },
        required: ['left', 'right']
      }
    },
    points: { type: 'number' },
    required: { type: 'boolean' },
    rubric: { type: 'string' },
    section: { type: 'string' }
  },
  required: ['type', 'prompt', 'points']
};

const examJsonSchema = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    subject: { type: 'string' },
    classLevel: { type: 'string' },
    durationMinutes: { type: 'number' },
    instructions: { type: 'string' },
    questions: {
      type: 'array',
      items: questionJsonSchema
    }
  },
  required: ['title', 'questions']
};

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
  });
}

function sendAiError(res: Response, error: unknown, fallback: string) {
  const err = error as { status?: number; statusCode?: number; message?: string };
  const status = err?.status || err?.statusCode || 500;
  const rawMessage = err?.message || fallback;
  if (status === 403 || /PERMISSION_DENIED|API_KEY_INVALID/i.test(rawMessage)) {
    return res.status(403).json({
      error: 'AI_KEY_INVALID',
      message: 'Please check the attached API key in Settings > Secrets.'
    });
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(rawMessage)) {
    return res.status(429).json({
      error: 'AI_QUOTA_EXCEEDED',
      message: 'AI quota reached. Try again shortly or switch to a billing-enabled key in Settings > Secrets.'
    });
  }
  return res.status(status >= 400 && status < 600 ? status : 500).json({
    error: 'AI_REQUEST_FAILED',
    message: rawMessage
  });
}

function parseJsonText<T>(raw: string | undefined): T {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) throw new Error('The AI service returned an empty response.');
  const unwrapped = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(unwrapped) as T;
}

teacherStudioRouter.get('/status', ...teacherOnly, (_req, res) => {
  res.json({ configured: Boolean(process.env.GEMINI_API_KEY?.trim()) });
});

const generateExamSchema = z.object({
  title: z.string().trim().max(180).optional().default(''),
  subject: z.string().trim().min(2).max(120),
  classLevel: z.string().trim().min(1).max(80),
  topic: z.string().trim().min(2).max(400),
  curriculum: z.string().trim().max(120).optional().default('Rwanda CBC'),
  language: z.string().trim().max(40).optional().default('English'),
  difficulty: z.enum(['Easy', 'Balanced', 'Challenging']).optional().default('Balanced'),
  bloomLevel: z.string().trim().max(80).optional().default('Mixed'),
  durationMinutes: z.number().int().min(5).max(300).optional().default(60),
  instructions: z.string().trim().max(1500).optional().default(''),
  counts: z.object({
    mcq: z.number().int().min(0).max(40).default(0),
    checkbox: z.number().int().min(0).max(20).default(0),
    true_false: z.number().int().min(0).max(30).default(0),
    short_answer: z.number().int().min(0).max(30).default(0),
    open: z.number().int().min(0).max(20).default(0),
    fill_blank: z.number().int().min(0).max(20).default(0),
    matching: z.number().int().min(0).max(15).default(0)
  })
});

teacherStudioRouter.post('/generate-exam', ...teacherOnly, async (req, res) => {
  const parsed = generateExamSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'INVALID_INPUT', message: 'Check exam parameters and try again.' });
  }
  const ai = getAiClient();
  if (!ai) {
    return res.status(503).json({
      error: 'AI_KEY_MISSING',
      message: 'GEMINI_API_KEY is not configured. Attach an API key in Settings > Secrets.'
    });
  }

  const data = parsed.data;
  const requestedTypes = Object.entries(data.counts)
    .filter(([, count]) => count > 0)
    .map(([type, count]) => `- ${count} ${type} questions`);

  if (requestedTypes.length === 0) {
    return res.status(400).json({ error: 'NO_QUESTIONS_REQUESTED', message: 'Select at least 1 question to generate.' });
  }

  const prompt = [
    `Create a complete, classroom-ready examination as structured JSON.`,
    `Title: ${data.title || `${data.subject} - ${data.topic}`}`,
    `Subject: ${data.subject}`,
    `Class Level: ${data.classLevel}`,
    `Topic/Scope: ${data.topic}`,
    `Curriculum: ${data.curriculum}`,
    `Language: ${data.language}`,
    `Difficulty: ${data.difficulty}`,
    `Cognitive/Bloom focus: ${data.bloomLevel}`,
    `Duration (minutes): ${data.durationMinutes}`,
    data.instructions ? `Teacher notes: ${data.instructions}` : '',
    `Required question counts:`,
    ...requestedTypes,
    `Formatting rules:`,
    `- mcq: 4 distinct options, set correctAnswer to the exact matching option text.`,
    `- checkbox: 4-5 options, set correctAnswers to the array of exact matching option texts.`,
    `- true_false: options must be ["True", "False"], set correctAnswer to "True" or "False".`,
    `- short_answer: concise expected answer in correctAnswer and marking notes in rubric.`,
    `- open: extended response prompt with detailed grading rubric and model answer in rubric.`,
    `- fill_blank: use "_____" inside prompt and provide the exact word/phrase in correctAnswer.`,
    `- matching: provide 3-5 {left, right} pairs.`,
    `- Assign sensible points for each question and group into clear sections (e.g. "Section A").`
  ].filter(Boolean).join('\n');

  try {
    const interaction = await ai.interactions.create({
      model: MODEL,
      input: prompt,
      system_instruction: 'You are an expert school assessment designer. Return strictly valid JSON matching the requested schema.',
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: examJsonSchema
      }
    });
    const exam = parseJsonText<Record<string, unknown>>(interaction.output_text);
    return res.json({ exam });
  } catch (error) {
    return sendAiError(res, error, 'Could not generate examination.');
  }
});

const importDocSchema = z.object({
  fileName: z.string().trim().min(1).max(260),
  mimeType: z.string().trim().min(1).max(160),
  base64Data: z.string().min(1).max(40_000_000),
  language: z.string().trim().max(40).optional().default('Auto'),
  subject: z.string().trim().max(120).optional().default(''),
  classLevel: z.string().trim().max(80).optional().default(''),
  notes: z.string().trim().max(1000).optional().default('')
});

teacherStudioRouter.post('/import-exam-document', ...teacherOnly, async (req, res) => {
  const parsed = importDocSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'INVALID_INPUT', message: 'Upload a valid PDF, DOCX, or text document.' });
  }
  const ai = getAiClient();
  if (!ai) {
    return res.status(503).json({
      error: 'AI_KEY_MISSING',
      message: 'GEMINI_API_KEY is not configured. Attach an API key in Settings > Secrets.'
    });
  }

  const { fileName, mimeType, base64Data, language, subject, classLevel, notes } = parsed.data;
  const cleanBase64 = base64Data.includes(',') ? base64Data.split(',')[1] : base64Data;
  const lowerName = fileName.toLowerCase();

  const instructions = [
    `Analyze the provided examination document "${fileName}" and convert EVERY question into a clean Google-Forms-style structured JSON exam.`,
    `Classify each question accurately into one of these types:`,
    `- "mcq" (single correct choice with options array and correctAnswer if present)`,
    `- "checkbox" (multiple correct choices with options array and correctAnswers)`,
    `- "true_false" (True/False statement, options ["True", "False"], correctAnswer "True" or "False" if known)`,
    `- "fill_blank" (fill in the blank using "_____", expected word in correctAnswer if known)`,
    `- "matching" (pairs array of {left, right})`,
    `- "short_answer" (brief factual/numeric response)`,
    `- "open" (essay, explain, discuss, prove, calculate with working, or multi-line response)`,
    `Preserve exact wording, sub-questions, sections, marks/points, and answer keys when available.`,
    `If marks are not stated, assign sensible default points (1 for objective, 2-5 for short/open).`,
    subject ? `Subject hint: ${subject}` : '',
    classLevel ? `Class hint: ${classLevel}` : '',
    language !== 'Auto' ? `Output language: ${language}` : 'Preserve the document language.',
    notes ? `Extra instructions: ${notes}` : ''
  ].filter(Boolean).join('\n');

  try {
    let input: string | Array<Record<string, unknown>>;
    if (mimeType === 'application/pdf' || lowerName.endsWith('.pdf')) {
      input = [
        { type: 'document', mime_type: 'application/pdf', data: cleanBase64 },
        { type: 'text', text: instructions }
      ];
    } else if (
      mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
      lowerName.endsWith('.docx')
    ) {
      const buffer = Buffer.from(cleanBase64, 'base64');
      const extracted = await mammoth.extractRawText({ buffer });
      const docText = extracted.value.trim();
      if (!docText) {
        return res.status(400).json({ error: 'EMPTY_DOCUMENT', message: 'No readable text was found inside this DOCX file.' });
      }
      input = `${instructions}\n\n--- DOCUMENT CONTENT ---\n${docText.slice(0, 120_000)}`;
    } else if (mimeType.startsWith('text/') || lowerName.endsWith('.txt') || lowerName.endsWith('.md')) {
      const docText = Buffer.from(cleanBase64, 'base64').toString('utf8').trim();
      if (!docText) {
        return res.status(400).json({ error: 'EMPTY_DOCUMENT', message: 'The uploaded text file is empty.' });
      }
      input = `${instructions}\n\n--- DOCUMENT CONTENT ---\n${docText.slice(0, 120_000)}`;
    } else {
      return res.status(400).json({
        error: 'UNSUPPORTED_FILE',
        message: 'Supported formats: PDF (.pdf), Word (.docx), and text (.txt, .md).'
      });
    }

    const interaction = await ai.interactions.create({
      model: MODEL,
      input: input as any,
      system_instruction: 'You are an expert exam document parser. Extract every question accurately and classify each question type strictly according to the schema.',
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: examJsonSchema
      }
    });

    const exam = parseJsonText<Record<string, unknown>>(interaction.output_text);
    return res.json({ exam, sourceFile: fileName });
  } catch (error) {
    return sendAiError(res, error, 'Could not parse the uploaded exam document.');
  }
});

const refineQuestionSchema = z.object({
  action: z.enum(['regenerate', 'harder', 'easier', 'rubric', 'convert_mcq', 'convert_open', 'convert_tf']),
  subject: z.string().trim().max(120).optional().default(''),
  classLevel: z.string().trim().max(80).optional().default(''),
  question: z.object({
    type: z.enum(QUESTION_TYPES),
    prompt: z.string().trim().min(1).max(2000),
    options: z.array(z.string()).optional(),
    correctAnswer: z.string().optional(),
    points: z.number().optional(),
    rubric: z.string().optional()
  })
});

teacherStudioRouter.post('/refine-question', ...teacherOnly, async (req, res) => {
  const parsed = refineQuestionSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'INVALID_INPUT', message: 'Invalid question refinement request.' });
  }
  const ai = getAiClient();
  if (!ai) {
    return res.status(503).json({
      error: 'AI_KEY_MISSING',
      message: 'GEMINI_API_KEY is not configured. Attach an API key in Settings > Secrets.'
    });
  }

  const { action, subject, classLevel, question } = parsed.data;
  const actionMap: Record<typeof action, string> = {
    regenerate: 'Write a fresh alternative question assessing the same concept and keep the same type.',
    harder: 'Increase the cognitive difficulty while keeping the same question type.',
    easier: 'Simplify the wording and make the question easier while keeping the same concept.',
    rubric: 'Keep the question prompt and options intact, and write a clear teacher marking rubric and expected answer.',
    convert_mcq: 'Convert this question into a 4-option multiple choice ("mcq") question with exact correctAnswer.',
    convert_open: 'Convert this question into an open/essay ("open") question with a clear grading rubric.',
    convert_tf: 'Convert this question into a True/False ("true_false") statement with options ["True","False"] and correctAnswer.'
  };

  try {
    const interaction = await ai.interactions.create({
      model: MODEL,
      input: `${actionMap[action]}\nSubject: ${subject}\nClass: ${classLevel}\nCurrent question JSON:\n${JSON.stringify(question)}`,
      system_instruction: 'Return a single improved question matching the JSON schema.',
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: questionJsonSchema
      }
    });
    const updated = parseJsonText<Record<string, unknown>>(interaction.output_text);
    return res.json({ question: updated });
  } catch (error) {
    return sendAiError(res, error, 'Could not refine question.');
  }
});

const lessonPlanSchema = z.object({
  subject: z.string().trim().min(2).max(120),
  classLevel: z.string().trim().min(1).max(80),
  unit: z.string().trim().max(180).optional().default(''),
  topic: z.string().trim().min(2).max(260),
  durationMinutes: z.number().int().min(20).max(240).optional().default(40),
  term: z.string().trim().max(40).optional().default('Term 1'),
  language: z.string().trim().max(40).optional().default('English'),
  notes: z.string().trim().max(1000).optional().default('')
});

const lessonPlanJsonSchema = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    objectives: { type: 'array', items: { type: 'string' } },
    materials: { type: 'array', items: { type: 'string' } },
    introduction: { type: 'string' },
    development: { type: 'string' },
    conclusion: { type: 'string' },
    assessment: { type: 'string' },
    homework: { type: 'string' },
    inclusionNotes: { type: 'string' }
  },
  required: ['title', 'objectives', 'materials', 'introduction', 'development', 'conclusion', 'assessment']
};

teacherStudioRouter.post('/generate-lesson-plan', ...teacherOnly, async (req, res) => {
  const parsed = lessonPlanSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'INVALID_INPUT', message: 'Provide subject, class, and lesson topic.' });
  }
  const ai = getAiClient();
  if (!ai) {
    return res.status(503).json({
      error: 'AI_KEY_MISSING',
      message: 'GEMINI_API_KEY is not configured. Attach an API key in Settings > Secrets.'
    });
  }
  const d = parsed.data;
  try {
    const interaction = await ai.interactions.create({
      model: MODEL,
      input: [
        `Generate a practical, classroom-ready lesson plan in JSON.`,
        `Subject: ${d.subject} | Class: ${d.classLevel} | Term: ${d.term} | Duration: ${d.durationMinutes} min`,
        d.unit ? `Unit: ${d.unit}` : '',
        `Topic: ${d.topic}`,
        `Language: ${d.language}`,
        d.notes ? `Teacher notes: ${d.notes}` : '',
        `Allocate realistic minute timings inside introduction, development, and conclusion.`
      ].filter(Boolean).join('\n'),
      system_instruction: 'You are an experienced school curriculum specialist. Produce clear, concise, actionable lesson plans in valid JSON.',
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: lessonPlanJsonSchema
      }
    });
    const plan = parseJsonText<Record<string, unknown>>(interaction.output_text);
    return res.json({ plan });
  } catch (error) {
    return sendAiError(res, error, 'Could not generate lesson plan.');
  }
});

const quizSchema = z.object({
  subject: z.string().trim().min(2).max(120),
  classLevel: z.string().trim().min(1).max(80),
  topic: z.string().trim().min(2).max(260),
  questionCount: z.number().int().min(2).max(25).optional().default(5),
  difficulty: z.enum(['Easy', 'Balanced', 'Challenging']).optional().default('Balanced'),
  language: z.string().trim().max(40).optional().default('English')
});

teacherStudioRouter.post('/generate-quiz', ...teacherOnly, async (req, res) => {
  const parsed = quizSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'INVALID_INPUT', message: 'Provide subject, class, and topic.' });
  }
  const ai = getAiClient();
  if (!ai) {
    return res.status(503).json({
      error: 'AI_KEY_MISSING',
      message: 'GEMINI_API_KEY is not configured. Attach an API key in Settings > Secrets.'
    });
  }
  const d = parsed.data;
  try {
    const interaction = await ai.interactions.create({
      model: MODEL,
      input: [
        `Generate a fast formative classroom quiz with ${d.questionCount} questions.`,
        `Subject: ${d.subject} | Class: ${d.classLevel} | Topic: ${d.topic}`,
        `Difficulty: ${d.difficulty} | Language: ${d.language}`,
        `Use a mix of "mcq", "true_false", "fill_blank", and "short_answer". Include exact correctAnswer for every question and brief explanation in rubric.`
      ].join('\n'),
      system_instruction: 'Return strictly valid JSON matching the schema.',
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: examJsonSchema
      }
    });
    const quiz = parseJsonText<Record<string, unknown>>(interaction.output_text);
    return res.json({ quiz });
  } catch (error) {
    return sendAiError(res, error, 'Could not generate quiz.');
  }
});

const reportSchema = z.object({
  title: z.string().trim().max(180).optional().default(''),
  reportType: z.string().trim().min(2).max(80),
  recipient: z.string().trim().min(2).max(120),
  subject: z.string().trim().max(120).optional().default(''),
  classLevel: z.string().trim().max(80).optional().default(''),
  period: z.string().trim().max(80).optional().default(''),
  attendanceRate: z.string().trim().max(40).optional().default(''),
  passRate: z.string().trim().max(40).optional().default(''),
  notes: z.string().trim().min(5).max(3000)
});

const reportJsonSchema = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    summary: { type: 'string' },
    keyFindings: { type: 'array', items: { type: 'string' } },
    challenges: { type: 'array', items: { type: 'string' } },
    recommendations: { type: 'array', items: { type: 'string' } }
  },
  required: ['title', 'summary', 'keyFindings', 'challenges', 'recommendations']
};

teacherStudioRouter.post('/draft-report', ...teacherOnly, async (req, res) => {
  const parsed = reportSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'INVALID_INPUT', message: 'Add brief notes before drafting the report.' });
  }
  const ai = getAiClient();
  if (!ai) {
    return res.status(503).json({
      error: 'AI_KEY_MISSING',
      message: 'GEMINI_API_KEY is not configured. Attach an API key in Settings > Secrets.'
    });
  }
  const d = parsed.data;
  try {
    const interaction = await ai.interactions.create({
      model: MODEL,
      input: [
        `Draft a concise, formal school report for the ${d.recipient}.`,
        `Type: ${d.reportType} | Subject: ${d.subject || 'General'} | Class: ${d.classLevel || 'All'} | Period: ${d.period || 'Current'}`,
        d.attendanceRate ? `Attendance rate: ${d.attendanceRate}` : '',
        d.passRate ? `Pass rate: ${d.passRate}` : '',
        `Teacher notes:\n${d.notes}`
      ].filter(Boolean).join('\n'),
      system_instruction: 'Write concise, factual administrative school reports in JSON format without inventing metrics not supplied by the teacher.',
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: reportJsonSchema
      }
    });
    const report = parseJsonText<Record<string, unknown>>(interaction.output_text);
    return res.json({ report });
  } catch (error) {
    return sendAiError(res, error, 'Could not draft report.');
  }
});

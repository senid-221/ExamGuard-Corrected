import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRoles } from './auth.js';
import { withTenant } from './db.js';

export const examsRouter = Router();
const uuid = z.string().uuid();
const answerBody = z.object({ answer: z.unknown() });

examsRouter.get('/available', requireAuth, requireRoles('student'), async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    const result = await withTenant(req.user!.institutionId!, client => client.query(
      `SELECT e.id, e.title, e.instructions, e.duration_minutes, e.starts_at, e.ends_at,
              a.id AS attempt_id, a.status AS attempt_status, a.started_at,
              CASE WHEN (e.starts_at IS NULL OR e.starts_at <= now())
                     AND (e.ends_at IS NULL OR e.ends_at > now()) THEN true ELSE false END AS can_start
       FROM examinations e
       LEFT JOIN exam_attempts a ON a.exam_id=e.id AND a.student_id=$1
       WHERE e.institution_id=$2 AND e.status='published'
         AND (e.ends_at IS NULL OR e.ends_at > now())
         AND EXISTS (SELECT 1 FROM exam_assignments ea WHERE ea.exam_id=e.id AND ea.student_id=$1 AND ea.institution_id=$2)
       ORDER BY e.starts_at NULLS FIRST, e.title`,
      [req.user!.id, req.user!.institutionId]
    ));
    res.json({ exams: result.rows });
  } catch (error) { next(error); }
});


examsRouter.get('/history', requireAuth, requireRoles('student'), async (req, res, next) => {
  try {
    const result = await withTenant(req.user!.institutionId!, client => client.query(
      `SELECT a.id AS attempt_id, e.id AS exam_id, e.title, s.name AS subject_name,
              a.status, a.started_at, a.submitted_at, a.score,
              e.total_points,
              CASE WHEN a.score IS NOT NULL AND e.total_points > 0
                   THEN ROUND((a.score::numeric / NULLIF(e.total_points, 0)::numeric) * 100, 2)
                   ELSE NULL END AS percentage,
              a.ended_reason
       FROM exam_attempts a
       JOIN examinations e ON e.id = a.exam_id AND e.institution_id = a.institution_id
       LEFT JOIN subjects s ON s.id = e.subject_id AND s.institution_id = e.institution_id
       WHERE a.institution_id = $1 AND a.student_id = $2
       ORDER BY COALESCE(a.submitted_at, a.started_at) DESC, e.title
       LIMIT 200`,
      [req.user!.institutionId, req.user!.id]
    ));
    res.setHeader('Cache-Control', 'no-store');
    res.json({ history: result.rows });
  } catch (error) { next(error); }
});

examsRouter.post('/:examId/start', requireAuth, requireRoles('student'), async (req, res, next) => {
  try {
    const parsed = uuid.safeParse(req.params.examId);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_EXAM_ID' });
    const result = await withTenant(req.user!.institutionId!, async client => {
      const examResult = await client.query(
        `SELECT id, title, instructions, duration_minutes FROM examinations
         WHERE id=$1 AND institution_id=$2 AND status='published'
           AND (starts_at IS NULL OR starts_at <= now())
           AND (ends_at IS NULL OR ends_at > now())
           AND EXISTS (SELECT 1 FROM exam_assignments ea WHERE ea.exam_id=examinations.id AND ea.student_id=$3 AND ea.institution_id=$2)
         FOR SHARE`,
        [parsed.data, req.user!.institutionId, req.user!.id]
      );
      const exam = examResult.rows[0];
      if (!exam) return { error: 'EXAM_NOT_AVAILABLE' as const };
      const inserted = await client.query(
        `INSERT INTO exam_attempts(institution_id, exam_id, student_id)
         VALUES($1,$2,$3) ON CONFLICT(exam_id,student_id) DO NOTHING RETURNING id, started_at, status`,
        [req.user!.institutionId, exam.id, req.user!.id]
      );
      const attemptResult = inserted.rowCount
        ? inserted
        : await client.query('SELECT id, started_at, status FROM exam_attempts WHERE exam_id=$1 AND student_id=$2', [exam.id, req.user!.id]);
      const attempt = attemptResult.rows[0];
      if (attempt.status !== 'in_progress') return { error: 'ATTEMPT_ALREADY_FINISHED' as const, status: attempt.status };
      // Face Matching is disabled; exam questions are released after secure kiosk activation.
      return { exam, attempt, questions: [] };
    });
    if (result && 'error' in result) return res.status(result.error === 'EXAM_NOT_AVAILABLE' ? 404 : 409).json(result);
    res.json(result);
  } catch (error) { next(error); }
});

examsRouter.get('/attempts/:attemptId', requireAuth, requireRoles('student'), async (req, res, next) => {
  try {
    const parsed = uuid.safeParse(req.params.attemptId);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_ATTEMPT_ID' });
    const result = await withTenant(req.user!.institutionId!, async client => {
      const attempt = await client.query(
        `SELECT a.id, a.status, a.started_at, e.id AS exam_id, e.title, e.instructions,
                e.duration_minutes
         FROM exam_attempts a JOIN examinations e ON e.id=a.exam_id
         WHERE a.id=$1 AND a.student_id=$2 AND a.institution_id=$3`,
        [parsed.data, req.user!.id, req.user!.institutionId]
      );
      if (!attempt.rowCount) return null;
      const questions = await client.query(
        `SELECT q.id, q.question_type, q.prompt, q.options,
                COALESCE(eq.points_override, q.points) AS points, eq.position,
                aa.answer
         FROM exam_attempts a JOIN exam_questions eq ON eq.exam_id=a.exam_id
         JOIN questions q ON q.id=eq.question_id
         LEFT JOIN attempt_answers aa ON aa.attempt_id=a.id AND aa.question_id=q.id
         WHERE a.id=$1 ORDER BY eq.position`,
        [parsed.data]
      );
      return { attempt: attempt.rows[0], questions: questions.rows };
    });
    if (!result) return res.status(404).json({ error: 'ATTEMPT_NOT_FOUND' });
    res.json(result);
  } catch (error) { next(error); }
});

examsRouter.put('/attempts/:attemptId/answers/:questionId', requireAuth, requireRoles('student'), async (req, res, next) => {
  try {
    const attemptId = uuid.safeParse(req.params.attemptId);
    const questionId = uuid.safeParse(req.params.questionId);
    const body = answerBody.safeParse(req.body);
    if (!attemptId.success || !questionId.success || !body.success) return res.status(400).json({ error: 'INVALID_INPUT' });
    const result = await withTenant(req.user!.institutionId!, async client => {
      const active = await client.query(
        `SELECT a.id FROM exam_attempts a JOIN examinations e ON e.id=a.exam_id
         WHERE a.id=$1 AND a.student_id=$2 AND a.institution_id=$3 AND a.status='in_progress'
           AND now() < a.started_at + (e.duration_minutes * interval '1 minute')
           AND EXISTS (SELECT 1 FROM exam_questions eq WHERE eq.exam_id=a.exam_id AND eq.question_id=$4)
         FOR UPDATE OF a`,
        [attemptId.data, req.user!.id, req.user!.institutionId, questionId.data]
      );
      if (!active.rowCount) return false;
      await client.query(
        `INSERT INTO attempt_answers(attempt_id, question_id, answer)
         VALUES($1,$2,$3::jsonb)
         ON CONFLICT(attempt_id,question_id) DO UPDATE SET answer=EXCLUDED.answer, saved_at=now()`,
        [attemptId.data, questionId.data, JSON.stringify(body.data.answer)]
      );
      return true;
    });
    if (!result) return res.status(409).json({ error: 'ATTEMPT_NOT_ACTIVE_OR_QUESTION_INVALID' });
    res.json({ saved: true });
  } catch (error) { next(error); }
});

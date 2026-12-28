import { createDecipheriv } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRoles } from './auth.js';
import { withTenant } from './db.js';

export const identityRouter = Router();
const uuid = z.string().uuid();
const reviewBody = z.object({
  attemptId: uuid,
  result: z.enum(['possible_match','uncertain','possible_mismatch','no_face','multiple_faces','model_error'])
});
const decisionBody = z.object({
  decision: z.enum(['approved','rejected','needs_rescan']),
  note: z.string().trim().max(1000).optional()
});

function decryptPhoto(row: any): Buffer {
  const key = process.env.IDENTITY_ENCRYPTION_KEY;
  if (!key || !/^[a-fA-F0-9]{64}$/.test(key)) throw new Error('IDENTITY_ENCRYPTION_KEY is not configured.');
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(key, 'hex'), row.iv);
  decipher.setAuthTag(row.auth_tag);
  return Buffer.concat([decipher.update(row.encrypted_photo), decipher.final()]);
}

// A student can retrieve only their own reference photo, and only while authenticated.
identityRouter.get('/my-reference-photo', requireAuth, requireRoles('student'), async (req, res, next) => {
  try {
    const result = await withTenant(req.user!.institutionId!, client => client.query(
      'SELECT encrypted_photo, iv, auth_tag, mime_type FROM student_identity_photos WHERE student_id=$1 AND institution_id=$2',
      [req.user!.id, req.user!.institutionId]
    ));
    if (!result.rowCount) return res.status(404).json({ error: 'REFERENCE_PHOTO_NOT_FOUND' });
    const photo = decryptPhoto(result.rows[0]);
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('Pragma', 'no-cache');
    res.json({ dataUrl: `data:${result.rows[0].mime_type};base64,${photo.toString('base64')}` });
  } catch (error) { next(error); }
});

identityRouter.post('/match-reviews', requireAuth, requireRoles('student'), async (req, res, next) => {
  try {
    const parsed = reviewBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_INPUT' });
    const result = await withTenant(req.user!.institutionId!, async client => {
      const attempt = await client.query(
        `SELECT id FROM exam_attempts WHERE id=$1 AND student_id=$2 AND institution_id=$3 AND status='in_progress' FOR UPDATE`,
        [parsed.data.attemptId, req.user!.id, req.user!.institutionId]
      );
      if (!attempt.rowCount) return null;
      const saved = await client.query(
        `INSERT INTO student_identity_match_reviews(institution_id,student_id,attempt_id,match_result)
         VALUES($1,$2,$3,$4)
         ON CONFLICT(attempt_id) DO UPDATE SET match_result=EXCLUDED.match_result,
           status='pending', teacher_id=NULL, teacher_note=NULL, reviewed_at=NULL, created_at=now()
         RETURNING id,status,match_result,created_at`,
        [req.user!.institutionId, req.user!.id, parsed.data.attemptId, parsed.data.result]
      );
      return saved.rows[0];
    });
    if (!result) return res.status(404).json({ error: 'ACTIVE_ATTEMPT_NOT_FOUND' });
    res.status(202).json({ review: result, message: 'Identity check sent for teacher review. Keep this page open.' });
  } catch (error) { next(error); }
});


identityRouter.get('/match-reviews/attempt/:attemptId', requireAuth, requireRoles('student'), async (req, res, next) => {
  try {
    const id = uuid.safeParse(req.params.attemptId);
    if (!id.success) return res.status(400).json({ error: 'INVALID_ATTEMPT_ID' });
    const result = await withTenant(req.user!.institutionId!, client => client.query(
      'SELECT r.status,r.match_result,r.teacher_note,r.reviewed_at,a.started_at FROM student_identity_match_reviews r JOIN exam_attempts a ON a.id=r.attempt_id WHERE r.attempt_id=$1 AND r.student_id=$2 AND r.institution_id=$3',
      [id.data, req.user!.id, req.user!.institutionId]
    ));
    if (!result.rowCount) return res.status(404).json({ error: 'REVIEW_NOT_FOUND' });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ review: result.rows[0] });
  } catch (error) { next(error); }
});

identityRouter.get('/match-reviews', requireAuth, requireRoles('it_teacher','teacher','institution_admin'), async (req, res, next) => {
  try {
    const result = await withTenant(req.user!.institutionId!, client => client.query(
      `SELECT r.id,r.match_result,r.status,r.teacher_note,r.created_at,r.reviewed_at,
              u.full_name AS student_name,u.sdms_code,e.title AS exam_title
       FROM student_identity_match_reviews r
       JOIN users u ON u.id=r.student_id
       JOIN exam_attempts a ON a.id=r.attempt_id
       JOIN examinations e ON e.id=a.exam_id
       WHERE r.institution_id=$1
       ORDER BY CASE WHEN r.status='pending' THEN 0 ELSE 1 END, r.created_at DESC
       LIMIT 100`,
      [req.user!.institutionId]
    ));
    res.json({ reviews: result.rows });
  } catch (error) { next(error); }
});

identityRouter.get('/match-reviews/:reviewId/reference-photo', requireAuth, requireRoles('it_teacher','teacher','institution_admin'), async (req, res, next) => {
  try {
    const id = uuid.safeParse(req.params.reviewId);
    if (!id.success) return res.status(400).json({ error: 'INVALID_REVIEW_ID' });
    const result = await withTenant(req.user!.institutionId!, client => client.query(
      `SELECT p.encrypted_photo,p.iv,p.auth_tag,p.mime_type
       FROM student_identity_match_reviews r
       JOIN student_identity_photos p
         ON p.student_id=r.student_id AND p.institution_id=r.institution_id
       WHERE r.id=$1 AND r.institution_id=$2`,
      [id.data, req.user!.institutionId]
    ));
    if (!result.rowCount) return res.status(404).json({ error: 'REFERENCE_PHOTO_NOT_FOUND' });
    const mimeType = String(result.rows[0].mime_type || '').toLowerCase();
    if (!['image/jpeg','image/png','image/webp'].includes(mimeType)) {
      return res.status(415).json({ error: 'UNSUPPORTED_REFERENCE_PHOTO_TYPE' });
    }
    const photo = decryptPhoto(result.rows[0]);
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Content-Length', String(photo.length));
    res.setHeader('Content-Disposition', 'inline; filename="sdms-reference-photo"');
    res.setHeader('Cache-Control', 'no-store, private, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(photo);
  } catch (error) { next(error); }
});
identityRouter.patch('/match-reviews/:reviewId', requireAuth, requireRoles('it_teacher','teacher','institution_admin'), async (req, res, next) => {
  try {
    const id = uuid.safeParse(req.params.reviewId);
    const body = decisionBody.safeParse(req.body);
    if (!id.success || !body.success) return res.status(400).json({ error: 'INVALID_INPUT' });
    const result = await withTenant(req.user!.institutionId!, async client => {
      const current = await client.query(
        `SELECT id, attempt_id, student_id
         FROM student_identity_match_reviews
         WHERE id=$1 AND institution_id=$2 AND status IN ('pending','rejected')
         FOR UPDATE`,
        [id.data, req.user!.institutionId]
      );
      if (!current.rowCount) return null;

      let startedAt: string | null = null;
      if (body.data.decision === 'approved') {
        // Approval and exam start are one transaction. Never mark identity approved
        // if the associated student attempt is no longer active or does not belong
        // to the student recorded on this review.
        const attempt = await client.query(
          `UPDATE exam_attempts
           SET started_at=COALESCE(started_at, now())
           WHERE id=$1 AND student_id=$2 AND institution_id=$3 AND status='in_progress'
           RETURNING started_at`,
          [current.rows[0].attempt_id, current.rows[0].student_id, req.user!.institutionId]
        );
        if (!attempt.rowCount) return null;
        startedAt = attempt.rows[0].started_at;
      }

      const updated = await client.query(
        `UPDATE student_identity_match_reviews
         SET status=$1, teacher_id=$2, teacher_note=$3, reviewed_at=now()
         WHERE id=$4 AND institution_id=$5 AND status IN ('pending','rejected')
         RETURNING id,status,match_result,teacher_note,reviewed_at,attempt_id`,
        [body.data.decision, req.user!.id, body.data.note ?? null, id.data, req.user!.institutionId]
      );
      if (!updated.rowCount) return null;
      return { ...updated.rows[0], started_at: startedAt };
    });
    if (!result) return res.status(404).json({ error: 'PENDING_REVIEW_NOT_FOUND' });
    res.json({ review: result });
  } catch (error) { next(error); }
});

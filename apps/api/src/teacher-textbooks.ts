import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRoles } from './auth.js';
import { withTenant } from './db.js';

export const teacherTextbooksRouter = Router();
const teacherOnly = [requireAuth, requireRoles('teacher')];
const uploadSchema = z.object({
  subjectId: z.string().uuid(),
  title: z.string().trim().min(2).max(220),
  gradeLevel: z.string().trim().min(1).max(40),
  unitTopics: z.string().trim().max(4000).optional().default(''),
  curriculumVersion: z.string().trim().max(100).optional().default('Rwanda CBC'),
  fileName: z.string().trim().min(1).max(180),
  mimeType: z.literal('application/pdf'),
  base64: z.string().min(100).max(70_000_000)
});

teacherTextbooksRouter.get('/my-documents', ...teacherOnly, async (req, res, next) => {
  try {
    const rows = await withTenant(req.user!.institutionId!, client => client.query(
      `SELECT d.id, d.subject_id AS "subjectId", s.name AS "subjectName",
              d.title, d.grade_level AS "gradeLevel", d.unit_topics AS "unitTopics",
              d.curriculum_version AS "curriculumVersion", d.file_name AS "fileName",
              d.file_size_bytes AS "fileSizeBytes", d.created_at AS "createdAt",
              d.uploaded_by = $2 AS "uploadedByMe"
       FROM teacher_reference_documents d
       JOIN subjects s ON s.id=d.subject_id AND s.institution_id=$1
       WHERE d.institution_id=$1
       ORDER BY lower(s.name), d.grade_level, d.title`,
      [req.user!.institutionId, req.user!.id]
    ));
    res.json({ documents: rows.rows });
  } catch (error) { next(error); }
});

teacherTextbooksRouter.post('/my-documents', ...teacherOnly, async (req, res, next) => {
  try {
    const parsed = uploadSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_TEXTBOOK_UPLOAD', details: parsed.error.flatten() });
    const input = parsed.data;
    const bytes = Buffer.from(input.base64, 'base64');
    if (bytes.length < 100 || bytes.length > 50 * 1024 * 1024 ||
        !bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
      return res.status(400).json({ error: 'PDF_INVALID_OR_TOO_LARGE', message: 'Choose a valid PDF no larger than 50 MB.' });
    }
    const saved = await withTenant(req.user!.institutionId!, async client => {
      const subject = await client.query(
        'SELECT id, name FROM subjects WHERE id=$1 AND institution_id=$2',
        [input.subjectId, req.user!.institutionId]
      );
      if (!subject.rowCount) return null;
      const result = await client.query(
        `INSERT INTO teacher_reference_documents
          (institution_id, subject_id, uploaded_by, title, grade_level, unit_topics,
           curriculum_version, file_name, mime_type, file_size_bytes, file_data)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'application/pdf',$9,$10)
         RETURNING id, created_at`,
        [req.user!.institutionId, input.subjectId, req.user!.id, input.title,
         input.gradeLevel, input.unitTopics, input.curriculumVersion, input.fileName,
         bytes.length, bytes]
      );
      await client.query(
        `INSERT INTO audit_events(institution_id, actor_id, event_type, target_type, target_id, metadata)
         VALUES ($1,$2,'teacher_textbook_uploaded','teacher_reference_document',$3,$4::jsonb)`,
        [req.user!.institutionId, req.user!.id, result.rows[0].id,
         JSON.stringify({ title: input.title, subject: subject.rows[0].name, gradeLevel: input.gradeLevel, fileName: input.fileName, fileSizeBytes: bytes.length })]
      );
      return { id: result.rows[0].id, createdAt: result.rows[0].created_at, subjectName: subject.rows[0].name };
    });
    if (!saved) return res.status(404).json({ error: 'SUBJECT_NOT_FOUND' });
    res.status(201).json({ document: { ...saved, title: input.title, gradeLevel: input.gradeLevel, fileName: input.fileName, fileSizeBytes: bytes.length } });
  } catch (error) { next(error); }
});

teacherTextbooksRouter.delete('/my-documents/:documentId', ...teacherOnly, async (req, res, next) => {
  try {
    const id = z.string().uuid().safeParse(req.params.documentId);
    if (!id.success) return res.status(400).json({ error: 'INVALID_DOCUMENT_ID' });
    const deleted = await withTenant(req.user!.institutionId!, async client => {
      const result = await client.query(
        `DELETE FROM teacher_reference_documents
         WHERE id=$1 AND institution_id=$2 AND uploaded_by=$3
         RETURNING id, title`,
        [id.data, req.user!.institutionId, req.user!.id]
      );
      if (result.rowCount) await client.query(
        `INSERT INTO audit_events(institution_id, actor_id, event_type, target_type, target_id, metadata)
         VALUES ($1,$2,'teacher_textbook_deleted','teacher_reference_document',$3,$4::jsonb)`,
        [req.user!.institutionId, req.user!.id, result.rows[0].id, JSON.stringify({ title: result.rows[0].title })]
      );
      return (result.rowCount ?? 0) > 0;
    });
    if (!deleted) return res.status(404).json({ error: 'DOCUMENT_NOT_FOUND_OR_NOT_OWNED' });
    res.json({ success: true });
  } catch (error) { next(error); }
});

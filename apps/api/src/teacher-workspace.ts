import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRoles } from './auth.js';
import { withTenant } from './db.js';

export const teacherWorkspaceRouter = Router();
const selectionSchema = z.object({
  classIds: z.array(z.string().uuid()).min(1).max(40)
});

const resourceSchema = z.object({
  draftId: z.string().uuid(),
  payload: z.object({
    resourceType: z.enum(['lesson_plan', 'quiz', 'report']),
    resourceId: z.string().trim().min(1).max(120),
    item: z.record(z.unknown()),
    deleted: z.boolean().optional().default(false)
  })
});

teacherWorkspaceRouter.get('/options', requireAuth, requireRoles('teacher'), async (req, res, next) => {
  try {
    const institutionId = req.user!.institutionId!;
    const data = await withTenant(institutionId, async client => {
      // Keep the default S1-S6 parent classes available even if an IT Teacher
      // has not opened the Classes & Students page yet.
      await client.query(
        `INSERT INTO institution_classes(institution_id, grade, name, created_by)
         SELECT $1, grade, 'S' || grade::text, $2
         FROM generate_series(1, 6) AS series(grade)
         ON CONFLICT(institution_id, name) DO NOTHING`,
        [institutionId, req.user!.id]
      );
      // Seed the Rwanda national curriculum catalogue for this institution.
      // Stable codes and ON CONFLICT make this safe to run on every workspace load.
      await client.query(`
        INSERT INTO subjects (institution_id, name, code)
        SELECT $1, catalogue.name, catalogue.code
        FROM (VALUES
          ('Kinyarwanda', 'RW-KINYARWANDA'),
          ('Rwanda Sign Language', 'RW-SIGN-LANGUAGE'),
          ('English', 'RW-ENGLISH'),
          ('French', 'RW-FRENCH'),
          ('Kiswahili', 'RW-KISWAHILI'),
          ('Mathematics', 'RW-MATHEMATICS'),
          ('Basic Mathematics', 'RW-BASIC-MATHS'),
          ('Social Studies and Religious Education', 'RW-SOCIAL-RELIGIOUS'),
          ('Science and Elementary Technology (SET)', 'RW-SET'),
          ('Creative Arts (Fine Arts and Music)', 'RW-CREATIVE-ARTS'),
          ('Physical Education and Sports', 'RW-PE-SPORTS'),
          ('Co-curricular Activities', 'RW-CO-CURRICULAR'),
          ('Physics', 'RW-PHYSICS'),
          ('Chemistry', 'RW-CHEMISTRY'),
          ('Biology and Health Sciences', 'RW-BIOLOGY-HEALTH'),
          ('Geography and Environment', 'RW-GEOGRAPHY-ENV'),
          ('Geography', 'RW-GEOGRAPHY'),
          ('History and Citizenship', 'RW-HISTORY-CITIZENSHIP'),
          ('History', 'RW-HISTORY'),
          ('Entrepreneurship', 'RW-ENTREPRENEURSHIP'),
          ('Information and Communication Technology (ICT)', 'RW-ICT'),
          ('Religion and Ethics', 'RW-RELIGION-ETHICS'),
          ('Music, Dance and Drama', 'RW-MUSIC-DANCE-DRAMA'),
          ('Fine Arts and Crafts', 'RW-FINE-ARTS-CRAFTS'),
          ('Home Sciences', 'RW-HOME-SCIENCES'),
          ('Farming (Agriculture and Animal Husbandry)', 'RW-FARMING'),
          ('Psychology', 'RW-PSYCHOLOGY'),
          ('Literature in English', 'RW-LITERATURE-ENGLISH'),
          ('Economics', 'RW-ECONOMICS'),
          ('General and Religious Studies', 'RW-GENERAL-RELIGIOUS'),
          ('Financial Accounting', 'RW-FINANCIAL-ACCOUNTING'),
          ('Management Accounting', 'RW-MANAGEMENT-ACCOUNTING'),
          ('Taxation', 'RW-TAXATION'),
          ('Auditing', 'RW-AUDITING'),
          ('General Studies and Communication Skills', 'RW-GENERAL-COMMS'),
          ('Mathematics for Accounting', 'RW-MATHS-ACCOUNTING'),
          ('ICT in Accounting', 'RW-ICT-ACCOUNTING'),
          ('Fundamentals of Nursing', 'RW-NURSING-FUNDAMENTALS'),
          ('Clinical Attachment', 'RW-CLINICAL-ATTACHMENT'),
          ('Holiday Clinical Placement', 'RW-CLINICAL-PLACEMENT'),
          ('Ethics and Professional Code of Conduct', 'RW-PROFESSIONAL-ETHICS'),
          ('Medical Pathologies and Infectious Diseases', 'RW-MEDICAL-PATHOLOGIES'),
          ('Surgical Pathologies', 'RW-SURGICAL-PATHOLOGIES'),
          ('Pharmacology', 'RW-PHARMACOLOGY'),
          ('Maternal and Child Health', 'RW-MATERNAL-CHILD-HEALTH'),
          ('Citizenship', 'RW-CITIZENSHIP')
        ) AS catalogue(name, code)
        ON CONFLICT (institution_id, code) DO NOTHING
      `, [institutionId]);
      // Use one query at a time on this checked-out pg client.
      const institution = await client.query(
        'SELECT id, name FROM institutions WHERE id=$1',
        [institutionId]
      );
      const subjects = await client.query(
        'SELECT id, name, code FROM subjects WHERE institution_id=$1 ORDER BY name',
        [institutionId]
      );
      const classes = await client.query(
        `SELECT c.id, c.name, c.grade, c.section, c.parent_id AS "parentId",
                count(u.id)::int AS "studentCount"
         FROM institution_classes c
         LEFT JOIN users u ON u.class_id=c.id AND u.role::text='student'
         WHERE c.institution_id=$1
         GROUP BY c.id
         ORDER BY c.grade, c.parent_id NULLS FIRST, c.section NULLS FIRST`,
        [institutionId]
      );
      return { institution: institution.rows[0] ?? null, subjects: subjects.rows, classes: classes.rows };
    });
    res.json(data);
  } catch (error) { next(error); }
});

teacherWorkspaceRouter.post('/students', requireAuth, requireRoles('teacher'), async (req, res, next) => {
  try {
    const parsed = selectionSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_SELECTION', details: parsed.error.flatten() });
    const institutionId = req.user!.institutionId!;
    const students = await withTenant(institutionId, async client => {
      const classes = await client.query(
        `WITH RECURSIVE selected_classes AS (
           SELECT id, parent_id FROM institution_classes
           WHERE institution_id=$1 AND id=ANY($2::uuid[])
           UNION
           SELECT child.id, child.parent_id FROM institution_classes child
           JOIN selected_classes parent ON child.parent_id=parent.id
           WHERE child.institution_id=$1
         )
         SELECT id FROM selected_classes`,
        [institutionId, parsed.data.classIds]
      );
      if (!classes.rowCount) return [];
      const classIds = classes.rows.map(row => row.id);
      const result = await client.query(
        `SELECT id, full_name AS "fullName", sdms_code AS "sdmsCode", class_id AS "classId"
         FROM users
         WHERE institution_id=$1 AND role::text='student'
           AND is_active=true AND class_id=ANY($2::uuid[])
         ORDER BY full_name`,
        [institutionId, classIds]
      );
      return result.rows;
    });
    res.json({ students });
  } catch (error) { next(error); }
});


// Teacher lesson plans, quizzes and reports use the existing tenant-scoped,
// versioned JSON draft store. No new database or migration is required.
teacherWorkspaceRouter.get('/resources', requireAuth, requireRoles('teacher'), async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const result = await withTenant(req.user!.institutionId!, client => client.query(
      `WITH latest AS (
         SELECT DISTINCT ON (draft_id) draft_id AS "draftId", version, payload,
                created_at AS "updatedAt"
         FROM exam_builder_drafts
         WHERE institution_id=$1 AND teacher_id=$2
           AND payload->>'resourceType' IN ('lesson_plan', 'quiz', 'report')
         ORDER BY draft_id, version DESC
       )
       SELECT * FROM latest
       WHERE coalesce(payload->>'deleted', 'false') <> 'true'
       ORDER BY "updatedAt" DESC
       LIMIT 200`,
      [req.user!.institutionId, req.user!.id]
    ));
    res.json({ resources: result.rows });
  } catch (error) { next(error); }
});

teacherWorkspaceRouter.post('/resources', requireAuth, requireRoles('teacher'), async (req, res, next) => {
  try {
    const parsed = resourceSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_WORKSPACE_RESOURCE', details: parsed.error.flatten() });
    const payloadText = JSON.stringify(parsed.data.payload);
    if (Buffer.byteLength(payloadText, 'utf8') > 900_000) return res.status(413).json({ error: 'RESOURCE_TOO_LARGE' });
    const saved = await withTenant(req.user!.institutionId!, async client => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [parsed.data.draftId]);
      const latest = await client.query(
        `SELECT version, payload FROM exam_builder_drafts
         WHERE institution_id=$1 AND teacher_id=$2 AND draft_id=$3
         ORDER BY version DESC LIMIT 1`,
        [req.user!.institutionId, req.user!.id, parsed.data.draftId]
      );
      const previous = latest.rows[0];
      if (previous && JSON.stringify(previous.payload) === payloadText) {
        return { version: previous.version, unchanged: true };
      }
      const version = Number(previous?.version ?? 0) + 1;
      await client.query(
        `INSERT INTO exam_builder_drafts (institution_id, teacher_id, draft_id, version, payload)
         VALUES ($1,$2,$3,$4,$5::jsonb)`,
        [req.user!.institutionId, req.user!.id, parsed.data.draftId, version, payloadText]
      );
      return { version, unchanged: false };
    });
    res.json({ ok: true, ...saved });
  } catch (error) { next(error); }
});

teacherWorkspaceRouter.delete('/resources/:draftId', requireAuth, requireRoles('teacher'), async (req, res, next) => {
  try {
    const parsedId = z.string().uuid().safeParse(req.params.draftId);
    if (!parsedId.success) return res.status(400).json({ error: 'INVALID_RESOURCE_ID' });
    const result = await withTenant(req.user!.institutionId!, async client => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [parsedId.data]);
      const latest = await client.query(
        `SELECT version, payload FROM exam_builder_drafts
         WHERE institution_id=$1 AND teacher_id=$2 AND draft_id=$3
         ORDER BY version DESC LIMIT 1`,
        [req.user!.institutionId, req.user!.id, parsedId.data]
      );
      const previous = latest.rows[0];
      if (!previous || !['lesson_plan', 'quiz', 'report'].includes(previous.payload?.resourceType)) return false;
      const payloadText = JSON.stringify({ ...previous.payload, deleted: true });
      await client.query(
        `INSERT INTO exam_builder_drafts (institution_id, teacher_id, draft_id, version, payload)
         VALUES ($1,$2,$3,$4,$5::jsonb)`,
        [req.user!.institutionId, req.user!.id, parsedId.data, Number(previous.version) + 1, payloadText]
      );
      return true;
    });
    if (!result) return res.status(404).json({ error: 'RESOURCE_NOT_FOUND' });
    res.json({ deleted: true });
  } catch (error) { next(error); }
});

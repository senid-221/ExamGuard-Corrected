import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRoles } from './auth.js';
import { withTenant } from './db.js';

export const teacherWorkspaceRouter = Router();
const selectionSchema = z.object({
  classIds: z.array(z.string().uuid()).min(1).max(40)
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

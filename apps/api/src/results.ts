import { Router } from 'express';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { requireAuth, requireRoles } from './auth.js';
import { withTenant } from './db.js';

export const resultsRouter = Router();
const educator = requireRoles('it_teacher', 'teacher', 'institution_admin');

resultsRouter.get('/exams', requireAuth, educator, async (req, res, next) => {
  try {
    const result = await withTenant(req.user!.institutionId!, client => client.query(
      `SELECT id,title,status FROM examinations
       WHERE institution_id=$1 ORDER BY title`,
      [req.user!.institutionId]
    ));
    res.json({ exams: result.rows });
  } catch (error) { next(error); }
});

resultsRouter.get('/export.xlsx', requireAuth, educator, async (req, res, next) => {
  try {
    const parsed = req.query.examId === undefined ? null : z.string().uuid().safeParse(req.query.examId);
    if (parsed && parsed !== null && !parsed.success) return res.status(400).json({ error: 'INVALID_EXAM_ID' });
    const examId = parsed && parsed !== null ? parsed.data : null;
    const payload = await withTenant(req.user!.institutionId!, async client => {
      const rows = await client.query(
        `SELECT u.sdms_code,u.full_name,e.id AS exam_id,e.title AS exam_title,
                COALESCE(NULLIF(e.total_points,0),(
                  SELECT SUM(COALESCE(eq.points_override,q.points))
                  FROM exam_questions eq JOIN questions q ON q.id=eq.question_id
                  WHERE eq.exam_id=e.id
                ),0)::numeric AS total_points,
                a.score,a.status,a.submitted_at
         FROM users u
         CROSS JOIN examinations e
         LEFT JOIN exam_attempts a ON a.exam_id=e.id AND a.student_id=u.id
         WHERE u.institution_id=$1 AND u.role='student'
           AND e.institution_id=$1 AND ($2::uuid IS NULL OR e.id=$2)
         ORDER BY e.title,u.full_name`,
        [req.user!.institutionId, examId]
      );
      return rows.rows;
    });

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'ExamGuard';
    workbook.created = new Date();
    const sheet = workbook.addWorksheet('Student Marks', { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.columns = [
      { header: 'SDMS Code', key: 'sdms', width: 20 },
      { header: 'Student Name', key: 'student', width: 30 },
      { header: 'Examination', key: 'exam', width: 34 },
      { header: 'Marks', key: 'score', width: 14 },
      { header: 'Total Marks', key: 'total', width: 16 },
      { header: 'Percentage', key: 'percentage', width: 15 },
      { header: 'Status', key: 'status', width: 20 },
      { header: 'Submitted At', key: 'submitted', width: 24 }
    ];
    const header = sheet.getRow(1);
    header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF173B65' } };
    for (const row of payload) {
      const score = row.score === null ? null : Number(row.score);
      const total = Number(row.total_points ?? 0);
      sheet.addRow({
        sdms: row.sdms_code ?? '',
        student: row.full_name,
        exam: row.exam_title,
        score,
        total,
        percentage: score !== null && total > 0 ? score / total : null,
        status: row.status ?? 'not_started',
        submitted: row.submitted_at ? new Date(row.submitted_at) : null
      });
    }
    sheet.getColumn('percentage').numFmt = '0.00%';
    sheet.getColumn('score').numFmt = '0.00';
    sheet.getColumn('total').numFmt = '0.00';
    sheet.getColumn('submitted').numFmt = 'yyyy-mm-dd hh:mm';
    sheet.autoFilter = { from: 'A1', to: `H${Math.max(1, sheet.rowCount)}` };
    sheet.eachRow((row: ExcelJS.Row, rowNumber: number) => {
      if (rowNumber > 1 && rowNumber % 2 === 0) {
        row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F6FA' } };
      }
    });
    const buffer = await workbook.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="examguard-student-marks-${new Date().toISOString().slice(0,10)}.xlsx"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(Buffer.from(buffer));
  } catch (error) { next(error); }
});

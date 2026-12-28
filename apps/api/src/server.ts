import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { authRouter } from './routes/auth.js';
import { studentsRouter } from './students.js';
import { examSecurityRouter } from './exam-security.js';
import { examsRouter } from './exams.js';
import { identityRouter } from './identity.js';
import { resultsRouter } from './results.js';
import { aiRouter } from './ai.js';
import { institutionsRouter } from './institutions.js';
import { staffRouter } from './staff.js';
import { classesRouter } from './classes.js';
import { teacherWorkspaceRouter } from './teacher-workspace.js';
import { teacherLibraryRouter } from './teacher-library.js';
import { teacherTextbooksRouter } from './teacher-textbooks.js';
import { teacherExamsRouter } from './teacher-exams.js';
import { teacherStudioRouter } from './teacher-studio.js';
import { bootstrapPlatformAdmin } from './platform-admin-bootstrap.js';
import { kioskRouter } from './kiosk.js';

const isEmbedded = process.env.EXAMGUARD_EMBEDDED === 'true';

export const app = express();
app.disable('x-powered-by');
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  contentSecurityPolicy: isEmbedded ? false : undefined,
  frameguard: isEmbedded ? false : undefined
}));
app.use(cors({ origin: process.env.WEB_ORIGIN ?? true, credentials: true }));
app.use(express.json({ limit: '72mb' }));

app.get('/api/health', (_req, res) => res.json({ status: 'ok', service: 'examguard-api', version: '0.2.0' }));
app.get('/api/platform', (_req, res) => res.json({
  name: 'ExamGuard', mode: 'multi-tenant',
  modules: ['institutions', 'users', 'question-bank', 'examinations', 'results']
}));
app.use('/api/auth', authRouter);
app.use('/api/institutions', institutionsRouter);
app.use('/api/staff', staffRouter);
app.use('/api/classes', classesRouter);
app.use('/api/teacher-workspace', teacherWorkspaceRouter);
app.use('/api/teacher-library', teacherLibraryRouter);
app.use('/api/teacher-library', teacherTextbooksRouter);
app.use('/api/teacher-exams', teacherExamsRouter);
app.use('/api/teacher-studio', teacherStudioRouter);
app.use('/api/students', studentsRouter);
app.use('/api/exam-security', examSecurityRouter);
app.use('/api/exams', examsRouter);
app.use('/api/identity', identityRouter);
app.use('/api/results', resultsRouter);
app.use('/api/ai', aiRouter);
app.use('/api/kiosk', kioskRouter);

if (!isEmbedded) {
  // In the deployment bundle, the Vite build is assembled into dist/public.
  const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
  const webDirectory = path.join(currentDirectory, 'public');
  app.use(express.static(webDirectory));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(webDirectory, 'index.html'), (error) => {
      if (error) next(error);
    });
  });

  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error(err);
    res.status(500).json({ error: 'INTERNAL_SERVER_ERROR', message: 'An unexpected error occurred.' });
  });

  const port = Number(process.env.PORT ?? 3000);
  bootstrapPlatformAdmin()
    .then(() => {
      app.listen(port, '0.0.0.0', () => console.log(`ExamGuard listening on :${port}`));
    })
    .catch((error) => {
      console.error('ExamGuard startup failed during Platform Admin bootstrap:', error);
      process.exit(1);
    });
}

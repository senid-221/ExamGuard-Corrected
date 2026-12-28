import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Request, Response, NextFunction } from 'express';
import { createServer as createViteServer } from 'vite';

process.env.EXAMGUARD_EMBEDDED = 'true';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(__dirname, 'apps', 'web');
const port = Number(process.env.PORT ?? 3000);

async function start() {
  const { app } = await import('./apps/api/src/server.ts');
  const { bootstrapPlatformAdmin } = await import('./apps/api/src/platform-admin-bootstrap.ts');

  try {
    await bootstrapPlatformAdmin();
  } catch (error) {
    console.warn('[ExamGuard] Platform Admin bootstrap skipped:', error instanceof Error ? error.message : error);
  }

  const vite = await createViteServer({
    root: webRoot,
    configFile: path.join(webRoot, 'vite.config.ts'),
    server: {
      middlewareMode: true,
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
    appType: 'spa',
  });

  app.use(vite.middlewares);

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error(err);
    res.status(500).json({ error: 'INTERNAL_SERVER_ERROR', message: 'An unexpected error occurred.' });
  });

  app.listen(port, '0.0.0.0', () => {
    console.log(`ExamGuard unified server listening on http://0.0.0.0:${port}`);
  });
}

start().catch((error) => {
  console.error('ExamGuard server failed to start:', error);
  process.exit(1);
});

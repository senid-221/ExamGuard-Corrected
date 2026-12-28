import bcrypt from 'bcryptjs';
import { platformPool } from './db.js';

/**
 * Creates the initial global administrator exactly once.
 * Credentials are read only from server-side environment variables.
 */
export async function bootstrapPlatformAdmin(): Promise<void> {
  const email = process.env.PLATFORM_ADMIN_EMAIL?.trim().toLowerCase();
  const fullName = process.env.PLATFORM_ADMIN_NAME?.trim() || 'ExamGuard Platform Administrator';
  const password = process.env.PLATFORM_ADMIN_PASSWORD;

  const configured = [email, password].filter(Boolean).length;
  if (configured === 0) {
    console.warn('Platform Admin bootstrap skipped: PLATFORM_ADMIN_EMAIL and PLATFORM_ADMIN_PASSWORD are not configured.');
    return;
  }
  if (!email || !password) {
    throw new Error('Set both PLATFORM_ADMIN_EMAIL and PLATFORM_ADMIN_PASSWORD to bootstrap the first Platform Admin.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('PLATFORM_ADMIN_EMAIL must be a valid email address.');
  }
  if (password.length < 8 || password.length > 200) {
    throw new Error('PLATFORM_ADMIN_PASSWORD must be between 8 and 200 characters.');
  }
  if (!platformPool) {
    throw new Error('PLATFORM_DATABASE_URL is required when Platform Admin bootstrap environment variables are configured.');
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const result = await platformPool.query(
    'SELECT examguard_platform_bootstrap_admin($1, $2, $3) AS result',
    [email, fullName, passwordHash]
  );
  const outcome = result.rows[0]?.result as { created?: boolean; reason?: string; email?: string } | undefined;
  if (outcome?.created) {
    console.info('Initial ExamGuard Platform Admin account created from environment configuration.');
  } else {
    console.info('Platform Admin bootstrap skipped because a Platform Admin account already exists.');
  }
}

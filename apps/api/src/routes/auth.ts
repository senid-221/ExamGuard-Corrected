import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { hasDatabase, pool, platformPool, withTenant } from '../db.js';
import { requireAuth, signAccessToken, type AuthUser } from '../auth.js';

export const authRouter = Router();

authRouter.get('/mode', (_req, res) => {
  res.json({ demoMode: !hasDatabase });
});

authRouter.post('/preview-teacher', (_req, res) => {
  if (hasDatabase) return res.status(404).json({ error: 'NOT_FOUND' });
  const user: AuthUser = {
    id: 'preview-teacher-001',
    email: 'teacher@examguard.rw',
    fullName: 'Claire Mukamana',
    role: 'teacher',
    institutionId: 'preview-institution-001',
    mustChangePassword: false
  };
  const accessToken = signAccessToken(user);
  return res.json({
    accessToken,
    tokenType: 'Bearer',
    expiresIn: '8h',
    mustChangePassword: false,
    user
  });
});

const loginSchema = z.object({
  identifier: z.string().trim().min(2).max(254),
  password: z.string().min(1).max(200)
});
authRouter.post('/login', async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_INPUT' });
    const result = await pool.query(
      `SELECT id, email, full_name, role, institution_id, password_hash, is_active, must_change_password, blocked_until
       FROM examguard_auth_user_by_email($1)`, [parsed.data.identifier]
    );
    const row = result.rows[0];
    const valid = row?.password_hash ? await bcrypt.compare(parsed.data.password, row.password_hash) : false;
    if (!row || !valid || !row.is_active) return res.status(401).json({ error: 'INVALID_CREDENTIALS' });
    if (row.blocked_until && new Date(row.blocked_until).getTime() > Date.now()) {
      return res.status(423).json({ error: 'ACCOUNT_TEMPORARILY_LOCKED', blockedUntil: row.blocked_until, message: 'Your account is temporarily locked. Try again after the displayed time.' });
    }
    const user: AuthUser = {
      id: row.id, email: row.email, fullName: row.full_name, role: row.role,
      institutionId: row.institution_id, mustChangePassword: Boolean(row.must_change_password)
    };
    const accessToken = signAccessToken(user);
    return res.json({
      accessToken, tokenType: 'Bearer', expiresIn: process.env.JWT_EXPIRES_IN ?? '8h',
      mustChangePassword: Boolean(row.must_change_password), user
    });
  } catch (error: any) {
    if (error?.statusCode === 400) return res.status(400).json({ error: 'CURRENT_PASSWORD_INCORRECT' });
    next(error);
  }
});
authRouter.get('/me', requireAuth, (req, res) => res.json({ user: req.user }));

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(8).max(200)
});
authRouter.post('/change-password', requireAuth, async (req, res, next) => {
  try {
    const parsed = changePasswordSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_INPUT', message: 'New password must be at least 8 characters.' });
    if (req.user!.role === 'platform_admin') {
      if (!platformPool) return res.status(503).json({ error: 'PLATFORM_DATABASE_UNAVAILABLE' });
      if (!req.user!.email) return res.status(403).json({ error: 'PLATFORM_ADMIN_NOT_FOUND' });

      // Verify the current password against the authoritative account record
      // before using the narrowly scoped platform password-update function.
      const account = await pool.query(
        `SELECT id, password_hash
         FROM examguard_auth_user_by_email($1)
         WHERE id = $2 AND role = 'platform_admin' AND is_active = true`,
        [req.user!.email, req.user!.id]
      );
      const currentHash = account.rows[0]?.password_hash as string | undefined;
      if (!currentHash || !(await bcrypt.compare(parsed.data.currentPassword, currentHash))) {
        return res.status(400).json({ error: 'CURRENT_PASSWORD_INCORRECT' });
      }

      const newHash = await bcrypt.hash(parsed.data.newPassword, 12);
      const result = await platformPool.query(
        'SELECT examguard_platform_change_admin_password($1, $2) AS updated',
        [req.user!.id, newHash]
      );
      if (!result.rows[0]?.updated) return res.status(403).json({ error: 'PLATFORM_ADMIN_NOT_FOUND' });
      return res.json({ message: 'Password changed successfully. Please sign in again.' });
    }
    if (!req.user!.institutionId) return res.status(403).json({ error: 'TENANT_CONTEXT_REQUIRED' });
    await withTenant(req.user!.institutionId, async (client) => {
      const result = await client.query(
        'SELECT password_hash FROM users WHERE id = $1 AND institution_id = $2',
        [req.user!.id, req.user!.institutionId]
      );
      const row = result.rows[0];
      if (!row?.password_hash || !(await bcrypt.compare(parsed.data.currentPassword, row.password_hash))) {
        throw Object.assign(new Error('CURRENT_PASSWORD_INCORRECT'), { statusCode: 400 });
      }
      const newHash = await bcrypt.hash(parsed.data.newPassword, 12);
      await client.query(
        'UPDATE users SET password_hash = $1, must_change_password = false WHERE id = $2 AND institution_id = $3',
        [newHash, req.user!.id, req.user!.institutionId]
      );
    });
    return res.json({ message: 'Password changed successfully. Please sign in again.' });
  } catch (error: any) {
    if (error?.statusCode === 400) return res.status(400).json({ error: 'CURRENT_PASSWORD_INCORRECT' });
    next(error);
  }
});

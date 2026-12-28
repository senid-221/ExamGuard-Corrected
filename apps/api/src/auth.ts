import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hasDatabase, withTenant } from './db.js';

export type UserRole = 'platform_admin' | 'institution_admin' | 'it_teacher' | 'teacher' | 'student';
export interface AuthUser {
  id: string;
  email: string | null;
  fullName: string;
  role: UserRole;
  institutionId: string | null;
  mustChangePassword?: boolean;
}
declare global {
  namespace Express { interface Request { user?: AuthUser } }
}
function loadOrCreatePreviewSecret(): string {
  const keyPath = join(tmpdir(), 'examguard-preview-jwt.key');
  try {
    if (existsSync(keyPath)) {
      const existing = readFileSync(keyPath, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
    const generated = randomBytes(32).toString('hex');
    writeFileSync(keyPath, generated, { mode: 0o600 });
    return generated;
  } catch {
    return randomBytes(32).toString('hex');
  }
}
let cachedPreviewSecret: string | null = null;
const secret = () => {
  const value = process.env.JWT_SECRET;
  if (value && value.length >= 32) return value;
  if (!hasDatabase) {
    if (!cachedPreviewSecret) cachedPreviewSecret = loadOrCreatePreviewSecret();
    return cachedPreviewSecret;
  }
  throw new Error('JWT_SECRET must be configured with at least 32 characters.');
};
export function signAccessToken(user: AuthUser): string {
  return jwt.sign({ email: user.email, fullName: user.fullName, role: user.role, institutionId: user.institutionId, mustChangePassword: user.mustChangePassword ?? false }, secret(), {
    subject: user.id, expiresIn: (process.env.JWT_EXPIRES_IN ?? '8h') as jwt.SignOptions['expiresIn'], issuer: 'examguard-api', audience: 'examguard-web'
  });
}
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.header('authorization');
  if (!header?.startsWith('Bearer ')) return res.status(401).json({ error: 'UNAUTHENTICATED', message: 'Your session expired. Please sign in again.' });
  try {
    const payload = jwt.verify(header.slice(7), secret(), { issuer: 'examguard-api', audience: 'examguard-web' }) as jwt.JwtPayload;
    if (!payload.sub || !payload.role) return res.status(401).json({ error: 'INVALID_TOKEN', message: 'Your session expired. Please sign in again.' });
    req.user = {
      id: String(payload.sub), email: typeof payload.email === 'string' ? payload.email : null, fullName: String(payload.fullName ?? ''),
      role: payload.role as UserRole, institutionId: payload.institutionId ? String(payload.institutionId) : null,
      mustChangePassword: Boolean(payload.mustChangePassword)
    };
    if (req.user.role !== 'platform_admin' && !req.user.institutionId) return res.status(403).json({ error: 'TENANT_CONTEXT_REQUIRED' });
    if (req.user.mustChangePassword && req.path !== '/change-password') return res.status(403).json({ error: 'PASSWORD_CHANGE_REQUIRED' });
    if (req.user.role === 'student' && req.user.institutionId) {
      const lock = await withTenant(req.user.institutionId, client => client.query(
        'SELECT blocked_until FROM users WHERE id=$1 AND institution_id=$2', [req.user!.id, req.user!.institutionId]
      ));
      const blockedUntil = lock.rows[0]?.blocked_until;
      if (blockedUntil && new Date(blockedUntil).getTime() > Date.now()) {
        return res.status(423).json({ error: 'ACCOUNT_TEMPORARILY_LOCKED', blockedUntil, message: 'Your account is temporarily locked.' });
      }
    }
    next();
  } catch {
    return res.status(401).json({ error: 'INVALID_OR_EXPIRED_TOKEN', message: 'Your session expired. Please sign in again.' });
  }
}
export function requireRoles(...roles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) return res.status(401).json({ error: 'UNAUTHENTICATED' });
    if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'INSUFFICIENT_ROLE' });
    next();
  };
}

import type { NextFunction, Request, Response } from 'express';
import { requireAuth } from '../auth.js';

// Apply after requireAuth. Never accept a tenant ID from request body/query as authority.
export function requireTenant(req: Request, res: Response, next: NextFunction) {
  if (!req.user) return res.status(401).json({ error: 'UNAUTHENTICATED' });
  if (req.user.role === 'platform_admin') return next();
  if (!req.user.institutionId) return res.status(403).json({ error: 'TENANT_CONTEXT_REQUIRED' });
  next();
}
export { requireAuth };

import { Router } from 'express';
import { constants, createHash, createHmac, randomBytes, randomUUID, sign as rsaSign, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { pool, platformPool, withTenant } from './db.js';
import { requireAuth, requireRoles } from './auth.js';
import { normalizeAcknowledgementPublicKey } from './kiosk-device-key.js';
import { signRecoveryCommand, verifyPrepareAcknowledgement, type PrepareSessionAcknowledgement } from './recovery-command-signing.js';

export const kioskRouter = Router();

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const admin = [requireAuth, requireRoles('platform_admin')];

type PlatformInstitution = { id?: string; institution_id?: string; name?: string; [key: string]: unknown };
type KioskDevice = { id: string; institution_id: string; device_token_hash: string };

type RecoverySigningMaterial = { keyId: string; privateKeyPem: string };

function getRecoverySigningMaterial(): RecoverySigningMaterial | null {
  const keyId = process.env.RECOVERY_COMMAND_SIGNING_KEY_ID?.trim() || '';
  const privateKeyB64 = process.env.RECOVERY_COMMAND_SIGNING_PRIVATE_KEY_B64?.trim() || '';
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(keyId) || !privateKeyB64) return null;
  try {
    const decoded = Buffer.from(privateKeyB64, 'base64');
    if (!decoded.length || decoded.toString('base64').replace(/=+$/, '') !== privateKeyB64.replace(/=+$/, '')) return null;
    const privateKeyPem = decoded.toString('utf8');
    if (!privateKeyPem.includes('PRIVATE KEY') || privateKeyPem.includes('PUBLIC KEY')) return null;
    return { keyId, privateKeyPem };
  } catch {
    return null;
  }
}

function signLease(claims: Record<string, unknown>, signing: RecoverySigningMaterial) {
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const signature = rsaSign('sha256', Buffer.from(payload, 'ascii'), {
    key: signing.privateKeyPem,
    padding: constants.RSA_PKCS1_PSS_PADDING,
    saltLength: 32
  }).toString('base64url');
  return `${signing.keyId}.${payload}.${signature}`;
}

async function listPlatformInstitutions(actorId: string): Promise<PlatformInstitution[]> {
  if (!platformPool) throw new Error('PLATFORM_ADMIN_DATABASE_NOT_CONFIGURED');
  const result = await platformPool.query(
    'SELECT examguard_platform_list_institutions($1,$2) AS institutions',
    [actorId, 'active']
  );
  const value = result.rows[0]?.institutions;
  if (Array.isArray(value)) return value as PlatformInstitution[];
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value);
      return Array.isArray(parsed) ? parsed as PlatformInstitution[] : [];
    } catch {
      return [];
    }
  }
  return [];
}

function institutionIdOf(value: PlatformInstitution): string | null {
  const id = value.id ?? value.institution_id;
  return typeof id === 'string' ? id : null;
}

async function requirePlatformInstitution(actorId: string, institutionId: string) {
  const institutions = await listPlatformInstitutions(actorId);
  if (!institutions.some((institution) => institutionIdOf(institution) === institutionId)) {
    const error = new Error('INSTITUTION_NOT_AVAILABLE_TO_PLATFORM_ADMIN');
    (error as Error & { status?: number }).status = 404;
    throw error;
  }
}

async function findDeviceInstitution(actorId: string, deviceId: string): Promise<string | null> {
  const institutions = await listPlatformInstitutions(actorId);
  for (const institution of institutions) {
    const institutionId = institutionIdOf(institution);
    if (!institutionId) continue;
    const found = await withTenant(institutionId, (client) => client.query(
      'SELECT id FROM kiosk_devices WHERE id=$1 AND institution_id=$2',
      [deviceId, institutionId]
    ));
    if (found.rowCount) return institutionId;
  }
  return null;
}

async function finalizeExpiredAttempt(
  client: import('pg').PoolClient,
  institutionId: string,
  attemptId: string,
  studentId: string
) {
  const found = await client.query(
    `SELECT a.id,a.status,a.started_at,e.duration_minutes
     FROM exam_attempts a
     JOIN examinations e ON e.id=a.exam_id AND e.institution_id=a.institution_id
     WHERE a.id=$1 AND a.institution_id=$2 AND a.student_id=$3
     FOR UPDATE OF a`,
    [attemptId, institutionId, studentId]
  );
  const attempt = found.rows[0];
  if (!attempt) return { exists: false, expired: true, status: 'missing' as const };

  const deadline = new Date(
    new Date(attempt.started_at).getTime() + Number(attempt.duration_minutes) * 60_000
  );
  if (attempt.status === 'in_progress' && Date.now() >= deadline.getTime()) {
    await client.query(
      `UPDATE exam_attempts
       SET status='auto_submitted',submitted_at=now(),ended_reason='time_expired'
       WHERE id=$1 AND institution_id=$2 AND student_id=$3 AND status='in_progress'`,
      [attemptId, institutionId, studentId]
    );
    await client.query(
      `INSERT INTO audit_events(institution_id,actor_id,event_type,target_type,target_id,metadata)
       VALUES($1,$2,'exam.auto_submitted','exam_attempt',$3,
              '{"reason":"time_expired","source":"kiosk_agent"}'::jsonb)`,
      [institutionId, studentId, attemptId]
    );
    return { exists: true, expired: true, status: 'auto_submitted' as const, deadline };
  }
  return {
    exists: true,
    expired: attempt.status !== 'in_progress',
    status: attempt.status as string,
    deadline
  };
}

kioskRouter.get('/institutions', ...admin, async (req, res, next) => {
  try {
    const institutions = await listPlatformInstitutions(req.user!.id);
    res.json({ institutions });
  } catch (error) {
    next(error);
  }
});

kioskRouter.get('/devices', ...admin, async (req, res, next) => {
  try {
    const requestedInstitutionId = z.string().uuid().optional().safeParse(req.query.institutionId);
    if (!requestedInstitutionId.success) {
      return res.status(400).json({ error: 'INVALID_INSTITUTION_ID' });
    }

    const institutions = requestedInstitutionId.data
      ? (await requirePlatformInstitution(req.user!.id, requestedInstitutionId.data),
         [{ id: requestedInstitutionId.data }])
      : await listPlatformInstitutions(req.user!.id);

    const devices = [];
    for (const institution of institutions) {
      const institutionId = institutionIdOf(institution);
      if (!institutionId) continue;
      const result = await withTenant(institutionId, (client) => client.query(`
        SELECT d.id,d.institution_id,d.device_name,d.device_fingerprint,
               d.operating_system,
               d.device_status,
               CASE
                 WHEN d.device_status='active' AND d.last_seen_at > now()-interval '45 seconds' THEN 'online'
                 WHEN d.device_status='active' THEN 'offline'
                 ELSE d.device_status
               END AS status,
               d.last_seen_at,d.enrolled_at,
               s.id AS session_id,s.status AS session_status,
               s.expires_at AS lease_expires_at,s.attempt_id
        FROM kiosk_devices d
        LEFT JOIN LATERAL (
          SELECT id,status,expires_at,attempt_id
          FROM kiosk_sessions
          WHERE device_id=d.id AND institution_id=d.institution_id
            AND status='active'
          ORDER BY created_at DESC LIMIT 1
        ) s ON true
        WHERE d.institution_id=$1 AND d.device_status <> 'revoked'
        ORDER BY d.last_seen_at DESC NULLS LAST,d.enrolled_at DESC
      `, [institutionId]));
      devices.push(...result.rows);
    }
    res.json({ devices });
  } catch (error) {
    next(error);
  }
});

kioskRouter.post('/enrollment-tokens', ...admin, async (req, res, next) => {
  try {
    const parsed = z.object({
      institutionId: z.string().uuid(),
      ttlMinutes: z.number().int().min(5).max(60).default(20)
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_ENROLLMENT_REQUEST' });

    await requirePlatformInstitution(req.user!.id, parsed.data.institutionId);
    const token = randomBytes(32).toString('base64url');
    const inserted = await withTenant(parsed.data.institutionId, async (client) => {
      const result = await client.query(
        `INSERT INTO kiosk_enrollment_tokens(
           institution_id,token_hash,created_by,expires_at
         ) VALUES($1,$2,$3,now()+($4::text || ' minutes')::interval)
         RETURNING id,expires_at`,
        [parsed.data.institutionId, hash(token), req.user!.id, parsed.data.ttlMinutes]
      );
      await client.query(
        `INSERT INTO kiosk_audit_events(
           institution_id,actor_user_id,event_type,severity,description,metadata
         ) VALUES($1,NULL,'enrollment_token_created','info',
                  'Kiosk enrollment token created',$2::jsonb)`,
        [parsed.data.institutionId, JSON.stringify({
          platformActorUserId: req.user!.id,
          ttlMinutes: parsed.data.ttlMinutes,
          tokenId: result.rows[0].id
        })]
      );
      return result.rows[0];
    });

    res.status(201).json({
      token,
      expiresAt: inserted.expires_at,
      expiresInMinutes: parsed.data.ttlMinutes,
      warning: 'Shown once. Store it securely and use it only on a school-owned device.'
    });
  } catch (error) {
    next(error);
  }
});

const enrollmentSchema = z.object({
  token: z.string().min(20).max(200),
  fingerprint: z.string().min(16).max(256),
  deviceName: z.string().min(1).max(160),
  operatingSystem: z.string().min(1).max(120).optional(),
  windowsEdition: z.string().min(1).max(100).optional(),
  windowsBuild: z.string().min(1).max(80).optional(),
  agentVersion: z.string().min(1).max(40).optional()
}).refine(
  (value) => Boolean(value.operatingSystem || value.windowsEdition),
  { message: 'Operating system or Windows edition is required.' }
);

kioskRouter.post('/agent/enroll', async (req, res, next) => {
  try {
    const parsed = enrollmentSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_ENROLLMENT_DATA' });

    const deviceToken = randomBytes(48).toString('base64url');
    const operatingSystem = parsed.data.operatingSystem
      ?? [
        parsed.data.windowsEdition,
        parsed.data.windowsBuild ? `Build ${parsed.data.windowsBuild}` : null,
        parsed.data.agentVersion ? `Agent ${parsed.data.agentVersion}` : null
      ].filter(Boolean).join(' · ');
    const enrolled = await pool.query(
      `SELECT * FROM examguard_kiosk_enroll_device($1,$2,$3,$4,$5)`,
      [
        hash(parsed.data.token),
        parsed.data.fingerprint,
        parsed.data.deviceName,
        operatingSystem,
        hash(deviceToken)
      ]
    );
    const row = enrolled.rows[0];
    if (!row) return res.status(401).json({ error: 'ENROLLMENT_TOKEN_INVALID_OR_EXPIRED' });

    res.status(201).json({
      deviceId: row.device_id,
      deviceToken,
      heartbeatSeconds: 15
    });
  } catch (error) {
    if (String((error as Error).message).includes('KIOSK_ENROLLMENT_TOKEN_INVALID_OR_EXPIRED')) {
      return res.status(401).json({ error: 'ENROLLMENT_TOKEN_INVALID_OR_EXPIRED' });
    }
    if ((error as { code?: string }).code === '23505') {
      return res.status(409).json({ error: 'DEVICE_ALREADY_ENROLLED' });
    }
    next(error);
  }
});

async function authenticateAgent(req: any, res: any, next: any) {
  try {
    const bearer = String(req.header('authorization') || '');
    if (!bearer.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'DEVICE_UNAUTHENTICATED' });
    }
    const tokenHash = hash(bearer.slice(7));
    const result = await pool.query(
      'SELECT * FROM examguard_kiosk_device_by_token($1)',
      [tokenHash]
    );
    const device = result.rows[0] as KioskDevice | undefined;
    if (!device) return res.status(401).json({ error: 'DEVICE_UNAUTHENTICATED' });
    req.kioskDevice = device;
    next();
  } catch (error: unknown) {
    next(error);
  }
}


kioskRouter.post('/agent/acknowledgement-key', authenticateAgent, async (req: any, res, next) => {
  try {
    const parsed = z.object({
      publicKeyPem: z.string().min(64).max(8192)
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_ACKNOWLEDGEMENT_PUBLIC_KEY' });

    let enrolledKey: ReturnType<typeof normalizeAcknowledgementPublicKey>;
    try {
      enrolledKey = normalizeAcknowledgementPublicKey(parsed.data.publicKeyPem);
    } catch {
      return res.status(400).json({ error: 'INVALID_ACKNOWLEDGEMENT_PUBLIC_KEY' });
    }

    const device = req.kioskDevice as KioskDevice;
    const registration = await withTenant(device.institution_id, async (client) => {
      const current = await client.query(
        `SELECT ack_public_key_fingerprint,ack_public_key_registered_at
         FROM kiosk_devices
         WHERE id=$1 AND institution_id=$2 AND device_status='active'
         FOR UPDATE`,
        [device.id, device.institution_id]
      );
      if (!current.rowCount) return { kind: 'missing' as const };
      const existing = current.rows[0];
      if (existing.ack_public_key_fingerprint) {
        return existing.ack_public_key_fingerprint === enrolledKey.fingerprint
          ? { kind: 'same' as const, registeredAt: existing.ack_public_key_registered_at }
          : { kind: 'conflict' as const };
      }
      const saved = await client.query(
        `UPDATE kiosk_devices
         SET ack_public_key_pem=$3,ack_public_key_fingerprint=$4,
             ack_public_key_registered_at=now(),updated_at=now()
         WHERE id=$1 AND institution_id=$2
           AND ack_public_key_fingerprint IS NULL
         RETURNING ack_public_key_registered_at`,
        [device.id, device.institution_id, enrolledKey.publicKeyPem, enrolledKey.fingerprint]
      );
      if (!saved.rowCount) return { kind: 'conflict' as const };
      await client.query(
        `INSERT INTO kiosk_audit_events(
           institution_id,device_id,event_type,severity,description,metadata
         ) VALUES($1,$2,'acknowledgement_key_registered','info',
                  'Device acknowledgement public key registered',$3::jsonb)`,
        [device.institution_id, device.id, JSON.stringify({
          fingerprint: enrolledKey.fingerprint,
          algorithm: 'RSA-PSS-SHA256',
          modulusLength: enrolledKey.modulusLength
        })]
      );
      return { kind: 'created' as const, registeredAt: saved.rows[0].ack_public_key_registered_at };
    });

    if (registration.kind === 'missing') return res.status(404).json({ error: 'KIOSK_DEVICE_NOT_FOUND' });
    if (registration.kind === 'conflict') {
      return res.status(409).json({ error: 'ACKNOWLEDGEMENT_KEY_ALREADY_REGISTERED', message: 'Key replacement requires an authorized administrator re-enrollment.' });
    }
    return res.status(registration.kind === 'created' ? 201 : 200).json({
      registered: true,
      alreadyRegistered: registration.kind === 'same',
      fingerprint: enrolledKey.fingerprint,
      registeredAt: registration.registeredAt
    });
  } catch (error) {
    next(error);
  }
});

kioskRouter.post('/sessions/start', requireAuth, requireRoles('student'), async (req, res, next) => {
  const parsed = z.object({
    attemptId: z.string().uuid(),
    deviceId: z.string().uuid(),
    challenge: z.string().regex(/^[a-f0-9]{64}$/),
    challengeSignature: z.string().min(20).max(100)
  }).safeParse(req.body);

  if (!parsed.success || !req.user!.institutionId) {
    return res.status(400).json({ error: 'INVALID_SESSION_START' });
  }

  const signingMaterial = getRecoverySigningMaterial();
  if (!signingMaterial) {
    return res.status(503).json({ error: 'PROTECTED_RECOVERY_SIGNING_NOT_CONFIGURED' });
  }

  try {
    const institutionId = req.user!.institutionId;
    const studentId = req.user!.id;
    const now = new Date();
    const issuedAtUtc = now.toISOString();
    const expiresAtUtc = new Date(now.getTime() + 2 * 60_000).toISOString();
    const sessionId = randomUUID();
    const transactionId = randomUUID();
    const commandId = randomUUID();
    const nonce = randomBytes(24).toString('base64url');

    const result = await withTenant(institutionId, async (client) => {
      const deviceResult = await client.query(
        `SELECT id,device_token_hash,ack_public_key_pem,ack_public_key_fingerprint,last_seen_at
         FROM kiosk_devices
         WHERE id=$1 AND institution_id=$2 AND device_status='active'
           AND last_seen_at > now()-interval '45 seconds'
         FOR UPDATE`,
        [parsed.data.deviceId, institutionId]
      );
      const device = deviceResult.rows[0];
      if (!device) return { kind: 'device_missing' as const };
      if (!device.ack_public_key_pem || !device.ack_public_key_fingerprint) {
        return { kind: 'device_key_missing' as const };
      }

      if (!/^[a-f0-9]{64}$/.test(String(device.device_token_hash || ''))) {
        return { kind: 'device_proof_invalid' as const };
      }
      const expected = createHmac('sha256', Buffer.from(device.device_token_hash, 'utf8'))
        .update(parsed.data.challenge)
        .digest('base64url');
      const expectedBytes = Buffer.from(expected);
      const suppliedBytes = Buffer.from(parsed.data.challengeSignature);
      if (expectedBytes.length !== suppliedBytes.length || !timingSafeEqual(expectedBytes, suppliedBytes)) {
        return { kind: 'device_proof_invalid' as const };
      }

      const attemptResult = await client.query(
        `SELECT a.id,a.status,a.started_at,a.exam_id,e.duration_minutes
         FROM exam_attempts a
         JOIN examinations e ON e.id=a.exam_id AND e.institution_id=a.institution_id
         WHERE a.id=$1 AND a.institution_id=$2 AND a.student_id=$3
         FOR UPDATE OF a`,
        [parsed.data.attemptId, institutionId, studentId]
      );
      const attempt = attemptResult.rows[0];
      if (!attempt || attempt.status !== 'in_progress') return { kind: 'attempt_unavailable' as const };

      const identityReview = await client.query(
        `SELECT status FROM student_identity_match_reviews
         WHERE attempt_id=$1 AND student_id=$2 AND institution_id=$3`,
        [parsed.data.attemptId,studentId,institutionId]
      );
      if (identityReview.rows[0]?.status !== 'approved') {
        return { kind: 'identity_approval_required' as const };
      }

      const deadline = new Date(new Date(attempt.started_at).getTime() + Number(attempt.duration_minutes) * 60_000);
      if (!Number.isFinite(deadline.getTime()) || deadline.getTime() <= Date.now()) {
        return { kind: 'attempt_expired' as const };
      }

      const existingSession = await client.query(
        `SELECT s.id,s.expires_at
         FROM kiosk_sessions s
         JOIN kiosk_prepare_requests p ON p.session_id=s.id
           AND p.institution_id=s.institution_id AND p.status='verified'
         WHERE s.institution_id=$1 AND s.device_id=$2
           AND s.attempt_id=$3 AND s.student_id=$4 AND s.status='active'
         LIMIT 1 FOR UPDATE OF s`,
        [institutionId,parsed.data.deviceId,parsed.data.attemptId,studentId]
      );
      if (existingSession.rowCount) {
        return { kind: 'active_session' as const, sessionId: existingSession.rows[0].id, expiresAt: existingSession.rows[0].expires_at };
      }

      const activeSession = await client.query(
        `SELECT id FROM kiosk_sessions
         WHERE institution_id=$1 AND (device_id=$2 OR attempt_id=$3) AND status='active'
         LIMIT 1 FOR UPDATE`,
        [institutionId, parsed.data.deviceId, parsed.data.attemptId]
      );
      if (activeSession.rowCount) return { kind: 'device_busy' as const };

      await client.query(
        `UPDATE kiosk_prepare_requests
         SET status='expired'
         WHERE institution_id=$1 AND status='pending' AND expires_at<=now()`,
        [institutionId]
      );

      const pending = await client.query(
        `INSERT INTO kiosk_prepare_requests(
           session_id,institution_id,device_id,attempt_id,student_id,
           transaction_id,command_id,nonce_hash,challenge_hash,
           issued_at,expires_at,status
         ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'pending')
         RETURNING session_id,transaction_id,command_id,expires_at`,
        [
          sessionId,institutionId,parsed.data.deviceId,parsed.data.attemptId,studentId,
          transactionId,commandId,hash(nonce),hash(parsed.data.challenge),issuedAtUtc,expiresAtUtc
        ]
      );

      const payload = {
        schemaVersion: 1 as const,
        commandId,
        deviceId: parsed.data.deviceId,
        transactionId,
        sessionId,
        command: 'PrepareSession' as const,
        attemptId: parsed.data.attemptId,
        issuedAtUtc,
        expiresAtUtc,
        nonce
      };
      const envelope = signRecoveryCommand(payload,signingMaterial.keyId,signingMaterial.privateKeyPem);
      return { kind: 'prepared' as const, envelope, sessionId, expiresAt: pending.rows[0].expires_at };
    });

    if (result.kind === 'device_missing') return res.status(404).json({ error: 'KIOSK_DEVICE_NOT_FOUND' });
    if (result.kind === 'device_key_missing') return res.status(409).json({ error: 'DEVICE_ACKNOWLEDGEMENT_KEY_NOT_REGISTERED' });
    if (result.kind === 'device_proof_invalid') return res.status(401).json({ error: 'DEVICE_PROOF_INVALID' });
    if (result.kind === 'attempt_unavailable') return res.status(409).json({ error: 'EXAM_ATTEMPT_NOT_ACTIVE' });
    if (result.kind === 'identity_approval_required') return res.status(409).json({ error: 'IDENTITY_APPROVAL_REQUIRED' });
    if (result.kind === 'attempt_expired') return res.status(409).json({ error: 'EXAM_ATTEMPT_EXPIRED' });
    if (result.kind === 'device_busy') return res.status(409).json({ error: 'KIOSK_DEVICE_ALREADY_IN_USE' });
    if (result.kind === 'active_session') return res.status(200).json({ sessionId: result.sessionId, expiresAt: result.expiresAt, existingSession: true });
    return res.status(201).json({
      sessionId: result.sessionId,
      expiresAt: result.expiresAt,
      prepareEnvelope: result.envelope,
      existingSession: false
    });
  } catch (error) {
    if ((error as { code?: string }).code === '23505') {
      return res.status(409).json({ error: 'KIOSK_PREPARATION_ALREADY_PENDING' });
    }
    next(error);
  }
});

kioskRouter.post('/sessions/acknowledge', requireAuth, requireRoles('student'), async (req, res, next) => {
  const parsed = z.object({
    sessionId: z.string().uuid(),
    acknowledgement: z.object({
      Status: z.literal('BaselineCaptured'),
      CommandId: z.string().uuid(),
      Command: z.literal('PrepareSession'),
      ErrorCode: z.null(),
      CurrentState: z.literal('Captured'),
      BaselineSha256: z.string().regex(/^[a-f0-9]{64}$/),
      TransactionId: z.string().uuid(),
      DeviceId: z.string().uuid(),
      SessionId: z.string().uuid(),
      AttemptId: z.string().uuid(),
      JournalSequence: z.literal(1),
      JournalEntrySha256: z.string().regex(/^[a-f0-9]{64}$/),
      AcknowledgementSignature: z.string().min(300).max(2048)
    }).strict()
  }).strict().safeParse(req.body);

  if (!parsed.success || !req.user!.institutionId) {
    return res.status(400).json({ error: 'INVALID_PREPARE_ACKNOWLEDGEMENT' });
  }

  try {
    const institutionId = req.user!.institutionId;
    const studentId = req.user!.id;
    const acknowledgement = parsed.data.acknowledgement as PrepareSessionAcknowledgement;
    const result = await withTenant(institutionId, async (client) => {
      const pendingResult = await client.query(
        `SELECT p.*,d.ack_public_key_pem,d.ack_public_key_fingerprint,d.device_status,
                a.status AS attempt_status,a.started_at,e.duration_minutes
         FROM kiosk_prepare_requests p
         JOIN kiosk_devices d ON d.id=p.device_id AND d.institution_id=p.institution_id
         JOIN exam_attempts a ON a.id=p.attempt_id AND a.institution_id=p.institution_id
         JOIN examinations e ON e.id=a.exam_id AND e.institution_id=a.institution_id
         WHERE p.session_id=$1 AND p.institution_id=$2 AND p.student_id=$3
         FOR UPDATE OF p,a`,
        [parsed.data.sessionId,institutionId,studentId]
      );
      const pending = pendingResult.rows[0];
      if (!pending || !['pending','verified'].includes(pending.status) ||
          (pending.status === 'pending' && new Date(pending.expires_at).getTime() <= Date.now())) {
        return { kind: 'pending_missing' as const };
      }
      if (pending.attempt_status !== 'in_progress' || pending.device_status !== 'active') {
        return { kind: 'attempt_unavailable' as const };
      }

      const bindingMatches =
        acknowledgement.SessionId === pending.session_id &&
        acknowledgement.TransactionId === pending.transaction_id &&
        acknowledgement.CommandId === pending.command_id &&
        acknowledgement.DeviceId === pending.device_id &&
        acknowledgement.AttemptId === pending.attempt_id;
      if (!bindingMatches || !pending.ack_public_key_pem || !pending.ack_public_key_fingerprint) {
        await client.query(
          `UPDATE kiosk_prepare_requests SET status='failed' WHERE session_id=$1 AND institution_id=$2 AND status='pending'`,
          [pending.session_id,institutionId]
        );
        await client.query(
          `INSERT INTO kiosk_audit_events(institution_id,device_id,session_id,actor_user_id,event_type,severity,description,metadata)
           VALUES($1,$2,$3,$4,'kiosk_prepare_ack_rejected','critical',
                  'Protected kiosk preparation acknowledgement did not match its pending request',$5::jsonb)`,
          [institutionId,pending.device_id,pending.session_id,studentId,JSON.stringify({ reason:'binding_mismatch' })]
        );
        return { kind: 'ack_invalid' as const };
      }

      let verified = false;
      try {
        const enrolledKey = normalizeAcknowledgementPublicKey(pending.ack_public_key_pem);
        verified = enrolledKey.fingerprint === pending.ack_public_key_fingerprint &&
          verifyPrepareAcknowledgement(acknowledgement,enrolledKey.publicKeyPem);
      } catch {
        verified = false;
      }
      if (!verified) {
        await client.query(
          `UPDATE kiosk_prepare_requests SET status='failed' WHERE session_id=$1 AND institution_id=$2 AND status='pending'`,
          [pending.session_id,institutionId]
        );
        await client.query(
          `INSERT INTO kiosk_audit_events(institution_id,device_id,session_id,actor_user_id,event_type,severity,description,metadata)
           VALUES($1,$2,$3,$4,'kiosk_prepare_ack_rejected','critical',
                  'Protected kiosk preparation signature failed verification',$5::jsonb)`,
          [institutionId,pending.device_id,pending.session_id,studentId,JSON.stringify({ reason:'signature_invalid' })]
        );
        return { kind: 'ack_invalid' as const };
      }

      if (pending.status === 'verified') {
        const sameAcknowledgement = pending.acknowledgement_sha256 === hash(acknowledgement.AcknowledgementSignature) &&
          pending.baseline_sha256 === acknowledgement.BaselineSha256 &&
          pending.journal_entry_sha256 === acknowledgement.JournalEntrySha256;
        const existing = await client.query(
          `SELECT id,expires_at FROM kiosk_sessions
           WHERE id=$1 AND institution_id=$2 AND device_id=$3
             AND attempt_id=$4 AND student_id=$5 AND status='active'`,
          [pending.session_id,institutionId,pending.device_id,pending.attempt_id,studentId]
        );
        if (sameAcknowledgement && existing.rowCount) {
          return { kind: 'verified' as const, expiresAt: existing.rows[0].expires_at.toISOString() };
        }
        return { kind: 'ack_invalid' as const };
      }

      const deadline = new Date(new Date(pending.started_at).getTime() + Number(pending.duration_minutes) * 60_000);
      if (!Number.isFinite(deadline.getTime()) || deadline.getTime() <= Date.now()) {
        await client.query(
          `UPDATE kiosk_prepare_requests SET status='expired' WHERE session_id=$1 AND institution_id=$2 AND status='pending'`,
          [pending.session_id,institutionId]
        );
        return { kind: 'attempt_expired' as const };
      }

      await client.query(
        `INSERT INTO kiosk_sessions(
           id,institution_id,device_id,attempt_id,student_id,status,started_at,expires_at
         ) VALUES($1,$2,$3,$4,$5,'active',$6,$7)`,
        [pending.session_id,institutionId,pending.device_id,pending.attempt_id,studentId,pending.started_at,deadline]
      );
      await client.query(
        `UPDATE kiosk_prepare_requests
         SET status='verified',verified_at=now(),
             baseline_sha256=$3,journal_entry_sha256=$4,acknowledgement_sha256=$5
         WHERE session_id=$1 AND institution_id=$2 AND status='pending'`,
        [
          pending.session_id,institutionId,acknowledgement.BaselineSha256,
          acknowledgement.JournalEntrySha256,hash(acknowledgement.AcknowledgementSignature)
        ]
      );
      await client.query(
        `INSERT INTO kiosk_audit_events(institution_id,device_id,session_id,actor_user_id,event_type,severity,description,metadata)
         VALUES($1,$2,$3,$4,'kiosk_recovery_baseline_verified','info',
                'Protected Windows recovery baseline acknowledgement verified by API',$5::jsonb)`,
        [institutionId,pending.device_id,pending.session_id,studentId,JSON.stringify({
          transactionId: pending.transaction_id,
          commandId: pending.command_id,
          baselineSha256: acknowledgement.BaselineSha256,
          journalEntrySha256: acknowledgement.JournalEntrySha256,
          journalSequence: acknowledgement.JournalSequence
        })]
      );
      return { kind: 'verified' as const, expiresAt: deadline.toISOString() };
    });

    if (result.kind === 'pending_missing') return res.status(404).json({ error: 'KIOSK_PREPARATION_NOT_FOUND_OR_EXPIRED' });
    if (result.kind === 'attempt_unavailable') return res.status(409).json({ error: 'EXAM_ATTEMPT_NOT_ACTIVE' });
    if (result.kind === 'ack_invalid') return res.status(401).json({ error: 'PROTECTED_PREPARATION_ACKNOWLEDGEMENT_INVALID' });
    if (result.kind === 'attempt_expired') return res.status(409).json({ error: 'EXAM_ATTEMPT_EXPIRED' });
    return res.status(201).json({ verified: true, session: { id: parsed.data.sessionId, expiresAt: result.expiresAt } });
  } catch (error) {
    next(error);
  }
});

kioskRouter.post('/agent/heartbeat', authenticateAgent, async (req: any, res, next) => {
  try {
    const parsed = z.object({
      agentState: z.enum(['idle', 'arming', 'active', 'releasing', 'error']),
      sessionId: z.string().uuid().optional(),
      detail: z.string().max(300).optional()
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_HEARTBEAT' });

    const device = req.kioskDevice as KioskDevice;
    const response = await withTenant(device.institution_id, async (client) => {
      await client.query(
        `UPDATE kiosk_devices
         SET last_seen_at=now(),updated_at=now()
         WHERE id=$1 AND institution_id=$2 AND device_status='active'`,
        [device.id, device.institution_id]
      );

      const found = await client.query(
        `SELECT s.id,s.status,s.expires_at,s.release_reason,s.attempt_id,s.student_id,
                a.status AS attempt_status,a.started_at,a.exam_id,e.duration_minutes
         FROM kiosk_sessions s
         JOIN exam_attempts a ON a.id=s.attempt_id AND a.institution_id=s.institution_id
         JOIN examinations e ON e.id=a.exam_id AND e.institution_id=a.institution_id
         WHERE s.device_id=$1 AND s.institution_id=$2
           AND (
             s.status='active'
             OR (
               s.status IN ('completed','released','expired','revoked')
               AND NOT EXISTS (
                 SELECT 1 FROM kiosk_audit_events acknowledged
                 WHERE acknowledged.session_id=s.id
                   AND acknowledged.institution_id=s.institution_id
                   AND acknowledged.event_type='kiosk_agent_released'
               )
             )
           )
         ORDER BY s.created_at DESC LIMIT 1 FOR UPDATE OF s`,
        [device.id, device.institution_id]
      );
      const session = found.rows[0];
      if (!session) return { command: 'none' as const, serverTime: new Date().toISOString() };
      if (session.status !== 'active') {
        return {
          command: 'release' as const,
          serverTime: new Date().toISOString(),
          session: { id: session.id, expiresAt: session.expires_at, reason: session.release_reason || session.status }
        };
      }

      const attemptState = await finalizeExpiredAttempt(
        client, device.institution_id, session.attempt_id, session.student_id
      );
      const deadline = new Date(
        new Date(session.started_at).getTime() + Number(session.duration_minutes) * 60_000
      );
      const deadlineReached = deadline.getTime() <= Date.now()
        || new Date(session.expires_at).getTime() <= Date.now()
        || attemptState.status === 'auto_submitted';
      const attemptFinished = attemptState.status !== 'in_progress';

      if (deadlineReached || attemptFinished) {
        const nextStatus = deadlineReached ? 'expired' : 'completed';
        const reason = deadlineReached ? 'exam_deadline_reached' : 'attempt_finished';
        await client.query(
          `UPDATE kiosk_sessions
           SET status=$3,ended_at=COALESCE(ended_at,now()),release_reason=COALESCE(release_reason,$4)
           WHERE id=$1 AND institution_id=$2 AND status='active'`,
          [session.id, device.institution_id, nextStatus, reason]
        );
        await client.query(
          `INSERT INTO kiosk_audit_events(
             institution_id,device_id,session_id,event_type,severity,description,metadata
           ) VALUES($1,$2,$3,'kiosk_session_release_requested','warning',
                    'Kiosk session must be released',$4::jsonb)`,
          [device.institution_id, device.id, session.id, JSON.stringify({ reason, status: nextStatus })]
        );
        return {
          command: 'release' as const,
          serverTime: new Date().toISOString(),
          session: { id: session.id, expiresAt: session.expires_at, reason }
        };
      }

      const signingMaterial = getRecoverySigningMaterial();
      if (!signingMaterial) return { command: 'signing_unavailable' as const };
      const lease = signLease({
        v: 1,
        sessionId: session.id,
        deviceId: device.id,
        attemptId: session.attempt_id,
        institutionId: device.institution_id,
        examId: session.exam_id,
        issuedAt: Date.now(),
        deadline: new Date(session.expires_at).getTime()
      }, signingMaterial);
      return {
        command: 'start' as const,
        serverTime: new Date().toISOString(),
        session: {
          id: session.id,
          status: session.status,
          lease,
          leaseExpiresAt: new Date(session.expires_at).toISOString(),
          attemptId: session.attempt_id,
          examId: session.exam_id
        }
      };
    });

    if (response.command === 'signing_unavailable') {
      return res.status(503).json({ error: 'PROTECTED_RECOVERY_SIGNING_NOT_CONFIGURED' });
    }
    res.json(response);
  } catch (error) {
    next(error);
  }
});

kioskRouter.post('/agent/started', authenticateAgent, async (req: any, res, next) => {
  try {
    const parsed = z.object({
      sessionId: z.string().uuid(),
      processId: z.number().int().positive().optional()
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_START_ACK' });

    const device = req.kioskDevice as KioskDevice;
    const result = await withTenant(device.institution_id, async (client) => {
      const session = await client.query(
        `SELECT id FROM kiosk_sessions
         WHERE id=$1 AND device_id=$2 AND institution_id=$3
           AND status='active' AND expires_at>now()`,
        [parsed.data.sessionId, device.id, device.institution_id]
      );
      if (!session.rowCount) return false;
      await client.query(
        `INSERT INTO kiosk_audit_events(
           institution_id,device_id,session_id,event_type,severity,description,metadata
         ) VALUES($1,$2,$3,'kiosk_agent_started','info',
                  'Kiosk agent confirmed session start',$4::jsonb)`,
        [device.institution_id, device.id, parsed.data.sessionId,
         JSON.stringify({ processId: parsed.data.processId ?? null })]
      );
      return true;
    });
    if (!result) return res.status(409).json({ error: 'SESSION_NOT_STARTABLE' });
    res.json({ started: true });
  } catch (error) {
    next(error);
  }
});

kioskRouter.post('/devices/:deviceId/release', ...admin, async (req, res, next) => {
  try {
    const parsedDeviceId = z.string().uuid().safeParse(req.params.deviceId);
    if (!parsedDeviceId.success) return res.status(400).json({ error: 'INVALID_DEVICE_ID' });

    const body = z.object({ institutionId: z.string().uuid().optional() }).safeParse(req.body ?? {});
    if (!body.success) return res.status(400).json({ error: 'INVALID_INSTITUTION_ID' });
    const institutionId = body.data.institutionId
      ? (await requirePlatformInstitution(req.user!.id, body.data.institutionId), body.data.institutionId)
      : await findDeviceInstitution(req.user!.id, parsedDeviceId.data);
    if (!institutionId) return res.status(404).json({ error: 'KIOSK_DEVICE_NOT_FOUND' });

    const result = await withTenant(institutionId, async (client) => {
      const device = await client.query(
        'SELECT id FROM kiosk_devices WHERE id=$1 AND institution_id=$2',
        [parsedDeviceId.data, institutionId]
      );
      if (!device.rowCount) return null;

      const sessions = await client.query(
        `UPDATE kiosk_sessions
         SET status='released',ended_at=COALESCE(ended_at,now()),
             release_reason='platform_admin_emergency_release',
             released_by=$3,emergency_release=true
         WHERE device_id=$1 AND institution_id=$2 AND status='active'
         RETURNING id`,
        [parsedDeviceId.data, institutionId, req.user!.id]
      );
      await client.query(
        `INSERT INTO kiosk_audit_events(
           institution_id,device_id,actor_user_id,event_type,severity,description,metadata
         ) VALUES($1,$2,NULL,'emergency_release_requested','critical',
                  'Platform Admin requested emergency kiosk release',$3::jsonb)`,
        [institutionId, parsedDeviceId.data, JSON.stringify({
          platformActorUserId: req.user!.id,
          sessionsAffected: sessions.rowCount ?? 0
        })]
      );
      return sessions.rowCount ?? 0;
    });

    if (result === null) return res.status(404).json({ error: 'KIOSK_DEVICE_NOT_FOUND' });
    res.json({
      requested: result > 0,
      sessionsAffected: result,
      message: 'Emergency release recorded. The device will restore normal use on its next heartbeat.'
    });
  } catch (error) {
    next(error);
  }
});

kioskRouter.post('/agent/released', authenticateAgent, async (req: any, res, next) => {
  try {
    const parsed = z.object({
      sessionId: z.string().uuid(),
      reason: z.string().max(100).default('agent_released')
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_RELEASE_ACK' });

    const device = req.kioskDevice as KioskDevice;
    const result = await withTenant(device.institution_id, async (client) => {
      const session = await client.query(
        `SELECT id,status,expires_at
         FROM kiosk_sessions
         WHERE id=$1 AND device_id=$2 AND institution_id=$3`,
        [parsed.data.sessionId, device.id, device.institution_id]
      );
      if (!session.rowCount) return 'missing' as const;

      const current = session.rows[0];
      if (current.status === 'active' && new Date(current.expires_at).getTime() > Date.now()) {
        return 'not_authorized' as const;
      }
      if (current.status === 'active') {
        await client.query(
          `UPDATE kiosk_sessions
           SET status='expired',ended_at=COALESCE(ended_at,now()),
               release_reason='lease_deadline_reached'
           WHERE id=$1 AND institution_id=$2`,
          [parsed.data.sessionId, device.institution_id]
        );
      }
      await client.query(
        `INSERT INTO kiosk_audit_events(
           institution_id,device_id,session_id,event_type,severity,description,metadata
         ) VALUES($1,$2,$3,'kiosk_agent_released','info',
                  'Kiosk agent confirmed device release',$4::jsonb)`,
        [device.institution_id, device.id, parsed.data.sessionId,
         JSON.stringify({ reason: parsed.data.reason, previousStatus: current.status })]
      );
      return 'released' as const;
    });

    if (result === 'missing') return res.status(404).json({ error: 'KIOSK_SESSION_NOT_FOUND' });
    if (result === 'not_authorized') return res.status(409).json({ error: 'RELEASE_NOT_AUTHORIZED_YET' });
    res.json({ released: true });
  } catch (error) {
    next(error);
  }
});

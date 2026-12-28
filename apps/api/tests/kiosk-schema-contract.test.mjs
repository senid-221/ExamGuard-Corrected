import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('kiosk credential migration supports both legacy and tenant-scoped columns', async () => {
  const sql = await read('../../../database/migrations/025_kiosk_live_schema_device_credentials.sql');
  for (const contract of [
    'ADD COLUMN IF NOT EXISTS operating_system text',
    'ADD COLUMN IF NOT EXISTS device_status text',
    'ADD COLUMN IF NOT EXISTS used_at timestamptz',
    'ADD COLUMN IF NOT EXISTS revoked_at timestamptz',
    'consumed_at',
    'used_at=COALESCE(used_at,consumed_at)',
    'public.examguard_kiosk_enroll_device',
    'public.examguard_kiosk_device_by_token',
    'SET search_path = pg_catalog, public',
    'TO examguard_platform_owner',
    'TO examguard_app'
  ]) {
    assert.ok(sql.includes(contract), `credential migration is missing: ${contract}`);
  }
});

test('kiosk schema alignment enforces tenant-bound sessions and RLS', async () => {
  const sql = await read('../../../database/migrations/026_kiosk_api_schema_alignment.sql');
  for (const contract of [
    'student_id uuid',
    'windows_edition','windows_build','agent_version',
    'ALTER COLUMN lease_expires_at DROP NOT NULL',
    'institution_id uuid',
    'started_at timestamptz',
    'expires_at timestamptz',
    'kiosk_session_attempt_institution_fk',
    'kiosk_session_student_institution_fk',
    'kiosk_sessions_device_id_institution_id_fkey',
    'kiosk_audit_actor_institution_fk',
    'kiosk_audit_device_institution_fk',
    'kiosk_audit_session_institution_fk',
    'ENABLE ROW LEVEL SECURITY',
    'app_current_institution_id()',
    "'active','completed','released','expired','revoked'"
  ]) {
    assert.ok(sql.includes(contract), `schema alignment migration is missing: ${contract}`);
  }
  assert.ok(!sql.includes('FORCE ROW LEVEL SECURITY'),
    'Kiosk table ownership and audited SECURITY DEFINER roles must retain the reviewed non-FORCE RLS design.');
});

test('kiosk API and management panel use the normalized device schema', async () => {
  const api = await read('../../../apps/api/src/kiosk.ts');
  const panel = await read('../../../apps/web/src/components/KioskManagementPanel.tsx');
  assert.ok(api.includes('d.operating_system'));
  assert.ok(api.includes('d.device_status'));
  assert.ok(api.includes('s.expires_at AS lease_expires_at'));
  assert.ok(panel.includes('operating_system: string'));
  assert.ok(!panel.includes('windows_build: string'));
  assert.ok(!panel.includes('agent_version: string'));
});


test('kiosk session is created only after device-signed recovery preparation verifies', async () => {
  const api = await read('../../../apps/api/src/kiosk.ts');
  const start = api.indexOf("kioskRouter.post('/sessions/start'");
  const acknowledge = api.indexOf("kioskRouter.post('/sessions/acknowledge'");
  const heartbeat = api.indexOf("kioskRouter.post('/agent/heartbeat'");
  const startRoute = api.slice(start, acknowledge);
  const acknowledgeRoute = api.slice(acknowledge, heartbeat);
  assert.ok(startRoute.includes('PROTECTED_RECOVERY_SIGNING_NOT_CONFIGURED'),
    'start route must fail closed if the server signing secret is absent');
  assert.ok(startRoute.includes('signRecoveryCommand') && startRoute.includes("'PrepareSession'"),
    'start route must issue a server-signed PrepareSession envelope');
  assert.ok(startRoute.includes("identityReview.rows[0]?.status !== 'approved'"),
    'student identity must be teacher-approved before recovery preparation');
  assert.ok(acknowledgeRoute.includes('verifyPrepareAcknowledgement'),
    'API must verify the per-device acknowledgement signature');
  assert.ok(acknowledgeRoute.includes("pending.status === 'verified'"),
    'an exact verified acknowledgement retry must be idempotent');
  assert.ok(acknowledgeRoute.includes('pending.acknowledgement_sha256 === hash(acknowledgement.AcknowledgementSignature)'),
    'idempotent acknowledgement retries must match the stored signature hash');
  assert.ok(startRoute.includes("kind: 'active_session'"),
    'a browser reload may resume only an already verified active session');
  const verifyAt = acknowledgeRoute.indexOf('verifyPrepareAcknowledgement');
  const insertAt = acknowledgeRoute.indexOf('INSERT INTO kiosk_sessions');
  assert.ok(insertAt > verifyAt, 'active kiosk session must be inserted only after acknowledgement verification');
});

test('kiosk protected preparation migration is tenant-scoped and replay resistant', async () => {
  const sql = await read('../../../database/migrations/042_kiosk_protected_prepare_requests.sql');
  for (const contract of [
    'CREATE TABLE IF NOT EXISTS public.kiosk_prepare_requests',
    'transaction_id uuid NOT NULL UNIQUE',
    'command_id uuid NOT NULL UNIQUE',
    'nonce_hash text NOT NULL UNIQUE',
    'kiosk_prepare_one_pending_per_device',
    'kiosk_prepare_one_pending_per_attempt',
    'ENABLE ROW LEVEL SECURITY',
    'app_current_institution_id()',
    'TO examguard_app, examguard_runtime'
  ]) {
    assert.ok(sql.includes(contract), `protected preparation migration is missing: ${contract}`);
  }
});

test('kiosk session leases are server-signed RSA-PSS envelopes, not device-token HMACs', async () => {
  const api = await read('../../../apps/api/src/kiosk.ts');
  const signerStart = api.indexOf('function signLease');
  const signerEnd = api.indexOf('async function listPlatformInstitutions');
  const signer = api.slice(signerStart, signerEnd);
  assert.ok(signer.includes('rsaSign'));
  assert.ok(signer.includes('RSA_PKCS1_PSS_PADDING'));
  assert.ok(signer.includes('saltLength: 32'));
  assert.ok(signer.includes('${signing.keyId}.${payload}.${signature}'));
  assert.ok(!signer.includes('createHmac'));
});

test('Windows agent verifies RSA-PSS session leases using only the trusted public key', async () => {
  const agent = await read('../../../windows-kiosk/ExamGuard-Kiosk-Agent.ps1');
  const installer = await read('../../../windows-kiosk/Install-ExamGuard-RecoveryService.ps1');
  const verifierStart = agent.indexOf('function Test-SignedLease');
  const verifierEnd = agent.indexOf('function Schedule-LocalRelease', verifierStart);
  const verifier = agent.slice(verifierStart, verifierEnd);
  assert.ok(verifier.includes('RSASignaturePadding]::Pss'));
  assert.ok(verifier.includes('ExamGuard\\Keys\\'));
  assert.ok(verifier.includes('$rsa.VerifyData'));
  assert.ok(!verifier.includes('Get-DeviceHmacKey'));
  assert.ok(installer.includes("$studentSidObject,'ReadAndExecute'"),
    'only trusted public verification keys may be readable by the interactive student account');
});

test('Windows Agent requires LocalSystem manifest-bound lease verification before kiosk launch', async () => {
  const agent = await read('../../../windows-kiosk/ExamGuard-Kiosk-Agent.ps1');
  const service = await read('../../../windows-kiosk/recovery-service/RecoverySessionLeasePipeServer.cs');
  const acceptance = await read('../../../windows-kiosk/recovery-service/RecoverySessionLeaseAcceptanceService.cs');
  const durableStore = await read('../../../windows-kiosk/recovery-service/RecoverySessionLeaseAcceptanceStore.cs');
  const worker = await read('../../../windows-kiosk/recovery-service/RecoveryWorker.cs');
  assert.ok(agent.includes("'ExamGuard.SessionLease.v1'"));
  assert.ok(agent.includes('Invoke-SessionLeaseVerifier $session.lease'));
  assert.ok(agent.includes('$reply.durable -ne $true'));
  assert.ok(service.includes('PipeRejectRemoteClientsFlag'));
  assert.ok(service.includes('IsConfiguredStudentClient'));
  assert.ok(service.includes('AcceptActiveLeaseAsync'));
  assert.ok(acceptance.includes('_acceptanceStore.AcceptAsync'));
  assert.ok(durableStore.includes('AtomicWriteAsync'));
  assert.ok(durableStore.includes('A replayed or out-of-order session lease'));
  assert.ok(worker.includes('InspectAcceptedLeaseDeadlineAsync'));
  assert.ok(worker.includes('does not terminate Edge or restore Windows policy'));
});

test('Windows agent relays only bounded signed prepare envelopes to the restricted LocalSystem broker', async () => {
  const agent = await read('../../../windows-kiosk/ExamGuard-Kiosk-Agent.ps1');
  assert.ok(agent.includes("'ExamGuard.PrepareSession.v1'"), 'agent must target the dedicated prepare pipe');
  assert.ok(agent.includes("'/prepare-session'"), 'agent must expose the browser relay route');
  assert.ok(agent.includes('$request.ContentLength64 -gt 16384'), 'agent must bound incoming envelope size');
  assert.ok(agent.includes("$origin -ne $script:Config.WebOrigin"), 'agent must enforce the configured web origin');
  assert.ok(agent.includes('$pipe.Write($envelopeBytes,0,$envelopeBytes.Length)'), 'agent must forward the original signed envelope bytes');
  assert.ok(agent.includes("$parsedResponse.status -eq 'BaselineCaptured'"), 'agent must not treat an unexecuted broker response as successful preparation');
});

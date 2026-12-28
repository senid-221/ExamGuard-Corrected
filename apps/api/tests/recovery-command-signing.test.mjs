import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, verify, constants } from 'node:crypto';
import { canonicalizeRecoveryCommand, signRecoveryCommand, canonicalizePrepareAcknowledgement, verifyPrepareAcknowledgement } from '../dist/recovery-command-signing.js';

const payload = {
  schemaVersion: 1,
  commandId: '123e4567-e89b-12d3-a456-426614174000',
  deviceId: 'device-123',
  transactionId: 'transaction-123456',
  sessionId: 'session-123',
  command: 'EmergencyRelease',
  issuedAtUtc: '2026-12-21T06:00:00.000Z',
  expiresAtUtc: '2026-12-21T06:05:00.000Z',
  nonce: '0123456789abcdef0123456789abcdef',
  reason: 'Platform administrator emergency release',
};

test('canonical bytes match the Windows fixed-schema property order', () => {
  assert.equal(
    canonicalizeRecoveryCommand(payload).toString('utf8'),
    '{"command":"EmergencyRelease","commandId":"123e4567-e89b-12d3-a456-426614174000","deviceId":"device-123","expiresAtUtc":"2026-12-21T06:05:00.000Z","issuedAtUtc":"2026-12-21T06:00:00.000Z","nonce":"0123456789abcdef0123456789abcdef","reason":"Platform administrator emergency release","schemaVersion":1,"sessionId":"session-123","transactionId":"transaction-123456"}'
  );
});

test('optional reason is omitted when absent', () => {
  const { reason, ...withoutReason } = payload;
  const statusCommand = { ...withoutReason, command: 'GetStatus' };
  assert.equal(canonicalizeRecoveryCommand(statusCommand).toString('utf8').includes('"reason"'), false);
});


test('PrepareSession includes attemptId in the cross-runtime canonical payload', () => {
  const prepare = {
    schemaVersion: 1,
    commandId: '123e4567-e89b-12d3-a456-426614174000',
    deviceId: 'device-123',
    transactionId: '223e4567-e89b-12d3-a456-426614174000',
    sessionId: '323e4567-e89b-12d3-a456-426614174000',
    command: 'PrepareSession',
    issuedAtUtc: '2026-12-21T06:00:00.000Z',
    expiresAtUtc: '2026-12-21T06:05:00.000Z',
    nonce: '0123456789abcdef0123456789abcdef',
    attemptId: '423e4567-e89b-12d3-a456-426614174000',
  };
  assert.equal(
    canonicalizeRecoveryCommand(prepare).toString('utf8'),
    '{"attemptId":"423e4567-e89b-12d3-a456-426614174000","command":"PrepareSession","commandId":"123e4567-e89b-12d3-a456-426614174000","deviceId":"device-123","expiresAtUtc":"2026-12-21T06:05:00.000Z","issuedAtUtc":"2026-12-21T06:00:00.000Z","nonce":"0123456789abcdef0123456789abcdef","schemaVersion":1,"sessionId":"323e4567-e89b-12d3-a456-426614174000","transactionId":"223e4567-e89b-12d3-a456-426614174000"}'
  );
});

test('RSA-PSS SHA-256 envelope verifies with the Windows-compatible public key', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const envelope = signRecoveryCommand(payload, 'examguard-test-2026', privateKey.export({ type: 'pkcs8', format: 'pem' }).toString());
  assert.equal(verify('sha256', canonicalizeRecoveryCommand(envelope.payload), {
    key: publicKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32,
  }, Buffer.from(envelope.signature, 'base64')), true);
  const changed = { ...envelope.payload, reason: 'tampered' };
  assert.equal(verify('sha256', canonicalizeRecoveryCommand(changed), {
    key: publicKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32,
  }, Buffer.from(envelope.signature, 'base64')), false);
});

test('rejects excessive lifetime and missing emergency reason', () => {
  assert.throws(() => canonicalizeRecoveryCommand({ ...payload, expiresAtUtc: '2026-12-21T06:06:00.000Z' }), /five minutes/);
  assert.throws(() => canonicalizeRecoveryCommand({ ...payload, reason: '' }), /requires an audit reason/);
});

test('shared cross-runtime fixture verifies with Node RSA-PSS and canonical bytes', async () => {
  const { readFile } = await import('node:fs/promises');
  const { resolve } = await import('node:path');
  const fixturePath = resolve(process.cwd(), 'windows-kiosk/recovery-service.Tests/Fixtures/typescript-recovery-envelope.json');
  const fixture = JSON.parse(await readFile(fixturePath, 'utf8'));
  const bytes = canonicalizeRecoveryCommand(fixture.payload);
  const publicKey = fixture.publicKeyPem;
  assert.equal(verify('sha256', bytes, {
    key: publicKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32,
  }, Buffer.from(fixture.signature, 'base64')), true);
});


test('PrepareSession acknowledgement canonical bytes match the LocalSystem signer contract', () => {
  const acknowledgement = {
    Status: 'BaselineCaptured',
    CommandId: '123e4567-e89b-12d3-a456-426614174000',
    Command: 'PrepareSession',
    ErrorCode: null,
    CurrentState: 'Captured',
    BaselineSha256: 'a'.repeat(64),
    TransactionId: '223e4567-e89b-12d3-a456-426614174000',
    DeviceId: '323e4567-e89b-12d3-a456-426614174000',
    SessionId: '423e4567-e89b-12d3-a456-426614174000',
    AttemptId: '523e4567-e89b-12d3-a456-426614174000',
    JournalSequence: 1,
    JournalEntrySha256: 'b'.repeat(64),
    AcknowledgementSignature: 'placeholder',
  };
  assert.equal(canonicalizePrepareAcknowledgement(acknowledgement).toString('utf8'),
    ['ExamGuard.PrepareSessionAck.v1','BaselineCaptured','PrepareSession','Captured',
      acknowledgement.CommandId,acknowledgement.TransactionId,acknowledgement.DeviceId,
      acknowledgement.SessionId,acknowledgement.AttemptId,'a'.repeat(64),'1','b'.repeat(64)].join('\n'));
});

test('verifies device acknowledgement using RSA-PSS and rejects tampering', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 3072 });
  const acknowledgement = {
    Status: 'BaselineCaptured',
    CommandId: '123e4567-e89b-12d3-a456-426614174000',
    Command: 'PrepareSession',
    ErrorCode: null,
    CurrentState: 'Captured',
    BaselineSha256: 'a'.repeat(64),
    TransactionId: '223e4567-e89b-12d3-a456-426614174000',
    DeviceId: '323e4567-e89b-12d3-a456-426614174000',
    SessionId: '423e4567-e89b-12d3-a456-426614174000',
    AttemptId: '523e4567-e89b-12d3-a456-426614174000',
    JournalSequence: 1,
    JournalEntrySha256: 'b'.repeat(64),
    AcknowledgementSignature: '',
  };
  acknowledgement.AcknowledgementSignature = sign('sha256', canonicalizePrepareAcknowledgement(acknowledgement), {
    key: privateKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32,
  }).toString('base64');
  const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  assert.equal(verifyPrepareAcknowledgement(acknowledgement, publicPem), true);
  assert.equal(verifyPrepareAcknowledgement({ ...acknowledgement, BaselineSha256: 'c'.repeat(64) }, publicPem), false);
  assert.throws(() => verifyPrepareAcknowledgement(acknowledgement, privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()), /public acknowledgement key/);
});

test('rejects malformed or non-captured prepare acknowledgements', () => {
  const base = {
    Status: 'BaselineCaptured', CommandId: '123e4567-e89b-12d3-a456-426614174000',
    Command: 'PrepareSession', ErrorCode: null, CurrentState: 'Captured',
    BaselineSha256: 'a'.repeat(64), TransactionId: '223e4567-e89b-12d3-a456-426614174000',
    DeviceId: '323e4567-e89b-12d3-a456-426614174000', SessionId: '423e4567-e89b-12d3-a456-426614174000',
    AttemptId: '523e4567-e89b-12d3-a456-426614174000', JournalSequence: 1,
    JournalEntrySha256: 'b'.repeat(64), AcknowledgementSignature: 'AA==',
  };
  assert.throws(() => canonicalizePrepareAcknowledgement({ ...base, Status: 'VerifiedNotExecuted' }), /incomplete or malformed/);
  assert.throws(() => canonicalizePrepareAcknowledgement({ ...base, JournalSequence: 2 }), /incomplete or malformed/);
});

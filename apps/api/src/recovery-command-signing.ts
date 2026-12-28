import { constants, createPublicKey, sign as rsaSign, verify as rsaVerify } from 'node:crypto';

export interface RecoveryCommandPayload {
  schemaVersion: 1;
  commandId: string;
  deviceId: string;
  transactionId: string;
  sessionId: string;
  command: 'ReleaseExam' | 'EmergencyRelease' | 'GetStatus' | 'PrepareSession';
  attemptId?: string;
  issuedAtUtc: string;
  expiresAtUtc: string;
  nonce: string;
  reason?: string;
}

export interface SignedRecoveryCommandEnvelope {
  keyId: string;
  payload: RecoveryCommandPayload;
  signature: string;
}

/**
 * Serialize only the fixed recovery payload schema. Property order and JSON
 * escaping intentionally match RecoveryCommandCanonicalizer.cs.
 */
export function canonicalizeRecoveryCommand(payload: RecoveryCommandPayload): Buffer {
  validateRecoveryCommandPayload(payload);
  const ordered: Record<string, string | number> = {};
  if (payload.attemptId !== undefined) ordered.attemptId = payload.attemptId;
  Object.assign(ordered, {
    command: payload.command,
    commandId: payload.commandId,
    deviceId: payload.deviceId,
    expiresAtUtc: payload.expiresAtUtc,
    issuedAtUtc: payload.issuedAtUtc,
    nonce: payload.nonce,
  });
  if (payload.reason !== undefined) ordered.reason = payload.reason;
  ordered.schemaVersion = payload.schemaVersion;
  ordered.sessionId = payload.sessionId;
  ordered.transactionId = payload.transactionId;
  return Buffer.from(JSON.stringify(ordered), 'utf8');
}

/** Sign with a server-held RSA private key. Never call this from browser code. */
export function signRecoveryCommand(
  payload: RecoveryCommandPayload,
  keyId: string,
  privateKeyPem: string,
): SignedRecoveryCommandEnvelope {
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(keyId)) throw new Error('Invalid recovery signing key ID.');
  if (!privateKeyPem.includes('PRIVATE KEY')) throw new Error('A PEM private key is required.');
  const bytes = canonicalizeRecoveryCommand(payload);
  const signature = rsaSign('sha256', bytes, {
    key: privateKeyPem,
    padding: constants.RSA_PKCS1_PSS_PADDING,
    saltLength: 32,
  });
  return { keyId, payload, signature: signature.toString('base64') };
}

function validateRecoveryCommandPayload(payload: RecoveryCommandPayload): void {
  if (!payload || payload.schemaVersion !== 1) throw new Error('Unsupported recovery command schema.');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payload.commandId))
    throw new Error('commandId must be a UUID.');
  if (!payload.deviceId || payload.deviceId.length > 256) throw new Error('Invalid deviceId.');
  if (!payload.transactionId || payload.transactionId.length < 16 || payload.transactionId.length > 256)
    throw new Error('Invalid transactionId.');
  if (!payload.sessionId || payload.sessionId.length > 256) throw new Error('Invalid sessionId.');
  if (!['ReleaseExam', 'EmergencyRelease', 'GetStatus', 'PrepareSession'].includes(payload.command))
    throw new Error('Recovery command is not allowlisted.');
  for (const [name, value] of [['issuedAtUtc', payload.issuedAtUtc], ['expiresAtUtc', payload.expiresAtUtc]] as const) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,7})?Z$/.test(value) || Number.isNaN(Date.parse(value)))
      throw new Error(name + ' must be a UTC ISO-8601 timestamp ending in Z.');
  }
  const issued = Date.parse(payload.issuedAtUtc), expires = Date.parse(payload.expiresAtUtc);
  if (expires <= issued || expires - issued > 5 * 60_000) throw new Error('Recovery command lifetime must be at most five minutes.');
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(payload.nonce)) throw new Error('Invalid recovery command nonce.');
  if (payload.command === 'PrepareSession' && (!payload.attemptId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payload.attemptId)))
    throw new Error('PrepareSession requires a valid attemptId.');
  if (payload.command !== 'PrepareSession' && payload.attemptId !== undefined)
    throw new Error('attemptId is only valid for PrepareSession.');
  if (payload.reason !== undefined && (typeof payload.reason !== 'string' || payload.reason.length > 1000))
    throw new Error('Invalid recovery command reason.');
  if (payload.command === 'EmergencyRelease' && !payload.reason?.trim())
    throw new Error('EmergencyRelease requires an audit reason.');
}


export interface PrepareSessionAcknowledgement {
  Status: 'BaselineCaptured';
  CommandId: string;
  Command: 'PrepareSession';
  ErrorCode: null;
  CurrentState: 'Captured';
  BaselineSha256: string;
  TransactionId: string;
  DeviceId: string;
  SessionId: string;
  AttemptId: string;
  JournalSequence: number;
  JournalEntrySha256: string;
  AcknowledgementSignature: string;
}

const canonicalUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sha256Hex = /^[0-9a-f]{64}$/;

/** Exact newline-delimited contract shared with RecoveryPrepareAcknowledgementSigner.cs. */
export function canonicalizePrepareAcknowledgement(value: PrepareSessionAcknowledgement): Buffer {
  if (!value || value.Status !== 'BaselineCaptured' || value.Command !== 'PrepareSession' ||
      value.ErrorCode !== null || value.CurrentState !== 'Captured' ||
      !canonicalUuid.test(value.CommandId) || !canonicalUuid.test(value.TransactionId) ||
      !canonicalUuid.test(value.DeviceId) || !canonicalUuid.test(value.SessionId) ||
      !canonicalUuid.test(value.AttemptId) || !sha256Hex.test(value.BaselineSha256) ||
      !sha256Hex.test(value.JournalEntrySha256) || value.JournalSequence !== 1 ||
      typeof value.AcknowledgementSignature !== 'string') {
    throw new Error('PrepareSession acknowledgement is incomplete or malformed.');
  }

  return Buffer.from([
    'ExamGuard.PrepareSessionAck.v1',
    value.Status,
    value.Command,
    value.CurrentState,
    value.CommandId,
    value.TransactionId,
    value.DeviceId,
    value.SessionId,
    value.AttemptId,
    value.BaselineSha256,
    String(value.JournalSequence),
    value.JournalEntrySha256,
  ].join('\n'), 'utf8');
}

/** Verify the LocalSystem-signed baseline acknowledgement with the enrolled device public key. */
export function verifyPrepareAcknowledgement(
  value: PrepareSessionAcknowledgement,
  publicKeyPem: string,
): boolean {
  if (typeof publicKeyPem !== 'string' || !publicKeyPem.includes('PUBLIC KEY') ||
      publicKeyPem.includes('PRIVATE KEY')) {
    throw new Error('A public acknowledgement key is required.');
  }
  const signatureText = value?.AcknowledgementSignature;
  if (typeof signatureText !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(signatureText)) {
    throw new Error('Acknowledgement signature is not valid Base64.');
  }
  const signature = Buffer.from(signatureText, 'base64');
  if (signature.length < 256 || signature.length > 1024 || signature.toString('base64') !== signatureText) {
    throw new Error('Acknowledgement signature length or encoding is invalid.');
  }
  const key = createPublicKey(publicKeyPem);
  if (key.asymmetricKeyType !== 'rsa' || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) {
    throw new Error('Acknowledgement public key must be RSA 2048-bit or stronger.');
  }
  const canonical = canonicalizePrepareAcknowledgement(value);
  return rsaVerify('sha256', canonical, {
    key,
    padding: constants.RSA_PKCS1_PSS_PADDING,
    saltLength: 32,
  }, signature);
}

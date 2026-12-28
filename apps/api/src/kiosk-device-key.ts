import { createHash, createPublicKey } from 'node:crypto';

export interface NormalizedAcknowledgementPublicKey {
  publicKeyPem: string;
  fingerprint: string;
  modulusLength: number;
}

/**
 * Accept only an RSA SPKI public key. Persist the canonical SPKI PEM and use
 * its DER encoding for a stable SHA-256 fingerprint.
 */
export function normalizeAcknowledgementPublicKey(input: string): NormalizedAcknowledgementPublicKey {
  if (typeof input !== 'string' || input.length < 64 || input.length > 8192 ||
      !input.includes('-----BEGIN PUBLIC KEY-----') ||
      input.includes('PRIVATE KEY')) {
    throw new Error('A bounded SPKI public key PEM is required.');
  }

  const key = createPublicKey(input);
  const details = key.asymmetricKeyDetails;
  const modulusLength = details?.modulusLength ?? 0;
  if (key.type !== 'public' || key.asymmetricKeyType !== 'rsa' ||
      modulusLength < 2048 || modulusLength > 8192) {
    throw new Error('Acknowledgement key must be RSA 2048-bit through 8192-bit.');
  }

  const der = key.export({ type: 'spki', format: 'der' }) as Buffer;
  const publicKeyPem = key.export({ type: 'spki', format: 'pem' }).toString();
  return {
    publicKeyPem,
    fingerprint: createHash('sha256').update(der).digest('hex'),
    modulusLength,
  };
}

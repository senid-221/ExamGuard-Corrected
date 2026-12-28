import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createPublicKey } from 'node:crypto';
import { normalizeAcknowledgementPublicKey } from '../dist/kiosk-device-key.js';

test('normalizes an RSA SPKI key and creates a stable DER fingerprint', () => {
  const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const normalized = normalizeAcknowledgementPublicKey(pem);
  assert.equal(normalized.modulusLength, 2048);
  assert.match(normalized.fingerprint, /^[a-f0-9]{64}$/);
  assert.equal(
    normalized.fingerprint,
    normalizeAcknowledgementPublicKey(normalized.publicKeyPem).fingerprint
  );
  assert.equal(createPublicKey(normalized.publicKeyPem).asymmetricKeyType, 'rsa');
});

test('rejects private keys and non-RSA public keys', () => {
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const privatePem = rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  assert.throws(() => normalizeAcknowledgementPublicKey(privatePem));

  const ec = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const ecPem = ec.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  assert.throws(() => normalizeAcknowledgementPublicKey(ecPem));
});

test('rejects RSA keys below the 2048-bit minimum', () => {
  const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 1024 });
  const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  assert.throws(() => normalizeAcknowledgementPublicKey(pem));
});

test('rejects oversized or malformed key material', () => {
  assert.throws(() => normalizeAcknowledgementPublicKey('x'.repeat(8193)));
  assert.throws(() => normalizeAcknowledgementPublicKey('not a key'));
});

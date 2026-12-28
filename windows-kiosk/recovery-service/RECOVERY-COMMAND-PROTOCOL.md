# ExamGuard authenticated recovery command protocol

Status: protocol contract for implementation; **the service does not yet expose IPC or execute commands**.

## Trust boundaries

- The Platform Admin API is the authority that authorizes a release.
- The API signs a command with an offline/protected private signing key. The private key must never be shipped to Windows devices, the browser, or the interactive agent.
- Each service installation is provisioned with the matching public verification key(s), a stable device ID, and a protected replay store.
- The student browser and student account are untrusted. They cannot choose policy operations, deadlines, transaction IDs, or signing keys.
- The interactive agent may relay an opaque signed command, but cannot forge, edit, or broaden it.

## Signed envelope

The signed bytes are the UTF-8 representation of the canonical JSON payload defined by RFC 8785 (JCS). The detached signature is RSA-PSS with SHA-256. The envelope's `signature` is Base64 and `keyId` selects a pre-provisioned public key. The signature covers the complete `payload`, including `keyId` only if it is copied into the signed payload; implementations must use the schema's payload exactly and must not verify a re-serialized, non-canonical object.

Required payload fields:
- `schemaVersion`: exactly 1.
- `commandId`: globally unique identifier; also used for replay protection.
- `deviceId`: exact enrolled device ID.
- `transactionId` and `sessionId`: exact active transaction/session; status queries may use null only if explicitly allowed by the command schema.
- `command`: one of `ReleaseExam`, `EmergencyRelease`, or `GetStatus`. No arbitrary command, script, executable, registry path, or free-form arguments are accepted.
- `issuedAtUtc` and `expiresAtUtc`: UTC timestamps; short validity window, maximum 5 minutes.
- `nonce`: cryptographically random, unique per command.

## Validation order (fail closed)

1. Enforce a strict maximum envelope size and strict schema; reject unknown fields and duplicate JSON properties.
2. Resolve `keyId` only from the locally provisioned trusted public-key set. Unknown or revoked keys are rejected.
3. Verify RSA-PSS/SHA-256 over RFC 8785 canonical payload bytes before trusting any payload field.
4. Verify device ID, schema version, command allowlist, timestamp format, maximum lifetime, and clock-skew bounds.
5. Verify transaction and session IDs against the protected active manifest. A release for a stale or different exam must be rejected.
6. Atomically reserve `commandId` and `nonce` in the SYSTEM/Administrators-only replay store before dispatch. A duplicate or previously seen value is rejected. Replay entries are retained at least until the command expiry plus the maximum accepted clock skew; command IDs should be retained longer for audit.
7. Dispatch only a typed internal operation. The command handler must be idempotent. `ReleaseExam` and `EmergencyRelease` will call the same verified restore transaction; they must never directly toggle a policy.
8. Persist the decision and result in the protected journal. Report success only after restoration has been independently verified. If offline, expired, invalid, or failed, do not acknowledge success.

## Local IPC requirements

- Use a local Windows named pipe with an explicit DACL; do not expose a TCP listener.
- Permit only SYSTEM and local Administrators to administer the service. If the interactive agent needs to submit an opaque envelope, grant only the dedicated agent identity the minimum pipe access required; do not grant the general student group broad write access.
- On the server side, impersonate the pipe client and inspect its Windows SID before accepting the request. Never trust a SID or role supplied in JSON.
- Bound message size, use one request per connection, enforce read/write timeouts, and reject malformed or partial frames.
- The pipe transports signed envelopes only. It is not a shell, PowerShell bridge, generic RPC endpoint, or arbitrary policy API.
- Do not expose private keys or replay-store files through the pipe.

## Key lifecycle

- Keep the private signing key in a managed server-side secret store/HSM where available; restrict signing to the authenticated Platform Admin release workflow.
- Provision public keys through the signed installer/enrollment process. Support overlapping key IDs for rotation and an explicit revocation list.
- Never accept a public key supplied by the command sender.
- Audit key ID, command ID, device ID, actor, reason, and result. Do not log private material or reusable credentials.

## Required tests before enabling the channel

- Valid signature; wrong key; unknown/revoked key; modified payload; non-canonical payload; duplicate JSON properties.
- Wrong device, stale transaction/session, expired command, future-issued command, excessive lifetime, invalid clock skew.
- Replayed command ID and nonce, concurrent duplicate submissions, service crash between replay reservation and dispatch.
- Unauthorized named-pipe client, spoofed JSON role, oversized/partial frames, timeout, malformed envelope.
- Idempotent repeated release and restore failure: no success acknowledgement until post-restore verification passes.
- Restart recovery with the replay store intact; tampering or loss of the replay store must fail closed and require technician recovery.

## Current implementation boundary

The service now contains a registered verification component and durable replay ledger:
- RSA-PSS/SHA-256 verification using trusted public PEM files under `%ProgramData%\\ExamGuard\\Keys`.
- Strict envelope/payload field allowlists, duplicate-property rejection, bounded input size, device binding, five-minute maximum lifetime, and UTC clock-skew checks.
- Exact transaction/session matching against the protected active manifest before replay reservation.
- SYSTEM/Administrators-protected replay ledger with a named mutex, duplicate command-ID/nonce rejection, durable writes, and fail-closed corruption/capacity behavior.

The verifier is not yet reachable from an IPC endpoint. There is still no named pipe, command dispatcher, policy adapter, or restore executor. The private signing key remains server-side; only public PEM keys may be provisioned to the device. Provision `EXAMGUARD_DEVICE_ID` as a machine-level environment variable and install each trusted public key as `<keyId>.pem` in the protected key directory using a signed installer. Do not copy private keys to Windows devices.

Keep production approval false until signature interoperability tests, replay-store failure tests, authenticated named-pipe tests, service installation/signing, and Windows VM failure-injection tests pass.

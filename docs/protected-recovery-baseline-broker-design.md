# Protected Recovery Baseline Broker Design

## Status

**Partial service-side implementation; end-to-end handshake is not complete.** The Recovery Service now recognizes a signed `PrepareSession` command, requires an `attemptId`, captures the read-only Assigned Access and Keyboard Filter baseline, persists a `Captured` transaction, and returns transaction/device/session/attempt identifiers plus baseline and journal hashes. A separate `ExamGuard.PrepareSession.v1` named pipe is registered for the configured interactive-user SID; the existing `ExamGuard.Recovery.v1` pipe remains restricted to LocalSystem and local Administrators.

The prepare pipe is disabled unless `EXAMGUARD_STUDENT_SID` is provisioned with the dedicated local/domain ExamGuard interactive account SID. The API route that creates and signs the pending prepare envelope, the agent's named-pipe client, and an authenticated acknowledgement endpoint are **not yet implemented**. The current pipe response is not independently signed for API verification. Do not treat a `BaselineCaptured` local response or an API-created `kiosk_sessions` row as proof that the API has verified recovery preparation.

## Security boundary

Use three distinct principals:

- **ExamGuard API** authorizes the student attempt, validates the enrolled device proof, creates the pending session, and signs a short-lived prepare envelope with the server-held RSA private key.
- **ExamGuardStudent / interactive agent** is an unprivileged user process. It may carry an opaque signed envelope to the local broker, but it must not read signing keys, recovery manifests, transaction journals, or receive SYSTEM/Administrator privileges.
- **Protected Recovery Service** runs as LocalSystem. It captures and validates the Windows baseline and persists the protected transaction. Its existing administrative pipe remains SYSTEM/Administrators-only.

A dedicated LocalSystem broker endpoint is implemented as `ExamGuard.PrepareSession.v1`, separate from `ExamGuard.Recovery.v1`. Its DACL grants access only to SYSTEM and the exact configured interactive-account SID. It accepts only a bounded, signed `PrepareSession` envelope and exposes no arbitrary file, command, PowerShell, policy, or transaction-store operation. If the SID is missing or invalid, the broker logs an error and remains disabled without stopping the other recovery-service functions.

## Required prepare envelope

The API-signed envelope must bind all of the following:

- schema version;
- unique command ID and one-time nonce;
- enrolled device ID;
- exact kiosk session ID;
- exact exam attempt ID;
- transaction ID;
- issued-at and expiry timestamps (maximum five-minute lifetime);
- command name exactly `PrepareSession`.

The Recovery Service verifies the RSA-PSS signature, trusted key ID, device binding, UTC time window, command allowlist, payload schema, required UUID attempt ID, and replay reservation before capturing anything. A prepare request is rejected if a transaction is already active for that Windows device; it never replaces an active transaction. Replay protection currently rejects a repeated command/nonce, so a retry requires a newly issued envelope and a separately designed idempotency protocol.

The server signing key must remain server-side. The public verification key must be provisioned under the existing SYSTEM/Administrators-only trusted-key directory.

## Required handshake

1. The API authenticates the student and verifies the attempt is active, identity approval is complete, the enrolled device is online, and the device challenge proof is valid.
2. The API creates or reserves a pending session with a unique session and transaction ID. It must not return a lease that can activate Windows lockdown yet.
3. The API returns a short-lived signed `PrepareSession` envelope to the authenticated device agent.
4. The agent forwards the opaque envelope to the separate restricted broker endpoint.
5. The broker authenticates the Windows caller SID, rejects every command except `PrepareSession`, and forwards the envelope to the Recovery Service through its privileged service boundary.
6. The Recovery Service verifies the envelope and replay protection, captures Assigned Access and Keyboard Filter state using read-only adapters, validates both captured values, and durably writes the immutable manifest and initial `Captured` journal record.
7. The Recovery Service returns a local response containing the command ID, transaction ID, device ID, session ID, attempt ID, baseline hash, and initial journal sequence/hash. The broker returns this response to the local caller. This response is not yet a cryptographically authenticated API acknowledgement.
8. The agent/API acknowledgement exchange remains to be implemented. It must use a device-bound proof or dedicated device key; the API must not trust arbitrary client-supplied IDs or a plain success boolean.
9. The API marks the session as recovery-prepared only after verifying that the acknowledgement matches the pending session and exact device/attempt/transaction binding. Only a separately reviewed policy-application path may then issue a lease or progress beyond `Captured`.
10. If any step fails or times out, the API must fail closed: do not activate Windows lockdown, do not issue an active kiosk lease, record an audit event, and mark/expire the pending session for operator review. A retry must be idempotent and must not create a second baseline transaction.

## Required implementation tests

- valid signed prepare request creates a `Captured` transaction with the attempt ID included in the hashed baseline snapshot;
- exact configured interactive-user SID is allowed by the separate prepare pipe; SYSTEM, Administrators, and other user SIDs are not granted access to that endpoint;
- a second active transaction is rejected before baseline capture;
- invalid signature, unknown key, expired/future envelope, wrong device, wrong session, wrong attempt, malformed payload, duplicate JSON properties, and replay are rejected;
- interactive student SID can call only the dedicated prepare endpoint, not the administrative recovery pipe;
- non-student and unrelated local users are rejected by the broker;
- unsupported command names and extra payload properties are rejected;
- capture, validation, durable-write, broker, acknowledgement, and API-verification failures never activate a lease or lockdown;
- replayed command IDs/nonces and a second active transaction on the same device are rejected; idempotent retries remain unimplemented;
- the future API acknowledgement cannot be replayed across sessions, attempts, devices, or institutions;
- the API does not treat a newly inserted `kiosk_sessions` row as recovery-prepared;
- no test invokes real Windows policy mutation, restore, terminal release, or reboot.

## Production gate

This design does not authorize full Windows lockdown, Assigned Access changes, Keyboard Filter changes, restoration, or reboot. Those actions remain disabled until implementation review and Windows 10/11 acceptance evidence cover baseline capture, policy application, normal expiry, emergency release, crash recovery, reboot recovery, and restoration verification. Keep a separate administrator recovery account and recovery path throughout.

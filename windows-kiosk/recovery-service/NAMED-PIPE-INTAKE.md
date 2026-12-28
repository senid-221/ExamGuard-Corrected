# Protected recovery command pipe intake

## Current behavior

The Windows Recovery Service exposes one local named pipe:

- Name: `ExamGuard.Recovery.v1`
- Direction: duplex
- Framing: 4-byte little-endian length followed by UTF-8 JSON
- Maximum request/response frame: 16 KiB
- Per-client I/O deadline: 10 seconds
- Concurrent server instances: one
- Pipe ACL: LocalSystem full control; local Administrators read/write and create-instance rights
- Client identity: checked again under pipe-client impersonation; only LocalSystem or an enabled local Administrators token is accepted.

The service reads exactly one complete frame, then verifies the signed envelope using the existing device binding, active transaction/session check, trusted key, timestamp limits, and replay ledger. A malformed/truncated/oversized frame is rejected before signature verification and therefore cannot reserve a nonce.

## Response semantics

A successfully verified command receives `VerifiedNotExecuted`. This is deliberate: the pipe is only a secure intake and verification boundary. There is no command dispatcher in this milestone. In particular, `ReleaseExam` and `EmergencyRelease` are NOT executed, and no Windows policy, shell, registry, account, or kiosk setting is changed.

An envelope that fails verification receives `Rejected` with the generic error code `VerificationFailed`. Transport and authorization failures are closed and logged without exposing internal details to the client.

## Service deployment requirements

- Install and run the recovery service as LocalSystem.
- Provision `EXAMGUARD_DEVICE_ID`, the trusted public signing key, and the active transaction manifest through the trusted installer/provisioning flow.
- Do not grant the pipe to ordinary Users or Authenticated Users.
- Do not place private signing keys on the student device.
- Do not treat a `VerifiedNotExecuted` response as a successful kiosk release.

## Still not implemented

- Command dispatch / execution.
- A policy adapter that restores the exact pre-exam baseline.
- End-to-end named-pipe integration tests using real Windows security tokens.
- Actual Windows 10/11 VM and school-device testing.
- Automatic kiosk unlock or Platform Admin emergency release.

Those remain blocked until the reversible transaction restore executor and independent recovery checks are implemented and tested. Never enable a kiosk lockdown deployment based only on this intake milestone.

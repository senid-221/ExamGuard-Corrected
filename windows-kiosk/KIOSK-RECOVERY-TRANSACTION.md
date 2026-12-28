# Windows kiosk policy transaction and recovery design

Status: design contract; **no Windows policy is applied by this document or by the current agent**.

## Why this stage exists

The current Windows agent controls an ExamGuard-managed Edge process and its exam lease. It does not configure Assigned Access, Keyboard Filter, Shell Launcher, or the Windows shell. A reliable full-device lockdown must not be added as a collection of one-way PowerShell commands. Every policy change must be a reversible transaction with a recovery path that does not depend on the student's interactive session.

## Non-negotiable safety invariants

1. Exam mode is time-bounded. A policy transaction is bound to one server-issued session ID and its signed deadline.
2. No policy mutation occurs until preflight has passed for the exact Windows SKU, build, servicing status, required features, account identity, and recovery prerequisites.
3. The installer never changes global Windows policy as a side effect of installation or enrollment.
4. The dedicated student account is a standard account. A separate local administrator account remains enabled and outside the student kiosk assignment.
5. Before any mutation, write an immutable baseline snapshot and a transaction journal under a SYSTEM/Administrators-protected directory. Verify the snapshot can be read back before continuing.
6. Apply is idempotent and records each completed operation. If any step fails, stop forward progress and execute rollback in reverse order.
7. Release is idempotent. It must restore the exact pre-exam baseline, not a guessed default configuration.
8. The local deadline/recovery mechanism must run outside the student's interactive session (SYSTEM service or equivalent protected scheduled task). The current user-context watchdog does not satisfy this requirement.
9. Server release, local monotonic deadline, machine restart recovery, and Platform Admin emergency release all converge on the same restore transaction.
10. A restore acknowledgement is not sent until local restoration has been verified. If verification fails, mark the device as recovery-required and keep the administrator recovery path available.
11. A network outage must not prevent local expiry restoration. Server-side attempt submission and local desktop restoration are separate operations; the server reconciles the attempt on reconnect.
12. Never claim full Windows lockdown on Pro / Pro Education devices where Keyboard Filter is unavailable. Assigned Access alone does not block every important system shortcut.

## Transaction lifecycle

```text
Idle
  -> PreflightPassed
  -> BaselineCaptured
  -> SnapshotVerified
  -> ApplyInProgress
  -> Active(sessionId, deadline)
  -> RestoreInProgress
  -> RestoreVerified
  -> Idle

Any failure after BaselineCaptured
  -> RollbackInProgress
  -> RestoreVerified OR RecoveryRequired
```

A new exam transaction is rejected while another transaction is active or recovery is required. A new session must never overwrite an unresolved baseline.

## Required phases

### 1. Plan (read-only)

- Consume the latest diagnostic preflight report.
- Confirm the device is in an explicitly supported policy tier.
- Confirm the student account SID and separate administrator SID.
- Identify the exact policy adapters that would be used and their supported OS build.
- Emit a plan with operation names, expected preconditions, and rollback actions.
- Do not enable optional features, write registry values, change local policy, assign kiosk profiles, or reboot.

### 2. Capture baseline

Capture only the settings that the selected adapter will change. The snapshot must include:
- schema version, transaction ID, device ID, session ID, exam ID, creation time, and signed server deadline;
- exact Windows product name, EditionID, display version, build, architecture, and servicing evidence;
- student and recovery administrator SIDs, group membership checks, and account enabled state;
- original Assigned Access configuration (including the fact that no profile existed);
- original Keyboard Filter feature state and every exact key rule that will be changed;
- adapter versions and hashes of the policy payloads;
- a list of restore actions and their verification predicates.

Protect snapshots with ACLs for SYSTEM and local Administrators only. Do not store passwords, enrollment tokens, device tokens, or private signing keys in the snapshot.

### 3. Apply

- Re-check the signed lease immediately before the first mutation.
- Confirm transaction/session IDs and monotonic deadline.
- Apply only the pre-approved adapter operations.
- Journal every operation before and after execution.
- Verify each operation against Windows' reported effective state.
- If Keyboard Filter feature installation is required, treat the required reboot as a separate provisioning step. Do not attempt to enable/disable the feature on every exam start/end.
- If an OS transition requires sign-out/sign-in, the product must explicitly support that transition or reject exam start; never pretend it is instant.

### 4. Restore

Restore exact prior values, in reverse dependency order. Restore must run on:
- signed server release / Platform Admin emergency release;
- local monotonic deadline expiry, including while offline;
- startup recovery after an interrupted transaction;
- detected agent failure while a transaction is active.

Verify each restored value. Only then clear the active transaction and acknowledge release to the API. If restoration cannot be verified, retain the snapshot and journal, set `RecoveryRequired`, and show a technician recovery instruction.

## Protected recovery component

The current agent and watchdog run in the student's interactive context. That is not a sufficient trust boundary for full Windows policy. Before enabling policy changes, build a separately installed, signed, least-privilege Windows service (or equivalently protected SYSTEM task) that:
- owns the transaction journal and baseline snapshots;
- validates signed, device-bound, expiring commands;
- enforces the monotonic deadline locally;
- serializes start/release/recovery operations with a named mutex;
- rejects stale session IDs and replayed commands;
- runs restore after service restart before accepting another exam;
- exposes only a narrow authenticated local IPC interface;
- never exposes arbitrary PowerShell or arbitrary command execution to the browser.

The browser and interactive agent may request actions, but must not be able to directly edit policy or delete recovery state.

## Policy adapter strategy

- Assigned Access and Keyboard Filter are separate adapters with separate support checks.
- Do not infer Keyboard Filter support from the word "Education" alone; use exact EditionID and tested OS build.
- Keyboard Filter may affect other standard accounts. A dedicated student account and measured impact on every other standard account are mandatory.
- Pro and Pro Education are limited tier: Assigned Access/Edge only. Clearly disclose unsupported shortcut suppression.
- Windows 10 22H2 standard servicing ended on 2025-10-14; require documented applicable ESU coverage or reject. LTSC requires checking its exact product lifecycle.
- Windows Home is rejected for managed ExamGuard kiosk.
- Shell Launcher is not a substitute for Keyboard Filter and is not part of this transaction until separately evaluated.

## Emergency release

Platform Admin emergency release must:
1. require authenticated Platform Admin authorization and an auditable reason;
2. send a signed release command to the device;
3. be safe to retry;
4. trigger the same local restore routine as timer expiry;
5. surface online/offline delivery state;
6. never report success merely because a server command was queued.

A technician must retain an independent local administrator recovery path even if the agent, network, or student profile fails.

## Test gates before production

- Unit tests for transaction state transitions, lease expiry, stale/replayed command rejection, idempotent apply/restore, and interrupted-journal recovery.
- Windows VM tests for every supported SKU/build combination, including reboot, sign-out/sign-in, service crash, forced process termination, network loss, and machine restart during each transaction phase.
- Verify the exact pre-exam policy is restored byte-for-byte / semantically for every changed setting.
- Verify administrator login and recovery after every failure injection.
- Verify student account cannot modify the service, snapshot, journal, or policy payload.
- Verify no other standard account is unexpectedly locked out.
- Code-sign the service and installer using a trusted production certificate; never distribute an unsigned binary/script as a production security boundary.
- Keep production approval false until all gates pass.

## Current implementation boundary

The existing agent remains an Edge kiosk session controller with a student-context watchdog. It does not satisfy the protected-service or Windows-policy requirements above. This design is a prerequisite contract, not evidence that full lockdown is implemented. Do not deploy it as full OS lockdown.

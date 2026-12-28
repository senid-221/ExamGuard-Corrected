# Recovery release coordinator status

## Durable signed release intent and readiness assessment

The protected Named Pipe accepts only commands that have passed the signed-envelope verifier and replay reservation. The dispatcher binds each command to the active immutable manifest and verified transaction journal.

For a transaction in `Locked`, a signed `ReleaseExam` or `EmergencyRelease` command appends the durable `ReleaseRequested` state. A retry while already in `ReleaseRequested` is idempotent and does not append another transition. `GetStatus` remains read-only.

After the intent is durable, `RecoveryReleaseReadinessCoordinator` verifies the active release-intent journal tail and the immutable baseline SHA-256, then evaluates the configured Windows acceptance provider. The production provider is deliberately fail-closed and lists the live acceptance evidence still missing.

## Deliberately not enabled

A successful readiness assessment is not currently wired to execute restoration. The dispatcher always returns `RestoreExecutionNotEnabled` for release requests and never advances the transaction to `Restoring`. The coordinator does not invoke restore adapters, change Assigned Access or Keyboard Filter policy, request a reboot, or mark a transaction `Restored` or `EmergencyReleased`.

The production acceptance provider blocks until all of the following have been validated on representative Windows 10/11 editions and devices:

- complete baseline capture and pre-lockdown readiness verification;
- idempotent restore behavior for both concrete Windows adapters;
- required reboot/sign-in lifecycle behavior;
- independent effective Windows behavior evidence (not provider configuration read-back);
- crash/restart recovery from each durable coordinator stage;
- administrator emergency recovery path.

Normal exam expiry must still auto-submit and request kiosk release only through an authorized signed workflow. It must never create the one-hour account lockout reserved for a second teacher-confirmed integrity incident.

No claim of full Windows kiosk lockdown, automatic restoration, or live-device acceptance is made by this change.

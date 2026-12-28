# Recovery baseline pre-lockdown verification

This read-only verifier checks that the active protected transaction is safe to hand to a future lockdown coordinator.

It verifies:
- The active manifest and complete journal through the protected transaction store.
- The caller's expected device and exam session IDs against the manifest.
- The transaction is still at its initial `Captured` state (no lockdown transition has begun).
- The baseline SHA-256 digest.
- Snapshot schema version, identity binding, UTC capture timestamp, exact adapter set, duplicate/unknown properties, and both adapter-specific baseline schemas.

## Safety boundary

This is a verification gate only. It does not transition the journal, enable or disable Windows features, apply kiosk policies, start an exam, or execute a recovery command. It is not wired into an exam-start or lockdown workflow yet. A future coordinator must call it successfully before any policy operation, and must still have tested restore adapters and effective-state verification before lockdown is enabled.

Passing unit tests does not prove the live PowerShell/WMI capture path works on all Windows 10/11 editions. Representative device testing remains required.

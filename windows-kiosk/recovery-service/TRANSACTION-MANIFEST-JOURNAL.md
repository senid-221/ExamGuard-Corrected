# Protected transaction manifest and journal store

Status: **durable store implementation added; not wired into kiosk policy execution**.

## Guarantees
- Stores one active transaction pointer and an immutable baseline manifest under
  `%ProgramData%\\ExamGuard\\Recovery\\Transactions`.
- Protects the store directory and files with explicit SYSTEM and local Administrators
  Full Control ACLs; inherited permissions are removed.
- Validates the baseline SHA-256 before accepting a manifest and again when reading it.
- Reads legacy manifest/snapshot schema v1 without an attempt binding, and supports schema v2
  with a required, immutable attempt ID. The schema version is never inferred or upgraded
  silently; v1 remains diagnostic-compatible while v2 is required for lease-to-exam binding.
- Uses a named cross-process semaphore to serialize asynchronous store operations safely.
- Writes manifest and active-pointer files through flushed temporary files followed by
  atomic rename. The initial `Captured` journal record is flushed before publishing the
  active pointer, so a crash during creation cannot publish an incomplete active transaction.
- Appends state transitions to a per-transaction JSONL journal. Each entry includes a
  sequence number and SHA-256 link to the preceding entry; a malformed or altered final
  entry fails closed.
- Enforces a legal state-transition graph. `Restored` can only be appended by conditional completion after post-reboot effective-state verification. New code cannot append `EmergencyReleased` as a shortcut terminal state; the legacy state remains readable for historical journals but is not reachable through `TransitionAsync`. A subsequent read reconciles a crash between verified terminal journal flush and active-pointer deletion.

## Integration boundary
This store is not yet called by the named-pipe command handler or recovery worker. The
named pipe continues to answer `VerifiedNotExecuted`; no Windows policy is changed.
The manifest's creator must still be a trusted capture component, and future integration
must bind it to the verified device identity and active exam session. The store now verifies complete journal history and legal transitions, and its persisted
active pointer plus journal can identify the last durable state after a process restart.
It does not yet initiate a signed release workflow or execute an interrupted Windows policy operation, implement rollback, or prove effective OS state. Both normal and emergency release must use the same baseline restoration and post-reboot verification path. Those require trusted manifest capture, a recovery
worker integration, and concrete Windows policy adapters.

No claim is made that kiosk lockdown or automatic Windows restore/unlock is ready.

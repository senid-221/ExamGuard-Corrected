# Process-bound ExamGuard Edge release

## Scope

This change adds a Windows-only process controller and a release coordinator that can terminate only a process whose complete identity matches the ExamGuard binding.

The required identity is:
- PID
- process creation time (UTC), to reject PID reuse
- Windows session ID
- canonical executable path ending in `msedge.exe`
- exactly one `--user-data-dir` command-line argument matching the isolated ExamGuard profile

## Close sequence

1. Require the injected release authorization gate.
2. Query fresh `Win32_Process` metadata and run the pure identity matcher.
3. Open a native process handle with only query, synchronize, and terminate rights.
4. Read creation time, Windows session, and image path from the held process handle.
5. While retaining the handle, re-query the command line/profile and match all identity fields again.
6. Confirm the process handle is still unsignaled, re-read handle identity, and only then call `TerminateProcess` on that exact handle.

No process enumeration is used to kill every `msedge.exe` instance. Missing metadata, a changed PID identity, profile mismatch, session mismatch, query error, or Windows API failure rejects termination.

## Authorization safety

The service is registered with `DenyAllManagedEdgeReleaseGate`. Therefore the coordinator cannot currently terminate any process, even if a test/fake controller reports a perfect match. A verified signed-release implementation must replace this default before runtime use.

## Not yet integrated

- No process binding is persisted by the SYSTEM service yet.
- The kiosk Agent does not yet submit a session-bound binding to the service pipe.
- The coordinator is not invoked by `RecoveryWorker` or the lease-deadline observer.
- The existing Agent cleanup flow is not yet replaced by this privileged coordinator.
- Windows 10/11 VM acceptance has not been performed.

This is an isolated, testable process-close primitive, not an enabled kiosk release feature.

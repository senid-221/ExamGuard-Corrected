# Monotonic Session Deadline Assessment

## Purpose

Define a fail-closed clock assessment for a server-signed kiosk session lease before any local browser-close enforcement is enabled.

## Rules implemented in the pure evaluator

- During the same Windows boot, elapsed time is measured from a monotonic counter, not by subtracting mutable UTC timestamps.
- UTC is a cross-check only. A material forward or backward wall-clock discontinuity returns `ClockDiscontinuity`; it does not declare the lease expired.
- A changed boot identity returns `RevalidationRequired`. A local wall clock cannot safely prove how much time elapsed while the device was powered off; the device must obtain a fresh signed lease before enforcement.
- Invalid or backwards monotonic evidence returns `InvalidEvidence`.
- Only a valid same-boot monotonic sample can produce `Active` or `Expired`.

## Safety boundary

This PR adds a pure assessment function and unit tests only. It does not yet persist boot identity or monotonic timestamps, wire the evaluator into the Windows service, terminate Edge, auto-submit an exam, or restore Assigned Access / Keyboard Filter. The existing observer remains read-only.

## Required integration before enforcement

1. Capture and persist `AcceptedBootTimeUtc` and `AcceptedMonotonicTimestamp` atomically with each accepted lease.
2. Obtain monotonic samples from a Windows monotonic source (for example, QueryPerformanceCounter) and a boot identity from a trusted OS source.
3. On service restart in the same boot, assess from the persisted monotonic sample. On reboot or clock discontinuity, require an online, server-signed lease refresh.
4. Bind the eventual Edge process to PID, process creation time, Windows session ID, canonical executable path, and the unique isolated profile path. Reject PID reuse or any mismatch.
5. Record a durable release intent before any process-close request. Close only the positively identified managed Edge process; never kill all Edge processes.
6. Keep Windows policy restoration separately gated and disabled until Windows 10/11 VM acceptance passes.

## Test coverage

The unit tests cover active and expired deadlines, UTC rollback and forward jumps, reboot revalidation, monotonic rollback, and invalid frequency.

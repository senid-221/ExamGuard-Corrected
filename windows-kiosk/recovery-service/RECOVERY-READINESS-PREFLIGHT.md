# Recovery Readiness Preflight

## Purpose

RecoveryReadinessPreflight is a pure, fail-closed decision layer for a future kiosk-start workflow. It evaluates explicit evidence supplied by a caller and returns blocking reasons and warnings.

## Required evidence

A positive result requires all of the following:

- A supported Windows client build (19045 or later).
- An edition in the conservative Keyboard Filter allowlist: Enterprise, Education, or IoTEnterprise.
- Local administrator context.
- Assigned Access provider availability positively verified.
- Keyboard Filter provider availability positively verified.
- A complete, identity-bound, hash-verified recovery baseline in the untouched Captured state.
- For Windows 10 build 19045 (22H2), explicit confirmation of applicable security-update coverage, such as ESU or an applicable LTSC servicing channel.

The allowlist is intentionally conservative. Pro/Core and unrecognized edition IDs are blocked rather than treated as equivalent. Do not widen it without validating the exact Windows edition and required controls on representative devices.

## Safety boundary

- This evaluator is pure logic. It does not query the operating system or infer missing facts.
- It does not capture or persist a baseline, create a transaction, change Windows settings, start an exam, or apply kiosk policy.
- CanBeginLockdown means only that the supplied evidence passed this preflight. It is not a command and must not itself trigger lockdown.
- The preflight is not yet wired into exam start or the kiosk coordinator.
- A successful CI run does not replace live validation on representative Windows 10/11 editions, including restore testing and effective-state verification.
- Keep kiosk lockdown disabled until concrete restore adapters and a tested emergency recovery path are available.

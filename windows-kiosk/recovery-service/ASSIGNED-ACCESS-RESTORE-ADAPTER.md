# Assigned Access restore adapter

Status: **concrete MDM Bridge restore adapter implemented; not registered for production release**.

## Behavior

- Uses the Windows MDM Bridge provider `root\cimv2\mdm\dmmap`, class `MDM_AssignedAccess`.
- For a captured configured baseline, HTML-encodes and writes the original XML to `Configuration`.
- For a captured unconfigured baseline, sets `Configuration = $null` to clear the Assigned Access configuration.
- Reads the provider state again and compares the captured configuration, ignoring XML formatting whitespace but not configuration content.
- The PowerShell script and baseline JSON are passed through `-EncodedCommand`; baseline content is Base64 data, not executable PowerShell.
- The service must execute the WMI Bridge operation as LocalSystem.

## Important Windows behavior

Microsoft documents that Assigned Access configuration changes take effect after reboot. Provider read-back immediately after Set-CimInstance is not proof that the device has completed the effective transition. This adapter therefore verifies provider state only; it does not claim post-reboot effective-state verification.

Deleting Assigned Access configuration may not revert every secondary UI customization (for example, some Start menu layout changes). Those side effects are outside this adapter's captured baseline and must not be described as fully restored.

## Execution identity gate

- Every restore and verification invocation checks that the process is Windows and runs under the LocalSystem identity before starting PowerShell.
- The guard is enforced in code, not only documented as an installation requirement. A non-SYSTEM process fails before the command runner is invoked.
- Unit tests use an injected test execution context to exercise script construction; they do not prove the actual MDM Bridge provider works on a Windows device.

## Safety boundary

- This adapter is not registered in Program.cs.
- The recovery dispatcher remains fail-closed; ReleaseExam and EmergencyRelease are not executed.
- It does not restart Windows automatically.
- Do not enable release execution until the service has a reboot-aware recovery journal state, a post-reboot verifier, and successful Windows 10/11 VM plus physical-device testing.
- Keep an independent local administrator and tested technician recovery path.

## Required validation

1. Windows 10 and Windows 11 supported editions, running service as LocalSystem.
2. Restore a prior configured profile and verify exact provider read-back.
3. Restore an explicitly unconfigured baseline and verify Configuration is null/empty.
4. Confirm behavior after reboot/sign-in and that a student session is no longer restricted.
5. Verify failures are journaled and recovery remains fail-closed if the provider is absent, ambiguous, or access denied.

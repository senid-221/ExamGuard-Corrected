# Keyboard Filter restore adapter

Status: **first concrete policy adapter implemented; not registered for production release**.

## Scope

- Restores the captured WEKF_PredefinedKey, WEKF_CustomKey, and WEKF_Scancode rule inventory.
- Resets predefined-key Enabled values, recreates/removes custom and scan-code rules using documented Keyboard Filter WMI methods, and verifies the complete read-back inventory.
- Accepts only the strict captured baseline schema. The PowerShell payload is passed using EncodedCommand; baseline JSON is Base64 data, never interpolated as executable PowerShell.
- Is idempotent: repeated restore attempts converge on the same captured rule inventory.
- Requires the Keyboard Filter optional feature state to already match the captured state. It deliberately refuses to enable/disable the feature because Windows requires a restart for feature installation-state changes.

## Execution identity gate

- Every restore and verification invocation checks that the process is Windows and runs under the LocalSystem identity before starting PowerShell.
- A non-SYSTEM process fails closed before any Keyboard Filter WMI command is launched.
- Automated tests inject a test-only execution context; live provider behavior and effective keyboard behavior still require Windows VM/device testing.

## Safety boundary

- This adapter does not change the Keyboard Filter optional feature state.
- It does not restore Assigned Access.
- It is not registered in Program.cs, and the recovery dispatcher still returns VerifiedNotExecuted for release commands.
- The protected service must run with the required Windows privileges. Assigned Access WMI Bridge operations specifically require LocalSystem; this adapter's live execution must also be validated under the actual service identity.
- Microsoft documents that some Keyboard Filter changes may require sign-out/restart to become effective. The adapter verifies WMI provider read-back, not every possible input-path behavior.
- No claim of complete device recovery or production kiosk lockdown is made.

## Required validation before registration

1. Windows 10/11 supported-edition VMs with Keyboard Filter feature installed.
2. Baseline containing predefined, custom, and scan-code rules with both enabled and disabled values.
3. Rules added, removed, and modified during an exam; restore twice to prove idempotence.
4. Feature-state mismatch must fail before any rule mutation.
5. Reboot/sign-out tests for effective behavior and independent administrator recovery.
6. Separate Assigned Access restore adapter with reboot-aware state verification.

Do not register this adapter or enable release execution until these tests and the Assigned Access restore path pass.

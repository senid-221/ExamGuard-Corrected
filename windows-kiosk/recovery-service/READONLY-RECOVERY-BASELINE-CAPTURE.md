# Read-only Windows recovery baseline capture candidate

This change adds an explicit, read-only capture path for the two approved recovery components.

- Assigned Access: reads the `MDM_AssignedAccess.Configuration` value through the WMI Bridge and HTML-decodes the captured XML. A missing CSP instance is a hard failure, not proof that Assigned Access is unconfigured.
- Keyboard Filter: reads the optional feature state and enumerates the `WEKF_PredefinedKey`, `WEKF_CustomKey`, and `WEKF_Scancode` instances. It records each rule's original `Enabled` value, including disabled rules.
- The output is checked by `RecoveryBaselineStateValidator` before it is returned.

## Safety boundary

This is an in-memory candidate only. It does not create a protected manifest, start a transaction, modify Windows policy, enable/disable a feature, or invoke the restore executor. It must not be wired to release commands yet.

The live PowerShell/WMI path still requires execution on representative Windows 10 and Windows 11 devices, including edition/feature availability checks. If either provider is unavailable, the capture fails closed and produces no candidate. The validator's existing 512-rule limit applies.

Microsoft references:
- Assigned Access CSP / WMI Bridge: https://learn.microsoft.com/en-us/windows/win32/dmwmibridgeprov/mdm-assignedaccess
- Keyboard Filter rule enumeration: https://learn.microsoft.com/en-us/windows/configuration/keyboard-filter/keyboardfilter-list-all-configured-key-combinations

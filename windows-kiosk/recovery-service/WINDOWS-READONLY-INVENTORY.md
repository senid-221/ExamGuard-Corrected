Status: diagnostic-only read-only inventory; not a recovery baseline and not connected to transaction creation.

It reads Windows product/edition/version/build from the registry, queries whether Get-AssignedAccess is available and whether it returns a configuration object, and queries the Client-KeyboardFilter optional feature state.

The PowerShell commands are queries only. No registry values, accounts, Windows features, Assigned Access settings, or Keyboard Filter rules are changed.

Fail-closed limitations: the exact Assigned Access configured/unconfigured state and original profile XML are not captured; a null query result is not proof of an unconfigured device. Keyboard Filter rules and original values are not captured. CompleteForRecovery is always false. This report must never be passed to ProtectedRecoveryTransactionStore.CreateAsync as a trusted baseline.

Next work requires separately tested read-only providers for the exact supported Windows APIs and validation against RecoveryBaselineStateValidator. This is not proof that kiosk lockdown, emergency release, or automatic restoration works.

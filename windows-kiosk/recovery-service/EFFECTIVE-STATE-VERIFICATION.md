# Effective Windows state verification acceptance plan

Status: **design and manual acceptance criteria only; no automatic effective-state verifier is enabled**.

## Why provider read-back is insufficient

The recovery service distinguishes two different claims:

- **Provider/configuration read-back**: the Assigned Access MDM Bridge or Keyboard Filter WMI provider reports the captured configuration.
- **Effective Windows behavior**: Windows has crossed the required reboot/sign-in boundary and the restored baseline is actually in force for the relevant user/session.

The first claim must never be promoted to the second without independent evidence.

## Microsoft-documented lifecycle constraints

### Assigned Access

Microsoft documents that an Assigned Access CSP configuration takes effect at the next login associated with the profile. Removing the configuration also requires a reboot before the change is applied. The Assigned Access CSP Status node reports kiosk runtime health (for example, whether the kiosk account/app is running); it is not a general proof that an unconfigured normal desktop baseline has been restored.

References:
- [Assigned Access CSP: Configuration and Status](https://learn.microsoft.com/en-us/windows/client-management/mdm/assignedaccess-csp)
- [Quickstart: Configure a restricted user experience](https://learn.microsoft.com/en-us/windows/configuration/assigned-access/quickstart-restricted-user-experience)
- [Assigned Access recommendations and troubleshooting](https://learn.microsoft.com/en-us/windows/configuration/assigned-access/recommendations)

### Keyboard Filter

Microsoft documents that enabling/disabling the Keyboard Filter optional feature requires a restart. Some configuration changes take effect immediately, while settings such as administrator filtering take effect only after sign-out/sign-in; breakout-key changes require restart. A successful WMI provider read-back alone therefore does not prove the expected input behavior is active in the relevant session.

References:
- [Keyboard Filter feature and lifecycle](https://learn.microsoft.com/en-us/windows-hardware/customize/enterprise/keyboardfilter)
- [Keyboard Filter for Windows](https://learn.microsoft.com/en-us/windows/configuration/keyboard-filter)

## Required verification evidence

The service must remain fail-closed unless each adapter can supply evidence that is:
1. Bound to the active transaction, captured baseline, device, and expected user/session.
2. Collected after the documented reboot/sign-in boundary.
3. Read-only and independently obtained from provider configuration read-back.
4. Specific enough to distinguish effective behavior from merely configured state.
5. Available on the exact Windows edition/build under test.
6. Safe to collect without disabling administrator access, suppressing recovery keys, or leaving the device locked.

A missing provider, unsupported edition, ambiguous runtime status, missing user-session evidence, or failed query must return `RecoveryRequired`.

## Manual acceptance matrix before any production claim

For every supported Windows edition/build, use a disposable VM first and then a school-owned pilot device:

| Area | Required observation | Pass condition |
|---|---|---|
| Assigned Access configured baseline | Reboot and sign in with the exact assigned standard account | The intended restricted profile is active, and evidence is tied to that account/session |
| Assigned Access unconfigured baseline | Reboot and sign in with a normal authorized account | Normal Windows desktop/session is available; no assigned profile is enforced for that account |
| Keyboard Filter feature state | Confirm feature state across reboot | Feature state matches the captured baseline |
| Keyboard Filter rules | Inspect WMI rule inventory and validate approved benign input behavior in the intended account | Rules and observed behavior match; administrator recovery remains available |
| Recovery safety | Exercise a failed/partial verification and technician recovery | Service stays `RecoveryRequired`; independent administrator access remains usable |
| Reboot boundary | Compare boot time and sign-in/session identity | Verification occurs only after the required later boot and correct sign-in |

Do not test by intentionally blocking Ctrl+Alt+Del, disabling all recovery keys, or removing administrator access. Any behavior test must use a documented, harmless test key/rule in a disposable environment and be reversed before the next test.

## Current implementation boundary

- `VerifyBaselineAsync` is provider/configuration read-back only.
- `VerifyEffectiveStateAsync` defaults to `false`.
- Neither concrete Windows adapter currently supplies proven effective-behavior evidence.
- The post-reboot verifier therefore returns `RecoveryRequired` for real adapters.
- Signed `ReleaseExam` and `EmergencyRelease` commands remain `ReleaseExecutionNotEnabled`.
- No automatic release, policy mutation, or `Restored` terminal transition may be enabled until the evidence contract is implemented and validated on representative Windows 10/11 editions/builds.

This plan is not a claim that Windows live testing has passed.

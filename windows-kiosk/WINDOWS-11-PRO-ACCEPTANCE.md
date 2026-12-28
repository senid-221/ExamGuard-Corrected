# Windows 11 Pro kiosk compatibility and acceptance

## Supported deployment profile

For standard Windows 11 Pro, ExamGuard must use the **Edge-process kiosk profile** unless the school upgrades to a Windows edition that supports the required system-wide controls.

- Assigned Access is supported on Windows 11 Pro, but the current ExamGuard installer does not configure an Assigned Access profile.
- Keyboard Filter is not supported as a standard Windows 11 Pro feature.
- The current ExamGuard agent launches a dedicated Edge process in kiosk fullscreen for the exam and closes that process on release.
- This does not provide full operating-system lockdown. Windows shortcuts and other applications outside the managed Edge process may remain reachable.

Do not silently treat Pro as Enterprise/Education, and do not claim full lockdown based only on Edge fullscreen.

## Session lifecycle requirements

1. No kiosk process is started before an authorized exam lease is received.
2. The signed lease deadline is enforced using a monotonic local clock.
3. A local scheduled-task watchdog is registered as an independent release path.
4. On release, ExamGuard closes only the Edge process/profile it owns; it must not terminate unrelated browser processes.
5. The student returns to the ordinary Windows desktop. The kiosk must not persist after the exam.
6. Platform Admin emergency release remains separately authorized and auditable.
7. If Windows state cannot be independently verified, the protected Recovery Service remains fail-closed and must not claim that policy restoration completed.

## Windows 11 Pro acceptance matrix

| Test | Expected result | Evidence |
|---|---|---|
| Edition preflight | Pro classified as Edge-process kiosk; Keyboard Filter unsupported | JSON preflight report |
| Idle device | No ExamGuard kiosk Edge process | Process inventory |
| Authorized exam start | Only ExamGuard-owned Edge process enters kiosk fullscreen | Session ID, PID, process command line |
| Timer expiry | Owned Edge process exits automatically | Release reason and process exit |
| Normal desktop | Student can use ordinary desktop after Edge exits | Manual observation and sign-in |
| Unrelated Edge | Not terminated by ExamGuard release | Process inventory before/after |
| Network interruption | Local signed lease deadline still causes local release | Agent log and watchdog task |
| Agent interruption | No false release acknowledgement; recovery remains pending | Agent/recovery logs |
| Platform Admin emergency release | Authorized release request is audited; completion only after device acknowledgement | Admin audit + device acknowledgement |
| Administrator recovery | Separate local administrator remains usable throughout | Manual sign-in test |
| Reboot during exam | No false restored state; interrupted session is reconciled safely | Recovery journal + boot identity |

## Production gate

Production approval remains **false** until the acceptance matrix passes on the exact Windows 11 Pro build and the school confirms that Edge-process kiosk limitations meet its exam-security requirements.

If full OS-level shortcut suppression is mandatory, use a Windows edition that officially supports Keyboard Filter (Education, Enterprise, or IoT Enterprise) and complete separate activation, reversal, reboot, and administrator-recovery testing. Do not apply experimental registry or CSP workarounds on school production devices.

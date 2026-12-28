# ExamGuard Windows Kiosk Preflight

This is the read-only compatibility check for the ExamGuard Windows kiosk package.

## Protected Recovery Service preparation

A separate pilot installer is available at [Install-ExamGuard-RecoveryService.ps1](Install-ExamGuard-RecoveryService.ps1), with prerequisites and commands in [recovery-service/INSTALLATION.md](recovery-service/INSTALLATION.md). This installs the LocalSystem baseline-capture service only. It does not complete the API-to-Agent signed prepare/acknowledgement handshake, and it does not enable Windows lockdown. Keep the student exam-start API gate closed until that handshake is implemented and verified.

## What it checks
- Windows version, build, architecture, and edition ID
- Whether Microsoft Edge is installed and its version
- Whether the local PowerShell session exposes the Assigned Access cmdlet
- Whether Windows reports camera devices
- Whether the script is running with administrator rights
- Whether the Windows edition supports Assigned Access and Keyboard Filter

## Current installer boundary
The current installer creates a dedicated standard student account workflow and starts a separate ExamGuard-managed Microsoft Edge process. It does **not** configure Windows Assigned Access or Keyboard Filter.

On Windows 11 Pro, this means **Edge-process kiosk mode only**, not full operating-system lockdown. The browser is launched in kiosk fullscreen for the exam session and closed on release. Windows shortcuts and access outside that browser are not comprehensively blocked.

Windows 11 Pro supports Assigned Access, but the current installer does not configure it. Keyboard Filter is not a supported feature on standard Windows 11 Pro. Do not infer feature availability from a provider/CSP query or from the presence of a similarly named setting.

## What this preflight does not do
- It does not enable Assigned Access or Edge kiosk mode.
- It does not create or modify Windows accounts.
- It does not block keyboard shortcuts, app switching, minimize, maximize, or close.
- It does not enroll the device or contact the ExamGuard server.
- It does not upload the generated report.

## Run
Open PowerShell on the school-owned Windows PC and run:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\ExamGuard-Kiosk-Preflight.ps1
```

The JSON report is saved to the current user's Desktop as `ExamGuard-Kiosk-Preflight.json`.
To choose another report path:

```powershell
.\ExamGuard-Kiosk-Preflight.ps1 -OutputPath C:\ExamGuard\preflight.json
```

## Windows 11 Pro pilot acceptance
1. Use a disposable Windows 11 Pro VM or non-production test PC; keep a separate local administrator account.
2. Run preflight and confirm `deploymentProfile=WindowsPro_ExamGuardEdgeProcessKiosk`, `keyboardFilterEditionSupported=false`, and `productionApproved=false`.
3. Install the agent only after verifying the student account is a standard user.
4. Start a short test exam. Confirm only the managed Edge process enters kiosk fullscreen.
5. End the exam by timer expiry and verify the Edge process closes and the student can access the ordinary Windows desktop.
6. Repeat with network loss and service/agent interruption. Confirm the local lease watchdog behavior and preserve admin recovery.
7. Test Platform Admin emergency release and verify it does not report success until the agent acknowledges release.
8. Record that Windows shortcuts outside Edge are not fully blocked on Pro. If full OS-level shortcut filtering is mandatory, use a supported Windows Education/Enterprise/IoT Enterprise edition and separately validate the Keyboard Filter workflow.

## Safety
Keep a separate administrator account and test the kiosk exit/recovery process before enabling any additional lockdown on a school device. The preflight is diagnostic only. It must not be used as evidence that a device is production-ready.

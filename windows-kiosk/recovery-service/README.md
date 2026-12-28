# ExamGuard Windows Kiosk Recovery Service

## Implemented recovery pipeline

- Runs as a Windows Service and enforces LocalSystem identity at startup and before restore adapters execute.
- Uses a protected transaction manifest and hash-chained journal, strict signed-command verification, replay protection, and the `ExamGuard.Recovery.v1` named pipe.
- The command dispatcher supports read-only status. Signed release requests currently return `VerifiedNotExecuted` with `ReleaseExecutionNotEnabled`; the dispatcher is not wired to the restore executor.
- Captures and validates read-only Assigned Access and Keyboard Filter baseline candidates before lockdown can be considered.
- Signs successful baseline-capture acknowledgements with a per-device RSA-PSS key whose private PEM is ACL-restricted to LocalSystem and local Administrators; the student-facing broker only relays the signature.
- Concrete Assigned Access and Keyboard Filter restore adapters are registered. They are guarded by LocalSystem checks and bounded PowerShell execution. The restore executor is not yet invoked by the release dispatcher.
- A restoration may be marked complete only after the post-reboot verifier confirms both adapters match the captured baseline; journal completion checks the exact current journal tail.

## Critical deployment limitations

This is not yet a production-ready, signed Windows kiosk installer or proof of effective Windows lockdown. A pilot Recovery Service installation script and instructions now exist in [INSTALLATION.md](INSTALLATION.md). They install the published service, provision a device-bound public key, and configure the service identity, but they are not a signed MSI/MSIX and have not been acceptance-tested on Windows hardware. The student-session Edge agent remains a user-context process and is not a replacement for a protected shell or a system-wide kiosk policy.

The signed PrepareSession verifier, student-SID named-pipe broker, machine-signed baseline acknowledgement, dispatcher baseline-capture path, release executor contracts, and adapters have automated tests. CI cannot prove the real Windows CSP/WMI provider behavior, reboot behavior, or keyboard/input behavior on every school device. In particular, the Assigned Access clear/unconfigured operation and exact Keyboard Filter restore behavior must be validated on representative Windows 10/11 editions before use.

**Do not deploy system-wide lockdown to production PCs until the full recovery service is installed and signed, baseline capture succeeds, policy application and restore are tested on disposable Windows VMs, post-reboot effective state is verified, and independent administrator recovery is demonstrated.**

## Installation\n\nSee [INSTALLATION.md](INSTALLATION.md). The installation step is not the full API-to-Agent-to-broker handshake; the API start route must remain fail-closed until signed acknowledgement verification is implemented.\n\n## Build and test

On Windows with .NET 8 SDK:

```powershell
dotnet restore .\ExamGuard.RecoveryService.csproj
dotnet build .\ExamGuard.RecoveryService.csproj --configuration Release --no-restore
dotnet test ..\recovery-service.Tests\ExamGuard.RecoveryService.Tests.csproj --configuration Release
```

The GitHub Actions workflow parses the top-level kiosk PowerShell scripts for syntax. That is a syntax check only, not a live device test.

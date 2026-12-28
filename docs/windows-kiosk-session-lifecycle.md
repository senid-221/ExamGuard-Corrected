# Time-Bound ExamGuard Windows Kiosk Sessions

## Current implementation stage

The repository now contains a first interactive Windows Agent workflow in addition to the Platform Admin control plane:

- institution-scoped one-time enrollment tokens and device registration;
- local device proof from the loopback agent before a student attempt is bound to a PC;
- server-calculated attempt deadline and a per-device HMAC-signed lease;
- heartbeat start/release commands and audited emergency release;
- an interactive PowerShell agent that verifies the lease, switches its dedicated Edge profile into fullscreen kiosk mode, and closes only that managed profile at release;
- a local monotonic deadline plus a Task Scheduler release watchdog;
- clearing the dedicated Edge profile after release so the next student must sign in again.

This is a functional implementation stage for review, not yet a signed production Windows lockdown product.


The security boundary and required signed prepare/acknowledgement protocol are specified in [Protected Recovery Baseline Broker Design](protected-recovery-baseline-broker-design.md). This is a design specification, not an implemented broker or API handshake.

### Protected recovery baseline integration status

The API/Agent implementation now includes the prepare/acknowledgement sequence in the feature branch: a pending request is reserved, a signed PrepareSession envelope is relayed to the LocalSystem broker, and the API verifies the device-signed baseline acknowledgement before creating an active `kiosk_sessions` row. This flow is not production-ready until migration 042 and the server signing key/public key provisioning are completed and Windows acceptance tests pass. Baseline capture is read-only and does not apply Assigned Access or Keyboard Filter policies. Do not describe this as full Windows lockdown.

Before a future exam session may be treated as recovery-protected, the implementation must complete this ordered handshake:

1. The API authorizes the student attempt and verifies the enrolled device proof.
2. A privileged, authenticated local recovery broker receives a short-lived, device/session-bound prepare request. The kiosk user's ordinary process must not be granted SYSTEM or administrator pipe access merely to make this work.
3. The recovery service captures and validates the original Assigned Access and Keyboard Filter state, then durably creates a `Captured` transaction bound to the exact device and session IDs.
4. The broker returns a verifiable transaction acknowledgement to the API. If capture, validation, persistence, or acknowledgement fails, the exam must not enter a Windows-lockdown state; the failure must be audited and shown to the operator.
5. Only after a separately reviewed and tested policy-application path exists may the transaction advance from `Captured` to `LockdownApplying` / `Locked`. Current production restore execution and reboot remain disabled pending Windows 10/11 acceptance.

The current registration of `RecoveryBaselineTransactionFactory` in dependency injection makes the factory available to the service; it does **not** implement this handshake or capture a baseline automatically. This limitation is intentional and fail-closed.

## Session lifecycle

1. **Idle / ordinary desktop** — a dedicated non-administrator \`ExamGuardStudent\` account runs the agent. The student opens the ExamGuard desktop shortcut; the browser uses a dedicated profile.
2. **Identity approval** — after teacher approval, the browser calls the loopback agent. The agent returns the device ID and a fresh HMAC challenge proof. The API checks that proof against the enrolled device credential and verifies that the device belongs to the student's institution.
3. **Arm session** — the API verifies the attempt and approved identity, calculates \`started_at + duration_minutes\`, creates a device-bound kiosk session, and signs a lease using the per-device credential hash.
4. **Kiosk active** — the agent receives the lease over authenticated heartbeat, verifies the signature and device ID, closes its normal Edge process, and starts the same profile at the exact exam route using Edge fullscreen kiosk mode. The browser verifies the active local session before unlocking questions.
5. **Deadline / submit** — the server remains authoritative. The student workspace auto-submits at the deadline; heartbeat also finalizes an expired attempt. A normal time expiry does not block the student's account; the one-hour block is reserved for the configured second suspicious-behavior event. The agent uses a monotonic Stopwatch so a network outage cannot extend the local kiosk window.
6. **Release** — server release, normal submission, expiry, or Platform Admin emergency release closes only the managed Edge profile. The profile is cleared, the local desktop is exposed, and the agent acknowledges release. A one-time Task Scheduler task is also registered as a secondary local deadline watchdog.
7. **Emergency release** — Platform Admin requests an audited release. The command is delivered on the next authenticated heartbeat. If the reason is emergency release, the server voids the in-progress attempt and records an audit event.

## Database and deployment

Apply migrations in order:
- \`database/migrations/021_windows_kiosk_control_plane.sql\`
- \`database/migrations/022_kiosk_tenant_sessions_and_leases.sql\`

Deploy the matching API and web build. Platform Admin must choose an active institution when creating an enrollment token.

## Windows installation

Prerequisites:
- Windows Pro, Education, or Enterprise; Windows Home is rejected by the installer.
- Microsoft Edge installed.
- Enabled local \`ExamGuardStudent\` account that is not an administrator.
- A separate administrator recovery account.
- Administrator PowerShell for the installer.

Keep \`ExamGuard-Kiosk-Agent.ps1\` and \`Install-ExamGuard-Kiosk.ps1\` together. Run:

\`\`\`powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\\Install-ExamGuard-Kiosk.ps1 -ApiBaseUrl "https://YOUR-EXAMGUARD-DOMAIN" -WebOrigin "https://YOUR-EXAMGUARD-DOMAIN" -EnrollmentToken "ONE-TIME-TOKEN" -KioskUserName "ExamGuardStudent"
\`\`\`

The installer protects the device credential with Windows DPAPI LocalMachine, restricts the ProgramData ACL to SYSTEM, Administrators, and the dedicated kiosk account, reserves the loopback status URL, and registers an interactive logon task. On the next sign-in as \`ExamGuardStudent\`, open the ExamGuard desktop shortcut and log in.

## Important boundaries still outstanding

- The PowerShell scripts are **not code-signed** and are not packaged as a signed MSI/MSIX. Do not roll them out to all school devices yet.
- This stage manages a dedicated Edge process/profile. It does **not** configure Windows Assigned Access, Shell Launcher, or Keyboard Filter. It cannot guarantee blocking Alt+Tab, Ctrl+Alt+Del, Windows shell access, power controls, or another local administrator.
- The Task Scheduler watchdog is secondary. The monotonic timer in the running agent is the primary offline release. If both the agent and Task Scheduler are disabled, or the PC is forcibly powered off, software cannot promise an exact-time release.
- Browser access to loopback may require local-network permission depending on Edge policy; test the actual managed browser.
- Server auto-submit occurs on the normal submit request or the next authenticated heartbeat after an offline expiry. The local deadline releases the kiosk; it does not itself grade or submit answers.
- Confirm Windows 10/11 builds, Edge kiosk behavior, dedicated account permissions, recovery, emergency release, reboot, clock changes, offline deadline, and repeated exam sessions on disposable test machines before production.

## Recovery

The agent does not replace the Windows shell or change the sign-in account. A technician with a separate administrator account can stop the scheduled task and recover the PC. Never make \`ExamGuardStudent\` an administrator.

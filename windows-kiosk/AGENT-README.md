# ExamGuard Windows Kiosk Agent — session lease stage

## What this stage implements

- Platform Admin issues a one-time enrollment token scoped to one active institution.
- The Windows installer registers the agent to run in the dedicated, standard \`ExamGuardStudent\` interactive account.
- The agent enrolls the device and stores its device credential using Windows DPAPI LocalMachine protection; the ProgramData folder ACL is limited to SYSTEM, local Administrators, and the kiosk account.
- The agent exposes a loopback-only status endpoint on \`127.0.0.1:17831\`. The student browser obtains a fresh HMAC proof from this endpoint; the API verifies that proof against the enrolled device credential before binding an attempt.
- The agent exposes a same-origin `POST /prepare-session` relay on the loopback listener. It accepts a bounded signed envelope (maximum 16 KiB), forwards the original UTF-8 bytes to the dedicated `ExamGuard.PrepareSession.v1` named pipe, and returns the broker response. The pipe restricts the caller to the configured `ExamGuardStudent` SID; the agent does not hold the Recovery Service private acknowledgement key.
- After the Recovery Service installer creates the device acknowledgement key pair, the agent reads only the public PEM file and registers it with the API using the enrolled device bearer credential. Registration is idempotent for the same key; a different key requires administrator re-enrollment.
- The API signing module now includes a matching RSA-PSS/SHA-256 verifier for the LocalSystem `BaselineCaptured` acknowledgement, with strict field, UUID, SHA-256, journal-sequence, signature-encoding, and public-key checks. This is a tested cryptographic contract only: it is not yet connected to the student exam-start API or device public-key registration.
- After identity approval, the student workspace asks the API to bind the attempt to that institution's online device.
- The API calculates the authoritative deadline from \`exam_attempts.started_at + examinations.duration_minutes\`, signs the lease with the server RSA-PSS key, and sends a key-ID-bound envelope to the agent on heartbeat.
- The agent verifies the RSA-PSS lease using only the matching trusted public PEM under \`%ProgramData%\\ExamGuard\\Keys\` before launching the managed Edge profile in fullscreen kiosk mode at the exact exam route. The student account can read this public-key directory but cannot access the server private key. Before launch, it also sends the lease to the LocalSystem-only recovery service over the restricted \`ExamGuard.SessionLease.v1\` pipe; the service checks the active schema-v2 baseline, device, session, and attempt binding and returns verified claims. If that check fails or the service is unavailable, the Agent does not start a new exam Edge session.
- The agent uses a .NET monotonic Stopwatch for the local lease and also registers a one-time Task Scheduler release watchdog. At expiry or a server release command it closes only Edge processes using its dedicated profile, clears that profile so the next student must sign in again, and acknowledges release.
- Server heartbeat finalizes an expired in-progress attempt as \`auto_submitted\` and queues kiosk release. Normal time expiry does **not** apply the one-hour account block; that block is reserved for the second integrity violation. A network outage does not prevent the local timer/watchdog from closing the managed Edge kiosk.

## Install on a school-owned Windows PC

Prerequisites:
- Windows Pro, Education, or Enterprise (Home is rejected by this bootstrap). This is only the Edge-agent prerequisite; full Keyboard Filter support requires Education or Enterprise editions, and exact feature availability must be checked per build.
- Microsoft Edge installed.
- A dedicated local \`ExamGuardStudent\` account that is enabled and is **not** a member of Administrators.
- The current signed-in technician has Administrator rights.
- The API and web app have been deployed with the matching kiosk changes and database migrations 021 and 022 have been applied.

1. In Platform Admin → Kiosk Command Center, choose the institution and create a one-time enrollment token.
2. Copy the token immediately. It is shown once and expires after 20 minutes.
3. Download the self-contained \`Install-ExamGuard-Kiosk.ps1\` from Platform Admin → Kiosk Command Center. The dashboard download embeds the matching agent, so no second file is needed. (When running directly from source files in the repository, keep the installer and agent together.)
4. Open PowerShell **as Administrator** in the download folder and run (replace the token; do not share screenshots containing it):

\`\`\`powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\\Install-ExamGuard-Kiosk.ps1 -ApiBaseUrl "https://YOUR-EXAMGUARD-DOMAIN" -WebOrigin "https://YOUR-EXAMGUARD-DOMAIN" -EnrollmentToken "ONE-TIME-TOKEN" -KioskUserName "ExamGuardStudent"
\`\`\`

5. Sign in to Windows as \`ExamGuardStudent\`. The scheduled task starts the agent in that interactive desktop. Use the \`ExamGuard\` desktop shortcut to open the student workspace and sign in.
6. When a teacher approves the student's identity, the browser proves the local device identity and requests a server-signed kiosk lease. The agent switches the managed Edge profile into fullscreen kiosk mode for the exam.
7. At server finalization, the local lease deadline, or a Platform Admin emergency release received by the online agent, the agent closes the managed Edge process and clears the student browser profile. The PC returns to the normal desktop; the next student signs in again. This is Edge-agent release only, not system-wide Windows policy restoration.

## Windows lockdown compatibility decision

The installer must not apply one generic policy to every Windows edition. The final policy engine must detect the exact SKU/build and choose only features supported by that device:

| Windows SKU | Assigned Access | Keyboard Filter | ExamGuard decision |
| --- | --- | --- | --- |
| Windows 11 Pro | Supported | Not supported | Assigned Access / Edge kiosk only; no system-wide shortcut filter |
| Windows 11 Pro Education | Supported | Not supported | Assigned Access only; do not classify as Keyboard Filter capable |
| Windows 11 Education / Enterprise / IoT Enterprise | Supported | Supported | Candidate for full lockdown after exact build, policy and recovery tests |
| Windows 10 Pro / Pro Education | Supported | Not supported | 22H2 is out of support; require applicable ESU evidence or reject |
| Windows 10 Education / Enterprise / IoT Enterprise | Supported | Supported | Require exact supported LTSC lifecycle or applicable ESU evidence before pilot |

Important platform constraints:
- Microsoft documents that Assigned Access alone does not block Alt+Tab, Alt+F4, or Ctrl+Alt+Delete. Keyboard Filter is the supported Windows feature for suppressing key combinations, and is limited to Education, Enterprise, and IoT Enterprise editions (including supported LTSC variants; Pro Education is not on Microsoft's supported-edition list).
- Shell Launcher is not a shortcut-filter substitute; Microsoft notes it does not itself prevent access to other desktop applications and system components. Its supported editions are narrower than Assigned Access.
- Keyboard Filter policy can affect other standard accounts on the PC. The implementation must scope and test policy effects carefully and retain a separate administrator recovery account.
- Windows 10 version 22H2 reached end of servicing on 14 October 2025. Windows 10 22H2 standard servicing ended on 14 October 2025. Any Windows 10 22H2 machine must show applicable ESU enrollment; LTSC machines must be checked against their exact product lifecycle.
- The exam-only lifecycle needs a tested transition design. Assigned Access configuration changes may take effect at the next sign-in; therefore the implementation must prove how it enters and exits exam mode without leaving the PC restricted after the exam. Do not simulate this with undocumented registry edits or claim instant policy reversal without device testing.

References:
- [Assigned Access editions and behavior](https://learn.microsoft.com/en-us/windows/configuration/assigned-access/configure-single-app-kiosk)
- [Assigned Access shortcut limitations](https://learn.microsoft.com/en-us/windows/configuration/assigned-access/recommendations)
- [Keyboard Filter supported editions](https://learn.microsoft.com/en-us/windows/configuration/keyboard-filter)
- [Shell Launcher limitations](https://learn.microsoft.com/en-us/windows/configuration/shell-launcher/)
- [Windows 10 servicing status](https://learn.microsoft.com/en-us/windows/release-health/supported-versions-windows-client)

## Important security and deployment boundaries

- This is a **self-contained PowerShell bootstrap / interactive Edge process agent**, not a signed production MSI/MSIX or Windows service. The deployment build embeds the agent script into the downloadable installer. It must be code-signed and packaged before broad school rollout.
- It manages a dedicated Edge profile only. It does not yet apply Windows Assigned Access, Shell Launcher, or Keyboard Filter policy. Therefore it does not guarantee blocking Alt+Tab, Ctrl+Alt+Del, Windows shell access, power controls, or another local administrator. Do not describe it as full OS lockdown.
- The Task Scheduler watchdog is a secondary local release path; the running agent's monotonic timer is the primary offline deadline. The watchdog currently runs in the dedicated student's interactive logon context; it is not a protected SYSTEM service and must not be treated as tamper-proof. If both the agent and Windows Task Scheduler are disabled or the machine is forcibly powered off, software cannot guarantee an on-time release.
- The server is authoritative for attempt submission. The local agent can release the desktop at deadline while offline; server auto-submit is reconciled at the next authenticated heartbeat.
- The local status endpoint is loopback-only and accepts the configured web origin. Browser local-network permission/CORS behavior varies by browser policy and must be tested on the managed Edge version.
- The browser profile is cleared after release to remove the previous student's saved login. The student must sign in again for the next exam.
- Do not deploy to production devices until the CI build, database migrations, Windows script behavior, recovery path, and all target Windows editions have been tested.

## Policy transaction and recovery design

Before adding Windows Assigned Access or Keyboard Filter changes, follow [`KIOSK-RECOVERY-TRANSACTION.md`](./KIOSK-RECOVERY-TRANSACTION.md) and validate every manifest against [`kiosk-recovery-transaction.schema.json`](./kiosk-recovery-transaction.schema.json). These files define a reversible, journaled transaction and protected recovery requirements. The Recovery Service contains baseline capture, restore adapters, and post-reboot verification. The interactive agent now relays signed prepare envelopes to the protected service broker, but the API does not yet issue the envelope or verify the signed acknowledgement. Signed release commands are still `VerifiedNotExecuted`; no Windows policy is applied by the current Edge agent.

## Manual recovery

The agent does not change Windows shell policy or replace the normal Windows account. A school technician with a separate administrator account can sign in, stop the \`ExamGuard Windows Kiosk Agent\` scheduled task, and remove the managed Edge process. Never use the student kiosk account as the administrator recovery account.

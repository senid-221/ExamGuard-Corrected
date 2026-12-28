# ExamGuard end-to-end acceptance test

Run this against a staging institution and a non-production database before enabling real examinations. This is a manual acceptance plan; GitHub Actions does not execute the complete browser/camera/database/Windows flow.

## Environment

1. Apply every SQL migration in `database/migrations` in numerical order (currently through migration 022).
2. Configure the API with `DATABASE_URL`, `JWT_SECRET`, `IDENTITY_ENCRYPTION_KEY`, and `WEB_ORIGIN`.
3. Configure the web build with `VITE_API_URL`.
4. Serve the web application over HTTPS (or localhost for local development) and allow camera access.
5. Build both apps with `npm install && npm run build`.

## Student identity and exam flow

1. Sign in as an `it_teacher`.
2. Register a test student with a unique SDMS code, full name, a clear front-facing JPEG/PNG/WebP photo, and the school's authorization/consent confirmation.
3. Copy the generated temporary password and sign in as that student; change the password when prompted.
4. Publish a test examination for the same institution.
5. Start the examination. Confirm camera permission is requested and the browser performs the local SDMS-to-camera comparison.
6. Confirm the comparison category is treated as advisory only. The category is submitted by the student browser and is not a server-verified biometric result.
7. Before teacher approval, verify that the question list is hidden and direct API requests for questions, answer saves, and exam submission are denied.
8. Sign in as a teacher/IT Teacher in the same institution and open **Student identity review**.
9. Open **View SDMS photo**. Verify only authorized school staff can retrieve the student's encrypted reference photo, that the endpoint is tenant-scoped, and that the response is not cacheable.
10. Physically compare the student present at the exam desk with the SDMS photo. Do not approve or reject based only on the AI label. Add a teacher note and confirm identity.
11. Verify that the student's question list is released and the exam timer begins only after approval.
12. Save an answer, refresh the page, and confirm the answer persists. Submit the examination.
13. Repeat with uncertain/no-face/multiple-face results. Verify that the teacher can request a rescan or make a documented manual decision.

## Exam security and expiry

1. Trigger one teacher-confirmed suspicious incident and verify the student receives a warning but is not blocked.
2. Trigger a second teacher-confirmed incident and verify the attempt is ended and the account is blocked for one hour.
3. Trigger an AI signal that the teacher does not confirm. Verify it does not punish the student.
4. Let a normal examination timer expire. Verify answers are auto-submitted and the kiosk Edge session is released, but the student account is **not** blocked.
5. Verify that the server reconciles an offline expiry at the next authenticated heartbeat.

## Excel marks export

1. Sign in as a teacher, IT Teacher, or Institution Admin.
2. Open **Export student marks**, select the test examination, and download the workbook.
3. Open the `.xlsx` file in Excel or LibreOffice. Confirm there is one worksheet named **Student Marks**, with one row per student and SDMS code, name, exam, marks, total, percentage, status, and submission date.
4. Confirm students who have not started appear as `not_started`, and ungraded scores remain blank.

## Windows kiosk pilot and USB package

1. In Platform Admin → Kiosk Command Center, choose the institution and create a one-time enrollment token. Copy it immediately; it expires after 20 minutes and is shown once.
2. Download the self-contained PowerShell bootstrap, preflight script, and setup guide. Copy those files to a USB drive if the technician needs offline transport. Keep the enrollment token separate and do not include it in screenshots or shared USB folders.
3. On a disposable school-owned Windows test PC, run the read-only preflight first and inspect Windows edition/build, Edge, camera, and Keyboard Filter capability.
4. Confirm the dedicated `ExamGuardStudent` account exists, is enabled, and is not an administrator. Keep a separate, tested local administrator account.
5. Run the bootstrap from an elevated PowerShell session using the staging API URL, web origin, and one-time token. Sign in as the dedicated student account and verify enrollment/heartbeat in the Platform Admin dashboard.
6. Start a test exam and verify the Edge agent launches only the managed Edge profile in fullscreen kiosk mode. At normal expiry or an authorized Platform Admin release, verify only that managed Edge profile closes and the next student must sign in again.
7. Attempt Alt+Tab, Alt+F4, Ctrl+Alt+Del, Windows key, app switching, sign-out, reboot, network loss, agent stop, and watchdog failure. Record the actual result for each Windows SKU/build. The current Edge agent does **not** provide full system-wide shortcut filtering or a tamper-proof Windows shell lockdown.
8. Do not test Assigned Access/Keyboard Filter policy activation on a production PC. The Recovery Service release dispatcher is not yet wired to execute restore commands; live Windows CSP/WMI restore behavior and emergency recovery remain release blockers.

## Tenant isolation, privacy, and fairness

- Use two test institutions. A teacher from one institution must not see another institution's students, reference photos, identity reviews, or marks.
- Verify that camera frames and face descriptors are not present in API requests, logs, or database rows; only the comparison category is sent.
- Test different lighting, camera quality, glasses, and face angles. Treat model results as advisory; never reject a student solely because of the automated score.
- Confirm the school has a lawful basis, student notice/consent process, retention/deletion policy, and a manual identity-verification alternative.

## Scope of automated verification

GitHub Actions validates dependency installation, TypeScript/Vite builds, API tests, .NET recovery-service tests, top-level PowerShell syntax, and kiosk download package assembly. A live browser/camera/database run still requires a configured staging database, deployed HTTPS web/API URLs, and test accounts. Windows edition behavior, actual kiosk containment, restore after reboot, and technician/admin recovery must be tested on disposable Windows 10/11 VMs and then representative school devices.

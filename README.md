# ExamGuard
Multi-school online examination platform starter.

## Stack
- Web: React + TypeScript + Vite
- API: Node.js + Express + TypeScript
- Database: PostgreSQL (`database/schema.sql`)
- Exam security: native browser-based fullscreen and focus monitoring, with server-enforced timing and attempt state

## Run locally
Requires Node.js 20+ and PostgreSQL.

```bash
npm install
npm run dev
```

Web: http://localhost:5173
API health: http://localhost:4000/api/health

## Important security boundary
ExamGuard's secure exam experience is a native web implementation. It does not integrate with or require Safe Exam Browser (SEB), Browser Exam Keys, or any third-party kiosk client.

A normal browser page can request fullscreen and observe browser visibility/focus events. It cannot reliably prevent a user from closing the browser, switching operating-system applications, using another device, or powering off the device. Do not describe browser fullscreen as a device-level kiosk lock. Schools that require enforced device kiosk restrictions must configure those restrictions through their managed operating system/device-management environment separately.

Browser focus events are signals, not proof of cheating. Events occurring together are grouped by a short client-side debounce; server-side incident limits and attempt state remain authoritative. Looking sideways or talking to another student cannot be reliably detected by browser JavaScript alone.

This starter is an implementation foundation, not a production security certification. Add automated tests, rate limiting, password reset/MFA, session revocation, provisioning, and a full authorization review before production.

## Authentication and tenant isolation (implementation branch)

The API includes email/password login, signed bearer access tokens, a `/api/auth/me` endpoint, role middleware, PostgreSQL connection pooling, and a tenant transaction helper.

Before running the API:
1. Copy `apps/api/.env.example` to `apps/api/.env` and set `DATABASE_URL`, `JWT_SECRET` (32+ random characters), `WEB_ORIGIN`, and `IDENTITY_ENCRYPTION_KEY` (64 hex characters from `openssl rand -hex 32`). Keep all backend secrets in the API environment only.\n2. Copy `apps/web/.env.example` to `apps/web/.env` and set `VITE_API_URL` to the API base URL (locally `http://localhost:4000`; in production, use the deployed API's HTTPS URL). Never put backend secrets in `VITE_*` variables.
3. Apply `database/schema.sql`, then use the canonical ordered migration bundle generated at `dist/database/migrations_all.sql` (42 migrations, canonical execution versions 001–042). Its source-of-truth order is `database/migrations/migration-order.json`. The historical SQL filenames are preserved for compatibility; duplicate prefixes such as 013, 015, 016, 017, and 021 are disambiguated by the manifest execution version. Migrations 041 and 042 are included in order: 041 registers the kiosk device acknowledgement public key; 042 creates the protected prepare-request reservation table, indexes, tenant RLS policy, and grants. The build copies the schema, manifest, all original SQL files, and the generated bundle into `dist/database` for Hostinger deployment. Do not apply the full bundle to an existing database that has already received any of these migrations.
4. Grant your database login role membership in `examguard_app`; use that role in `DATABASE_URL`. The migration's auth lookup function is owned by a dedicated BYPASSRLS role and exposes only a single email lookup to the app role.
5. Create institution and user records through a trusted provisioning process, storing passwords with bcrypt. There is deliberately no public self-registration endpoint yet.

Tenant-scoped data access must run inside `withTenant(institutionId, ...)`. Obtain the institution ID only from the verified token, never from client-supplied query/body values. Platform-wide administration requires a separately audited privileged workflow and is not exposed by this initial auth slice.

### Database migration deployment

- `database/migrations/migration-order.json` is the canonical immutable execution order. Do not infer execution order from the numeric filename prefix because the historical migration directory contains repeated prefixes and gaps.
- `scripts/build-migrations.mjs` validates that the manifest contains every SQL migration exactly once, assigns contiguous execution versions, and generates `dist/database/migrations_all.sql`.
- `npm run build` copies `database/schema.sql`, the manifest, every source migration, and the generated SQL bundle into `dist/database`.
- Apply the generated full bundle only to a new database after `schema.sql`. Existing databases must be upgraded using their recorded migration history; do not rerun the full bundle or manually reapply 041/042 if they are already applied.
- Migration 041 adds immutable per-device acknowledgement public-key metadata and its validation constraints. Migration 042 adds the durable short-lived kiosk prepare handshake table, unique pending reservations, expiry index, institution RLS policy, and least-privilege grants.

## Student account workflow
- IT Teachers with the `it_teacher` role can create student accounts through `POST /api/students` using `sdmsCode` and `fullName`.
- SDMS codes are unique within each institution; students can use the SDMS code as their login identifier.
- A memorable temporary password is generated once and returned only in the creation response. Store it securely and hand it directly to the student.
- Students must change the temporary password before accessing protected endpoints using `POST /api/auth/change-password`.
- Apply `database/migrations/003_student_accounts.sql` after migration 002, then apply `database/migrations/004_unambiguous_student_login.sql`. SDMS codes are unique per institution; if the same code exists in multiple institutions, login is deliberately rejected rather than risking access to the wrong student's account. Provision IT Teacher accounts through a trusted administrator process.

## Student identity photos and Face Matching (paused)
- Student photos are not required to create accounts or sit examinations. Existing encrypted photos are retained but are not read during exam sessions.
- AI Face Matching is disabled in the student exam flow. No SDMS reference-photo retrieval, face comparison, match-result submission, or teacher face-match approval is required.
- Keep existing photo records and encryption configuration intact so Face Matching can be re-enabled later if the school chooses.
- Camera access remains available for the separate AI exam-monitoring workflow. Camera-derived signals are approximate and are not proof of cheating.

## Exam timing and integrity controls
Apply `database/migrations/005_exam_timing_integrity_lockout.sql` after migrations 002–004, then apply migrations 006 and 007. Migration 006 removes legacy SEB database fields; migration 007 grants the student exam delivery API the minimum required table permissions.
- Exam duration is calculated from the server-recorded `exam_attempts.started_at` plus `examinations.duration_minutes`; the browser countdown is display-only.
- Student clients report `tab_hidden`, `window_blur`, and `fullscreen_exit` to `POST /api/exam-security/attempts/:attemptId/violations`. The first recorded incident warns; the second voids the attempt and locks the student account for 60 minutes.
- Near-simultaneous browser focus events are debounced client-side and checked again by the server (3-second incident grouping) to reduce accidental double counting. Client signals are not proof of misconduct and require a review/appeal process before high-stakes disciplinary decisions.
- `POST /api/exam-security/attempts/:attemptId/submit` submits an attempt. If the server deadline has passed, it records `auto_submitted` and applies the 60-minute lockout. Existing student bearer sessions are also denied while the lock is active.
- `apps/web/src/components/ExamGuardMonitor.tsx` provides a reusable timer, fullscreen entry, and browser-focus monitor for the exam-taking screen. Mount it with the server-issued attempt ID, start time, duration, and access token.
- Students can view currently published exams, start or resume an attempt, load questions without answer keys, and save answers through the student workspace. Apply migration 007 to grant the minimum database privileges for these endpoints.


## Local camera and SDMS face matching
- The student browser retrieves only that authenticated student's encrypted SDMS reference photo through `GET /api/identity/my-reference-photo`; the API decrypts it in memory and returns it with no-store cache headers.
- The browser uses `@vladmandic/face-api` to compare the reference photo and live camera frame locally. Camera frames and face descriptors are not sent to the API or stored. The browser downloads model/runtime assets from jsDelivr; those assets are not camera footage.
- A result category (`possible_match`, `uncertain`, `possible_mismatch`, `no_face`, `multiple_faces`, or `model_error`) is sent to the API. The API stores no face image or descriptor.
- In this initial safety-first workflow, every result is placed in the teacher review queue. Exam questions remain locked until a teacher or institution admin confirms the identity. Teachers can approve, reject, or request a rescan.
- Similarity bands in the browser are provisional engineering thresholds, not validated biometric thresholds. Lighting, camera quality, pose, age, disability, and model demographic performance can affect results. Never use the automated score alone to deny exam access or impose discipline; provide manual verification and an appeal path.
- This is not liveness/anti-spoofing. A photo or replay attack may still be possible. Schools must inform students, establish a lawful basis and retention policy, restrict teacher access, and test the workflow with diverse volunteers before any high-stakes use.
- Apply migration `009_identity_match_teacher_review.sql` after migration 008. Configure `IDENTITY_ENCRYPTION_KEY` in the API environment.


## Teacher marks export
- Teacher, IT Teacher, and Institution Admin dashboards include an Excel export panel.
- The export creates a single `Student Marks` worksheet with SDMS code, student name, examination, marks, total marks, percentage, attempt status, and submission time.
- Students without an attempt are included as `not_started`; ungraded or unavailable marks remain blank rather than being fabricated.
- Export access is institution-scoped and requires an authenticated educator role. The database query remains protected by tenant RLS.
- Apply migration `010_teacher_marks_export_grants.sql` after migration 009. The API uses the `exceljs` package to generate the `.xlsx` workbook.


### Teacher AI marking and exam integrity

- Apply migrations 011 and 012 after migration 010.
- Configure `AI_ENABLED=true`, `AI_AUTO_MARKING_ENABLED=true`, `AI_PROCTORING_ENABLED=true`, `GEMINI_API_KEY`, and `GEMINI_MODEL` in the API service environment only. Keep the Gemini key server-side; teacher exam creation, AI marking, central textbook classification, lesson-plan, quiz, and research workflows use the configured Gemini model.
- AI marking creates a suggested score. A teacher must review and approve it before the attempt is marked as graded. The first generated review is reused on subsequent requests for the same attempt, preventing accidental repeat API charges. Multiple-choice and true/false questions are scored locally without an AI call. Output tokens are capped to reduce cost.
- The browser performs face/eye landmark checks locally and sends only event metadata and confidence values to the API. Video frames are not uploaded or stored. Camera signals are approximate and must not be treated as proof of cheating or trigger automatic punishment.

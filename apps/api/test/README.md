# Tenant isolation integration test

This test exercises the real PostgreSQL connection and RLS policies. It is opt-in so normal builds do not require production database credentials.

## Required environment

Use a dedicated test database (recommended) or a controlled database connection using the same non-`BYPASSRLS` runtime role as the API. Do not use an owner, migration, or superuser connection.

Set:

- `DATABASE_URL`: connection string for the runtime database role.
- `TENANT_ISOLATION_TEST_INSTITUTION_A`: UUID of a test institution that has at least one `exam_attempts` row.
- `TENANT_ISOLATION_TEST_INSTITUTION_B`: UUID of a different test institution that has at least one `exam_attempts` row.

The test performs read-only queries. It does not insert, update, or delete application data.

## Run

From the repository root:

```bash
TENANT_ISOLATION_TEST_INSTITUTION_A=<uuid-a> \
TENANT_ISOLATION_TEST_INSTITUTION_B=<uuid-b> \
DATABASE_URL='<runtime-role-connection-string>' \
npm run test:tenant-isolation -w @examguard/api
```

PowerShell:

```powershell
$env:TENANT_ISOLATION_TEST_INSTITUTION_A = '<uuid-a>'
$env:TENANT_ISOLATION_TEST_INSTITUTION_B = '<uuid-b>'
$env:DATABASE_URL = '<runtime-role-connection-string>'
npm run test:tenant-isolation -w @examguard/api
```

The test fails if the connection role has `BYPASSRLS`, if transaction-local tenant context does not match the requested institution, if any inspected table exposes a row belonging to another institution, or if either fixture institution has no exam attempts (which would make the cross-tenant check inconclusive).

Tables covered: `exam_attempts`, `examinations`, `institution_classes`, `questions`, `student_identity_photos`, `users`, `exam_attempt_presence`, `exam_camera_reconnect_requests`, `exam_teacher_actions`, `attempt_answers`, and `exam_questions`.

The second test verifies that a missing tenant context returns no exam attempts.

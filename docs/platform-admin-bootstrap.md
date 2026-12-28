# Provision the first ExamGuard Platform Admin from Hostinger Environment Variables

The first global Platform Admin is created automatically by the API at startup. There is deliberately no public API for creating a `platform_admin` account.

## 1. Prepare the database

1. Apply all database migrations in numeric order, including `014_platform_admin_env_bootstrap.sql`.
2. The migration creates narrowly scoped SECURITY DEFINER functions for the initial account bootstrap and password change.
3. Ensure the dedicated `examguard_platform_runtime` login exists and is a member of `examguard_platform_app` (instructions below).

## 2. Configure Hostinger Environment Variables

In Hostinger, open the ExamGuard Node.js application and add these server-side variables:

| Variable | Value |
|---|---|
| `PLATFORM_ADMIN_EMAIL` | The Platform Admin login email |
| `PLATFORM_ADMIN_NAME` | The administrator's full name |
| `PLATFORM_ADMIN_PASSWORD` | A unique random password of at least 14 characters |
| `PLATFORM_DATABASE_URL` | Connection string for the dedicated `examguard_platform_runtime` database login |

Keep the existing `DATABASE_URL` connected to the ordinary `examguard_app` runtime login. Keep `JWT_SECRET` configured with at least 32 characters.

Do not put these values in GitHub, source code, screenshots, or chat. Do not use the database password as the Platform Admin password.

## 3. Start the application

Save the environment variables and restart/redeploy the Hostinger application. On startup, ExamGuard hashes the password with bcrypt and calls the restricted database bootstrap function. The account is created only if no Platform Admin exists yet. If one already exists, startup does not reset or overwrite its password.

The first account is marked to change its password. Sign in at `/admin` with the email and password from the environment variables, then set a new password. The password change is saved in the database; changing the environment variable later will not reset it.

If either `PLATFORM_ADMIN_EMAIL` or `PLATFORM_ADMIN_PASSWORD` is configured, both must be set and `PLATFORM_DATABASE_URL` must be available. If neither is set, bootstrap is skipped. The application will fail startup on incomplete or invalid bootstrap configuration rather than silently creating an insecure account.

## 4. Create the dedicated platform database login

Run this once in the Neon SQL editor, choosing a strong database password locally:

```sql
CREATE ROLE examguard_platform_runtime LOGIN PASSWORD 'REPLACE-WITH-A-STRONG-DATABASE-PASSWORD';
GRANT examguard_platform_app TO examguard_platform_runtime;
```

Set `PLATFORM_DATABASE_URL` to the connection string for this login. The platform runtime receives execute-only access to approved platform functions; it does not receive direct cross-tenant table access or `BYPASSRLS`.

Never share either database connection string.

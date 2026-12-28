import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pool, withTenant } from '../src/db.js';

const institutionA = process.env.TENANT_ISOLATION_TEST_INSTITUTION_A ?? '';
const institutionB = process.env.TENANT_ISOLATION_TEST_INSTITUTION_B ?? '';
const configured = Boolean(process.env.DATABASE_URL && institutionA && institutionB);

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

test('tenant isolation regression: two real institutions remain isolated', {
  skip: !configured
    ? 'Set DATABASE_URL and TENANT_ISOLATION_TEST_INSTITUTION_A/B to run this database integration test.'
    : false
}, async () => {
  assert.match(institutionA, uuidPattern, 'Institution A must be a UUID');
  assert.match(institutionB, uuidPattern, 'Institution B must be a UUID');
  assert.notEqual(institutionA, institutionB, 'The two test institutions must be different');

  const visibleInstitutionIds = async (institutionId: string) => withTenant(institutionId, async (client) => {
    const roleResult = await client.query(`
      SELECT current_user AS role_name, r.rolbypassrls
      FROM pg_roles r
      WHERE r.rolname = current_user
    `);
    assert.equal(roleResult.rows[0]?.rolbypassrls, false,
      'The integration connection must use a role that does not BYPASSRLS');

    const context = await client.query(`
      SELECT current_setting('app.institution_id', true) AS raw_context,
             app_current_institution_id()::text AS function_context
    `);
    assert.equal(context.rows[0]?.raw_context, institutionId,
      'The transaction-local tenant setting must match the authenticated institution');
    assert.equal(context.rows[0]?.function_context, institutionId,
      'app_current_institution_id() must return the same tenant');

    const checks: Array<{ table: string; sql: string }> = [
      { table: 'exam_attempts', sql: 'SELECT DISTINCT institution_id::text AS institution_id FROM exam_attempts' },
      { table: 'examinations', sql: 'SELECT DISTINCT institution_id::text AS institution_id FROM examinations' },
      { table: 'institution_classes', sql: 'SELECT DISTINCT institution_id::text AS institution_id FROM institution_classes' },
      { table: 'questions', sql: 'SELECT DISTINCT institution_id::text AS institution_id FROM questions' },
      { table: 'student_identity_photos', sql: 'SELECT DISTINCT institution_id::text AS institution_id FROM student_identity_photos' },
      { table: 'users', sql: 'SELECT DISTINCT institution_id::text AS institution_id FROM users' },
      { table: 'exam_attempt_presence', sql: 'SELECT DISTINCT institution_id::text AS institution_id FROM exam_attempt_presence' },
      { table: 'exam_camera_reconnect_requests', sql: 'SELECT DISTINCT institution_id::text AS institution_id FROM exam_camera_reconnect_requests' },
      { table: 'exam_teacher_actions', sql: 'SELECT DISTINCT institution_id::text AS institution_id FROM exam_teacher_actions' },
      { table: 'kiosk_devices', sql: 'SELECT DISTINCT institution_id::text AS institution_id FROM kiosk_devices' },
      { table: 'kiosk_enrollment_tokens', sql: 'SELECT DISTINCT institution_id::text AS institution_id FROM kiosk_enrollment_tokens' },
      { table: 'kiosk_sessions', sql: 'SELECT DISTINCT institution_id::text AS institution_id FROM kiosk_sessions' },
      { table: 'kiosk_audit_events', sql: 'SELECT DISTINCT institution_id::text AS institution_id FROM kiosk_audit_events' },
      {
        table: 'attempt_answers',
        sql: `SELECT DISTINCT a.institution_id::text AS institution_id
              FROM attempt_answers aa
              JOIN exam_attempts a ON a.id = aa.attempt_id`
      },
      {
        table: 'exam_questions',
        sql: `SELECT DISTINCT e.institution_id::text AS institution_id
              FROM exam_questions eq
              JOIN examinations e ON e.id = eq.exam_id`
      }
    ];

    const results: Record<string, string[]> = {};
    for (const check of checks) {
      const result = await client.query(check.sql);
      const ids = result.rows.map((row) => row.institution_id as string);
      assert.ok(ids.every((id) => id === institutionId),
        `${check.table} exposed a row belonging to another institution: ${ids.join(', ')}`);
      results[check.table] = ids;
    }

    const attempts = await client.query('SELECT count(*)::int AS count FROM exam_attempts');
    assert.ok(attempts.rows[0].count > 0,
      `Institution ${institutionId} needs at least one exam_attempts fixture row; otherwise the isolation check is inconclusive.`);

    return results;
  });

  const [aRows, bRows] = await Promise.all([
    visibleInstitutionIds(institutionA),
    visibleInstitutionIds(institutionB)
  ]);

  for (const table of Object.keys(aRows)) {
    assert.ok(aRows[table].every((id) => id === institutionA), `${table} leaked into Institution A`);
    assert.ok(bRows[table].every((id) => id === institutionB), `${table} leaked into Institution B`);
  }
});

test('tenant context fails closed when no institution is supplied', {
  skip: !process.env.DATABASE_URL
    ? 'Set DATABASE_URL to run this database integration test.'
    : false
}, async () => {
  await withTenant(null, async (client) => {
    const result = await client.query(`
      SELECT (SELECT app_current_institution_id()::text) AS institution_id,
             count(*)::int AS visible_attempts
      FROM exam_attempts
    `);
    assert.equal(result.rows[0]?.institution_id, null);
    assert.equal(result.rows[0]?.visible_attempts, 0,
      'A request without tenant context must not see exam attempts');
  });
});

test('kiosk RLS policies and tenant helper use least-privilege role scopes', {
  skip: !process.env.DATABASE_URL
    ? 'Set DATABASE_URL to run this database security regression test.'
    : false
}, async () => {
  const helper = await pool.query(`
    SELECT
      EXISTS (
        SELECT 1
        FROM pg_catalog.pg_proc f
        CROSS JOIN LATERAL aclexplode(
          COALESCE(f.proacl, acldefault('f', f.proowner))
        ) a
        WHERE f.oid = 'public.app_current_institution_id()'::regprocedure
          AND a.grantee = 0
          AND a.privilege_type = 'EXECUTE'
      ) AS public_can_execute,
      has_function_privilege(
        'examguard_app',
        'public.app_current_institution_id()',
        'EXECUTE'
      ) AS app_can_execute,
      has_function_privilege(
        'examguard_runtime',
        'public.app_current_institution_id()',
        'EXECUTE'
      ) AS runtime_can_execute
  `);

  assert.equal(helper.rows[0]?.public_can_execute, false,
    'PUBLIC must not execute the tenant context helper');
  assert.equal(helper.rows[0]?.app_can_execute, true,
    'examguard_app must execute the tenant context helper for RLS evaluation');
  assert.equal(helper.rows[0]?.runtime_can_execute, true,
    'examguard_runtime must execute the tenant context helper for RLS evaluation');

  const policies = await pool.query(`
    SELECT
      c.relname AS table_name,
      p.polname AS policy_name,
      0 = ANY(p.polroles) AS includes_public,
      array_agg(r.rolname ORDER BY r.rolname) AS policy_roles
    FROM pg_catalog.pg_policy p
    JOIN pg_catalog.pg_class c ON c.oid = p.polrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL unnest(p.polroles) AS role_ids(role_oid)
    JOIN pg_catalog.pg_roles r ON r.oid = role_ids.role_oid
    WHERE n.nspname = 'public'
      AND c.relname IN (
        'kiosk_devices',
        'kiosk_enrollment_tokens',
        'kiosk_sessions',
        'kiosk_audit_events'
      )
      AND p.polname = c.relname || '_institution_policy'
    GROUP BY c.relname, p.polname, p.polroles
    ORDER BY c.relname
  `);

  assert.equal(policies.rows.length, 4,
    'All four tenant-scoped kiosk policies must exist');
  for (const policy of policies.rows) {
    assert.equal(policy.includes_public, false,
      `${policy.table_name} policy must not target PUBLIC`);
    assert.deepEqual(policy.policy_roles, ['examguard_app', 'examguard_runtime'],
      `${policy.table_name} policy must target only the approved application roles`);
  }

  const roles = await pool.query(`
    SELECT rolname, rolbypassrls
    FROM pg_catalog.pg_roles
    WHERE rolname IN ('examguard_app', 'examguard_runtime')
    ORDER BY rolname
  `);
  assert.equal(roles.rows.length, 2, 'Both application roles must exist');
  assert.ok(roles.rows.every((role) => role.rolbypassrls === false),
    'Neither application role may bypass row-level security');
});

test.after(async () => {
  await pool.end();
});

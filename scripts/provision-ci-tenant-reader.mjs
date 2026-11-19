#!/usr/bin/env node
// Disposable GitHub Actions PostgreSQL fixture only. Not a production
// role provisioning script. No shared VPS database credentials are touched.
import pg from 'pg';

const database = process.env.TEST_DATABASE_URL;
const role = 'lwc_ci_partner_reader';
let parsed;
try { parsed = new URL(database || ''); } catch { /* fail closed */ }

if (process.env.LWC_ALLOW_CI_TENANT_ROLE !== 'yes'
  || process.env.CI !== 'true'
  || !parsed
  || !['127.0.0.1','localhost'].includes(parsed.hostname)
  || parsed.pathname !== '/lightworld_connect_ci') {
  console.error('Refusing tenant reader fixture outside isolated CI.');
  process.exitCode = 1;
} else {
  const pool = new pg.Pool({ connectionString: database, max: 1, connectionTimeoutMillis: 5000 });
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    await db.query('CREATE ROLE ' + role + ' NOLOGIN NOBYPASSRLS');
    await db.query('GRANT USAGE ON SCHEMA public TO ' + role);
    await db.query(
      'GRANT SELECT ON organizations,organization_memberships,organization_contacts,demo_customer_quotes,sandbox_payment_intents TO ' + role,
    );
    await db.query('GRANT EXECUTE ON FUNCTION public.lwc_authenticated_customer() TO ' + role);
    // CI's disposable database superuser can SET ROLE; production must grant a
    // narrow connection role explicitly using a separately reviewed runbook.
    await db.query('COMMIT');
    console.log('Created isolated CI-only tenant reader role.');
  } catch (error) {
    await db.query('ROLLBACK');
    console.error(error instanceof Error ? error.message : 'CI fixture could not be created.');
    process.exitCode = 1;
  } finally {
    db.release();
    await pool.end();
  }
}

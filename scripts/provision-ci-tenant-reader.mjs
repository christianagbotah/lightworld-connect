#!/usr/bin/env node
// Disposable GitHub Actions PostgreSQL fixture only. Not a production
// role provisioning script. No shared VPS database credentials are touched.
import pg from 'pg';

const database = process.env.TEST_DATABASE_URL;
const role = 'lwc_ci_partner_reader';
const password = process.env.LWC_CI_READER_PASSWORD;
const validPassword = typeof password === 'string' && /^[A-Za-z0-9_-]{32,120}$/.test(password);
let parsed;
try { parsed = new URL(database || ''); } catch { /* fail closed */ }

if (!validPassword || process.env.LWC_ALLOW_CI_TENANT_ROLE !== 'yes'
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
    await db.query('CREATE ROLE ' + role + " LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '" + password + "' CONNECTION LIMIT 6");
    await db.query('ALTER ROLE ' + role + ' SET default_transaction_read_only=on');
    await db.query('GRANT USAGE ON SCHEMA public TO ' + role);
    await db.query(
      'GRANT SELECT ON organizations,organization_memberships,organization_contacts,demo_customer_quotes,sandbox_payment_intents,sites,gateways,pilot_site_review_events,gateway_field_check_events,gateway_checklist_review_events,gateway_hardware_inventory,gateway_hardware_inventory_events,gateway_lab_key_proof_events,site_survey_events TO ' + role,
    );
    // Customer plan history needs an explicit allowlist. Table-wide SELECT
    // would expose encrypted activation payloads and supplier references.
    await db.query(
      'GRANT SELECT (id,order_id,customer_id,channel,status,allocated_bytes,used_bytes,starts_at,expires_at,created_at) ON TABLE public.entitlements TO ' + role,
    );
    // Only order-display columns; payment references, idempotency keys,
    // supplier links, global plan pricing and full-row SELECT are forbidden.
    await db.query('GRANT SELECT (id,customer_id,plan_id,status,quantity,total_pesewas,currency,created_at,paid_at,fulfilled_at) ON TABLE public.orders TO ' + role);
    await db.query('GRANT SELECT (id,name,channel) ON TABLE public.plans TO ' + role);
    await db.query('GRANT EXECUTE ON FUNCTION public.lwc_authenticated_customer() TO ' + role);
    await db.query('GRANT EXECUTE ON FUNCTION public.lwc_authenticated_test_reversal_time(uuid) TO ' + role);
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

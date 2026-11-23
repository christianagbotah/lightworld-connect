import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { randomUUID } from 'node:crypto';

test('database migrations and transactional rollback (isolated TEST_DATABASE_URL only)', {
  skip: !process.env.TEST_DATABASE_URL,
}, async () => {
  const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL, max: 1 });
  const email = 'rollback-' + randomUUID() + '@example.invalid';
  try {
    const version = await pool.query('SELECT version FROM connect_schema_migrations ORDER BY version');
    assert.deepEqual(version.rows.map((row) => row.version), ['0001_initial', '0002_customer_identity', '0003_account_security', '0004_demo_customer_quotes', '0005_partner_access', '0006_mfa', '0007_session_controls', '0008_sandbox_payments', '0009_partner_rls', '0010_customer_rls', '0011_session_bound_rls', '0012_profile_writer', '0013_pilot_site_reviews', '0014_lab_wifi_accounting', '0015_lab_wifi_quotas', '0016_sandbox_test_ledger', '0017_sandbox_audit_immutability', '0018_sandbox_test_reversal', '0019_authenticated_test_reversal_visibility', '0020_gateway_field_checks', '0021_gateway_checklist_reviews', '0022_gateway_hardware_inventory', '0023_gateway_lab_key_challenges', '0024_esim_activation_envelope', '0025_sandbox_provisioning_outbox', '0026_esim_order_cardinality', '0027_sandbox_provision_resolution', '0028_esim_triage_history', '0029_ci_esim_payment_evidence', '0030_order_history_plan_scope']);
    const envelopeGuard = await pool.query(`SELECT pg_get_constraintdef(oid) AS definition
      FROM pg_constraint
      WHERE conrelid='entitlements'::regclass
        AND conname='lwc_esim_activation_envelope_only'`);
    assert.equal(envelopeGuard.rowCount, 1);
    assert.match(envelopeGuard.rows[0].definition, /encrypted_activation_data/);
    assert.match(envelopeGuard.rows[0].definition, /get_byte/);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('INSERT INTO customers (email, display_name) VALUES ($1,$2)', [email, 'Rollback Check']);
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
    const result = await pool.query('SELECT 1 FROM customers WHERE email=$1', [email]);
    assert.equal(result.rowCount, 0);
  } finally {
    await pool.end();
  }
});

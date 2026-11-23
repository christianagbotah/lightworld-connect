#!/usr/bin/env node
// Explicit, serialized PostgreSQL migrations. Never run automatically at app startup.
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';

if (process.env.ALLOW_CONNECT_DB_MIGRATE !== 'yes') {
  console.error('Refusing to migrate: set ALLOW_CONNECT_DB_MIGRATE=yes after choosing an isolated database.');
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is required; no database was modified.');
  process.exit(1);
}
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const migrations = [
  ['0001_initial', 'db/schema.sql'],
  ['0002_customer_identity', 'db/migrations/0002_customer_identity.sql'],
  ['0003_account_security', 'db/migrations/0003_account_security.sql'],
  ['0004_demo_customer_quotes', 'db/migrations/0004_demo_customer_quotes.sql'],
  ['0005_partner_access', 'db/migrations/0005_partner_access.sql'],
  ['0006_mfa', 'db/migrations/0006_mfa.sql'],
  ['0007_session_controls', 'db/migrations/0007_session_controls.sql'],
  ['0008_sandbox_payments', 'db/migrations/0008_sandbox_payments.sql'],
  ['0009_partner_rls', 'db/migrations/0009_partner_rls.sql'],
  ['0010_customer_rls', 'db/migrations/0010_customer_rls.sql'],
  ['0011_session_bound_rls', 'db/migrations/0011_session_bound_rls.sql'],
  ['0012_profile_writer', 'db/migrations/0012_profile_writer.sql'],
  ['0013_pilot_site_reviews', 'db/migrations/0013_pilot_site_reviews.sql'],
  ['0014_lab_wifi_accounting', 'db/migrations/0014_lab_wifi_accounting.sql'],
  ['0015_lab_wifi_quotas', 'db/migrations/0015_lab_wifi_quotas.sql'],
  ['0016_sandbox_test_ledger', 'db/migrations/0016_sandbox_test_ledger.sql'],
  ['0017_sandbox_audit_immutability', 'db/migrations/0017_sandbox_audit_immutability.sql'],
  ['0018_sandbox_test_reversal', 'db/migrations/0018_sandbox_test_reversal.sql'],
  ['0019_authenticated_test_reversal_visibility', 'db/migrations/0019_authenticated_test_reversal_visibility.sql'],
  ['0020_gateway_field_checks', 'db/migrations/0020_gateway_field_checks.sql'],
  ['0021_gateway_checklist_reviews', 'db/migrations/0021_gateway_checklist_reviews.sql'],
  ['0022_gateway_hardware_inventory', 'db/migrations/0022_gateway_hardware_inventory.sql'],
  ['0023_gateway_lab_key_challenges', 'db/migrations/0023_gateway_lab_key_challenges.sql'],
  ['0024_esim_activation_envelope', 'db/migrations/0024_esim_activation_envelope.sql'],
  ['0025_sandbox_provisioning_outbox', 'db/migrations/0025_sandbox_provisioning_outbox.sql'],
  ['0026_esim_order_cardinality', 'db/migrations/0026_esim_order_cardinality.sql'],
  ['0027_sandbox_provision_resolution', 'db/migrations/0027_sandbox_provision_resolution.sql'],
  ['0028_esim_triage_history', 'db/migrations/0028_esim_triage_history.sql'],
  ['0029_ci_esim_payment_evidence', 'db/migrations/0029_ci_esim_payment_evidence.sql'],
  ['0030_order_history_plan_scope', 'db/migrations/0030_order_history_plan_scope.sql'],
];
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1, connectionTimeoutMillis: 5000 });
const client = await pool.connect();
let locked = false;
try {
  await client.query('SELECT pg_advisory_lock(7712061118)');
  locked = true;
  await client.query('CREATE TABLE IF NOT EXISTS connect_schema_migrations (version TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
  for (const [version, filename] of migrations) {
    const exists = await client.query('SELECT 1 FROM connect_schema_migrations WHERE version = $1', [version]);
    if (exists.rowCount) {
      console.log('Already applied: ' + version);
      continue;
    }
    const sql = readFileSync(resolve(root, filename), 'utf8');
    await client.query('BEGIN');
    try {
      await client.query(sql);
      await client.query('INSERT INTO connect_schema_migrations(version) VALUES ($1)', [version]);
      await client.query('COMMIT');
      console.log('Applied: ' + version);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  }
} finally {
  if (locked) await client.query('SELECT pg_advisory_unlock(7712061118)');
  client.release();
  await pool.end();
}

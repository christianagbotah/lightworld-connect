import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { getMigrationPlan } from '../db/migration-plan.mjs';

test('database migrations and transactional rollback (isolated TEST_DATABASE_URL only)', {
  skip: !process.env.TEST_DATABASE_URL,
}, async () => {
  const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL, max: 1 });
  const email = 'rollback-' + randomUUID() + '@example.invalid';
  try {
    const version = await pool.query('SELECT version FROM connect_schema_migrations ORDER BY version');
    assert.deepEqual(version.rows.map((row) => row.version),
      getMigrationPlan(resolve(import.meta.dirname, '..')).map(([name]) => name));
    const keysetIndex = await pool.query("SELECT to_regclass('public.orders_customer_created_id_desc_idx')::text AS index_name");
    assert.equal(keysetIndex.rows[0].index_name, 'orders_customer_created_id_desc_idx');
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

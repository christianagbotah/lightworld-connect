#!/usr/bin/env node
// OFFLINE-ONLY administrative role revocation. No HTTP invocation.
// The operator named below must be an existing active MFA-enabled administrator.
// The host operator must separately authenticate the claimed human identity.
import pg from 'pg';

const enabled = process.env.LWC_ALLOW_ADMIN_REVOKE === 'I_UNDERSTAND_THIS_REVOKES_PLATFORM_ACCESS';
const targetEmail = process.env.LWC_ADMIN_EMAIL?.trim().toLowerCase();
const operatorEmail = process.env.LWC_REVOKE_BY_EMAIL?.trim().toLowerCase();
const valid = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email || '');

if (!enabled || !process.env.DATABASE_URL || !valid(targetEmail)
    || !valid(operatorEmail) || targetEmail === operatorEmail) {
  console.error('Refusing platform revocation. An explicit gate, target and distinct verified operator are required.');
  process.exitCode = 1;
} else {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1, connectionTimeoutMillis: 5000 });
  let db;
  try {
    db = await pool.connect();
    await db.query('BEGIN');
    await db.query('SELECT pg_advisory_xact_lock(7712061119)');
    const operator = await db.query(
      `SELECT c.id FROM customers c
       JOIN platform_staff p ON p.customer_id=c.id AND p.revoked_at IS NULL
       JOIN customer_mfa m ON m.customer_id=c.id AND m.enabled_at IS NOT NULL
       WHERE lower(c.email)=$1 AND c.email_verified_at IS NOT NULL FOR SHARE OF p`,
      [operatorEmail],
    );
    if (!operator.rows[0]) throw new Error('Operator must be an active, MFA-enabled verified platform administrator.');
    const target = await db.query(
      `SELECT p.customer_id,p.revoked_at FROM platform_staff p
       JOIN customers c ON c.id=p.customer_id
       WHERE lower(c.email)=$1 FOR UPDATE OF p`,
      [targetEmail],
    );
    if (!target.rows[0] || target.rows[0].revoked_at) {
      throw new Error('Target is not an active platform administrator.');
    }
    const active = await db.query(
      "SELECT count(*)::int AS count FROM platform_staff WHERE revoked_at IS NULL",
    );
    if (active.rows[0].count <= 1) throw new Error('Refusing to revoke the final platform administrator.');
    await db.query(
      'UPDATE platform_staff SET revoked_at=now() WHERE customer_id=$1',
      [target.rows[0].customer_id],
    );
    await db.query(
      'UPDATE customer_sessions SET revoked_at=now() WHERE customer_id=$1 AND revoked_at IS NULL',
      [target.rows[0].customer_id],
    );
    await db.query(
      "INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES ($1,'platform.staff.revoke','customer',$2,$3::jsonb)",
      [operator.rows[0].id,target.rows[0].customer_id,JSON.stringify({ source: 'offline_revocation' })],
    );
    await db.query('COMMIT');
    console.log('Platform role revoked; all affected customer sessions invalidated.');
  } catch (error) {
    if (db) await db.query('ROLLBACK');
    console.error(error instanceof Error ? error.message : 'Role revocation failed.');
    process.exitCode = 1;
  } finally {
    db?.release();
    await pool.end();
  }
}

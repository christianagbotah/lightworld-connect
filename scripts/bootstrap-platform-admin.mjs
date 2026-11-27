#!/usr/bin/env node
// Offline-only role bootstrap: this file is never imported by application routes.
import pg from 'pg';

if (process.env.LWC_ALLOW_ADMIN_BOOTSTRAP !== 'I_UNDERSTAND_THIS_GRANTS_PLATFORM_ACCESS') {
  console.error('Refusing role bootstrap: explicit LWC_ALLOW_ADMIN_BOOTSTRAP confirmation required.');
  process.exitCode = 1;
} else if (!process.env.DATABASE_URL || !process.env.LWC_ADMIN_EMAIL) {
  console.error('Set DATABASE_URL for an authorized isolated environment and LWC_ADMIN_EMAIL.');
  process.exitCode = 1;
} else {
  const target = process.env.LWC_ADMIN_EMAIL.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target)) {
    console.error('Invalid email address.');
    process.exitCode = 1;
  } else {
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1, connectionTimeoutMillis: 5000 });
    let db;
    try {
      db = await pool.connect();
      await db.query('BEGIN');
      await db.query('SELECT pg_advisory_xact_lock(7712061119)');
      const result = await db.query(
        'SELECT c.id FROM customers c JOIN customer_mfa m ON m.customer_id=c.id AND m.enabled_at IS NOT NULL WHERE lower(c.email)=$1 AND c.email_verified_at IS NOT NULL FOR UPDATE',
        [target],
      );
      const id = result.rows[0]?.id;
      if (!id) throw new Error('Only an existing email-verified, MFA-enabled customer can be granted platform access.');
      await db.query(
        'INSERT INTO platform_staff(customer_id) VALUES ($1) ON CONFLICT (customer_id) DO UPDATE SET revoked_at=NULL',
        [id],
      );
      await db.query(
        "INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES ($1,'platform.staff.bootstrap','customer',$1,$2::jsonb)",
        [id, JSON.stringify({ source: 'offline_bootstrap' })],
      );
      await db.query('COMMIT');
      console.log('Platform administrator explicitly bootstrapped for verified customer.');
    } catch (error) {
      if (db) await db.query('ROLLBACK');
      console.error(error instanceof Error ? error.message : 'Bootstrap failed.');
      process.exitCode = 1;
    } finally {
      db?.release();
      await pool.end();
    }
  }
}

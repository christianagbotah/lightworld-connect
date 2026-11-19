#!/usr/bin/env node
// Disposable CI role fixture only. Never uses the VPS or production database.
import pg from 'pg';

const database = process.env.TEST_DATABASE_URL;
const password = process.env.LWC_CI_PROFILE_WRITER_PASSWORD;
const role = 'lwc_ci_profile_writer';
let target;
try { target = new URL(database || ''); } catch { /* fail closed */ }
if (process.env.LWC_ALLOW_CI_PROFILE_WRITER !== 'yes'
  || process.env.CI !== 'true'
  || !target || !['localhost','127.0.0.1'].includes(target.hostname)
  || target.pathname !== '/lightworld_connect_ci'
  || typeof password !== 'string'
  || !/^[A-Za-z0-9_-]{32,120}$/.test(password)) {
  console.error('Refusing profile writer provisioning outside disposable CI.');
  process.exitCode = 1;
} else {
  const pool = new pg.Pool({ connectionString:database,max:1,connectionTimeoutMillis:5000 });
  let db;
  try {
    db = await pool.connect();
    await db.query('BEGIN');
    await db.query('CREATE ROLE ' + role +
      " LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '" +
      password + "' CONNECTION LIMIT 4");
    await db.query('GRANT USAGE ON SCHEMA public TO ' + role);
    await db.query('GRANT EXECUTE ON FUNCTION public.lwc_update_customer_display_name(text,text) TO ' + role);
    await db.query('COMMIT');
    console.log('Created disposable profile writer with only a restricted procedure grant.');
  } catch (error) {
    if (db) await db.query('ROLLBACK');
    console.error(error instanceof Error ? error.message : 'Unable to create CI profile writer.');
    process.exitCode = 1;
  } finally {
    db?.release();
    await pool.end();
  }
}

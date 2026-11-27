import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';

test('profile writer has only a scoped procedure, audits updates, and rejects revoked sessions', {
  skip: !process.env.TEST_DATABASE_URL || !process.env.LWC_PROFILE_WRITER_DATABASE_URL,
  timeout: 30_000,
}, async () => {
  const ownerUrl = new URL(process.env.TEST_DATABASE_URL);
  const writerUrl = new URL(process.env.LWC_PROFILE_WRITER_DATABASE_URL);
  if (!['127.0.0.1','localhost'].includes(ownerUrl.hostname)
      || !['127.0.0.1','localhost'].includes(writerUrl.hostname)
      || ownerUrl.pathname !== '/lightworld_connect_ci'
      || writerUrl.pathname !== '/lightworld_connect_ci') {
    throw new Error('Profile writer integration must use isolated CI PostgreSQL only.');
  }
  assert.notEqual(ownerUrl.username,writerUrl.username);
  const owner = new pg.Pool({connectionString:process.env.TEST_DATABASE_URL,max:1});
  const writer = new pg.Pool({connectionString:process.env.LWC_PROFILE_WRITER_DATABASE_URL,max:1});
  const customerId = randomUUID();
  const tokenHash = randomBytes(32).toString('hex');
  const email = 'writer-' + randomUUID() + '@example.invalid';
  try {
    await owner.query('INSERT INTO customers(id,email,display_name) VALUES ($1,$2,$3)',
      [customerId,email,'Initial Writer Name']);
    await owner.query(
      "INSERT INTO customer_sessions(token_hash,customer_id,expires_at) VALUES ($1,$2,now()+interval '1 day')",
      [tokenHash,customerId],
    );
    const role = await writer.query(
      `SELECT current_user AS actual,session_user AS login,
        has_table_privilege(current_user,'public.customers','SELECT') AS can_read,
        has_table_privilege(current_user,'public.customers','UPDATE') AS can_update,
        current_setting('row_security') AS row_security,
        (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
         WHERE n.nspname='public' AND c.relname=ANY($1::text[])
         AND c.relowner=current_user::regrole) AS owned_count,
        (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
         WHERE n.nspname='public' AND c.relname=ANY($1::text[])
         AND pg_has_role(current_user,c.relowner,'MEMBER')) AS owner_memberships,
        (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
         WHERE n.nspname='public' AND c.relname=ANY($1::text[])
         AND (has_table_privilege(current_user,c.oid,'INSERT') OR
              has_table_privilege(current_user,c.oid,'UPDATE') OR
              has_table_privilege(current_user,c.oid,'DELETE') OR
              has_table_privilege(current_user,c.oid,'TRUNCATE'))) AS forbidden_dml_count,
        has_table_privilege(current_user,'public.customer_sessions','SELECT') AS can_read_sessions,
        has_function_privilege(current_user,'public.lwc_update_customer_display_name(text,text)','EXECUTE') AS can_execute`,
      [['customers','customer_sessions','customer_credentials','customer_mfa',
        'orders','entitlements','organization_memberships','platform_staff','audit_events',
        'organizations','organization_contacts','sites','gateways','plans','suppliers',
        'customer_devices','demo_customer_quotes','sandbox_payment_intents',
        'sandbox_payment_events','payment_events','provider_operations','wifi_sessions',
        'partner_settlements','outbox_messages','pilot_site_review_events',
        'lab_wifi_accounting_events','lab_wifi_accounting_sessions',
        'ci_esim_payment_evidence']],
    );
    assert.equal(role.rows[0].actual,process.env.LWC_PROFILE_WRITER_ROLE);
    assert.equal(role.rows[0].login,process.env.LWC_PROFILE_WRITER_ROLE);
    assert.equal(role.rows[0].can_read,false);
    assert.equal(role.rows[0].can_update,false);
    assert.equal(role.rows[0].can_read_sessions,false);
    assert.equal(role.rows[0].can_execute,true);
    assert.equal(role.rows[0].row_security,'on');
    assert.equal(role.rows[0].owned_count,0);
    assert.equal(role.rows[0].owner_memberships,0);
    assert.equal(role.rows[0].forbidden_dml_count,0);
    await assert.rejects(writer.query('SET ROLE lwc_ci'),e=>e.code==='42501');
    await assert.rejects(writer.query('SELECT email FROM customers'),e=>e.code==='42501');
    await assert.rejects(writer.query('SELECT * FROM ci_esim_payment_evidence'),e=>e.code==='42501');
    await assert.rejects(writer.query('INSERT INTO ci_esim_payment_evidence(order_id) VALUES ($1)',[customerId]),e=>e.code==='42501');
    await assert.rejects(writer.query('INSERT INTO audit_events(action,entity_type) VALUES ($1,$2)',
      ['forbidden','customer']),e=>e.code==='42501');
    await assert.rejects(writer.query('DELETE FROM lab_wifi_accounting_events'),e=>e.code==='42501');
    await assert.rejects(writer.query("UPDATE customers SET identity_status='verified'"),e=>e.code==='42501');
    await assert.rejects(writer.query('SELECT * FROM public.lwc_update_customer_display_name($1,$2)',
      ['a'.repeat(64),'Attack Name']),e=>e.code==='28000');
    await assert.rejects(writer.query('SELECT * FROM public.lwc_update_customer_display_name($1,$2)',
      [tokenHash,'x']),e=>e.code==='22023');

    const updated = await writer.query(
      'SELECT * FROM public.lwc_update_customer_display_name($1,$2)',
      [tokenHash,'Verified Profile Writer'],
    );
    assert.equal(updated.rowCount,1);
    assert.equal(updated.rows[0].id,customerId);
    assert.equal(updated.rows[0].email,email);
    assert.equal(updated.rows[0].display_name,'Verified Profile Writer');
    const persisted = await owner.query('SELECT display_name FROM customers WHERE id=$1',[customerId]);
    assert.equal(persisted.rows[0].display_name,'Verified Profile Writer');
    const audited = await owner.query(
      "SELECT count(*)::int AS count FROM audit_events WHERE actor_id=$1 AND action='customer.profile.update'",
      [customerId],
    );
    assert.equal(audited.rows[0].count,1);
    await owner.query('UPDATE customer_sessions SET revoked_at=now() WHERE token_hash=$1',[tokenHash]);
    await assert.rejects(writer.query(
      'SELECT * FROM public.lwc_update_customer_display_name($1,$2)',
      [tokenHash,'Improper Update'],
    ),e=>e.code==='28000');
    assert.equal((await owner.query('SELECT display_name FROM customers WHERE id=$1',[customerId])).rows[0].display_name,
      'Verified Profile Writer');
  } finally {
    await owner.query('DELETE FROM customer_sessions WHERE token_hash=$1',[tokenHash]).catch(()=>{});
    await owner.query('DELETE FROM customers WHERE id=$1',[customerId]).catch(()=>{});
    await owner.end();
    await writer.end();
  }
});

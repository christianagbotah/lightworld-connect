import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';

test('tenant reader authenticates as a separate login with no owner elevation or write rights', {
  skip: !process.env.TEST_DATABASE_URL || !process.env.LWC_TENANT_READER_DATABASE_URL,
  timeout: 20_000,
}, async () => {
  const login = new URL(process.env.LWC_TENANT_READER_DATABASE_URL);
  const owner = new URL(process.env.TEST_DATABASE_URL);
  if (!['127.0.0.1','localhost'].includes(login.hostname)
      || !['127.0.0.1','localhost'].includes(owner.hostname)
      || login.pathname !== '/lightworld_connect_ci'
      || owner.pathname !== '/lightworld_connect_ci') {
    throw new Error('Separated login tests require the disposable CI PostgreSQL database.');
  }
  assert.notEqual(login.username,owner.username);
  const pool = new pg.Pool({
    connectionString:process.env.LWC_TENANT_READER_DATABASE_URL,
    max:1,connectionTimeoutMillis:5000,
  });
  const client = await pool.connect();
  try {
    const identity = await client.query(
      "SELECT current_user AS current, session_user AS login, current_setting('default_transaction_read_only') AS readonly",
    );
    assert.equal(identity.rows[0].current,process.env.LWC_TENANT_READER_ROLE);
    assert.equal(identity.rows[0].login,process.env.LWC_TENANT_READER_ROLE);
    assert.equal(identity.rows[0].readonly,'on');
    const access = await client.query(
      `SELECT
        has_table_privilege(current_user,'public.demo_customer_quotes','SELECT') AS quotes,
        has_table_privilege(current_user,'public.organization_memberships','SELECT') AS memberships,
        has_table_privilege(current_user,'public.customer_sessions','SELECT') AS sessions,
        has_table_privilege(current_user,'public.customer_credentials','SELECT') AS credentials,
        has_table_privilege(current_user,'public.orders','UPDATE') AS order_update,
        has_function_privilege(current_user,'public.lwc_authenticated_customer()','EXECUTE') AS session_lookup`,
    );
    assert.deepEqual(access.rows[0], {
      quotes:true,memberships:true,sessions:false,credentials:false,
      order_update:false,session_lookup:true,
    });
    const orderAccess = await client.query(
      `SELECT
        has_column_privilege(current_user,'public.orders','id','SELECT') AS order_id,
        has_column_privilege(current_user,'public.orders','total_pesewas','SELECT') AS order_amount,
        has_column_privilege(current_user,'public.orders','payment_reference','SELECT') AS payment_ref,
        has_column_privilege(current_user,'public.orders','idempotency_key','SELECT') AS idempotency,
        has_column_privilege(current_user,'public.plans','name','SELECT') AS plan_name,
        has_column_privilege(current_user,'public.plans','supplier_id','SELECT') AS supplier_ref,
        has_column_privilege(current_user,'public.plans','price_pesewas','SELECT') AS catalog_price`,
    );
    assert.deepEqual(orderAccess.rows[0],{
      order_id:true,order_amount:true,payment_ref:false,idempotency:false,
      plan_name:true,supplier_ref:false,catalog_price:false,
    });
    const entitlementAccess = await client.query(
      `SELECT
        has_column_privilege(current_user,'public.entitlements','id','SELECT') AS can_read_id,
        has_column_privilege(current_user,'public.entitlements','used_bytes','SELECT') AS can_read_usage,
        has_column_privilege(current_user,'public.entitlements','encrypted_activation_data','SELECT') AS can_read_activation,
        has_column_privilege(current_user,'public.entitlements','supplier_reference','SELECT') AS can_read_supplier`,
    );
    assert.deepEqual(entitlementAccess.rows[0],{
      can_read_id:true,can_read_usage:true,
      can_read_activation:false,can_read_supplier:false,
    });
    await assert.rejects(client.query('SELECT encrypted_activation_data FROM entitlements'),
      (error)=>error.code==='42501', 'Tenant reader must never see eSIM activation data.');
    const proofAccess = await client.query(
      `SELECT
        has_table_privilege(current_user,'public.ci_esim_payment_evidence','SELECT') AS can_read,
        has_table_privilege(current_user,'public.ci_esim_payment_evidence','INSERT') AS can_insert,
        has_function_privilege(current_user,
          'public.lwc_ci_esim_payment_evidence_complete(uuid)','EXECUTE') AS can_check`,
    );
    assert.deepEqual(proofAccess.rows[0], {
      can_read:false,can_insert:false,can_check:false,
    });
    await assert.rejects(
      client.query('SELECT * FROM public.ci_esim_payment_evidence'),
      error=>error.code==='42501',
    );
    const fieldAccess=await client.query(
      `SELECT
        has_table_privilege(current_user,'public.gateway_field_check_events','SELECT') AS can_read,
        has_table_privilege(current_user,'public.gateway_field_check_events','INSERT') AS can_insert,
        has_table_privilege(current_user,'public.gateway_field_check_events','UPDATE') AS can_update,
        has_table_privilege(current_user,'public.gateway_field_check_events','DELETE') AS can_delete`,
    );
    assert.deepEqual(fieldAccess.rows[0],{
      can_read:true,can_insert:false,can_update:false,can_delete:false,
    });
    const privilege = await client.query(
      'SELECT rolsuper,rolbypassrls,rolcreaterole,rolcreatedb FROM pg_roles WHERE rolname=current_user',
    );
    assert.ok(Object.values(privilege.rows[0]).every(value=>value===false));
    assert.equal((await client.query('SELECT public.lwc_authenticated_customer() AS id')).rows[0].id,null);
    const reversalAccess=await client.query(
      `SELECT
        has_function_privilege(current_user,
          'public.lwc_authenticated_test_reversal_time(uuid)','EXECUTE') AS can_see_owned_reversal,
        has_table_privilege(current_user,'public.sandbox_test_reversals','SELECT') AS direct_reversal_access,
        has_table_privilege(current_user,'public.sandbox_test_ledger_journals','SELECT') AS direct_journal_access`,
    );
    assert.deepEqual(reversalAccess.rows[0],{
      can_see_owned_reversal:true,
      direct_reversal_access:false,
      direct_journal_access:false,
    });
    const noPrincipalReversal=await client.query(
      'SELECT public.lwc_authenticated_test_reversal_time($1::uuid) AS reversed_at',
      ['00000000-0000-4000-8000-000000000001'],
    );
    assert.equal(noPrincipalReversal.rows[0].reversed_at,null);


    await assert.rejects(client.query('SET ROLE lwc_ci'),
      (error)=>error.code==='42501','Reader must never escalate to the migration owner.');
    await assert.rejects(client.query('SELECT token_hash FROM customer_sessions'),
      (error)=>error.code==='42501','Reader must never see session token hashes.');
    await assert.rejects(client.query("UPDATE organizations SET status='active'"),
      (error)=>error.code==='25006'||error.code==='42501','Reader must be physically unable to write.');

    const after = await client.query('SELECT current_user AS role');
    assert.equal(after.rows[0].role,process.env.LWC_TENANT_READER_ROLE);
  } finally {
    client.release();
    await pool.end();
  }
});

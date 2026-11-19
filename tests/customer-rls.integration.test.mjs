import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { randomUUID } from 'node:crypto';

test('restricted reader isolates quote, sandbox, devices and payment records by customer', {
  skip: !process.env.TEST_DATABASE_URL,
  timeout: 30_000,
}, async (t) => {
  const url = new URL(process.env.TEST_DATABASE_URL);
  if (!['127.0.0.1','localhost'].includes(url.hostname)) {
    throw new Error('Customer RLS tests require disposable loopback PostgreSQL.');
  }
  const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL, max: 1 });
  const client = await pool.connect();
  let transactionStarted = false;
  try {
    const permissions = await client.query(
      'SELECT rolsuper OR rolcreaterole AS allowed FROM pg_roles WHERE rolname=current_user',
    );
    if (!permissions.rows[0]?.allowed) {
      t.skip('Disposable CI role-creation privileges are required.');
      return;
    }
    const slug = randomUUID().replaceAll('-','').slice(0,16);
    const role = 'lwc_test_customer_' + slug;
    const customerA = randomUUID(), customerB = randomUUID();
    const tokenA = '1'.repeat(64), tokenB = '2'.repeat(64);
    const quoteA = randomUUID(), quoteB = randomUUID();
    const intentA = randomUUID(), intentB = randomUUID();
    const deviceA = randomUUID(), deviceB = randomUUID();
    const planId = randomUUID(), orderA = randomUUID(), orderB = randomUUID();
    const entitlementA = randomUUID(), entitlementB = randomUUID();
    const eA = randomUUID(), eB = randomUUID();

    await client.query('BEGIN');
    transactionStarted = true;
    await client.query(
      'INSERT INTO customers(id,email,display_name) VALUES ($1,$2,$3),($4,$5,$6)',
      [customerA,'rls-customer-a-'+slug+'@example.invalid','Customer A',
       customerB,'rls-customer-b-'+slug+'@example.invalid','Customer B'],
    );
    await client.query(
      "INSERT INTO customer_sessions(token_hash,customer_id,expires_at) VALUES ($1,$2,now()+interval '2 days'),($3,$4,now()+interval '2 days')",
      [tokenA,customerA,tokenB,customerB],
    );
    await client.query(
      'INSERT INTO customer_devices(id,customer_id,device_kind) VALUES ($1,$2,$3),($4,$5,$6)',
      [deviceA,customerA,'smartphone',deviceB,customerB,'smartphone'],
    );
    const quoteRows = [
      [quoteA,customerA,'a-'+slug],
      [quoteB,customerB,'b-'+slug],
    ];
    for (const [quoteId,customerId,letter] of quoteRows) {
      await client.query(
        `INSERT INTO demo_customer_quotes
         (id,customer_id,idempotency_key,request_hash,plan_id,plan_label,
          channel,quantity,unit_price_pesewas,total_pesewas)
         VALUES ($1,$2,$3,$4,'esim-starter','Test eSIM','esim',1,3500,3500)`,
        [quoteId,customerId,letter.padEnd(16,'0'),'a'.repeat(64)],
      );
    }
    for (const [intentId,quoteId,customerId,letter] of [
      [intentA,quoteA,customerA,'a'],[intentB,quoteB,customerB,'b'],
    ]) {
      await client.query(
        `INSERT INTO sandbox_payment_intents
           (id,quote_id,customer_id,idempotency_key,request_hash,amount_pesewas)
         VALUES ($1,$2,$3,$4,$5,3500)`,
        [intentId,quoteId,customerId,(letter+'-sandbox-'+slug).slice(0,120),'b'.repeat(64)],
      );
    }
    for (const [intentId,eventId] of [[intentA,eA],[intentB,eB]]) {
      await client.query(
        `INSERT INTO sandbox_payment_events
         (event_id,intent_id,payload_hash,result,claimed_amount_pesewas,
          claimed_currency,provider_reference,decision)
         VALUES ($1,$2,$3,'confirmed',3500,'GHS',$4,'applied')`,
        [eventId,intentId,'c'.repeat(64),'evt-'+eventId],
      );
    }
    await client.query(
      `INSERT INTO plans(id,sku,name,channel,price_pesewas,validity_seconds,status)
       VALUES ($1,$2,'Test WiFi Plan','wifi',200,3600,'draft')`,
      [planId,'rls-wifi-'+slug],
    );
    for (const [orderId,customerId,entitlementId,letter] of [
      [orderA,customerA,entitlementA,'a'],[orderB,customerB,entitlementB,'b'],
    ]) {
      await client.query(
        `INSERT INTO orders(id,customer_id,plan_id,idempotency_key,price_snapshot_pesewas,total_pesewas)
         VALUES ($1,$2,$3,$4,200,200)`,
        [orderId,customerId,planId,'rls-order-'+letter+'-'+slug],
      );
      await client.query(
        "INSERT INTO entitlements(id,order_id,customer_id,plan_id,channel) VALUES ($1,$2,$3,$4,'wifi')",
        [entitlementId,orderId,customerId,planId],
      );
    }

    await client.query('CREATE ROLE '+role+' NOLOGIN NOBYPASSRLS');
    await client.query('GRANT SELECT ON customers,customer_devices,demo_customer_quotes,sandbox_payment_intents,sandbox_payment_events,orders,entitlements TO '+role);
    await client.query('GRANT EXECUTE ON FUNCTION public.lwc_authenticated_customer() TO '+role);
    await client.query('SET LOCAL ROLE '+role);

    // An unset principal cannot read any customer-owned objects.
    for (const table of ['customers','customer_devices','demo_customer_quotes','sandbox_payment_intents',
      'sandbox_payment_events','orders','entitlements']) {
      assert.equal((await client.query('SELECT 1 FROM '+table+' LIMIT 10')).rowCount,0,
        table+' exposed customer data without an authenticated principal');
    }

    // A forged customer UUID cannot grant access without the matching session.
    await client.query("SELECT set_config('lwc.customer_id',$1,true)",[customerA]);
    assert.equal((await client.query('SELECT 1 FROM demo_customer_quotes')).rowCount,0);
    await client.query("SELECT set_config('lwc.session_hash',$1,true)",['3'.repeat(64)]);
    assert.equal((await client.query('SELECT 1 FROM demo_customer_quotes')).rowCount,0);
    await client.query("SELECT set_config('lwc.session_hash',$1,true)",[tokenA]);
    const visibleA = [
      ['customers','id',customerA],['customer_devices','id',deviceA],
      ['demo_customer_quotes','id',quoteA],['sandbox_payment_intents','id',intentA],
      ['sandbox_payment_events','event_id',eA],['orders','id',orderA],
      ['entitlements','id',entitlementA],
    ];
    for (const [table,column,expected] of visibleA) {
      const rows = await client.query('SELECT '+column+' AS id FROM '+table);
      assert.deepEqual(rows.rows.map(row=>row.id),[expected],table+' did not enforce tenant A');
    }
    // Changing lwc.customer_id alone does NOT switch the database identity.
    await client.query("SELECT set_config('lwc.customer_id',$1,true)",[customerB]);
    assert.deepEqual((await client.query('SELECT id FROM demo_customer_quotes')).rows.map(r=>r.id),[quoteA]);
    await client.query("SELECT set_config('lwc.session_hash',$1,true)",[tokenB]);
    const visibleB = [
      ['customers','id',customerB],['customer_devices','id',deviceB],
      ['demo_customer_quotes','id',quoteB],['sandbox_payment_intents','id',intentB],
      ['sandbox_payment_events','event_id',eB],['orders','id',orderB],
      ['entitlements','id',entitlementB],
    ];
    for (const [table,column,expected] of visibleB) {
      const rows = await client.query('SELECT '+column+' AS id FROM '+table);
      assert.deepEqual(rows.rows.map(row=>row.id),[expected],table+' did not enforce tenant B');
    }
    // Revoking B's actual session immediately removes database visibility.
    await client.query('RESET ROLE');
    await client.query('UPDATE customer_sessions SET revoked_at=now() WHERE token_hash=$1',[tokenB]);
    await client.query('SET LOCAL ROLE '+role);
    assert.equal((await client.query('SELECT id FROM demo_customer_quotes')).rowCount,0);
    assert.equal((await client.query('SELECT id FROM sandbox_payment_intents')).rowCount,0);
    assert.equal((await client.query('SELECT public.lwc_authenticated_customer()')).rows[0].lwc_authenticated_customer,null);

    // Customer identity/secrets must not be part of a partner/customer read role.
    await client.query('SAVEPOINT credential_denial');
    await assert.rejects(client.query('SELECT password_hash FROM customer_credentials'),
      (error)=>error.code==='42501');
    await client.query('ROLLBACK TO SAVEPOINT credential_denial');
    await client.query('SAVEPOINT write_denial');
    await assert.rejects(client.query("UPDATE orders SET status='paid' WHERE id=$1",[orderB]),
      (error)=>error.code==='42501');
    await client.query('ROLLBACK TO SAVEPOINT write_denial');
    await client.query('ROLLBACK');
    transactionStarted = false;
  } finally {
    if (transactionStarted) await client.query('ROLLBACK');
    client.release();
    await pool.end();
  }
});

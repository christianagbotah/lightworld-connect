import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';

const orderedPlansSql = `SELECT o.id,p.name AS plan_name,p.channel,
  o.status,o.quantity,o.total_pesewas::text AS total_pesewas,o.currency,
  o.created_at,o.paid_at,o.fulfilled_at
  FROM public.orders o JOIN public.plans p ON p.id=o.plan_id
  WHERE o.customer_id=$1 ORDER BY o.created_at DESC,o.id DESC LIMIT 50`;

test('customer order records are session-bound and use strict order/plan column grants', {
  skip:!process.env.TEST_DATABASE_URL ||
    process.env.LWC_TENANT_READER_ROLE!=='lwc_ci_partner_reader',
  timeout:30000,
},async()=>{
  const parsed=new URL(process.env.TEST_DATABASE_URL);
  if(!['localhost','127.0.0.1'].includes(parsed.hostname)
      || parsed.pathname!=='/lightworld_connect_ci') {
    throw new Error('Order reader integration requires disposable loopback CI PostgreSQL.');
  }
  const pool=new pg.Pool({connectionString:process.env.TEST_DATABASE_URL,
    max:1,connectionTimeoutMillis:5000});
  const db=await pool.connect();
  let begun=false;
  try {
    await db.query('BEGIN');
    begun=true;
    const suffix=randomUUID().replaceAll('-','');
    const customers=[randomUUID(),randomUUID()];
    const tokens=[randomBytes(32).toString('hex'),randomBytes(32).toString('hex')];
    for(let i=0;i<customers.length;i++){
      await db.query(
        'INSERT INTO customers(id,email,display_name) VALUES ($1,$2,$3)',
        [customers[i],'order-history-'+i+'-'+suffix+'@example.invalid','Order Fixture '+i],
      );
      await db.query(
        `INSERT INTO customer_sessions(customer_id,token_hash,expires_at)
         VALUES($1,$2,now()+interval '2 days')`,
        [customers[i],tokens[i]],
      );
    }
    const supplierId=randomUUID();
    await db.query(
      "INSERT INTO suppliers(id,supplier_kind,display_name,status) VALUES($1,'esim',$2,'sandbox')",
      [supplierId,'Order Fixture Supplier '+suffix],
    );
    const orderIds=[],planIds=[];
    for(let i=0;i<2;i++){
      const planId=randomUUID(),orderId=randomUUID();
      planIds.push(planId);
      orderIds.push(orderId);
      await db.query(
        `INSERT INTO plans(id,sku,name,channel,price_pesewas,validity_seconds,supplier_id)
         VALUES($1,$2,$3,'esim',1200,3600,$4)`,
        [planId,'order-plan-'+i+'-'+suffix,'Private Plan '+i,supplierId],
      );
      await db.query(
        `INSERT INTO orders(id,customer_id,plan_id,idempotency_key,status,
          price_snapshot_pesewas,total_pesewas,quantity,payment_reference)
         VALUES($1,$2,$3,$4,'awaiting_payment',1200,1200,1,$5)`,
        [orderId,customers[i],planId,'order-key-'+i+'-'+suffix,
          'merchant-secret-'+i+'-'+suffix],
      );
    }
    // Unordered plan must never appear in this restricted session.
    const unownedPlan=randomUUID();
    await db.query(
      `INSERT INTO plans(id,sku,name,channel,price_pesewas,validity_seconds,supplier_id)
       VALUES($1,$2,'Unordered Confidential Plan','esim',1200,3600,$3)`,
      [unownedPlan,'unowned-'+suffix,supplierId],
    );
    // Even a locally "active" entitlement is NOT supplier confirmation.
    const entitlementIds=[randomUUID(),randomUUID()];
    for(let i=0;i<2;i++) {
      await db.query(
        `INSERT INTO entitlements(id,order_id,customer_id,plan_id,channel,status,
          supplier_reference)
         VALUES ($1,$2,$3,$4,'esim',$5,$6)`,
        [entitlementIds[i],orderIds[i],customers[i],planIds[i],
          i===0?'active':'pending','PRIVATE_SUPPLIER_REF_'+i+suffix],
      );
    }
    await db.query('SET LOCAL ROLE lwc_ci_partner_reader');
    const detailSql=`SELECT o.id,p.name AS plan_name,p.channel,o.status,o.quantity,
         o.total_pesewas::text AS total_pesewas,o.currency,
         o.created_at,o.paid_at,o.fulfilled_at
       FROM orders o JOIN plans p ON p.id=o.plan_id
       WHERE o.id=$1 AND o.customer_id=$2 LIMIT 1`;
    const linkedSql=`SELECT id,status,created_at
       FROM entitlements WHERE order_id=$1 AND customer_id=$2
         AND channel='esim' ORDER BY created_at DESC,id DESC LIMIT 1`;
    const permissions=await db.query(
      `SELECT
        has_column_privilege(current_user,'public.orders','id','SELECT') AS order_id,
        has_column_privilege(current_user,'public.orders','total_pesewas','SELECT') AS amount,
        has_column_privilege(current_user,'public.orders','idempotency_key','SELECT') AS secret_key,
        has_column_privilege(current_user,'public.orders','payment_reference','SELECT') AS payment_reference,
        has_column_privilege(current_user,'public.plans','name','SELECT') AS plan_name,
        has_column_privilege(current_user,'public.plans','channel','SELECT') AS plan_channel,
        has_column_privilege(current_user,'public.plans','supplier_id','SELECT') AS supplier_ref,
        has_column_privilege(current_user,'public.plans','price_pesewas','SELECT') AS plan_price`,
    );
    assert.deepEqual(permissions.rows[0],{
      order_id:true,amount:true,secret_key:false,payment_reference:false,
      plan_name:true,plan_channel:true,supplier_ref:false,plan_price:false,
    });
    assert.equal((await db.query(orderedPlansSql,[customers[0]])).rowCount,0,
      'Anonymous/unbound session must never read order records.');
    assert.equal((await db.query('SELECT id FROM plans')).rowCount,0,
      'Unbound restricted reader must not see any plans.');
    await db.query("SELECT set_config('lwc.session_hash',$1,true)",[tokens[0]]);
    const first=await db.query(orderedPlansSql,[customers[0]]);
    assert.equal(first.rowCount,1);
    assert.equal(first.rows[0].id,orderIds[0]);
    assert.equal(first.rows[0].plan_name,'Private Plan 0');
    assert.equal(first.rows[0].total_pesewas,'1200');
    assert.equal((await db.query(detailSql,[orderIds[0],customers[0]])).rowCount,1);
    assert.equal((await db.query(detailSql,[orderIds[1],customers[0]])).rowCount,0);
    assert.equal((await db.query(detailSql,[orderIds[0],customers[1]])).rowCount,0);
    const ownAccess=await db.query(linkedSql,[orderIds[0],customers[0]]);
    assert.equal(ownAccess.rowCount,1);
    assert.equal(ownAccess.rows[0].id,entitlementIds[0]);
    assert.equal(ownAccess.rows[0].status,'active');
    assert.equal((await db.query(linkedSql,[orderIds[1],customers[0]])).rowCount,0,
      'The signed-in account cannot see a linked entitlement for another order.');
    assert.equal((await db.query(orderedPlansSql,[customers[1]])).rowCount,0);
    const visiblePlans=await db.query('SELECT id FROM plans');
    assert.deepEqual(visiblePlans.rows.map(row=>row.id),[planIds[0]]);
    for(const query of [
      'SELECT payment_reference FROM orders',
      'SELECT idempotency_key FROM orders',
      'SELECT * FROM orders',
      'SELECT supplier_id FROM plans',
      'SELECT price_pesewas FROM plans',
      'SELECT * FROM plans',
      'SELECT supplier_reference FROM entitlements',
      'SELECT encrypted_activation_data FROM entitlements',
      'SELECT * FROM entitlements',
    ]){
      await db.query('SAVEPOINT denied_order_secret');
      await assert.rejects(db.query(query),e=>e.code==='42501',query);
      await db.query('ROLLBACK TO SAVEPOINT denied_order_secret');
    }
    await db.query('SAVEPOINT no_order_mutation');
    await assert.rejects(db.query(
      "UPDATE orders SET status='paid' WHERE id=$1",[orderIds[0]],
    ),e=>e.code==='42501'||e.code==='25006');
    await db.query('ROLLBACK TO SAVEPOINT no_order_mutation');
    await db.query("SELECT set_config('lwc.session_hash',$1,true)",[tokens[1]]);
    assert.deepEqual((await db.query(orderedPlansSql,[customers[1]])).rows.map(row=>row.id),[orderIds[1]]);
    assert.deepEqual((await db.query('SELECT id FROM plans')).rows.map(row=>row.id),[planIds[1]]);
    assert.equal((await db.query(detailSql,[orderIds[0],customers[1]])).rowCount,0);
    const secondAccess=await db.query(linkedSql,[orderIds[1],customers[1]]);
    assert.equal(secondAccess.rowCount,1);
    assert.equal(secondAccess.rows[0].id,entitlementIds[1]);
    assert.equal(secondAccess.rows[0].status,'pending');
    assert.equal((await db.query(linkedSql,[orderIds[0],customers[1]])).rowCount,0);
    await db.query("SELECT set_config('lwc.session_hash',$1,true)",[tokens[0]]);
    await db.query('RESET ROLE');
    await db.query('UPDATE customer_sessions SET revoked_at=now() WHERE token_hash=$1',[tokens[0]]);
    await db.query('SET LOCAL ROLE lwc_ci_partner_reader');
    assert.equal((await db.query(orderedPlansSql,[customers[0]])).rowCount,0,
      'Revocation must immediately end order visibility.');
    assert.equal((await db.query(detailSql,[orderIds[0],customers[0]])).rowCount,0);
    assert.equal((await db.query(linkedSql,[orderIds[0],customers[0]])).rowCount,0);
  } finally {
    if(begun)await db.query('ROLLBACK');
    db.release();
    await pool.end();
  }
});

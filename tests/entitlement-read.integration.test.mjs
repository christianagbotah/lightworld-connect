import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { sealEsimActivationData } from '../src/lib/esim-activation-vault.ts';

/**
 * Disposable PostgreSQL regression. Ensures an RLS tenant reader can see
 * only its own entitlement summary, never the supplier or activation secret.
 */
test('restricted entitlement reader enforces identity and denies eSIM secret columns', {
  skip: !process.env.TEST_DATABASE_URL ||
    process.env.LWC_TENANT_READER_ROLE !== 'lwc_ci_partner_reader',
  timeout: 30_000,
}, async () => {
  const url = new URL(process.env.TEST_DATABASE_URL);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) ||
      url.pathname !== '/lightworld_connect_ci') {
    throw new Error('Entitlement DB fixture requires an isolated loopback CI database.');
  }
  const pool = new pg.Pool({
    connectionString: process.env.TEST_DATABASE_URL,
    max: 1,
    connectionTimeoutMillis: 5000,
  });
  const db = await pool.connect();
  let inTransaction = false;
  try {
    await db.query('BEGIN');
    inTransaction = true;
    const suffix = randomUUID().replaceAll('-', '');
    const customerA = randomUUID(), customerB = randomUUID();
    const entitlementA = randomUUID(), entitlementB = randomUUID();
    const planId = randomUUID(), supplierId = randomUUID();
    const tokenA = randomBytes(32).toString('hex');
    const tokenB = randomBytes(32).toString('hex');
    const sessionRows = [
      [customerA, 'ent-a-'+suffix+'@example.invalid', 'Customer A'],
      [customerB, 'ent-b-'+suffix+'@example.invalid', 'Customer B'],
    ];
    for (const values of sessionRows) {
      await db.query('INSERT INTO customers(id,email,display_name) VALUES ($1,$2,$3)', values);
    }
    await db.query(
      `INSERT INTO customer_sessions(customer_id,token_hash,expires_at)
       VALUES ($1,$2,now()+interval '1 day'),($3,$4,now()+interval '1 day')`,
      [customerA, tokenA, customerB, tokenB],
    );
    await db.query(
      `INSERT INTO suppliers(id,supplier_kind,display_name,status)
       VALUES ($1,'esim',$2,'sandbox')`,
      [supplierId, 'Disposable Supplier '+suffix],
    );
    await db.query(
      `INSERT INTO plans(id,sku,name,channel,price_pesewas,validity_seconds,supplier_id)
       VALUES ($1,$2,'Disposable eSIM Plan','esim',1200,3600,$3)`,
      [planId,'entitlement-'+suffix,supplierId],
    );
    for (const [customerId, entitlementId, letter] of [
      [customerA, entitlementA, 'a'],
      [customerB, entitlementB, 'b'],
    ]) {
      const orderId = randomUUID();
      await db.query(
        `INSERT INTO orders(id,customer_id,plan_id,idempotency_key,price_snapshot_pesewas,total_pesewas)
         VALUES ($1,$2,$3,$4,1200,1200)`,
        [orderId,customerId,planId,'entitlement-'+letter+'-'+suffix],
      );
      const supplierReference = 'sandbox-'+letter+'-'+suffix;
      const encrypted = sealEsimActivationData(
        'LPA:1$fixture.example.invalid$TEST-SECRET-'+letter,
        { entitlementId, supplierReference }, 'ci_key_1', randomBytes(32),
      );
      await db.query(
        `INSERT INTO entitlements(id,order_id,customer_id,plan_id,channel,status,
          allocated_bytes,used_bytes,supplier_reference,encrypted_activation_data)
         VALUES ($1,$2,$3,$4,'esim','pending',1073741824,100,$5,$6)`,
        [entitlementId,orderId,customerId,planId,supplierReference,encrypted],
      );
    }
    await db.query('SET LOCAL ROLE lwc_ci_partner_reader');

    const privileges = await db.query(
      `SELECT
        has_column_privilege(current_user,'public.entitlements','id','SELECT') AS id_ok,
        has_column_privilege(current_user,'public.entitlements','used_bytes','SELECT') AS usage_ok,
        has_column_privilege(current_user,'public.entitlements','customer_id','SELECT') AS tenant_ok,
        has_column_privilege(current_user,'public.entitlements','encrypted_activation_data','SELECT') AS secret_leak,
        has_column_privilege(current_user,'public.entitlements','supplier_reference','SELECT') AS supplier_leak`,
    );
    assert.deepEqual(privileges.rows[0], {
      id_ok: true, usage_ok: true, tenant_ok: true,
      secret_leak: false, supplier_leak: false,
    });
    const query = `SELECT id,order_id,channel,status,allocated_bytes::text AS allocated_bytes,
        used_bytes::text AS used_bytes,starts_at,expires_at,created_at
      FROM entitlements WHERE customer_id=$1 ORDER BY created_at DESC,id DESC LIMIT 50`;

    assert.equal((await db.query(query,[customerA])).rowCount,0,
      'unbound session must see no records');
    await db.query("SELECT set_config('lwc.session_hash',$1,true)",[tokenA]);
    const owned = await db.query(query,[customerA]);
    assert.equal(owned.rowCount,1);
    assert.equal(owned.rows[0].id,entitlementA);
    assert.equal(owned.rows[0].allocated_bytes,'1073741824');
    assert.equal(owned.rows[0].used_bytes,'100');
    assert.equal((await db.query(query,[customerB])).rowCount,0,
      'valid session A cannot query customer B');
    for (const column of ['encrypted_activation_data','supplier_reference']) {
      await db.query('SAVEPOINT access_denied');
      await assert.rejects(
        db.query('SELECT '+column+' FROM entitlements WHERE id=$1',[entitlementA]),
        error=>error.code==='42501',
      );
      await db.query('ROLLBACK TO SAVEPOINT access_denied');
    }
    await db.query('SAVEPOINT star_denied');
    await assert.rejects(db.query('SELECT * FROM entitlements'),
      error=>error.code==='42501');
    await db.query('ROLLBACK TO SAVEPOINT star_denied');
    await db.query("SELECT set_config('lwc.session_hash',$1,true)",[tokenB]);
    const second = await db.query(query,[customerB]);
    assert.deepEqual(second.rows.map(row=>row.id),[entitlementB]);
    await db.query('SAVEPOINT cannot_mutate');
    await assert.rejects(db.query("UPDATE entitlements SET status='active' WHERE id=$1",[entitlementB]),
      error=>error.code==='42501'||error.code==='25006');
    await db.query('ROLLBACK TO SAVEPOINT cannot_mutate');
  } finally {
    if (inTransaction) await db.query('ROLLBACK');
    db.release();
    await pool.end();
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { addCiPaymentStage } from './ci-esim-payment-evidence.fixture.mjs';
import {
  enqueueOfflineEsimProvisioning as enqueue,
  leaseOfflineEsimProvisioning as lease,
  resolveOfflineEsimProvisioning as resolve,
} from '../src/lib/sandbox-esim-outbox.ts';

const enabled=process.env.CI==='true' &&
  process.env.LWC_ALLOW_CI_ESIM_OUTBOX==='yes' &&
  Boolean(process.env.TEST_DATABASE_URL);

test('CI-only sandbox eSIM queue is idempotent, serialized and never dispatches a provider', {
  skip:!enabled, timeout:30000,
}, async () => {
  const url=new URL(process.env.TEST_DATABASE_URL);
  assert.ok(['127.0.0.1','localhost'].includes(url.hostname));
  assert.equal(url.pathname,'/lightworld_connect_ci');
  const pool=new pg.Pool({connectionString:process.env.TEST_DATABASE_URL,
    max:1,connectionTimeoutMillis:5000});
  const db=await pool.connect();
  let started=false;
  try {
    await db.query('BEGIN');
    started=true;
    const suffix=randomUUID().replaceAll('-','');
    const customerId=randomUUID(), supplierId=randomUUID(), planId=randomUUID();
    const orderId=randomUUID();
    await db.query(
      'INSERT INTO customers(id,email,display_name) VALUES ($1,$2,$3)',
      [customerId,'prov-'+suffix+'@example.invalid','Disposable CI Customer'],
    );
    await db.query(
      `INSERT INTO suppliers(id,supplier_kind,display_name,status)
       VALUES ($1,'esim',$2,'sandbox')`,
      [supplierId,'Disposable eSIM '+suffix],
    );
    await db.query(
      `INSERT INTO plans(id,sku,name,channel,price_pesewas,validity_seconds,supplier_id)
       VALUES ($1,$2,'Sandbox eSIM fixture','esim',100,3600,$3)`,
      [planId,'outbox-'+suffix,supplierId],
    );
    await db.query(
      `INSERT INTO orders(id,customer_id,plan_id,idempotency_key,status,
        price_snapshot_pesewas,total_pesewas)
       VALUES ($1,$2,$3,$4,'awaiting_payment',100,100)`,
      [orderId,customerId,planId,'outbox-fixture-'+suffix],
    );
    const key='lwc-ci-'+suffix;
    await assert.rejects(enqueue(db,orderId,supplierId,key), /paid-order sandbox/);
    assert.equal((await db.query('SELECT id FROM provider_operations WHERE order_id=$1',[orderId])).rowCount,0);

    // This flag is intentionally set only in the disposable CI transaction;
    // it is not real payment, settlement evidence or commercial authorization.
    await db.query("UPDATE orders SET status='paid' WHERE id=$1",[orderId]);
    // A quantity-two order has one order ID but needs two independently
    // identified provision items; the current queue MUST refuse it.
    await db.query('UPDATE orders SET quantity=2,total_pesewas=200 WHERE id=$1',[orderId]);
    await assert.rejects(enqueue(db,orderId,supplierId,key), /paid-order sandbox/);
    assert.equal((await db.query('SELECT id FROM provider_operations WHERE order_id=$1',[orderId])).rowCount,0);
    // The database trigger must also reject a direct SQL bypass of the app.
    await db.query('SAVEPOINT multi_unit_bypass');
    const bypassOperation=randomUUID();
    await db.query(
      "INSERT INTO provider_operations(id,order_id,supplier_id,operation_kind,idempotency_key) VALUES ($1,$2,$3,'provision',$4)",
      [bypassOperation,orderId,supplierId,'lwc-ci-'+randomUUID().replaceAll('-','')],
    );
    await assert.rejects(db.query(
      "INSERT INTO outbox_messages(aggregate_type,aggregate_id,event_type,payload) VALUES ('provider_operation',$1,'esim.provision.requested','{}'::jsonb)",
      [bypassOperation],
    ),error=>error.code==='23514');
    await db.query('ROLLBACK TO SAVEPOINT multi_unit_bypass');

    // A quantity-one order must also preserve its unit amount snapshot.
    await db.query('UPDATE orders SET quantity=1,total_pesewas=99 WHERE id=$1',[orderId]);
    await assert.rejects(enqueue(db,orderId,supplierId,key), /paid-order sandbox/);
    await db.query('UPDATE orders SET total_pesewas=100 WHERE id=$1',[orderId]);
    // Structural "paid" is NOT evidence: refuse the application path,
    // direct SQL outbox insertion, and partial/wrong synthetic evidence.
    await assert.rejects(enqueue(db,orderId,supplierId,key),/paid-order sandbox/);
    await db.query('SAVEPOINT no_payment_proof_bypass');
    const unverifiedOperation=randomUUID();
    await db.query(
      "INSERT INTO provider_operations(id,order_id,supplier_id,operation_kind,idempotency_key) VALUES ($1,$2,$3,'provision',$4)",
      [unverifiedOperation,orderId,supplierId,'lwc-ci-'+randomUUID().replaceAll('-','')],
    );
    await assert.rejects(db.query(
      "INSERT INTO outbox_messages(aggregate_type,aggregate_id,event_type,payload) VALUES ('provider_operation',$1,'esim.provision.requested','{}'::jsonb)",
      [unverifiedOperation],
    ),error=>error.code==='23514');
    await db.query('ROLLBACK TO SAVEPOINT no_payment_proof_bypass');

    await db.query('SAVEPOINT evidence_amount_mismatch');
    await assert.rejects(db.query(
      `INSERT INTO ci_esim_payment_evidence
       (order_id,evidence_kind,event_id,amount_pesewas,currency)
       VALUES ($1,'ci_callback',$2,101,'GHS')`,
      [orderId,randomUUID()],
    ),error=>error.code==='23514');
    await db.query('ROLLBACK TO SAVEPOINT evidence_amount_mismatch');

    await addCiPaymentStage(db,orderId,'ci_callback');
    await assert.rejects(enqueue(db,orderId,supplierId,key),/paid-order sandbox/);
    await addCiPaymentStage(db,orderId,'ci_provider_lookup');
    await assert.rejects(enqueue(db,orderId,supplierId,key),/paid-order sandbox/);
    await addCiPaymentStage(db,orderId,'ci_statement_match');
    assert.equal((await db.query(
      'SELECT public.lwc_ci_esim_payment_evidence_complete($1) AS complete',
      [orderId],
    )).rows[0].complete,true);

    // Evidence immutability applies BEFORE an outbox event exists.
    await db.query('SAVEPOINT proof_snapshot_immutability');
    await assert.rejects(db.query(
      "UPDATE orders SET total_pesewas=101 WHERE id=$1",[orderId],
    ),error=>error.code==='23514');
    await db.query('ROLLBACK TO SAVEPOINT proof_snapshot_immutability');
    await db.query('SAVEPOINT proof_mutation');
    await assert.rejects(db.query(
      "UPDATE ci_esim_payment_evidence SET amount_pesewas=101 WHERE order_id=$1",
      [orderId],
    ),error=>error.code==='55000');
    await db.query('ROLLBACK TO SAVEPOINT proof_mutation');
    await db.query('SAVEPOINT proof_delete');
    await assert.rejects(db.query(
      "DELETE FROM ci_esim_payment_evidence WHERE order_id=$1",[orderId],
    ),error=>error.code==='55000');
    await db.query('ROLLBACK TO SAVEPOINT proof_delete');
    await db.query('SAVEPOINT proof_duplicate');
    await assert.rejects(db.query(
      `INSERT INTO ci_esim_payment_evidence
       (order_id,evidence_kind,event_id,amount_pesewas,currency)
       VALUES ($1,'ci_callback',$2,100,'GHS')`,[orderId,randomUUID()],
    ),error=>error.code==='23505');
    await db.query('ROLLBACK TO SAVEPOINT proof_duplicate');

    const first=await enqueue(db,orderId,supplierId,key);
    const again=await enqueue(db,orderId,supplierId,key);
    assert.deepEqual({
      operationId:first.operationId,outboxId:first.outboxId,
    },{
      operationId:again.operationId,outboxId:again.outboxId,
    });
    assert.equal(first.replayed,false);
    assert.equal(again.replayed,true);
    for (const safety of [first,again]) {
      assert.equal(safety.labOnly,true);
      assert.equal(safety.providerRequestSent,false);
      assert.equal(safety.activated,false);
      assert.equal(safety.billed,false);
    }
    assert.equal((await db.query(
      'SELECT count(*)::int AS count FROM provider_operations WHERE order_id=$1',[orderId]
    )).rows[0].count,1);
    const persisted=await db.query(
      `SELECT state,payload,delivery_attempts,lease_token,leased_until
       FROM outbox_messages WHERE id=$1`,[first.outboxId]);
    assert.equal(persisted.rows[0].state,'pending');
    assert.deepEqual(persisted.rows[0].payload,{});
    assert.equal(persisted.rows[0].delivery_attempts,0);
    assert.equal(persisted.rows[0].lease_token,null);

    // Paid-order snapshots cannot be retroactively changed while provision
    // intent exists, even if the outbox has not yet been leased.
    for (const [column,value] of [
      ['quantity',2],['total_pesewas',200],['price_snapshot_pesewas',99],
    ]) {
      await db.query('SAVEPOINT snapshot_mutation');
      await assert.rejects(db.query(
        `UPDATE orders SET ${column}=$1 WHERE id=$2`,[value,orderId],
      ),error=>error.code==='23514');
      await db.query('ROLLBACK TO SAVEPOINT snapshot_mutation');
    }
    const frozen=await db.query(
      'SELECT quantity,price_snapshot_pesewas,total_pesewas FROM orders WHERE id=$1',
      [orderId],
    );
    assert.equal(frozen.rows[0].quantity,1);
    assert.equal(frozen.rows[0].price_snapshot_pesewas,'100');
    assert.equal(frozen.rows[0].total_pesewas,'100');

    // Distinct idempotency keys cannot cause an initial duplicate provision.
    await db.query('SAVEPOINT duplicate_initial_provision');
    await assert.rejects(enqueue(db,orderId,supplierId,'lwc-ci-'+randomUUID().replaceAll('-','')),
      error=>error.code==='23505');
    await db.query('ROLLBACK TO SAVEPOINT duplicate_initial_provision');

    // Payloads carrying activation information must never enter this outbox.
    await db.query('SAVEPOINT secret_injection');
    await assert.rejects(db.query(
      `INSERT INTO outbox_messages(aggregate_type,aggregate_id,event_type,payload)
       VALUES ('provider_operation',$1,'esim.provision.requested',$2::jsonb)`,
      [first.operationId,JSON.stringify({activationCode:'UNSAFE_TEST_SECRET'})],
    ),error=>error.code==='23514');
    await db.query('ROLLBACK TO SAVEPOINT secret_injection');

    // A supplier disabled before dispatch must not be claimable.
    await db.query("UPDATE suppliers SET status='disabled' WHERE id=$1",[supplierId]);
    assert.equal(await lease(db),null);
    await db.query("UPDATE suppliers SET status='sandbox' WHERE id=$1",[supplierId]);
    // A refund/cancellation after enqueuing suppresses a pending claim.
    await db.query("UPDATE orders SET status='refunded' WHERE id=$1",[orderId]);
    assert.equal(await lease(db),null);
    await db.query('SAVEPOINT paid_required');
    await assert.rejects(db.query(
      `INSERT INTO outbox_messages(aggregate_type,aggregate_id,event_type,payload)
       VALUES ('provider_operation',$1,'esim.provision.requested','{}'::jsonb)`,
      [first.operationId],
    ),error=>error.code==='23514');
    await db.query('ROLLBACK TO SAVEPOINT paid_required');
    await db.query("UPDATE orders SET status='paid' WHERE id=$1",[orderId]);

    // Leases without both a token and expiry are invalid at SQL level.
    await db.query('SAVEPOINT invalid_lease');
    await assert.rejects(db.query(
      "UPDATE outbox_messages SET state='leased' WHERE id=$1",[first.outboxId]),
      error=>error.code==='23514');
    await db.query('ROLLBACK TO SAVEPOINT invalid_lease');

    // Claimed leases cannot be simultaneously claimed again.
    const claimed=await lease(db);
    assert.equal(claimed?.outboxId,first.outboxId);
    assert.equal(claimed?.operationId,first.operationId);
    assert.equal(claimed?.attempt,1);
    assert.equal(claimed?.labOnly,true);
    assert.equal(claimed?.providerRequestSent,false);
    assert.match(claimed?.leaseToken ?? '', /^[0-9a-f-]{36}$/);
    assert.equal(await lease(db),null);
    const leased=await db.query(
      'SELECT state,lease_token,leased_until,delivery_attempts FROM outbox_messages WHERE id=$1',
      [first.outboxId],
    );
    assert.equal(leased.rows[0].state,'leased');
    assert.equal(leased.rows[0].delivery_attempts,1);
    assert.equal(leased.rows[0].lease_token,claimed.leaseToken);
    assert.ok(leased.rows[0].leased_until instanceof Date);
    // Even an elapsed lease cannot auto-reissue an ambiguous provider request.
    await db.query("UPDATE outbox_messages SET leased_until=now()-interval '1 minute' WHERE id=$1",
      [first.outboxId]);
    assert.equal(await lease(db),null);
    await assert.rejects(resolve(db,first.outboxId,first.operationId,
      claimed.leaseToken,'mock_ack'),/Stale, expired/);
    // Direct SQL insertion without a valid lease fails at the database guard,
    // independent of the CI-only TypeScript helper.
    await db.query('SAVEPOINT forged_resolution');
    await assert.rejects(db.query(
      `INSERT INTO sandbox_esim_resolution_events
       (outbox_id,operation_id,lease_token,simulation_result,reason_code)
       VALUES($1,$2,$3,'mock_ack','CI_MOCK_ACK')`,
      [first.outboxId,first.operationId,randomUUID()],
    ),error=>error.code==='23514');
    await db.query('ROLLBACK TO SAVEPOINT forged_resolution');
    // Simulate the lease not having expired. This is still a rolled-back,
    // no-provider CI transaction, never a real remote response.
    await db.query(
      "UPDATE outbox_messages SET leased_until=now()+interval '30 seconds' WHERE id=$1",
      [first.outboxId],
    );
    await assert.rejects(resolve(db,first.outboxId,first.operationId,
      randomUUID(),'mock_ack'),/Stale, expired/);
    const closed=await resolve(db,first.outboxId,first.operationId,
      claimed.leaseToken,'mock_ack');
    assert.equal(closed.replayed,false);
    assert.equal(closed.labOnly,true);
    assert.equal(closed.simulationResult,'mock_ack');
    assert.equal(closed.operationState,'ambiguous');
    assert.equal(closed.outboxState,'dead_letter');
    assert.equal(closed.activated,false);
    assert.equal(closed.providerRequestSent,false);
    assert.equal(closed.entitlementCreated,false);
    assert.equal(closed.retryScheduled,false);
    assert.equal(closed.billed,false);
    const identical=await resolve(db,first.outboxId,first.operationId,
      claimed.leaseToken,'mock_ack');
    assert.equal(identical.replayed,true);
    await assert.rejects(resolve(db,first.outboxId,first.operationId,
      claimed.leaseToken,'mock_nak'),/already exists for a different lease/);
    await assert.rejects(resolve(db,first.outboxId,first.operationId,
      randomUUID(),'mock_ack'),/already exists for a different lease/);
    const resolution=await db.query(
      `SELECT simulation_result,reason_code,lease_token
       FROM sandbox_esim_resolution_events WHERE outbox_id=$1`,
      [first.outboxId],
    );
    assert.equal(resolution.rowCount,1);
    assert.equal(resolution.rows[0].simulation_result,'mock_ack');
    assert.equal(resolution.rows[0].reason_code,'CI_MOCK_ACK');
    assert.equal(resolution.rows[0].lease_token,claimed.leaseToken);
    const deadLetter=await db.query(
      'SELECT state,lease_token,leased_until,last_error_code FROM outbox_messages WHERE id=$1',
      [first.outboxId],
    );
    assert.equal(deadLetter.rows[0].state,'dead_letter');
    assert.equal(deadLetter.rows[0].lease_token,null);
    assert.equal(deadLetter.rows[0].leased_until,null);
    assert.equal(deadLetter.rows[0].last_error_code,'CI_MOCK_ACK');
    assert.equal(await lease(db),null);
    await db.query('SAVEPOINT mutate_resolution');
    await assert.rejects(db.query(
      "UPDATE sandbox_esim_resolution_events SET reason_code='CI_UNKNOWN' WHERE outbox_id=$1",
      [first.outboxId],
    ),error=>error.code==='55000');
    await db.query('ROLLBACK TO SAVEPOINT mutate_resolution');
    await db.query('SAVEPOINT delete_resolution');
    await assert.rejects(db.query(
      'DELETE FROM sandbox_esim_resolution_events WHERE outbox_id=$1',
      [first.outboxId],
    ),error=>error.code==='55000');
    await db.query('ROLLBACK TO SAVEPOINT delete_resolution');
    const operation=await db.query('SELECT state FROM provider_operations WHERE id=$1',[first.operationId]);
    assert.equal(operation.rows[0].state,'ambiguous');
    const order=await db.query('SELECT status FROM orders WHERE id=$1',[orderId]);
    assert.equal(order.rows[0].status,'paid');
    assert.equal((await db.query('SELECT count(*)::int AS count FROM entitlements WHERE order_id=$1',[orderId])).rows[0].count,0);
  } finally {
    if (started) await db.query('ROLLBACK');
    db.release();
    await pool.end();
  }
});

test('CI gate refuses offline queue outside explicitly enabled disposable CI', async () => {
  if (enabled) return;
  await assert.rejects(
    enqueue({},randomUUID(),randomUUID(),'lwc-ci-'+randomUUID().replaceAll('-','')),
    /CI loopback-only|unavailable/,
  );
});

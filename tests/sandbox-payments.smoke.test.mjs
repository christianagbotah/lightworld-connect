import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import pg from 'pg';

const origin = process.env.SMOKE_BASE_URL;
const database = process.env.TEST_DATABASE_URL;
const key = process.env.PAYMENT_SANDBOX_SIGNING_KEY;
const reversalKey = process.env.PAYMENT_SANDBOX_REVERSAL_SIGNING_KEY;

test('loopback signed sandbox payment lifecycle denies spoofing, double credits and mismatches', {
  skip: !origin || !database || !key || !reversalKey,
  timeout: 120_000,
}, async () => {
  const app = new URL(origin);
  const db = new URL(database);
  if (app.protocol !== 'http:' || !['localhost','127.0.0.1'].includes(app.hostname)
      || !['localhost','127.0.0.1'].includes(db.hostname)) {
    throw new Error('Payment sandbox regression requires isolated loopback application and database.');
  }
  const pool = new pg.Pool({ connectionString: database, max: 1 });
  const suffix = randomUUID();
  const password = 'Internal Sandbox Integration Password 2026!';

  async function request(path, { method = 'GET', cookie, payload, originHeader = true, headers: extraHeaders } = {}) {
    const headers = { ...(extraHeaders || {}) };
    if (originHeader) headers.Origin = origin;
    if (cookie) headers.Cookie = cookie;
    if (payload !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(new URL(path,origin), {
      method, headers, cache: 'no-store',
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    });
    return { status: response.status, body: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  const sandboxEndpoint = '/api/internal/sandbox-payments/webhook';
  async function callback(event, { corruptSignature = false, secondsAgo = 0 } = {}) {
    const raw = JSON.stringify(event);
    const seconds = Math.floor(Date.now()/1000)-secondsAgo;
    const computed = createHmac('sha256',key).update(String(seconds)).update('.').update(raw).digest('hex');
    return await request(sandboxEndpoint, {
      method: 'POST', payload: event,
      originHeader: false,
      headers: {
        'x-lwc-sandbox-timestamp': String(seconds),
        'x-lwc-sandbox-signature': corruptSignature ? '0'.repeat(64) : computed,
      },
    });
  }
  const reversalPath='/api/internal/sandbox-payments/reversal';
  async function sendReversal(event,{badSignature=false,stale=false,paymentKey=false}={}) {
    const raw=JSON.stringify(event);
    const stamp=String(Math.floor(Date.now()/1000)-(stale?901:0));
    const signingKey=paymentKey?key:reversalKey;
    const signature=createHmac('sha256',signingKey).update(stamp).update('.').update(raw).digest('hex');
    return request(reversalPath,{method:'POST',payload:event,originHeader:false,headers:{
      'x-lwc-reversal-timestamp':stamp,
      'x-lwc-reversal-signature':badSignature?'0'.repeat(64):signature,
    }});
  }
  async function register(label) {
    const email = 'sandbox-' + label + '-' + suffix + '@example.invalid';
    const r = await request('/api/auth/register', {
      method: 'POST', payload: { email, password, displayName: label + ' Sandbox Customer' },
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return { email, cookie: r.cookie, id: r.body.account.id };
  }

  try {
    assert.equal((await request('/api/account/sandbox-checkouts')).status, 401);
    const a = await register('owner');
    const b = await register('outsider');

    const savedQuote = await request('/api/account/quotes', {
      method: 'POST', cookie: a.cookie,
      payload: { idempotencyKey: randomUUID(), planId: 'wifi-day', hotspotId: 'pilot-accra-a', quantity: 2 },
    });
    assert.equal(savedQuote.status, 201, JSON.stringify(savedQuote.body));
    const quoteId = savedQuote.body.quote.id;

    const keyA = randomUUID();
    const input = { quoteId, idempotencyKey: keyA, price: 0, status: 'paid', customerId: b.id };
    assert.equal((await request('/api/account/sandbox-checkouts', {
      method: 'POST', cookie: a.cookie, payload: input,
    })).status, 403, 'Unverified email must not initiate sandbox payment test.');

    await pool.query('UPDATE customers SET email_verified_at=now() WHERE id=$1', [a.id]);
    await pool.query('UPDATE customers SET email_verified_at=now() WHERE id=$1', [b.id]);
    assert.equal((await request('/api/account/sandbox-checkouts', {
      method: 'POST', cookie: a.cookie, payload: input, originHeader: false,
    })).status, 403);

    const first = await request('/api/account/sandbox-checkouts', {
      method: 'POST', cookie: a.cookie, payload: input,
    });
    assert.equal(first.status, 201,JSON.stringify(first.body));
    assert.equal(first.body.testOnly,true);
    assert.equal(first.body.realPayment,false);
    assert.equal(first.body.entitlementIssued,false);
    assert.equal(first.body.intent.provider,'internal_test');
    assert.equal(first.body.intent.status,'awaiting_test_confirmation');
    assert.equal(first.body.intent.amountPesewas,2400);
    assert.equal(first.body.intent.currency,'GHS');
    const intentId = first.body.intent.id;

    const replay = await request('/api/account/sandbox-checkouts', {
      method: 'POST', cookie: a.cookie, payload: input,
    });
    assert.equal(replay.status,200);
    assert.equal(replay.body.replayed,true);
    assert.equal(replay.body.intent.id,intentId);

    const sameQuoteNewKey = await request('/api/account/sandbox-checkouts', {
      method: 'POST', cookie: a.cookie, payload: { quoteId, idempotencyKey: randomUUID() },
    });
    assert.equal(sameQuoteNewKey.status,200);
    assert.equal(sameQuoteNewKey.body.intent.id,intentId);

    assert.equal((await request('/api/account/sandbox-checkouts', {
      method: 'POST', cookie: b.cookie, payload: input,
    })).status,404);
    assert.deepEqual((await request('/api/account/sandbox-checkouts', { cookie: b.cookie })).body.checkouts,[]);

    const secondQuote = await request('/api/account/quotes', {
      method: 'POST', cookie: a.cookie,
      payload: { idempotencyKey: randomUUID(), planId: 'esim-starter', quantity: 1 },
    });
    assert.equal(secondQuote.status,201);
    const conflicting = await request('/api/account/sandbox-checkouts', {
      method: 'POST', cookie: a.cookie,
      payload: { quoteId: secondQuote.body.quote.id, idempotencyKey: keyA },
    });
    assert.equal(conflicting.status,409);

    const event = {
      eventId: randomUUID(), intentId, result: 'confirmed',
      amountPesewas: 2400, currency: 'GHS', providerReference: 'test_'+randomUUID().replaceAll('-',''),
    };

    assert.equal((await request(sandboxEndpoint, {
      method: 'POST', payload: event, originHeader: false,
    })).status,401,'Unsigned callbacks must be rejected.');
    assert.equal((await callback(event,{ corruptSignature: true })).status,401);
    assert.equal((await callback(event,{ secondsAgo: 600 })).status,401);

    const mismatch = { ...event, eventId: randomUUID(), amountPesewas: 2300 };
    const wrongAmount = await callback(mismatch);
    assert.equal(wrongAmount.status,200);
    assert.equal(wrongAmount.body.decision,'rejected_mismatch');
    assert.equal(wrongAmount.body.status,'awaiting_test_confirmation');
    assert.equal((await callback(mismatch)).body.replayed,true);
    assert.equal((await callback({ ...mismatch, amountPesewas: 2400 })).status,409,
      'An event ID must never be reused for a different payload.');

    const accepted = await callback(event);
    assert.equal(accepted.status,200,JSON.stringify(accepted.body));
    assert.equal(accepted.body.decision,'applied');
    assert.equal(accepted.body.status,'test_confirmed');
    assert.equal(accepted.body.realPayment,false);
    assert.equal(accepted.body.entitlementIssued,false);
    const duplicate = await callback(event);
    assert.equal(duplicate.status,200);
    assert.equal(duplicate.body.replayed,true);

    const balanced = await pool.query(
      `SELECT j.id,j.amount_pesewas,j.currency,
        count(e.id)::int AS lines,
        sum(e.amount_pesewas) FILTER(WHERE e.side='debit') AS debit,
        sum(e.amount_pesewas) FILTER(WHERE e.side='credit') AS credit
        FROM sandbox_test_ledger_journals j
        JOIN sandbox_test_ledger_entries e ON e.journal_id=j.id
        WHERE j.intent_id=$1 GROUP BY j.id`,[intentId],
    );
    assert.equal(balanced.rowCount,1);
    assert.equal(balanced.rows[0].lines,2);
    assert.equal(balanced.rows[0].amount_pesewas,'2400');
    assert.equal(balanced.rows[0].debit,'2400');
    assert.equal(balanced.rows[0].credit,'2400');
    assert.equal(balanced.rows[0].currency,'GHS');
    const journalId=balanced.rows[0].id;
    // A confirmed checkout, signed event and ledger cannot be rewritten after
    // posting. This prevents a privileged application bug from changing the
    // source facts while retaining a seemingly balanced journal.
    await assert.rejects(pool.query(
      'UPDATE sandbox_payment_intents SET amount_pesewas=1 WHERE id=$1',
      [intentId],
    ),error=>error.code==='55000');
    await assert.rejects(pool.query(
      "UPDATE sandbox_payment_intents SET status='test_rejected' WHERE id=$1",
      [intentId],
    ),error=>error.code==='55000');
    await assert.rejects(pool.query(
      'DELETE FROM sandbox_payment_intents WHERE id=$1',[intentId],
    ),error=>error.code==='55000');
    await assert.rejects(pool.query(
      "UPDATE sandbox_payment_events SET result='rejected' WHERE event_id=$1",
      [event.eventId],
    ),error=>error.code==='55000');
    await assert.rejects(pool.query(
      'DELETE FROM sandbox_payment_events WHERE event_id=$1',[event.eventId],
    ),error=>error.code==='55000');
    // The test journal is strictly append-only for non-privileged operations.
    await assert.rejects(pool.query(
      'UPDATE sandbox_test_ledger_entries SET amount_pesewas=1 WHERE journal_id=$1',
      [journalId],
    ),error=>error.code==='55000');
    await assert.rejects(pool.query(
      'DELETE FROM sandbox_test_ledger_journals WHERE id=$1',[journalId],
    ),error=>error.code==='55000');

    const reversalEvent={
      eventId:randomUUID(),originalJournalId:journalId,amountPesewas:2400,
      currency:'GHS',reason:'Full simulated reversal after laboratory accounting verification.',
    };
    assert.equal((await request(reversalPath,{method:'POST',payload:reversalEvent,
      originHeader:false})).status,401,'Unsigned reversal must fail');
    assert.equal((await sendReversal(reversalEvent,{badSignature:true})).status,401);
    assert.equal((await sendReversal(reversalEvent,{stale:true})).status,401);
    assert.equal((await sendReversal(reversalEvent,{paymentKey:true})).status,401,
      'The confirmation signing key must not authorize a reversal');
    assert.equal((await sendReversal({...reversalEvent,reason:'short'})).status,400);
    assert.equal((await sendReversal({...reversalEvent,amountPesewas:2300})).status,409);
    assert.equal((await sendReversal({...reversalEvent,originalJournalId:randomUUID()})).status,404);

    const concurrentReversals=await Promise.all(
      Array.from({length:6},()=>sendReversal(reversalEvent)),
    );
    assert.equal(concurrentReversals.every(x=>x.status===200),true,
      JSON.stringify(concurrentReversals));
    assert.equal(concurrentReversals.filter(x=>!x.body.replayed).length,1);
    assert.equal(concurrentReversals.filter(x=>x.body.replayed).length,5);
    const reversalId=concurrentReversals[0].body.reversalId;
    assert.equal(concurrentReversals.every(x=>x.body.reversalId===reversalId),true);
    assert.equal(concurrentReversals[0].body.realRefund,false);
    assert.equal(concurrentReversals[0].body.commercialPaymentAffected,false);
    assert.equal(concurrentReversals[0].body.originalPaymentUnchanged,true);
    assert.equal((await sendReversal({...reversalEvent,reason:reversalEvent.reason+' changed'})).status,409);
    assert.equal((await sendReversal({...reversalEvent,eventId:randomUUID()})).status,409,
      'One original journal permits no more than one full synthetic reversal');

    const reversed=await pool.query(
      `SELECT r.id,r.amount_pesewas,count(e.id)::int AS lines,
        sum(e.amount_pesewas) FILTER(WHERE side='debit') AS debits,
        sum(e.amount_pesewas) FILTER(WHERE side='credit') AS credits
        FROM sandbox_test_reversals r JOIN sandbox_test_reversal_entries e ON e.reversal_id=r.id
        WHERE r.original_journal_id=$1 GROUP BY r.id`,[journalId],
    );
    assert.equal(reversed.rowCount,1);
    assert.equal(reversed.rows[0].lines,2);
    assert.equal(reversed.rows[0].amount_pesewas,'2400');
    assert.equal(reversed.rows[0].debits,'2400');
    assert.equal(reversed.rows[0].credits,'2400');
    assert.equal((await pool.query('SELECT status FROM sandbox_payment_intents WHERE id=$1',
      [intentId])).rows[0].status,'test_confirmed','The original audit fact remains confirmed');
    await assert.rejects(pool.query(
      'DELETE FROM sandbox_test_reversals WHERE id=$1',[reversalId],
    ),e=>e.code==='55000');
    await assert.rejects(pool.query(
      'UPDATE sandbox_test_reversal_entries SET amount_pesewas=1 WHERE reversal_id=$1',
      [reversalId],
    ),e=>e.code==='55000');

    const contradiction = await callback({
      ...event, eventId: randomUUID(), result: 'rejected',
      providerReference: 'test_'+randomUUID().replaceAll('-',''),
    });
    assert.equal(contradiction.status,200);
    assert.equal(contradiction.body.decision,'ignored_final');
    assert.equal(contradiction.body.status,'test_confirmed');

    const history = await request('/api/account/sandbox-checkouts', { cookie: a.cookie });
    assert.equal(history.status,200);
    assert.equal(history.body.checkouts.length,1);
    assert.equal(history.body.checkouts[0].status,'test_confirmed');
    assert.equal(history.body.checkouts[0].testReversed,true);
    assert.equal(Number.isNaN(Date.parse(history.body.checkouts[0].testReversedAt)),false);
    assert.equal(history.body.checkouts[0].realPayment,false);
    const outsiderAfterReversal=await request('/api/account/sandbox-checkouts',{
      cookie:b.cookie,
    });
    assert.equal(outsiderAfterReversal.status,200);
    assert.deepEqual(outsiderAfterReversal.body.checkouts,[],
      'Another account must never see the test reversal timestamp.');


    const invoiceCount = await pool.query('SELECT count(*)::int AS count FROM orders WHERE customer_id=$1',[a.id]);
    const entitlementCount = await pool.query('SELECT count(*)::int AS count FROM entitlements WHERE customer_id=$1',[a.id]);
    const webhookCount = await pool.query('SELECT count(*)::int AS count FROM payment_events');
    const sandboxEvents = await pool.query('SELECT decision FROM sandbox_payment_events WHERE intent_id=$1 ORDER BY received_at,id',[intentId]);
    assert.equal(invoiceCount.rows[0].count,0);
    assert.equal(entitlementCount.rows[0].count,0);
    assert.equal(webhookCount.rows[0].count,0);
    assert.equal(sandboxEvents.rows.length,3);
    assert.deepEqual(sandboxEvents.rows.map(e=>e.decision).sort(),['applied','ignored_final','rejected_mismatch']);

    // A distinct checkout rejected by the signed simulator must not create
    // any fake credit or balanced journal, even after a later contradictory event.
    const secondIntentResponse=await request('/api/account/sandbox-checkouts',{
      method:'POST',cookie:a.cookie,payload:{
        quoteId:secondQuote.body.quote.id,idempotencyKey:randomUUID(),
      },
    });
    assert.equal(secondIntentResponse.status,201,JSON.stringify(secondIntentResponse.body));
    const rejectedIntentId=secondIntentResponse.body.intent.id;
    const rejectedEvent={
      ...event,eventId:randomUUID(),intentId:rejectedIntentId,
      result:'rejected',amountPesewas:3500,providerReference:'test_'+randomUUID().replaceAll('-',''),
    };
    assert.equal(secondIntentResponse.body.intent.amountPesewas,3500);
    const rejection=await callback(rejectedEvent);
    assert.equal(rejection.status,200,JSON.stringify(rejection.body));
    assert.equal(rejection.body.decision,'applied');
    assert.equal(rejection.body.status,'test_rejected');
    const rejectedHistory=await request('/api/account/sandbox-checkouts',{cookie:a.cookie});
    const rejectedCheckout=rejectedHistory.body.checkouts.find(c=>c.id===rejectedIntentId);
    assert.equal(rejectedCheckout.testReversed,false);
    assert.equal(rejectedCheckout.testReversedAt,null);

    await assert.rejects(pool.query(
      "UPDATE sandbox_payment_intents SET status='awaiting_test_confirmation' WHERE id=$1",
      [rejectedIntentId],
    ),error=>error.code==='55000');
    const lateConfirmation=await callback({...rejectedEvent,eventId:randomUUID(),
      result:'confirmed',providerReference:'test_'+randomUUID().replaceAll('-','')});
    assert.equal(lateConfirmation.status,200);
    assert.equal(lateConfirmation.body.decision,'ignored_final');
    const reusedEvent=await callback({...event,intentId:rejectedIntentId});
    assert.equal(reusedEvent.status,409,'Global sandbox event UUID must not be reusable across intents.');

    assert.equal((await sendReversal({
      ...reversalEvent,eventId:randomUUID(),originalJournalId:randomUUID(),
    })).status,404);
    const noRejectedJournal=await pool.query(
      'SELECT count(*)::int AS count FROM sandbox_test_ledger_journals WHERE intent_id=$1',
      [rejectedIntentId],
    );
    assert.equal(noRejectedJournal.rows[0].count,0);
    const onlyOneJournal=await pool.query(
      'SELECT count(*)::int AS count FROM sandbox_test_ledger_journals WHERE intent_id IN ($1,$2)',
      [intentId,rejectedIntentId],
    );
    assert.equal(onlyOneJournal.rows[0].count,1);
    const rejectedEventDb=await pool.query(
      'SELECT id FROM sandbox_payment_events WHERE event_id=$1',[rejectedEvent.eventId],
    );
    assert.equal(rejectedEventDb.rowCount,1);
    // The deferred ledger constraint must prevent an orphan or false receipt
    // without both balanced lines AND a confirmed, applied source event.
    const invalidJournal=await pool.connect();
    try {
      await invalidJournal.query('BEGIN');
      await invalidJournal.query(
        `INSERT INTO sandbox_test_ledger_journals
         (intent_id,sandbox_event_id,amount_pesewas,currency)
         VALUES ($1,$2,3500,'GHS')`,
        [rejectedIntentId,rejectedEventDb.rows[0].id],
      );
      await assert.rejects(invalidJournal.query('COMMIT'),e=>e.code==='23514');
    } finally {
      await invalidJournal.query('ROLLBACK').catch(()=>{});
      invalidJournal.release();
    }
  } finally {
    await pool.end();
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import pg from 'pg';

const origin = process.env.SMOKE_BASE_URL;
const database = process.env.TEST_DATABASE_URL;
const key = process.env.PAYMENT_SANDBOX_SIGNING_KEY;

test('loopback signed sandbox payment lifecycle denies spoofing, double credits and mismatches', {
  skip: !origin || !database || !key,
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
    assert.equal(history.body.checkouts[0].realPayment,false);

    const invoiceCount = await pool.query('SELECT count(*)::int AS count FROM orders WHERE customer_id=$1',[a.id]);
    const entitlementCount = await pool.query('SELECT count(*)::int AS count FROM entitlements WHERE customer_id=$1',[a.id]);
    const webhookCount = await pool.query('SELECT count(*)::int AS count FROM payment_events');
    const sandboxEvents = await pool.query('SELECT decision FROM sandbox_payment_events WHERE intent_id=$1 ORDER BY received_at,id',[intentId]);
    assert.equal(invoiceCount.rows[0].count,0);
    assert.equal(entitlementCount.rows[0].count,0);
    assert.equal(webhookCount.rows[0].count,0);
    assert.equal(sandboxEvents.rows.length,3);
    assert.deepEqual(sandboxEvents.rows.map(e=>e.decision).sort(),['applied','ignored_final','rejected_mismatch']);
  } finally {
    await pool.end();
  }
});

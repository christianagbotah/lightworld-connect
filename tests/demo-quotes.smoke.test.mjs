import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const base = process.env.SMOKE_BASE_URL;

test('authenticated demo quote persistence, idempotency and tenant isolation', {
  skip: !base,
  timeout: 90_000,
}, async () => {
  const origin = new URL(base).origin;
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin)) {
    throw new Error('Demo quote tests only run against an isolated loopback server.');
  }
  const emailA = 'quote-owner-' + randomUUID() + '@example.invalid';
  const emailB = 'quote-other-' + randomUUID() + '@example.invalid';
  const password = 'Quote integration password 2026!';
  const key = randomUUID();

  async function call(path, { method = 'GET', cookie, payload, originHeader = true } = {}) {
    const headers = {};
    if (payload !== undefined) headers['Content-Type'] = 'application/json';
    if (originHeader) headers.Origin = origin;
    if (cookie) headers.Cookie = cookie;
    const response = await fetch(new URL(path, origin), {
      method, headers, cache: 'no-store',
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    });
    return {
      status: response.status,
      body: await response.json(),
      cookie: response.headers.get('set-cookie')?.split(';')[0],
    };
  }

  const publicDemoInput = { planId: 'wifi-hour', quantity: 1, hotspotId: 'pilot-accra-a' };
  const publicDemo = await call('/api/demo/orders', { method: 'POST', payload: publicDemoInput });
  assert.equal(publicDemo.status, 200);
  assert.equal(publicDemo.body.charged, false);
  assert.equal(publicDemo.body.provisioned, false);
  assert.equal((await call('/api/demo/orders', {
    method: 'POST', payload: publicDemoInput, originHeader: false,
  })).status, 403);
  assert.equal((await call('/api/demo/orders', {
    method: 'POST', payload: { ...publicDemoInput, filler: 'X'.repeat(9000) },
  })).status, 413);

  const anonymous = await call('/api/account/quotes');
  assert.equal(anonymous.status, 401);
  const anonymousSave = await call('/api/account/quotes', {
    method: 'POST', payload: { idempotencyKey: key, planId: 'wifi-day', quantity: 2, hotspotId: 'pilot-accra-a' },
  });
  assert.equal(anonymousSave.status, 401);

  const registrationA = await call('/api/auth/register', {
    method: 'POST', payload: { email: emailA, displayName: 'Quote Owner', password },
  });
  assert.equal(registrationA.status, 201);
  const cookieA = registrationA.cookie;
  assert.match(cookieA, /^lwc_session=/);

  const selection = { idempotencyKey: key, planId: 'wifi-day', quantity: 2, hotspotId: 'pilot-accra-a' };
  const badOrigin = await call('/api/account/quotes', {
    method: 'POST', cookie: cookieA, payload: selection, originHeader: false,
  });
  assert.equal(badOrigin.status, 403);

  const created = await call('/api/account/quotes', { method: 'POST', cookie: cookieA, payload: selection });
  assert.equal(created.status, 201);
  assert.equal(created.body.demo, true);
  assert.equal(created.body.paymentCaptured, false);
  assert.equal(created.body.entitlementIssued, false);
  assert.equal(created.body.replayed, false);
  assert.equal(created.body.quote.totalPesewas, 2400);
  assert.equal(created.body.quote.totalFormatted, '₵24.00');
  assert.equal(created.body.quote.status, 'simulated_only');
  assert.equal(created.body.quote.paid, false);
  assert.equal(created.body.quote.provisioned, false);
  const quoteId = created.body.quote.id;

  const repeated = await call('/api/account/quotes', { method: 'POST', cookie: cookieA, payload: selection });
  assert.equal(repeated.status, 200);
  assert.equal(repeated.body.replayed, true);
  assert.equal(repeated.body.quote.id, quoteId);

  const conflicting = await call('/api/account/quotes', {
    method: 'POST', cookie: cookieA, payload: { ...selection, quantity: 3 },
  });
  assert.equal(conflicting.status, 409);

  const unknownHotspot = await call('/api/account/quotes', {
    method: 'POST', cookie: cookieA,
    payload: { idempotencyKey: randomUUID(), planId: 'wifi-day', quantity: 1, hotspotId: 'unknown-site' },
  });
  assert.equal(unknownHotspot.status, 422);

  const alteredClientPrice = await call('/api/account/quotes', {
    method: 'POST', cookie: cookieA,
    payload: { ...selection, idempotencyKey: randomUUID(), totalPesewas: -90000, currency: 'USD', customerId: 'forged' },
  });
  assert.equal(alteredClientPrice.status, 201);
  assert.equal(alteredClientPrice.body.quote.totalPesewas, 2400);

  const ownerList = await call('/api/account/quotes', { cookie: cookieA });
  assert.equal(ownerList.status, 200);
  assert.equal(ownerList.body.quotes.length, 2);
  assert.ok(ownerList.body.quotes.some((quote) => quote.id === quoteId));

  const registrationB = await call('/api/auth/register', {
    method: 'POST', payload: { email: emailB, displayName: 'Other Quote Owner', password },
  });
  assert.equal(registrationB.status, 201);
  const cookieB = registrationB.cookie;
  const otherList = await call('/api/account/quotes', { cookie: cookieB });
  assert.equal(otherList.status, 200);
  assert.deepEqual(otherList.body.quotes, []);

  const otherSave = await call('/api/account/quotes', {
    method: 'POST', cookie: cookieB,
    payload: { ...selection, customerId: registrationA.body.account.id },
  });
  assert.equal(otherSave.status, 201);
  assert.notEqual(otherSave.body.quote.id, quoteId);
  assert.equal((await call('/api/account/quotes', { cookie: cookieB })).body.quotes.length, 1);
  assert.equal((await call('/api/account/quotes', { cookie: cookieA })).body.quotes.length, 2);

  if (process.env.TEST_DATABASE_URL) {
    const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL, max: 1 });
    try {
      const orderResult = await pool.query('SELECT count(*)::int AS count FROM orders WHERE customer_id=$1', [registrationA.body.account.id]);
      const entitlementResult = await pool.query('SELECT count(*)::int AS count FROM entitlements WHERE customer_id=$1', [registrationA.body.account.id]);
      assert.equal(orderResult.rows[0].count, 0);
      assert.equal(entitlementResult.rows[0].count, 0);
    } finally { await pool.end(); }
  }

  assert.equal((await call('/api/auth/logout', { method: 'POST', cookie: cookieA })).status, 200);
  assert.equal((await call('/api/account/quotes', { cookie: cookieA })).status, 401);
  assert.equal((await call('/api/auth/logout', { method: 'POST', cookie: cookieB })).status, 200);
});
